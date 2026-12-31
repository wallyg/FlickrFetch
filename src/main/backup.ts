import type Database from 'better-sqlite3'
import { createGzip, gunzipSync } from 'zlib'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { dirname, join, basename } from 'path'
import { isNsid } from '../shared/nsid'
import { RESTORED } from '../shared/tagEdit'
import { PLACE_LEFT_OUT } from '../shared/placeText'

// Back up your FlickrFetch data, and restore it here or on another Mac (#578, decided 15 Dec with Clara and Vera).
//   What goes in: the library list (photo locations only when asked), Health Check marks and reasons, spelling words, the edit history, the
//   download record, the library history, who you keep On This Day lists for (not their photos), the check settings, and the plain-text rule
//   files of My audits. What never does: sign-ins, keys, the download folder or anything naming a folder in settings, other people's photos,
//   picture links (some open private photos without signing in), and the My audits refresh script (a restore must never bring back a program).
//   The file is one FlickrFetch makes itself (gzip'd JSON), not a copy of the database: restore rebuilds the app's own tables from its rows,
//   so a crafted file can't bring hidden database rules, and it refuses another account's backup.

export const BACKUP_FORMAT = 'flickrfetch-backup'
export const BACKUP_VERSION = 1
export const BACKUP_EXTENSION = 'ffbackup'
const MAX_FILE_BYTES = 1024 * 1024 * 1024        // a backup bigger than this isn't one of ours
const MAX_JSON_BYTES = 3 * 1024 * 1024 * 1024
const MAX_AUDIT_FILE = 8 * 1024 * 1024

/** The app's own tables a backup carries, in the order they're restored. kept_photo (other people's photos) and photo_raw (Flickr's raw answers)
 *  never go in: they're read again from Flickr. */
export const BACKUP_TABLES = [
  'tag_index_meta', 'tag_names', 'tag_raw', 'tag_photo', 'tag_indexed_photo', 'photo_meta',
  'album', 'album_photo', 'album_kind', 'album_fit_state', 'album_health_state', 'photo_health_state',
  'tag_audit_state', 'tag_spell_word', 'tag_correction', 'tag_correction_state', 'tag_finding_seen',
  'title_spelling_word', 'title_spelling_ok', 'title_tidy_fine', 'spell_meta', 'fine_reason', 'health_fix', 'health_fix_state', 'health_seen',
  'tag_edit_run', 'tag_edit_row', 'text_edit', 'tag_flickr_rename',
  'photo_download_record', 'discover_download_record', 'download_place', 'batch_log', 'batch_log_failures', 'download_speed', 'photo_size',
  'video_detail', 'video_fix_check', 'kept_person',
  'history_day', 'history_change', 'history_new', 'history_album', 'history_gone', 'history_month',
] as const
const PICTURE_LINK_COLUMNS = new Set(['thumb_url', 'thumbnail_url', 'url_q', 'url_m'])
const COORDINATE_COLUMNS = new Set(['latitude', 'longitude'])
// The fix log writes a place as "lat, lon (accuracy n)" in its text: left out with locations off
const COORDINATE_TEXT = /-?\d{1,3}\.\d{2,},\s*-?\d{1,3}\.\d{2,}|-?\d[\d.e-]*,\s*-?\d[\d.e-]*(?= \(accuracy)/g
/** Health Check's note of what a flagged photo looked like, without where it was taken (Vera, 3.48). The rest of the note is kept. */
export function noteWithoutPlace(facts: string): string {
  try {
    const f = JSON.parse(facts) as Record<string, unknown>
    return f && typeof f === 'object' && f.loc ? JSON.stringify({ ...f, loc: PLACE_LEFT_OUT }) : facts
  } catch { return '{}' }   // unreadable: nothing in it can be told apart, so none of it goes in
}

/** The plain-text files of My audits that hold what the owner wrote by hand. Scripts and the generated page never go in. */
export const AUDIT_FILES = ['audits.txt', 'place-rules.txt', 'albums.txt', 'ignores.txt', 'album-far-reviewed.csv', 'audit-history.csv']

export interface BackupInfo { app: string; createdAt: number; nsid: string; username: string; withLocation: boolean; settings: Record<string, unknown>; auditsFolder: string | null }
export interface BackupSummary { createdAt: number; app: string; username: string; withLocation: boolean; photos: number; fineMarks: number; edits: number; downloads: number; historyDays: number; auditFiles: number }

const tableExists = (db: Database.Database, t: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)
const columnsOf = (db: Database.Database, t: string): string[] => (db.prepare(`PRAGMA table_info("${t}")`).all() as { name: string }[]).map(c => c.name)

/** The hand-written My audits files, read from the folder the page really lives in. Text only, each under 8 MB. */
export function readAuditFiles(folder: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!folder) return out
  for (const name of AUDIT_FILES) {
    const f = join(folder, name)
    try {
      if (!existsSync(f) || !statSync(f).isFile() || statSync(f).size > MAX_AUDIT_FILE) continue
      const text = readFileSync(f, 'utf8')
      if (!text.includes('\0')) out[name] = text
    } catch { /* unreadable: left out */ }
  }
  return out
}

