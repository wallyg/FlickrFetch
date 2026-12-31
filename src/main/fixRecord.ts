import type Database from 'better-sqlite3'
import { getDb } from './database'
import { ruleById } from '../shared/cleanupRules'
import { logError } from './logSafe'
import { PLACE_LEFT_OUT } from '../shared/placeText'

// The record of fixed photo and album findings (#344), the photo and album side of the tag record (correctionLog.ts): "This one is fine" shows where
// a check was wrong, and this shows where it was right and what you did. It keeps what each flagged item looked like, and after the next scan notes
// the ones that are no longer flagged AND whose own details changed. A check that stops flagging something because a rule, a setting or a neighboring
// photo changed logs nothing. Whether the item was in your plan is noted too. Nothing leaves this computer.

export const HOW_PLAN = 'plan item'
export const HOW_OUTSIDE = 'outside your plan'
const GONE = 'no longer in your library'
export const ADDED = 'added to the album', TAKEN_OUT = 'taken out of the album'

type Facts = Record<string, string | number | string[]>
export interface Looked { label: string; facts: Facts }

export function ensureFixTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS health_seen (
      check_id TEXT NOT NULL,        -- 'photos:title', 'albums:noDesc' ...
      item_key TEXT NOT NULL,        -- a photo id, an album id, or "photo|album" for May not fit and May be missing
      label TEXT NOT NULL,
      facts TEXT NOT NULL,           -- the details the check is about, as they were
      planned INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (check_id, item_key)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS health_fix (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      check_id TEXT NOT NULL,
      item_key TEXT NOT NULL,
      label TEXT,
      before TEXT,
      after TEXT,
      planned INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS health_fix_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
}

// Where each check keeps its "plan" and "fine" marks
function stateTable(check: string): { table: string; key: string; condition: string } {
  const [report, condition] = check.split(':')
  if (report === 'photos' || condition === 'noAlbum') return { table: 'photo_health_state', key: 'photo_id', condition }
  if (condition === 'misfit' || condition === 'missing') return { table: 'album_fit_state', key: 'key', condition }
  return { table: 'album_health_state', key: 'album_id', condition }
}

/** The keys carrying one of your marks for one check. */
export function markedKeys(db: Database.Database, check: string, status: 'plan' | 'fine'): string[] {
  const s = stateTable(check)
  try { return (db.prepare(`SELECT ${s.key} AS k FROM ${s.table} WHERE condition = ? AND status = ?`).all(s.condition, status) as { k: string }[]).map(r => r.k) } catch { return [] }   // the table is made with the first mark
}
/** The keys in your plan for one check. */
export const plannedKeys = (db: Database.Database, check: string): string[] => markedKeys(db, check, 'plan')

const short = (s: string): string => (s.length > 300 ? `${s.slice(0, 299)}…` : s)
const named = (title: string): string => title.trim() || '(no title)'

/** Reads what a check is about for one item, from the library list. null when the photo or album is no longer there. */
export function reader(db: Database.Database): (check: string, key: string) => Looked | null {
  const cache = new Map<string, Database.Statement>()
  const q = (sql: string): Database.Statement => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s) } return s }
  const photo = (id: string): { title: string; has_description: number; desc_flags: number; latitude: number | null; longitude: number | null; geo_accuracy: number; has_location: number; date_taken: string; date_unknown: number; privacy: number } | undefined =>
    q('SELECT title, has_description, desc_flags, latitude, longitude, geo_accuracy, has_location, date_taken, date_unknown, privacy FROM photo_meta WHERE photo_id = ?').get(id) as ReturnType<typeof photo>
  const album = (id: string): { title: string; description: string; photo_count: number; in_collection: number } | undefined =>
    q('SELECT title, description, photo_count, in_collection FROM album WHERE id = ?').get(id) as ReturnType<typeof album>
  return (check: string, key: string): Looked | null => {
    const [report, condition] = check.split(':')
    if (condition === 'misfit' || condition === 'missing') {
      const [photoId, albumId] = key.split('|')
      const p = photo(photoId), a = album(albumId)
      if (!p || !a) return null
      const inside = q('SELECT 1 FROM album_photo WHERE album_id = ? AND photo_id = ?').get(albumId, photoId) ? 1 : 0
      return { label: `${named(p.title)} (${condition === 'misfit' ? 'in' : 'for'} ${named(a.title)})`, facts: { album: named(a.title), in: inside } }
    }
    if (report === 'photos' || condition === 'noAlbum') {
      const p = photo(key)
      if (!p) return null
      if (condition === 'noAlbum') {
        const names = (q('SELECT a.title FROM album_photo ap JOIN album a ON a.id = ap.album_id WHERE ap.photo_id = ? ORDER BY a.title').all(key) as { title: string }[]).map(r => named(r.title))
        return { label: named(p.title), facts: { albums: names.join(', ') } }
      }
      const tags = (q('SELECT COUNT(*) AS n FROM tag_photo WHERE photo_id = ?').get(key) as { n: number }).n
      const place = p.has_location || p.geo_accuracy > 0 ? (p.latitude === null || p.longitude === null ? PLACE_LEFT_OUT : `${p.latitude}, ${p.longitude} (accuracy ${p.geo_accuracy})`) : ''
      return { label: named(p.title), facts: { t: p.title, d: p.has_description, f: p.desc_flags, n: tags, loc: place, taken: p.date_taken, u: p.date_unknown, priv: p.privacy } }
    }
    const a = album(key)
    if (!a) return null
    return { label: named(a.title), facts: { t: a.title, d: short(a.description.trim()), c: a.photo_count, col: a.in_collection } }
  }
}

