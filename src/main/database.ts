import Database from 'better-sqlite3'
import { app } from 'electron'
import { basename, dirname } from 'node:path'
import { accountDbFile } from './accountDb'
import type { BatchLogEntry, PhotoDownloadRecord, DiscoverDownloadRecord, DownloadedSize, AlreadyDownloaded, FailedPhoto } from '../shared/types'
import { recordGone } from './libraryHistory'
import { logError } from './logSafe'

let db: Database.Database | null = null

// Lets other main-process modules (the tag index) use the same open database.
export function getDb(): Database.Database | null {
  return db
}

// Goes up each time a database is opened, so a cached answer worked out from another account's data is never reused
let generation = 0
export const dbGeneration = (): number => generation

// Modules that keep an answer worked out from the database register here, so none of it is reused once a different account's database is open
const onChange: (() => void)[] = []
export function onDatabaseChange(forget: () => void): void { onChange.push(forget) }
const forgetAll = (): void => { for (const f of onChange) f() }

// Opens the database that belongs to this Flickr account (see accountDb.ts); a database that was open (another account) is closed first
export function openDatabase(nsid: string): void {
  closeDatabase()
  const dbPath = accountDbFile(app.getPath('userData'), nsid)
  generation++
  forgetAll()
  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')

  db.exec(`
    CREATE TABLE IF NOT EXISTS batch_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at INTEGER NOT NULL,
      source TEXT NOT NULL,
      source_type TEXT NOT NULL,
      total INTEGER NOT NULL DEFAULT 0,
      downloaded INTEGER NOT NULL DEFAULT 0,
      skipped_collision INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'complete'
    );

    CREATE TABLE IF NOT EXISTS photo_download_record (
      photo_id TEXT PRIMARY KEY,
      last_downloaded_at INTEGER NOT NULL,
      flickr_last_update INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '',
      thumbnail_url TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS discover_download_record (
      photo_id TEXT PRIMARY KEY,
      last_downloaded_at INTEGER NOT NULL,
      flickr_last_update INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '',
      thumbnail_url TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS batch_log_failures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_log_id INTEGER NOT NULL,
      photo_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT ''
    );

    -- Where each download was saved (#437): history, not where the file is now. One row per place, so a photo saved in two
    -- album folders has two rows. Downloads from before 3.26 have none and show as "downloaded before".
    CREATE TABLE IF NOT EXISTS download_place (
      photo_id TEXT NOT NULL,
      folder TEXT NOT NULL,
      file_name TEXT NOT NULL,
      saved_at INTEGER NOT NULL,
      PRIMARY KEY (photo_id, folder, file_name)
    );
    CREATE INDEX IF NOT EXISTS idx_download_place_photo ON download_place (photo_id);
    CREATE INDEX IF NOT EXISTS idx_download_place_name ON download_place (folder, file_name COLLATE NOCASE);
  `)

  // Migration: add columns to existing installs
  const cols = (db.prepare("PRAGMA table_info(photo_download_record)").all() as Array<{ name: string }>).map(r => r.name)
  if (!cols.includes('title')) db.exec("ALTER TABLE photo_download_record ADD COLUMN title TEXT NOT NULL DEFAULT ''")
  if (!cols.includes('thumbnail_url')) db.exec("ALTER TABLE photo_download_record ADD COLUMN thumbnail_url TEXT NOT NULL DEFAULT ''")
  // 3.6: the size each photo came down at ('' = recorded before sizes were kept)
  if (!cols.includes('size_label')) db.exec("ALTER TABLE photo_download_record ADD COLUMN size_label TEXT NOT NULL DEFAULT ''")
  if (!cols.includes('size_width')) db.exec('ALTER TABLE photo_download_record ADD COLUMN size_width INTEGER NOT NULL DEFAULT 0')
  if (!cols.includes('size_height')) db.exec('ALTER TABLE photo_download_record ADD COLUMN size_height INTEGER NOT NULL DEFAULT 0')
  if (!cols.includes('size_limited')) db.exec('ALTER TABLE photo_download_record ADD COLUMN size_limited INTEGER NOT NULL DEFAULT 0')
  const discoverCols = (db.prepare("PRAGMA table_info(discover_download_record)").all() as Array<{ name: string }>).map(r => r.name)
  // 3.28: a canceled download says how many weren't tried, and a download says how many videos it left out and why (#473)
  const logCols = (db.prepare('PRAGMA table_info(batch_log)').all() as Array<{ name: string }>).map(r => r.name)
  if (!logCols.includes('not_tried')) db.exec('ALTER TABLE batch_log ADD COLUMN not_tried INTEGER NOT NULL DEFAULT -1')   // -1 = not recorded
  if (!logCols.includes('videos_left')) db.exec('ALTER TABLE batch_log ADD COLUMN videos_left INTEGER NOT NULL DEFAULT 0')
  if (!logCols.includes('videos_how')) db.exec("ALTER TABLE batch_log ADD COLUMN videos_how TEXT NOT NULL DEFAULT ''")
  if (!logCols.includes('videos_not_saved')) db.exec('ALTER TABLE batch_log ADD COLUMN videos_not_saved INTEGER NOT NULL DEFAULT 0')   // of those sent to the save window
  // 3.46: photos left out because the copy in the folder is larger, and why a download couldn't start or kept nothing (#350, #809)
  if (!logCols.includes('kept_larger')) db.exec('ALTER TABLE batch_log ADD COLUMN kept_larger INTEGER NOT NULL DEFAULT 0')
  if (!logCols.includes('unavailable')) db.exec('ALTER TABLE batch_log ADD COLUMN unavailable INTEGER NOT NULL DEFAULT 0')
  if (!logCols.includes('problem')) db.exec("ALTER TABLE batch_log ADD COLUMN problem TEXT NOT NULL DEFAULT ''")
  const failureCols = (db.prepare('PRAGMA table_info(batch_log_failures)').all() as Array<{ name: string }>).map(r => r.name)
  if (!failureCols.includes('reason')) db.exec("ALTER TABLE batch_log_failures ADD COLUMN reason TEXT NOT NULL DEFAULT ''")
  if (!failureCols.includes('gone')) db.exec('ALTER TABLE batch_log_failures ADD COLUMN gone INTEGER NOT NULL DEFAULT 0')   // 1 = no longer on Flickr (#425)
  if (!discoverCols.includes('source')) db.exec("ALTER TABLE discover_download_record ADD COLUMN source TEXT NOT NULL DEFAULT ''")
  // Failed-photo rows whose log entry is gone (left by earlier versions when the history was cleared)
  removeOrphanFailures(db)
}

