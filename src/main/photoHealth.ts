import { clearFineReason } from './fineReasons'
import { searchFold } from '../shared/straighten'
import { countOf } from '../shared/counts'
import { fileNumber, tidyBit, tidyMask, titleSlips, TIDY_KINDS, TIDY_LABEL } from '../shared/titleTidy'
import { carryOverCurly, fineKinds, kindsMask, kindsOn, setTidyFine, syncTidyFine } from './titleTidy'
import { setPlanned, noteHealthFixes, observe } from './fixRecord'
import { hintFor, hintStats, titleFarIds, titleFarKey } from './locationHints'
import { ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb } from './database'
import { checksHeld, checkTime } from './checkTime'
import { allAtOnce, inSteps, type Steps } from './steps'
import { ownerNsid } from './owner'
import { loadToken } from './auth'
import { getPhotoSizes } from './flickr'
import { pixelSizes } from './photoSizes'
import { csvCell, saveCsvFile } from './csv'
import { PHOTO_META_DDL, addPhotoMetaColumns } from './tagIndex'
import { foldAccents } from '../shared/tags'
import { isCameraTitle } from '../shared/cameraNames'
import { titleProblem } from '../shared/garbled'
import { respell } from '../shared/titleSpelling'
import { acceptSpelling, acceptedList, forgetAccepted, askAboutTitles, lookAtWords, wordsToFix, spellingFailed, spellingFix, spellingKnown, spellingNow } from './titleSpelling'
import { loadSettings } from './settings'
import { ruleState, ruleById } from '../shared/cleanupRules'
import { HEALTH_CONDITIONS } from '../shared/healthChecks'
import { includesVideos, normalizeScope, scopeSql } from '../shared/healthScope'
import { DESC_ONLY_LINK, DESC_COPIES_TITLE, DESC_ONLY_MARKUP, DESC_LOOKS_LIKE_TAGS } from '../shared/descriptionFlags'
import type { DuplicateGroup, DuplicatePhoto, DuplicateQuery, DuplicatePage, DuplicateStats,
  HealthCondition, HealthExportQuery, HealthListPage, HealthListQuery, HealthOverview, HealthPhoto, HealthSetRequest, HealthSort, HealthSummary, PlanStatus, WordOffer
} from '../shared/types'
import { logError } from './logSafe'

// Metadata health: photos with missing or doubtful metadata (no title, a date in the future, a description that is only
// a link, a location at 0, 0 ...). Each check is one "condition". Read-only report built from the local copy the scan
// keeps. Nothing here changes Flickr.

export { HEALTH_CONDITIONS }

export { isCameraTitle }

let ready: Database.Database | null = null
let misspelled = new Set<string>()   // the titles with a word flagged as misspelled, set before any query that asks
function healthDb(): Database.Database {
  const db = getDb()
  if (!db) throw new Error('Database is not open')
  if (ready !== db) {
    farKey = ''   // the temporary far-photos table belongs to the old connection, so it must be rebuilt
    db.exec(`
      ${PHOTO_META_DDL}
      CREATE TABLE IF NOT EXISTS photo_health_state (
        photo_id TEXT NOT NULL,
        condition TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (photo_id, condition)
      );
      CREATE TEMP TABLE IF NOT EXISTS health_far (photo_id TEXT PRIMARY KEY);
      CREATE TEMP TABLE IF NOT EXISTS health_titlefar (photo_id TEXT PRIMARY KEY);
      CREATE TEMP TABLE IF NOT EXISTS health_private (photo_id TEXT PRIMARY KEY, strong INTEGER NOT NULL, tag TEXT NOT NULL, share INTEGER NOT NULL, album INTEGER NOT NULL, album_id TEXT);
    `)
    // Lower-case and accent-free, so the title filter finds "Québec" when you type "quebec" (SQLite's own LIKE only ignores case for plain English letters)
    db.function('ff_fold', { deterministic: true }, (t: unknown) => (typeof t === 'string' ? searchFold(t) : ''))
    db.function('ff_camera_title', { deterministic: true }, (t: unknown) => (typeof t === 'string' && isCameraTitle(t) ? 1 : 0))
    db.function('ff_garbled_title', { deterministic: true }, (t: unknown) => (typeof t === 'string' && titleProblem(t) ? 1 : 0))
    // Asked about every photo each time a list or a count is read, so each title is worked out once
    const slips = new Map<string, number>()
    db.function('ff_title_slips', { deterministic: true }, (t: unknown) => { if (typeof t !== 'string') return 0; let n = slips.get(t); if (n === undefined) { if (slips.size > 200_000) slips.clear(); n = tidyMask(titleSlips(t)); slips.set(t, n) } return n })
    db.function('ff_file_number', { deterministic: true }, (t: unknown) => (typeof t === 'string' && fileNumber(t) ? 1 : 0))
    db.function('ff_misspelled_title', (t: unknown) => (typeof t === 'string' && misspelled.has(t) ? 1 : 0))
    addPhotoMetaColumns(db)
    carryOverCurly(db)
    farKey = ''; titleFarStamp = ''; privateKey = ''   // the temporary tables above start empty on a new connection
    ready = db
  }
  return db
}

// The days devices fall back to when their clock is not set (Unix 1970, Mac 1904, DOS 1980, Y2K 2000, 1900)
const PLACEHOLDER_DAYS = "'1970-01-01', '1904-01-01', '1980-01-01', '2000-01-01', '1900-01-01'"
// A guessed or placeholder date taken: Flickr marks it unknown, it is one of those fallback days, or it is before 1900. The Placeholder date check and the
// library dashboard both use this, so their counts always agree. `p` is the photo_meta alias.
// Three reasons (#368), each shown on the row and in the Reason menu:
// - Default date: one of the fallback days, or before 1900
// - Clock reset: 20 or more photos dated January 1 of one year, the first within an hour after midnight and nearly none with a location: a
//   scanner or camera counting up from a reset clock (scanned slides). A New Year's party has later times or carries locations. Only photos with no location are listed.
// - Date unknown: Flickr marks it unknown, or the date taken is the upload time to the second, give or take a time zone (whole or half hours)
const DEFAULT_DAY_SQL = `(p.date_taken <> '' AND (substr(p.date_taken, 1, 10) IN (${PLACEHOLDER_DAYS}) OR substr(p.date_taken, 1, 4) < '1900'))`
const CLOCK_RESET_SQL = `(p.has_location = 0 AND substr(p.date_taken, 6, 5) = '01-01' AND substr(p.date_taken, 1, 10) IN (SELECT substr(date_taken, 1, 10) FROM photo_meta WHERE substr(date_taken, 6, 5) = '01-01' AND length(date_taken) >= 19 GROUP BY 1 HAVING COUNT(*) >= 20 AND MIN(substr(date_taken, 12, 8)) BETWEEN '00:00:01' AND '01:00:00' AND SUM(has_location) * 10 <= COUNT(*)))`
const UPLOAD_TIME_SQL = "(p.date_upload IS NOT NULL AND length(p.date_taken) >= 19 AND abs(strftime('%s', p.date_taken) - p.date_upload) <= 54000 AND (strftime('%s', p.date_taken) - p.date_upload) % 1800 = 0)"
export const DATE_REASON_SQL: Record<'default' | 'reset' | 'unknown', string> = {
  default: DEFAULT_DAY_SQL,
  reset: `(${CLOCK_RESET_SQL} AND NOT ${DEFAULT_DAY_SQL})`,
  unknown: `((p.date_unknown = 1 OR ${UPLOAD_TIME_SQL}) AND NOT ${DEFAULT_DAY_SQL} AND NOT ${CLOCK_RESET_SQL})`
}
export const GUESSED_DATE_SQL = `(p.date_unknown = 1 OR ${DEFAULT_DAY_SQL} OR ${CLOCK_RESET_SQL} OR ${UPLOAD_TIME_SQL})`
// The Reason menu's choices for the checks that have one: the SQL each adds, and the row label
const REASONS: Partial<Record<HealthCondition, Record<string, { sql: string; label: string }>>> = {
  titleSpacing: Object.fromEntries(TIDY_KINDS.map(k => [k, { sql: `(ff_title_slips(p.title) & ${tidyBit(k)}) <> 0`, label: TIDY_LABEL[k] }])),
  title: { none: { sql: "p.title = ''", label: 'No title' }, camera: { sql: "p.title <> ''", label: 'Camera-file title' } },
  datePlaceholder: { unknown: { sql: DATE_REASON_SQL.unknown, label: 'Date unknown' }, default: { sql: DATE_REASON_SQL.default, label: 'Default date' }, reset: { sql: DATE_REASON_SQL.reset, label: 'Clock reset' } }
}

