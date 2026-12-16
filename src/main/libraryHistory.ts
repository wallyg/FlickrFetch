import type Database from 'better-sqlite3'
import { createHash } from 'crypto'
import { cleanTag } from '../shared/tags'

// Library history (#579, decided 15 Dec with Clara, Vera and Dana). FlickrFetch notes what changed in the library so later views can show it
// (#580 changed elsewhere, #581 deleted photos, #582 progress, #583 what changed the counts). 3.34 records only; the views come later.
//   - One entry per day. An Update reads Flickr; a later one the same day merges in: each field keeps its value from the day's first Update as
//     "before" and the latest as "after". A change that goes back to where it started drops out. Nothing changed, nothing written.
//   - FlickrFetch's own edits are left out: they are in the edit history already. So the record is what changed somewhere else (on Flickr, in
//     Flickr's organizer, another app) and what left the library.
//   - Never coordinates: only whether a photo has a place, and "moved" when it changed (Vera).
//   - A photo that left gets a fuller record (title, dates, privacy, tags, albums, marks, the download record), because its row is about to go.
//   - Kept: change details 12 months, deleted photos until forgotten, monthly totals for good. All of it is in the account's database file, so
//     Sign out and remove my data removes it, and Clear library history empties it.

export const KEEP_CHANGES_DAYS = 366