// The titles of photos that failed belong to a log entry; once that entry is gone they go too
function removeOrphanFailures(d: Database.Database): void {
  d.prepare('DELETE FROM batch_log_failures WHERE batch_log_id NOT IN (SELECT id FROM batch_log)').run()
}

export function closeDatabase(): void {
  db?.close()
  db = null
  forgetAll()
}

export function writeBatchLog(entry: Omit<BatchLogEntry, 'id'>): number {
  if (!db) return -1
  const insertLog = db.prepare(`
    INSERT INTO batch_log
      (created_at, source, source_type, total, downloaded, skipped_collision, failed, status, not_tried, videos_left, videos_how, videos_not_saved, kept_larger, unavailable, problem)
    VALUES
      (@createdAt, @source, @sourceType, @total, @downloaded, @skippedCollision, @failed, @status, @notTried, @videosLeft, @videosHow, @videosNotSaved, @keptLarger, @unavailable, @problem)
  `)
  const insertFailure = db.prepare(
    'INSERT INTO batch_log_failures (batch_log_id, photo_id, title, reason, gone) VALUES (?, ?, ?, ?, ?)'
  )
  const transaction = db.transaction(() => {
    const result = insertLog.run({
      createdAt: entry.createdAt,
      source: entry.source,
      sourceType: entry.sourceType,
      total: entry.total,
      downloaded: entry.downloaded,
      skippedCollision: entry.skippedCollision,
      failed: entry.failed,
      status: entry.status,
      notTried: entry.notTried ?? -1,
      keptLarger: entry.keptLarger ?? 0,
      unavailable: entry.unavailable ?? 0,
      problem: entry.problem ?? '',
      videosLeft: entry.videosLeft ?? 0,
      videosHow: entry.videosLeft ? (entry.videosHow ?? '') : '',
      videosNotSaved: entry.videosLeft && entry.videosHow === 'separately' ? Math.min(entry.videosNotSaved ?? 0, entry.videosLeft) : 0,
    })
    const batchId = result.lastInsertRowid as number
    for (const f of entry.failedPhotos ?? []) {
      insertFailure.run(batchId, f.id, f.title, f.reason ?? '', 0)
    }
    for (const f of entry.gonePhotos ?? []) insertFailure.run(batchId, f.id, f.title, f.reason ?? '', 1)
    return batchId
  })
  return transaction() as number
}