// A kind of title slip that is off in Tune checks finds nothing, in the list as in the menu's count (3.42 smoke test)
const kindOff = (q: { condition: HealthCondition; reason?: string }): boolean => q.condition === 'titleSpacing' && !(kindsOn() as string[]).includes(q.reason ?? '')

// Photos with this many tags or more are flagged by "Too many tags" (Flickr stops at 75)
function tagLimit(): number {
  const n = Number(loadSettings().healthTagLimit)
  return Number.isInteger(n) && n >= 2 && n <= 75 ? n : 65
}

// ── Possible duplicates (#157) ───────────────────────────────────────────────
// A group is photos with the same real date taken (to the second) uploaded at least a number of minutes apart. A burst is uploaded together,
// so it is not a group; a re-upload of one file is. Photos timed exactly at midnight carry a made-up time, so they are left out.
function dupGapSeconds(): number {
  const m = Number(loadSettings().duplicates?.gapMinutes)
  return (Number.isFinite(m) ? Math.min(10080, Math.max(1, Math.round(m))) : 10) * 60
}
// Which photos the checks look at (Tune checks, #246): videos can be left out of every check, and No location has its own privacy and video choice
function scopeNow(): ReturnType<typeof normalizeScope> { return normalizeScope(loadSettings().healthScope) }
function catalogSaved(db: Database.Database): boolean {
  return (db.prepare("SELECT value FROM tag_index_meta WHERE key = 'has_catalog_v2'").get() as { value: string } | undefined)?.value === '1'
}
const dupReal = (): string => `length(p.date_taken) >= 19 AND substr(p.date_taken, 12, 8) <> '00:00:00' AND p.date_upload IS NOT NULL${scopeSql('duplicates', scopeNow(), true)}`
const dupGroupsSql = (): string => `(SELECT p.date_taken FROM photo_meta p WHERE ${dupReal()} GROUP BY p.date_taken HAVING COUNT(*) > 1 AND MAX(p.date_upload) - MIN(p.date_upload) >= ${dupGapSeconds()})`

interface DupRow { taken: string; n: number; gap: number; fine: number; plan: number; photos?: string[] }   // photos: planned ones the check no longer groups
function dupGroupRows(db: Database.Database, search: string, album = ''): DupRow[] {   // album: only groups with a photo in it (#516)
  const pattern = search ? `%${searchFold(search).replace(/[\\%_]/g, m => '\\' + m)}%` : null
  const sql = `SELECT p.date_taken AS taken, COUNT(*) AS n, MAX(p.date_upload) - MIN(p.date_upload) AS gap,
      SUM(CASE WHEN s.status = 'fine' THEN 1 ELSE 0 END) AS fine, SUM(CASE WHEN s.status = 'plan' THEN 1 ELSE 0 END) AS plan${pattern ? ", MAX(CASE WHEN ff_fold(p.title) LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END) AS hit" : ''}${album ? `, MAX(CASE WHEN ${IN_ALBUM} THEN 1 ELSE 0 END) AS here` : ''}
    FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = 'duplicates'
    WHERE ${dupReal()} GROUP BY p.date_taken HAVING COUNT(*) > 1 AND gap >= ${dupGapSeconds()}${pattern ? ' AND hit = 1' : ''}${album ? ' AND here = 1' : ''}`
  return db.prepare(sql).all(...(pattern ? [pattern] : []), ...(album ? [album] : [])) as DupRow[]
}

/** Planned photos that are in no group the check finds now, by date taken. */
function ungroupedPlanned(db: Database.Database, search: string, album = ''): DupRow[] {
  const pattern = search ? `%${searchFold(search).replace(/[\\%_]/g, m => '\\' + m)}%` : null
  const rows = db.prepare(`SELECT p.photo_id AS id, p.date_taken AS taken FROM photo_health_state s JOIN photo_meta p ON p.photo_id = s.photo_id
    WHERE s.condition = 'duplicates' AND s.status = 'plan' AND NOT COALESCE((${dupReal()}) AND p.date_taken IN ${dupGroupsSql()}, 0)${pattern ? " AND ff_fold(p.title) LIKE ? ESCAPE '\\'" : ''}${album ? ` AND ${IN_ALBUM}` : ''}`)
    .all(...(pattern ? [pattern] : []), ...(album ? [album] : [])) as { id: string; taken: string }[]
  const by = new Map<string, string[]>()
  for (const r of rows) by.set(r.taken, [...(by.get(r.taken) ?? []), r.id])
  return [...by].map(([taken, ids]) => ({ taken, n: ids.length, gap: 0, fine: 0, plan: ids.length, photos: ids }))
}

export function duplicateStats(): DuplicateStats {
  const rows = dupGroupRows(healthDb(), '')
  return { groups: rows.length, photos: rows.reduce((n, r) => n + r.n, 0) }
}

export function duplicateGroups(q: DuplicateQuery): DuplicatePage {
  const db = healthDb()
  // A group is in one list: Marked fine when every photo is, else In plan when any photo is, else Open
  const listOf = (r: DupRow): string => (r.fine === r.n ? 'fine' : r.plan > 0 ? 'plan' : 'open')
  const search = (q.search ?? '').trim()
  const rows: DupRow[] = dupGroupRows(db, search, q.album).filter(r => listOf(r) === q.status)
  if (q.status === 'plan') rows.push(...ungroupedPlanned(db, search, q.album))
  const sort = q.sort ?? 'gap'
  rows.sort(sort === 'oldest' ? (a, b) => (a.taken < b.taken ? -1 : 1) : sort === 'newest' ? (a, b) => (a.taken < b.taken ? 1 : -1) : (a, b) => b.gap - a.gap || (a.taken < b.taken ? 1 : -1))
  const page = rows.slice(Math.max(q.offset, 0), Math.max(q.offset, 0) + Math.min(Math.max(q.limit, 1), 100))
  const out: DuplicateGroup[] = []
  const grouped = page.filter(r => !r.photos)
  if (page.length) {
    const marks = grouped.map(() => '?').join(',')
    const loose = page.flatMap(r => r.photos ?? [])
    const wanted = [grouped.length ? `(${dupReal()} AND p.date_taken IN (${marks}))` : '', loose.length ? `p.photo_id IN (${loose.map(() => '?').join(',')})` : ''].filter(Boolean).join(' OR ')
    const photos = db.prepare(`SELECT p.photo_id, p.title, p.thumb_url, p.date_taken, p.date_upload, p.privacy, s.status,
        (SELECT COUNT(*) FROM tag_photo t WHERE t.photo_id = p.photo_id) AS tags
      FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = 'duplicates'
      WHERE ${wanted} ORDER BY p.date_taken, p.date_upload, p.photo_id`).all(...grouped.map(r => r.taken), ...loose) as { photo_id: string; title: string; thumb_url: string; date_taken: string; date_upload: number; privacy: number; status: string | null; tags: number }[]
    // How many albums each photo is in (null until the album list has been read)
    const albumCount = new Map<string, number>()
    let albumsKnown = true
    try {
      for (let i = 0; i < photos.length; i += 500) {
        const chunk = photos.slice(i, i + 500).map(p => p.photo_id)
        for (const r of db.prepare(`SELECT photo_id, COUNT(*) AS n FROM album_photo WHERE photo_id IN (${chunk.map(() => '?').join(',')}) GROUP BY photo_id`).all(...chunk) as { photo_id: string; n: number }[]) albumCount.set(r.photo_id, r.n)
      }
    } catch { albumsKnown = false }
    const owner = ownerNsid()
    const byTaken = new Map<string, DuplicatePhoto[]>()
    for (const p of photos) {
      const key = loose.includes(p.photo_id) ? `loose|${p.date_taken}` : p.date_taken
      const list = byTaken.get(key) ?? []
      list.push({
        photoId: p.photo_id, title: p.title, thumbUrl: p.thumb_url, uploadedAt: p.date_upload, tags: p.tags,
        albums: albumsKnown ? (albumCount.get(p.photo_id) ?? 0) : null, privacy: p.privacy,
        flickrUrl: owner ? `https://www.flickr.com/photos/${owner}/${p.photo_id}` : `https://www.flickr.com/photo.gne?id=${p.photo_id}`,
        status: asStatus(p.status)
      })
      byTaken.set(key, list)
    }
    for (const r of page) out.push({ taken: r.taken, gapSeconds: r.gap, photos: byTaken.get(r.photos ? `loose|${r.taken}` : r.taken) ?? [], ...(r.photos ? { unflagged: true } : {}) })
  }
  return { groups: out, total: rows.length, photos: rows.reduce((n, r) => n + r.n, 0) }
}

