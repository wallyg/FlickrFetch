import './dataFolder'   // first on purpose: it chooses the data folder before the sign-in and settings modules look for their files
import { countOf } from '../shared/counts'
import { readFollowerPage, readMutual } from './followers'
import { app, BrowserWindow, ipcMain, shell, dialog, Menu, Notification, clipboard } from 'electron'
import { autoUpdater } from 'electron-updater'
import { join, basename } from 'path'
import { tmpdir } from 'os'
import { readFileSync, mkdirSync, rmSync, createWriteStream } from 'fs'
import archiver from 'archiver'
import { startOAuthFlow, verifyOAuth, exchangeVerifier, saveToken, loadToken, clearToken, clearEditToken, SIGN_IN_FILES, checkCredentials, onKeyMismatch, KeyMismatchError, splitOldSignIn, splitNoticePending, clearSplitNotice } from './auth'
import { editSignIn, editingStatus } from './editing'
import { EDITING_AVAILABLE } from '../shared/features'
import { isAppOwner } from './appOwner'
import { hasEditingKey, ownKeyHint, saveOwnKey, clearOwnKey, KEY_FILES, forgetCredentialsCache } from './credentials'
import { loadSecrets, secretsWritten } from './secretStore'
import { SignInRevokedError } from './signInCheck'
import { clearEarlyMorning, getUserInfo, getPhotos, getPhotoSizes, getPhotoInfo, getPhotoExif, getAlbums, getAlbumPhotos, getPublicAlbumPhotos, getCollectionTree, getDiscoverCollectionTree, resolveVideoUrl, getRecentlyUpdated, findDiscoverUser, getPublicPhotos, getUserPublicAlbums, getContacts, getUserTags, getUserGroups, getGroupPhotos, getInterestingness, requestLog, checkTokenPerms, checkSignIn, onSignInTakenBack, clearTagSearchMemory } from './flickr'
import { downloadPhoto, downloadToFolder, pickSize, takeSaved } from './downloader'
import { noteSize, resetSizeTally, smallerSoFar } from './sizeTally'
import { changedSinceSaved } from './smartFilter'
import { endExifTool } from './exiftool'
import { loadSettings, saveSettings, resetSettings, ensureDownloadFolder } from './settings'
import { registerTagIpc, stopTagScan, flickrCall, onScanFinished, photosLeft, scanRunning, searchReadiness } from './tagIndex'
import { canSearchLibrary, librarySearchPage } from './librarySearch'
import { registerRenameIpc } from './renameOnFlickr'
import { editInWay, registerTagEditIpc, pauseTagEditForSignOut, pauseTagEditForQuit, latestProgress, tagEditRunning } from './tagEdit'
import { registerAuditIpc, holdCounting, stopCounting } from './tagAudit'
import { registerHealthIpc } from './photoHealth'
import { registerPlanIpc } from './healthPlan'
import { registerFreshChecks } from './freshChecks'
import { registerMyAuditsIpc } from './myAudits'
import { registerContextMenus } from './contextMenu'
import { registerVideoSaverIpc, saveWindowBusy } from './videoSaver'
import { watchStart } from './startWatch'
import { registerVideoIpc } from './videoDetails'
import { registerTextEditIpc, textSaves } from './textEdit'
import { registerTitleBatchIpc, pauseTitleBatch, titleBatchGoing, titleBatchInHand, titleBatchRunning, titleBatchStatus, QUIT_PAUSED } from './titleBatch'
import { batchAt, HELD } from '../shared/titleBatch'
import { registerFineIpc } from './fineReasons'
import { registerCorrectionIpc } from './correctionLog'
import { registerAlbumsIpc } from './albumChecks'
import { registerLibraryStatsIpc } from './libraryStats'
import { registerDashboardPdfIpc } from './dashboardPdf'
import { registerLibraryExportIpc } from './libraryExport'
import { registerMapIpc } from './mapPoints'
import { registerKeptIpc, refreshKeptDue, stopAllKept, keptReading } from './keptPeople'
import { registerTileIpc, tileCacheRemoved } from './mapTiles'
import { removeAccountData } from './removeData'
import { registerHistoryIpc } from './libraryHistory'
import { registerDataBackupIpc } from './backupIpc'
import { registerDatesIpc } from './dateViews'
import { registerShareIpc, copyPhotoImage } from './share'
import { openWebSignIn, webSignInState, webSignOut, onFlickrWait } from './flickrWeb'
import { afterFailure } from './busyPause'
import { okToDownloadOriginals } from './originalsGate'
import { registerBatchIpc, batchUrl } from './batchEdit'
import { registerBackupIpc } from './backupReport'
import { safeFolderName } from './safeName'
import { buildFilename } from './fileNaming'
import { selectedPlace } from './batchFolder'
import { privacyLevelOf } from '../shared/privacy'
import { collectionAlbums } from '../shared/collections'
import { ownerNsid, forgetOwnerNsid } from './owner'
import { confirmGone, GONE_REASON, GONE_REMOVED, failureReason } from './failures'
import { estimateDownload, freeSpace, diskNearlyFull } from './downloadEstimate'
import { noteSpeed, estimateSeconds } from './downloadSpeed'
import { openDatabase, closeDatabase, writeBatchLog, writePhotoRecord, getPhotoRecord, getPhotoRecordsBatch, getBatchLog, clearBatchLog, searchPhotoRecords, deletePhotoRecord, deletePhotoRecords, clearPhotoRecords, forgetGonePhotos, writeDiscoverRecord, getDiscoverRecordsBatch, searchDiscoverRecords, deleteDiscoverRecord, deleteDiscoverRecords, clearDiscoverRecords, alreadyDownloaded, getDb, onRecordsChanged, savedOriginals } from './database'
import type { AlreadyDownloaded, DownloadScope, DownloadEstimate, FailedPhoto, VideosApart, FlickrTokenData, KeyStatus, KeyResult, EditingStatus, AppHealth, SignInChecks, AppSettings, BatchProgress, DownloadSize, CameraExif, PhotoSearchParams, MetadataSettings, DiscoverUser, DiscoverContact, DiscoverGroup, FollowerPage, FollowerSee, SignOutRunning, SignOutResult } from '../shared/types'
import { logError, logLine } from './logSafe'
import { notePicked, pathAllowed, folderChosen } from './pickedPaths'
import { isNsid } from '../shared/nsid'

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`Request timed out after ${ms}ms`)), ms))
  ])
}

let mainWindow: BrowserWindow | null = null

function createSplash(): BrowserWindow {
  const splash = new BrowserWindow({
    width: 600,
    height: 400,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    center: true,
    skipTaskbar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }   // written out (#539): an upgrade can't quietly change it
  })

  // Resources folder is next to the app in production, or in the project root in dev
  const resourcesDir = app.isPackaged
    ? process.resourcesPath
    : join(__dirname, '../../resources')

  const splashB64 = readFileSync(join(resourcesDir, 'splash.png')).toString('base64')
  const version = app.getVersion()

  const splashHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 600px; height: 400px; background: transparent; overflow: hidden; }
  .card {
    width: 540px;
    height: 340px;
    margin: 30px;
    background: #FEF4EA;
    border-radius: 20px;
    box-shadow: 0 16px 48px rgba(0,0,0,0.18), 0 4px 12px rgba(0,0,0,0.10);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 24px 24px 18px;
    -webkit-app-region: drag;
    overflow: hidden;
  }
  img.splash { width: 100%; height: auto; }
  .meta {
    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
    font-size: 11px;
    color: #bbb;
    margin-top: 12px;
  }
</style>
</head>
<body>
  <div class="card">
    <img class="splash" src="data:image/png;base64,${splashB64}" />
    <p class="meta">v${version} &nbsp;·&nbsp; © 2026 Wally Gobetz</p>
  </div>
</body>
</html>`

  splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`)
  return splash
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 560,    // provisional (24 Nov 2026): the owner wants to go narrow; first try 728 pt was fine, then "narrower". Raise it if screens break below this.
    minHeight: 520,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true   // written out (#539): it is the default today, and an upgrade can't quietly change it
    }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // The window only ever shows the app itself. A link or script that tries to open or go to a web page is sent to the browser instead,
  // so a web page can never load inside the window (where it would be handed the app's own functions).
  const appUrl = process.env['ELECTRON_RENDERER_URL']
  const external = (url: string): void => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url) }
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' } })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('file://') || (appUrl && url.startsWith(appUrl))) return
    event.preventDefault()
    external(url)
  })

  // If the page itself dies (not just a screen error, which the app handles), say so and offer to start it again instead of leaving a blank window.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || !mainWindow) return
    void dialog.showMessageBox(mainWindow, {
      type: 'warning', message: 'FlickrFetch stopped working', detail: 'Your photos and settings are safe, and downloads in progress keep going. Reload to start the window again.',
      buttons: ['Reload', 'Quit'], defaultId: 0, cancelId: 1
    }).then(r => { if (r.response === 0) mainWindow?.webContents.reload(); else app.quit() }).catch(() => { /* the window is already gone */ })
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// IPC Handlers

// The library list and the download records belong to the signed-in account (one database file each, see accountDb.ts)
function openAccountDatabase(nsid: string): void {
  try {
    openDatabase(nsid)
  } catch (err) {
    logError(`DB open failed, continuing without history`, err)
  }
}

// Signing out (or a sign-in Flickr took back): stop what is running for this account, then close its database, so nothing carries over to the next account
async function endAccountSession(): Promise<void> {
  stopAllKept()   // first: a kept-list read never makes another Flickr request with the account you're leaving (#414, Vera's release pass)
  clearEarlyMorning()
  stopCounting()   // and no photo is counted with it either (#704)
  batchQueue = []
  endPause()
  resumeResolve?.()
  resumeResolve = null
  const running = activeBatchController
  running?.abort()
  for (let i = 0; i < 100 && activeBatchController === running && running !== null; i++) await new Promise(r => setTimeout(r, 100))
  lastBatchProgress = null
  await pauseTitleBatch()   // the photo in hand is finished first (3.42)
  await pauseTagEditForSignOut()
  await stopTagScan()
  closeDatabase()
  await webSignOut().catch(() => { /* nothing to forget */ })   // the flickr.com sign-in for originals belongs to this account (#421)
  await mainWindow?.webContents.session.clearCache().catch(() => { /* nothing kept */ })   // saved thumbnails can include private photos (#534)
}

// The About box: opened from the Mac menu bar and from the avatar menu in the window
function showAbout(): void { mainWindow?.webContents.send('app:showAbout', { version: app.getVersion() }) }
ipcMain.on('app:openAbout', () => showAbout())

// Step 1: Get a request token and open the Flickr authorize page in the browser
function describeStartError(err: unknown): string {
  const status = (err as { response?: { status?: number } })?.response?.status
  if (status === 429) return 'Flickr is asking us to slow down. Wait 30 seconds, then try again.'
  if (status === 401) {
    logLine('the sign-in was refused with HTTP 401 (check the API key and secret)')
    return 'Flickr turned down the sign-in. Try again in a little while.'
  }
  return 'Couldn\'t reach Flickr. Check your internet connection, then try again.'
}
ipcMain.handle('auth:start', async () => {
  try {
    const authorizeUrl = await startOAuthFlow()
    shell.openExternal(authorizeUrl)
  } catch (err: unknown) {
    throw new Error(describeStartError(err))
  }
})

// Step 2: Exchange the verifier code the user typed in for an access token
ipcMain.handle('auth:verify', async (_event, verifierCode: string) => {
  try {
    const tokenData = await verifyOAuth(verifierCode.trim())
    const user = await getUserInfo(tokenData)
    openAccountDatabase(tokenData.nsid)   // this account's own library list and download records
    clearSplitNotice()
    logLine('signed in')   // never the username (#535)
    return { user }
  } catch (err: unknown) {
    logError('sign-in check failed', err)
    const status = (err as { response?: { status?: number } })?.response?.status
    if (status === 401) {
      throw new Error('That code is not right. Check it and try again.')
    }
    throw new Error('Couldn\'t check the code. Press Reopen Flickr to start again.')
  }
})