export function writePhotoRecord(photoId: string, flickrLastUpdate: number, title = '', thumbnailUrl = '', size?: DownloadedSize, savedTo?: string): void {
  if (!db) return
  if (savedTo) {
    db.prepare('INSERT INTO download_place (photo_id, folder, file_name, saved_at) VALUES (?, ?, ?, ?) ON CONFLICT(photo_id, folder, file_name) DO UPDATE SET saved_at = excluded.saved_at')
      .run(photoId, dirname(savedTo), basename(savedTo), Date.now())
  }
  db.prepare(`
    INSERT INTO photo_download_record (photo_id, last_downloaded_at, flickr_last_update, title, thumbnail_url, size_label, size_width, size_height, size_limited)
    VALUES (@photoId, @now, @flickrLastUpdate, @title, @thumbnailUrl, @sizeLabel, @sizeWidth, @sizeHeight, @sizeLimited)
    ON CONFLICT(photo_id) DO UPDATE SET
      last_downloaded_at = excluded.last_downloaded_at,
      flickr_last_update = excluded.flickr_last_update,
      title = excluded.title,
      thumbnail_url = excluded.thumbnail_url,
      size_label = excluded.size_label,
      size_width = excluded.size_width,
      size_height = excluded.size_height,
      -- Only a full Original clears the "smaller" mark: downloading the photo again at a smaller size still leaves the archive without its
      -- original, so it stays on the Backup "smaller" list (third review, 6 Dec)
      -- A video's saved original is full too: saving it after Flickr's copy clears the mark, or the video would show "partly saved" for good (#471)
      size_limited = CASE WHEN excluded.size_label IN ('Original', 'Video Original') THEN excluded.size_limited ELSE MAX(photo_download_record.size_limited, excluded.size_limited) END
  `).run({ photoId, now: Date.now(), flickrLastUpdate, title, thumbnailUrl, sizeLabel: size?.label ?? '', sizeWidth: size?.width ?? 0, sizeHeight: size?.height ?? 0, sizeLimited: size?.limited ? 1 : 0 })
  recordsChanged()
}

/** The photo the newest download record for this folder and file name is about, or null (#350). Several photos can be recorded at one name. */
export function newestRecordAt(folder: string, fileName: string): string | null {
  const row = db?.prepare('SELECT photo_id FROM download_place WHERE folder = ? AND file_name = ? COLLATE NOCASE ORDER BY saved_at DESC LIMIT 1').get(folder, fileName) as { photo_id: string } | undefined
  return row?.photo_id ?? null
}
/** The file names a photo was saved under in a folder, newest first (#350). */
export function namesSavedAs(photoId: string, folder: string): string[] {
  return (db?.prepare('SELECT file_name FROM download_place WHERE photo_id = ? AND folder = ? ORDER BY saved_at DESC').all(photoId, folder) as { file_name: string }[] | undefined ?? []).map(r => r.file_name)
}

// Told when the download records change (a download, a clear or a reset), so the grids redraw their downloaded marks (#474)
let recordsListener: (() => void) | null = null
export function onRecordsChanged(listener: (() => void) | null): void { recordsListener = listener }
function recordsChanged(): void {
  try { recordsListener?.() } catch { /* telling the screens must never break a write */ }
}