// The SQL test for one check, on a photo_meta row aliased p
function whereFor(db: Database.Database, c: HealthCondition): string {
  return `((${conditionSql(db, c)})${scopeSql(c, scopeNow(), catalogSaved(db))})`
}
function conditionSql(db: Database.Database, c: HealthCondition): string {
  switch (c) {
    case 'title': return "(p.title = '' OR ff_camera_title(p.title) = 1)"
    case 'titleGarbled': return 'ff_garbled_title(p.title) = 1'
    case 'titleSpelling': misspelled = spellingNow(db).titles; return 'ff_misspelled_title(p.title) = 1'
    case 'titleSpacing': syncTidyFine(db); return `(ff_title_slips(p.title) & ${kindsMask()}) <> 0`
    case 'titleNumber': return 'ff_file_number(p.title) = 1'
    case 'description': return 'p.has_description = 0'
    case 'tags': return 'p.has_tags = 0'
    case 'tagsOne': return '(p.has_tags = 1 AND (SELECT COUNT(*) FROM tag_photo tp WHERE tp.photo_id = p.photo_id) = 1)'
    case 'location': return 'p.has_location = 0'
    case 'dateFuture': return "(p.date_taken <> '' AND substr(p.date_taken, 1, 10) > date('now', 'localtime'))"
    // More than 14 hours after the upload: the widest time-zone gap, since the date taken is local and the upload isn't (3.35 review: 7 of 37 were time zones)
    case 'dateAfterUpload': return "(p.date_upload IS NOT NULL AND p.date_taken <> '' AND strftime('%s', p.date_taken) - p.date_upload > 50400)"
    case 'datePlaceholder': return GUESSED_DATE_SQL
    case 'descLink': return `(p.desc_flags & ${DESC_ONLY_LINK}) <> 0`
    case 'descCopy': return `(p.desc_flags & ${DESC_COPIES_TITLE}) <> 0`
    case 'descMarkup': return `(p.desc_flags & ${DESC_ONLY_MARKUP}) <> 0`
    case 'descTags': return `(p.desc_flags & ${DESC_LOOKS_LIKE_TAGS}) <> 0`
    // Flickr sends 0, 0 for "no location", so a real geotag at 0, 0 is told apart by its accuracy (set only when a place was chosen)
    case 'locNull': return '(p.has_location = 0 AND p.geo_accuracy > 0)'
    // Flickr's precision runs from 1 (the whole world) to 16 (a street): 10 or less is a region, a country or worse. Unrecorded (0) is not counted
    case 'locVague': return '(p.has_location = 1 AND p.geo_accuracy BETWEEN 1 AND 10)'
    case 'locFar': refreshFar(db); return 'p.photo_id IN (SELECT photo_id FROM health_far)'
    case 'locTitle': refreshTitleFar(db); return 'p.photo_id IN (SELECT photo_id FROM health_titlefar)'
    case 'mayBePrivate': refreshPrivate(db); return 'p.photo_id IN (SELECT photo_id FROM health_private)'
    case 'duplicates': return `(p.date_upload IS NOT NULL AND p.date_taken IN ${dupGroupsSql()})`
    case 'tagsMany': return `(SELECT COUNT(*) FROM tag_photo tp WHERE tp.photo_id = p.photo_id) >= ${tagLimit()}`
  }
}

// ── Locations far from the photos taken around them ─────────────────────────
// A photo is "far" when the photos taken just before and just after it (within an hour) agree with each other
// (within 5 km) but it sits more than 50 km from both. Photos dated at midnight are left out: scans of old prints carry
// a made-up time, so their "neighbours" are not really taken around the same moment. Worked out in code, kept in a temporary table.
const FAR_KM = 50, AGREE_KM = 5, FAR_WINDOW_S = 3600
function km(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180
  const dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
const MADE_UP_RUN = 8, SAME_SPOT_S = 120
/** The far photos among located, timed photos sorted by time (#551):
 *  - a run of 8 or more photos each dated a second or less after the one before is a made-up time set in a batch (a whole event can't happen in
 *    seconds), so it is left out, as neighbors and as finds;
 *  - a photo pinned at exactly the same spot within 2 minutes is the same moment, not a neighbor, so the next photo along is used instead. */
export function farFromNeighbors(all: { id: string; t: number; lat: number; lon: number }[]): string[] {
  const skip = new Set<number>()
  let start = 0
  for (let i = 1; i <= all.length; i++) {
    if (i < all.length && all[i].t - all[i - 1].t >= 0 && all[i].t - all[i - 1].t <= 1) continue
    if (i - start >= MADE_UP_RUN) for (let k = start; k < i; k++) skip.add(k)
    start = i
  }
  const rows = all.filter((_, i) => !skip.has(i))
  const sameSpot = (x: typeof rows[number], y: typeof rows[number]): boolean => Math.abs(x.t - y.t) <= SAME_SPOT_S && x.lat === y.lat && x.lon === y.lon
  const neighbor = (m: number, step: number): number | null => {
    for (let j = m + step; j >= 0 && j < rows.length; j += step) if (!sameSpot(rows[j], rows[m])) return j
    return null
  }
  const far: string[] = []
  for (let i = 0; i < rows.length; i++) {
    const ai = neighbor(i, -1), bi = neighbor(i, 1)
    if (ai === null || bi === null) continue
    const a = rows[ai], m = rows[i], b = rows[bi]
    if (m.t - a.t > FAR_WINDOW_S || b.t - m.t > FAR_WINDOW_S) continue
    if (km(a.lat, a.lon, b.lat, b.lon) > AGREE_KM) continue
    if (km(m.lat, m.lon, a.lat, a.lon) > FAR_KM && km(m.lat, m.lon, b.lat, b.lon) > FAR_KM) far.push(m.id)
  }
  return far
}
let farKey = ''
function refreshFar(db: Database.Database): void {
  const key = checkTime(db, 'last_scan_at')
  if (key === farKey) return
  const rows = db.prepare("SELECT photo_id AS id, date_taken AS d, latitude AS lat, longitude AS lon FROM photo_meta WHERE has_location = 1 AND latitude IS NOT NULL AND length(date_taken) >= 19 AND substr(date_taken, 12, 5) <> '00:00' ORDER BY date_taken, photo_id").all() as { id: string; d: string; lat: number; lon: number }[]
  const at = (d: string): number => new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)), Number(d.slice(11, 13)), Number(d.slice(14, 16)), Number(d.slice(17, 19))).getTime() / 1000
  const far = farFromNeighbors(rows.map(r => ({ id: r.id, t: at(r.d), lat: r.lat, lon: r.lon })))
  const insert = db.prepare('INSERT OR IGNORE INTO health_far (photo_id) VALUES (?)')
  db.transaction(() => { db.exec('DELETE FROM health_far'); for (const id of far) insert.run(id) })()
  farKey = key
}

