import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { execFile } from 'child_process'
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import type { MyAuditsResult } from '../shared/types'
import { logError } from './logSafe'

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
      if (err) logError('My audits refresh failed', String(errorOutput).trim() || err.message)
      done(!!err)
    })
  })
}

let running: Promise<MyAuditsResult> | null = null

/** Opens the page at once, as it was last made (3.27: in its own FlickrFetch window, #451), then refreshes it in the background (3.35 UAT: waiting
 *  for the refresh made the window slow to open). When the refresh ends, `refreshed` is told whether it worked; the window then offers the newer
 *  page instead of reloading under you. A second press while a refresh is under way doesn't start another. */
export async function openMyAudits(folder: string = dataFolder(), open: (path: string) => Promise<string> = showInWindow, limit: number = REFRESH_LIMIT_MS,
  refreshed: (ok: boolean) => void = tellWindow): Promise<MyAuditsResult> {
  const page = auditsPage(folder)
  if (!page) return { opened: false, refreshFailed: false }
  const opened = (await open(page)) === ''   // openPath answers with an error message, empty when it opened
  if (opened && !running) {
    running = refreshFailed(folder, limit).then(failed => { refreshed(!failed); return { opened: true, refreshFailed: failed } }).finally(() => { running = null })
  }
  return { opened, refreshFailed: false }
}
/** Tells the audits window the refresh has ended, so it can offer the newer page. */
function tellWindow(ok: boolean): void { if (auditsWin && !auditsWin.isDestroyed()) auditsWin.webContents.send('auditsWin:refreshed', ok) }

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
  // Only the page itself loads here; another local file (a CSV beside it) opens in its own app, so the window's connection stays with the page
  const own = pathToFileURL(page).href
  win.webContents.on('will-navigate', (event, url) => {
    if (url.split('#')[0] === own) return
    event.preventDefault()
    if (url.startsWith('file:')) void shell.openPath(fileURLToPath(url))
    else external(url)
  })
  win.webContents.on('found-in-page', (_event, r) => { if (!win.isDestroyed()) win.webContents.send('auditsWin:found', { active: r.activeMatchOrdinal, matches: r.matches }) })
  win.once('ready-to-show', () => win.show())
  return win.loadFile(page).then(() => '', (err: Error) => err.message)
}

export const PENDING_IGNORES = 'ignores.txt'
export const IGNORES_MARK = '# My Flickr audits: ignores saved from the page'   // the refresh script reads only a file that starts with this
export interface PendingIgnore { list: string; photo: string; title: string }

const oneLine = (s: unknown): string => String(s ?? '').replace(/[\r\n]+/g, ' ').trim()

const NOT_RULE = 'not a rule:'   // a Rules to consider suggestion you said no to (code review 3.27): one line for the suggestion, not one per photo

function pendingLines(folder: string): string[] {
  let lines: string[]
  try { lines = readFileSync(join(folder, PENDING_IGNORES), 'utf8').split('\n') } catch { return [] }
  return lines[0]?.trim() === IGNORES_MARK ? lines.slice(1) : []
}

/** The suggestions marked Not a rule since the last refresh moved them into the page's settings */
export function readNotRules(folder: string = dataFolder()): string[] {
  return pendingLines(folder).filter(l => l.startsWith(NOT_RULE)).map(l => l.slice(NOT_RULE.length).trim()).filter(Boolean)
}