function rowToRecord(row: Record<string, unknown>): PhotoDownloadRecord {
  return {
    photoId: row['photo_id'] as string,
    lastDownloadedAt: row['last_downloaded_at'] as number,
    flickrLastUpdate: row['flickr_last_update'] as number,
    title: (row['title'] as string) || '',
    thumbnailUrl: (row['thumbnail_url'] as string) || '',
    sizeLabel: (row['size_label'] as string) || '',
    sizeLimited: row['size_limited'] === 1,
  }
}

export function getPhotoRecord(photoId: string): PhotoDownloadRecord | null {
  if (!db) return null
  const row = db.prepare('SELECT * FROM photo_download_record WHERE photo_id = ?').get(photoId) as Record<string, unknown> | undefined
  if (!row) return null
  return rowToRecord(row)
}

// SQLite allows only so many ? in one statement, so a long list of photo ids is run in chunks
const ID_CHUNK = 500
function inChunks<T>(ids: string[], run: (chunk: string[], marks: string) => T[]): T[] {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += ID_CHUNK) { const chunk = ids.slice(i, i + ID_CHUNK); out.push(...run(chunk, chunk.map(() => '?').join(','))) }
  return out
}

/** Which of these photos were downloaded before, and where they were saved (#437). A photo saved in two folders counts in both;
 *  one downloaded before 3.26 has no place and counts in noPlace. Folders are listed most photos first. */
const hasTable = (t: string): boolean => !!db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)

export function alreadyDownloaded(photoIds: string[]): AlreadyDownloaded {
  const unique = [...new Set(photoIds)]
  const empty: AlreadyDownloaded = { downloaded: 0, ids: [], places: [], noPlace: 0, of: unique.length, videoIds: [], originalIds: [] }
  if (!db || photoIds.length === 0) return empty
  const ids = inChunks(unique, (chunk, marks) => (db!.prepare(`SELECT photo_id FROM photo_download_record WHERE photo_id IN (${marks})`).all(...chunk) as { photo_id: string }[]).map(r => r.photo_id))
  if (ids.length === 0) return empty
  // Videos among them, and those whose original is saved (#453): Save originals asks about those apart from the photos
  const videoIds = hasTable('photo_meta') ? inChunks(ids, (chunk, marks) => (db!.prepare(`SELECT photo_id FROM photo_meta WHERE media = 'video' AND photo_id IN (${marks})`).all(...chunk) as { photo_id: string }[]).map(r => r.photo_id)) : []
  const originalIds = [...savedOriginals(ids)]
  const rows = inChunks(ids, (chunk, marks) => db!.prepare(`SELECT photo_id, folder FROM download_place WHERE photo_id IN (${marks})`).all(...chunk) as { photo_id: string; folder: string }[])
  // Where they went: all of them, and the photos alone (with the videos dealt with apart, the line names the photos' folders only, 3.28 dev check)
  const where = (keep: (id: string) => boolean): { places: { folder: string; count: number }[]; noPlace: number } => {
    const byFolder = new Map<string, Set<string>>()
    const placed = new Set<string>()
    for (const r of rows) {
      if (!keep(r.photo_id)) continue
      placed.add(r.photo_id)
      let set = byFolder.get(r.folder)
      if (!set) { set = new Set(); byFolder.set(r.folder, set) }
      set.add(r.photo_id)
    }
    const places = [...byFolder].map(([folder, set]) => ({ folder, count: set.size })).sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder))
    return { places, noPlace: ids.filter(keep).length - placed.size }
  }
  const all = where(() => true)
  const isVideo = new Set(videoIds)
  const photos = where(id => !isVideo.has(id))
  return { downloaded: ids.length, ids, places: all.places, noPlace: all.noPlace, of: unique.length, videoIds, originalIds, photoPlaces: photos.places, photoNoPlace: photos.noPlace }
}

