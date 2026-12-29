import { app, BrowserWindow, WebContentsView, ipcMain, shell } from 'electron'
import type { DownloadItem, Event as ElectronEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { closeSync, existsSync, mkdirSync, openSync, readSync, statSync, unlinkSync } from 'fs'
import { join } from 'path'
import { loadToken } from './auth'
import { getAlbumPhotos, getPhotoInfo, getPhotos } from './flickr'
import { loadSettings } from './settings'
import { buildFilename } from './fileNaming'
import { moveIntoPlace, writeSidecar, sweepStaleParts } from './downloader'
import { newBook, placeFor, type Place } from './savePlace'
import { whoseFile } from './whoseFile'
import { embedMetadata } from './exiftool'
import { looksLikeText } from './originals'
import { dbGeneration, getDb, savedOriginals, writePhotoRecord } from './database'
import { safeFolderName } from './safeName'
import { selectedPlace } from './batchFolder'
import { privacyLevelOf } from '../shared/privacy'
import { webSession, webSignInState, webSignedIn, isFlickrWebUrl, isSignInPage, SIGN_IN_PAGE } from './flickrWeb'
import { isOriginalVideoUrl, readVideoDims, videoExtension, videoIdFromUrl } from './videoFile'
import { savedNote, smallerNote, repeatNote, otherNote, failedNote, nameTakenNote, folderText, FLICKR_DOWNLOAD_RING } from '../shared/saveWindowText'
import type { PhotoInfo, SaveOriginalsRequest, SaveSourceKind, SaveWindowState } from '../shared/types'
import { logError } from './logSafe'

// The save window (#453, 3.28). Apps only get a re-made copy of a video; the owner's Download button on the video's Flickr page still gives the
// original. This window opens each video's page in turn, signed in to flickr.com (the same sign-in as Settings › General › Flickr access). You
// click Download; FlickrFetch catches the file, checks Flickr sent the original (its address names the original file, ".../orig.mov"), files
// it where the matching normal download would go, writes the Flickr details in, records it as "Video Original" and opens the next video.
// FlickrFetch never presses Flickr's buttons itself. Proved on one video on 8 Dec (the caught file matched Wally's Chrome original byte for byte).

export interface VideoToSave { id: string; title: string; seq?: number; folder: string; thumb: string }

interface Job { source: string; sourceKind: SaveSourceKind; videos: VideoToSave[] }

let win: BrowserWindow | null = null
let view: WebContentsView | null = null
let mainWin: () => BrowserWindow | null = () => null

let queue: VideoToSave[] = []
let state: SaveWindowState = blankState('', 'list')
let current: { item: DownloadItem; part: string } | null = null
const smallerIds = new Set<string>()     // videos whose last try came down smaller than the original
let book = newBook()                     // the files saved in this window, so two videos never take one name
let lastSaved: string | null = null
let infoFor: { id: string; info: Promise<PhotoInfo | null> } | null = null
let embeds: Promise<void> = Promise.resolve()
let listening = false

function blankState(source: string, sourceKind: SaveSourceKind): SaveWindowState {
  return { phase: 'loading', source, sourceKind, index: 0, total: 0, currentTitle: '', saved: 0, skipped: 0, smaller: 0, note: null, folders: [] }
}

function send(): void {
  if (win && !win.isDestroyed()) win.webContents.send('saveWin:update', state)
}
function set(patch: Partial<SaveWindowState>): void { state = { ...state, ...patch }; send() }

const pageOf = (id: string, nsid: string): string => `https://www.flickr.com/photos/${encodeURIComponent(nsid)}/${encodeURIComponent(id)}/`

// ---- Which videos ----

/** The videos a request covers, each with its folder and number, leaving out ones whose original is saved when asked. */
export async function resolveVideos(req: SaveOriginalsRequest): Promise<Job> {
  const token = loadToken()
  if (!token) throw new Error('FlickrFetch isn\u2019t connected to your Flickr account. Sign in from the start screen first.')
  const { downloadFolder, fileNaming } = loadSettings()
  const numbered = fileNaming.sequence.position !== 'off'
  let job: Job
  if (req.kind === 'album') {
    // Numbered by place in the whole album, as the album's photos are (#432)
    const folder = join(downloadFolder, safeFolderName(req.albumTitle))
    const videos: VideoToSave[] = []
    let page = 1, pages = 1, at = 0
    do {
      const r = await getAlbumPhotos(req.albumId, token, page)
      for (const p of r.photos) {
        at++
        if (p.media === 'video' && (!req.privacy || req.privacy === 'all' || privacyLevelOf(p) === req.privacy)) videos.push({ id: p.id, title: p.title, seq: at, folder, thumb: p.thumbnailUrl ?? '' })
      }
      pages = r.pages; page++
    } while (page <= pages)
    job = { source: req.albumTitle, sourceKind: 'album', videos }
  } else if (req.kind === 'photostream') {
    const folder = downloadFolder
    const videos: VideoToSave[] = []
    if (numbered) {
      // A number needs the video's place in the whole photostream, so the photostream is read from Flickr
      let page = 1, pages = 1, at = 0
      do {
        const r = await getPhotos(token, page, req.sort?.startsWith('interestingness') ? 'date-posted-desc' : req.sort)
        for (const p of r.photos) { at++; if (p.media === 'video') videos.push({ id: p.id, title: p.title, seq: at, folder, thumb: p.thumbnailUrl ?? '' }) }
        pages = r.pages; page++
      } while (page <= pages)
    } else {
      // No number: the library list is enough, newest upload first
      const rows = (getDb()?.prepare("SELECT photo_id, title, thumb_url FROM photo_meta WHERE media = 'video' ORDER BY date_upload DESC").all() ?? []) as { photo_id: string; title: string; thumb_url: string }[]
      for (const r of rows) videos.push({ id: r.photo_id, title: r.title, folder, thumb: r.thumb_url })
    }
    job = { source: 'your photostream', sourceKind: 'photostream', videos }
  } else {
    const { folder, baseTitle } = selectedPlace({ downloadFolder, albumTitle: req.title, folderName: req.folderName })
    const thumbs = new Map(((getDb()?.prepare("SELECT photo_id, thumb_url FROM photo_meta WHERE media = 'video'").all() ?? []) as { photo_id: string; thumb_url: string }[]).map(r => [r.photo_id, r.thumb_url]))
    job = { source: baseTitle.replace(/ \(\d+ (?:shown|selected)\)$/, ''), sourceKind: 'list', videos: req.videos.map(v => ({ id: v.id, title: v.title, seq: v.seq, folder, thumb: thumbs.get(v.id) ?? '' })) }
  }
  if (req.skipSaved) {
    const saved = savedOriginals(job.videos.map(v => v.id))
    job.videos = job.videos.filter(v => !saved.has(v.id))
  }
  return job
}

// ---- The window ----

/** Opens the save window with these videos, or adds them to the one already open. Returns how many videos it will walk. */
export function openSaveWindow(job: Job): number {
  if (job.videos.length === 0) return 0
  const open = win && !win.isDestroyed()
  const ended = state.phase === 'finished' || state.phase === 'stopped'
  if (open && !ended) {
    // Added to the walk already under way; a video already in it isn't added twice
    const have = new Set(queue.map(v => `${v.id}\n${v.folder}`))
    const more = job.videos.filter(v => !have.has(`${v.id}\n${v.folder}`))
    queue.push(...more)
    set({ total: queue.length })
    win!.focus()
    return more.length
  }
  queue = [...job.videos]
  smallerIds.clear()
  book = newBook()
  lastSaved = null
  state = { ...blankState(job.source, job.sourceKind), total: queue.length, currentTitle: queue[0].title }
  if (!open) createWindow()
  else { view?.setVisible(true); send(); win!.focus() }
  void openVideo()
  return queue.length
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1120, height: 820, minWidth: 720, minHeight: 560, title: 'Save video originals', show: false,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }   // sandbox written out (#539)
  })
  const appUrl = process.env['ELECTRON_RENDERER_URL']
  if (appUrl) void win.loadURL(`${appUrl}#save-window`)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'save-window' })
  // The window's own page never goes anywhere else
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.once('ready-to-show', () => win?.show())

  // Flickr's pages, in the flickr.com sign-in, with no access to FlickrFetch: no preload, sandboxed
  const v = new WebContentsView({ webPreferences: { partition: 'persist:flickr-web', sandbox: true, contextIsolation: true, nodeIntegration: false } })
  view = v
  win.contentView.addChildView(v)
  v.setBounds({ x: 0, y: 0, width: 0, height: 0 })   // placed when the page says where (saveWin:bounds)
  const wc = v.webContents
  wc.on('will-navigate', (e, url) => { if (!isFlickrWebUrl(url)) e.preventDefault() })
  wc.on('will-redirect', (e, url) => { if (!isFlickrWebUrl(url)) e.preventDefault() })
  // A Download link that opens a new tab: fetched here instead, so the download is caught; any other new tab stays closed
  wc.setWindowOpenHandler(({ url }) => { if (videoIdFromUrl(url)) wc.downloadURL(url); return { action: 'deny' } })
  wc.on('did-navigate', (_e, url) => onNavigated(url))
  wc.on('did-finish-load', () => {
    if (state.phase === 'loading') set({ phase: 'ready' })
    // Ring Flickr's download arrow on a video page (3.28 UAT note 10): a style rule only, re-added for each page Flickr loads
    const url = wc.getURL()
    if (isFlickrWebUrl(url) && !isSignInPage(url)) wc.insertCSS(FLICKR_DOWNLOAD_RING).catch(() => { /* no ring: the words still say where */ })
  })

  if (!listening) { webSession().on('will-download', onWillDownload); listening = true }

  win.on('close', () => { if (state.phase !== 'finished' && state.phase !== 'stopped') stop() })
  win.on('closed', () => {
    webSession().removeListener('will-download', onWillDownload)
    listening = false
    // Flickr's page is closed with the window, not left running in the background (dev check)
    try { if (!v.webContents.isDestroyed()) v.webContents.close() } catch { /* already gone */ }
    win = null
    view = null
  })
}