/** Writes a backup file. It's written beside the target under a hidden name and renamed when complete, so a failure never leaves half a backup. */
export async function writeBackup(db: Database.Database, target: string, info: BackupInfo): Promise<{ path: string; photos: number }> {
  if (!isNsid(info.nsid)) throw new Error('Not signed in')
  const partial = join(dirname(target), `.${basename(target)}.partial-${Date.now()}`)
  const gz = createGzip()
  const out = createWriteStream(partial, { mode: 0o600 })
  gz.pipe(out)
  const done = new Promise<void>((resolve, reject) => { out.on('finish', () => resolve()); out.on('error', reject); gz.on('error', reject) })
  const write = async (s: string): Promise<void> => { if (!gz.write(s)) await new Promise<void>(r => gz.once('drain', () => r())) }
  let photos = 0
  try {
    const head = { format: BACKUP_FORMAT, version: BACKUP_VERSION, app: info.app, createdAt: info.createdAt, account: { nsid: info.nsid, username: info.username }, withLocation: info.withLocation, settings: info.settings, audits: { files: readAuditFiles(info.auditsFolder) } }
    await write(JSON.stringify(head).slice(0, -1) + ',"tables":{')
    let first = true
    for (const t of BACKUP_TABLES) {
      if (!tableExists(db, t)) continue
      const cols = columnsOf(db, t)
      await write(`${first ? '' : ','}${JSON.stringify(t)}:{"columns":${JSON.stringify(cols)},"rows":[`)
      first = false
      let n = 0, chunk: string[] = []
      for (const row of db.prepare(`SELECT * FROM "${t}"`).raw().iterate() as Iterable<unknown[]>) {
        const clean = row.map((v, i) => {
          const c = cols[i]
          if (PICTURE_LINK_COLUMNS.has(c)) return ''
          if (!info.withLocation && t === 'photo_meta' && COORDINATE_COLUMNS.has(c)) return null
          if (!info.withLocation && (t === 'health_fix' || t === 'health_fix_state') && typeof v === 'string') return v.replace(COORDINATE_TEXT, PLACE_LEFT_OUT)
          if (!info.withLocation && t === 'health_seen' && c === 'facts') return noteWithoutPlace(String(v))
          return typeof v === 'bigint' ? Number(v) : Buffer.isBuffer(v) ? null : v
        })
        chunk.push(JSON.stringify(clean))
        n++
        if (chunk.length >= 2000) { await write((n > chunk.length ? ',' : '') + chunk.join(',')); chunk = [] }
      }
      if (chunk.length) await write((n > chunk.length ? ',' : '') + chunk.join(','))
      if (t === 'photo_meta') photos = n
      await write(']}')
    }
    await write('}}')
    gz.end()
    await done
    renameSync(partial, target)
    return { path: target, photos }
  } catch (err) {
    gz.destroy(); out.destroy()
    try { rmSync(partial, { force: true }) } catch { /* nothing more to do */ }
    throw err
  }
}

interface BackupTable { columns: string[]; rows: unknown[][] }
export interface Backup { format: string; version: number; app: string; createdAt: number; account: { nsid: string; username: string }; withLocation: boolean; settings: Record<string, unknown>; audits: { files: Record<string, string> }; tables: Record<string, BackupTable> }