/** Which of these videos have their original saved (#453): their download record says "Video Original". */
export function savedOriginals(photoIds: string[]): Set<string> {
  if (!db || photoIds.length === 0) return new Set()
  return new Set(inChunks([...new Set(photoIds)], (chunk, marks) => (db!.prepare(`SELECT photo_id FROM photo_download_record WHERE size_label = 'Video Original' AND photo_id IN (${marks})`).all(...chunk) as { photo_id: string }[]).map(r => r.photo_id)))
}

export function getPhotoRecordsBatch(photoIds: string[]): Map<string, PhotoDownloadRecord> {
  const map = new Map<string, PhotoDownloadRecord>()
  if (!db || photoIds.length === 0) return map
  const rows = inChunks(photoIds, (chunk, marks) => db!.prepare(`SELECT * FROM photo_download_record WHERE photo_id IN (${marks})`).all(...chunk) as Record<string, unknown>[])
  for (const row of rows) {
    const rec = rowToRecord(row)
    map.set(rec.photoId, rec)
  }
  return map
}

export interface PhotoRecordQuery {
  title?: string
  photoId?: string
  dateMin?: number  // ms since epoch
  dateMax?: number  // ms since epoch
}

export function searchPhotoRecords(query: PhotoRecordQuery, limit?: number): PhotoDownloadRecord[] {
  if (!db) return []
  const conditions: string[] = []
  const params: Record<string, unknown> = {}

  if (query.photoId) {
    conditions.push('photo_id = @photoId')
    params['photoId'] = query.photoId
  } else if (query.title) {
    conditions.push("title LIKE @title")
    params['title'] = `%${query.title}%`
  }
  if (query.dateMin) { conditions.push('last_downloaded_at >= @dateMin'); params['dateMin'] = query.dateMin }
  if (query.dateMax) { conditions.push('last_downloaded_at <= @dateMax'); params['dateMax'] = query.dateMax }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const limitClause = limit !== undefined ? ` LIMIT ${limit}` : ''
  const rows = db.prepare(`SELECT * FROM photo_download_record ${where} ORDER BY last_downloaded_at DESC${limitClause}`).all(params) as Record<string, unknown>[]
  return rows.map(rowToRecord)
}

export function deletePhotoRecord(photoId: string): void {
  db?.prepare('DELETE FROM photo_download_record WHERE photo_id = ?').run(photoId)
  db?.prepare('DELETE FROM download_place WHERE photo_id = ?').run(photoId)   // a cleared record forgets where it was saved too (code review, 8 Dec)
  recordsChanged()
}

export function deletePhotoRecords(photoIds: string[]): void {
  if (!db || photoIds.length === 0) return
  for (let i = 0; i < photoIds.length; i += ID_CHUNK) {
    const chunk = photoIds.slice(i, i + ID_CHUNK)
    db.prepare(`DELETE FROM photo_download_record WHERE photo_id IN (${chunk.map(() => '?').join(',')})`).run(...chunk)
    db.prepare(`DELETE FROM download_place WHERE photo_id IN (${chunk.map(() => '?').join(',')})`).run(...chunk)
  }
  recordsChanged()
}

export function clearPhotoRecords(beforeMs?: number, afterMs?: number): void {
  if (!db) return
  if (beforeMs !== undefined) {
    db.prepare('DELETE FROM photo_download_record WHERE last_downloaded_at < ?').run(beforeMs)
  } else if (afterMs !== undefined) {
    db.prepare('DELETE FROM photo_download_record WHERE last_downloaded_at > ?').run(afterMs)
  } else {
    db.prepare('DELETE FROM photo_download_record').run()
  }
  db.prepare('DELETE FROM download_place WHERE photo_id NOT IN (SELECT photo_id FROM photo_download_record)').run()
  recordsChanged()
}

