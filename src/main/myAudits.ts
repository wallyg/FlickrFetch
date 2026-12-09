import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { execFile } from 'child_process'
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'fs'
import { dirname, join, sep } from 'path'
import { fileURLToPath } from 'url'
import type { MyAuditsResult } from '../shared/types'

// A link from Health Check to a personal audits page (#384). Some audits are too particular to one library to build into the app, so they live on
// a page its owner keeps for themself. The link shows only when that page is in FlickrFetch's data folder:
//   my-audits/index.html        the page (it may be a link to a page kept somewhere else)
//   my-audits/refresh.command   optional: run first, so the page reflects the latest Update; it should end with an error code if it fails
// Only that one script is ever run. No path comes from settings, from the page or from the screen.

export const AUDITS_FOLDER = 'my-audits'
export const AUDITS_PAGE = 'index.html'
export const AUDITS_SCRIPT = 'refresh.command'
export const REFRESH_LIMIT_MS = 2 * 60_000

const dataFolder = (): string => join(app.getPath('userData'), AUDITS_FOLDER)

/** The page to open, following a link to wherever it really is. null when there is none, or what is there is not a web page. */
export function auditsPage(folder: string = dataFolder()): string | null {
  try {
    const real = realpathSync(join(folder, AUDITS_PAGE))
    return /\.html?$/i.test(real) && statSync(real).isFile() ? real : null
  } catch { return null }
}

/** Runs the refresh script if there is one. True if it was there and failed or ran too long. */
function refreshFailed(folder: string, limit: number): Promise<boolean> {
  const script = join(folder, AUDITS_SCRIPT)
  if (!existsSync(script)) return Promise.resolve(false)
  return new Promise(done => {
    // NO_OPEN: the app opens the page itself once the script has finished
    execFile('/bin/bash', [script], { cwd: folder, timeout: limit, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, NO_OPEN: '1' } }, (err, _out, errorOutput) => {
      if (err) console.error('My audits refresh failed:', String(errorOutput).trim() || err.message)
      done(!!err)
    })
  })
}

let running: Promise<MyAuditsResult> | null = null

/** Refreshes the page and opens it (3.27: in its own FlickrFetch window, #451). A failed refresh still opens the page as it was. A second press while
 *  one is under way joins it. */
export function openMyAudits(folder: string = dataFolder(), open: (path: string) => Promise<string> = showInWindow, limit: number = REFRESH_LIMIT_MS): Promise<MyAuditsResult> {
  running ??= (async (): Promise<MyAuditsResult> => {
    if (!auditsPage(folder)) return { opened: false, refreshFailed: false }
    const failed = await refreshFailed(folder, limit)
    const page = auditsPage(folder)
    return { opened: !!page && (await open(page)) === '', refreshFailed: failed }   // openPath answers with an error message, empty when it opened
  })().finally(() => { running = null })
  return running
}

// ── The audits window (#451, 3.27) ───────────────────────────────────────────
// The page opens in a FlickrFetch window, not the browser. Links to Flickr still open in the browser. The window's own preload (preload/audits.ts)
// lets the page refresh itself and keep the photos you ignore, in my-audits/ignores.txt, FlickrFetch's own folder; the page's refresh script
// moves them into its settings file (audits.txt), so they last.

let auditsWin: BrowserWindow | null = null