function onNavigated(url: string): void {
  if (isSignInPage(url)) { if (state.phase !== 'signin') set({ phase: 'signin', note: null }); return }
  if (state.phase === 'signin') {
    // Left Flickr's sign-in pages: check with Flickr, then open the video
    void webSignedIn().then(ok => { if (ok && state.phase === 'signin') void openVideo() })
  }
}

async function openVideo(): Promise<void> {
  const v = queue[state.index]
  if (!v || !view) return
  const token = loadToken()
  if (!token) return
  set({ phase: 'loading', currentTitle: v.title, receivedBytes: undefined, totalBytes: undefined })
  infoFor = { id: v.id, info: getPhotoInfo(v.id, token).catch(() => null) }
  if ((await webSignInState()) === 'no') {
    set({ phase: 'signin' })
    void view?.webContents.loadURL(SIGN_IN_PAGE)
    return
  }
  void view?.webContents.loadURL(pageOf(v.id, token.nsid))
}

function next(): void {
  if (state.index + 1 >= queue.length) { finish('finished'); return }
  state = { ...state, index: state.index + 1 }
  void openVideo()
}

function finish(phase: 'finished' | 'stopped'): void {
  view?.setVisible(false)
  void view?.webContents.loadURL('about:blank')
  set({ phase, receivedBytes: undefined, totalBytes: undefined })
}