// Editing (#95): off unless you turn it on. Turning it on is a second Flickr sign-in, made with your own key, that asks Flickr for permission to edit (#318):
// the sign-in you use for viewing is not touched. The new sign-in is checked with Flickr before it is kept. Revoking forgets it (nothing is asked of Flickr).
ipcMain.handle('editing:status', (): EditingStatus => editingStatus())
ipcMain.handle('editing:start', async (): Promise<KeyResult> => {
  if (!loadToken()) return { ok: false, message: 'Sign in to Flickr first.' }
  if (!EDITING_AVAILABLE) return { ok: false, message: "Editing isn't available yet." }
  if (!hasEditingKey()) return { ok: false, message: 'Editing needs a Flickr key of your own. Add one first.' }
  try {
    shell.openExternal(await startOAuthFlow('write', 'edit'))
    return { ok: true }
  } catch (err: unknown) {
    return { ok: false, message: describeStartError(err) }
  }
})
ipcMain.handle('editing:finish', async (_e, code: string): Promise<KeyResult> => {
  const current = loadToken()
  if (!current) return { ok: false, message: 'Sign in to Flickr first.' }
  let fresh
  try {
    fresh = await exchangeVerifier(String(code).trim())
  } catch (err: unknown) {
    const status = (err as { response?: { status?: number } })?.response?.status
    return { ok: false, message: status === 401 ? 'That code is not right. Check it and try again.' : 'Couldn\'t check the code. Open Flickr and try again.' }
  }
  if (fresh.nsid !== current.nsid) return { ok: false, message: 'That was a different Flickr account. Sign in with the account you use in FlickrFetch.' }
  const granted = await checkTokenPerms(fresh, 'edit')
  // What Flickr says it allowed is what is kept. If that cannot be checked, nothing is kept and editing stays off.
  if (granted === null) return { ok: false, message: 'Couldn\'t check with Flickr what it allowed, so editing stays off. Try again.' }
  if (granted !== 'write') return { ok: false, message: 'Flickr did not give permission to edit. Try again and choose to allow it.' }
  saveToken({ ...fresh, perms: 'write' }, 'edit')
  return { ok: true }
})
ipcMain.handle('editing:revoke', (): KeyResult => { clearEditToken(); return { ok: true } })
// Signed in to flickr.com, for originals of friends, family and private photos (#421)
ipcMain.handle('flickrWeb:status', (): Promise<'yes' | 'no' | 'unknown'> => webSignInState())
ipcMain.handle('flickrWeb:signIn', (): Promise<boolean> => openWebSignIn(mainWindow))
ipcMain.handle('flickrWeb:signOut', async (): Promise<boolean> => {
  await webSignOut()
  mainWindow?.webContents.send('flickrWeb:signedOut')   // Discover drops the follower lists it read with that sign-in (#534)
  return false
})

// Return the current auth state (user info if logged in, null if not)
// Any signed call that Flickr refuses because the sign-in was taken back signs you out and shows the sign-in page with a note (#316). The token
// the call carried must still be the one in use, so a call that was already on its way when you signed in again does not undo the new sign-in.
let signingOutTakenBack = false
onSignInTakenBack(token => {
  if (signingOutTakenBack || loadToken()?.accessToken !== token) return
  const current = loadToken()
  if (!current) return
  signingOutTakenBack = true
  void (async () => {
    try {
      // One odd answer is not enough: ask Flickr outright whether this sign-in is still good before signing anyone out
      if ((await checkSignIn(current)).state !== 'taken-back') return
      if (loadToken()?.accessToken !== token) return
      await endAccountSession()
      clearToken()
      forgetOwnerNsid()
      mainWindow?.webContents.send('app:signInTakenBack')
      mainWindow?.webContents.send('app:signOut')
    } finally { signingOutTakenBack = false }
  })()
})
// A sign-in made with a different key than the one in use (#317) signs you out here, without asking Flickr, and says what happened.
// Started by the first call that notices; anyone else who notices at the same time waits for the same sign-out.
let signingOutMismatch: Promise<void> | null = null
function signOutKeyMismatch(token: string): Promise<void> {
  if (loadToken()?.accessToken !== token) return signingOutMismatch ?? Promise.resolve()
  signingOutMismatch ??= (async () => {
    try {
      await endAccountSession()
      clearToken()
      forgetOwnerNsid()
      mainWindow?.webContents.send('app:signInKeyMismatch')
      mainWindow?.webContents.send('app:signOut')
    } finally { signingOutMismatch = null }
  })()
  return signingOutMismatch
}
onKeyMismatch(token => { void signOutKeyMismatch(token) })
ipcMain.handle('auth:getState', async () => {
  const tokenData = loadToken()
  if (!tokenData) return splitNoticePending() ? { user: null, keySplit: true, editKept: editingStatus().hasWriteSignIn } : { user: null }

  try {
    const user = await getUserInfo(tokenData)
    return { user }
  } catch (err) {
    if (err instanceof KeyMismatchError) {
      await signOutKeyMismatch(tokenData.accessToken)
      return { user: null, keyMismatch: true }
    }
    // Only a sign-in that Flickr has taken back signs the user out here; getUserInfo reports nothing else
    if (!(err instanceof SignInRevokedError)) throw err
    await endAccountSession()
    clearToken()
    forgetOwnerNsid()
    return { user: null, takenBack: true }
  }
})

// Fetch a page of the authenticated user's photos
ipcMain.handle('photos:getPage', async (_event, page: number, sort?: string, search?: PhotoSearchParams) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  // A title search is answered from the library list when it can be: complete, with a true count, and instant (3.37, #610)
  const db = getDb()
  const ready = db ? searchReadiness(db) : { titles: false, descriptions: false, at: null }
  if (db && canSearchLibrary(search, sort ?? 'date-posted-desc', ready)) {
    // It says how old the list is, since photos added or retitled on Flickr since then aren't in it yet (3.37 code review)
    try { return { ...librarySearchPage(db, page, sort ?? 'date-posted-desc', search as PhotoSearchParams), libraryAt: ready.at } } catch (err) { logError('Library title search failed; asking Flickr', err) }
  }
  const result = await getPhotos(tokenData, page, sort, search)
  // A library list built before 3.37 has no descriptions or licenses yet: say that one Rebuild lets this search run on this Mac
  const wantsMore = !!search?.query?.trim() && (search.operator === 'desc' || !!search.needLicense)
  return ready.titles && !ready.descriptions && wantsMore && result.capped ? { ...result, needsRebuild: true } : result
})

// Get available sizes for a photo (used by the detail modal for preview + download)
ipcMain.handle('photos:getSizes', async (_event, photoId: string) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getPhotoSizes(photoId, tokenData)
})

// Get sizes + full info + EXIF for a photo in one parallel call (used by photo detail view)
ipcMain.handle('photos:getDetail', async (_event, photoId: string) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  const [sizes, info, exif] = await Promise.all([
    getPhotoSizes(photoId, tokenData),
    getPhotoInfo(photoId, tokenData),
    getPhotoExif(photoId, tokenData).catch((): CameraExif => ({}))
  ])
  return { sizes, info, exif }
})

// Download a photo: opens a save dialog then streams the file to disk
let activeDownloadController: AbortController | null = null

ipcMain.handle('photos:download', async (_event, photoId: string, photoTitle: string, downloadSize?: DownloadSize, track = true, thumbnailUrl = '', lastUpdate = 0) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  if (!mainWindow) throw new Error('No window available')
  if (!(await okToDownloadOriginals(mainWindow, downloadSize ?? loadSettings().downloadSize, { kind: 'photos', ids: [photoId] }))) return { filePath: null }
  const controller = new AbortController()
  activeDownloadController = controller
  try {
    const [sizes, photoInfo] = await Promise.all([
      getPhotoSizes(photoId, tokenData),
      getPhotoInfo(photoId, tokenData)
    ])
    const { fileNaming, metadata, downloadSize: globalDownloadSize } = loadSettings()
    const effectiveSize = downloadSize ?? globalDownloadSize
    const filename = buildFilename(fileNaming, photoId, photoTitle, photoInfo, undefined, effectiveSize)
    const saved = await downloadPhoto(sizes, filename, mainWindow, controller.signal, photoInfo, metadata, effectiveSize)
    if (saved && track) writePhotoRecord(photoId, lastUpdate, photoTitle, thumbnailUrl, saved.size, saved.filePath)
    return { filePath: saved?.filePath ?? null }
  } finally {
    if (activeDownloadController === controller) activeDownloadController = null   // (not another download's, started since)
  }
})

ipcMain.on('photos:cancelDownload', () => {
  activeDownloadController?.abort()
  activeDownloadController = null
})

// Albums
ipcMain.handle('albums:getList', async (_event, page: number = 1) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getAlbums(tokenData, page)
})

ipcMain.handle('albums:getPhotos', async (_event, albumId: string, page: number) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getAlbumPhotos(albumId, tokenData, page)
})

// Collections
ipcMain.handle('collections:getTree', async () => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getCollectionTree(tokenData)
})

// Settings
ipcMain.handle('settings:get', () => loadSettings())
// Merged with what is saved, so a panel that only knows some settings (the Settings window) cannot erase the others
ipcMain.handle('settings:set', (_event, settings: Partial<AppSettings>) => {
  const now = loadSettings()
  const next = { ...now, ...settings }
  // The download folder changes only to a folder chosen in the app's own folder dialog (#539)
  if (!folderChosen(next.downloadFolder, now.downloadFolder)) next.downloadFolder = now.downloadFolder
  return saveSettings(next)
})
ipcMain.handle('settings:reset', () => resetSettings())
// The App health screen is for the app's owner only (#314): both answers come from the main process, which checks the signed-in account
ipcMain.handle('app:isOwner', (): boolean => isAppOwner())
ipcMain.handle('app:checkSignIn', async (): Promise<SignInChecks | null> => {
  const token = loadToken()
  if (!token || !isAppOwner()) return null
  const edit = editSignIn()
  const [viewing, editing] = await Promise.all([checkSignIn(token), edit ? checkSignIn(edit, 'edit') : Promise.resolve(null)])
  return { viewing, editing }
})
ipcMain.handle('app:health', (): AppHealth | null => {
  if (!isAppOwner()) return null
  return { stats: requestLog.stats(), key: { own: hasEditingKey(), hint: ownKeyHint() }, editing: editingStatus(), version: app.getVersion(), electron: process.versions.electron }
})

// Your own Flickr key (#124). It is used only to save tag edits (#318), so adding, replacing or forgetting it never signs you out of viewing.
// A sign-in that allows changes belongs to the key that made it, so a different key (or none) means editing has to be turned on again.
ipcMain.handle('credentials:status', (): KeyStatus => ({ own: hasEditingKey(), hint: ownKeyHint() }))
ipcMain.handle('credentials:use', async (_event, key: string, secret: string): Promise<KeyResult> => {
  const k = String(key ?? '').trim()
  const s = String(secret ?? '').trim()
  const checked = await checkCredentials(k, s)   // Flickr must accept both before anything is saved
  if (!checked.ok) return checked
  try { saveOwnKey(k, s) } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Couldn\'t save the key.' } }
  clearEditToken()
  return { ok: true }
})
ipcMain.handle('credentials:reset', (): KeyResult => {
  clearOwnKey()
  clearEditToken()
  return { ok: true }
})
ipcMain.handle('video:resolveUrl', (_event, sourceUrl: string) => resolveVideoUrl(sourceUrl))

// Tags tab: local tag index (scan, browse, count)
registerTagIpc(() => mainWindow)
registerTagEditIpc(() => mainWindow)
registerRenameIpc(() => mainWindow, editInWay)
registerTextEditIpc(() => mainWindow)
registerTitleBatchIpc(() => mainWindow)
registerAuditIpc(() => mainWindow)
registerHealthIpc(() => mainWindow)
registerPlanIpc(() => mainWindow)
registerFreshChecks()
registerMyAuditsIpc()
registerContextMenus()   // the right-click menu with Copy in every window (#590)
registerVideoSaverIpc(() => mainWindow)
registerVideoIpc(getDb, loadToken, flickrCall, () => mainWindow)   // every video's details for Backup › Video originals (#424)
registerFineIpc(() => mainWindow)
registerCorrectionIpc(() => mainWindow)
registerAlbumsIpc(() => mainWindow)
registerLibraryStatsIpc()
registerDashboardPdfIpc(() => mainWindow)
registerLibraryExportIpc(() => mainWindow)
registerMapIpc()
registerKeptIpc(() => mainWindow)
onScanFinished(() => { void refreshKeptDue().catch(() => undefined) })   // kept people last read more than a day ago are read again after your Update (#414)
registerTileIpc()
registerDatesIpc(() => mainWindow)
registerShareIpc(() => mainWindow)
registerBatchIpc()
registerBackupIpc()
registerHistoryIpc(getDb)   // library history's Settings row (#579)
// Back up and restore your FlickrFetch data (#578). A restore waits until nothing is running, then opens the database again so nothing from
// before is reused.
registerDataBackupIpc({
  getWindow: () => mainWindow,
  getDb,
  signedIn: () => { const t = loadToken(); return t ? { nsid: t.nsid, username: t.username } : null },
  busy: () => {
    if (activeBatchController !== null || batchQueue.length > 0) return 'A download is running. Restore when it has finished.'
    if (scanRunning()) return 'Your library list is being updated. Restore when it has finished.'
    try { const s = latestProgress()?.state; if (s === 'running' || s === 'undoing') return 'A tag edit is running. Restore when it has finished.' } catch { /* no edits yet */ }
    if (titleBatchGoing()) return 'Titles are being fixed. Wait for that to finish, then restore your backup.'
    if (textSaves.pending > 0) return 'A title or description is being saved. Restore when it has finished.'
    if (keptReading()) return 'A list of someone\'s photos is being read. Restore when it has finished.'
    return null
  },
  reopen: nsid => { closeDatabase(); openAccountDatabase(nsid) },
})

// Folder picker dialog
ipcMain.handle('shell:pickFolder', async () => {
  if (!mainWindow) return null
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory']
  })
  return canceled ? null : notePicked(filePaths[0])   // may become the download folder (#539)
})