/** The ignores saved since the last refresh moved them into the page's settings */
export function readIgnores(folder: string = dataFolder()): PendingIgnore[] {
  return pendingLines(folder).flatMap(line => {
    if (!line.startsWith('ignore:')) return []
    const [body, title = ''] = line.slice('ignore:'.length).split('  #')
    const at = body.lastIndexOf('=')
    const list = body.slice(0, at).trim(), photo = body.slice(at + 1).trim()
    return list && /^\d+$/.test(photo) ? [{ list, photo, title: title.trim() }] : []
  })
}
function writePending(folder: string, rows: PendingIgnore[], notRules: string[]): void {
  writeFileSync(join(folder, PENDING_IGNORES), [IGNORES_MARK, ...rows.map(r => `ignore: ${r.list} = ${r.photo}${r.title ? `  # ${r.title}` : ''}`),
    ...notRules.map(r => `${NOT_RULE} ${r}`)].join('\n') + '\n')
}
function writeIgnores(folder: string, rows: PendingIgnore[]): void { writePending(folder, rows, readNotRules(folder)) }

const ruleOfLine = (line: string): string => line.split('  #')[0].trim()   // the rule, without the reason after it (#457)

/** Keeps one Not a rule: the suggestion's rule line, on one line, with why (#457, 3.28: "not related", "inside: a > b", "other: …") */
export function addNotRule(folder: string, rule: unknown, reason?: unknown): boolean {
  const r = oneLine(rule).replace(/\s+/g, ' ').replace(/#/g, '')
  if (!r || r.length > 2000) return false
  const why = oneLine(reason).replace(/\s+/g, ' ').replace(/#/g, '').slice(0, 300)
  const have = readNotRules(folder).filter(x => ruleOfLine(x) !== r)   // said again with a new reason: the new one counts
  writePending(folder, readIgnores(folder), [...have, why ? `${r}  # ${why}` : r])
  return true
}
/** Takes back a Not a rule, if it hasn't been moved into the page's settings yet */
export function removeNotRule(folder: string, rule: unknown): boolean {
  const r = oneLine(rule).replace(/\s+/g, ' ').replace(/#/g, ''), have = readNotRules(folder)
  if (!have.some(x => ruleOfLine(x) === r)) return false
  writePending(folder, readIgnores(folder), have.filter(x => ruleOfLine(x) !== r))
  return true
}

/** Not a rule › one tag is inside the other (#457): writes "inside > around" into place-rules.txt, the page's list of place rules. A place that
 *  already has a line gets the bigger place added to it ("London > England, UK" becomes "London > England, UK, Europe"); nothing is written twice. */
export function addInsideRule(rulesFile: string, inside: unknown, around: unknown): boolean {
  const a = oneLine(inside).replace(/\s+/g, ' '), b = oneLine(around).replace(/\s+/g, ' ')
  if (!a || !b || a.length > 200 || b.length > 200 || /[>#,]/.test(a + b) || a.toLowerCase() === b.toLowerCase()) return false
  let text: string
  try { text = readFileSync(rulesFile, 'utf8') } catch { return false }   // only an existing list of rules is changed
  const lines = text.split('\n')
  const at = lines.findIndex(l => !l.trim().startsWith('#') && l.includes(' > ') && l.split(' > ')[0].trim().toLowerCase() === a.toLowerCase())
  if (at >= 0) {
    const [left, right] = [lines[at].split(' > ')[0], lines[at].slice(lines[at].indexOf(' > ') + 3)]
    const [rules, note = ''] = right.split('  #')
    if (rules.split(',').some(x => x.trim().toLowerCase() === b.toLowerCase())) return true
    lines[at] = `${left} > ${rules.trimEnd()}, ${b}${note ? `  #${note}` : ''}`
    writeFileSync(rulesFile, lines.join('\n'))
  } else {
    writeFileSync(rulesFile, `${text}${text.endsWith('\n') || !text ? '' : '\n'}${a} > ${b}\n`)
  }
  return true
}
/** Keeps one ignored photo. Only a photo number, and a list name and title on one line each, are accepted from the page. */
export function addIgnore(folder: string, list: unknown, photo: unknown, title: unknown): boolean {
  const l = oneLine(list), p = oneLine(photo), t = oneLine(title).replace(/  #/g, ' #')
  if (!l || l.includes('  #') || !/^\d+$/.test(p)) return false
  const rows = readIgnores(folder)
  if (!rows.some(r => r.list === l && r.photo === p)) writeIgnores(folder, [...rows, { list: l, photo: p, title: t }])
  return true
}
/** Keeps many ignored photos of one list in one go (Ignore all). Answers how many were accepted. */
export function addIgnores(folder: string, list: unknown, rows: unknown): number {
  const l = oneLine(list)
  if (!l || l.includes('  #') || !Array.isArray(rows)) return 0
  const have = readIgnores(folder)
  const seen = new Set(have.filter(r => r.list === l).map(r => r.photo))
  const add: PendingIgnore[] = []
  for (const r of rows.slice(0, 50_000) as { photo?: unknown; title?: unknown }[]) {
    const p = oneLine(r?.photo)
    if (!/^\d+$/.test(p)) continue
    if (!seen.has(p)) { seen.add(p); add.push({ list: l, photo: p, title: oneLine(r?.title).replace(/  #/g, ' #') }) }
  }
  if (add.length) writeIgnores(folder, [...have, ...add])
  return add.length
}
/** Brings many back (Bring back all), if they haven't been moved into the page's settings yet */
export function removeIgnores(folder: string, list: unknown, photos: unknown): number {
  const l = oneLine(list)
  if (!Array.isArray(photos)) return 0
  const drop = new Set(photos.map(oneLine))
  const rows = readIgnores(folder)
  const kept = rows.filter(r => !(r.list === l && drop.has(r.photo)))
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
  // Refresh from the window: reload only when the script worked, so a failure can be said on the page (code review, 9 Dec)
  ipcMain.handle('auditsWin:refresh', async e => {
    if (!fromWindow(e)) return { refreshed: false }
    const folder = dataFolder()
    if (await refreshFailed(folder, REFRESH_LIMIT_MS)) return { refreshed: false }
    const page = auditsPage(folder)
    if (page) await showInWindow(page)
    return { refreshed: !!page }
  })
  // The bar offering the refreshed page, and the find bar (3.35 UAT)
  ipcMain.handle('auditsWin:reload', async e => { if (!fromWindow(e)) return false; const page = auditsPage(); return !!page && (await showInWindow(page)) === '' })
  ipcMain.handle('auditsWin:find', (e, text: unknown, forward: unknown, next: unknown) => {
    if (!fromWindow(e) || typeof text !== 'string' || !text) return
    e.sender.findInPage(text.slice(0, 200), { forward: forward !== false, findNext: next === true })
  })
  ipcMain.handle('auditsWin:stopFind', e => { if (fromWindow(e)) e.sender.stopFindInPage('clearSelection') })
  ipcMain.handle('auditsWin:lastRefreshed', e => { if (!fromWindow(e)) return null; const page = auditsPage(); try { return page ? statSync(page).mtimeMs : null } catch { return null } })
  ipcMain.handle('auditsWin:ignored', e => (fromWindow(e) ? readIgnores() : []))
  ipcMain.handle('auditsWin:ignore', (e, list: unknown, photo: unknown, title: unknown) => fromWindow(e) && addIgnore(dataFolder(), list, photo, title))
  ipcMain.handle('auditsWin:unignore', (e, list: unknown, photo: unknown) => fromWindow(e) && removeIgnore(dataFolder(), list, photo))
  ipcMain.handle('auditsWin:ignoreMany', (e, list: unknown, rows: unknown) => (fromWindow(e) ? addIgnores(dataFolder(), list, rows) : 0))
  ipcMain.handle('auditsWin:notRule', (e, rule: unknown, reason?: unknown) => fromWindow(e) && addNotRule(dataFolder(), rule, reason))
  ipcMain.handle('auditsWin:insideRule', (e, inside: unknown, around: unknown) => {
    if (!fromWindow(e)) return false
    const page = auditsPage()
    return !!page && addInsideRule(join(dirname(page), 'place-rules.txt'), inside, around)
  })
  ipcMain.handle('auditsWin:undoNotRule', (e, rule: unknown) => fromWindow(e) && removeNotRule(dataFolder(), rule))
  ipcMain.handle('auditsWin:unignoreMany', (e, list: unknown, photos: unknown) => (fromWindow(e) ? removeIgnores(dataFolder(), list, photos) : 0))
}