/** Skip: leaves this video for later and opens the next. One that came down smaller counts as that. */
export function skip(): void {
  if (state.phase === 'finished' || state.phase === 'stopped') return
  const v = queue[state.index]
  if (current) { current.item.cancel(); current = null }
  if (v && smallerIds.has(v.id)) set({ smaller: state.smaller + 1, note: null })
  else set({ skipped: state.skipped + 1, note: null })
  next()
}

/** Stop: keeps what's saved; a video saving now is stopped and its half file removed. */
export function stop(): void {
  if (state.phase === 'finished' || state.phase === 'stopped') return
  if (current) { current.item.cancel(); current = null }
  finish('stopped')
}

// ---- Catching the download ----

function onWillDownload(_e: ElectronEvent, item: DownloadItem, wc: WebContents): void {
  if (!view || wc !== view.webContents) return   // not the save window's: left as it is
  const v = queue[state.index]
  const chain = item.getURLChain?.() ?? [item.getURL()]
  const last = chain[chain.length - 1] ?? item.getURL()
  if (current) { item.cancel(); set({ note: repeatNote }); return }
  if (!v || state.phase === 'finished' || state.phase === 'stopped' || !chain.some(u => videoIdFromUrl(u) === v.id)) { item.cancel(); set({ note: otherNote }); return }

  const ext = videoExtension(last, item.getFilename()) ?? 'mov'
  try { mkdirSync(v.folder, { recursive: true }) } catch { /* the save below reports it */ }
  sweepStaleParts(v.folder)
  // Arrives under a temporary name in the album's folder; it takes its real name once it's checked (caught)
  const part = join(v.folder, `${v.id}-original.${ext}.part`)
  item.setSavePath(part)
  current = { item, part }
  set({ phase: 'saving', note: null, receivedBytes: 0, totalBytes: item.getTotalBytes() || undefined })
  item.on('updated', () => { if (current?.item === item) set({ receivedBytes: item.getReceivedBytes(), totalBytes: item.getTotalBytes() || undefined }) })
  item.once('done', (_ev, how) => {
    const mine = current?.item === item
    if (how !== 'completed') {
      if (mine) current = null
      try { if (existsSync(part)) unlinkSync(part) } catch { /* nothing to remove */ }
      if (mine && how === 'interrupted') set({ phase: 'ready', note: failedNote('The download stopped partway.') })
      return
    }
    // Still "saving" until it's checked and named, so a second click meanwhile is turned away
    void caught(v, part, ext, last, item.getMimeType()).finally(() => { if (current?.item === item) current = null })
  })
}