export function getBatchLog(limit = 200): BatchLogEntry[] {
  if (!db) return []
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000
  db.prepare('DELETE FROM batch_log WHERE created_at < ?').run(cutoff)
  removeOrphanFailures(db)
  const rows = db.prepare('SELECT * FROM batch_log ORDER BY created_at DESC LIMIT ?').all(limit) as Record<string, unknown>[]
  const failureRows = db.prepare(
    'SELECT batch_log_id, photo_id, title, reason, gone FROM batch_log_failures WHERE batch_log_id IN (SELECT id FROM batch_log ORDER BY created_at DESC LIMIT ?)'
  ).all(limit) as { batch_log_id: number; photo_id: string; title: string; reason: string; gone: number }[]
  const failuresByBatch = new Map<number, FailedPhoto[]>()
  const goneByBatch = new Map<number, FailedPhoto[]>()
  for (const f of failureRows) {
    const map = f.gone ? goneByBatch : failuresByBatch
    const arr = map.get(f.batch_log_id) ?? []
    arr.push({ id: f.photo_id, title: f.title, reason: f.reason || undefined })
    map.set(f.batch_log_id, arr)
  }
  return rows.map(row => ({
    id: row['id'] as number,
    createdAt: row['created_at'] as number,
    source: row['source'] as string,
    sourceType: row['source_type'] as BatchLogEntry['sourceType'],
    total: row['total'] as number,
    downloaded: row['downloaded'] as number,
    skippedCollision: row['skipped_collision'] as number,
    failed: row['failed'] as number,
    status: row['status'] as BatchLogEntry['status'],
    failedPhotos: failuresByBatch.get(row['id'] as number),
    gonePhotos: goneByBatch.get(row['id'] as number),
    notTried: typeof row['not_tried'] === 'number' && row['not_tried'] >= 0 ? row['not_tried'] : undefined,
    videosLeft: (row['videos_left'] as number) || undefined,
    videosHow: row['videos_how'] === 'skipped' || row['videos_how'] === 'separately' ? row['videos_how'] : undefined,
    videosNotSaved: (row['videos_not_saved'] as number) || undefined,
    unavailable: (row['unavailable'] as number) || undefined,
    keptLarger: (row['kept_larger'] as number) || undefined,
    problem: (row['problem'] as string) || undefined,
  }))
}

export function clearBatchLog(): void {
  db?.prepare('DELETE FROM batch_log').run()
  db?.prepare('DELETE FROM batch_log_failures').run()
}

// Everything: the batch list and the record of every downloaded photo (not behind any button now; the Photos tab clears records by date)
export function clearAllHistory(): void {
  db?.prepare('DELETE FROM batch_log').run()
  db?.prepare('DELETE FROM batch_log_failures').run()
  db?.prepare('DELETE FROM photo_download_record').run()
  db?.prepare('DELETE FROM discover_download_record').run()
}

// ── Discover download records (kept separate from your own photo records) ──────

function rowToDiscoverRecord(row: Record<string, unknown>): DiscoverDownloadRecord {
  return {
    ...rowToRecord(row),
    source: (row['source'] as string) || '',
  }
}

export function writeDiscoverRecord(photoId: string, flickrLastUpdate: number, title = '', thumbnailUrl = '', source = ''): void {
  if (!db) return
  db.prepare(`
    INSERT INTO discover_download_record (photo_id, last_downloaded_at, flickr_last_update, title, thumbnail_url, source)
    VALUES (@photoId, @now, @flickrLastUpdate, @title, @thumbnailUrl, @source)
    ON CONFLICT(photo_id) DO UPDATE SET
      last_downloaded_at = excluded.last_downloaded_at,
      flickr_last_update = excluded.flickr_last_update,
      title = excluded.title,
      thumbnail_url = excluded.thumbnail_url,
      source = excluded.source
  `).run({ photoId, now: Date.now(), flickrLastUpdate, title, thumbnailUrl, source })
}

export function getDiscoverRecordsBatch(photoIds: string[]): Map<string, DiscoverDownloadRecord> {
  const map = new Map<string, DiscoverDownloadRecord>()
  if (!db || photoIds.length === 0) return map
  const rows = inChunks(photoIds, (chunk, marks) => db!.prepare(`SELECT * FROM discover_download_record WHERE photo_id IN (${marks})`).all(...chunk) as Record<string, unknown>[])
  for (const row of rows) {
    const rec = rowToDiscoverRecord(row)
    map.set(rec.photoId, rec)
  }
  return map
}

