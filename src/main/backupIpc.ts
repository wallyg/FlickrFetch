import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { dirname, join } from 'path'
import type Database from 'better-sqlite3'
import { writeBackup, readBackup, summarize, summarizeCurrent, restoreTables, settingsToRestore, restoreAuditFiles, BACKUP_EXTENSION, type Backup, type BackupSummary } from './backup'
import { notePicked } from './pickedPaths'
import { loadSettings, saveSettings } from './settings'
import { mkdirSync } from 'fs'
import { auditsPage, AUDITS_FOLDER } from './myAudits'
import { checkSettingsOf, getTagIndexStatus } from './tagIndex'
import { ALBUMS_DDL } from './albumSync'
import { ensureCorrectionTables } from './correctionLog'
import { ensureFixTables } from './fixRecord'
import { keptTables } from './keptPeople'
import { historyTables } from './libraryHistory'
import { ensureTextEditTable } from './textEdit'
import { ensureVideoTable, FIX_DDL } from './videoDetails'
import { SPEED_DDL } from './downloadSpeed'
import { ensureTagEditTables } from './tagEdit'
import { ensureAuditTables } from './tagAudit'
import { ensureFineTables } from './fineReasons'
import { ensureTitleSpellingTables } from './titleSpelling'
import { ensureTidyTables } from './titleTidy'
import { ensurePhotoSizeTable } from './photoSizes'
import { logError } from './logSafe'

// Back up and restore (#578): the requests behind Settings › General › Your data on this Mac, the remove step's "Save a backup first…" and
// Health Check's "Restore from a backup…".