/** A finished download: checked, named, recorded, and the next video opened. A smaller copy is deleted and this video stays open. */
async function caught(v: VideoToSave, part: string, ext: string, url: string, mime: string): Promise<void> {
  // Skip or Stop pressed meanwhile: what came down is still dealt with, but the window has moved on
  const at = state.index
  const live = (): boolean => state.index === at && state.phase !== 'finished' && state.phase !== 'stopped'
  const fail = (why: string): void => {
    try { if (existsSync(part)) unlinkSync(part) } catch { /* nothing to remove */ }
    if (live()) set({ phase: 'ready', note: failedNote(why) })
  }
  let bytes = 0
  try { bytes = statSync(part).size } catch { fail('The file couldn’t be found.'); return }
  if (bytes === 0) { fail('Flickr sent an empty file.'); return }
  try {
    const head = Buffer.alloc(64)
    const fd = openSync(part, 'r')
    try { readSync(fd, head, 0, 64, 0) } finally { closeSync(fd) }
    if (looksLikeText(head) || /^text\//i.test(mime)) { fail('Flickr sent a web page, not the video.'); return }
  } catch { fail('The file couldn’t be read.'); return }

  const dims = readVideoDims(part)
  if (!isOriginalVideoUrl(url)) {
    try { unlinkSync(part) } catch { /* already gone */ }
    smallerIds.add(v.id)
    if (live()) set({ phase: 'ready', note: smallerNote(v.title, dims, bytes) })
    return
  }
  // Named as the normal download of this video would be: the File naming settings (its date from Flickr), its number in the album or
  // selection, and the original's size token
  const library = dbGeneration()
  const info = infoFor?.id === v.id ? await infoFor.info : null
  const { fileNaming, conflictBehavior } = loadSettings()
  const name = buildFilename(fileNaming, v.id, v.title, info ?? { id: v.id, title: v.title, description: '', tags: [], dateTaken: null, latitude: null, longitude: null, ownerName: '', ownerPathAlias: '', license: '', isPrivate: false }, v.seq, 'original')
  // The same rule as every download (#350): only an older copy of this video is ever replaced
  const place = (): Promise<Place> => placeFor({ folder: v.folder, name, ext, photoId: v.id, behavior: conflictBehavior, book, whose: whoseFile })
  let moved: string | null
  try { moved = (await moveIntoPlace({ part, place: await place(), again: place, media: 'video', label: 'Video Original', photoId: v.id, book })).path } catch (err) { fail(`The file couldn’t be saved (${(err as Error).message}).`); return }
  if (!moved) {
    try { unlinkSync(part) } catch { /* already gone */ }
    if (live()) { set({ skipped: state.skipped + 1, note: nameTakenNote }); next() }
    return
  }
  const target = moved
  smallerIds.delete(v.id)
  lastSaved = target
  if (dbGeneration() === library) writePhotoRecord(v.id, 0, v.title, v.thumb, { label: 'Video Original', width: dims?.width ?? 0, height: dims?.height ?? 0, limited: false }, target)
  const where = folderText(v.folder, app.getPath('home'))
  const folders = state.folders.includes(where) ? state.folders : [...state.folders, where]
  const more = state.index + 1 < queue.length
  set({ saved: state.saved + 1, folders, note: savedNote(v.title, dims, bytes, where, more) })
  mainWin()?.webContents.send('videos:saved')
  // The Flickr details go into the file while the next video opens (a big original takes a moment)
  embeds = embeds.then(async () => {
    const i = info
    if (!i) return
    const { metadata } = loadSettings()
    try { await embedMetadata(target, i, metadata) } catch (err) { logError(`ExifTool video original`, err) }
    writeSidecar(target, i, metadata)
  })
  if (live()) next()
}

/** True while the save window is walking videos (open, not finished or stopped). Photo downloads wait meanwhile (3.28 dev check): both use
 *  the flickr.com sign-in, and Flickr answered the photos' originals with "too many requests" while the window loaded video pages. */
export function saveWindowBusy(): boolean {
  return !!win && !win.isDestroyed() && state.phase !== 'finished' && state.phase !== 'stopped'
}

/** True while a video's file is coming down (for the quit question, #769). */
export const videoSavingNow = (): boolean => current !== null

// ---- Talking to the window's page ----

const fromSaveWindow = (e: IpcMainInvokeEvent | Electron.IpcMainEvent): boolean => !!win && e.sender === win.webContents

export function registerVideoSaverIpc(getMain: () => BrowserWindow | null): void {
  mainWin = getMain
  ipcMain.handle('videos:saveOriginals', async (_e, req: SaveOriginalsRequest): Promise<{ count: number; error?: string }> => {
    try { return { count: openSaveWindow(await resolveVideos(req)) } } catch (err) { return { count: 0, error: (err as Error).message } }
  })
  ipcMain.handle('saveWin:state', e => (fromSaveWindow(e) ? state : null))
  ipcMain.on('saveWin:bounds', (e, r: { x: number; y: number; width: number; height: number }) => {
    if (!fromSaveWindow(e) || !view) return
    view.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) })
  })
  ipcMain.on('saveWin:skip', e => { if (fromSaveWindow(e)) skip() })
  ipcMain.on('saveWin:stop', e => { if (fromSaveWindow(e)) stop() })
  ipcMain.on('saveWin:showInFinder', e => {
    if (!fromSaveWindow(e)) return
    if (lastSaved && existsSync(lastSaved)) shell.showItemInFolder(lastSaved)
    else if (queue[0]) void shell.openPath(queue[0].folder)
  })
  ipcMain.on('saveWin:openList', e => {
    if (!fromSaveWindow(e)) return
    const m = mainWin()
    if (m) { if (m.isMinimized()) m.restore(); m.show(); m.focus(); m.webContents.send('app:openVideoOriginals') }
  })
  ipcMain.on('saveWin:close', e => { if (fromSaveWindow(e)) win?.close() })
}