// Batch downloads
async function zipFolder(
  sourceDir: string,
  zipPath: string,
  manifest: { source: string; exportedAt: string; photos: { id: string; title: string; filename: string }[] }
): Promise<void> {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(zipPath)
    const archive = archiver('zip', { zlib: { level: 6 } })
    output.on('close', resolve)
    output.on('error', reject)
    archive.on('error', reject)
    archive.pipe(output)
    archive.directory(sourceDir, false)
    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' })
    archive.finalize()
  })
}

/** What the screen sent about videos left out (#473), checked: it comes over from the window. */
function videosApartOf(v: unknown): VideosApart | undefined {
  if (!v || typeof v !== 'object') return undefined
  const { how, count, ids } = v as { how?: unknown; count?: unknown; ids?: unknown }
  if (how !== 'skipped' && how !== 'separately') return undefined
  return {
    how,
    count: typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : undefined,
    ids: Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string').slice(0, 100000) : undefined,
  }
}
type VideoNote = { videosLeft?: number; videosHow?: VideosApart['how']; videosNotSaved?: number }
/** The note about videos a download left out (#473), for the history and the bar (#479): only when the Videos choice took them out. An album
 *  or the photostream finds its own videos; a list of photos was counted by the screen. Read when the download ends, so videos sent to the
 *  save window are counted by what it really saved: one stopped before its original was saved is "not saved yet", not "saved separately". */
function videoNote(videos: VideosApart | undefined, mediaType: 'photo' | 'video' | undefined, all: readonly { id: string; media?: string }[]): () => VideoNote {
  if (!videos || mediaType !== 'photo') return () => ({})
  const ids = videos.ids ?? all.filter(p => p.media === 'video').map(p => p.id)
  const n = videos.count ?? ids.length
  if (n <= 0) return () => ({})
  return () => {
    if (videos.how !== 'separately' || ids.length === 0) return { videosLeft: n, videosHow: videos.how }
    const saved = savedOriginals(ids)
    return { videosLeft: n, videosHow: videos.how, videosNotSaved: ids.filter(id => !saved.has(id)).length }
  }
}

interface BatchJob {
  id: string
  type: 'album' | 'selected' | 'album-smart' | 'discover-user' | 'discover-group' | 'discover-selected'
  albumId?: string
  photos?: { id: string; title: string; seq?: number }[]   // seq: the photo's number in the album or photostream it came from (#432)
  albumTitle: string
  photoCount?: number
  videoCount?: number
  mediaType?: 'photo' | 'video'
  privacyFilter?: string
  track?: boolean
  smartMode?: 'updated' | 'never-downloaded'
  folderName?: string          // 'selected' downloads: the folder inside the download folder ('' = the download folder itself)
  targetFolder?: string        // 'selected' downloads started by Try again: the exact folder the first try used
  sort?: string                // photostream order, so file numbers follow the order that was chosen
  // Discover-specific
  discoverNsid?: string        // user NSID for discover-user batch
  discoverGroupId?: string     // group ID for discover-group batch
  discoverFolder?: string      // target subfolder override
  // Collections
  collectionPath?: string[]    // folders for collection batch downloads: the collection, then any sub-collection the album sits in
  // Export
  zipMode?: boolean             // zip all downloads into a single archive
  videos?: VideosApart          // videos left out because of the Videos choice, for the history (#473)
  downloadSize?: DownloadSize   // the Download size when the job was queued: it runs at that size, as the warning about originals assumed (#421)
}

let batchQueue: BatchJob[] = []
let activeBatchController: AbortController | null = null
holdCounting(() => (activeBatchController !== null && !isPaused ? 'download' : ''))   // counting steps aside while photos download (#704)
let activeBatchAlbumId: string | null = null
let lastBatchProgress: BatchProgress | null = null
let batchIdCounter = 0
let isPaused = false
let resumeResolve: (() => void) | null = null

// The settings a running batch uses: the saved ones, with the Download size the batch was queued at
let runningJobSize: DownloadSize | null = null
function batchSettings(): ReturnType<typeof loadSettings> {
  const s = loadSettings()
  return runningJobSize ? { ...s, downloadSize: runningJobSize } : s
}

// Pause when Flickr keeps saying it's busy (third review, 6 Dec). Every original already waits out a busy Flickr together (flickrWeb). If photo
// after photo still fails with "too many requests", the download pauses itself and says why, instead of failing the rest of a big archive one
// photo at a time; that photo is tried again after Resume. Pause also stops a wait for a busy Flickr (the photo is then tried again).
let busyFailures = 0
let pausedReason: 'busy' | 'disk' | undefined
let pauseController = new AbortController()

/** After a photo fails: true when it should be tried again after a pause (Pause pressed during a wait, or Flickr busy too many times in a row). */

function tryAgainAfterPause(err: unknown): boolean {
  const next = afterFailure(err, busyFailures, isPaused)
  busyFailures = next.busyFailures
  if (!next.pause) return next.retry
  isPaused = true
  pausedReason = 'busy'
  pauseController.abort()
  if (lastBatchProgress) {
    lastBatchProgress = { ...lastBatchProgress, paused: true, pausedReason }   // remembered, so a later update of the bar keeps it (fourth review)
    mainWindow?.webContents.send('batch:progress', lastBatchProgress)
  }
  return true
}

/** Why a photo in a download failed (3.26). A photo Flickr says is gone is asked about once more, a different way; only when both answers say
 *  "not found" does it count as gone, and one of your own is then taken off the library list so it's never tried again (agreed 8 Dec). */
async function whyFailed(err: unknown, photo: { id: string; title: string; seq?: number }, tokenData: FlickrTokenData): Promise<{ gone: boolean; photo: FailedPhoto }> {
  if (await confirmGone(err, () => withTimeout(getPhotoInfo(photo.id, tokenData), 30000))) {
    const removed = forgetGonePhotos([photo.id]).length > 0
    if (removed) { photosLeft(); clearTagSearchMemory() }
    return { gone: true, photo: { id: photo.id, title: photo.title, reason: removed ? GONE_REMOVED : GONE_REASON } }
  }
  // Its number goes with it, so Try again names it as the first try would have (#432)
  return { gone: false, photo: { id: photo.id, title: photo.title, reason: failureReason(err), ...(photo.seq ? { seq: photo.seq } : {}) } }
}

/** Clears a pause (Resume, Cancel, Skip): downloads may wait for Flickr again, and the reason goes. */
function endPause(): void {
  isPaused = false
  pausedReason = undefined
  if (pauseController.signal.aborted) pauseController = new AbortController()
}

/** Before each photo: waits while paused. Also pauses by itself when the download folder's disk has less than 5 GB free (3.26), and checks
 *  again after Resume, so a download never fills the disk. Time spent paused is left out of the download's timing. */
async function waitIfPaused(): Promise<void> {
  for (;;) {
    if (activeBatchController?.signal.aborted) return   // Cancel or Skip during a disk pause must not pause again (code review, 8 Dec)
    // The save window is walking videos (3.28): photos wait until it finishes, stops or closes, so the two don't share the flickr.com sign-in at
    // once (Flickr answered photo originals with "too many requests" while the window loaded video pages). Cancel and Skip still work.
    if (saveWindowBusy()) {
      const from = Date.now()
      const tell = (waiting: boolean): void => {
        if (!lastBatchProgress) return
        lastBatchProgress = { ...lastBatchProgress, paused: waiting || isPaused, pausedReason: waiting ? 'videos' : isPaused ? pausedReason : undefined }
        mainWindow?.webContents.send('batch:progress', lastBatchProgress)
      }
      tell(true)
      while (saveWindowBusy() && !activeBatchController?.signal.aborted) await new Promise(r => setTimeout(r, 1000))
      pausedMs += Date.now() - from
      tell(false)
      continue
    }
    if (!isPaused && diskNearlyFull(pauseFolder ?? batchSettings().downloadFolder)) {
      isPaused = true
      pausedReason = 'disk'
      if (lastBatchProgress) {
        lastBatchProgress = { ...lastBatchProgress, paused: true, pausedReason }
        mainWindow?.webContents.send('batch:progress', lastBatchProgress)
      }
    }
    if (!isPaused) return
    const from = Date.now()
    await new Promise<void>(resolve => { resumeResolve = resolve })
    pausedMs += Date.now() - from
  }
}
let pausedMs = 0   // time the running download has spent paused
let pauseFolder: string | null = null   // where the running download saves (or builds its ZIP): the disk the pause watches

function enqueueBatch(job: Omit<BatchJob, 'id'>): void {
  const jobWithId: BatchJob = { ...job, downloadSize: job.downloadSize ?? loadSettings().downloadSize, id: String(++batchIdCounter) }
  batchQueue.push(jobWithId)
  // If a batch is already running, immediately push a progress update so the
  // renderer sees the new queue count without waiting for the next file download.
  if (activeBatchController !== null && lastBatchProgress) {
    mainWindow?.webContents.send('batch:progress', {
      ...lastBatchProgress,
      paused: isPaused, pausedReason: isPaused ? pausedReason : undefined,
      queuedCount: batchQueue.length,
      queuedAlbums: batchQueue.map(j => ({ id: j.id, title: j.albumTitle, photoCount: j.photoCount, videoCount: j.videoCount }))
    } satisfies BatchProgress)
  }
  runNextBatch()
}

async function runNextBatch(): Promise<void> {
  if (activeBatchController !== null) return
  const job = batchQueue.shift()
  if (!job) return

  activeBatchController = new AbortController()
  runningJobSize = job.downloadSize ?? null
  resetSizeTally()   // the count of photos that came down smaller starts again for each batch (#126)
  busyFailures = 0
  takeSaved()   // timing (3.26): count only this download's files
  pausedMs = 0
  pauseFolder = null
  const startedAt = Date.now()
  try {
    if (job.type === 'selected') {
      await runSelectedBatch(job.photos!, job.albumTitle, job.track ?? true, job.zipMode, job.folderName, job.targetFolder, job.videos)
    } else if (job.type === 'discover-selected') {
      await runDiscoverSelectedBatch(job.photos!, job.albumTitle, job.discoverFolder!, job.track ?? true)
    } else if (job.type === 'discover-user') {
      await runDiscoverUserBatch(job.discoverNsid!, job.albumTitle, job.discoverFolder!, job.track ?? true, job.smartMode)
    } else if (job.type === 'discover-group') {
      await runDiscoverGroupBatch(job.discoverGroupId!, job.albumTitle, job.discoverFolder!, job.track ?? true, job.smartMode)
    } else if (job.albumId === '__photostream__') {
      await runPhotostreamBatch(job.albumTitle, job.track ?? true, job.smartMode, job.privacyFilter, job.sort, job.zipMode, job.mediaType, job.videos)
    } else {
      await runAlbumBatch(job.albumId!, job.albumTitle, job.mediaType, job.privacyFilter, job.track ?? true, job.smartMode, job.collectionPath, job.zipMode, job.videos)
    }
  } catch (err) {
    logError(`batch error`, err)
    mainWindow?.webContents.send('batch:progress', {
      current: 0, total: 0, albumTitle: job.albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null,
      status: 'error', error: String(err), queuedCount: batchQueue.length, queuedAlbums: batchQueue.map(j => ({ id: j.id, title: j.albumTitle, photoCount: j.photoCount, videoCount: j.videoCount }))
    } satisfies BatchProgress)
  }
  { // How long it took, for the next estimate (3.26). A ZIP download waits on the save box, so it isn't timed.
    const saved = takeSaved()
    const db = getDb()
    if (db && !job.zipMode) noteSpeed(db, { files: saved.files, bytes: saved.bytes, seconds: (Date.now() - startedAt - pausedMs) / 1000 })
  }
  activeBatchController = null
  runningJobSize = null
  activeBatchAlbumId = null   // a batch that failed must not stay marked as running
  runNextBatch()
}