// ── May not be meant to be public (#373) ─────────────────────────────────
// Learned from your own library, nothing to set up: a tag on 100 or more photos where 98% or more of them aren't public is one you usually keep
// private (a person's name, a school, family events). A public photo with such a tag is listed. It's Very likely when it has two such tags, or
// it's also in an album of 10 or more photos that is 95% or more not public. Tags you said are fine to be public are left out. Works only once
// the library list has saved who can see each photo. Worked out on this Mac; nothing is sent to Flickr.
const PRIVATE_TAG_MIN = 100, PRIVATE_TAG_SHARE = 98, PRIVATE_ALBUM_MIN = 10, PRIVATE_ALBUM_SHARE = 95
const publicOkKey = (name: string): string => `publicok:${name}`
// An album whose public photos you said are fine (#601): its public photos aren't listed for being in it
const albumOkKey = (id: string): string => `publicokalbum:${id}`
export function publicOkAlbums(db: Database.Database): string[] {
  return (db.prepare("SELECT key FROM tag_index_meta WHERE key LIKE 'publicokalbum:%' ORDER BY key").all() as { key: string }[]).map(r => r.key.slice('publicokalbum:'.length))
}
export function setPublicOkAlbum(db: Database.Database, id: string, ok: boolean): void {
  if (ok) db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, '1')").run(albumOkKey(id))
  else db.prepare('DELETE FROM tag_index_meta WHERE key = ?').run(albumOkKey(id))
  privateKey = ''
}
/** The tags you said are fine to be public (clean names). */
export function publicOkTags(db: Database.Database): string[] {
  return (db.prepare("SELECT key FROM tag_index_meta WHERE key LIKE 'publicok:%' ORDER BY key").all() as { key: string }[]).map(r => r.key.slice('publicok:'.length))
}
export function setPublicOk(db: Database.Database, name: string, ok: boolean): void {
  if (ok) db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, '1')").run(publicOkKey(name))
  else db.prepare('DELETE FROM tag_index_meta WHERE key = ?').run(publicOkKey(name))
  privateKey = ''
}
let privateKey = ''
function refreshPrivate(db: Database.Database): void { allAtOnce(privateSteps(db, { last_scan_at: checkTime(db, 'last_scan_at'), albums_scanned_at: checkTime(db, 'albums_scanned_at') }))?.() }
/** After an update (#746): the same, a little at a time. Null when nothing has asked for it yet. */
export function* freshPrivate(db: Database.Database, times: { last_scan_at: string; albums_scanned_at: string }): Steps<(() => void) | null> {
  if (!privateKey) return null
  healthDb()
  return yield* privateSteps(db, times)
}
function* privateSteps(db: Database.Database, times: { last_scan_at: string; albums_scanned_at: string }): Steps<(() => void) | null> {
  const meta = (k: string): string => (db.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? ''
  const ok = publicOkTags(db)
  const okAlbums = new Set(publicOkAlbums(db))
  const key = `${times.last_scan_at}|${times.albums_scanned_at}|${meta('has_catalog_v2')}|${ok.join(',')}|${[...okAlbums].join(',')}`
  if (key === privateKey) return null
  const found = new Map<string, { strong: number; tag: string; share: number; album: number; albumId: string | null }>()
  if (meta('has_catalog_v2') === '1') {
    const skip = new Set(ok)
    // One tag at a time: over the whole library in one read this took most of a second
    const share = db.prepare('SELECT COUNT(*) AS n, SUM(p.privacy <> 0) AS np FROM tag_photo tp JOIN photo_meta p ON p.photo_id = tp.photo_id WHERE tp.tag_id = ?')
    const learned: { id: number; name: string; display: string; n: number; np: number }[] = []
    for (const t of db.prepare(`SELECT id, name, COALESCE(display, name) AS display FROM tag_names WHERE photo_count >= ${PRIVATE_TAG_MIN} AND name NOT LIKE '%:%' ORDER BY id`).all() as { id: number; name: string; display: string }[]) {
      yield
      const { n, np } = share.get(t.id) as { n: number; np: number | null }
      if (n >= PRIVATE_TAG_MIN && (np ?? 0) * 100 >= PRIVATE_TAG_SHARE * n && !skip.has(t.name)) learned.push({ ...t, n, np: np ?? 0 })
    }
    const byId = new Map(learned.map(t => [t.id, t]))
    let privateAlbums = new Set<string>()
    try {
      privateAlbums = new Set((db.prepare(`SELECT ap.album_id AS id FROM album_photo ap JOIN photo_meta p ON p.photo_id = ap.photo_id GROUP BY ap.album_id HAVING COUNT(*) >= ${PRIVATE_ALBUM_MIN} AND SUM(p.privacy <> 0) * 100 >= ${PRIVATE_ALBUM_SHARE} * COUNT(*)`).all() as { id: string }[]).map(r => r.id).filter(id => !okAlbums.has(id)))
    } catch { /* no album list yet */ }
    yield
    const hits = new Map<string, number[]>()
    if (byId.size) {
      for (const r of db.prepare(`SELECT tp.photo_id AS pid, tp.tag_id AS tid FROM tag_photo tp JOIN photo_meta p ON p.photo_id = tp.photo_id WHERE p.privacy = 0 AND tp.tag_id IN (${[...byId.keys()].join(',')})`).all() as { pid: string; tid: number }[]) {
        const a = hits.get(r.pid); if (a) a.push(r.tid); else hits.set(r.pid, [r.tid])
      }
    }
    yield
    // Every public photo in such an album, and the album (#601: being in one is a reason of its own)
    const inPrivateAlbum = new Map<string, string>()
    if (privateAlbums.size) {
      try {
        const ids = [...privateAlbums]
        for (const r of db.prepare(`SELECT ap.photo_id AS pid, ap.album_id AS aid FROM album_photo ap JOIN photo_meta p ON p.photo_id = ap.photo_id WHERE p.privacy = 0 AND ap.album_id IN (${ids.map(() => '?').join(',')})`).all(...ids) as { pid: string; aid: string }[]) {
          if (!inPrivateAlbum.has(r.pid)) inPrivateAlbum.set(r.pid, r.aid)
        }
      } catch { /* no album list yet */ }
    }
    for (const [pid, tids] of hits) {
      const tags = tids.map(t => byId.get(t)!).sort((a, b) => b.np / b.n - a.np / a.n)
      const album = inPrivateAlbum.has(pid) ? 1 : 0
      found.set(pid, { strong: tags.length >= 2 || album ? 1 : 0, tag: tags.map(t => t.display).join('\u0000'), share: Math.floor((tags[0].np / tags[0].n) * 100), album, albumId: inPrivateAlbum.get(pid) ?? null })
    }
    // In such an album, with no such tag: Possible (#601)
    for (const [pid, aid] of inPrivateAlbum) if (!found.has(pid)) found.set(pid, { strong: 0, tag: '', share: 0, album: 1, albumId: aid })
  }
  return () => {
    const insert = db.prepare('INSERT OR IGNORE INTO health_private (photo_id, strong, tag, share, album, album_id) VALUES (?, ?, ?, ?, ?, ?)')
    db.transaction(() => { db.exec('DELETE FROM health_private'); for (const [id, f] of found) insert.run(id, f.strong, f.tag, f.share, f.album, f.albumId) })()
    privateKey = key
  }
}

// Geotags far from the place their title names, worked out in locationHints.ts and kept in a temporary table
let titleFarStamp = ''
function refreshTitleFar(db: Database.Database): void {
  const key = titleFarKey(db)
  if (key === titleFarStamp) return
  const insert = db.prepare('INSERT OR IGNORE INTO health_titlefar (photo_id) VALUES (?)')
  const ids = titleFarIds(db)
  db.transaction(() => { db.exec('DELETE FROM health_titlefar'); for (const id of ids) insert.run(id) })()
  titleFarStamp = key
}

const asStatus = (s: string | null): PlanStatus => (s === 'fine' || s === 'plan' ? s : 'open')

/** A planned photo you fixed leaves the plan as soon as its In plan list opens, not only after the next Update (#502): when the check no longer
 *  flags it and the photo itself changed since it was planned (FlickrFetch's list already has your edit), that is the fix, recorded as usual.
 *  One that the check stopped flagging for another reason (a setting, a nearby photo) stays, labeled No longer flagged. */
export function settlePlan(condition: HealthCondition): void {
  const db = healthDb()
  if (checksHeld(db) || (condition === 'titleSpelling' && !spellingKnown(db))) return   // an old list proves nothing: the look when the new ones are in does it (Vera, 3.43)
  try {
    const stale = db.prepare(`SELECT 1 FROM photo_meta p JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ? AND s.status = 'plan' WHERE NOT (${whereFor(db, condition)}) LIMIT 1`).get(condition)
    if (stale) observe(db, [{ check: `photos:${condition}`, keys: photoFlagged(condition) }])
  } catch (err) { logError('Failed to settle the plan', err) }
}

/** Every photo a check finds, whatever videos and privacy it is set to look at, less those marked fine: what the fix record watches (#344). */
export function photoFlagged(condition: HealthCondition): string[] {
  const db = healthDb()
  return (db.prepare(`SELECT p.photo_id AS id FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ? WHERE (${conditionSql(db, condition)}) AND COALESCE(s.status, '') <> 'fine'`).all(condition) as { id: string }[]).map(r => r.id)
}

/** Whether Misspelled title is the whole list: false while words are still to be put to the Mac's spell checker. */
export const titleSpellingKnown = (): boolean => spellingKnown(healthDb())

/** Puts any new title words to the spell checker, unless the check is off. */
export async function titleSpellingReady(): Promise<void> {
  if (ruleState(loadSettings().cleanupRules, 'photos:titleSpelling') === 'off') return
  const db = healthDb()
  if (hasData(db)) await askAboutTitles(db)
}

const SPELLING_WAIT_MS = 2500   // usually about a second

/** Waits a moment for the spell checker, so counts come whole. If it takes longer, the counts are given without it and `late` is called when it is done: nothing else waits on it. */
export async function spellingSoon(late: () => void, waitMs: number = SPELLING_WAIT_MS, ask: () => Promise<void> = titleSpellingReady): Promise<void> {
  const asked = ask().catch(err => { logError('Failed to check title spelling', err) })
  let timer: ReturnType<typeof setTimeout> | undefined
  const slow = await Promise.race([asked.then(() => false), new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), waitMs) })])
  clearTimeout(timer)
  if (slow) void asked.then(late)
}