const count = (n: unknown, one: string): string => `${Number(n).toLocaleString('en-US')} ${one}${Number(n) === 1 ? '' : 's'}`

/** What changed about a finding that is no longer flagged, in words. null when nothing the check is about changed, so there is nothing to record. */
export function whatChanged(check: string, was: Facts, now: Facts | null): { before: string; after: string } | null {
  const [report, condition] = check.split(':')
  const differs = (...keys: string[]): boolean => !!now && keys.some(k => String(was[k]) !== String(now[k]))
  if (condition === 'misfit') {
    if (!now) return { before: `in ${was.album}`, after: GONE }
    return was.in === 1 && now.in === 0 ? { before: `in ${was.album}`, after: TAKEN_OUT } : null
  }
  if (condition === 'missing') {
    if (!now) return { before: `suggested for ${was.album}`, after: GONE }
    return was.in === 0 && now.in === 1 ? { before: `suggested for ${was.album}`, after: ADDED } : null
  }
  if (condition === 'noAlbum') {
    if (!now) return { before: 'in no album', after: GONE }
    return now.albums ? { before: 'in no album', after: `added to ${now.albums}` } : null
  }
  if (report === 'albums') {
    if (!now) return { before: named(String(was.t ?? '')), after: GONE }
    if (condition === 'empty' || condition === 'oneItem') return differs('c') ? { before: count(was.c, 'photo'), after: count(now.c, 'photo') } : null
    if (condition === 'noDesc') return !was.d && now.d ? { before: 'no description', after: String(now.d) } : null
    if (condition === 'dupTitle') return differs('t') ? { before: named(String(was.t)), after: named(String(now.t)) } : null
    if (condition === 'names') return !differs('t') ? null : { before: String(was.t).trim() === String(now.t).trim() ? `${named(String(was.t))}, with an extra space` : named(String(was.t)), after: named(String(now.t)) }
    if (condition === 'noCollection') return !was.col && now.col ? { before: 'in no collection', after: 'put in a collection' } : null
    return null
  }
  if (!now) return { before: named(String(was.t)), after: GONE }
  if (condition === 'title' || condition === 'titleGarbled' || condition === 'titleSpelling' || condition === 'titleSpacing' || condition === 'titleNumber') return differs('t') ? { before: named(String(was.t)), after: named(String(now.t)) } : null
  if (condition === 'description') return !was.d && now.d ? { before: 'no description', after: 'description added' } : null
  if (condition.startsWith('desc')) {
    if (differs('d', 'f')) return { before: 'the flagged description', after: now.d ? 'description rewritten' : 'description removed' }
    return condition === 'descCopy' && differs('t') ? { before: named(String(was.t)), after: `title changed to ${named(String(now.t))}` } : null
  }
  // May not be meant to be public: the fix is changing who can see it (code review: it fell through to the date check, so a fix never counted)
  // The check only ever lists public photos, so one no longer public was made private, even if it was planned before privacy was noted, or its note
  // was saved again while it waited on the plan (UAT 3.36: six stayed "no longer flagged")
  if (condition === 'mayBePrivate') return typeof now.priv === 'number' && now.priv !== 0 ? { before: 'public', after: 'not public' } : null
  if (condition.startsWith('tags')) return differs('n') ? { before: count(was.n, 'tag'), after: count(now.n, 'tag') } : null
  if (condition.startsWith('loc')) {
    // Restored from a backup without places: the place was only left out, so getting it back is not a fix. One added or removed still is (Vera, 3.48)
    const unknown = was.loc === PLACE_LEFT_OUT || now.loc === PLACE_LEFT_OUT
    if (unknown && !was.loc) return { before: 'no location', after: 'location added' }
    if (unknown && !now.loc) return { before: PLACE_LEFT_OUT, after: 'location removed' }
    if (!unknown && differs('loc')) return { before: String(was.loc) || 'no location', after: String(now.loc) || 'location removed' }
    return condition === 'locTitle' && differs('t') ? { before: named(String(was.t)), after: `title changed to ${named(String(now.t))}` } : null
  }
  // the date checks and Possible duplicates are about the date taken
  return differs('taken', 'u') ? { before: String(was.taken) || 'no date', after: String(now.taken) || 'no date' } : null
}