export function searchDiscoverRecords(query: PhotoRecordQuery, limit?: number): DiscoverDownloadRecord[] {
  if (!db) return []
  const conditions: string[] = []
  const params: Record<string, unknown> = {}
  if (query.photoId) {
    conditions.push('photo_id = @photoId')
    params['photoId'] = query.photoId
  } else if (query.title) {
    conditions.push('title LIKE @title')
    params['title'] = `%${query.title}%`
  }
  if (query.dateMin) { conditions.push('last_downloaded_at >= @dateMin'); params['dateMin'] = query.dateMin }
  if (query.dateMax) { conditions.push('last_downloaded_at <= @dateMax'); params['dateMax'] = query.dateMax }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const limitClause = limit !== undefined ? ` LIMIT ${limit}` : ''
  const rows = db.prepare(`SELECT * FROM discover_download_record ${where} ORDER BY last_downloaded_at DESC${limitClause}`).all(params) as Record<string, unknown>[]
  return rows.map(rowToDiscoverRecord)
}

export function deleteDiscoverRecord(photoId: string): void {
  db?.prepare('DELETE FROM discover_download_record WHERE photo_id = ?').run(photoId)
}

export function deleteDiscoverRecords(photoIds: string[]): void {
  if (!db || photoIds.length === 0) return
  for (let i = 0; i < photoIds.length; i += ID_CHUNK) {
    const chunk = photoIds.slice(i, i + ID_CHUNK)
    db.prepare(`DELETE FROM discover_download_record WHERE photo_id IN (${chunk.map(() => '?').join(',')})`).run(...chunk)
  }
}

export function clearDiscoverRecords(beforeMs?: number, afterMs?: number): void {
  if (!db) return
  if (beforeMs !== undefined) {
    db.prepare('DELETE FROM discover_download_record WHERE last_downloaded_at < ?').run(beforeMs)
  } else if (afterMs !== undefined) {
    db.prepare('DELETE FROM discover_download_record WHERE last_downloaded_at > ?').run(afterMs)
  } else {
    db.prepare('DELETE FROM discover_download_record').run()
  }
}

/** Takes photos confirmed deleted from Flickr off the library list (agreed 8 Dec, #425): the same rows a Rebuild drops for a photo it no longer
 *  sees, plus its album places, video details and raw tags. Only your own photos are on the list, so another person's is left alone. The
 *  download record stays: it's the history of what you saved. Returns the ids taken off. */
export function forgetGonePhotos(ids: readonly string[], how: 'download' | 'sweep' = 'download'): string[] {
  if (!db || ids.length === 0) return []
  const d = db
  const has = (t: string): boolean => !!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)
  if (!has('photo_meta')) return []
  const mine = ids.filter(id => d.prepare('SELECT 1 FROM photo_meta WHERE photo_id = ?').get(id))
  if (mine.length === 0) return []
  const tables = ['tag_photo', 'photo_meta', 'tag_indexed_photo', 'album_photo', 'video_detail', 'photo_raw'].filter(has)
  // What they were goes into the library history first (#579, #581); a problem there never stops them being taken off
  try { recordGone(d, mine, how) } catch (err) { logError('Library history: noting removed photos failed', err) }
  d.transaction(() => {
    for (const id of mine) for (const t of tables) d.prepare(`DELETE FROM ${t} WHERE photo_id = ?`).run(id)
    if (has('tag_names')) {   // tag counts as a Rebuild leaves them
      d.exec('UPDATE tag_names SET photo_count = (SELECT COUNT(*) FROM tag_photo WHERE tag_photo.tag_id = tag_names.id)')
      d.exec('DELETE FROM tag_names WHERE photo_count = 0')
      if (has('tag_raw')) d.exec('DELETE FROM tag_raw WHERE tag_id NOT IN (SELECT id FROM tag_names)')
    }
  })()
  return mine
}