/** Reads and checks a backup file. Throws, in words for the person, when it isn't a FlickrFetch backup or is damaged. */
export function readBackup(path: string): Backup {
  const size = statSync(path).size
  if (size > MAX_FILE_BYTES) throw new Error('This file is too big to be a FlickrFetch backup.')
  let data: unknown
  let text: string
  try { text = gunzipSync(readFileSync(path), { maxOutputLength: MAX_JSON_BYTES }).toString('utf8') } catch (err) {
    if (err instanceof RangeError || (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' || (err as { code?: string }).code === 'ERR_STRING_TOO_LONG') throw new Error('This backup is too big for FlickrFetch to restore.')
    throw new Error('This isn\'t a FlickrFetch backup, or it\'s damaged. Choose another file.')
  }
  try { data = JSON.parse(text) } catch { throw new Error('This isn\'t a FlickrFetch backup, or it\'s damaged. Choose another file.') }
  const b = data as Partial<Backup>
  if (!b || b.format !== BACKUP_FORMAT || typeof b.version !== 'number') throw new Error('This isn\'t a FlickrFetch backup.')
  if (b.version > BACKUP_VERSION) throw new Error('This backup was made by a newer FlickrFetch. Update FlickrFetch, then restore it.')
  if (!b.account || !isNsid(b.account.nsid) || typeof b.tables !== 'object' || b.tables === null) throw new Error('This backup is damaged.')
  for (const [t, v] of Object.entries(b.tables)) {
    if (!(BACKUP_TABLES as readonly string[]).includes(t)) continue
    if (!v || !Array.isArray(v.columns) || !Array.isArray(v.rows) || !v.columns.every(c => typeof c === 'string' && /^[a-z_][a-z0-9_]*$/.test(c))) throw new Error('This backup is damaged.')
  }
  return b as Backup
}

const rowsOf = (b: Backup, t: string): unknown[][] => b.tables[t]?.rows ?? []
const countWhere = (b: Backup, t: string, col: string, ok: (v: unknown) => boolean): number => {
  const tb = b.tables[t]; if (!tb) return 0
  const i = tb.columns.indexOf(col); if (i < 0) return tb.rows.length
  return tb.rows.filter(r => ok(r[i])).length
}

export function summarize(b: Backup): BackupSummary {
  return {
    createdAt: b.createdAt, app: b.app, username: String(b.account.username ?? ''), withLocation: !!b.withLocation,
    photos: rowsOf(b, 'photo_meta').length, fineMarks: rowsOf(b, 'fine_reason').length,
    edits: rowsOf(b, 'tag_edit_run').length + countWhere(b, 'text_edit', 'status', v => v === 'saved'),
    downloads: rowsOf(b, 'photo_download_record').length, historyDays: rowsOf(b, 'history_day').length,
    auditFiles: Object.keys(b.audits?.files ?? {}).filter(n => AUDIT_FILES.includes(n)).length,
  }
}

/** What is on this Mac now, counted the same way, for the restore box's side-by-side. */
export function summarizeCurrent(db: Database.Database): Omit<BackupSummary, 'createdAt' | 'app' | 'username' | 'withLocation' | 'auditFiles'> {
  const n = (t: string, where = ''): number => (tableExists(db, t) ? (db.prepare(`SELECT COUNT(*) AS n FROM "${t}" ${where}`).get() as { n: number }).n : 0)
  return { photos: n('photo_meta'), fineMarks: n('fine_reason'), edits: n('tag_edit_run') + n('text_edit', "WHERE status = 'saved'"), downloads: n('photo_download_record'), historyDays: n('history_day') }
}

const cell = (v: unknown): string | number | null => (v === null || v === undefined ? null : typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'string' ? v : null)

/** Replaces this account's data with the backup's. The tables must already exist (the caller makes them with the app's own definitions);
 *  only columns the app's table has are filled. Tag edits that were going or paused come back stopped, so nothing resumes onto Flickr. */
export function restoreTables(db: Database.Database, b: Backup, signedIn: string): { tables: number; skipped: string[] } {
  if (b.account.nsid !== signedIn) throw new Error('This backup belongs to another Flickr account, so it can\'t be restored here.')
  const skipped: string[] = []
  let tables = 0
  db.transaction(() => {
    for (const t of BACKUP_TABLES) {
      if (!tableExists(db, t)) { if (b.tables[t]) skipped.push(t); continue }
      db.prepare(`DELETE FROM "${t}"`).run()
      const tb = b.tables[t]
      if (!tb) continue
      const have = new Set(columnsOf(db, t))
      const use = tb.columns.map((c, i) => ({ c, i })).filter(x => have.has(x.c))
      if (!use.length) continue
      const ins = db.prepare(`INSERT OR REPLACE INTO "${t}" (${use.map(x => `"${x.c}"`).join(', ')}) VALUES (${use.map(() => '?').join(', ')})`)
      for (const row of tb.rows) if (Array.isArray(row)) ins.run(...use.map(x => cell(row[x.i])))
      tables++
    }
    if (tableExists(db, 'kept_photo')) db.prepare('DELETE FROM kept_photo WHERE owner NOT IN (SELECT nsid FROM kept_person)').run()
    // Their photos are read again: the list keeps its last refreshed time, marked as needing a refresh, so the tab refreshes itself on opening (code review)
    if (tableExists(db, 'kept_person')) db.prepare('UPDATE kept_person SET refreshed_at = MIN(COALESCE(refreshed_at, 1), ?)').run(Date.now() - 2 * 86400000)
    // An edit that wasn't finished is over: left as it was it would hold every new one (Vera, 3.44 rule 9)
    if (tableExists(db, 'tag_edit_run')) db.prepare(`UPDATE tag_edit_run SET state = 'done', message = ?${columnsOf(db, 'tag_edit_run').includes('seen') ? ', seen = 1' : ''} WHERE state IN ('running', 'paused', 'undoing', 'stopped')`).run(RESTORED)
    // A removal of someone else's tags has no list after a restore: run numbers start over, so an old list must never meet a restored run (Vera, 3.41 H4)
    if (tableExists(db, 'tag_edit_theirs')) db.prepare('DELETE FROM tag_edit_theirs').run()
    // The same for fixes of many titles: they name saves by number, and those numbers are now the backup's (Vera, 3.42 rule 21). Each photo's own Undo comes back
    // And the queue of edits that waited: they were approved for what was here before (rule 15)
    for (const t of ['title_batch_row', 'title_batch', 'edit_line', 'edit_line_title', 'tag_edit_queue', 'tag_edit_pair']) if (tableExists(db, t)) db.prepare(`DELETE FROM "${t}"`).run()
    // So History can say why older groups of titles aren't in its list (Vera, 3.45 rule 32)
    if (tableExists(db, 'tag_index_meta')) db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('backup_restored_at', ?)").run(String(Date.now()))
  })()
  return { tables, skipped }
}

/** The check settings a backup brings back: only ones this version has, of the same kind, and nothing that names a folder (Vera: restoring the
 *  download folder would get around the 3.33 folder check). */
// Settings about how files are named and written are never restored (a crafted backup must not steer where or how files are saved, code review)
const NEVER_RESTORE = /folder|path|window|token|key|secret|naming|filename|metadata|conflict|downloadSize|zip/i
// A nested value comes back only if it has the same shape as this version's: the same keys, each of the same kind
function sameShape(a: unknown, b: unknown, depth = 0): boolean {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) return false
  if (typeof a !== 'object' || a === null) return true
  if (depth > 4) return false
  if (Array.isArray(a)) return (b as unknown[]).every(x => typeof x !== 'object' || x === null)   // lists of plain values only
  const ka = Object.keys(a as object), kb = Object.keys(b as object)
  return kb.every(k => ka.includes(k) && !NEVER_RESTORE.test(k) && sameShape((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth + 1))
}
export function settingsToRestore(current: Record<string, unknown>, backedUp: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!backedUp || typeof backedUp !== 'object') return out
  for (const [k, v] of Object.entries(backedUp)) {
    if (NEVER_RESTORE.test(k)) continue
    if (!(k in current) || !sameShape(current[k], v)) continue
    out[k] = v
  }
  return out
}

/** My audits rule files go into a new folder beside the live one, never over it, and never a script. Returns the folder, or null with none. */
export function restoreAuditFiles(parent: string, files: Record<string, string> | undefined, now = new Date()): string | null {
  const names = Object.keys(files ?? {}).filter(n => AUDIT_FILES.includes(n) && typeof files![n] === 'string' && files![n].length <= MAX_AUDIT_FILE)
  if (!names.length) return null
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  let folder = join(parent, `my-audits (restored ${day})`)
  for (let n = 2; existsSync(folder); n++) folder = join(parent, `my-audits (restored ${day}, ${n})`)
  mkdirSync(folder, { recursive: true })
  for (const n of names) writeFileSync(join(folder, n), files![n], { mode: 0o644 })
  return folder
}