export interface Found { check: string; keys: string[] }

/** What May be missing had suggested for an album when it was watched album by album (before 3.48). */
export function suggestedBefore(db: Database.Database, albumId: string): string[] {
  try {
    const r = db.prepare("SELECT facts FROM health_seen WHERE check_id = 'albums:missing' AND item_key = ?").get(albumId) as { facts: string } | undefined
    const ids = r ? (JSON.parse(r.facts) as Facts).ids : []
    return Array.isArray(ids) ? ids : []
  } catch { return [] }
}
type Seen = { key: string; label: string; facts: string; planned: number }
// What was noted album by album before 3.48, as one note for each photo, so photos added since still count as fixed (#589)
const perPhoto = (check: string, rows: Seen[]): Seen[] => check !== 'albums:missing' ? rows : rows.flatMap(r => {
  if (r.key.includes('|')) return [r]
  const ids = (JSON.parse(r.facts) as Facts).ids
  return Array.isArray(ids) ? ids.map(id => ({ key: `${id}|${r.key}`, label: r.label, facts: JSON.stringify({ album: r.label, in: 0 }), planned: r.planned })) : []
})

/**
 * Notes which findings have been fixed since last time, takes them off the plan, and remembers what is flagged now.
 * `found` holds, for each check looked at, every item it finds that is not marked fine. A check that is not in `found` is left as it was.
 */
export function observe(db: Database.Database, found: Found[], now: number = Date.now()): number {
  ensureFixTables(db)
  const look = reader(db)
  const insert = db.prepare('INSERT INTO health_fix (at, check_id, item_key, label, before, after, planned) VALUES (?, ?, ?, ?, ?, ?, ?)')
  const earlier = db.prepare('SELECT item_key AS key, label, facts, planned FROM health_seen WHERE check_id = ?')
  const forget = db.prepare('DELETE FROM health_seen WHERE check_id = ?')
  const keep = db.prepare('INSERT OR REPLACE INTO health_seen (check_id, item_key, label, facts, planned) VALUES (?, ?, ?, ?, ?)')
  const inLibrary = db.prepare('SELECT 1 FROM photo_meta WHERE photo_id = ?')
  let logged = 0
  db.transaction(() => {
    for (const { check, keys } of found) {
      const current = new Set(keys)
      const planned = new Set(plannedKeys(db, check))
      const fit = check === 'albums:misfit' || check === 'albums:missing', albumsGone = new Map<string, { name: string; parked: number }>()
      const done = new Set<string>()      // planned, no longer found, and its own details changed (or it is gone): that is the fix
      for (const was of perPhoto(check, earlier.all(check) as Seen[])) {
        const parked = was.planned === 1 || planned.has(was.key) ? 1 : 0
        const facts = JSON.parse(was.facts) as Facts
        const change = current.has(was.key) ? null : whatChanged(check, facts, look(check, was.key)?.facts ?? null)
        const [photoId, albumId] = was.key.split('|')
        // The album was deleted, not its photos: noted once, for the album
        if (fit && change?.after === GONE && inLibrary.get(photoId)) albumsGone.set(albumId, { name: String(facts.album ?? ''), parked: Math.max(parked, albumsGone.get(albumId)?.parked ?? 0) })
        else if (change) { insert.run(now, check, was.key, was.label, change.before, change.after, parked); logged++ }
        if (change && planned.has(was.key)) done.add(was.key)
      }
      for (const [id, a] of albumsGone) { insert.run(now, check, id, named(a.name), named(a.name), GONE, a.parked); logged++ }
      // A planned item leaves the plan only when it was fixed or is gone. A check can stop finding it for other reasons (a setting, a rule, a
      // neighboring photo), and then it stays where you put it.
      const s = stateTable(check)
      for (const key of planned) {
        if (!current.has(key) && (done.has(key) || !look(check, key))) db.prepare(`DELETE FROM ${s.table} WHERE ${s.key} = ? AND condition = ? AND status = 'plan'`).run(key, s.condition)
      }
      forget.run(check)
      for (const key of current) {
        const l = look(check, key)
        if (l) keep.run(check, key, l.label, JSON.stringify(l.facts), planned.has(key) ? 1 : 0)
      }
      // Still on the plan though not found: keep watching it, so a fix made later is noticed
      for (const key of planned) {
        if (current.has(key) || done.has(key)) continue
        const l = look(check, key)
        if (l) keep.run(check, key, l.label, JSON.stringify(l.facts), 1)
      }
    }
  })()
  return logged
}

