import { ipcMain, app } from 'electron'
import { longEditGoing } from './longEdit'
import { isLeaving } from './leaving'
import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { apiKey } from './credentials'
import { createHash } from 'crypto'
import { loadToken } from './auth'
import { loadSettings } from './settings'
import { signedGet, clearTagSearchMemory } from './flickr'
import { getDb, dbGeneration, forgetGonePhotos, onDatabaseChange } from './database'
import { foldLatinAccents, cleanTag, listNames } from '../shared/tags'
import { isGoneFromFlickr } from '../shared/goneFromFlickr'
import { confirmGone } from './failures'
import { realWords } from './wordList'
import { descriptionFlags } from '../shared/descriptionFlags'
import { syncAlbums } from './albumSync'
import { FollowUp, PRESSED, REBUILD } from './followUp'
import { checksHeld, checkTime, holdChecks, savedTimes } from './checkTime'
import type {
  FlickrTokenData, LibraryRefresh, TagIndexStatus, TagScanProgress, TagListQuery, TagListPage, TagRow, TagLetterGroup
} from '../shared/types'
import { logError, logLine } from './logSafe'
import { HistoryRun, recordGone, historyToday, type RunInfo } from './libraryHistory'

// Local tag index for the Tags tab.
// Flickr gives no tag counts, so we read each photo's tags once (500 photos per request,
// about a minute for 70,000 photos) and keep them in the local database. Browsing, filtering
// and counting then run locally. Read-only: nothing is changed on Flickr.

const FLICKR_API_BASE = 'https://www.flickr.com/services/rest/'
const PER_PAGE = 500
const REFRESH_MARGIN_MS = 60 * 60 * 1000   // look back an extra hour to cover clock differences

let scanning = false
let cancelRequested = false
export const followUpAfter = { ms: 2000 }   // the tests shorten it
const followUp = new FollowUp(() => scanning, job => { setTimeout(job, followUpAfter.ms) })   // a moment, as after an edit: Flickr is slow to list a change
let schemaReady: Database.Database | null = null

interface RawPhoto {
  id: string; tags?: string; lastupdate?: string
  title?: string; description?: { _content?: string } | string
  latitude?: number | string; longitude?: number | string
  url_q?: string; datetaken?: string
  ispublic?: number | string; isfriend?: number | string; isfamily?: number | string
  media?: string; dateupload?: string | number
  accuracy?: string | number; datetakenunknown?: string | number
  license?: string | number
}

// One row per photo with what the Health report needs (also created by photoHealth.ts, so it lives here once)
export const PHOTO_META_DDL = `
  CREATE TABLE IF NOT EXISTS photo_meta (
    photo_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    has_description INTEGER NOT NULL DEFAULT 0,
    has_tags INTEGER NOT NULL DEFAULT 0,
    has_location INTEGER NOT NULL DEFAULT 0,
    thumb_url TEXT NOT NULL DEFAULT '',
    date_taken TEXT NOT NULL DEFAULT '',
    privacy INTEGER NOT NULL DEFAULT 0,
    latitude REAL,
    longitude REAL,
    media TEXT NOT NULL DEFAULT 'photo',
    date_upload INTEGER,
    desc_flags INTEGER NOT NULL DEFAULT 0,
    geo_accuracy INTEGER NOT NULL DEFAULT 0,
    date_unknown INTEGER NOT NULL DEFAULT 0,
    tags_verified INTEGER NOT NULL DEFAULT 0
  );
`

// Columns added after 3.4 shipped; tables made by earlier versions get them here
export function addPhotoMetaColumns(db: Database.Database): void {
  const have = new Set((db.prepare('PRAGMA table_info(photo_meta)').all() as { name: string }[]).map(c => c.name))
  if (!have.has('privacy')) db.exec('ALTER TABLE photo_meta ADD COLUMN privacy INTEGER NOT NULL DEFAULT 0')
  if (!have.has('latitude')) db.exec('ALTER TABLE photo_meta ADD COLUMN latitude REAL')
  if (!have.has('longitude')) db.exec('ALTER TABLE photo_meta ADD COLUMN longitude REAL')
  // 3.6: photo or video, when it was uploaded, and what is wrong with the description
  if (!have.has('media')) db.exec("ALTER TABLE photo_meta ADD COLUMN media TEXT NOT NULL DEFAULT 'photo'")
  if (!have.has('date_upload')) db.exec('ALTER TABLE photo_meta ADD COLUMN date_upload INTEGER')
  if (!have.has('desc_flags')) db.exec('ALTER TABLE photo_meta ADD COLUMN desc_flags INTEGER NOT NULL DEFAULT 0')
  // how exact the geotag is (0 when there is none) and Flickr's own flag for a date taken that is only a guess
  if (!have.has('geo_accuracy')) db.exec('ALTER TABLE photo_meta ADD COLUMN geo_accuracy INTEGER NOT NULL DEFAULT 0')
  if (!have.has('date_unknown')) db.exec('ALTER TABLE photo_meta ADD COLUMN date_unknown INTEGER NOT NULL DEFAULT 0')
  // 3.7: 1 once a photo that looked untagged has been asked for on its own (Flickr's photo list can leave out the tags of a photo that has them)
  if (!have.has('tags_verified')) db.exec('ALTER TABLE photo_meta ADD COLUMN tags_verified INTEGER NOT NULL DEFAULT 0')
  // Search (3.37): the description itself and the license, so title and description searches run on this Mac
  if (!have.has('description')) db.exec("ALTER TABLE photo_meta ADD COLUMN description TEXT NOT NULL DEFAULT ''")
  if (!have.has('license')) db.exec('ALTER TABLE photo_meta ADD COLUMN license TEXT')
}

// 0 public, 1 friends, 2 family, 3 friends and family, 4 private
function privacyOf(p: RawPhoto): number {
  if (p.ispublic === undefined || p.ispublic === null) return 4   // unknown counts as private, so a missing field never makes a photo look public
  if (Number(p.ispublic) === 1) return 0
  const friend = Number(p.isfriend ?? 0) === 1, family = Number(p.isfamily ?? 0) === 1
  return friend && family ? 3 : friend ? 1 : family ? 2 : 4
}

// What each scan asks Flickr to include with every photo
const SCAN_EXTRAS = 'tags,last_update,description,geo,url_q,date_taken,ispublic,isfriend,isfamily,media,date_upload,license'

// ── Schema and small helpers ─────────────────────────────────────────────────