export function historyTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS history_day (
      day TEXT PRIMARY KEY,               -- local date, YYYY-MM-DD
      first_at INTEGER NOT NULL,
      last_at INTEGER NOT NULL,
      updates INTEGER NOT NULL DEFAULT 0,
      app_version TEXT NOT NULL DEFAULT '',
      photos INTEGER,
      flickr_total INTEGER,
      settings_hash TEXT NOT NULL DEFAULT '',
      settings_json TEXT                  -- the check settings in full, only on a day they changed
    );
    CREATE TABLE IF NOT EXISTS history_change (
      day TEXT NOT NULL,
      photo_id TEXT NOT NULL,
      before_json TEXT NOT NULL,          -- only the fields that changed
      after_json TEXT NOT NULL,
      PRIMARY KEY (day, photo_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS history_new (
      day TEXT NOT NULL,
      photo_id TEXT NOT NULL,
      PRIMARY KEY (day, photo_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS history_album (
      day TEXT NOT NULL,
      album_id TEXT NOT NULL,
      before_json TEXT NOT NULL,          -- {} when the album was created that day
      after_json TEXT NOT NULL,           -- {} when it was deleted
      PRIMARY KEY (day, album_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS history_gone (
      photo_id TEXT PRIMARY KEY,
      day TEXT NOT NULL,
      noticed_at INTEGER NOT NULL,
      how TEXT NOT NULL,                  -- 'rebuild', 'sweep' or 'download'
      record_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS history_month (
      month TEXT PRIMARY KEY,             -- YYYY-MM
      at INTEGER NOT NULL,
      counts_json TEXT NOT NULL
    );
  `)
}

const two = (n: number): string => String(n).padStart(2, '0')
export const localDay = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }
const localMonth = (t: number): string => localDay(t).slice(0, 7)

/** What history compares for one photo. place is only whether it has one, plus a coarse fingerprint to tell "moved" (never coordinates). */
export interface PhotoState {
  title: string
  description: boolean
  tags: string[]
  place: string                 // '' = none; otherwise a short fingerprint of the rounded position
  taken: string
  privacy: number
  albums?: string[]
}

const placePrint = (lat: number | null, lon: number | null): string =>
  lat === null || lon === null ? '' : createHash('sha256').update(`${lat.toFixed(4)},${lon.toFixed(4)}`).digest('hex').slice(0, 8)

const FIELDS = ['title', 'description', 'tags', 'place', 'taken', 'privacy', 'albums'] as const
type Field = typeof FIELDS[number]
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Reads the stored state of these photos from the library list (before an Update overwrites them, or after it). */
export function readStates(db: Database.Database, ids: string[], withAlbums: boolean): Map<string, PhotoState> {
  const out = new Map<string, PhotoState>()
  const meta = db.prepare('SELECT photo_id, title, has_description, date_taken, privacy, latitude, longitude, has_location FROM photo_meta WHERE photo_id IN (SELECT value FROM json_each(?))')
  const tags = db.prepare('SELECT tp.photo_id, tn.name FROM tag_photo tp JOIN tag_names tn ON tn.id = tp.tag_id WHERE tp.photo_id IN (SELECT value FROM json_each(?))')
  const hasAlbums = withAlbums && !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'album_photo'").get()
  const albums = hasAlbums ? db.prepare('SELECT photo_id, album_id FROM album_photo WHERE photo_id IN (SELECT value FROM json_each(?))') : null
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = JSON.stringify(ids.slice(i, i + 500))
    for (const r of meta.all(chunk) as { photo_id: string; title: string; has_description: number; date_taken: string; privacy: number; latitude: number | null; longitude: number | null; has_location: number }[]) {
      out.set(r.photo_id, { title: r.title ?? '', description: r.has_description === 1, tags: [], place: r.has_location ? placePrint(r.latitude, r.longitude) : '', taken: r.date_taken ?? '', privacy: r.privacy, ...(hasAlbums ? { albums: [] } : {}) })
    }
    for (const r of tags.all(chunk) as { photo_id: string; name: string }[]) out.get(r.photo_id)?.tags.push(r.name)
    if (albums) for (const r of albums.all(chunk) as { photo_id: string; album_id: string }[]) out.get(r.photo_id)?.albums?.push(r.album_id)
  }
  for (const s of out.values()) { s.tags.sort(); s.albums?.sort() }
  return out
}

/** What FlickrFetch itself changed on these photos since `since`: tag edits that were saved, and titles or descriptions it saved. */
export function ownEdits(db: Database.Database, ids: string[], since: number): Map<string, { added: Set<string>; removed: Set<string>; title?: string; description?: boolean }> {
  const out = new Map<string, { added: Set<string>; removed: Set<string>; title?: string; description?: boolean }>()
  const get = (id: string): { added: Set<string>; removed: Set<string>; title?: string; description?: boolean } => {
    let e = out.get(id); if (!e) { e = { added: new Set(), removed: new Set() }; out.set(id, e) } return e
  }
  const want = new Set(ids)
  const has = (t: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)
  if (has('tag_edit_row') && has('tag_edit_run')) {
    // An edit that was undone counts the other way round (the Undo is FlickrFetch's too); if the edit and its Undo fall in the same window,
    // the photo looks the same before and after, so nothing is recorded either way (code review)
    const rows = db.prepare(`SELECT r.photo_id, r.status, r.before_json, r.after_json FROM tag_edit_row r JOIN tag_edit_run u ON u.id = r.run_id
      WHERE r.status IN ('changed', 'undone') AND COALESCE(u.touched, u.created) >= ? ORDER BY u.id, r.seq`).all(since) as { photo_id: string; status: string; before_json: string | null; after_json: string | null }[]
    for (const r of rows) {
      if (!want.has(r.photo_id)) continue
      const list = (j: string | null): string[] => { try { const v = JSON.parse(j ?? '[]'); return Array.isArray(v) ? v.map(t => cleanTag(String(t))).filter(Boolean) : [] } catch { return [] } }
      const undone = r.status === 'undone'
      const before = new Set(list(undone ? r.after_json : r.before_json)), after = new Set(list(undone ? r.before_json : r.after_json))
      const e = get(r.photo_id)
      for (const t of after) if (!before.has(t)) { e.added.add(t); e.removed.delete(t) }
      for (const t of before) if (!after.has(t)) { e.removed.add(t); e.added.delete(t) }
    }
  }
  if (has('text_edit')) {
    const rows = db.prepare("SELECT photo_id, status, before_json, sent_json FROM text_edit WHERE status IN ('saved', 'undone') AND created >= ? ORDER BY id").all(since) as { photo_id: string; status: string; before_json: string; sent_json: string }[]
    for (const r of rows) {
      if (!want.has(r.photo_id)) continue
      try {
        // A saved change set the sent text; an undone one put the text from before back (both FlickrFetch's)
        const sent = JSON.parse(r.status === 'undone' ? r.before_json : r.sent_json) as { title?: string; description?: string }
        const e = get(r.photo_id)
        if (typeof sent.title === 'string') e.title = sent.title
        if (typeof sent.description === 'string') e.description = sent.description.trim() !== ''
      } catch { /* a row that can't be read is not counted as FlickrFetch's */ }
    }
  }
  return out
}

/** Takes FlickrFetch's own edits out of a before/after pair, so only changes made elsewhere are left. */
export function withoutOwn(before: PhotoState, after: PhotoState, own?: { added: Set<string>; removed: Set<string>; title?: string; description?: boolean }): PhotoState {
  if (!own) return before
  const tags = new Set(before.tags)
  for (const t of own.added) tags.add(t)
  for (const t of own.removed) tags.delete(t)
  return {
    ...before,
    tags: [...tags].sort(),
    title: own.title !== undefined && own.title.trim() === after.title.trim() ? after.title : before.title,
    description: own.description !== undefined && own.description === after.description ? after.description : before.description,
  }
}

/** The fields that differ, as {before, after} holding only those fields. Null when nothing differs. */
export function diffStates(before: PhotoState, after: PhotoState): { before: Partial<PhotoState>; after: Partial<PhotoState> } | null {
  const b: Record<string, unknown> = {}, a: Record<string, unknown> = {}
  for (const f of FIELDS) {
    if (f === 'albums' && (before.albums === undefined || after.albums === undefined)) continue
    if (!same(before[f as Field], after[f as Field])) { b[f] = before[f as Field]; a[f] = after[f as Field] }
  }
  return Object.keys(a).length ? { before: b as Partial<PhotoState>, after: a as Partial<PhotoState> } : null
}

/** Merges today's change for a photo into what is already recorded today: the first "before" stays, the latest "after" wins, and a field
 *  that ended where it started drops out. Returns null when nothing is left. */
export function mergeDay(stored: { before: Record<string, unknown>; after: Record<string, unknown> } | null, change: { before: Record<string, unknown>; after: Record<string, unknown> }): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const before: Record<string, unknown> = { ...(stored?.before ?? {}) }
  const after: Record<string, unknown> = { ...(stored?.after ?? {}) }
  for (const f of Object.keys(change.after)) {
    if (!(f in before)) before[f] = change.before[f]
    after[f] = change.after[f]
    if (same(before[f], after[f])) { delete before[f]; delete after[f] }
  }
  return Object.keys(after).length ? { before, after } : null
}

export interface RunInfo { appVersion: string; flickrTotal: number | null; settings: Record<string, unknown> }

/** One Update or Rebuild's recording. Before each page of photos is written, note() keeps how the changed ones looked; finish() compares,
 *  leaves out FlickrFetch's own edits, and writes today's entry. */
export class HistoryRun {
  private readonly before = new Map<string, PhotoState>()
  private readonly fresh: string[] = []
  private readonly albumsBefore: Map<string, { title: string; photos: number }> | null
  private readonly albumsSnapshot: Map<string, string[]>   // album membership at the start, so moves are seen even when Flickr didn't mark a photo changed
  readonly startedAt = Date.now()
  private readonly db: Database.Database
  private readonly since: number
  private readonly withAlbums: boolean
  private readonly firstBuild: boolean   // the list was empty: every photo is "new", which says nothing (a first build, a new Mac, after removing data)

  constructor(db: Database.Database, since: number, withAlbums: boolean) {
    this.db = db; this.since = since; this.withAlbums = withAlbums
    historyTables(db)
    this.firstBuild = !(db.prepare('SELECT 1 FROM tag_indexed_photo LIMIT 1').get())
    this.albumsBefore = withAlbums ? albumList(db) : null
    this.albumsSnapshot = withAlbums ? membership(db) : new Map()
  }

  /** Before a page of photos from Flickr is written: keeps how the ones Flickr says changed looked until now, and notes new ones. */
  note(photos: { id: string; lastupdate?: string | number }[]): void {
    const ids = photos.map(p => String(p.id))
    const stored = new Map<string, number>()
    const q = this.db.prepare('SELECT photo_id, last_update FROM tag_indexed_photo WHERE photo_id IN (SELECT value FROM json_each(?))')
    for (let i = 0; i < ids.length; i += 500) for (const r of q.all(JSON.stringify(ids.slice(i, i + 500))) as { photo_id: string; last_update: number }[]) stored.set(r.photo_id, r.last_update)
    const changed: string[] = []
    for (const p of photos) {
      const id = String(p.id)
      if (this.before.has(id)) continue
      if (!stored.has(id)) { if (!this.firstBuild && !this.fresh.includes(id)) this.fresh.push(id); continue }
      if (stored.get(id) !== Number(p.lastupdate ?? 0)) changed.push(id)
    }
    for (const [id, s] of readStates(this.db, changed, this.withAlbums)) this.before.set(id, s)
  }

  /** After the Update (and the untagged check and albums) are done: writes today's entry. Returns how many photos changed elsewhere. */
  finish(info: RunInfo, now = Date.now()): number {
    const db = this.db
    const day = localDay(now)
    // Photos whose albums changed are compared too, even when Flickr didn't list them as changed
    if (this.withAlbums) {
      const nowAlbums = membership(db)
      const extra: string[] = []
      for (const id of new Set([...this.albumsSnapshot.keys(), ...nowAlbums.keys()])) {
        if (!this.before.has(id) && !same(this.albumsSnapshot.get(id) ?? [], nowAlbums.get(id) ?? [])) extra.push(id)
      }
      for (const [id, st] of readStatesBefore(db, extra, this.albumsSnapshot)) this.before.set(id, st)
    }
    const all = [...this.before.keys()]
    const after = readStates(db, all, this.withAlbums)
    const own = ownEdits(db, all, this.since)
    // A photo first seen today counts only as new: organizing it after uploading isn't a change made elsewhere (owner, 3.34 UAT)
    const newToday = new Set([...(db.prepare('SELECT photo_id FROM history_new WHERE day = ?').all(day) as { photo_id: string }[]).map(r => r.photo_id), ...this.fresh])
    const getRow = db.prepare('SELECT before_json, after_json FROM history_change WHERE day = ? AND photo_id = ?')
    const putRow = db.prepare('INSERT OR REPLACE INTO history_change (day, photo_id, before_json, after_json) VALUES (?, ?, ?, ?)')
    const dropRow = db.prepare('DELETE FROM history_change WHERE day = ? AND photo_id = ?')
    const putNew = db.prepare('INSERT OR IGNORE INTO history_new (day, photo_id) VALUES (?, ?)')
    let changed = 0
    db.transaction(() => {
      for (const id of all) {
        const b = this.before.get(id), a = after.get(id)
        if (!b || !a) continue   // gone meanwhile: recorded as gone, not changed
        if (newToday.has(id)) { dropRow.run(day, id); continue }
        const d = diffStates(withoutOwn(b, a, own.get(id)), a)
        const stored = getRow.get(day, id) as { before_json: string; after_json: string } | undefined
        if (!d && !stored) continue
        const merged = mergeDay(stored ? { before: JSON.parse(stored.before_json), after: JSON.parse(stored.after_json) } : null, d ?? { before: {}, after: {} })
        if (merged) { putRow.run(day, id, JSON.stringify(merged.before), JSON.stringify(merged.after)); changed++ } else if (stored) dropRow.run(day, id)
      }
      for (const id of this.fresh) putNew.run(day, id)
      if (this.albumsBefore) recordAlbums(db, day, this.albumsBefore, albumList(db))
      writeDay(db, day, info, now, this.startedAt)
      monthSummary(db, now, info)
      db.prepare('DELETE FROM history_change WHERE day < ?').run(localDay(now - KEEP_CHANGES_DAYS * 86400000))
      db.prepare('DELETE FROM history_new WHERE day < ?').run(localDay(now - KEEP_CHANGES_DAYS * 86400000))
      db.prepare('DELETE FROM history_album WHERE day < ?').run(localDay(now - KEEP_CHANGES_DAYS * 86400000))
    })()
    return changed
  }
}

function albumList(db: Database.Database): Map<string, { title: string; photos: number }> {
  const out = new Map<string, { title: string; photos: number }>()
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'album'").get()) return out
  for (const r of db.prepare('SELECT id, title, photo_count FROM album').all() as { id: string; title: string; photo_count: number }[]) out.set(r.id, { title: r.title, photos: r.photo_count })
  return out
}

function membership(db: Database.Database): Map<string, string[]> {
  const out = new Map<string, string[]>()
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'album_photo'").get()) return out
  for (const r of db.prepare('SELECT photo_id, album_id FROM album_photo').iterate() as Iterable<{ photo_id: string; album_id: string }>) {
    const l = out.get(r.photo_id); if (l) l.push(r.album_id); else out.set(r.photo_id, [r.album_id])
  }
  for (const l of out.values()) l.sort()
  return out
}

// How these photos looked at the start of the run: their current row, with the album list from the starting snapshot
function readStatesBefore(db: Database.Database, ids: string[], snapshot: Map<string, string[]>): Map<string, PhotoState> {
  const now = readStates(db, ids, true)
  for (const [id, s] of now) s.albums = [...(snapshot.get(id) ?? [])]
  return now
}

function recordAlbums(db: Database.Database, day: string, before: Map<string, { title: string; photos: number }>, after: Map<string, { title: string; photos: number }>): void {
  const get = db.prepare('SELECT before_json, after_json FROM history_album WHERE day = ? AND album_id = ?')
  const put = db.prepare('INSERT OR REPLACE INTO history_album (day, album_id, before_json, after_json) VALUES (?, ?, ?, ?)')
  const drop = db.prepare('DELETE FROM history_album WHERE day = ? AND album_id = ?')
  const ids = new Set([...before.keys(), ...after.keys()])
  for (const id of ids) {
    const b = before.get(id), a = after.get(id)
    const change = !b ? { before: {}, after: { title: a!.title } } : !a ? { before: { title: b.title, photos: b.photos }, after: {} } : b.title !== a.title ? { before: { title: b.title }, after: { title: a.title } } : null
    if (!change) continue
    const stored = get.get(day, id) as { before_json: string; after_json: string } | undefined
    const first = stored ? JSON.parse(stored.before_json) : change.before
    const last = change.after
    if (same(first, last) || (Object.keys(first).length === 0 && Object.keys(last).length === 0)) { if (stored) drop.run(day, id); continue }
    put.run(day, id, JSON.stringify(first), JSON.stringify(last))
  }
}

const settingsHash = (s: Record<string, unknown>): string => createHash('sha256').update(JSON.stringify(s, Object.keys(s).sort())).digest('hex').slice(0, 12)

function writeDay(db: Database.Database, day: string, info: RunInfo, now: number, started: number): void {
  const hash = settingsHash(info.settings)
  const last = db.prepare('SELECT settings_hash FROM history_day WHERE settings_hash != \'\' ORDER BY day DESC LIMIT 1').get() as { settings_hash: string } | undefined
  const lastVersion = (db.prepare('SELECT app_version FROM history_day ORDER BY day DESC LIMIT 1').get() as { app_version: string } | undefined)?.app_version
  const settingsChanged = last?.settings_hash !== hash
  const anything = !!db.prepare('SELECT 1 FROM history_change WHERE day = ? UNION SELECT 1 FROM history_new WHERE day = ? UNION SELECT 1 FROM history_album WHERE day = ? UNION SELECT 1 FROM history_gone WHERE day = ? LIMIT 1').get(day, day, day, day)
  const existing = db.prepare('SELECT day FROM history_day WHERE day = ?').get(day)
  if (!existing && !anything && !settingsChanged && lastVersion === info.appVersion) return   // nothing changed, nothing written
  const photos = (db.prepare('SELECT COUNT(*) AS n FROM photo_meta').get() as { n: number }).n
  if (existing) {
    db.prepare(`UPDATE history_day SET last_at = ?, updates = updates + 1, app_version = ?, photos = ?, flickr_total = ?,
      settings_hash = ?, settings_json = COALESCE(?, settings_json) WHERE day = ?`).run(now, info.appVersion, photos, info.flickrTotal, hash, settingsChanged ? JSON.stringify(info.settings) : null, day)
  } else {
    db.prepare('INSERT INTO history_day (day, first_at, last_at, updates, app_version, photos, flickr_total, settings_hash, settings_json) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)')
      .run(day, started, now, info.appVersion, photos, info.flickrTotal, hash, settingsChanged ? JSON.stringify(info.settings) : null)
  }
}

const count = (db: Database.Database, sql: string, ...p: unknown[]): number => { try { return (db.prepare(sql).get(...p) as { n: number } | undefined)?.n ?? 0 } catch { return 0 } }

/** The month's totals, written at the first Update of each month (and kept for good). */
export function monthSummary(db: Database.Database, now: number, info: RunInfo): void {
  const month = localMonth(now)
  if (db.prepare('SELECT 1 FROM history_month WHERE month = ?').get(month)) return
  const prev = localMonth(new Date(new Date(now).getFullYear(), new Date(now).getMonth() - 1, 15).getTime())
  const counts = {
    photos: count(db, 'SELECT COUNT(*) AS n FROM photo_meta'),
    videos: count(db, "SELECT COUNT(*) AS n FROM photo_meta WHERE media = 'video'"),
    public: count(db, 'SELECT COUNT(*) AS n FROM photo_meta WHERE privacy = 0'),
    notPublic: count(db, 'SELECT COUNT(*) AS n FROM photo_meta WHERE privacy != 0'),
    untagged: count(db, 'SELECT COUNT(*) AS n FROM photo_meta WHERE has_tags = 0'),
    noPlace: count(db, 'SELECT COUNT(*) AS n FROM photo_meta WHERE has_location = 0'),
    noDescription: count(db, 'SELECT COUNT(*) AS n FROM photo_meta WHERE has_description = 0'),
    noTitle: count(db, "SELECT COUNT(*) AS n FROM photo_meta WHERE trim(title) = ''"),
    placeholderDates: count(db, 'SELECT COUNT(*) AS n FROM photo_meta WHERE date_unknown = 1'),
    inNoAlbum: count(db, 'SELECT COUNT(*) AS n FROM photo_meta WHERE photo_id NOT IN (SELECT photo_id FROM album_photo)'),
    albums: count(db, 'SELECT COUNT(*) AS n FROM album'),
    tags: count(db, 'SELECT COUNT(*) AS n FROM tag_names WHERE photo_count > 0'),
    tagUses: count(db, 'SELECT COUNT(*) AS n FROM tag_photo'),
    fineMarks: count(db, 'SELECT COUNT(*) AS n FROM fine_reason'),
    downloaded: count(db, 'SELECT COUNT(DISTINCT photo_id) AS n FROM photo_download_record'),
    lastMonthChangedElsewhere: count(db, "SELECT COUNT(*) AS n FROM history_change WHERE substr(day, 1, 7) = ?", prev),
    lastMonthGone: count(db, "SELECT COUNT(*) AS n FROM history_gone WHERE substr(day, 1, 7) = ?", prev),
    lastMonthNew: count(db, "SELECT COUNT(*) AS n FROM history_new WHERE substr(day, 1, 7) = ?", prev),
    appVersion: info.appVersion,
    settingsHash: settingsHash(info.settings),
  }
  db.prepare('INSERT INTO history_month (month, at, counts_json) VALUES (?, ?, ?)').run(month, now, JSON.stringify(counts))
}

/** Before photos leave the library list: keeps what they were (#581). Never their picture links (they open without sign-in) or coordinates. */
export function recordGone(db: Database.Database, ids: readonly string[], how: 'rebuild' | 'sweep' | 'download', now = Date.now()): void {
  if (!ids.length) return
  historyTables(db)
  const states = readStates(db, [...ids], true)
  const has = (t: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)
  const extra = db.prepare('SELECT photo_id, date_upload, media, date_unknown FROM photo_meta WHERE photo_id IN (SELECT value FROM json_each(?))')
  const albumNames = has('album') ? db.prepare('SELECT id, title FROM album WHERE id IN (SELECT value FROM json_each(?))') : null
  const download = has('photo_download_record') ? db.prepare('SELECT last_downloaded_at FROM photo_download_record WHERE photo_id = ?') : null
  const place = has('download_place') ? db.prepare('SELECT folder, file_name, saved_at FROM download_place WHERE photo_id = ? ORDER BY saved_at DESC LIMIT 1') : null
  const fine = has('fine_reason') ? db.prepare("SELECT COUNT(*) AS n FROM fine_reason WHERE check_id LIKE 'photos:%' AND item_key = ?") : null
  const extras = new Map<string, { date_upload: number | null; media: string; date_unknown: number }>()
  for (let i = 0; i < ids.length; i += 500) for (const r of extra.all(JSON.stringify(ids.slice(i, i + 500))) as { photo_id: string; date_upload: number | null; media: string; date_unknown: number }[]) extras.set(r.photo_id, r)
  const put = db.prepare('INSERT OR REPLACE INTO history_gone (photo_id, day, noticed_at, how, record_json) VALUES (?, ?, ?, ?, ?)')
  const day = localDay(now)
  db.transaction(() => {
    for (const id of ids) {
      const s = states.get(id); if (!s) continue
      const x = extras.get(id)
      const albums = albumNames && s.albums?.length ? (albumNames.all(JSON.stringify(s.albums)) as { id: string; title: string }[]).map(a => ({ id: a.id, title: a.title })) : []
      let downloaded: unknown = null
      try { downloaded = download?.get(id) ?? null } catch { downloaded = null }
      let savedAt: unknown = null
      try { savedAt = place?.get(id) ?? null } catch { savedAt = null }
      let marks = 0
      try { marks = (fine?.get(id) as { n: number } | undefined)?.n ?? 0 } catch { marks = 0 }
      const { place: p, albums: _a, ...rest } = s
      void _a
      put.run(id, day, now, how, JSON.stringify({ ...rest, hadPlace: p !== '', uploaded: x?.date_upload ?? null, media: x?.media ?? 'photo', placeholderDate: x?.date_unknown === 1, albums, fineMarks: marks, download: downloaded, savedAt }))
    }
  })()
}

/** Today's counts only, for the library list panel: three quick counts, read on every status check (code review). */
export function historyToday(db: Database.Database, now = Date.now()): { changed: number; gone: number; new: number } {
  historyTables(db)
  const day = localDay(now)
  return {
    changed: count(db, 'SELECT COUNT(*) AS n FROM history_change WHERE day = ?', day),
    gone: count(db, 'SELECT COUNT(*) AS n FROM history_gone WHERE day = ?', day),
    new: count(db, 'SELECT COUNT(*) AS n FROM history_new WHERE day = ?', day),
  }
}

export interface HistorySummary { since: string | null; days: number; changes: number; gone: number; bytes: number; today: { changed: number; gone: number; new: number } }

export function historySummary(db: Database.Database, now = Date.now()): HistorySummary {
  historyTables(db)
  const day = localDay(now)
  const since = (db.prepare('SELECT MIN(day) AS d FROM history_day').get() as { d: string | null }).d
  const bytes = count(db, 'SELECT COALESCE(SUM(length(before_json) + length(after_json) + 32), 0) AS n FROM history_change') +
    count(db, 'SELECT COALESCE(SUM(length(record_json) + 48), 0) AS n FROM history_gone') +
    count(db, 'SELECT COALESCE(SUM(length(counts_json)), 0) AS n FROM history_month') +
    count(db, 'SELECT COALESCE(SUM(length(COALESCE(settings_json, \'\')) + 64), 0) AS n FROM history_day')
  return {
    since, bytes,
    days: count(db, 'SELECT COUNT(*) AS n FROM history_day'),
    changes: count(db, 'SELECT COUNT(*) AS n FROM history_change'),
    gone: count(db, 'SELECT COUNT(*) AS n FROM history_gone'),
    today: {
      changed: count(db, 'SELECT COUNT(*) AS n FROM history_change WHERE day = ?', day),
      gone: count(db, 'SELECT COUNT(*) AS n FROM history_gone WHERE day = ?', day),
      new: count(db, 'SELECT COUNT(*) AS n FROM history_new WHERE day = ?', day),
    },
  }
}

/** Clear library history: everything recorded goes, in one step, and doesn't linger in the file's free pages. */
export function clearHistory(db: Database.Database): void {
  historyTables(db)
  const before = Number(db.pragma('secure_delete', { simple: true }))
  db.pragma('secure_delete = ON')
  try {
    db.transaction(() => { for (const t of ['history_change', 'history_new', 'history_album', 'history_gone', 'history_month', 'history_day']) db.exec(`DELETE FROM ${t}`) })()
  } finally { db.pragma(`secure_delete = ${before ? 'ON' : 'OFF'}`) }
  try { db.pragma('wal_checkpoint(TRUNCATE)') } catch { /* busy: the next checkpoint does it */ }
}

/** Forget one deleted photo's record. */
export function forgetGone(db: Database.Database, photoId: string): void {
  historyTables(db)
  db.prepare('DELETE FROM history_gone WHERE photo_id = ?').run(photoId)
}

/** The Settings row (Your data on this Mac) reads the summary and clears the history. */
export function registerHistoryIpc(getDb: () => Database.Database | null): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ipcMain } = require('electron') as typeof import('electron')
  ipcMain.handle('history:summary', (): HistorySummary | null => { const db = getDb(); return db ? historySummary(db) : null })
  ipcMain.handle('history:clear', (): boolean => { const db = getDb(); if (!db) return false; clearHistory(db); return true })
}
