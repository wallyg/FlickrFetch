import Database from 'better-sqlite3'
import { app } from 'electron'
import { accountDbFile } from './accountDb'
import type { BatchLogEntry, PhotoDownloadRecord, DiscoverDownloadRecord, DownloadedSize } from '../shared/types'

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
      (created_at, source, source_type, total, downloaded, skipped_collision, failed, status)
    VALUES
      (@createdAt, @source, @sourceType, @total, @downloaded, @skippedCollision, @failed, @status)
  `)
  const insertFailure = db.prepare(
    'INSERT INTO batch_log_failures (batch_log_id, photo_id, title) VALUES (?, ?, ?)'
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
    })
    const batchId = result.lastInsertRowid as number
    for (const f of entry.failedPhotos ?? []) {
      insertFailure.run(batchId, f.id, f.title)
    }
    return batchId
  })
  return transaction() as number
}

export function writePhotoRecord(photoId: string, flickrLastUpdate: number, title = '', thumbnailUrl = '', size?: DownloadedSize): void {
  if (!db) return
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
      size_limited = CASE WHEN excluded.size_label = 'Original' THEN excluded.size_limited ELSE MAX(photo_download_record.size_limited, excluded.size_limited) END
  `).run({ photoId, now: Date.now(), flickrLastUpdate, title, thumbnailUrl, sizeLabel: size?.label ?? '', sizeWidth: size?.width ?? 0, sizeHeight: size?.height ?? 0, sizeLimited: size?.limited ? 1 : 0 })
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
}

export function deletePhotoRecords(photoIds: string[]): void {
  if (!db || photoIds.length === 0) return
  for (let i = 0; i < photoIds.length; i += ID_CHUNK) {
    const chunk = photoIds.slice(i, i + ID_CHUNK)
    db.prepare(`DELETE FROM photo_download_record WHERE photo_id IN (${chunk.map(() => '?').join(',')})`).run(...chunk)
  }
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
}

export function getBatchLog(limit = 200): BatchLogEntry[] {
  if (!db) return []
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000
  db.prepare('DELETE FROM batch_log WHERE created_at < ?').run(cutoff)
  removeOrphanFailures(db)
  const rows = db.prepare('SELECT * FROM batch_log ORDER BY created_at DESC LIMIT ?').all(limit) as Record<string, unknown>[]
  const failureRows = db.prepare(
    'SELECT batch_log_id, photo_id, title FROM batch_log_failures WHERE batch_log_id IN (SELECT id FROM batch_log ORDER BY created_at DESC LIMIT ?)'
  ).all(limit) as { batch_log_id: number; photo_id: string; title: string }[]
  const failuresByBatch = new Map<number, { id: string; title: string }[]>()
  for (const f of failureRows) {
    const arr = failuresByBatch.get(f.batch_log_id) ?? []
    arr.push({ id: f.photo_id, title: f.title })
    failuresByBatch.set(f.batch_log_id, arr)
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