function hasData(db: Database.Database): boolean {
  const row = db.prepare("SELECT value FROM tag_index_meta WHERE key = 'has_photo_meta'").get() as { value: string } | undefined
  return row?.value === '1'
}

// The checks about where a photo's own geotag is: their rows can open the Map on that geotag ("Show on the map"). A photo with no geotag has no place to show.
const OWN_PLACE = new Set<string>(['locNull', 'locVague', 'locFar'])
export function ownPlace(condition: string, lat: number | null, lon: number | null): { lat: number; lon: number } | undefined {
  return OWN_PLACE.has(condition) && lat !== null && lon !== null ? { lat, lon } : undefined
}

// The one rule for "how many photos do the checks speak about": videos are part of the total only while at least one check that is on looks at them.
// The summary and the Overview both use it, so their totals always agree.
function videosCounted(): boolean {
  const cleanupRules = loadSettings().cleanupRules
  const scope = scopeNow()
  return HEALTH_CONDITIONS.some(c => ruleState(cleanupRules, `photos:${c}`) !== 'off' && includesVideos(c, scope))
}
const NOT_VIDEO = "COALESCE(p.media, 'photo') <> 'video'"

const IN_ALBUM = 'p.photo_id IN (SELECT photo_id FROM album_photo WHERE album_id = ?)'   // the album filter (#516)

/** How many photos each check lists; with an album, only that album's (#516). */
export const healthSummary = (album?: string): HealthSummary => allAtOnce(summarySteps(album))
function* summarySteps(album?: string): Steps<HealthSummary> {
  const db = healthDb()
  if (!hasData(db)) return { hasData: false, photos: 0, rows: [] }
  const within = album ? ` AND ${IN_ALBUM}` : '', ids = album ? [album] : []
  const photos = (db.prepare(`SELECT COUNT(*) AS n FROM photo_meta p WHERE ${videosCounted() ? '1 = 1' : NOT_VIDEO}${within}`).get(...ids) as { n: number }).n
  const rows: HealthSummary['rows'] = []
  for (const condition of HEALTH_CONDITIONS) {
    yield
    const where = whereFor(db, condition)
    const count = (status: string): number => (db.prepare(`
      SELECT COUNT(*) AS n FROM photo_meta p
      LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ?
      WHERE ${where} AND ${status}${within}
    `).get(condition, ...ids) as { n: number }).n
    const plan = (db.prepare("SELECT COUNT(*) AS n FROM photo_health_state s JOIN photo_meta p ON p.photo_id = s.photo_id WHERE s.condition = ? AND s.status = 'plan'" + within).get(condition, ...ids) as { n: number }).n
    const open = count('s.status IS NULL')
    yield
    rows.push({ condition, open, fine: count("s.status = 'fine'"), plan })
  }
  const spelling = spellingFailed(db) ? 'unavailable' as const : !spellingKnown(db) && ruleState(loadSettings().cleanupRules, 'photos:titleSpelling') !== 'off' ? 'checking' as const : undefined
  return { hasData: true, photos, rows, ...(spelling ? { spelling } : {}) }
}

interface Row { photo_id: string; title: string; thumb_url: string; date_taken: string; latitude: number | null; longitude: number | null; status: string | null; tags?: number; unflagged?: number }

// Empty titles go last when sorting by title
const HEALTH_ORDER: Record<HealthSort, string> = {
  newest: 'p.date_taken DESC, p.photo_id DESC',
  oldest: "(p.date_taken = ''), p.date_taken ASC, p.photo_id ASC",
  title: "(p.title = ''), ff_fold(p.title), p.photo_id DESC",
  titleDesc: "(p.title = ''), ff_fold(p.title) DESC, p.photo_id DESC"
}