/** Opens the page in the audits window, or reloads it there if the window is open. Answers '' when it opened, like shell.openPath. */
export function showInWindow(page: string): Promise<string> {
  if (auditsWin && !auditsWin.isDestroyed()) {
    return auditsWin.loadFile(page).then(() => { auditsWin?.show(); auditsWin?.focus(); return '' }, (err: Error) => err.message)
  }
  const win = new BrowserWindow({
    width: 1200, height: 860, minWidth: 560, minHeight: 420, title: 'My audits', show: false,
    webPreferences: { preload: join(__dirname, '../preload/audits.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  auditsWin = win
  win.on('closed', () => { if (auditsWin === win) auditsWin = null })
  // Flickr links (organizer batches, photo pages, searches) open in your browser, where you're signed in; the window never leaves the page
  const external = (url: string): boolean => { if (/^https?:\/\//i.test(url)) { void shell.openExternal(url); return true } return false }
  win.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' } })
  // Local pages open here only from the page's own folder, since every page here gets the window's preload (refresh, ignores)
  const home = dirname(page) + sep
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('file:') && insideFolder(url, home)) return
    event.preventDefault(); external(url)
  })
  win.once('ready-to-show', () => win.show())
  // A page that fails to load would leave the window hidden but alive, which stops the app quitting on Windows and Linux
  return win.loadFile(page).then(() => '', (err: Error) => { if (!win.isDestroyed() && !win.isVisible()) win.destroy(); return err.message })
}

/** Whether a file: address is inside the folder (which ends with a separator) */
export function insideFolder(url: string, folder: string): boolean {
  try { return fileURLToPath(url.split('#')[0].split('?')[0]).startsWith(folder) } catch { return false }
}

export const PENDING_IGNORES = 'ignores.txt'
export const IGNORES_MARK = '# My Flickr audits: ignores saved from the page'   // the refresh script reads only a file that starts with this
export interface PendingIgnore { list: string; photo: string; title: string }

const oneLine = (s: unknown): string => String(s ?? '').replace(/[\r\n]+/g, ' ').trim()

/** The ignores saved since the last refresh moved them into the page's settings */
export function readIgnores(folder: string = dataFolder()): PendingIgnore[] {
  let lines: string[]
  try { lines = readFileSync(join(folder, PENDING_IGNORES), 'utf8').split('\n') } catch { return [] }
  if (lines[0]?.trim() !== IGNORES_MARK) return []
  return lines.slice(1).flatMap(line => {
    if (!line.startsWith('ignore:')) return []
    const [body, title = ''] = line.slice('ignore:'.length).split('  #')
    const at = body.lastIndexOf('=')
    const list = body.slice(0, at).trim(), photo = body.slice(at + 1).trim()
    return list && /^\d+$/.test(photo) ? [{ list, photo, title: title.trim() }] : []
  })
}
function writeIgnores(folder: string, rows: PendingIgnore[]): void {
  writeFileSync(join(folder, PENDING_IGNORES), [IGNORES_MARK, ...rows.map(r => `ignore: ${r.list} = ${r.photo}${r.title ? `  # ${r.title}` : ''}`)].join('\n') + '\n')
}
/** Keeps one ignored photo. Only a photo number, and a list name and title on one line each, are accepted from the page. */
export function addIgnore(folder: string, list: unknown, photo: unknown, title: unknown): boolean {
  const l = oneLine(list), p = oneLine(photo), t = oneLine(title).replace(/\s+/g, ' ')   // one space at most, so the title can't hold the "  #" that starts it
  if (!l || l.includes('  #') || !/^\d+$/.test(p)) return false
  const rows = readIgnores(folder)
  if (!rows.some(r => r.list === l && r.photo === p)) writeIgnores(folder, [...rows, { list: l, photo: p, title: t }])
  return true
}
/** Keeps a whole group at once (a section or an album group on the page): one list, many photos, one write. Answers how many were taken. */
export function addIgnores(folder: string, list: unknown, items: unknown): number {
  const l = oneLine(list)
  if (!l || l.includes('  #') || !Array.isArray(items)) return 0
  const rows = readIgnores(folder), have = new Set(rows.filter(r => r.list === l).map(r => r.photo))
  let taken = 0
  for (const it of items.slice(0, 20_000)) {
    const p = oneLine((it as { photo?: unknown })?.photo), t = oneLine((it as { title?: unknown })?.title).replace(/\s+/g, ' ')
    if (!/^\d+$/.test(p)) continue
    taken++
    if (!have.has(p)) { have.add(p); rows.push({ list: l, photo: p, title: t }) }
  }
  if (taken > 0) writeIgnores(folder, rows)
  return taken
}
/** Brings a whole group back, if it hasn't been moved into the page's settings yet. Answers how many came back. */
export function removeIgnores(folder: string, list: unknown, photos: unknown): number {
  if (!Array.isArray(photos)) return 0
  const l = oneLine(list), drop = new Set(photos.map(p => oneLine(p)))
  const rows = readIgnores(folder), kept = rows.filter(r => !(r.list === l && drop.has(r.photo)))
  if (kept.length !== rows.length) writeIgnores(folder, kept)
  return rows.length - kept.length
}
/** Brings one back, if it hasn't been moved into the page's settings yet */
export function removeIgnore(folder: string, list: unknown, photo: unknown): boolean {
  const rows = readIgnores(folder), l = oneLine(list), p = oneLine(photo)
  const kept = rows.filter(r => !(r.list === l && r.photo === p))
  if (kept.length === rows.length) return false
  writeIgnores(folder, kept)
  return true
}

export function registerMyAuditsIpc(): void {
  ipcMain.handle('audits:hasMine', () => auditsPage() !== null)
  ipcMain.handle('audits:openMine', () => openMyAudits())
  // Only the audits window may use these
  const fromWindow = (e: Electron.IpcMainInvokeEvent): boolean => !!auditsWin && !auditsWin.isDestroyed() && e.sender === auditsWin.webContents
  ipcMain.handle('auditsWin:refresh', async e => {
    if (!fromWindow(e)) return { refreshed: false }
    const r = await openMyAudits()
    return { refreshed: r.opened && !r.refreshFailed }
  })
  ipcMain.handle('auditsWin:lastRefreshed', e => { if (!fromWindow(e)) return null; const page = auditsPage(); try { return page ? statSync(page).mtimeMs : null } catch { return null } })
  ipcMain.handle('auditsWin:ignored', e => (fromWindow(e) ? readIgnores() : []))
  ipcMain.handle('auditsWin:ignore', (e, list: unknown, photo: unknown, title: unknown) => fromWindow(e) && addIgnore(dataFolder(), list, photo, title))
  ipcMain.handle('auditsWin:ignoreAll', (e, list: unknown, items: unknown) => (fromWindow(e) ? addIgnores(dataFolder(), list, items) : 0))
  ipcMain.handle('auditsWin:unignoreAll', (e, list: unknown, photos: unknown) => (fromWindow(e) ? removeIgnores(dataFolder(), list, photos) : 0))
  ipcMain.handle('auditsWin:unignore', (e, list: unknown, photo: unknown) => fromWindow(e) && removeIgnore(dataFolder(), list, photo))
}