/** Keeps track of an item going into or out of the plan, so a fix is known to have been planned even if the mark is gone by the time it is noticed. */
export function setPlanned(check: string, keys: string[], on: boolean): void {
  const db = getDb()
  if (!db) return
  ensureFixTables(db)
  const update = db.prepare('UPDATE health_seen SET planned = ? WHERE check_id = ? AND item_key = ?')
  const add = db.prepare('INSERT OR IGNORE INTO health_seen (check_id, item_key, label, facts, planned) VALUES (?, ?, ?, ?, 1)')
  let look: ReturnType<typeof reader> | null = null
  for (const key of keys) {
    if (update.run(on ? 1 : 0, check, key).changes || !on) continue
    try { look ??= reader(db); const l = look(check, key); if (l) add.run(check, key, l.label, JSON.stringify(l.facts)) } catch { /* no library list yet: nothing to compare with later */ }
  }
}

// The checks ask for a fresh look before their numbers are shown; healthPlan.ts, which can see every check, does the looking
let looker: () => void = () => undefined
export function setHealthLooker(fn: () => void): void { looker = fn }
export function noteHealthFixes(): void {
  try { looker() } catch (err) { logError('Failed to note fixed findings', err) }
}

// A photo or album that left your library is noted once per check that had flagged it. It's not a fix, so it is counted apart, once per item (#517)
export const HOW_GONE = 'left your library'
export function fixCount(db: Database.Database): number {
  ensureFixTables(db)
  return (db.prepare('SELECT COUNT(*) AS n FROM health_fix WHERE COALESCE(after, \'\') <> ?').get(GONE) as { n: number }).n
}
export function goneCount(db: Database.Database): number {
  ensureFixTables(db)
  return (db.prepare("SELECT COUNT(DISTINCT CASE WHEN instr(item_key, '|') > 0 THEN substr(item_key, 1, instr(item_key, '|') - 1) ELSE item_key END) AS n FROM health_fix WHERE after = ?").get(GONE) as { n: number }).n
}

/** The rows for the spreadsheet, in the same columns as the tag record: date, check, item, before, after, how, photos, check id. */
export function fixRows(db: Database.Database, cell: (s: string) => string): string[][] {
  ensureFixTables(db)
  const rows = db.prepare('SELECT at, check_id, item_key, label, before, after, planned FROM health_fix ORDER BY at DESC, id DESC').all() as { at: number; check_id: string; item_key: string; label: string | null; before: string | null; after: string | null; planned: number }[]
  const goneSeen = new Set<string>()   // one row per photo or album that left, however many checks had flagged it (#517)
  return rows.filter(r => r.after !== GONE || (!goneSeen.has(r.item_key.split('|')[0]) && !!goneSeen.add(r.item_key.split('|')[0])))
    .map(r => [new Date(r.at).toISOString().slice(0, 10), cell(ruleById(r.check_id)?.name ?? r.check_id), cell(r.label ?? ''), cell(r.before ?? ''), cell(r.after ?? ''), cell(r.after === GONE ? HOW_GONE : r.planned ? HOW_PLAN : HOW_OUTSIDE), '', cell(r.check_id)])
}