// The part of a list query after SELECT: which photos (check, open or fine, title filter, year) and the values to bind
function listBase(db: Database.Database, q: HealthExportQuery): { base: string; params: (string | number)[] } {
  const search = (q.search ?? '').trim()
  // In plan lists what you parked; it leaves the plan only when an Update shows it fixed
  const which = q.status === 'plan' ? "s.status = 'plan'" : `${whereFor(db, q.condition)} AND ${q.status === 'fine' ? "s.status = 'fine'" : 's.status IS NULL'}`
  const filter = `${which}${search ? " AND ff_fold(p.title) LIKE ? ESCAPE '\\'" : ''}${q.year ? ' AND substr(p.date_taken, 1, 4) = ?' : ''}${q.album ? ` AND ${IN_ALBUM}` : ''}${q.reason && REASONS[q.condition]?.[q.reason] ? ` AND ${kindOff(q) ? '0' : REASONS[q.condition]![q.reason].sql}` : ''}`
  const base = `FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ? WHERE ${filter}`
  const params: (string | number)[] = [q.condition]
  if (search) params.push(`%${searchFold(search).replace(/[\\%_]/g, m => '\\' + m)}%`)
  if (q.year) params.push(q.year)
  if (q.album) params.push(q.album)
  return { base, params }
}

/** Every photo on Misspelled title now, To review and In plan, whatever filter is on: what a fix in all titles is worked out from, and counted by (#594). */
export function misspelledRows(): { photoId: string; title: string }[] {
  const db = healthDb()
  return db.prepare(`SELECT p.photo_id AS photoId, p.title FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = 'titleSpelling'
    WHERE ${whereFor(db, 'titleSpelling')} AND (s.status IS NULL OR s.status = 'plan') ORDER BY ${HEALTH_ORDER.newest}`).all() as { photoId: string; title: string }[]
}

/** Whether a title still looks misspelled once this one word is put right. */
const otherSlip = (title: string, o: WordOffer, shouldRead: string | undefined): boolean => { const p = respell(title, o); return !(p && 'after' in p && p.after === shouldRead) }

function queryRows(q: HealthExportQuery, limit: number, offset: number): { rows: HealthPhoto[]; total: number; reasons?: HealthListPage['reasons'] } {
  const db = healthDb()
  const { base, params } = listBase(db, q)
  const total = (db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...params) as { n: number }).n
  const tagCount = q.condition === 'tagsMany' ? ', (SELECT COUNT(*) FROM tag_photo tp WHERE tp.photo_id = p.photo_id) AS tags' : ''
  // In plan: which of these the check would not list now. Misspelled title is only judged once every word has been asked about.
  const judge = q.status === 'plan' && (q.condition !== 'titleSpelling' || spellingKnown(db))
  const unflagged = judge ? `, CASE WHEN ${whereFor(db, q.condition)} THEN 0 ELSE 1 END AS unflagged` : ''
  // May not be meant to be public: Very likely rows first (#373)
  const first = q.condition === 'mayBePrivate' ? 'COALESCE((SELECT strong FROM health_private h WHERE h.photo_id = p.photo_id), 0) DESC, ' : ''
  const raw = db.prepare(`SELECT p.photo_id, p.title, p.thumb_url, p.date_taken, p.latitude, p.longitude, s.status${tagCount}${unflagged} ${base} ORDER BY ${first}${HEALTH_ORDER[q.sort ?? 'newest']} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as Row[]
  const owner = ownerNsid()
  const kind = ruleById(`photos:${q.condition}`)?.kind ?? ''
  // No title or camera-file title: how many rows of each kind, so the Reason menu can show them
  let reasons: HealthListPage['reasons']
  const menu = REASONS[q.condition]
  if (menu) {
    const b = listBase(db, { ...q, reason: undefined })
    const n = (sql: string): number => (db.prepare(`SELECT COUNT(*) AS n ${b.base} AND ${sql}`).get(...b.params) as { n: number }).n
    const on = q.condition === 'titleSpacing' ? new Set<string>(kindsOn()) : null   // only the kinds looked for
    reasons = Object.fromEntries(Object.entries(menu).filter(([k]) => !on || on.has(k)).map(([k, v]) => [k, n(v.sql)]))
  }
  // May not be meant to be public: why each row is listed (#373)
  const priv = q.condition === 'mayBePrivate' && raw.length
    ? new Map((db.prepare(`SELECT photo_id, strong, tag, share, album, album_id FROM health_private WHERE photo_id IN (${raw.map(() => '?').join(',')})`).all(...raw.map(r => r.photo_id)) as { photo_id: string; strong: number; tag: string; share: number; album: number; album_id: string | null }[]).map(r => [r.photo_id, r]))
    : null
  // The album each row is listed for, with how many of its photos aren't public (#601)
  const albumInfo = new Map<string, { title: string; n: number; np: number }>()
  for (const id of new Set([...(priv?.values() ?? [])].map(v => v.album_id).filter((x): x is string => !!x))) {
    try {
      const a = db.prepare('SELECT a.title AS title, COUNT(*) AS n, SUM(p.privacy <> 0) AS np FROM album a JOIN album_photo ap ON ap.album_id = a.id JOIN photo_meta p ON p.photo_id = ap.photo_id WHERE a.id = ?').get(id) as { title: string | null; n: number; np: number } | undefined
      if (a && a.n) albumInfo.set(id, { title: a.title || 'Untitled album', n: a.n, np: a.np })
    } catch { /* no album list */ }
  }
  // Unknown or default date: which reason each row has (#368)
  const dateKind = q.condition === 'datePlaceholder' && raw.length
    ? new Map((db.prepare(`SELECT p.photo_id AS id, CASE WHEN ${DATE_REASON_SQL.default} THEN 'Default date' WHEN ${DATE_REASON_SQL.reset} THEN 'Clock reset' ELSE 'Date unknown' END AS k FROM photo_meta p WHERE p.photo_id IN (${raw.map(() => '?').join(',')})`).all(...raw.map(r => r.photo_id)) as { id: string; k: string }[]).map(r => [r.id, r.k]))
    : null
  const words = q.condition === 'titleSpelling' && raw.length ? lookAtWords(db, misspelledRows()) : null
  const tidyOn = q.condition === 'titleSpacing' ? kindsOn() : null
  const kept = tidyOn ? fineKinds(db, raw.map(r => r.photo_id)) : null
  return {
    ...(reasons ? { reasons } : {}),
    total,
    rows: raw.map(r => {
      const hint = hintFor(db, q.condition, r.photo_id, r.date_taken, r.latitude !== null && r.longitude !== null ? { lat: r.latitude, lon: r.longitude } : null)
      const pv = priv?.get(r.photo_id)
      const pvTags = pv && pv.tag ? pv.tag.split('\u0000') : []
      const pvAlbum = pv?.album_id ? albumInfo.get(pv.album_id) : undefined
      const albumLine = pvAlbum ? `the album "${pvAlbum.title}", where ${pvAlbum.np.toLocaleString('en-US')} of its ${pvAlbum.n.toLocaleString('en-US')} photos aren't public` : 'an album where almost no photos are public'
      const pvHint = !pv ? undefined : pvTags.length === 0 ? `It's in ${albumLine}.`
        : `Most of your photos tagged ${pvTags.map(t => `"${t}"`).join(' and ')} aren't public (${pv.share}%${pvTags.length > 1 ? ' or more' : ''}).${pv.album ? ` It's also in ${albumLine}.` : ''}`
      const garbled = q.condition === 'titleGarbled' ? titleProblem(r.title) : null
      const spelling = q.condition === 'titleSpelling' ? spellingFix(db, r.title, false, words?.live) : null
      const slips = tidyOn ? titleSlips(r.title).filter(k => tidyOn.includes(k) && (r.status === 'fine' || !kept?.get(r.photo_id)?.has(k))) : undefined   // #372: marked in the title itself
      const repeats = spelling?.words.find(w => w.repeat)?.photos
      const number = q.condition === 'titleNumber' ? fileNumber(r.title) : null
      // A word with two likely spellings isn't filled in, only named in the why line (#499)
      const fixed = (spelling ? (spelling.choices.length ? (spelling.open !== r.title ? spelling.open : undefined) : spelling.shouldRead) : undefined) ?? garbled?.shouldRead
      const why = spelling?.why
      const offers = words && r.status !== 'fine' ? wordsToFix(db, r.title).flatMap(k => { const f = words.fixes.get(k), own = f && respell(r.title, f); return f && own && 'after' in own ? [{ word: f.word, to: f.to, photos: f.photos, ...(f.place ? { place: true } : {}), ...(f.options ? { options: f.options } : {}), ...(f.photos < (words.live.get(k) ?? 0) ? { some: true } : {}) }] : [] }).sort((a, b) => b.photos - a.photos) : []
      const shouldRead = fixed ? `Should read: ${fixed}${why ? ` · ${why}` : ''}` : undefined
      return {
      ...(slips?.length ? { slips } : {}), ...(number ? { endNumber: number.tail } : {}), ...(hint?.clue ? { clue: hint.clue } : {}),
      ...(fixed ? { shouldRead: fixed } : {}), ...(why ? { why } : {}), ...(offers.length ? { words: offers, ...(otherSlip(r.title, offers[0], spelling?.shouldRead) ? { otherSlip: true } : {}) } : {}),
      hint: shouldRead ?? (why || undefined) ?? pvHint ?? hint?.text, ...(pv && pvTags.length ? { publicTags: pvTags } : {}), ...(pv?.album_id && pvAlbum ? { publicAlbum: { id: pv.album_id, title: pvAlbum.title } } : {}), hintMapUrl: hint?.mapUrl, hintGeo: hint?.geo ?? ownPlace(q.condition, r.latitude, r.longitude),
      photoId: r.photo_id,
      title: r.title,
      thumbUrl: r.thumb_url,
      dateTaken: r.date_taken,
      ...(r.tags === undefined ? {} : { tags: r.tags }),
      ...(r.unflagged ? { unflagged: true } : {}),
      kind: pv ? (pv.strong ? 'Very likely' : 'Possible') : spelling ? (!spelling.sure ? 'Less certain' : repeats ? `In ${countOf(repeats, 'title')}` : 'Spelling') : garbled ? garbled.kind : slips?.length ? slips.map(k => TIDY_LABEL[k]).join(' · ') : q.condition === 'title' ? (r.title.trim() === '' ? 'No title' : 'Camera-file title') : dateKind?.get(r.photo_id) ?? kind,
      flickrUrl: owner ? `https://www.flickr.com/photos/${owner}/${r.photo_id}` : `https://www.flickr.com/photo.gne?id=${r.photo_id}`,
      status: asStatus(r.status)
    } })
  }
}

