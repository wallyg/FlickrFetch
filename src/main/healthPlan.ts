import { ipcMain, clipboard } from 'electron'
import type { BrowserWindow } from 'electron'
import { getDb } from './database'
import { checksHeld, checkTime, titlesNoted } from './checkTime'
import { allAtOnce, inSteps, type Steps } from './steps'
import { longEditGoing } from './longEdit'
import { csvCell, saveCsvFile } from './csv'
import { countOf } from '../shared/counts'
import { healthAll, healthIds, healthSet, photoFlagged, titleSpellingKnown } from './photoHealth'
import { albumAll, albumFlagged, albumPhotoIds, albumSet } from './albumChecks'
import { fitFlagged, fitPlanLines } from './albumFit'
import { planCsvRows, planText, auditPlan, auditSet, tagChecksReady } from './tagAudit'
import { planDone, clearDone, undoClearDone, doneItems, type ClearToken, type Unflagged } from './planDone'
import { markedKeys, noteHealthFixes, observe, plannedKeys, setHealthLooker, type Found } from './fixRecord'
import { scanRunning } from './tagIndex'
import { albumNamesKnownSteps } from './albumNames'
import { loadSettings } from './settings'
import { albumsDb } from './albumDb'
import { HEALTH_CONDITIONS, ALBUM_CONDITIONS } from '../shared/healthChecks'
import { ruleById, ruleState } from '../shared/cleanupRules'
import { healthJob, NOT_FLAGGED } from '../shared/planLine'
import type { AlbumCondition, AlbumItem, AuditCategory, HealthCondition, HealthPhoto, HealthPlan, HealthPlanGroup, HealthPlanItem, PlanDone, PlanItemsRequest, PlanReport } from '../shared/types'

// The plan for the photo and album checks (#343), shown in one Plan box with the tag fixes, and the look for fixed findings that follows each scan (#344).
// Nothing here changes Flickr.

const SHOWN = 20   // how many of a group's items the Plan box lists when it is opened
const ALBUM_ONLY: readonly string[] = ['empty', 'oneItem', 'noDesc', 'noCollection', 'dupTitle', 'names']