const two = (n: number): string => String(n).padStart(2, '0')
const today = (d = new Date()): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
const clock = (d = new Date()): string => `${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`
const safe = (s: string): string => s.normalize('NFC').replace(/[/\\:*?"<>|]/g, '_').trim().slice(0, 60) || 'account'

/** Every table a restore writes into, made with the app's own definitions (never ones from the file). */
export function ensureAllTables(db: Database.Database): void {
  getTagIndexStatus()   // tag tables, photo_meta, tag_indexed_photo, tag_index_meta
  db.exec(ALBUMS_DDL)
  ensureCorrectionTables(db); ensureFixTables(db); keptTables(db); historyTables(db); ensureTextEditTable(db)
  ensureVideoTable(db); db.exec(FIX_DDL); db.exec(SPEED_DDL)
  ensureTagEditTables(); ensureAuditTables(); ensureFineTables(); ensureTitleSpellingTables(db); ensureTidyTables(db); ensurePhotoSizeTable(db)
}

export interface DataBackupDeps {
  getWindow: () => BrowserWindow | null
  getDb: () => Database.Database | null
  signedIn: () => { nsid: string; username: string } | null
  busy: () => string | null          // why a restore must wait (a download, an edit, an Update), or null
  hold: (on: boolean) => void        // no edit of titles or tags may start while a restore goes on; false: it didn't happen
  reopen: (nsid: string) => void     // closes and opens the account's database again, so nothing remembered from before is reused
}

let pending: { backup: Backup } | null = null

/** Backups go in a Backups folder inside the FlickrFetch download folder (owner, 3.34 UAT): everything FlickrFetch makes about the library in
 *  one place, moving with the photos. Documents when that folder can't be made. */
export function backupsFolder(): string {
  const dl = loadSettings().downloadFolder
  if (dl) {
    const f = join(dl, 'Backups')
    try { mkdirSync(f, { recursive: true }); return notePicked(f) } catch { /* fall back below */ }
  }
  return app.getPath('documents')
}

function infoFor(deps: DataBackupDeps, withLocation: boolean): Parameters<typeof writeBackup>[2] {
  const who = deps.signedIn()!
  const page = auditsPage()
  return { app: app.getVersion(), createdAt: Date.now(), nsid: who.nsid, username: who.username, withLocation, settings: checkSettingsOf(loadSettings() as unknown as Record<string, unknown>), auditsFolder: page ? dirname(page) : null }
}

export function registerDataBackupIpc(deps: DataBackupDeps): void {
  ipcMain.handle('dataBackup:save', async (_e, withLocation: unknown): Promise<{ path: string; photos: number } | { error: string } | null> => {
    const db = deps.getDb(), who = deps.signedIn()
    if (!db || !who) return { error: 'Sign in first.' }
    const win = deps.getWindow()
    const options: Electron.SaveDialogOptions = { title: 'Save a backup of your FlickrFetch data', defaultPath: join(backupsFolder(), `FlickrFetch backup ${safe(who.username)} ${today()}.${BACKUP_EXTENSION}`), filters: [{ name: 'FlickrFetch backup', extensions: [BACKUP_EXTENSION] }] }
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    try { return await writeBackup(db, notePicked(picked.filePath), infoFor(deps, withLocation === true)) } catch (err) {
      logError('Backup failed', err)
      return { error: 'Couldn\'t save the backup. Check there is room on the disk, then try again.' }
    }
  })

  ipcMain.handle('dataBackup:inspect', async (): Promise<{ backup: BackupSummary; current: ReturnType<typeof summarizeCurrent> } | { error: string } | null> => {
    pending = null
    const db = deps.getDb(), who = deps.signedIn()
    if (!db || !who) return { error: 'Sign in first, with the Flickr account the backup belongs to.' }
    const win = deps.getWindow()
    const options: Electron.OpenDialogOptions = { title: 'Choose a FlickrFetch backup', defaultPath: backupsFolder(), properties: ['openFile'], filters: [{ name: 'FlickrFetch backup', extensions: [BACKUP_EXTENSION] }] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    try {
      const backup = readBackup(picked.filePaths[0])
      if (backup.account.nsid !== who.nsid) return { error: `This backup belongs to another Flickr account${backup.account.username ? ` (${String(backup.account.username).slice(0, 60)})` : ''}, so it can't be restored while you're signed in as ${who.username}. Sign in as ${backup.account.username ? String(backup.account.username).slice(0, 60) : 'that account'} to restore it.` }
      pending = { backup }
      return { backup: summarize(backup), current: summarizeCurrent(db) }
    } catch (err) { return { error: err instanceof Error ? err.message : 'Couldn\'t read that file.' } }
  })

  ipcMain.handle('dataBackup:cancel', () => { pending = null })

  ipcMain.handle('dataBackup:restore', async (): Promise<{ ok: true; savedCurrent: string; auditsFolder: string | null } | { error: string }> => {
    const db = deps.getDb(), who = deps.signedIn()
    if (!db || !who) return { error: 'Sign in first.' }
    if (!pending) return { error: 'Choose the backup again.' }
    const wait = deps.busy()
    if (wait) return { error: wait }
    const { backup } = pending
    deps.hold(true)   // no edit starts from here on; the restore empties their queue (Vera, 3.44 rules 13 and 15)
    // First, what's here now goes into a backup file you can see, with photo locations (it stays on this Mac)
    const savedCurrent = notePicked(join(backupsFolder(), `FlickrFetch backup before restore ${safe(who.username)} ${today()} ${clock()}.${BACKUP_EXTENSION}`))
    try { await writeBackup(db, savedCurrent, infoFor(deps, true)) } catch (err) {
      logError('Backup before restore failed', err)
      deps.hold(false)
      return { error: 'Couldn\'t save a copy of what\'s here now, so nothing was restored. Free up space on your Mac, then press Restore again.' }
    }
    const now = deps.busy()   // something queued may have started while the copy was saved (Vera, 3.42)
    if (now) { deps.hold(false); return { error: now } }
    try {
      ensureAllTables(db)
      restoreTables(db, backup, who.nsid)
      const current = loadSettings() as unknown as Record<string, unknown>
      const restored = settingsToRestore(current, backup.settings)
      if (Object.keys(restored).length) saveSettings({ ...current, ...restored } as unknown as ReturnType<typeof loadSettings>)
      const auditsFolder = notePicked(restoreAuditFiles(join(app.getPath('userData')), backup.audits?.files))
      pending = null
      deps.reopen(who.nsid)
      return { ok: true, savedCurrent, auditsFolder }
    } catch (err) {
      logError('Restore failed', err)
      deps.hold(false)
      return { error: `Couldn't restore that backup. What was here before is saved in ${savedCurrent.split('/').pop()}.` }
    }
  })
}

export { AUDITS_FOLDER }