async function runAlbumBatch(albumId: string, albumTitle: string, mediaType?: 'photo' | 'video', privacyFilter?: string, track = true, smartMode?: 'updated' | 'never-downloaded', collectionPath?: string[], zipMode = false, videos?: VideosApart): Promise<void> {
  if (!mainWindow) return
  const tokenData = loadToken()
  if (!tokenData) return

  activeBatchAlbumId = albumId
  const { fileNaming, downloadFolder, showDockProgress, notifyOnComplete, conflictBehavior, downloadSize, openFinderOnComplete, metadata } = batchSettings()
  const safeAlbumTitle = safeFolderName(albumTitle)
  const safeCollectionParts = (collectionPath ?? []).map(safeFolderName).filter(Boolean)
  const zipParentDir = join(downloadFolder, ...safeCollectionParts)
  const albumFolder = notePicked(join(zipParentDir, safeAlbumTitle))   // the app's own folder: Try again and Show in Finder may name it later, even after the download folder changes (code review)

  const tempDir = zipMode ? join(tmpdir(), `ff-zip-${Date.now()}`) : null
  if (tempDir) mkdirSync(tempDir, { recursive: true })
  const downloadDir = tempDir ?? albumFolder
  pauseFolder = downloadDir
  if (!tempDir) ensureDownloadFolder(albumFolder)
  else ensureDownloadFolder(zipParentDir)

  const sendProgress = (p: Omit<BatchProgress, 'queuedCount' | 'queuedAlbums'>): void => {
    const full = { ...p, saveFolder: tempDir ? undefined : albumFolder, zipMode: !!tempDir, smallerCount: smallerSoFar(), paused: isPaused, pausedReason: isPaused ? pausedReason : undefined, queuedCount: batchQueue.length, queuedAlbums: batchQueue.map(j => ({ id: j.id, title: j.albumTitle, photoCount: j.photoCount, videoCount: j.videoCount })) }
    lastBatchProgress = full
    mainWindow?.webContents.send('batch:progress', full)
    if (showDockProgress) {
      if (p.status === 'running' && p.total > 0) {
        mainWindow?.setProgressBar(p.current / p.total)
      } else {
        mainWindow?.setProgressBar(-1)
      }
    }
  }

  let page = 1
  let pages = 1
  const allPhotos: { id: string; title: string; ispublic?: number; isfriend?: number; isfamily?: number; lastUpdate?: number; thumbnailUrl?: string; media?: 'photo' | 'video'; seq: number }[] = []

  // The whole album is read, so each photo keeps its number in the album however the download is narrowed (photos only, a privacy level,
  // never downloaded): a file's sequence number then always matches a full download's (#432), and saved video originals fit in (#453)
  do {
    const result = await getAlbumPhotos(albumId, tokenData, page)
    allPhotos.push(...result.photos.map((p) => ({ id: p.id, title: p.title, ispublic: p.ispublic, isfriend: p.isfriend, isfamily: p.isfamily, lastUpdate: p.lastUpdate, media: p.media, seq: 0 })))
    pages = result.pages
    page++
  } while (page <= pages)
  allPhotos.forEach((p, i) => { p.seq = i + 1 })

  const ofKind = mediaType ? allPhotos.filter(p => (p.media ?? 'photo') === mediaType) : allPhotos
  // Only the videos a privacy level lets in were sent to the save window or skipped (code review, 12 Dec)
  const vidNote = videoNote(videos, mediaType, !privacyFilter || privacyFilter === 'all' ? allPhotos : allPhotos.filter(p => privacyLevelOf(p) === privacyFilter))
  let privacyFiltered = (!privacyFilter || privacyFilter === 'all')
    ? ofKind
    : ofKind.filter(p => privacyLevelOf(p) === privacyFilter)

  const preSmartTotal = privacyFiltered.length

  // Smart mode filtering (requires DB records)
  if (smartMode) {
    const recordMap = getPhotoRecordsBatch(privacyFiltered.map(p => p.id))
    if (smartMode === 'never-downloaded') {
      privacyFiltered = privacyFiltered.filter(p => !recordMap.has(p.id))
    } else if (smartMode === 'updated') {
      privacyFiltered = privacyFiltered.filter(p => changedSinceSaved(recordMap.get(p.id), p))
    }
  }

  const filteredBatch = privacyFiltered
  const total = filteredBatch.length
  sendProgress({
    current: 0, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null,
    status: 'running', allTitles: filteredBatch.map((p) => p.title)
  })

  let lastFilePath: string | null = null
  const written = new Set<string>()   // names saved so far in this batch: two photos with one name never replace each other
  let skippedCount = 0
  let skippedSizeUnavailableCount = 0
  let failedCount = 0
  const failedPhotos: FailedPhoto[] = []
  const gonePhotos: FailedPhoto[] = []   // deleted on Flickr (or no longer visible) since the library list was made: not failed, not tried again (#425)
  let downloadedCount = 0
  const manifestPhotos: { id: string; title: string; filename: string }[] = []

  try {
    for (let i = 0; i < filteredBatch.length; i++) {
      if (activeBatchController?.signal.aborted) {
        activeBatchAlbumId = null
        sendProgress({ ...vidNote(), current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
        if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: albumTitle, sourceType: 'album', total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
        return
      }
      await waitIfPaused()

      const photo = filteredBatch[i]
      sendProgress({ current: i, total, albumTitle, activeTitle: photo.title, latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })

      try {
        const [sizes, photoInfo] = await Promise.all([
          withTimeout(getPhotoSizes(photo.id, tokenData), 30000),
          withTimeout(getPhotoInfo(photo.id, tokenData), 30000)
        ])
        const filename = buildFilename(fileNaming, photo.id, photo.title, photoInfo, photo.seq, downloadSize)
        const outcome = await downloadToFolder(sizes, filename, downloadDir, activeBatchController?.signal, photoInfo, conflictBehavior, downloadSize, metadata, written, { pause: pauseController.signal })
        busyFailures = 0   // Flickr answered
        if (outcome.status === 'downloaded') {
          downloadedCount++
          if (!zipMode) lastFilePath = outcome.filePath
          { const size = noteSize(outcome.size); if (track) writePhotoRecord(photo.id, photo.lastUpdate ?? 0, photo.title, photo.thumbnailUrl, size, zipMode ? undefined : outcome.filePath) }
          if (zipMode) manifestPhotos.push({ id: photo.id, title: photo.title, filename: basename(outcome.filePath) })
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: outcome.filePath, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        } else if (outcome.reason === 'size-unavailable') {
          skippedSizeUnavailableCount++
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        } else {
          skippedCount++
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        }
      } catch (err) {
        if ((err as { name?: string }).name === 'AbortError' || activeBatchController?.signal.aborted) {
          activeBatchAlbumId = null
          sendProgress({ ...vidNote(), current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
          if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: albumTitle, sourceType: 'album', total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
          return
        }
        if (tryAgainAfterPause(err)) { i--; continue }   // Flickr busy, or paused during a wait: this photo again after Resume
        { const why = await whyFailed(err, photo, tokenData); if (why.gone) gonePhotos.push(why.photo); else { failedCount++; failedPhotos.push(why.photo) } }
        logError(`batch skip ${photo.id}`, err)
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      }
    }

    if (tempDir && downloadedCount > 0) {
      const { filePath: chosenPath, canceled } = await dialog.showSaveDialog(mainWindow!, {
        defaultPath: join(zipParentDir, safeAlbumTitle + '.zip'),
        filters: [{ name: 'ZIP Archives', extensions: ['zip'] }]
      })
      if (!canceled && chosenPath) {
        notePicked(chosenPath)
        await zipFolder(tempDir, chosenPath, { source: albumTitle, exportedAt: new Date().toISOString(), photos: manifestPhotos })
        lastFilePath = chosenPath
      }
    }
  } finally {
    if (tempDir) { try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* ignore */ } }
  }

  activeBatchAlbumId = null
  const finalStatus = failedCount > 0 || skippedCount > 0 || skippedSizeUnavailableCount > 0 ? 'partial' : 'complete'
  sendProgress({ ...vidNote(), current: total, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: zipMode ? lastFilePath : null, status: 'done', skippedCount, skippedSizeUnavailableCount, failedCount, failedPhotos, gonePhotos, smartFilteredCount: preSmartTotal - total })
  if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: albumTitle, sourceType: 'album', total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: finalStatus, failedPhotos, gonePhotos })
  if (notifyOnComplete && Notification.isSupported()) {
    const body = zipMode
      ? `Saved ${countOf(downloadedCount, 'photo')} from "${albumTitle}" as a ZIP archive`
      : (skippedCount + skippedSizeUnavailableCount + failedCount) > 0
        ? `Saved ${downloadedCount}, skipped ${skippedCount + skippedSizeUnavailableCount + failedCount} from "${albumTitle}"`
        : `Saved ${countOf(total, 'photo')} from "${albumTitle}"`
    new Notification({ title: 'FlickrFetch', body }).show()
  }
  if (openFinderOnComplete && lastFilePath) {
    shell.showItemInFolder(lastFilePath)
  }
}

async function runSelectedBatch(photos: { id: string; title: string; thumbnailUrl?: string; seq?: number }[], albumTitle: string, track = true, zipMode = false, folderName?: string, retryFolder?: string, videos?: VideosApart): Promise<void> {
  const vidNote = videoNote(videos, 'photo', [])
  if (!mainWindow) return
  const tokenData = loadToken()
  if (!tokenData) return

  const { fileNaming, downloadFolder, showDockProgress, notifyOnComplete, conflictBehavior, downloadSize, openFinderOnComplete, metadata } = batchSettings()
  const { baseTitle, folder: targetFolder, zipName, photostream } = selectedPlace({ downloadFolder, albumTitle, folderName, targetFolder: retryFolder })
  notePicked(targetFolder)   // the app's own folder (code review)

  const tempDir = zipMode ? join(tmpdir(), `ff-zip-${Date.now()}`) : null
  if (tempDir) mkdirSync(tempDir, { recursive: true })
  const downloadDir = tempDir ?? targetFolder
  pauseFolder = downloadDir
  if (!tempDir) ensureDownloadFolder(targetFolder)
  else ensureDownloadFolder(downloadFolder)

  const sendProgress = (p: Omit<BatchProgress, 'queuedCount' | 'queuedAlbums'>): void => {
    const full = { ...p, saveFolder: tempDir ? undefined : targetFolder, zipMode: !!tempDir, smallerCount: smallerSoFar(), paused: isPaused, pausedReason: isPaused ? pausedReason : undefined, queuedCount: batchQueue.length, queuedAlbums: batchQueue.map(j => ({ id: j.id, title: j.albumTitle, photoCount: j.photoCount, videoCount: j.videoCount })) }
    lastBatchProgress = full
    mainWindow?.webContents.send('batch:progress', full)
    if (showDockProgress) {
      if (p.status === 'running' && p.total > 0) {
        mainWindow?.setProgressBar(p.current / p.total)
      } else {
        mainWindow?.setProgressBar(-1)
      }
    }
  }

  const total = photos.length
  sendProgress({
    current: 0, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null,
    status: 'running', allTitles: photos.map((p) => p.title)
  })

  let lastFilePath: string | null = null
  const written = new Set<string>()   // names saved so far in this batch: two photos with one name never replace each other
  let skippedCount = 0
  let skippedSizeUnavailableCount = 0
  let failedCount = 0
  const failedPhotos: FailedPhoto[] = []
  const gonePhotos: FailedPhoto[] = []   // deleted on Flickr (or no longer visible) since the library list was made: not failed, not tried again (#425)
  let downloadedCount = 0
  const manifestPhotos: { id: string; title: string; filename: string }[] = []

  try {
    for (let i = 0; i < photos.length; i++) {
      if (activeBatchController?.signal.aborted) {
        sendProgress({ ...vidNote(), current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
        if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: baseTitle, sourceType: 'selected', total, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
        return
      }
      await waitIfPaused()

      const photo = photos[i]
      sendProgress({ current: i, total, albumTitle, activeTitle: photo.title, latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })

      try {
        const [sizes, photoInfo] = await Promise.all([
          withTimeout(getPhotoSizes(photo.id, tokenData), 30000),
          withTimeout(getPhotoInfo(photo.id, tokenData), 30000)
        ])
        const filename = buildFilename(fileNaming, photo.id, photo.title, photoInfo, photo.seq ?? i + 1, downloadSize)
        const outcome = await downloadToFolder(sizes, filename, downloadDir, activeBatchController?.signal, photoInfo, conflictBehavior, downloadSize, metadata, written, { pause: pauseController.signal })
        busyFailures = 0   // Flickr answered
        if (outcome.status === 'downloaded') {
          downloadedCount++
          if (!zipMode) lastFilePath = outcome.filePath
          { const size = noteSize(outcome.size); if (track) writePhotoRecord(photo.id, 0, photo.title, photo.thumbnailUrl, size, zipMode ? undefined : outcome.filePath) }
          if (zipMode) manifestPhotos.push({ id: photo.id, title: photo.title, filename: basename(outcome.filePath) })
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: outcome.filePath, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        } else if (outcome.reason === 'size-unavailable') {
          skippedSizeUnavailableCount++
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        } else {
          skippedCount++
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        }
      } catch (err) {
        if ((err as { name?: string }).name === 'AbortError' || activeBatchController?.signal.aborted) {
          sendProgress({ ...vidNote(), current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
          if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: baseTitle, sourceType: 'selected', total, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
          return
        }
        if (tryAgainAfterPause(err)) { i--; continue }   // Flickr busy, or paused during a wait: this photo again after Resume
        { const why = await whyFailed(err, photo, tokenData); if (why.gone) gonePhotos.push(why.photo); else { failedCount++; failedPhotos.push(why.photo) } }
        logError(`batch skip ${photo.id}`, err)
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      }
    }

    if (tempDir && downloadedCount > 0) {
      const dateStr = new Date().toISOString().slice(0, 10)
      const defaultZipName = photostream ? `Photostream — ${dateStr}.zip` : zipName + '.zip'
      const { filePath: chosenPath, canceled } = await dialog.showSaveDialog(mainWindow!, {
        defaultPath: join(downloadFolder, defaultZipName),
        filters: [{ name: 'ZIP Archives', extensions: ['zip'] }]
      })
      if (!canceled && chosenPath) {
        notePicked(chosenPath)
        await zipFolder(tempDir, chosenPath, { source: baseTitle, exportedAt: new Date().toISOString(), photos: manifestPhotos })
        lastFilePath = chosenPath
      }
    }
  } finally {
    if (tempDir) { try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* ignore */ } }
  }

  const finalStatus = failedCount > 0 || skippedCount > 0 || skippedSizeUnavailableCount > 0 ? 'partial' : 'complete'
  sendProgress({ ...vidNote(), current: total, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: zipMode ? lastFilePath : null, status: 'done', skippedCount, skippedSizeUnavailableCount, failedCount, failedPhotos, gonePhotos })
  if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: baseTitle, sourceType: 'selected', total, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: finalStatus, failedPhotos, gonePhotos })
  if (notifyOnComplete && Notification.isSupported()) {
    const body = zipMode
      ? `Saved ${countOf(downloadedCount, 'photo')} from "${baseTitle}" as a ZIP archive`
      : (skippedCount + skippedSizeUnavailableCount + failedCount) > 0
        ? `Saved ${downloadedCount}, skipped ${skippedCount + skippedSizeUnavailableCount + failedCount} from "${baseTitle}"`
        : `Saved ${countOf(total, 'photo')} from "${baseTitle}"`
    new Notification({ title: 'FlickrFetch', body }).show()
  }
  if (openFinderOnComplete && lastFilePath) {
    shell.showItemInFolder(lastFilePath)
  }
}

function discoverMetadata(metadata: MetadataSettings): MetadataSettings {
  return { ...metadata, embedCreator: true, embedLicense: true, embedPhotoUrl: true, embedPhotoId: true }
}

async function runDiscoverSelectedBatch(photos: { id: string; title: string; thumbnailUrl?: string }[], albumTitle: string, targetFolder: string, track = true): Promise<void> {
  if (!mainWindow) return
  const tokenData = loadToken()
  if (!tokenData) return
  const { fileNaming, showDockProgress, notifyOnComplete, conflictBehavior, downloadSize, openFinderOnComplete, metadata } = batchSettings()
  const forcedMetadata = discoverMetadata(metadata)
  pauseFolder = notePicked(targetFolder)   // the app's own folder (code review)
  ensureDownloadFolder(targetFolder)

  const sendProgress = (p: Omit<BatchProgress, 'queuedCount' | 'queuedAlbums'>): void => {
    const full = { ...p, smallerCount: smallerSoFar(), paused: isPaused, pausedReason: isPaused ? pausedReason : undefined, queuedCount: batchQueue.length, queuedAlbums: batchQueue.map(j => ({ id: j.id, title: j.albumTitle, photoCount: j.photoCount, videoCount: j.videoCount })) }
    lastBatchProgress = full
    mainWindow?.webContents.send('batch:progress', full)
    if (showDockProgress) {
      if (p.status === 'running' && p.total > 0) mainWindow?.setProgressBar(p.current / p.total)
      else mainWindow?.setProgressBar(-1)
    }
  }

  const total = photos.length
  sendProgress({ current: 0, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', allTitles: photos.map(p => p.title) })

  let lastFilePath: string | null = null
  const written = new Set<string>()   // names saved so far in this batch: two photos with one name never replace each other
  let skippedCount = 0
  let skippedSizeUnavailableCount = 0
  let failedCount = 0
  const failedPhotos: FailedPhoto[] = []
  const gonePhotos: FailedPhoto[] = []   // deleted on Flickr (or no longer visible) since the library list was made: not failed, not tried again (#425)
  let downloadedCount = 0

  for (let i = 0; i < photos.length; i++) {
    if (activeBatchController?.signal.aborted) {
      sendProgress({ current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
      if (track) writeBatchLog({ createdAt: Date.now(), source: albumTitle, sourceType: 'discover', total, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
      return
    }
    await waitIfPaused()
    const photo = photos[i]
    sendProgress({ current: i, total, albumTitle, activeTitle: photo.title, latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
    try {
      const [sizes, photoInfo] = await Promise.all([
        withTimeout(getPhotoSizes(photo.id, tokenData), 30000),
        withTimeout(getPhotoInfo(photo.id, tokenData), 30000)
      ])
      const filename = buildFilename(fileNaming, photo.id, photo.title, photoInfo, i + 1, downloadSize)
      const outcome = await downloadToFolder(sizes, filename, targetFolder, activeBatchController?.signal, photoInfo, conflictBehavior, downloadSize, forcedMetadata, written, { pause: pauseController.signal })
      busyFailures = 0   // Flickr answered
      if (outcome.status === 'downloaded') {
        downloadedCount++
        lastFilePath = outcome.filePath
        noteSize(outcome.size)   // counted in the download bar when Flickr held an original back
        if (track) writeDiscoverRecord(photo.id, 0, photo.title, photo.thumbnailUrl ?? '', albumTitle)
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: outcome.filePath, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      } else if (outcome.reason === 'size-unavailable') {
        skippedSizeUnavailableCount++
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      } else {
        skippedCount++
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError' || activeBatchController?.signal.aborted) {
        sendProgress({ current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
        if (track) writeBatchLog({ createdAt: Date.now(), source: albumTitle, sourceType: 'discover', total, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
        return
      }
      if (tryAgainAfterPause(err)) { i--; continue }   // Flickr busy, or paused during a wait: this photo again after Resume
      { const why = await whyFailed(err, photo, tokenData); if (why.gone) gonePhotos.push(why.photo); else { failedCount++; failedPhotos.push(why.photo) } }
      sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
    }
  }

  sendProgress({ current: total, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'done', skippedCount, skippedSizeUnavailableCount, failedCount, failedPhotos, gonePhotos, discoverFolder: targetFolder })
  const finalStatus = failedCount > 0 || skippedCount > 0 || skippedSizeUnavailableCount > 0 ? 'partial' : 'complete'
  if (track) writeBatchLog({ createdAt: Date.now(), source: albumTitle, sourceType: 'discover', total, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: finalStatus, failedPhotos, gonePhotos })
  if (notifyOnComplete && Notification.isSupported()) {
    const body = (skippedCount + skippedSizeUnavailableCount + failedCount) > 0
      ? `Saved ${downloadedCount}, skipped ${skippedCount + skippedSizeUnavailableCount + failedCount} from "${albumTitle}"`
      : `Saved ${countOf(total, 'photo')} from "${albumTitle}"`
    new Notification({ title: 'FlickrFetch', body }).show()
  }
  if (openFinderOnComplete && lastFilePath) shell.showItemInFolder(lastFilePath)
}

async function runDiscoverPublicBatch(
  fetchPage: (page: number) => Promise<{ photos: { id: string; title: string; lastUpdate?: number; thumbnailUrl: string }[]; pages: number }>,
  albumTitle: string,
  targetFolder: string,
  track: boolean,
  smartMode?: 'updated' | 'never-downloaded',
  batchSourceType: 'discover_people' | 'discover_groups' = 'discover_people'
): Promise<void> {
  if (!mainWindow) return
  const tokenData = loadToken()
  if (!tokenData) return

  const { fileNaming, showDockProgress, notifyOnComplete, conflictBehavior, downloadSize, openFinderOnComplete, metadata } = batchSettings()
  const forcedMetadata = discoverMetadata(metadata)
  pauseFolder = notePicked(targetFolder)   // the app's own folder (code review)
  ensureDownloadFolder(targetFolder)

  const sendProgress = (p: Omit<BatchProgress, 'queuedCount' | 'queuedAlbums'>): void => {
    const full = { ...p, smallerCount: smallerSoFar(), paused: isPaused, pausedReason: isPaused ? pausedReason : undefined, queuedCount: batchQueue.length, queuedAlbums: batchQueue.map(j => ({ id: j.id, title: j.albumTitle, photoCount: j.photoCount, videoCount: j.videoCount })) }
    lastBatchProgress = full
    mainWindow?.webContents.send('batch:progress', full)
    if (showDockProgress) {
      if (p.status === 'running' && p.total > 0) mainWindow?.setProgressBar(p.current / p.total)
      else mainWindow?.setProgressBar(-1)
    }
  }

  const allPhotos: { id: string; title: string; lastUpdate?: number; thumbnailUrl: string }[] = []
  let page = 1
  let pages = 1
  do {
    const result = await fetchPage(page)
    allPhotos.push(...result.photos)
    pages = result.pages
    page++
  } while (page <= pages)

  let filteredPhotos = allPhotos
  const preSmartTotal = filteredPhotos.length

  if (smartMode === 'never-downloaded' || smartMode === 'updated') {
    const recordMap = getDiscoverRecordsBatch(filteredPhotos.map(p => p.id))
    if (smartMode === 'never-downloaded') {
      filteredPhotos = filteredPhotos.filter(p => !recordMap.has(p.id))
    } else {
      filteredPhotos = filteredPhotos.filter(p => changedSinceSaved(recordMap.get(p.id), p))
    }
  }

  const total = filteredPhotos.length
  sendProgress({ current: 0, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', allTitles: filteredPhotos.map(p => p.title) })

  let lastFilePath: string | null = null
  const written = new Set<string>()   // names saved so far in this batch: two photos with one name never replace each other
  let skippedCount = 0
  let skippedSizeUnavailableCount = 0
  let failedCount = 0
  const failedPhotos: FailedPhoto[] = []
  const gonePhotos: FailedPhoto[] = []   // deleted on Flickr (or no longer visible) since the library list was made: not failed, not tried again (#425)
  let downloadedCount = 0

  for (let i = 0; i < filteredPhotos.length; i++) {
    if (activeBatchController?.signal.aborted) {
      sendProgress({ current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
      if (track) writeBatchLog({ createdAt: Date.now(), source: albumTitle, sourceType: batchSourceType, total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
      return
    }
    await waitIfPaused()
    const photo = filteredPhotos[i]
    sendProgress({ current: i, total, albumTitle, activeTitle: photo.title, latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
    try {
      const [sizes, photoInfo] = await Promise.all([
        withTimeout(getPhotoSizes(photo.id, tokenData), 30000),
        withTimeout(getPhotoInfo(photo.id, tokenData), 30000)
      ])
      const filename = buildFilename(fileNaming, photo.id, photo.title, photoInfo, i + 1, downloadSize)
      const outcome = await downloadToFolder(sizes, filename, targetFolder, activeBatchController?.signal, photoInfo, conflictBehavior, downloadSize, forcedMetadata, written, { pause: pauseController.signal })
      busyFailures = 0   // Flickr answered
      if (outcome.status === 'downloaded') {
        downloadedCount++
        lastFilePath = outcome.filePath
        noteSize(outcome.size)   // counted in the download bar when Flickr held an original back
        if (track) writeDiscoverRecord(photo.id, photo.lastUpdate ?? 0, photo.title, photo.thumbnailUrl, albumTitle.replace(/^↓\s*/, ''))
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: outcome.filePath, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      } else if (outcome.reason === 'size-unavailable') {
        skippedSizeUnavailableCount++
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      } else {
        skippedCount++
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError' || activeBatchController?.signal.aborted) {
        sendProgress({ current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
        if (track) writeBatchLog({ createdAt: Date.now(), source: albumTitle, sourceType: batchSourceType, total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
        return
      }
      if (tryAgainAfterPause(err)) { i--; continue }   // Flickr busy, or paused during a wait: this photo again after Resume
      { const why = await whyFailed(err, photo, tokenData); if (why.gone) gonePhotos.push(why.photo); else { failedCount++; failedPhotos.push(why.photo) } }
      logError(`discover batch skip ${photo.id}`, err)
      sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
    }
  }

  const finalStatus = failedCount > 0 || skippedCount > 0 || skippedSizeUnavailableCount > 0 ? 'partial' : 'complete'
  sendProgress({ current: total, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'done', skippedCount, skippedSizeUnavailableCount, failedCount, failedPhotos, gonePhotos, smartFilteredCount: preSmartTotal - total })
  if (track) writeBatchLog({ createdAt: Date.now(), source: albumTitle, sourceType: batchSourceType, total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: finalStatus, failedPhotos, gonePhotos })
  if (notifyOnComplete && Notification.isSupported()) {
    const body = (skippedCount + skippedSizeUnavailableCount + failedCount) > 0
      ? `Saved ${downloadedCount}, skipped ${skippedCount + skippedSizeUnavailableCount + failedCount} from "${albumTitle}"`
      : `Saved ${countOf(total, 'photo')} from "${albumTitle}"`
    new Notification({ title: 'FlickrFetch', body }).show()
  }
  if (openFinderOnComplete && lastFilePath) shell.showItemInFolder(lastFilePath)
}

async function runDiscoverUserBatch(nsid: string, albumTitle: string, targetFolder: string, track: boolean, smartMode?: 'updated' | 'never-downloaded'): Promise<void> {
  const tokenData = loadToken()
  if (!tokenData) return
  await runDiscoverPublicBatch(
    page => getPublicPhotos(nsid, tokenData, page).then(r => ({ photos: r.photos.map(p => ({ id: p.id, title: p.title, lastUpdate: p.lastUpdate, thumbnailUrl: p.thumbnailUrl })), pages: r.pages })),
    albumTitle, targetFolder, track, smartMode, 'discover_people'
  )
}

async function runDiscoverGroupBatch(groupId: string, albumTitle: string, targetFolder: string, track: boolean, smartMode?: 'updated' | 'never-downloaded'): Promise<void> {
  const tokenData = loadToken()
  if (!tokenData) return
  await runDiscoverPublicBatch(
    page => getGroupPhotos(groupId, tokenData, page).then(r => ({ photos: r.photos.map(p => ({ id: p.id, title: p.title, lastUpdate: p.lastUpdate, thumbnailUrl: p.thumbnailUrl })), pages: r.pages })),
    albumTitle, targetFolder, track, smartMode, 'discover_groups'
  )
}

async function runPhotostreamBatch(albumTitle: string, track = true, smartMode?: 'updated' | 'never-downloaded', privacyFilter?: string, requestedSort?: string, zipMode = false, mediaType?: 'photo' | 'video', videos?: VideosApart): Promise<void> {
  if (!mainWindow) return
  const tokenData = loadToken()
  if (!tokenData) return
  // Flickr's search call (needed for the interestingness order) stops at about 4,000 photos, so a full download uses posting order
  const sort = requestedSort?.startsWith('interestingness') ? 'date-posted-desc' : requestedSort

  const { fileNaming, downloadFolder, showDockProgress, notifyOnComplete, conflictBehavior, downloadSize, openFinderOnComplete, metadata } = batchSettings()

  const tempDir = zipMode ? join(tmpdir(), `ff-zip-${Date.now()}`) : null
  if (tempDir) mkdirSync(tempDir, { recursive: true })
  const downloadDir = tempDir ?? downloadFolder
  pauseFolder = downloadDir
  ensureDownloadFolder(downloadFolder)

  const sendProgress = (p: Omit<BatchProgress, 'queuedCount' | 'queuedAlbums'>): void => {
    notePicked(downloadFolder)
    const full = { ...p, saveFolder: tempDir ? undefined : downloadFolder, zipMode: !!tempDir, smallerCount: smallerSoFar(), paused: isPaused, pausedReason: isPaused ? pausedReason : undefined, queuedCount: batchQueue.length, queuedAlbums: batchQueue.map(j => ({ id: j.id, title: j.albumTitle, photoCount: j.photoCount, videoCount: j.videoCount })) }
    lastBatchProgress = full
    mainWindow?.webContents.send('batch:progress', full)
    if (showDockProgress) {
      if (p.status === 'running' && p.total > 0) {
        mainWindow?.setProgressBar(p.current / p.total)
      } else {
        mainWindow?.setProgressBar(-1)
      }
    }
  }

  // Collect all photos from photostream
  const allPhotos: { id: string; title: string; lastUpdate?: number; thumbnailUrl?: string; media?: 'photo' | 'video'; seq?: number }[] = []

  if (smartMode === 'updated') {
    // Use recentlyUpdated API — 90-day window
    const minDate = Math.floor((Date.now() - 90 * 24 * 60 * 60 * 1000) / 1000)
    let page = 1
    let pages = 1
    do {
      const result = await getRecentlyUpdated(tokenData, minDate, page)
      // (Recently updated photos come without their place in the photostream, so these keep the batch's own numbers)
      allPhotos.push(...result.photos.map(p => ({ id: p.id, title: p.title, lastUpdate: p.lastUpdate, media: p.media })))
      pages = result.pages
      page++
    } while (page <= pages)
  } else {
    // Load all pages of photostream
    let page = 1
    let pages = 1
    do {
      const result = await getPhotos(tokenData, page, sort)
      allPhotos.push(...result.photos.map(p => ({ id: p.id, title: p.title, lastUpdate: p.lastUpdate, media: p.media })))
      pages = result.pages
      page++
    } while (page <= pages)
    allPhotos.forEach((p, i) => { p.seq = i + 1 })   // its number in the whole photostream, kept through Never downloaded (#432)
  }

  // Photos only when the videos' originals are being saved in the save window (#453)
  let filteredPhotos = mediaType ? allPhotos.filter(p => (p.media ?? 'photo') === mediaType) : allPhotos
  const vidNote = videoNote(videos, mediaType, allPhotos)

  // Apply privacy filter
  if (privacyFilter && privacyFilter !== 'all') {
    // Privacy info not available in photostream batch — skip filter
  }

  const preSmartTotal = filteredPhotos.length

  // Smart mode filtering
  if (smartMode === 'never-downloaded' || smartMode === 'updated') {
    const recordMap = getPhotoRecordsBatch(filteredPhotos.map(p => p.id))
    if (smartMode === 'never-downloaded') {
      filteredPhotos = filteredPhotos.filter(p => !recordMap.has(p.id))
    } else {
      filteredPhotos = filteredPhotos.filter(p => changedSinceSaved(recordMap.get(p.id), p))
    }
  }

  const total = filteredPhotos.length
  sendProgress({
    current: 0, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null,
    status: 'running', allTitles: filteredPhotos.map(p => p.title)
  })

  let lastFilePath: string | null = null
  const written = new Set<string>()   // names saved so far in this batch: two photos with one name never replace each other
  let skippedCount = 0
  let skippedSizeUnavailableCount = 0
  let failedCount = 0
  const failedPhotos: FailedPhoto[] = []
  const gonePhotos: FailedPhoto[] = []   // deleted on Flickr (or no longer visible) since the library list was made: not failed, not tried again (#425)
  let downloadedCount = 0
  const manifestPhotos: { id: string; title: string; filename: string }[] = []

  try {
    for (let i = 0; i < filteredPhotos.length; i++) {
      if (activeBatchController?.signal.aborted) {
        sendProgress({ ...vidNote(), current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
        if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: 'Photostream', sourceType: 'photostream', total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
        return
      }
      await waitIfPaused()

      const photo = filteredPhotos[i]
      sendProgress({ current: i, total, albumTitle, activeTitle: photo.title, latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })

      try {
        const [sizes, photoInfo] = await Promise.all([
          withTimeout(getPhotoSizes(photo.id, tokenData), 30000),
          withTimeout(getPhotoInfo(photo.id, tokenData), 30000)
        ])
        const filename = buildFilename(fileNaming, photo.id, photo.title, photoInfo, photo.seq ?? i + 1, downloadSize)
        const outcome = await downloadToFolder(sizes, filename, downloadDir, activeBatchController?.signal, photoInfo, conflictBehavior, downloadSize, metadata, written, { pause: pauseController.signal })
        busyFailures = 0   // Flickr answered
        if (outcome.status === 'downloaded') {
          downloadedCount++
          if (!zipMode) lastFilePath = outcome.filePath
          { const size = noteSize(outcome.size); if (track) writePhotoRecord(photo.id, photo.lastUpdate ?? 0, photo.title, photo.thumbnailUrl, size, zipMode ? undefined : outcome.filePath) }
          if (zipMode) manifestPhotos.push({ id: photo.id, title: photo.title, filename: basename(outcome.filePath) })
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: outcome.filePath, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        } else if (outcome.reason === 'size-unavailable') {
          skippedSizeUnavailableCount++
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        } else {
          skippedCount++
          sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
        }
      } catch (err) {
        if ((err as { name?: string }).name === 'AbortError' || activeBatchController?.signal.aborted) {
          sendProgress({ ...vidNote(), current: i, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'cancelled', skippedCount, skippedSizeUnavailableCount, failedCount })
          if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: 'Photostream', sourceType: 'photostream', total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: 'cancelled', notTried: total - i, failedPhotos, gonePhotos })
          return
        }
        if (tryAgainAfterPause(err)) { i--; continue }   // Flickr busy, or paused during a wait: this photo again after Resume
        { const why = await whyFailed(err, photo, tokenData); if (why.gone) gonePhotos.push(why.photo); else { failedCount++; failedPhotos.push(why.photo) } }
        logError(`batch skip ${photo.id}`, err)
        sendProgress({ current: i + 1, total, albumTitle, activeTitle: '', latestTitle: photo.title, latestFilePath: null, status: 'running', skippedCount, skippedSizeUnavailableCount, failedCount })
      }
    }

    if (tempDir && downloadedCount > 0) {
      const dateStr = new Date().toISOString().slice(0, 10)
      const { filePath: chosenPath, canceled } = await dialog.showSaveDialog(mainWindow!, {
        defaultPath: join(downloadFolder, `Photostream — ${dateStr}.zip`),
        filters: [{ name: 'ZIP Archives', extensions: ['zip'] }]
      })
      if (!canceled && chosenPath) {
        notePicked(chosenPath)
        await zipFolder(tempDir, chosenPath, { source: 'Photostream', exportedAt: new Date().toISOString(), photos: manifestPhotos })
        lastFilePath = chosenPath
      }
    }
  } finally {
    if (tempDir) { try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* ignore */ } }
  }

  const finalStatus = failedCount > 0 || skippedCount > 0 || skippedSizeUnavailableCount > 0 ? 'partial' : 'complete'
  sendProgress({ ...vidNote(), current: total, total, albumTitle, activeTitle: '', latestTitle: '', latestFilePath: zipMode ? lastFilePath : null, status: 'done', skippedCount, skippedSizeUnavailableCount, failedCount, failedPhotos, gonePhotos, smartFilteredCount: preSmartTotal - total })
  if (track) writeBatchLog({ ...vidNote(), createdAt: Date.now(), source: 'Photostream', sourceType: 'photostream', total: preSmartTotal, downloaded: downloadedCount, skippedCollision: skippedCount, failed: failedCount, status: finalStatus, failedPhotos, gonePhotos })
  if (notifyOnComplete && Notification.isSupported()) {
    const body = zipMode
      ? `Saved ${countOf(downloadedCount, 'photo')} from Photostream as a ZIP archive`
      : (skippedCount + skippedSizeUnavailableCount + failedCount) > 0
        ? `Saved ${downloadedCount}, skipped ${skippedCount + skippedSizeUnavailableCount + failedCount} from Photostream`
        : `Saved ${countOf(total, 'photo')} from Photostream`
    new Notification({ title: 'FlickrFetch', body }).show()
  }
  if (openFinderOnComplete && lastFilePath) {
    shell.showItemInFolder(lastFilePath)
  }
}

// Discover IPC handlers
ipcMain.handle('discover:findUser', async (_event, query: string): Promise<DiscoverUser> => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return findDiscoverUser(query, tokenData)
})

ipcMain.handle('discover:getPublicPhotos', async (_event, nsid: string, page: number = 1, sort?: string, search?: PhotoSearchParams) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getPublicPhotos(nsid, tokenData, page, sort, search)
})

ipcMain.handle('discover:getUserAlbums', async (_event, nsid: string, page: number = 1) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getUserPublicAlbums(nsid, tokenData, page)
})

ipcMain.handle('discover:getCollectionTree', async (_event, nsid: string) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getDiscoverCollectionTree(nsid, tokenData)
})

ipcMain.handle('discover:getAlbumPhotos', async (_event, ownerNsid: string, albumId: string, page: number = 1) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getPublicAlbumPhotos(albumId, ownerNsid, tokenData, page)
})

ipcMain.handle('discover:getContacts', async (): Promise<DiscoverContact[]> => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getContacts(tokenData)
})

// Who follows you (#447): Flickr's own followers page, read with the flickr.com sign-in. Read only; nothing is followed or unfollowed here.
ipcMain.handle('discover:followers', async (_e, see: FollowerSee, page: number): Promise<FollowerPage> => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return readFollowerPage(tokenData.nsid, see === 'mutual' ? 'mutual' : 'one-way', typeof page === 'number' ? page : 1)
})
ipcMain.handle('discover:followersMutual', async (): Promise<FollowerPage> => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return readMutual(tokenData.nsid)
})

ipcMain.handle('discover:userTags', async (_e, nsid: string): Promise<{ tag: string; count: number }[]> => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  if (!isNsid(nsid)) return []
  return getUserTags(nsid, tokenData)
})

ipcMain.handle('discover:getMyGroups', async (): Promise<DiscoverGroup[]> => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getUserGroups(tokenData)
})

ipcMain.handle('discover:getGroupPhotos', async (_event, groupId: string, page: number = 1) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getGroupPhotos(groupId, tokenData, page)
})

ipcMain.handle('discover:getInterestingness', async (_event, page: number = 1) => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  return getInterestingness(tokenData, page)
})

ipcMain.handle('discover:downloadPhoto', async (_event, photoId: string, photoTitle: string, downloadSize?: DownloadSize, thumbnailUrl = '', lastUpdate = 0, source = '') => {
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  if (!mainWindow) throw new Error('No window')
  const { fileNaming, metadata, downloadSize: globalDownloadSize } = loadSettings()
  const forcedMetadata = discoverMetadata(metadata)
  // Cancel works here too, and the file is named from the File naming settings, as for your own photos
  const controller = new AbortController()
  activeDownloadController = controller
  try {
    const [sizes, photoInfo] = await Promise.all([
      getPhotoSizes(photoId, tokenData),
      getPhotoInfo(photoId, tokenData)
    ])
    const effectiveSize = downloadSize ?? globalDownloadSize
    // Someone else's photo: the warning about originals only when Flickr offers this one's original and it is not public
    const offersOriginal = sizes.some(s => s.media === 'photo' && s.label === 'Original')
    if (offersOriginal && !(await okToDownloadOriginals(mainWindow, effectiveSize, { kind: 'known', mayHavePrivate: photoInfo.isPublic !== true }))) return { filePath: null }
    const filename = buildFilename(fileNaming, photoId, photoTitle, photoInfo, undefined, effectiveSize)
    const saved = await downloadPhoto(sizes, filename, mainWindow, controller.signal, photoInfo, forcedMetadata, effectiveSize)
    if (saved) writeDiscoverRecord(photoId, lastUpdate, photoTitle, thumbnailUrl, source)
    return { filePath: saved?.filePath ?? null }
  } finally {
    if (activeDownloadController === controller) activeDownloadController = null
  }
})

ipcMain.handle('batch:startDiscoverUser', async (_event, nsid: string, username: string, displayTitle: string, track = true, smartMode?: 'updated' | 'never-downloaded') => {
  // A person's photos include the friends and family ones they share with you, so the warning about originals applies (groups are public)
  if (!(await okToDownloadOriginals(mainWindow, loadSettings().downloadSize, { kind: 'unknown' }))) return
  const { downloadFolder } = loadSettings()
  const safeUsername = safeFolderName(username)
  const discoverFolder = join(downloadFolder, 'Users', safeUsername)
  enqueueBatch({ type: 'discover-user', albumTitle: displayTitle, discoverNsid: nsid, discoverFolder, track, smartMode })
})

ipcMain.handle('batch:startDiscoverGroup', (_event, groupId: string, groupName: string, displayTitle: string, track = true, smartMode?: 'updated' | 'never-downloaded') => {
  const { downloadFolder } = loadSettings()
  const safeGroupName = safeFolderName(groupName)
  const discoverFolder = join(downloadFolder, 'Groups', safeGroupName)
  enqueueBatch({ type: 'discover-group', albumTitle: displayTitle, discoverGroupId: groupId, discoverFolder, track, smartMode })
})

ipcMain.handle('batch:startDiscoverSelected', async (_event, photos: { id: string; title: string }[], displayTitle: string, folderParts: string[], track = true) => {
  if (!(await okToDownloadOriginals(mainWindow, loadSettings().downloadSize, { kind: 'unknown' }))) return
  const { downloadFolder } = loadSettings()
  const safeParts = folderParts.map((s: string) => safeFolderName(s)).filter(Boolean)
  const discoverFolder = join(downloadFolder, ...safeParts)
  ensureDownloadFolder(discoverFolder)
  enqueueBatch({ type: 'discover-selected', photos, albumTitle: displayTitle, discoverFolder, track })
})

ipcMain.handle('batch:retryDiscoverSelected', async (_event, photos: { id: string; title: string }[], albumTitle: string, targetFolder: string) => {
  if (!pathAllowed(targetFolder, loadSettings().downloadFolder)) return   // only a folder the app saved into (#539)
  if (!(await okToDownloadOriginals(mainWindow, loadSettings().downloadSize, { kind: 'unknown' }))) return
  ensureDownloadFolder(targetFolder)
  enqueueBatch({ type: 'discover-selected', photos, albumTitle, discoverFolder: targetFolder, track: true })
})

ipcMain.handle('batch:startCollection', async (_event, collection: import('../shared/types').FlickrCollection) => {
  // Like a single album: one already waiting or downloading is not queued again (a second click would download everything twice)
  let queued = 0, skipped = 0
  if (!(await okToDownloadOriginals(mainWindow, loadSettings().downloadSize, { kind: 'albums', albumIds: collectionAlbums(collection).map(a => a.id) }))) return { queued, skipped }
  for (const { id, title, path } of collectionAlbums(collection)) {
    const already = (activeBatchController !== null && activeBatchAlbumId === id) || batchQueue.some(j => j.type === 'album' && j.albumId === id)
    if (already) { skipped++; continue }
    enqueueBatch({ type: 'album', albumId: id, albumTitle: title, collectionPath: path, track: true })
    queued++
  }
  return { queued, skipped }
})

ipcMain.handle('batch:startAlbum', async (_event, albumId: string, albumTitle: string, photoCount?: number, videoCount?: number, force?: boolean, mediaType?: 'photo' | 'video', privacyFilter?: string, track = true, smartMode?: 'updated' | 'never-downloaded', zipMode?: boolean, videos?: unknown) => {
  if (!force) {
    const isDuplicate =
      (activeBatchController !== null && activeBatchAlbumId === albumId) ||
      batchQueue.some(j => j.type === 'album' && j.albumId === albumId)
    if (isDuplicate) return { alreadyQueued: true }
  }
  if (!(await okToDownloadOriginals(mainWindow, loadSettings().downloadSize, { kind: 'album', albumId, privacyFilter, mediaType }))) return { alreadyQueued: false }
  // Asked again after the check above, which waits on Flickr: a second click meanwhile must not queue the album twice
  if (!force && ((activeBatchController !== null && activeBatchAlbumId === albumId) || batchQueue.some(j => j.type === 'album' && j.albumId === albumId))) return { alreadyQueued: true }
  enqueueBatch({ type: 'album', albumId, albumTitle, photoCount, videoCount, mediaType, privacyFilter, track, smartMode, zipMode, videos: videosApartOf(videos) })
  return { alreadyQueued: false }
})

ipcMain.handle('batch:startSelected', async (_event, photos: { id: string; title: string; seq?: number }[], albumTitle: string, track = true, zipMode?: boolean, folderName?: string, videos?: unknown) => {
  if (!(await okToDownloadOriginals(mainWindow, loadSettings().downloadSize, { kind: 'photos', ids: photos.map(p => p.id) }))) return
  enqueueBatch({ type: 'selected', photos, albumTitle, track, zipMode, folderName: typeof folderName === 'string' ? folderName : undefined, videos: videosApartOf(videos) })
})

// Try again for photos that failed: into the folder the first try used
ipcMain.handle('batch:retrySelected', async (_event, photos: { id: string; title: string; seq?: number }[], albumTitle: string, targetFolder: string) => {
  if (!pathAllowed(targetFolder, loadSettings().downloadFolder)) return   // only a folder the app saved into (#539)
  if (!(await okToDownloadOriginals(mainWindow, loadSettings().downloadSize, { kind: 'photos', ids: photos.map(p => p.id) }))) return
  enqueueBatch({ type: 'selected', photos, albumTitle, track: true, targetFolder })
})

ipcMain.handle('batch:startPhotostream', async (_event, albumTitle: string, track = true, smartMode?: 'updated' | 'never-downloaded', privacyFilter?: string, sort?: string, zipMode?: boolean, mediaType?: 'photo' | 'video', videos?: unknown) => {
  if (!(await okToDownloadOriginals(mainWindow, loadSettings().downloadSize, { kind: 'photostream', privacyFilter }))) return
  enqueueBatch({ type: 'album', albumId: '__photostream__', albumTitle, track, smartMode, privacyFilter, sort, zipMode, mediaType: mediaType === 'photo' || mediaType === 'video' ? mediaType : undefined, videos: videosApartOf(videos) })
})

ipcMain.on('batch:cancel', () => {
  batchQueue = []
  endPause()
  resumeResolve?.()
  resumeResolve = null
  activeBatchController?.abort()
})

ipcMain.on('batch:skipCurrent', () => {
  endPause()
  const r = resumeResolve
  resumeResolve = null
  r?.()
  activeBatchController?.abort()
})

ipcMain.on('batch:pause', () => {
  isPaused = true
  pausedReason = undefined
  pauseController.abort()   // a photo waiting for a busy Flickr stops waiting, and is tried again after Resume
  if (lastBatchProgress) {
    lastBatchProgress = { ...lastBatchProgress, paused: true, pausedReason: undefined }
    mainWindow?.webContents.send('batch:progress', lastBatchProgress)
  }
})

ipcMain.on('batch:resume', () => {
  endPause()
  resumeResolve?.()
  resumeResolve = null
  if (lastBatchProgress) {
    lastBatchProgress = { ...lastBatchProgress, paused: false, pausedReason: undefined }
    mainWindow?.webContents.send('batch:progress', lastBatchProgress)
  }
})

ipcMain.handle('batch:removeFromQueue', (_event, id: string) => {
  batchQueue = batchQueue.filter(j => j.id !== id)
  if (lastBatchProgress) {
    mainWindow?.webContents.send('batch:progress', {
      ...lastBatchProgress,
      paused: isPaused, pausedReason: isPaused ? pausedReason : undefined,
      queuedCount: batchQueue.length,
      queuedAlbums: batchQueue.map(j => ({ id: j.id, title: j.albumTitle, photoCount: j.photoCount, videoCount: j.videoCount }))
    } satisfies BatchProgress)
  }
})

// Open the saved file's location in Finder
ipcMain.on('shell:showInFinder', (_event, filePath: string) => {
  if (!pathAllowed(filePath, loadSettings().downloadFolder)) return   // the download folder or a file saved from a dialog (#539)
  shell.showItemInFolder(filePath)
})

// Open an external URL (mailto, https, etc.) in the default app
ipcMain.on('shell:openExternal', (_event, url: string) => {
  if (!/^(https?:\/\/|mailto:)/i.test(url)) return   // web and email addresses only
  shell.openExternal(url)
})

// Right-click menu on one of your own photos in a grid
ipcMain.on('photo:contextMenu', (_event, photoId: string, media?: string) => {
  if (!mainWindow || !/^\d+$/.test(photoId)) return
  const nsid = ownerNsid()
  const url = nsid ? `https://www.flickr.com/photos/${nsid}/${photoId}` : `https://www.flickr.com/photo.gne?id=${photoId}`
  // Copy photo: an original can take a few seconds to fetch, so a problem is reported in a box rather than silently dropped
  const copyPhoto = (which: 'messages' | 'original') => {
    void copyPhotoImage(photoId, which).then(r => {
      if (r === 'copied' || r === 'superseded' || !mainWindow) return
      if (r === 'smaller') { void dialog.showMessageBox(mainWindow, { type: 'info', message: 'Copied at a smaller size', detail: 'Flickr held back the original file and sent a smaller copy. For full size, sign in to flickr.com in Settings > General > Flickr access.' }); return }
      void dialog.showMessageBox(mainWindow, { type: 'warning', message: 'Couldn\'t copy the photo', detail: r === 'none' ? 'Flickr doesn\'t offer that size of this photo.' : r === 'busy' ? 'Flickr is busy right now. Try again in a minute.' : 'Check your internet connection and try again.' })
    })
  }
  Menu.buildFromTemplate([
    { label: 'Open on Flickr', click: () => { void shell.openExternal(url) } },
    // A failed copy says so instead of leaving the old clipboard to be pasted (#428). A copy that seems to work is checked too: the
    // clipboard is read back to be sure the link is on it
    { label: 'Copy Flickr link', click: () => {
      void Promise.resolve().then(() => clipboard.writeText(url)).then(() => clipboard.readText()).then(t => t === url, () => false).then(ok => {
        if (!ok && mainWindow) void dialog.showMessageBox(mainWindow, { type: 'warning', message: 'Couldn’t copy the link', detail: 'Try again. If it keeps failing, use Open on Flickr and copy the address there.' })
      })
    } },
    ...(media === 'video' ? [] : [
      { label: 'Copy photo (for messages)', click: () => copyPhoto('messages') },
      { label: 'Copy photo (original)', click: () => copyPhoto('original') }
    ]),
    { type: 'separator' },
    { label: "Open in Flickr's organizer", click: () => { void shell.openExternal(batchUrl([photoId])) } }
  ]).popup({ window: mainWindow })
})

// Native confirmation dialog
ipcMain.handle('shell:confirm', async (_event, message: string, detail?: string, confirmLabel?: string) => {
  if (!mainWindow) return false
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    buttons: ['Cancel', confirmLabel || 'OK'],
    defaultId: 1,
    message,
    detail
  })
  return response === 1
})

// Sign out: clear the stored token
// What Sign out would stop, so its box can say so (#538)
ipcMain.handle('auth:running', (): SignOutRunning => {
  let tagEdit: SignOutRunning['tagEdit'] = null
  try { const s = latestProgress()?.state; tagEdit = s === 'running' || s === 'undoing' ? 'running' : s === 'paused' ? 'paused' : null } catch { /* no library yet */ }
  let titles: SignOutRunning['titles'] = null
  try { const s = titleBatchStatus()?.state; titles = titleBatchGoing() ? 'running' : s && HELD.includes(s) ? 'paused' : null } catch { /* no library yet */ }
  return { download: activeBatchController !== null, waiting: batchQueue.length, tagEdit, titles, textSaving: textSaves.pending - titleBatchInHand() > 0, keptReading: keptReading() }
})

// Sign out. With removeData (#538), everything this account keeps on this Mac goes too, after its database is closed, and the editing
// permission is forgotten. Plain Sign out keeps both; the editing permission then works only while this account is signed in again.
ipcMain.handle('auth:signout', async (_e, removeData?: unknown): Promise<SignOutResult> => {
  const remove = removeData === true
  const nsid = loadToken()?.nsid ?? ''
  await endAccountSession()
  let failed: string[] = []
  if (remove && nsid) {
    failed = (await removeAccountData(app.getPath('userData'), nsid, app.getPath('temp'))).failed
    tileCacheRemoved()
    clearEditToken()
  }
  clearToken()
  forgetOwnerNsid()
  return { removed: remove && failed.length === 0, failed }
})

// The bar says when a download is waiting on Flickr before trying a photo again (#472). The next progress update (the photo saved or failed)
// drops it, since each update is built afresh.
onFlickrWait(wait => {
  if (!lastBatchProgress || lastBatchProgress.status !== 'running') return
  lastBatchProgress = { ...lastBatchProgress, waiting: wait ?? undefined }
  mainWindow?.webContents.send('batch:progress', lastBatchProgress)
})

// The grids redraw their downloaded marks when the records change: a download, a clear or a reset (#474). A download writes one record per photo,
// so the news goes out at most every 400 ms rather than once per photo.
let recordsTimer: ReturnType<typeof setTimeout> | null = null
onRecordsChanged(() => {
  if (recordsTimer) return
  recordsTimer = setTimeout(() => { recordsTimer = null; mainWindow?.webContents.send('records:changed') }, 400)
})

// Download history DB
ipcMain.handle('db:getBatchLog', () => getBatchLog())
ipcMain.handle('db:getPhotoRecord', (_event, photoId: string) => getPhotoRecord(photoId))
ipcMain.handle('db:getPhotoRecordsBatch', (_event, photoIds: string[]) => {
  const map = getPhotoRecordsBatch(photoIds)
  return Object.fromEntries(map)
})
// Clears the list of batches only. The record of which photos were downloaded is a separate thing (Photos tab in History) and stays.
ipcMain.handle('db:clearBatchLog', () => clearBatchLog())
ipcMain.handle('db:searchPhotoRecords', (_event, query: { title?: string; photoId?: string; dateMin?: number; dateMax?: number }) => searchPhotoRecords(query))
// The confirmation asks which photos in a download were downloaded before, and where they went (#437). An album's and the photostream's
// photos come from the library list, so the whole album counts, not only the photos loaded on screen.
ipcMain.handle('db:alreadyDownloaded', (_event, scope: DownloadScope): AlreadyDownloaded => {
  const db = getDb()
  let ids: string[] = []
  if ('photoIds' in scope) ids = scope.photoIds
  else if (db && 'albumId' in scope) ids = (db.prepare('SELECT photo_id FROM album_photo WHERE album_id = ?').all(scope.albumId) as { photo_id: string }[]).map(r => r.photo_id)
  else if (db) ids = (db.prepare('SELECT photo_id FROM photo_meta').all() as { photo_id: string }[]).map(r => r.photo_id)
  return alreadyDownloaded(ids)   // .of = how many it looked at, so the confirmation scales by the same count (code review, 8 Dec)
})
// How big a download will be and whether it fits on the disk (#116): a few of its photos are asked of Flickr, the rest estimated from them
ipcMain.handle('downloads:estimate', async (_event, scope: DownloadScope, videoOriginals = false): Promise<DownloadEstimate> => {
  const db = getDb()
  const tokenData = loadToken()
  const { downloadFolder, downloadSize } = loadSettings()
  let ids: string[] = []
  if ('photoIds' in scope) ids = scope.photoIds
  else if (db && 'albumId' in scope) ids = (db.prepare('SELECT photo_id FROM album_photo WHERE album_id = ?').all(scope.albumId) as { photo_id: string }[]).map(r => r.photo_id)
  else if (db) ids = (db.prepare('SELECT photo_id FROM photo_meta').all() as { photo_id: string }[]).map(r => r.photo_id)
  const videos = new Set<string>()
  if (db && ids.length > 0) {
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500)
      for (const r of db.prepare(`SELECT photo_id FROM photo_meta WHERE media = 'video' AND photo_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as { photo_id: string }[]) videos.add(r.photo_id)
    }
  }
  const photoIds = ids.filter(id => !videos.has(id))
  const timeFor = (files: number, bytes: number | null): number | null => (db ? estimateSeconds(db, files, bytes) : null)
  if (!tokenData) return { bytes: null, free: freeSpace(downloadFolder), fit: 'unknown', measured: 0, videosGuessed: videos.size > 0, seconds: timeFor(ids.length, null) }
  return estimateDownload(photoIds, videos.size, downloadFolder, downloadSize, id => getPhotoSizes(id, tokenData), pickSize, videoOriginals, undefined, timeFor)
})
ipcMain.handle('db:deletePhotoRecord', (_event, photoId: string) => deletePhotoRecord(photoId))
ipcMain.handle('db:deletePhotoRecords', (_event, photoIds: string[]) => deletePhotoRecords(photoIds))
ipcMain.handle('db:clearPhotoRecords', (_event, beforeMs?: number, afterMs?: number) => clearPhotoRecords(beforeMs, afterMs))
ipcMain.handle('db:getDiscoverRecordsBatch', (_event, photoIds: string[]) => {
  const map = getDiscoverRecordsBatch(photoIds)
  return Object.fromEntries(map)
})
ipcMain.handle('db:searchDiscoverRecords', (_event, query: { title?: string; photoId?: string; dateMin?: number; dateMax?: number }) => searchDiscoverRecords(query))
ipcMain.handle('db:deleteDiscoverRecord', (_event, photoId: string) => deleteDiscoverRecord(photoId))
ipcMain.handle('db:deleteDiscoverRecords', (_event, photoIds: string[]) => deleteDiscoverRecords(photoIds))
ipcMain.handle('db:clearDiscoverRecords', (_event, beforeMs?: number, afterMs?: number) => clearDiscoverRecords(beforeMs, afterMs))

// One copy of FlickrFetch at a time (#538, #420): the saved sign-ins are read once at startup, and removing an account's data must not pull
// files from under another copy. Opening it again brings the open window forward instead.
const onlyCopy = app.requestSingleInstanceLock()
if (!onlyCopy) app.quit()
app.on('second-instance', () => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

app.whenReady().then(async () => {
  if (!onlyCopy) return
  // First: the saved sign-ins and your own key are read once, with the keychain's newer calls, before anything asks for them (#420)
  await loadSecrets([...SIGN_IN_FILES(), ...KEY_FILES()]).catch(err => logError('Failed to read the saved sign-ins', err))
  forgetCredentialsCache()
  // Before 3.19 one sign-in did every job; with a key of your own saved it is split once (#318). A failure here must never stop the window opening.
  try { splitOldSignIn() } catch (err) { logError('Failed to split the old sign-in', err) }
  const signedIn = loadToken()
  if (signedIn) openAccountDatabase(signedIn.nsid)   // nobody signed in: no database until someone does
  // Build the macOS app menu with a proper About item
  const appName = app.getName()
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: appName,
      submenu: [
        {
          label: 'About FlickrFetch',
          click: () => {
            showAbout()
          }
        },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'Cmd+,',
          click: () => mainWindow?.webContents.send('app:openSettings')
        },
        {
          label: 'History',
          accelerator: 'Cmd+Shift+H',
          click: () => mainWindow?.webContents.send('app:openHistory')
        },
        {
          label: 'Open Downloads Folder',
          accelerator: 'Cmd+Shift+O',
          click: async () => {
            const settings = loadSettings()
            await ensureDownloadFolder(settings.downloadFolder)
            shell.openPath(settings.downloadFolder)
          }
        },
        { type: 'separator' },
        {
          label: 'Sign Out',
          click: () => mainWindow?.webContents.send('app:signOut')
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      // Electron's own Edit menu, plus Find… (3.37, Clara G2): Mac users learn shortcuts from the menus. ⌘F goes to the search box on the screen
      // that's showing, opens Find on this page on the one-photo page, and does nothing on a screen with neither (3.37 UAT)
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: () => mainWindow?.webContents.send('app:find') }
      ]
    },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        {
          label: 'FlickrFetch on GitHub',
          click: () => shell.openExternal('https://github.com/wallyg/FlickrFetch')
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))

  const splash = createSplash()
  createWindow()

  let ready = false
  mainWindow!.once('ready-to-show', () => {
    ready = true
    setTimeout(() => {
      if (!splash.isDestroyed()) splash.close()
      mainWindow?.show()
    }, 1500)
  })
  // If the page stays blank (seen after a keychain prompt held up the start), reload it, and show the window late rather than never (UAT 3.27)
  const started = mainWindow!
  watchStart({
    getURL: () => (started.isDestroyed() ? 'file:' : started.webContents.getURL()),
    reload: () => { if (!started.isDestroyed()) started.webContents.reload() },
    show: () => { if (!started.isDestroyed()) { if (!splash.isDestroyed()) splash.close(); started.show() } },
    isVisible: () => started.isDestroyed() || started.isVisible(),
    ready: () => ready
  })

  if (app.isPackaged) {
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.on('update-available', (info) => {
      mainWindow?.webContents.send('update:available', { version: info.version })
    })
    autoUpdater.checkForUpdates().catch(() => { /* silently ignore network errors */ })
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
      mainWindow!.once('ready-to-show', () => mainWindow!.show())
    }
  })
})

// A title or description still on its way to Flickr (Save and next sends in the background, #407): ask before quitting, and offer to wait for it
let quitAnyway = false
// Quits once a running tag edit has finished the photo in hand and paused (#680), so no photo is left halfway
const quitAfterPause = async (): Promise<void> => {
  try { await Promise.all([pauseTitleBatch(QUIT_PAUSED), pauseTagEditForQuit()]) } catch { /* quit regardless */ }
  quitAnyway = true
  app.quit()
}
app.on('before-quit', (event) => {
  const n = textSaves.pending - titleBatchInHand()   // titles you saved by hand; a fix of many titles has its own question
  if (quitAnyway) return
  // Many titles being fixed (3.42): quitting pauses them after the photo in hand
  const titles = n === 0 ? titleBatchRunning() : null
  if (titles) {
    event.preventDefault()
    const { at, of } = batchAt(titles), back = titles.state === 'undoing'
    const titleOptions: Electron.MessageBoxOptions = {
      type: 'warning',
      message: `${back ? 'Titles are being put back' : 'Titles are being fixed'} (${at.toLocaleString('en-US')} of ${of.toLocaleString('en-US')})`,
      detail: `If you quit, FlickrFetch finishes the photo it's on, then pauses. Next time you open FlickrFetch, press Titles paused at the top of the window, then Resume.`,
      buttons: ["Don't quit", 'Quit'], defaultId: 0, cancelId: 0
    }
    void (mainWindow ? dialog.showMessageBox(mainWindow, titleOptions) : dialog.showMessageBox(titleOptions)).then(r => {
      if (r.response === 1) void quitAfterPause()
    }).catch(() => { void quitAfterPause() })
    return
  }
  // A tag edit running: quitting pauses it, and the queue waits behind it until it's resumed (Clara, 3.38 queue review)
  const edit = n === 0 ? tagEditRunning() : null
  if (edit) {
    event.preventDefault()
    const more = edit.queued > 0 ? `, with ${edit.queued} more queued` : ''
    const tagOptions: Electron.MessageBoxOptions = {
      type: 'warning',
      message: edit.undoing
        ? `Tags are being put back (${edit.done.toLocaleString('en-US')} of ${edit.total.toLocaleString('en-US')} photos)${more}`
        : `A tag edit is running (${edit.done.toLocaleString('en-US')} of ${edit.total.toLocaleString('en-US')} photos)${more}`,
      detail: edit.undoing
        ? `If you quit, FlickrFetch finishes the photo it's on, then stops. Next time you open FlickrFetch, press Undo this edit to finish putting tags back${edit.queued > 0 ? `. The queued edits wait for it` : ''}.`
        : `If you quit, FlickrFetch finishes the photo it's on, then pauses the edit. Next time you open FlickrFetch, press Resume to continue${edit.queued > 0 ? `, and the ${edit.queued === 1 ? 'queued edit runs' : `${edit.queued} queued edits run`} after it` : ''}.`,
      buttons: ["Don't quit", 'Quit'], defaultId: 0, cancelId: 0
    }
    void (mainWindow ? dialog.showMessageBox(mainWindow, tagOptions) : dialog.showMessageBox(tagOptions)).then(r => {
      if (r.response !== 1) return
      void quitAfterPause()
    }).catch(() => { void quitAfterPause() })
    return
  }
  if (n === 0) return
  event.preventDefault()
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    message: n === 1 ? 'A title or description is still being saved to Flickr' : `${n} titles or descriptions are still being saved to Flickr`,
    detail: 'Quitting now can stop a save part way. Undo can still put back anything that was saved.',
    buttons: ['Quit when saved', 'Quit now', 'Cancel'], defaultId: 0, cancelId: 2
  }
  // With the window closed (the app keeps running on a Mac), the question comes up on its own
  void (mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options)).then(async r => {
    if (r.response === 2) return
    if (r.response === 0) await textSaves.idle()
    await quitAfterPause()   // a tag edit running at the same time pauses too (#680)
  }).catch(() => { void quitAfterPause() })
})

app.on('will-quit', async (event) => {
  event.preventDefault()
  closeDatabase()
  await secretsWritten()   // a sign-in or key saved a moment ago is on disk before the app goes (#420)
  await endExifTool()
  app.exit()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