const meta = (key: string): string => (getDb()?.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? ''

/** After a scan: what every check finds now, compared with last time. Does nothing while a scan is writing, or until there is a newer scan than the last look.
 *  Nor while the lists are still the old ones or titles are being fixed: the update that ends those takes the look (Vera, 3.43). */
export const lookForFixes = (busy: boolean = scanRunning()): number => (looking || behind() ? 0 : allAtOnce(lookSteps(busy)))
const behind = (): boolean => { const db = getDb(); return longEditGoing('titles') || (!!db && checksHeld(db)) }
let looking = false   // the same look is being taken a little at a time: nothing else takes it meanwhile
/** The look after an update, a little at a time (#746). It starts over when a title is saved partway, or that fix would never be noticed. */
export async function lookSlowly(stopped: () => boolean): Promise<void> {
  if (looking) return
  looking = true
  const off = (): boolean => stopped() || longEditGoing('titles')
  try {
    for (;;) {
      const was = titlesNoted()
      if (await inSteps(lookSteps(scanRunning()), () => off() || titlesNoted() !== was) || off()) return
    }
  } finally { looking = false }
}
function* lookSteps(busy: boolean): Steps<number> {
  const db = getDb()
  if (!db || busy) return 0
  let stamp: string
  let spelling: boolean, names: boolean
  try {
    if (meta('has_photo_meta') !== '1') return 0
    // Misspelled title is only compared once every word has been put to the spell checker: half a list would look like a lot of fixes
    spelling = titleSpellingKnown()
    // The same for album names (#492), and not at all while that check is off, unless your plan still has some
    names = meta('has_albums_37') === '1' && (ruleState(loadSettings().cleanupRules, 'albums:names') !== 'off' || plannedKeys(db, 'albums:names').length > 0) && (yield* albumNamesKnownSteps(albumsDb()))
    stamp = `${checkTime(db, 'last_scan_at')}|${checkTime(db, 'albums_scanned_at')}|${spelling ? 'spelled' : ''}${names ? '|names' : ''}`
  } catch { return 0 }   // no library list yet
  db.exec('CREATE TABLE IF NOT EXISTS health_fix_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  const last = (db.prepare("SELECT value FROM health_fix_state WHERE key = 'stamp'").get() as { value: string } | undefined)?.value
  if (last === stamp) return 0
  const found: Found[] = []
  for (const c of HEALTH_CONDITIONS) { if (c === 'titleSpelling' && !spelling) continue; yield; found.push({ check: `photos:${c}`, keys: photoFlagged(c) }) }
  if (meta('has_albums_37') === '1') {
    for (const c of ALBUM_CONDITIONS) if (c !== 'misfit' && c !== 'missing' && (c !== 'names' || names)) { yield; found.push({ check: `albums:${c}`, keys: albumFlagged(c) }) }
    yield
    const fit = fitFlagged()
    found.push({ check: 'albums:misfit', keys: fit.misfit })
    found.push({ check: 'albums:missing', keys: fit.missing })
  }
  yield
  const logged = observe(db, found)
  db.prepare("INSERT OR REPLACE INTO health_fix_state (key, value) VALUES ('stamp', ?)").run(stamp)
  return logged
}
setHealthLooker(() => { lookForFixes() })

const photoItem = (p: HealthPhoto): HealthPlanItem => ({ ...(p.unflagged ? { unflagged: true } : {}), id: p.photoId, title: p.title.trim() || `(no title)${p.dateTaken ? ` taken ${p.dateTaken.slice(0, 10)}` : ''}`, thumbUrl: p.thumbUrl, flickrUrl: p.flickrUrl })
function albumItem(condition: AlbumCondition, a: AlbumItem): HealthPlanItem {
  const name = a.title.trim() || '(no title)'
  const more = { thumbUrl: a.thumbUrl, flickrUrl: a.flickrUrl, ...(a.unflagged ? { unflagged: true } : {}), ...(a.isPhoto ? {} : { album: true as const }) }
  if (condition !== 'misfit' && condition !== 'missing') return { id: a.id, title: name, ...more }
  // A line of these two says what to do, and holds the photos you picked (#589, #637)
  const line = fitPlanLines(condition, a), n = line.photos.length, link = condition === 'misfit' ? 'in' : 'for', album = a.album?.title.trim() || '(no title)'
  const title = !a.unflagged ? line.job : n === 1 ? `${line.photos[0].title} (${link} ${album})` : `${countOf(n, 'photo')} ${link} ${album}`
  return { id: a.id, ids: a.keys, title, ...more }
}

// How many things a list of lines holds: a line of several photos counts each, and a photo on two lines counts once (#490)
const photosIn = (items: HealthPlanItem[]): number => new Set(items.flatMap(i => i.ids?.map(k => k.split('|')[0]) ?? [i.id])).size

// Your plan holds to-dos only; what the checks no longer flag is listed under Done (3.37, #620)
interface Planned { groups: HealthPlanGroup[]; unflagged: Unflagged[] }
function readPlan(): Planned {
  const db = getDb()
  if (!db) return { groups: [], unflagged: [] }
  noteHealthFixes()
  const groups: HealthPlanGroup[] = []
  const unflagged: Unflagged[] = []
  const add = (report: PlanReport, condition: string, items: HealthPlanItem[], unit: 'photo' | 'album', organizer: boolean): void => {
    const check = `${report}:${condition}`
    for (const i of items.filter(x => x.unflagged)) unflagged.push({ report, check, id: i.id, ...(i.ids ? { ids: i.ids } : {}), ...(i.album ? { album: true } : {}), title: i.title, thumbUrl: i.thumbUrl, flickrUrl: i.flickrUrl })
    const todo = items.filter(x => !x.unflagged)
    if (todo.length) groups.push({ report, condition, name: ruleById(check)?.name ?? condition, unit, count: photosIn(todo), lines: todo.length, items: todo.slice(0, SHOWN), organizer, unflagged: 0 })
  }
  for (const condition of HEALTH_CONDITIONS) {
    if (!plannedKeys(db, `photos:${condition}`).length) continue
    add('photos', condition, healthAll({ condition, status: 'plan' }).map(photoItem), 'photo', true)
  }
  for (const condition of ALBUM_CONDITIONS) {
    if (!plannedKeys(db, `albums:${condition}`).length) continue
    add('albums', condition, albumAll({ condition, status: 'plan' }).map(a => albumItem(condition, a)), ALBUM_ONLY.includes(condition) ? 'album' : 'photo', condition === 'noAlbum' || condition === 'misfit')
  }
  return { groups, unflagged }
}

/** Your plan for photos and albums: one group per check, with the first few of its to-dos. */
export function healthPlan(): HealthPlan {
  const { groups } = readPlan()
  return { groups, total: groups.reduce((n, g) => n + g.count, 0) }
}

// Tag lines no longer flagged, as Done items
function tagUnflagged(): Unflagged[] {
  try {
    return auditPlan().filter(r => r.unflagged).map(r => ({ report: 'tags' as const, check: `tags:${r.category}`, id: r.tag, title: r.display, category: r.category, replacement: r.replacement, flickrUrl: r.flickrUrl }))
  } catch { return [] }   // no library list yet
}
const allUnflagged = (): Unflagged[] => [...readPlan().unflagged, ...tagUnflagged()]

/** The Done group: fixes since the last Clear done, and items no longer flagged. */
export function planDoneGroup(): PlanDone {
  const db = getDb()
  return db ? planDone(db, allUnflagged()) : { items: [], total: 0 }
}

// Taking no-longer-flagged items off the plan, and putting them back (Undo)
function setPlan(items: Unflagged[], status: 'open' | 'plan'): void {
  for (const u of items) {
    if (u.report === 'tags') { if (u.category) auditSet({ tag: u.id, category: u.category as AuditCategory, status, ...(status === 'plan' && u.replacement ? { replacement: u.replacement } : {}) }) }
    else planItems({ report: u.report, condition: u.check.split(':')[1], ids: u.ids ?? [u.id], status })
  }
}
export function clearPlanDone(): ClearToken | null {
  const db = getDb()
  return db ? clearDone(db, allUnflagged(), items => setPlan(items, 'open')) : null
}
export function undoPlanClear(token: ClearToken): void {
  const db = getDb()
  if (!db || !token || typeof token.was !== 'number' || !Number.isFinite(token.was) || token.was < 0 || token.was > Date.now() || !Array.isArray(token.unflagged)) return
  const ok = token.unflagged.filter(u => u && typeof u.id === 'string' && typeof u.check === 'string' && (u.report === 'photos' || u.report === 'albums' || u.report === 'tags') && (u.ids === undefined || (Array.isArray(u.ids) && u.ids.every(k => typeof k === 'string'))))
  undoClearDone(db, { was: token.was, unflagged: ok }, items => setPlan(items, 'plan'))
}

/** The photos of a planned group, for Flickr's organizer. Album groups have none. */
export function planPhotoIds(report: PlanReport, condition: string): string[] {
  if (report === 'photos') return healthIds({ condition: condition as HealthCondition, status: 'plan' })
  if (condition === 'noAlbum') return albumPhotoIds({ condition: 'noAlbum', status: 'plan' })
  if (condition === 'misfit') return [...new Set(albumAll({ condition: 'misfit', status: 'plan' }).filter(a => !a.unflagged).flatMap(a => a.keys ?? []).map(k => k.split('|')[0]))]
  return []
}

/** Puts items into the plan, or takes them out. Used for one row, ticked rows and a whole group. */
export function planItems(req: PlanItemsRequest): void {
  const db = getDb()
  if (!db) return
  if (req.status === 'plan') noteHealthFixes()
  // Adding to the plan passes over anything marked fine, and removing from it touches only what is planned: a ticked photo's own Marked fine stays
  const check = `${req.report}:${req.condition}`
  const marked = new Set(markedKeys(db, check, req.status === 'plan' ? 'fine' : 'plan'))
  const ids = req.ids.filter(id => marked.has(id) === (req.status === 'open'))
  db.transaction(() => {
    if (req.condition === 'misfit' || req.condition === 'missing') { albumSet({ id: '', ids, condition: req.condition, status: req.status }); return }
    for (const id of ids) {
      if (req.report === 'photos') healthSet({ photoId: id, condition: req.condition as HealthCondition, status: req.status })
      else albumSet({ id, condition: req.condition as AlbumCondition, status: req.status })
    }
  })()
}

export function removePlanGroup(report: PlanReport, condition: string): void {
  const db = getDb()
  if (db) planItems({ report, condition, ids: plannedKeys(db, `${report}:${condition}`), status: 'open' })
}

interface Line { report: PlanReport; check: string; title: string; job: string; url: string; photos?: { title: string; job: string; url: string }[] }   // photos: a line that holds several, named one by one
function planLines(): Line[] {
  return healthPlan().groups.flatMap((g): Line[] => {
    const check = `${g.report}:${g.condition}`
    if (g.report === 'photos') return healthAll({ condition: g.condition as HealthCondition, status: 'plan' }).filter(p => !p.unflagged).map(p => ({ report: g.report, check, title: p.title, job: healthJob(check, p.title), url: p.flickrUrl }))
    const rows = albumAll({ condition: g.condition as AlbumCondition, status: 'plan' }).filter(a => !a.unflagged)
    if (g.condition === 'misfit' || g.condition === 'missing') return rows.map(a => { const l = fitPlanLines(g.condition as 'misfit' | 'missing', a); return { report: g.report, check, title: a.title, job: l.job, url: a.flickrUrl, photos: l.photos } })
    return rows.map(a => ({ report: g.report, check, title: a.title, job: healthJob(check, a.title), url: a.flickrUrl }))
  })
}

/** The whole plan as a checklist: photos, then albums, grouped by check, then tags. With only tags planned it reads as it always has. */
export function fullPlanText(): string {
  const lines = planLines()
  const done = doneLines()
  if (!lines.length && !done.length) return planText()
  const out = ['Fixes to make on Flickr']
  for (const report of ['photos', 'albums'] as const) {
    const mine = lines.filter(l => l.report === report)
    for (const check of [...new Set(mine.map(l => l.check))]) {
      const group = mine.filter(l => l.check === check)
      out.push('', `${report === 'photos' ? 'Photos' : 'Albums'}: ${ruleById(check)?.name ?? check} (${group.reduce((n, l) => n + (l.photos?.length ?? 1), 0).toLocaleString('en-US')})`)
      for (const l of group) {
        const many = (l.photos?.length ?? 0) > 1 ? l.photos! : []
        out.push(`[ ] ${l.job}${l.url ? `\n      ${l.url}` : ''}`, ...many.map(p => `      - ${p.title}\n        ${p.url}`))
      }
    }
  }
  const tags = planCsvRows().length ? planText().split('\n').slice(2) : []
  if (tags.length) out.push('', 'Tags', ...tags)
  if (done.length) out.push('', `Done (${done.length.toLocaleString('en-US')})`, ...done.map(d => `[x] ${d.title} · ${d.checkName} · ${d.detail}`))
  return out.join('\n')
}

// Everything in the Done group, for the checklist and the spreadsheet
function doneLines(): ReturnType<typeof doneItems> {
  const db = getDb()
  return db ? doneItems(db, allUnflagged()) : []
}

export const PLAN_CSV_HEADER = ['Status', 'Type', 'Item', 'Photos', 'What to do or replace with', 'Flickr page']
export function fullPlanCsvRows(): string[][] {
  const done = doneLines().map(d => [csvCell(d.kind === 'unflagged' ? NOT_FLAGGED : d.kind === 'gone' ? 'Deleted from Flickr' : 'Done'), csvCell(d.checkName), csvCell(d.title), '', csvCell(d.detail), csvCell(d.flickrUrl ?? '')])
  // One row for each photo, so the sheet can be sorted by title or page
  return planLines().flatMap(l => (l.photos ?? [l]).map(p => ['To do', csvCell(ruleById(l.check)?.name ?? l.check), csvCell(p.title || '(no title)'), '', csvCell(p.job), csvCell(p.url)])).concat(planCsvRows(), done)
}

export function registerPlanIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('plan:get', () => healthPlan())
  ipcMain.handle('plan:done', async () => { await tagChecksReady(); return planDoneGroup() })
  ipcMain.handle('plan:clearDone', () => clearPlanDone())
  ipcMain.handle('plan:undoClear', (_event, token: ClearToken) => undoPlanClear(token))
  ipcMain.handle('plan:set', (_event, req: PlanItemsRequest) => planItems(req))
  ipcMain.handle('plan:removeGroup', (_event, report: PlanReport, condition: string) => removePlanGroup(report, condition))
  ipcMain.handle('plan:photoIds', (_event, report: PlanReport, condition: string) => planPhotoIds(report, condition))
  ipcMain.handle('plan:copy', async () => { await clipboard.writeText(fullPlanText()); return true })
  ipcMain.handle('plan:saveCsv', () => saveCsvFile(getWindow, 'health-check-plan.csv', PLAN_CSV_HEADER, fullPlanCsvRows()))
}