export function healthList(q: HealthListQuery): HealthListPage {
  if (q.status === 'plan' && q.offset === 0) settlePlan(q.condition)
  return queryRows(q, Math.min(Math.max(q.limit, 1), 500), Math.max(q.offset, 0))
}

// Every photo id in a list (not just the page on screen), newest first, for the batch editor
export function healthIds(q: HealthExportQuery): string[] {
  const db = healthDb()
  const { base, params } = listBase(db, q)
  return (db.prepare(`SELECT p.photo_id ${base} ORDER BY ${HEALTH_ORDER[q.sort ?? 'newest']}`).all(...params) as { photo_id: string }[]).map(r => r.photo_id)
}

/** Every row of a list, for the plan's checklist and spreadsheet. */
export const healthAll = (q: HealthExportQuery): HealthPhoto[] => queryRows(q, 1_000_000, 0).rows

export function healthSet(req: HealthSetRequest): void {
  const db = healthDb()
  // On Spacing and punctuation in title, fine is about the slips the title has now (#372)
  if (req.condition === 'titleSpacing' && (req.status === 'fine' || db.prepare("SELECT 1 FROM photo_health_state WHERE photo_id = ? AND condition = 'titleSpacing' AND status = 'fine'").get(req.photoId))) setTidyFine(db, req.photoId, req.status === 'fine')
  // On Misspelled title, fine is about the spelling, so it holds in every title that has it; Undo takes that back
  const spellingMark = req.condition === 'titleSpelling'
  const wasFine = spellingMark && !!db.prepare("SELECT 1 FROM photo_health_state WHERE photo_id = ? AND condition = 'titleSpelling' AND status = 'fine'").get(req.photoId)
  if (wasFine && req.status === 'open') acceptSpelling(db, req.photoId, false)
  if (req.status === 'open') {
    db.prepare('DELETE FROM photo_health_state WHERE photo_id = ? AND condition = ?').run(req.photoId, req.condition)
    clearFineReason(`photos:${req.condition}`, req.photoId)
  } else {
    db.prepare(`
      INSERT INTO photo_health_state (photo_id, condition, status, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(photo_id, condition) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
    `).run(req.photoId, req.condition, req.status, Date.now())
  }
  setPlanned(`photos:${req.condition}`, [req.photoId], req.status === 'plan')
  if (spellingMark && req.status === 'fine') acceptSpelling(db, req.photoId, true)
}

// Albums that stand out (#516): an Issue at least twice as common in the album as in the whole library. The biggest share of the album comes first, or the
// biggest albums would always win. Each check gets up to STAND_EACH places before one check with many albums fills the rest
const STAND_PHOTOS = 20, STAND_COUNT = 10, STAND_EACH = 3, STAND_MOST = 10
export function albumsThatStandOut(db: Database.Database, issuesOf: ReadonlyMap<string, HealthCondition[]>, totals: Record<HealthCondition, number>): HealthOverview['albums'] {
  const albums = new Map<string, { total: number; by: Map<HealthCondition, number> }>()
  try {
    for (const { a, p } of db.prepare('SELECT album_id AS a, photo_id AS p FROM album_photo').iterate() as IterableIterator<{ a: string; p: string }>) {
      const mine = issuesOf.get(p)
      if (!mine) continue
      let e = albums.get(a)
      if (!e) { e = { total: 0, by: new Map() }; albums.set(a, e) }
      e.total++
      for (const c of mine) e.by.set(c, (e.by.get(c) ?? 0) + 1)
    }
  } catch { return [] }   // the albums haven't been read yet
  const found: { condition: HealthCondition; albumId: string; count: number; total: number }[] = []
  for (const [albumId, e] of albums) {
    if (e.total < STAND_PHOTOS) continue
    for (const [condition, count] of e.by) if (count >= STAND_COUNT && count / e.total >= 2 * totals[condition] / Math.max(issuesOf.size, 1)) found.push({ condition, albumId, count, total: e.total })
  }
  found.sort((x, y) => y.count / y.total - x.count / x.total || y.count - x.count)
  const each = new Map<HealthCondition, number>()
  const early = (f: { condition: HealthCondition }): boolean => { const n = (each.get(f.condition) ?? 0) + 1; each.set(f.condition, n); return n <= STAND_EACH }
  const first = found.filter(early), picked = new Set([...first, ...found.filter(f => !first.includes(f))].slice(0, STAND_MOST)), top = found.filter(f => picked.has(f))
  const title = db.prepare('SELECT title FROM album WHERE id = ?')
  return top.map(f => ({ ...f, title: (title.get(f.albumId) as { title: string } | undefined)?.title ?? '' }))
}

