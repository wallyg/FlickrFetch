import { ipcMain, clipboard } from 'electron'
import type { BrowserWindow } from 'electron'
import { getDb } from './database'
import { csvCell, saveCsvFile } from './csv'
import { healthAll, healthIds, healthSet, photoFlagged, titleSpellingKnown } from './photoHealth'
import { albumAll, albumFlagged, albumPhotoIds, albumSet } from './albumChecks'
import { fitFlagged } from './albumFit'
import { planCsvRows, planText } from './tagAudit'
import { markedKeys, noteHealthFixes, observe, plannedKeys, setHealthLooker, type Found } from './fixRecord'
import { scanRunning } from './tagIndex'
import { HEALTH_CONDITIONS, ALBUM_CONDITIONS } from '../shared/healthChecks'
import { ruleById } from '../shared/cleanupRules'
import { healthJob, NOT_FLAGGED } from '../shared/planLine'
import type { AlbumCondition, AlbumItem, HealthCondition, HealthPhoto, HealthPlan, HealthPlanGroup, HealthPlanItem, PlanItemsRequest, PlanReport } from '../shared/types'

// The plan for the photo and album checks (#343), shown in one Plan box with the tag fixes, and the look for fixed findings that follows each scan (#344).
// Nothing here changes Flickr.

const SHOWN = 20   // how many of a group's items the Plan box lists when it is opened
const ALBUM_ONLY: readonly string[] = ['empty', 'oneItem', 'noDesc', 'noCollection', 'dupTitle']