function requireDb(): Database.Database {
  const db = getDb()
  if (!db) throw new Error('Database is not open')
  if (schemaReady !== db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tag_index_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tag_names (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        photo_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS tag_raw (
        tag_id INTEGER NOT NULL,
        raw TEXT NOT NULL,
        raw_lower TEXT NOT NULL,
        PRIMARY KEY (tag_id, raw)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS tag_photo (
        photo_id TEXT NOT NULL,
        tag_id INTEGER NOT NULL,
        PRIMARY KEY (photo_id, tag_id)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS idx_tag_photo_tag ON tag_photo(tag_id);
      ${PHOTO_META_DDL}
      CREATE TABLE IF NOT EXISTS tag_indexed_photo (
        photo_id TEXT PRIMARY KEY,
        last_update INTEGER NOT NULL,
        scan_id INTEGER NOT NULL
      );
    `)
    // Older copies of the table have no 'display' column
    const cols = db.prepare('PRAGMA table_info(tag_names)').all() as { name: string }[]
    if (!cols.some(c => c.name === 'display')) db.exec('ALTER TABLE tag_names ADD COLUMN display TEXT')
    addPhotoMetaColumns(db)
    addTagSqlFunctions(db)
    schemaReady = db
  }
  return db
}

function getMeta(db: Database.Database, key: string): string | null {
  const row = db.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(key) as { value: string } | undefined
  return row ? row.value : null
}

function setMeta(db: Database.Database, key: string, value: string | number): void {
  db.prepare('INSERT INTO tag_index_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value))
}

function metaNumber(db: Database.Database, key: string): number | null {
  const v = getMeta(db, key)
  return v === null ? null : Number(v)
}

/** What search can read from the library list (3.37): titles once any full read is done; descriptions and licenses once a Rebuild since 3.37. */
export function searchReadiness(db: Database.Database): { titles: boolean; descriptions: boolean; privacy: boolean; uploads: boolean; at: number | null } {
  try { return { titles: metaNumber(db, 'has_photo_meta') === 1, descriptions: metaNumber(db, 'has_search_37') === 1, privacy: metaNumber(db, 'has_catalog_v2') === 1, uploads: metaNumber(db, 'has_scan_36') === 1, at: metaNumber(db, 'last_scan_at') } } catch { return { titles: false, descriptions: false, privacy: false, uploads: false, at: null } }
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

// ── Flickr calls (read-only, signed with the user's stored sign-in) ──────────

export async function flickrCall(tokenData: FlickrTokenData, method: string, params: Record<string, string | number>, tries = 3): Promise<Record<string, unknown>> {
  const query = Object.entries({ method, api_key: apiKey(), format: 'json', nojsoncallback: 1, ...params })
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&')
  const url = `${FLICKR_API_BASE}?${query}`
  let lastError: unknown
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await signedGet(url, tokenData)   // signed fresh on each attempt
      const data = res.data as Record<string, unknown>
      if (data.stat !== 'ok') throw new Error(String(data.message ?? 'Flickr returned an error'))
      return data
    } catch (err) {
      lastError = err
      if (attempt < tries - 1) await sleep(1000 * (attempt + 1))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Flickr request failed')
}

interface PhotosPage { photos: RawPhoto[]; pages: number; total: number | null }   // total: null when Flickr left it out, which is not the same as none (#828)

function parsePhotosPage(data: Record<string, unknown>): PhotosPage {
  const p = (data.photos ?? {}) as { photo?: RawPhoto[]; pages?: number | string; total?: number | string }
  return { photos: p.photo ?? [], pages: Number(p.pages ?? 1), total: /^\d+$/.test(String(p.total ?? '')) ? Number(p.total) : null }
}

// ── Writing photos into the index ────────────────────────────────────────────

// What an update found (#746): the photos it read again, and whether anything but titles and descriptions changed on any of them. Decided by comparing each
// photo with what was saved, never by what was edited here, because an update also brings in whatever changed on Flickr (Vera, 3.43 W5).
interface Found { photos: Set<string>; other: boolean }
const KEPT_FACTS = 'date_taken, privacy, latitude, longitude, media, date_upload, geo_accuracy, date_unknown, license'
const nothing = (): Found => ({ photos: new Set(), other: false })
let owed = nothing()            // since the checks were last worked out: an update can follow another before they are
let given: Found | null = null  // the part of it the checks are being worked out for now. It comes back if they are stopped before they're ready
function takeBack(): void {
  if (!given) return
  for (const id of given.photos) owed.photos.add(id)
  owed.other ||= given.other
  given = null
}

/** Photos went off the library list, so the tag checks are owed again too, not only the ones about words: their counts and rows still have them. */
export const photosLeft = (): void => { owed.other = true }

/** Photos read again since the lists on screen were worked out: never given a tag from one of those lists. Also while the update is still going, and
 *  after one that failed partway (Vera, 3.43 W2). */
export const changedSince = (photoId: string): boolean => owed.photos.has(photoId) || !!given?.photos.has(photoId)

function indexPhotos(db: Database.Database, photos: RawPhoto[], scanId: number, tagIds: Map<string, number>, history?: HistoryRun | null, all = false): void {
  const factsOf = db.prepare(`SELECT ${KEPT_FACTS} FROM photo_meta WHERE photo_id = ?`).raw(), wordsOf = db.prepare('SELECT title, description FROM photo_meta WHERE photo_id = ?').raw()
  const linksOf = db.prepare('SELECT tag_id FROM tag_photo WHERE photo_id = ? ORDER BY tag_id').pluck()
  const facts = (id: string): string => JSON.stringify([factsOf.get(id) ?? null, linksOf.all(id)])

  // Library history (#579): how the changed photos looked until now, before they're overwritten. Never allowed to stop an Update.
  if (history) { try { history.note(photos) } catch (err) { logError('Library history: noting changes failed', err) } }
  const insertTag = db.prepare('INSERT INTO tag_names (name) VALUES (?)')
  const deleteLinks = db.prepare('DELETE FROM tag_photo WHERE photo_id = ?')
  const upsertPhoto = db.prepare(`
    INSERT INTO tag_indexed_photo (photo_id, last_update, scan_id) VALUES (?, ?, ?)
    ON CONFLICT(photo_id) DO UPDATE SET last_update = excluded.last_update, scan_id = excluded.scan_id
  `)
  const insertLink = db.prepare('INSERT OR IGNORE INTO tag_photo (photo_id, tag_id) VALUES (?, ?)')
  const upsertMeta = db.prepare(`
    INSERT INTO photo_meta (photo_id, title, has_description, has_tags, has_location, thumb_url, date_taken, privacy, latitude, longitude, media, date_upload, desc_flags, geo_accuracy, date_unknown, description, license, tags_verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT(photo_id) DO UPDATE SET title = excluded.title, has_description = excluded.has_description, has_tags = excluded.has_tags,
      has_location = excluded.has_location, thumb_url = excluded.thumb_url, date_taken = excluded.date_taken,
      privacy = excluded.privacy, latitude = excluded.latitude, longitude = excluded.longitude,
      media = excluded.media, date_upload = excluded.date_upload, desc_flags = excluded.desc_flags,
      geo_accuracy = excluded.geo_accuracy, date_unknown = excluded.date_unknown, description = excluded.description, license = excluded.license, tags_verified = 0
  `)

  db.transaction(() => {
    for (const photo of photos) {
      const before = facts(photo.id), said = all ? JSON.stringify(wordsOf.get(photo.id)) : ''
      deleteLinks.run(photo.id)
      upsertPhoto.run(photo.id, Number(photo.lastupdate ?? 0), scanId)
      const names = new Set((photo.tags ?? '').split(' ').filter(Boolean))
      const description = typeof photo.description === 'string' ? photo.description : photo.description?._content ?? ''
      // Flickr reports 0, 0 for a photo with no location
      const hasLocation = Number(photo.latitude ?? 0) !== 0 || Number(photo.longitude ?? 0) !== 0
      upsertMeta.run(photo.id, photo.title ?? '', description.trim() ? 1 : 0, names.size > 0 ? 1 : 0, hasLocation ? 1 : 0, photo.url_q ?? '', photo.datetaken ?? '',
        privacyOf(photo), hasLocation ? Number(photo.latitude) : null, hasLocation ? Number(photo.longitude) : null,
        photo.media === 'video' ? 'video' : 'photo', Number(photo.dateupload) > 0 ? Number(photo.dateupload) : null,
        descriptionFlags(description, photo.title ?? '', names),
        Math.max(0, Number(photo.accuracy) || 0), Number(photo.datetakenunknown) === 1 ? 1 : 0,
        description, photo.license === undefined || photo.license === null ? null : String(photo.license))
      for (const name of names) {
        let id = tagIds.get(name)
        if (id === undefined) {
          id = Number(insertTag.run(name).lastInsertRowid)
          tagIds.set(name, id)
        }
        insertLink.run(photo.id, id)
      }
      const other = facts(photo.id) !== before
      if (other) owed.other = true
      if (!all || other || JSON.stringify(wordsOf.get(photo.id)) !== said) owed.photos.add(photo.id)   // a Rebuild reads every photo, so there only the ones that differ
    }
  })()
}

// Flickr's photo list sometimes returns no tags for a photo that has them (seen in 3.7 testing: 20 to 35 tags on the photo, none in the list).
// So a photo that looks untagged is asked for on its own, once, before it is reported as having no tags. Returns false if cancelled.
async function verifyUntagged(db: Database.Database, tokenData: FlickrTokenData, tagIds: Map<string, number>): Promise<boolean> {
  const ids = (db.prepare('SELECT photo_id FROM photo_meta WHERE has_tags = 0 AND tags_verified = 0').all() as { photo_id: string }[]).map(r => r.photo_id)
  const insertTag = db.prepare('INSERT INTO tag_names (name) VALUES (?)')
  const deleteLinks = db.prepare('DELETE FROM tag_photo WHERE photo_id = ?')
  const insertLink = db.prepare('INSERT OR IGNORE INTO tag_photo (photo_id, tag_id) VALUES (?, ?)')
  const markChecked = db.prepare('UPDATE photo_meta SET tags_verified = 1 WHERE photo_id = ?')
  const markTagged = db.prepare('UPDATE photo_meta SET has_tags = 1, tags_verified = 1 WHERE photo_id = ?')
  let failures = 0
  for (const id of ids) {
    if (cancelRequested) return false
    let tags: { _content?: string }[]
    try {
      const data = await flickrCall(tokenData, 'flickr.photos.getInfo', { photo_id: id })
      tags = ((data.photo as { tags?: { tag?: { _content?: string }[] } } | undefined)?.tags?.tag) ?? []
      failures = 0
    } catch {
      // A photo that cannot be read stays unchecked for next time; a run of failures (for example Flickr refusing calls) stops the check
      if (++failures >= 5) return true
      continue
    }
    const names = new Set(tags.map(t => cleanTag(t._content ?? '')).filter(Boolean))
    db.transaction(() => {
      if (names.size === 0) { markChecked.run(id); return }
      deleteLinks.run(id)
      for (const name of names) {
        let tagId = tagIds.get(name)
        if (tagId === undefined) { tagId = Number(insertTag.run(name).lastInsertRowid); tagIds.set(name, tagId) }
        insertLink.run(id, tagId)
      }
      owed.other = true; owed.photos.add(id)
      markTagged.run(id)
    })()
  }
  return true
}

function loadTagIds(db: Database.Database): Map<string, number> {
  const map = new Map<string, number>()
  for (const row of db.prepare('SELECT id, name FROM tag_names').iterate() as IterableIterator<{ id: number; name: string }>) {
    map.set(row.name, row.id)
  }
  return map
}

function recomputeCounts(db: Database.Database): void {
  db.transaction(() => {
    db.exec('UPDATE tag_names SET photo_count = (SELECT COUNT(*) FROM tag_photo WHERE tag_photo.tag_id = tag_names.id)')
    db.exec('DELETE FROM tag_names WHERE photo_count = 0')
    db.exec('DELETE FROM tag_raw WHERE tag_id NOT IN (SELECT id FROM tag_names)')   // ids can be reused
  })()
}

// ── As-typed spellings ───────────────────────────────────────────────────────
// Flickr's normal tag form drops spaces and capitals ("newyork"). One extra call returns every
// spelling you actually typed ("New York", "new york"). We keep them all: the best one is shown in
// the Tags tab, and the filter matches against all of them.

interface RawTagEntry { clean?: string; raw?: { _content?: string }[] }

// A Caps Lock held a letter too long: a word that starts with two capitals and goes on in lower case ("LOndon", "New YOrk").
// Two lower-case letters are asked for, so a plural such as "DJs" is not taken for one. A name styled that way on purpose is not a slip (#397):
// initials before a real word (BMike, TRex, KMart) or before an ending such as -ist or -er (SFist, DCist, NYer), when the whole word is not itself a
// real word. "JAsper" and "Pearl HArbor" are slips (jasper, harbor are words); so are "HAupt" and "LExington" (aupt, exington are not).
const CAPS_WORD = /(?:^|[^\p{L}])(\p{Lu}{2,}\p{Ll}{2,})/gu
const STYLED_ENDINGS = new Set(['ist', 'ists', 'er', 'ers', 'ism', 'ite', 'ites', 'ian', 'ians'])
export function styledName(word: string, words: ReadonlySet<string> = realWords()): boolean {
  const lower = word.toLowerCase()
  if (words.has(lower)) return false
  const caps = word.match(/^\p{Lu}+/u)?.[0] ?? ''
  const afterCaps = word.slice(caps.length).toLowerCase()
  const fromLastCap = word.slice(caps.length - 1).toLowerCase()   // B|Mike, T|Rex: the last capital starts a real word
  return STYLED_ENDINGS.has(afterCaps) || (fromLastCap.length >= 3 && words.has(fromLastCap))
}
export function hasCapsSlip(t: string, words: ReadonlySet<string> = realWords()): boolean {
  for (const m of t.matchAll(CAPS_WORD)) if (!styledName(m[1], words)) return true
  return false
}

// Pick the spelling to show: prefer one with spaces; then one with capitals over all lower case, and one without a Caps Lock slip over one with (#392);
// then one with more capitals; then Flickr's order. A name only ever typed the odd way is still shown that way.
export function pickDisplay(spellings: string[]): string {
  let best = spellings[0]
  const score = (t: string): number => {
    const capitals = t.match(/\p{Lu}/gu)?.length ?? 0
    const casing = capitals === 0 ? 0 : hasCapsSlip(t) ? 1 : 2
    // A spelling with a stray quote mark at either end (Church”, “park) is an old leftover Flickr keeps listing after no photo uses it: never the name shown
    // when there's any other spelling (3.39, Dana: 12 tags on about 6,700 photos showed one since #561)
    const strayQuote = /^[“”"„«»‘]|[“”"„«»]$/.test(t.trim()) ? -1_000_000 : 0
    return strayQuote + (t.includes(' ') ? 100000 : 0) + casing * 1000 + capitals
  }
  for (const t of spellings) if (score(t) > score(best)) best = t
  return best
}

// Goes up when the rule above changes, so the names already stored are chosen again at the next update even though your spellings are the same
const DISPLAY_RULE = 6   // 3: styled names (SFist, BMike) are no longer taken for Caps Lock slips (#397). 4: spellings matched by their own forms too (#561). 5: never a stray-quote leftover (3.39). 6: a tag's spellings from all of Flickr's entries are weighed together (3.39 release check)

/** Every spelling of each tag, from all of Flickr's entries for it: Flickr can list "Church" and "Church”" as two entries of one tag, so the name is
 *  picked once from all of them, never from whichever entry came last (3.39 release check: 12 tags showed a stray-quote spelling). */
export function spellingsByTag(entries: readonly { clean?: string; raw?: { _content?: string }[] }[], tagIds: ReadonlyMap<string, number>): Map<number, string[]> {
  const out = new Map<number, string[]>()
  for (const entry of entries) {
    const spellings = (entry.raw ?? []).map(r => r._content ?? '').filter(Boolean)
    if (spellings.length === 0) continue
    // Flickr's clean name for an entry doesn't always match the name the photo list gave the tag (#561: a few hundred tags showed only their
    // squashed form), so a spelling's own forms are tried too
    const id = (entry.clean ? tagIds.get(entry.clean) : undefined) ?? spellings.flatMap(listNames).map(n => tagIds.get(n)).find(i => i !== undefined)
    if (id === undefined) continue
    const have = out.get(id) ?? []
    for (const t of spellings) if (!have.includes(t)) have.push(t)
    out.set(id, have)
  }
  return out
}

async function syncRawSpellings(db: Database.Database, tokenData: FlickrTokenData): Promise<boolean> {
  let entries: RawTagEntry[]
  try {
    const data = await flickrCall(tokenData, 'flickr.tags.getListUserRaw', {})
    entries = ((data.who as { tags?: { tag?: RawTagEntry[] } } | undefined)?.tags?.tag) ?? []
  } catch {
    return false   // spellings are a nice-to-have; the scan itself still succeeded
  }
  const stored = (db.prepare('SELECT COUNT(*) AS n FROM tag_raw').get() as { n: number }).n
  if (entries.length === 0 && stored > 0) return true   // an empty list isn't a library without tags: what's stored stays (#828)
  // Nothing changed since the last time: keep what is stored instead of rewriting ~100,000 rows
  const signature = createHash('sha1').update(`${DISPLAY_RULE}:${JSON.stringify(entries)}`).digest('hex')
  if (stored > 0 && getMeta(db, 'raw_signature') === signature) { if (fillFromPhotoReads(db)) owed.other = true; return true }
  owed.other = true
  const tagIds = loadTagIds(db)
  const insertRaw = db.prepare('INSERT OR IGNORE INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, ?, ?)')
  const setDisplay = db.prepare('UPDATE tag_names SET display = ? WHERE id = ?')
  db.transaction(() => {
    db.exec('DELETE FROM tag_raw')
    db.exec('UPDATE tag_names SET display = NULL')
    for (const [id, spellings] of spellingsByTag(entries, tagIds)) {
      for (const t of spellings) insertRaw.run(id, t, t.toLowerCase())
      setDisplay.run(pickDisplay(spellings), id)
    }
  })()
  setMeta(db, 'raw_signature', signature)
  fillFromPhotoReads(db)
  return true
}

/** A tag Flickr's list of spellings left out still gets a typed form, from the photos FlickrFetch has read one by one (oddCounts.ts), so the
 *  Tags screen never shows only the squashed name when a spelling is known (#561). Local only, no Flickr calls. */
export function fillFromPhotoReads(db: Database.Database): number {
  const missing = db.prepare('SELECT id, name FROM tag_names WHERE display IS NULL AND photo_count > 0').all() as { id: number; name: string }[]
  if (missing.length === 0 || missing.length > 5000) return 0
  const hasRaw = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'photo_raw'").get()
  if (!hasRaw) return 0
  const readRaws = db.prepare('SELECT r.raws_json AS raws FROM tag_photo tp JOIN photo_raw r ON r.photo_id = tp.photo_id WHERE tp.tag_id = ? LIMIT 20')
  const insertRaw = db.prepare('INSERT OR IGNORE INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, ?, ?)')
  const setDisplay = db.prepare('UPDATE tag_names SET display = ? WHERE id = ?')
  let filled = 0
  db.transaction(() => {
    for (const t of missing) {
      const found = new Set<string>()
      for (const row of readRaws.all(t.id) as { raws: string }[]) {
        let raws: unknown
        try { raws = JSON.parse(row.raws) } catch { continue }
        if (Array.isArray(raws)) for (const r of raws) if (typeof r === 'string' && listNames(r).includes(t.name)) found.add(r)
      }
      if (found.size === 0) continue
      for (const r of found) insertRaw.run(t.id, r, r.toLowerCase())
      setDisplay.run(pickDisplay([...found]), t.id)
      filled++
    }
  })()
  return filled
}

// ── Scans ────────────────────────────────────────────────────────────────────

type Sender = (progress: TagScanProgress) => void

// Noticing photos deleted on Flickr without a Rebuild (#417, decided 15 Dec). Update reads only photos Flickr says changed, and Flickr never
// lists a deleted one there. So when the library list holds more photos than Flickr's own total, or once a day with the first Update, every
// photo ID is read (about 1 request per 500 photos, no extras). A photo the sweep didn't see is asked about once more (getInfo); only when Flickr
// answers "not found" is it taken off the list, after its library-history record is kept. Pages can shift while it reads, so more than
// SWEEP_CONFIRM_MAX missing photos are left for a Rebuild (the "numbers differ" notice offers one) rather than asked about one by one.
export const SWEEP_CONFIRM_MAX = 200
export function sweepDue(localCount: number, flickrTotal: number | null, lastSweepDay: string | null, today: string): boolean {
  return (flickrTotal !== null && localCount > flickrTotal) || lastSweepDay !== today
}
async function sweepDeleted(db: Database.Database, tokenData: FlickrTokenData): Promise<{ checked: boolean; removed: number; tooMany: boolean }> {
  const seen = new Set<string>()
  let page = 1, pages = 1
  try {
    while (page <= pages) {
      if (cancelRequested) return { checked: false, removed: 0, tooMany: false }
      const data = await flickrCall(tokenData, 'flickr.people.getPhotos', { user_id: 'me', per_page: PER_PAGE, page, extras: '' })
      const parsed = parsePhotosPage(data)
      pages = parsed.pages
      for (const ph of parsed.photos) seen.add(String(ph.id))
      page++
    }
  } catch (err) { logError('Checking for deleted photos stopped', err); return { checked: false, removed: 0, tooMany: false } }
  const missing = (db.prepare('SELECT photo_id FROM tag_indexed_photo').all() as { photo_id: string }[]).map(r => r.photo_id).filter(id => !seen.has(id))
  if (missing.length > SWEEP_CONFIRM_MAX) return { checked: true, removed: 0, tooMany: true }
  const gone: string[] = []
  for (const id of missing) {
    if (cancelRequested) break
    try { await flickrCall(tokenData, 'flickr.photos.getInfo', { photo_id: id }) } catch (err) { if (isGoneFromFlickr(err)) gone.push(id) }   // anything else: not gone
  }
  const removed = gone.length ? forgetGonePhotos(gone, 'sweep').length : 0
  return { checked: true, removed, tooMany: false }
}

// Library history (#579): one recorder per Update or Rebuild. A problem with it is logged and never stops the scan.
function startHistory(db: Database.Database, since: number, withAlbums: boolean): HistoryRun | null {
  try { return new HistoryRun(db, since, withAlbums) } catch (err) { logError('Library history could not start', err); return null }
}
// The settings the checks run with go into the record, so a jump in finds can say a setting changed (#583). Nothing that names a folder.
export function checkSettingsOf(all: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(all)) if (!/folder|path|window|token|key|secret/i.test(k)) out[k] = v
  return out
}
function finishHistory(db: Database.Database, history: HistoryRun | null, flickrTotal: number | null): void {
  if (!history) return
  try {
    const info: RunInfo = { appVersion: app.getVersion(), flickrTotal, settings: checkSettingsOf(loadSettings() as unknown as Record<string, unknown>) }
    history.finish(info)
  } catch (err) { logError('Library history: writing today\'s entry failed', err) }
}

/** Health Check goes on showing the lists of the update before, until the new ones are ready (#746). Called just before an update's own time is saved. */
function keepOldLists(db: Database.Database): void {
  const at = { last_scan_at: checkTime(db, 'last_scan_at'), albums_scanned_at: checkTime(db, 'albums_scanned_at') }
  firstEver = !at.last_scan_at
  holdChecks(db, at)
}

// More photos than this (and than 5% of the library) leaving in one Rebuild: Flickr is asked for its total once more before they go (#828)
const REBUILD_ASKS_AGAIN = 5
async function flickrStillSays(tokenData: FlickrTokenData, seen: number): Promise<boolean> {
  const { total } = parsePhotosPage(await flickrCall(tokenData, 'flickr.people.getPhotos', { user_id: 'me', per_page: 1, page: 1 }))
  return total !== null && total <= seen + Math.max(5, Math.ceil(seen * 0.005))
}

/** Photos left out of a list that came short are asked about one by one: only those Flickr says twice it no longer has may go. Anything else, such as no answer, keeps
 *  the photo. Asked without the usual pauses between tries: hundreds of deleted photos would otherwise take seconds each (Vera, 3.50). */
async function stillOnFlickr(tokenData: FlickrTokenData, ids: string[], progress: (done: number) => void): Promise<string[]> {
  const kept: string[] = []
  const ask = (id: string): Promise<unknown> => flickrCall(tokenData, 'flickr.photos.getInfo', { photo_id: id }, 1)
  for (const [i, id] of ids.entries()) {
    if (cancelRequested) break
    progress(i)
    try { await ask(id); kept.push(id) } catch (err) { if (!(await confirmGone(err, () => ask(id)))) kept.push(id) }
  }
  return kept
}

async function runFullScan(db: Database.Database, tokenData: FlickrTokenData, send: Sender): Promise<void> {
  const startedAt = Date.now()
  const scanId = startedAt
  const tagIds = loadTagIds(db)
  const history = startHistory(db, metaNumber(db, 'last_scan_start') ?? startedAt, metaNumber(db, 'has_albums_37') === 1)
  let page = 1
  let pages = 1
  let total = 0
  let said = true   // every page came with Flickr's total
  let photosDone = 0

  while (page <= pages) {
    if (cancelRequested) { recomputeCounts(db); send({ mode: 'full', phase: 'cancelled', page, pages, photos: photosDone, total }); return }
    let data: Record<string, unknown>
    try {
      data = await flickrCall(tokenData, 'flickr.people.getPhotos', {
        user_id: 'me', per_page: PER_PAGE, page, extras: SCAN_EXTRAS
      })
    } catch (err) {
      recomputeCounts(db)   // pages already read stay; make the counts match what is stored
      throw err
    }
    const parsed = parsePhotosPage(data)
    pages = parsed.pages
    if (parsed.total === null) said = false; else total = Math.max(total, parsed.total)
    indexPhotos(db, parsed.photos, scanId, tagIds, history, true)
    photosDone += parsed.photos.length
    send({ mode: 'full', phase: 'scanning', page, pages, photos: photosDone, total })
    page++
  }

  send({ mode: 'full', phase: 'finishing', page: pages, pages, photos: photosDone, total })
  // Photos not seen in this scan are removed below, so first make sure the scan really saw (nearly) every photo Flickr reported. If photos were
  // uploaded or removed while it ran the pages shift, and a page answer that is cut short ends the scan early: in both cases keep what is stored.
  const seen = (db.prepare('SELECT COUNT(*) AS n FROM tag_indexed_photo WHERE scan_id = ?').get(scanId) as { n: number }).n
  if (seen < total - Math.max(5, Math.ceil(total * 0.005))) {
    recomputeCounts(db)
    throw new Error(`Flickr's list changed while it was being read (${seen.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} photos), so nothing was removed from your list. Run Rebuild again.`)
  }
  // No total to check against, or far fewer photos than the library has: Flickr's answer isn't believed on its own (#828)
  const leaving = (db.prepare('SELECT COUNT(*) AS n FROM tag_indexed_photo WHERE scan_id != ?').get(scanId) as { n: number }).n
  if (leaving > 0 && !(said && (leaving <= Math.max(REBUILD_ASKS_AGAIN, (seen + leaving) * 0.05) || await flickrStillSays(tokenData, seen)))) {
    recomputeCounts(db)
    throw new Error('Flickr didn’t send your whole photo list, so nothing was removed from yours. Run Rebuild again.')
  }
  // Fewer photos than Flickr's own total, even by a few: the ones about to go may be the ones it left out, so each is looked up first
  if (leaving > 0 && seen < total) {
    const missing = (db.prepare('SELECT photo_id FROM tag_indexed_photo WHERE scan_id != ?').all(scanId) as { photo_id: string }[]).map(r => r.photo_id)
    const kept = await stillOnFlickr(tokenData, missing, done => send({ mode: 'full', phase: 'missing', page: done, pages: missing.length, photos: done, total: missing.length }))
    if (cancelRequested) { recomputeCounts(db); send({ mode: 'full', phase: 'cancelled', page: pages, pages, photos: photosDone, total }); return }
    const keep = db.prepare('UPDATE tag_indexed_photo SET scan_id = ? WHERE photo_id = ?')
    db.transaction(() => { for (const id of kept) keep.run(scanId, id) })()
    if (kept.length > 0) logLine(`Rebuild: Flickr's list was short. Kept, though left out of it: ${kept.length}`)
  }
  // What left is kept in the library history before its row goes (#579, #581); a Rebuild used to remove it without a trace
  try { recordGone(db, (db.prepare('SELECT photo_id FROM tag_indexed_photo WHERE scan_id != ?').all(scanId) as { photo_id: string }[]).map(r => r.photo_id), 'rebuild') } catch (err) { logError('Library history: noting removed photos failed', err) }
  db.transaction(() => {
    // Anything not seen in this scan is gone from Flickr
    db.prepare('DELETE FROM tag_photo WHERE photo_id IN (SELECT photo_id FROM tag_indexed_photo WHERE scan_id != ?)').run(scanId)
    db.prepare('DELETE FROM photo_meta WHERE photo_id IN (SELECT photo_id FROM tag_indexed_photo WHERE scan_id != ?)').run(scanId)
    if (db.prepare('DELETE FROM tag_indexed_photo WHERE scan_id != ?').run(scanId).changes) photosLeft()
  })()
  // Photos the list showed without tags are asked for one by one before they count as untagged
  if (!(await verifyUntagged(db, tokenData, tagIds))) { recomputeCounts(db); send({ mode: 'full', phase: 'cancelled', page: pages, pages, photos: photosDone, total }); return }
  recomputeCounts(db)
  setMeta(db, 'has_spellings', (await syncRawSpellings(db, tokenData)) ? 1 : 0)
  setMeta(db, 'scan_id', scanId)
  setMeta(db, 'last_scan_start', startedAt)
  keepOldLists(db)
  setMeta(db, 'last_scan_at', Date.now())
  setMeta(db, 'last_full_scan_at', Date.now())
  setMeta(db, 'last_whole_at', Date.now())
  setMeta(db, 'has_photo_meta', 1)
  setMeta(db, 'has_catalog_v2', 1)   // privacy and coordinates are saved too (3.5)
  setMeta(db, 'has_scan_36', 1)   // media type, upload date, geotag accuracy and description flags are saved too (3.6)
  setMeta(db, 'has_search_37', 1)   // descriptions and licenses are saved too, for search on this Mac (3.37)
  setMeta(db, 'flickr_total', total)
  clearTagSearchMemory()
  // Which photo is in which album (3.7). The photo and tag data above is already saved, so a failure or a cancel here keeps it.
  send({ mode: 'full', phase: 'albums', page: 0, pages: 0, photos: 0, total })
  const albumsRead = await syncAlbums(db, (m, p) => flickrCall(tokenData, m, p), {
    nsid: tokenData.nsid, mode: 'full', cancelled: () => cancelRequested,
    progress: (done, albums) => send({ mode: 'full', phase: 'albums', page: done, pages: albums, photos: done, total: albums })
  })
  if (albumsRead === 'stopped') { send({ mode: 'full', phase: 'cancelled', page: pages, pages, photos: photosDone, total }); return }
  setMeta(db, 'has_albums_37', 1)
  noteAlbumList(db, albumsRead)
  setMeta(db, 'albums_scanned_at', Date.now())
  finishHistory(db, history, total)
  send({ mode: 'full', phase: 'done', page: pages, pages, photos: photosDone, total })
}

// Flickr's album list came back incomplete, so albums deleted on Flickr may still be in the library (#824): kept until a whole list has been read
function noteAlbumList(db: Database.Database, read: 'whole' | 'partial'): void {
  setMeta(db, 'albums_partial', read === 'partial' ? 1 : 0)
  if (read === 'partial') logLine('Album list from Flickr was incomplete: no albums were removed')
}

// A stopwatch: each call gives the milliseconds since the one before
function timer(): () => number {
  let last = Date.now()
  return () => { const now = Date.now(); const ms = now - last; last = now; return ms }
}

async function runRefresh(db: Database.Database, tokenData: FlickrTokenData, send: Sender, skipAlbums = false): Promise<void> {
  const lastStart = metaNumber(db, 'last_scan_start')
  const scanId = metaNumber(db, 'scan_id')
  if (lastStart === null || scanId === null) throw new Error('Build the tag list first')
  const startedAt = Date.now()
  const minDate = Math.floor((lastStart - REFRESH_MARGIN_MS) / 1000)
  const lap = timer()   // how long each part of an Update takes, written to the log, so a slow one can be traced
  const tagIds = loadTagIds(db)
  const history = startHistory(db, lastStart, !skipAlbums && metaNumber(db, 'has_albums_37') === 1)
  let page = 1
  let pages = 1
  let photosDone = 0
  let changed: number | null = null   // how many photos Flickr said changed

  while (page <= pages) {
    if (cancelRequested) { recomputeCounts(db); send({ mode: 'refresh', phase: 'cancelled', page, pages, photos: photosDone, total: photosDone }); return }
    let data: Record<string, unknown>
    try {
      data = await flickrCall(tokenData, 'flickr.photos.recentlyUpdated', {
        min_date: minDate, per_page: PER_PAGE, page, extras: SCAN_EXTRAS
      })
    } catch (err) {
      recomputeCounts(db)
      throw err
    }
    const parsed = parsePhotosPage(data)
    pages = parsed.pages
    indexPhotos(db, parsed.photos, scanId, tagIds, history)
    photosDone += parsed.photos.length
    if (parsed.total !== null) changed = Math.max(changed ?? 0, parsed.total)
    send({ mode: 'refresh', phase: 'scanning', page, pages, photos: photosDone, total: parsed.total ?? photosDone })
    page++
  }

  const tChanged = lap()
  send({ mode: 'refresh', phase: 'finishing', page: pages, pages, photos: photosDone, total: photosDone })
  // Photos that look untagged (new or changed ones, and the first time any older ones) are asked for one by one
  if (!(await verifyUntagged(db, tokenData, tagIds))) { recomputeCounts(db); send({ mode: 'refresh', phase: 'cancelled', page: pages, pages, photos: photosDone, total: photosDone }); return }
  const tUntagged = lap()
  recomputeCounts(db)
  const tCounts = lap()
  setMeta(db, 'has_spellings', (await syncRawSpellings(db, tokenData)) ? 1 : 0)
  const tSpellings = lap()

  // Ask Flickr for the current photo total so the tab can flag new or removed photos
  const totalData = await flickrCall(tokenData, 'flickr.people.getPhotos', { user_id: 'me', per_page: 1, page: 1 })
  const flickrTotal = parsePhotosPage(totalData).total
  if (flickrTotal !== null) setMeta(db, 'flickr_total', flickrTotal)
  // Photos deleted on Flickr (#417): checked quietly in the background once this Update is done, so Update stays quick (it takes about two
  // minutes on a big library). Not after a tag edit's quick Update (skipAlbums), which changes nothing about which photos exist.
  if (!skipAlbums) {
    const localCount = (db.prepare('SELECT COUNT(*) AS n FROM tag_indexed_photo').get() as { n: number }).n
    if (sweepDue(localCount, flickrTotal, getMeta(db, 'last_sweep_day'), new Date().toDateString())) sweepPending = true
  }
  // Fewer changed photos than Flickr said: the next Update looks from the same moment again, so the missing ones aren't skipped (#828). Once: the
  // same number missing twice is how Flickr counts, not a short answer.
  const missed = Math.max(0, (changed ?? photosDone) - photosDone)
  if (missed === 0 || metaNumber(db, 'changes_missed') === missed) setMeta(db, 'last_scan_start', startedAt)
  else logLine(`Flickr's list of changed photos was ${missed} short: the next Update reads it again`)
  setMeta(db, 'changes_missed', missed)
  keepOldLists(db)
  setMeta(db, 'last_scan_at', Date.now())
  if (!skipAlbums) setMeta(db, 'last_whole_at', Date.now())   // the short one after an edit doesn't count for the daily update (Dana, 3.47)
  clearTagSearchMemory()
  const tTotal = lap()
  // Albums that changed since the last read (only once a Rebuild has read them all). A problem here must not spoil the Update.
  if (!skipAlbums && metaNumber(db, 'has_albums_37') === 1) {   // skipped after a tag edit: an edit changes no album
    try {
      const read = await syncAlbums(db, (m, p) => flickrCall(tokenData, m, p), { nsid: tokenData.nsid, mode: 'refresh', cancelled: () => cancelRequested, progress: () => undefined })
      if (read !== 'stopped') { noteAlbumList(db, read); setMeta(db, 'albums_scanned_at', Date.now()) }
    } catch (err) { logError(`Album update failed`, err) }
  }
  const tAlbums = lap()
  finishHistory(db, history, metaNumber(db, 'flickr_total'))
  logLine(`Update took ${((Date.now() - startedAt) / 1000).toFixed(1)}s for ${photosDone} changed photos: changed list ${tChanged}ms, untagged check ${tUntagged}ms, counts ${tCounts}ms, spellings ${tSpellings}ms, total ${tTotal}ms, albums ${tAlbums}ms`)
  send({ mode: 'refresh', phase: 'done', page: pages, pages, photos: photosDone, total: photosDone })
}

// Health Check's lists are worked out again once an update has ended (freshChecks.ts, #746). starting: a new update is about to write, so stop.
// due: an update has ended and the lists are for the one before.
export interface AfterUpdate { starting: () => void; due: (db: Database.Database, since: { times: ReturnType<typeof savedTimes>; onlyWords: boolean }, done: () => void, getWindow: () => BrowserWindow | null) => void }
let after: AfterUpdate | null = null
export function onUpdateEnd(a: AfterUpdate): void { after = a }
let firstEver = false   // the library was just read for the first time: there are no older lists to keep up
function checksDue(getWindow: () => BrowserWindow | null): void {
  const db = getDb()
  if (scanning || !db) return
  if (!checksHeld(db)) { if (firstEver) owed = nothing(); firstEver = false; return }
  takeBack()
  const mine = given = owed
  owed = nothing()
  after?.due(db, { times: savedTimes(db), onlyWords: !mine.other }, () => { if (given === mine) given = null }, getWindow)
}
onDatabaseChange(() => { owed = nothing(); given = null })

/** Whether any scan, quiet or not, is writing the library list. */
export const scanRunning = (): boolean => scanning
/** One runs, or starts in a moment: a restore waits for both (Vera, 3.47). */
export const scanAhead = (): boolean => scanning || followUp.size >= 0

// True while an automatic (background) Update is running: it sends no progress and the UI does not show it as a scan
let quiet = false
let runningMode: 'full' | 'refresh' | 'sweep' = 'refresh'   // what the running scan is, so a different request is not mistaken for it
let runningShort = false   // the running one is the short update after an edit: no albums, no look for deleted photos
let allToo = false         // Update was pressed during that one: a whole update runs right after it, as part of the same one on screen (#746)

// Stops a running scan and waits for it to finish (up to 10 seconds), so the database can be closed without it still writing
export async function stopTagScan(): Promise<void> {
  followUp.cancel()
  if (!scanning) return
  cancelRequested = true
  for (let i = 0; i < 100 && scanning; i++) await new Promise(r => setTimeout(r, 100))
}

// Told when an update or rebuild finishes without a failure or a stop: Odd characters recounts a few changed photos then (#456)
const afterScan: (() => void)[] = []
export function onScanFinished(cb: () => void): void { afterScan.push(cb) }
// When the latest update or rebuild started, so a queued tag edit can wait for an update that began after the edit before it ended (3.38 UAT)
let scanStartedAt = 0
export const lastScanStartedAt = (): number => scanStartedAt

// The background check for deleted photos (#417), run once an Update is done: no progress screen, only a final "done" so screens refresh.
// It counts as a scan, so nothing else writes the library list meanwhile; Update or Rebuild pressed during it is asked to wait a minute.
let sweepPending = false
function startQuietSweep(getWindow: () => BrowserWindow | null): void {
  sweepPending = false
  if (scanning || isLeaving() || longEditGoing('titles')) return
  const tokenData = loadToken()
  if (!tokenData) return
  let db: Database.Database
  try { db = requireDb() } catch { return }
  scanning = true; quiet = true; runningMode = 'sweep'; cancelRequested = false
  sweepDeleted(db, tokenData)
    .then(r => {
      if (r.checked) { setMeta(db, 'last_sweep_day', new Date().toDateString()); setMeta(db, 'last_sweep_at', Date.now()) }
      if (r.removed) { photosLeft(); recomputeCounts(db); clearTagSearchMemory(); logLine(`Took ${r.removed} photos deleted on Flickr off the library list`) }
      if (r.tooMany) logLine('More photos are missing than a quick check should remove: a Rebuild will sort them out')
      if (r.removed) getWindow()?.webContents.send('tags:scanProgress', { mode: 'refresh', phase: 'done', page: 0, pages: 0, photos: 0, total: 0 })
    })
    .catch(err => logError('Checking for deleted photos stopped', err))
    .finally(() => { scanning = false; quiet = false; followUp.ended() })   // an edit's quick Update asked for meanwhile runs now
}

/** Many titles are being fixed (or put back): no update starts, so none reads a photo halfway, and one runs when that ends or pauses (Vera, 3.42 W4) */
export const UPDATE_WAITS = 'Titles are being fixed, so the library update will wait. It starts by itself when they finish or you pause them.'

let asked: { mode: 'full' | 'refresh'; opened: number } | null = null   // the Update or Rebuild pressed meanwhile, for this account only
const askAfterTitles = (mode: 'full' | 'refresh'): void => { asked = { mode: asked?.opened === dbGeneration() && asked.mode === 'full' ? 'full' : mode, opened: dbGeneration() } }   // a Rebuild asked for isn't turned into an Update by a later press
/** The titles have ended or are paused: runs what was asked for meanwhile, on screen as usual, or else the quiet update. */
export function updateAfterTitles(getWindow: () => BrowserWindow | null): void {
  const want = asked
  asked = null
  if (!want || want.opened !== dbGeneration()) { refreshAfterChange(getWindow); return }
  followUp.ask(() => { if (want.opened === dbGeneration()) try { startTagScan(want.mode, getWindow) } catch { /* signed out, or titles are being fixed again: then it waits again */ } }, sizeOf(want.mode))
}

const sizeOf = (mode: 'full' | 'refresh'): number => mode === 'full' ? REBUILD : PRESSED
export function startTagScan(mode: 'full' | 'refresh', getWindow: () => BrowserWindow | null, silent = false, skipAlbums = false): { started: boolean } {
  if (isLeaving()) return { started: false }   // signing out, quitting or restoring: no update starts, however it was asked for (Vera, 3.47 rule 17)
  if (!scanning && longEditGoing('titles')) {
    if (!silent) {
      askAfterTitles(mode)
      throw new Error(UPDATE_WAITS)
    }
    return { started: false }
  }
  if (scanning) {
    const next = (): void => followUp.ask(() => { try { startTagScan(mode, getWindow, false, skipAlbums) } catch { if (waits()) getWindow()?.webContents.send('tags:scanProgress', { mode, phase: 'done', page: 0, pages: 0, photos: 0, total: 0 }) /* titles began being fixed meanwhile: the sign then says it waits. Or signed out */ } }, sizeOf(mode))
    // Pressed again just after Cancel, or a Rebuild while an update you asked for is going: it starts when that one has ended
    if (!silent && (cancelRequested || (!quiet && mode === 'full' && runningMode !== 'full'))) { next(); return { started: true } }
    // The user pressed Update or Rebuild while the quiet one was running: let them see it from here on
    if (quiet && !silent) {
      if (runningMode === 'sweep') { next(); return { started: true } }   // asked for during the quiet deleted-photo check: runs as soon as it ends (code review)
      if (mode !== runningMode) throw new Error('An automatic update is running in the background. Try again in a minute.')
      if (runningShort && !skipAlbums && longEditGoing('titles')) { askAfterTitles(mode); throw new Error(UPDATE_WAITS) }   // the short one goes on; the whole one waits for the titles, as when nothing is running
      quiet = false; allToo ||= runningShort && !skipAlbums; return { started: true }
    }
    return { started: false }
  }
  const tokenData = loadToken()
  if (!tokenData) throw new Error('Not authenticated')
  const db = requireDb()
  // A background (automatic) update stays quiet: no progress screen, only the final "done" so open screens refresh
  // Nor is it said to be canceled when the same thing was asked for again meanwhile: it goes on, as one
  const send: Sender = progress => { if (progress.phase === 'done' && allToo) return; if (progress.phase === 'cancelled' && followUp.size === sizeOf(mode)) return; if (!quiet || progress.phase === 'done') getWindow()?.webContents.send('tags:scanProgress', progress) }

  after?.starting()
  takeBack()
  scanning = true
  scanStartedAt = Date.now()
  quiet = silent
  runningMode = mode
  runningShort = skipAlbums; allToo = false
  cancelRequested = false
  const run = mode === 'full' ? runFullScan : (d: Database.Database, t: FlickrTokenData, s: Sender) => runRefresh(d, t, s, skipAlbums)
  run(db, tokenData, send)
    .then(() => {
      if (!allToo) return
      allToo = false
      if (!cancelRequested && longEditGoing('titles')) { askAfterTitles(mode); send({ mode, phase: 'done', page: 0, pages: 0, photos: 0, total: 0 }); return }   // titles began being fixed after the press: no update starts among them (Vera, 3.43 F2)
      if (cancelRequested) send({ mode, phase: 'cancelled', page: 0, pages: 0, photos: 0, total: 0 }); else return runRefresh(db, tokenData, send)
    })
    .then(() => { if (!cancelRequested) setTimeout(() => afterScan.forEach(cb => { try { cb() } catch (err) { logError('After an update', err) } }), 0) })
    .catch(err => {
      const message = err instanceof Error ? err.message : String(err)
      send({ mode, phase: 'error', page: 0, pages: 0, photos: 0, total: 0, error: message })
    })
    .finally(() => {
      scanning = false; quiet = false
      const more = followUp.ended()
      if (cancelRequested || mode === 'full') sweepPending = false   // a Rebuild finds the deleted ones itself
      else if (sweepPending && !more) setTimeout(() => startQuietSweep(getWindow), 0)   // with another one waiting, the check comes after that
      checksDue(getWindow)
    })
  return { started: true }
}

const waits = (): boolean => asked !== null && asked.opened === dbGeneration()
/** Refresh: the button on the Photostream, Albums and Collections, Update now, or ⌘R (#748). It says what happened instead of failing, so ⌘R never brings up an error.
 *  Presses never pile up: one update goes, and at most one waits. 'none': nothing to update (signed out, leaving, or no library list yet). */
export function updateLibrary(getWindow: () => BrowserWindow | null): LibraryRefresh {
  if (isLeaving() || !loadToken()) return 'none'
  if (metaNumber(requireDb(), 'last_full_scan_at') === null) return 'none'
  if (scanning && !quiet && !cancelRequested) return runningMode === 'full' ? 'rebuilding' : 'started'
  try { startTagScan('refresh', getWindow); return 'started' } catch (err) {
    if (waits()) return 'waiting'
    throw err
  }
}
/** Cancel on the update's box: the one that waits for the title fixes, or the one going. */
export function cancelUpdate(getWindow: () => BrowserWindow | null = () => null): void {
  if (waits()) { asked = null; return }
  if (followUp.cancel() === REBUILD) getWindow()?.webContents.send('tags:scanProgress', { mode: 'full', phase: 'cancelled', page: 0, pages: 0, photos: 0, total: 0 })   // its card goes, though it hadn't begun
  if (scanning) cancelRequested = true
}

// The quiet update after an edit or an Undo. One already running may have read past the photos just changed, so another follows it (#395).
// 'refresh' reads only the changed photos; the first true keeps it quiet, the second leaves albums alone.
export function refreshAfterChange(getWindow: () => BrowserWindow | null): void {
  followUp.ask(() => { try { startTagScan('refresh', getWindow, true, true) } catch { /* no sign-in, or no list yet: Update now still works by hand */ } })
}

// ── Reading the index ────────────────────────────────────────────────────────

export function getTagIndexStatus(): TagIndexStatus {
  const db = requireDb()
  const indexedPhotos = (db.prepare('SELECT COUNT(*) AS n FROM tag_indexed_photo').get() as { n: number }).n
  const tagCount = (db.prepare('SELECT COUNT(*) AS n FROM tag_names WHERE photo_count > 0').get() as { n: number }).n
  return {
    hasIndex: metaNumber(db, 'last_full_scan_at') !== null,
    scanning: scanning && !quiet,
    rebuilding: scanning && !quiet && runningMode === 'full',
    updateWaits: waits(),
    lastScanAt: metaNumber(db, 'last_scan_at'),
    checksAt: Number(checkTime(db, 'last_scan_at')) || null,
    lastFullScanAt: metaNumber(db, 'last_full_scan_at'),
    indexedPhotos,
    tagCount,
    flickrTotal: metaNumber(db, 'flickr_total'),
    hasSpellings: metaNumber(db, 'has_spellings') === 1,
    hasPhotoMeta: metaNumber(db, 'has_photo_meta') === 1,
    hasCatalog: metaNumber(db, 'has_catalog_v2') === 1,
    hasCatalogV3: metaNumber(db, 'has_scan_36') === 1,
    hasAlbums: metaNumber(db, 'has_albums_37') === 1,
    ...(metaNumber(db, 'albums_partial') === 1 ? { albumsPartial: true } : {}),
    historyToday: (() => { try { return historyToday(db) } catch { return null } })(),   // the Updated panel's one line (#579)
    autoUpdate: autoUpdateMode()   // so the panel can say whether the list updates on its own
  }
}

const isLetter = (col: string): string => `(${col} BETWEEN 'a' AND 'z')`
const isDigit = (col: string): string => `(${col} BETWEEN '0' AND '9')`

// ── "Other" tags: grouped by the writing system of the first character ───────
// Tags that start with something other than a-z or 0-9 (accented letters, other alphabets, symbols).
const SCRIPT_LABELS: Record<string, string> = {
  latin: 'Accented Latin (é ñ ø…)', cyrillic: 'Cyrillic', greek: 'Greek', arabic: 'Arabic', hebrew: 'Hebrew',
  indic: 'Indian scripts', cjk: 'Chinese & Japanese', korean: 'Korean', seasia: 'Thai, Lao, Khmer…', digits: 'Other digits', misc: 'Symbols & others'
}
export function scriptBucket(name: string): string {
  const ch = Array.from(name)[0] ?? ''
  if (/\p{Script=Latin}/u.test(ch)) return 'latin'
  if (/\p{Script=Cyrillic}/u.test(ch)) return 'cyrillic'
  if (/\p{Script=Greek}/u.test(ch)) return 'greek'
  if (/[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u.test(ch)) return 'arabic'
  if (/\p{Script=Hebrew}/u.test(ch)) return 'hebrew'
  if (/[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}]/u.test(ch)) return 'indic'
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]/u.test(ch)) return 'cjk'
  if (/\p{Script=Hangul}/u.test(ch)) return 'korean'
  if (/[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(ch)) return 'seasia'
  if (/\p{N}/u.test(ch)) return 'digits'
  return 'misc'
}
// The plain letter an accented first letter stands for (é -> e); empty when it has none (ø, ł)
export function baseLetter(name: string): string {
  const ch = Array.from(name)[0] ?? ''
  const plain = foldLatinAccents(ch).toLowerCase()
  return /^[a-z]$/.test(plain) ? plain : ''
}
export function addTagSqlFunctions(db: Database.Database): void {
  db.function('ff_script', { deterministic: true }, (n: unknown) => (typeof n === 'string' ? scriptBucket(n) : 'misc'))
  db.function('ff_base', { deterministic: true }, (n: unknown) => (typeof n === 'string' ? baseLetter(n) : ''))
}

function buildWhere(q: TagListQuery): { sql: string; params: (string | number)[] } {
  const conds: string[] = ['photo_count > 0']
  const params: (string | number)[] = []
  if (!q.includeMachine) conds.push("instr(name, ':') = 0")

  const first = 'substr(name, 1, 1)'
  if (q.digits) {
    conds.push(isDigit(first))
  } else if (q.other) {
    conds.push(`NOT (${isLetter(first)} OR ${isDigit(first)})`)
    if (q.script) { conds.push('ff_script(name) = ?'); params.push(q.script) }
    if (q.base) { conds.push('ff_base(name) = ?'); params.push(q.base === 'misc' ? '' : q.base) }
  } else if (q.prefix) {
    conds.push('substr(name, 1, ?) = ?')
    params.push(q.prefix.length, q.prefix)
    if (q.afterPrefix === 'other') {
      const next = `substr(name, ${q.prefix.length + 1}, 1)`
      conds.push(`length(name) > ${q.prefix.length}`)
      conds.push(`NOT (${isLetter(next)} OR ${isDigit(next)})`)
    }
  }

  // Text matches the clean form ("newyork") or any as-typed spelling ("new york")
  const text = (q.text ?? '').trim().toLowerCase()
  if (text) {
    const len = Array.from(text).length   // SQLite counts characters, not UTF-16 units
    const anyRaw = (test: string): string =>
      `EXISTS (SELECT 1 FROM tag_raw r WHERE r.tag_id = tag_names.id AND ${test})`
    switch (q.operator ?? 'contains') {
      case 'startsWith':
        conds.push(`(substr(name, 1, ?) = ? OR ${anyRaw('substr(r.raw_lower, 1, ?) = ?')})`)
        params.push(len, text, len, text)
        break
      case 'endsWith':
        conds.push(`(substr(name, ?) = ? OR ${anyRaw('substr(r.raw_lower, ?) = ?')})`)
        params.push(-len, text, -len, text)
        break
      case 'exact':
        conds.push(`(name = ? OR ${anyRaw('r.raw_lower = ?')})`)
        params.push(text, text)
        break
      default:
        conds.push(`(instr(name, ?) > 0 OR ${anyRaw('instr(r.raw_lower, ?) > 0')})`)
        params.push(text, text)
    }
  }
  return { sql: conds.join(' AND '), params }
}

// Recently used (3.31 UAT): each tag's newest upload among its photos, worked out once per scan into a table that lasts while the app runs.
// Flickr doesn't say when a tag was added, so a tag added today to an old photo doesn't count as recent.
let recentFor: { db: Database.Database; key: string } | null = null
function ensureRecent(db: Database.Database): void {
  // the weighted sum changes when an Edit tag run moves photos from one tag to another, even when the number of tags doesn't (code review, 3.31)
  const sums = db.prepare('SELECT COUNT(*) AS n, SUM(photo_count * (id % 1000003)) AS w FROM tag_names').get() as { n: number; w: number | null }
  const key = `${metaNumber(db, 'last_scan_at')}|${sums.n}|${sums.w ?? 0}`
  if (recentFor && recentFor.db === db && recentFor.key === key) return
  db.exec('CREATE TEMP TABLE IF NOT EXISTS tag_recent (id INTEGER PRIMARY KEY, at INTEGER)')
  db.exec('DELETE FROM temp.tag_recent')
  db.exec('INSERT INTO temp.tag_recent (id, at) SELECT tp.tag_id, MAX(p.date_upload) FROM tag_photo tp JOIN photo_meta p ON p.photo_id = tp.photo_id GROUP BY tp.tag_id')
  recentFor = { db, key }
}

const orderBy = (q: TagListQuery): string => {
  if (q.sort === 'count') return 'photo_count DESC, name ASC'
  if (q.sort === 'countAsc') return 'photo_count ASC, name ASC'   // Fewest photos first: one-off tags, often slips (3.31 UAT)
  if (q.sort === 'recent') { ensureRecent(requireDb()); return 'COALESCE((SELECT at FROM temp.tag_recent r WHERE r.id = tag_names.id), 0) DESC, name ASC' }
  return q.sort === 'alphaDesc' ? 'name DESC' : 'name ASC'
}

/** Every tag the list's search and letter match, as shown and in the list's order: for Copy all (#359). */
export function listTagNames(q: TagListQuery): string[] {
  const { sql, params } = buildWhere(q)
  return (requireDb().prepare(`SELECT COALESCE(display, name) AS display FROM tag_names WHERE ${sql} ORDER BY ${orderBy(q)}`).all(...params) as { display: string }[]).map(r => r.display)
}

/** Which of these tag names (as shown) the query's list holds: the Tags tray flags a selected tag the search hides (3.32 code review: asks about the few selected, not every match). */
export function tagsShownOf(q: TagListQuery, displays: string[]): string[] {
  const wanted = displays.filter(d => typeof d === 'string').slice(0, 500)
  if (wanted.length === 0) return []
  const { sql, params } = buildWhere(q)
  return (requireDb().prepare(`SELECT COALESCE(display, name) AS display FROM tag_names WHERE (${sql}) AND COALESCE(display, name) IN (${wanted.map(() => '?').join(',')})`).all(...params, ...wanted) as { display: string }[]).map(r => r.display)
}

export function listTags(q: TagListQuery): TagListPage {
  const db = requireDb()
  const { sql, params } = buildWhere(q)
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM tag_names WHERE ${sql}`).get(...params) as { n: number }).n
  const order = orderBy(q)
  const limit = Math.min(Math.max(q.limit ?? 200, 1), 1000)
  const offset = Math.max(q.offset ?? 0, 0)
  const rows = db.prepare(`
    SELECT name, COALESCE(display, name) AS display, photo_count AS count,
           MAX((SELECT COUNT(*) FROM tag_raw r WHERE r.tag_id = tag_names.id), 1) AS variants,
           (SELECT group_concat(raw, char(31)) FROM tag_raw r WHERE r.tag_id = tag_names.id) AS spellingList
    FROM tag_names WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?
  `).all(...params, limit, offset) as (TagRow & { spellingList: string | null })[]
  return {
    rows: rows.map(({ spellingList, ...row }) => ({ ...row, spellings: spellingList ? spellingList.split('\u001f') : [] })),
    total
  }
}

// The strip: groups by the next character after `prefix`. With no prefix this is the top-level
// strip (a-z, # for all digits, other). With a prefix it is the next level (aa, ab, ... or a0 ...).
export function listTagGroups(prefix: string, includeMachine: boolean): TagLetterGroup[] {
  const db = requireDb()
  const machine = includeMachine ? '' : " AND instr(name, ':') = 0"
  let rows: { k: string; n: number }[]

  if (prefix === '#') {
    // Digits: one chip per first digit
    const c = 'substr(name, 1, 1)'
    const digits = db.prepare(`SELECT ${c} AS k, COUNT(*) AS n FROM tag_names WHERE photo_count > 0${machine} AND ${isDigit(c)} GROUP BY k ORDER BY k`).all() as { k: string; n: number }[]
    return digits.map(r => ({ key: r.k, label: r.k, count: r.n }))
  }
  if (prefix === 'other') {
    // Other: one chip per writing system, biggest first
    const c = 'substr(name, 1, 1)'
    const buckets = db.prepare(`SELECT ff_script(name) AS k, COUNT(*) AS n FROM tag_names WHERE photo_count > 0${machine} AND NOT (${isLetter(c)} OR ${isDigit(c)}) GROUP BY k`).all() as { k: string; n: number }[]
    return buckets.sort((a, b) => b.n - a.n).map(r => ({ key: r.k, label: SCRIPT_LABELS[r.k] ?? r.k, count: r.n }))
  }
  if (prefix === 'other:latin') {
    // Accented Latin: by the plain letter it stands for (é under e), then the letters with none (ø, ł)
    const c = 'substr(name, 1, 1)'
    const bases = db.prepare(`SELECT ff_base(name) AS k, COUNT(*) AS n FROM tag_names WHERE photo_count > 0${machine} AND NOT (${isLetter(c)} OR ${isDigit(c)}) AND ff_script(name) = 'latin' GROUP BY k`).all() as { k: string; n: number }[]
    return bases.sort((a, b) => (a.k === '' ? 1 : b.k === '' ? -1 : a.k < b.k ? -1 : 1)).map(r => ({ key: r.k === '' ? 'misc' : r.k, label: r.k === '' ? 'ø ł đ…' : `${r.k} (${r.k === 'a' ? 'á à â ã ä å' : r.k === 'e' ? 'é è ê ë' : r.k === 'i' ? 'í ì î ï' : r.k === 'o' ? 'ó ò ô ö' : r.k === 'u' ? 'ú ù û ü' : r.k === 'n' ? 'ñ' : r.k === 'c' ? 'ç' : '…'})`, count: r.n }))
  }
  if (!prefix) {
    const c = 'substr(name, 1, 1)'
    rows = db.prepare(`
      SELECT CASE WHEN ${isLetter(c)} THEN ${c} WHEN ${isDigit(c)} THEN '#' ELSE 'other' END AS k, COUNT(*) AS n
      FROM tag_names WHERE photo_count > 0${machine} GROUP BY k
    `).all() as { k: string; n: number }[]
  } else {
    const len = prefix.length
    const c = `substr(name, ${len + 1}, 1)`
    rows = db.prepare(`
      SELECT CASE WHEN length(name) <= ${len} THEN '' WHEN ${isLetter(c)} OR ${isDigit(c)} THEN ${c} ELSE 'other' END AS k, COUNT(*) AS n
      FROM tag_names WHERE photo_count > 0${machine} AND substr(name, 1, ?) = ? GROUP BY k
    `).all(len, prefix) as { k: string; n: number }[]
  }

  // Plain character order, with the digits group first and Other last
  const order = (k: string): string => (k === '' ? ' ' : k === '#' ? '!' : k === 'other' ? '~' : k)
  return rows
    .map(r => ({ key: r.k, label: r.k === '' ? prefix : r.k === 'other' ? 'Other' : r.k === '#' ? '#' : (prefix + r.k), count: r.n }))
    .sort((a, b) => { const x = order(a.key); const y = order(b.key); return x < y ? -1 : x > y ? 1 : 0 })
}

/** Of these tag names, the ones that no photo in the list carries any more (or that are not in the list at all). One query for the lot. */
export function tagsWithNoPhotos(names: string[]): string[] {
  if (names.length === 0) return []
  const db = requireDb()
  const present = new Set<string>()
  for (let i = 0; i < names.length; i += 500) {
    const chunk = names.slice(i, i + 500)
    const rows = db.prepare(`SELECT DISTINCT n.name FROM tag_names n JOIN tag_photo p ON p.tag_id = n.id WHERE n.name IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as { name: string }[]
    rows.forEach(r => present.add(r.name))
  }
  return names.filter(n => !present.has(n))
}

export function countPhotosForTags(names: string[], mode: 'any' | 'all'): number {
  const db = requireDb()
  if (names.length === 0) return 0
  const placeholders = names.map(() => '?').join(',')
  const ids = (db.prepare(`SELECT id FROM tag_names WHERE name IN (${placeholders})`).all(...names) as { id: number }[]).map(r => r.id)
  if (ids.length === 0) return 0
  const idList = ids.map(() => '?').join(',')
  if (mode === 'all') {
    if (ids.length < names.length) return 0
    const row = db.prepare(`SELECT COUNT(*) AS n FROM (SELECT photo_id FROM tag_photo WHERE tag_id IN (${idList}) GROUP BY photo_id HAVING COUNT(*) = ?)`)
      .get(...ids, ids.length) as { n: number }
    return row.n
  }
  const row = db.prepare(`SELECT COUNT(DISTINCT photo_id) AS n FROM tag_photo WHERE tag_id IN (${idList})`).get(...ids) as { n: number }
  return row.n
}

/** The Tags bar's count and whether any photo carries more than one of the tags, in one read (#386: it asked once per selected tag). */
export function countPhotosShared(names: string[], mode: 'any' | 'all'): { count: number; shared: boolean } {
  const count = countPhotosForTags(names, mode)
  if (mode === 'all' || names.length < 2 || count === 0) return { count, shared: false }
  const db = requireDb()
  const row = db.prepare(`SELECT COUNT(*) AS pairs FROM tag_photo WHERE tag_id IN (SELECT id FROM tag_names WHERE name IN (${names.map(() => '?').join(',')}))`).get(...names) as { pairs: number }
  return { count, shared: row.pairs > count }
}

// ── IPC wiring ───────────────────────────────────────────────────────────────

// Automatic Update: while the app is open, once a day (checked shortly after launch and then hourly), run the quick
// Update if the library list is more than a day old. Never a full rebuild, never anything on Flickr's side.
const AUTO_UPDATE_AGE_MS = 24 * 3600 * 1000
function autoUpdateMode(): 'open' | 'daily' | 'off' {
  const st = loadSettings()
  return st.autoUpdateWhen ?? (st.autoUpdate === false ? 'off' : 'daily')
}
// atLaunch: the check shortly after the app opens. In "every time I open it" mode that one always updates; every other
// check (the hourly ones while the app stays open) only updates when the list is more than a day old.
function maybeAutoUpdate(getWindow: () => BrowserWindow | null, atLaunch = false): void {
  try {
    const mode = autoUpdateMode()
    if (scanning || mode === 'off' || !loadToken()) return
    const db = getDb()
    if (!db || metaNumber(db, 'last_full_scan_at') === null) return   // nothing built yet: the user starts that
    // The day is counted from the last whole update: the short ones after each edit leave the albums alone, and used to put the daily one off for good
    const last = metaNumber(db, 'last_whole_at') ?? metaNumber(db, 'albums_scanned_at') ?? metaNumber(db, 'last_scan_at')
    const always = atLaunch && mode === 'open'
    if (!always && last !== null && Date.now() - last < AUTO_UPDATE_AGE_MS) return
    startTagScan('refresh', getWindow, true)
  } catch { /* try again at the next check */ }
}

export function registerTagIpc(getWindow: () => BrowserWindow | null): void {
  setTimeout(() => maybeAutoUpdate(getWindow, true), 30 * 1000)
  setInterval(() => maybeAutoUpdate(getWindow), 3600 * 1000)
  ipcMain.handle('tags:getStatus', () => getTagIndexStatus())
  ipcMain.handle('tags:startScan', (_event, mode: 'full' | 'refresh') => startTagScan(mode, getWindow))
  ipcMain.handle('tags:updateLibrary', () => updateLibrary(getWindow))
  ipcMain.on('tags:cancelScan', () => cancelUpdate(getWindow))
  ipcMain.handle('tags:getGroups', (_event, prefix: string, includeMachine: boolean) => listTagGroups(prefix, includeMachine))
  ipcMain.handle('tags:list', (_event, query: TagListQuery) => listTags(query))
  ipcMain.handle('tags:names', (_event, query: TagListQuery) => listTagNames(query))
  ipcMain.handle('tags:shownOf', (_event, query: TagListQuery, displays: string[]) => tagsShownOf(query, Array.isArray(displays) ? displays : []))
  ipcMain.handle('tags:noPhotos', (_event, names: string[]) => tagsWithNoPhotos(names))
  ipcMain.handle('tags:countPhotos', (_event, names: string[], mode: 'any' | 'all') => countPhotosForTags(names, mode))
  ipcMain.handle('tags:countShared', (_event, names: unknown, mode: unknown) => (Array.isArray(names) && names.every(n => typeof n === 'string') ? countPhotosShared(names as string[], mode === 'all' ? 'all' : 'any') : { count: 0, shared: false }))
}