// The numbers behind the dashboard: how complete the library is, by type, by year, and where gaps bunch up
export function healthOverview(): HealthOverview {
  const db = healthDb()
  const none = Object.fromEntries(HEALTH_CONDITIONS.map(c => [c, 0])) as Record<HealthCondition, number>
  if (!hasData(db)) return { hasData: false, photos: 0, complete: 0, withGap: 0, warnOnly: 0, twoOrMore: 0, onlyOne: { ...none }, byType: [], byYear: [], clusters: [], albums: [] }
  // Checks that are Off are left out entirely; Warnings are listed but do not count towards "complete"
  const cleanupRules = loadSettings().cleanupRules
  const stateOf = (c: HealthCondition): 'off' | 'optional' | 'on' => ruleState(cleanupRules, `photos:${c}`)
  const conds = HEALTH_CONDITIONS.filter(c => stateOf(c) !== 'off')
  // One pass over every photo: a column per check that is switched on
  const select = conds.map((c, i) => `CASE WHEN ${whereFor(db, c)} THEN 1 ELSE 0 END AS c${i}`).join(', ')
  const videoPart = videosCounted() ? '' : ` WHERE ${NOT_VIDEO}`
  const rows = db.prepare(`SELECT p.photo_id AS id, substr(p.date_taken, 1, 4) AS y${select ? ', ' + select : ''} FROM photo_meta p${videoPart}`).all() as Record<string, number | string>[]
  // Gaps marked fine do not count
  const fine = new Set((db.prepare("SELECT photo_id || '|' || condition AS k FROM photo_health_state WHERE status = 'fine'").all() as { k: string }[]).map(r => r.k))
  type YearRow = HealthOverview['byYear'][number]
  const years = new Map<string, YearRow>()
  const totals = { ...none }
  const onlyOne = { ...none }
  let withGap = 0, twoOrMore = 0, warnOnly = 0
  const issuesOf = new Map<string, HealthCondition[]>()   // every photo counted, with its Issues: what the albums that stand out are worked out from
  for (const r of rows) {
    const y = String(r.y) || 'Unknown'
    const e = years.get(y) ?? { year: y, total: 0, anyGap: 0, both: 0, warnOnly: 0, by: { ...none } }
    e.total++
    let issues = 0, warns = 0
    let only: HealthCondition | null = null
    const mine: HealthCondition[] = []
    conds.forEach((c, i) => {
      if (r[`c${i}`] !== 1 || fine.has(`${r.id}|${c}`)) return
      totals[c]++; e.by[c]++
      if (stateOf(c) === 'on') { issues++; mine.push(c); only = issues === 1 ? c : null } else warns++
    })
    issuesOf.set(String(r.id), mine)
    // A photo counts once, as an Issue, if it has any Issue gap; warnOnly holds those with only warnings
    if (issues > 0) { e.anyGap++; withGap++; if (warns > 0) e.both++ } else if (warns > 0) { e.warnOnly++; warnOnly++ }
    if (issues > 1) twoOrMore++
    if (issues === 1 && only) onlyOne[only]++
    years.set(y, e)
  }
  const photos = rows.length
  const byYear = [...years.values()].filter(e => e.year !== 'Unknown').sort((a, b) => a.year.localeCompare(b.year))
  // A cluster is a year where a gap is at least twice as common as in the library overall; the biggest excesses come first
  // (only for the checks that are Issues: these are the places to start)
  const clusters: HealthOverview['clusters'] = []
  for (const condition of conds) {
    if (stateOf(condition) !== 'on') continue
    const rate = totals[condition] / Math.max(photos, 1)
    for (const e of byYear) {
      const count = e.by[condition]
      if (e.total >= 100 && count >= 50 && count / e.total >= 2 * rate) clusters.push({ condition, year: e.year, count, total: e.total })
    }
  }
  const excess = (c: HealthOverview['clusters'][number]): number => c.count - (totals[c.condition] / Math.max(photos, 1)) * c.total
  clusters.sort((a, b) => excess(b) - excess(a))
  return {
    hasData: true, photos, complete: photos - withGap, withGap, warnOnly, twoOrMore, onlyOne,
    byType: conds.map(condition => ({ condition, state: stateOf(condition) as 'optional' | 'on', open: totals[condition] })),
    byYear, clusters: clusters.slice(0, 10), albums: albumsThatStandOut(db, issuesOf, totals)
  }
}

export function healthCsvRows(q: HealthExportQuery): string[][] {
  return queryRows(q, 1_000_000, 0).rows.map(r => [csvCell(r.title || '(no title)'), r.dateTaken, csvCell((q.condition === 'titleSpelling' ? r.hint : r.tags === undefined ? r.kind : `${r.tags} tags`) || ''), csvCell(r.flickrUrl)])
}

export function registerHealthIpc(getWindow: () => BrowserWindow | null): void {
  const soon = (): Promise<void> => spellingSoon(() => getWindow()?.webContents.send('health:spelling'))
  ipcMain.handle('health:summary', async (_event, album: unknown) => { await soon(); noteHealthFixes(); const db = getDb(); return (await inSteps(summarySteps(typeof album === 'string' && album ? album : undefined), () => getDb() !== db))?.value ?? { hasData: false, photos: 0, rows: [] } })
  ipcMain.handle('health:hintStats', () => hintStats(healthDb()))
  // May not be meant to be public: a tag you say is fine to be public, taken back, and the list of them (#373)
  ipcMain.handle('health:publicOk', (_event, tag: unknown, ok: unknown) => {
    if (typeof tag !== 'string' || !tag.trim()) return
    const db = healthDb()
    const name = (db.prepare('SELECT name FROM tag_names WHERE display = ? OR name = ? LIMIT 1').get(tag, tag) as { name: string } | undefined)?.name ?? tag.toLowerCase()
    setPublicOk(db, name, ok === true)
  })
  ipcMain.handle('health:acceptedWords', () => acceptedList(healthDb()))
  ipcMain.handle('health:forgetAccepted', (_event, key: unknown) => (typeof key === 'string' && key.length <= 300 ? forgetAccepted(healthDb(), key) : 0))
  ipcMain.handle('health:publicOkAlbum', (_event, id: unknown, ok: unknown) => { if (typeof id === 'string' && /^\d{1,25}$/.test(id)) setPublicOkAlbum(healthDb(), id, ok === true) })
  ipcMain.handle('health:publicOkAlbums', () => { const db = healthDb(); return publicOkAlbums(db).map(id => { let title = ''; try { title = (db.prepare('SELECT title FROM album WHERE id = ?').get(id) as { title: string } | undefined)?.title ?? '' } catch { /* no album list */ } return { id, title: title || 'An album no longer in your list' } }) })
  ipcMain.handle('health:publicOkList', () => { const db = healthDb(); return publicOkTags(db).map(name => ({ name, display: (db.prepare('SELECT COALESCE(display, name) AS d FROM tag_names WHERE name = ?').get(name) as { d: string } | undefined)?.d ?? name })) })
  ipcMain.handle('health:duplicates', (_event, q: DuplicateQuery) => duplicateGroups(q))
  ipcMain.handle('health:duplicateStats', () => duplicateStats())
  ipcMain.handle('health:photoSizes', (_event, ids: string[]) => {
    const token = loadToken()
    return pixelSizes(healthDb(), ids.slice(0, 200), token ? id => getPhotoSizes(id, token) : null)
  })
  ipcMain.handle('health:overview', async () => { await soon(); return healthOverview() })
  // Sending the whole list somewhere (the organizer, a spreadsheet) does wait: it should not go out half made
  const waitFor = async (q: { condition: string }): Promise<void> => { if (q.condition === 'titleSpelling') await titleSpellingReady() }
  ipcMain.handle('health:list', async (_event, q: HealthListQuery) => { if (q.condition === 'titleSpelling') await soon(); return healthList(q) })
  ipcMain.handle('health:ids', async (_event, q: HealthExportQuery) => { await waitFor(q); return healthIds(q) })
  ipcMain.handle('health:set', (_event, req: HealthSetRequest) => healthSet(req))
  ipcMain.handle('health:saveCsv', async (_event, q: HealthExportQuery) => (await waitFor(q),
    saveCsvFile(getWindow, `photo-health-${q.condition}-${q.status}.csv`, ['Title', 'Date taken', 'Kind', 'Flickr page'], healthCsvRows(q))))
}