const meta = (key: string): string => (getDb()?.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? ''

/** After a scan: what every check finds now, compared with last time. Does nothing while a scan is writing, or until there is a newer scan than the last look. */
export function lookForFixes(busy: boolean = scanRunning()): number {
  const db = getDb()
  if (!db || busy) return 0
  let stamp: string
  let spelling: boolean
  try {
    if (meta('has_photo_meta') !== '1') return 0
    // Misspelled title is only compared once every word has been put to the spell checker: half a list would look like a lot of fixes
    spelling = titleSpellingKnown()
    stamp = `${meta('last_scan_at')}|${meta('albums_scanned_at')}|${spelling ? 'spelled' : ''}`
  } catch { return 0 }   // no library list yet
  db.exec('CREATE TABLE IF NOT EXISTS health_fix_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  const last = (db.prepare("SELECT value FROM health_fix_state WHERE key = 'stamp'").get() as { value: string } | undefined)?.value
  if (last === stamp) return 0
  const found: Found[] = HEALTH_CONDITIONS.filter(c => c !== 'titleSpelling' || spelling).map(c => ({ check: `photos:${c}`, keys: photoFlagged(c) }))
  if (meta('has_albums_37') === '1') {
    for (const c of ALBUM_CONDITIONS) if (c !== 'misfit' && c !== 'missing') found.push({ check: `albums:${c}`, keys: albumFlagged(c) })
    const fit = fitFlagged()
    found.push({ check: 'albums:misfit', keys: fit.misfits.map(m => m.key) })
    found.push({ check: 'albums:missing', keys: fit.missing.map(m => m.albumId), suggested: new Map(fit.missing.map(m => [m.albumId, m.photoIds])) })
  }
  const logged = observe(db, found)
  db.prepare("INSERT OR REPLACE INTO health_fix_state (key, value) VALUES ('stamp', ?)").run(stamp)
  return logged
}
setHealthLooker(() => { lookForFixes() })

const albumTitle = (id: string): string => (getDb()!.prepare('SELECT title FROM album WHERE id = ?').get(id) as { title: string } | undefined)?.title.trim() || '(no title)'

const photoItem = (p: HealthPhoto): HealthPlanItem => ({ ...(p.unflagged ? { unflagged: true } : {}), id: p.photoId, title: p.title.trim() || `(no title)${p.dateTaken ? ` taken ${p.dateTaken.slice(0, 10)}` : ''}`, thumbUrl: p.thumbUrl, flickrUrl: p.flickrUrl })
function albumItem(condition: AlbumCondition, a: AlbumItem): HealthPlanItem {
  const name = a.title.trim() || '(no title)'
  const title = condition === 'misfit' ? `${name} — in ${albumTitle(a.albumId)}` : condition === 'missing' ? `${name} — ${a.detail}` : name
  return { id: a.id, title, thumbUrl: a.thumbUrl, flickrUrl: a.flickrUrl, ...(a.unflagged ? { unflagged: true } : {}) }
}

// The first few of a group, those no longer flagged first so they are not hidden below the cut, and how many there are of those
const shownOf = (items: HealthPlanItem[]): { items: HealthPlanItem[]; unflagged: number } => {
  const gone = items.filter(i => i.unflagged)
  return { items: [...gone, ...items.filter(i => !i.unflagged)].slice(0, SHOWN), unflagged: gone.length }
}

/** Your plan for photos and albums: one group per check, with the first few of its items. */
export function healthPlan(): HealthPlan {
  const db = getDb()
  if (!db) return { groups: [], total: 0 }
  noteHealthFixes()
  const groups: HealthPlanGroup[] = []
  for (const condition of HEALTH_CONDITIONS) {
    const check = `photos:${condition}`
    if (!plannedKeys(db, check).length) continue
    const rows = healthAll({ condition, status: 'plan' })
    if (rows.length) groups.push({ report: 'photos', condition, name: ruleById(check)?.name ?? condition, unit: 'photo', count: rows.length, ...shownOf(rows.map(photoItem)), organizer: true })
  }
  for (const condition of ALBUM_CONDITIONS) {
    const check = `albums:${condition}`
    if (!plannedKeys(db, check).length) continue
    const rows = albumAll({ condition, status: 'plan' })
    if (!rows.length) continue
    groups.push({
      report: 'albums', condition, name: ruleById(check)?.name ?? condition, unit: ALBUM_ONLY.includes(condition) || condition === 'missing' ? 'album' : 'photo',
      count: rows.length, ...shownOf(rows.map(a => albumItem(condition, a))), organizer: condition === 'noAlbum' || condition === 'misfit'
    })
  }
  return { groups, total: groups.reduce((n, g) => n + g.count, 0) }
}

/** The photos of a planned group, for Flickr's organizer. Album groups have none. */
export function planPhotoIds(report: PlanReport, condition: string): string[] {
  if (report === 'photos') return healthIds({ condition: condition as HealthCondition, status: 'plan' })
  if (condition === 'noAlbum') return albumPhotoIds({ condition: 'noAlbum', status: 'plan' })
  if (condition === 'misfit') return [...new Set(albumAll({ condition: 'misfit', status: 'plan' }).map(a => a.id.split('|')[0]))]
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

const noted = (unflagged?: boolean): string => (unflagged ? ` (${NOT_FLAGGED.toLowerCase()})` : '')

interface Line { report: PlanReport; check: string; title: string; job: string; url: string }
function planLines(): Line[] {
  return healthPlan().groups.flatMap((g): Line[] => {
    const check = `${g.report}:${g.condition}`
    if (g.report === 'photos') return healthAll({ condition: g.condition as HealthCondition, status: 'plan' }).map(p => ({ report: g.report, check, title: p.title, job: healthJob(check, p.title) + noted(p.unflagged), url: p.flickrUrl }))
    return albumAll({ condition: g.condition as AlbumCondition, status: 'plan' }).map(a => ({
      report: g.report, check, title: a.title,
      job: healthJob(check, a.title, g.condition === 'misfit' ? albumTitle(a.albumId) : '', a.count ?? 0) + noted(a.unflagged), url: a.flickrUrl
    }))
  })
}

/** The whole plan as a checklist: photos, then albums, grouped by check, then tags. With only tags planned it reads as it always has. */
export function fullPlanText(): string {
  const lines = planLines()
  if (!lines.length) return planText()
  const out = ['Fixes to make on Flickr']
  for (const report of ['photos', 'albums'] as const) {
    const mine = lines.filter(l => l.report === report)
    for (const check of [...new Set(mine.map(l => l.check))]) {
      const group = mine.filter(l => l.check === check)
      out.push('', `${report === 'photos' ? 'Photos' : 'Albums'}: ${ruleById(check)?.name ?? check} (${group.length.toLocaleString('en-US')})`)
      for (const l of group) out.push(`[ ] ${l.job}${l.url ? `\n      ${l.url}` : ''}`)
    }
  }
  const tags = planCsvRows().length ? planText().split('\n').slice(2) : []
  if (tags.length) out.push('', 'Tags', ...tags)
  return out.join('\n')
}

export const PLAN_CSV_HEADER = ['Status', 'Type', 'Item', 'Photos', 'What to do or replace with', 'Flickr page']
export function fullPlanCsvRows(): string[][] {
  return planLines().map(l => ['To do', csvCell(ruleById(l.check)?.name ?? l.check), csvCell(l.title || '(no title)'), '', csvCell(l.job), csvCell(l.url)]).concat(planCsvRows())
}

export function registerPlanIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('plan:get', () => healthPlan())
  ipcMain.handle('plan:set', (_event, req: PlanItemsRequest) => planItems(req))
  ipcMain.handle('plan:removeGroup', (_event, report: PlanReport, condition: string) => removePlanGroup(report, condition))
  ipcMain.handle('plan:photoIds', (_event, report: PlanReport, condition: string) => planPhotoIds(report, condition))
  ipcMain.handle('plan:copy', async () => { await clipboard.writeText(fullPlanText()); return true })
  ipcMain.handle('plan:saveCsv', () => saveCsvFile(getWindow, 'health-check-plan.csv', PLAN_CSV_HEADER, fullPlanCsvRows()))
}
