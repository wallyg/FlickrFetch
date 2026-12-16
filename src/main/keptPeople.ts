import { ipcMain, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb, dbGeneration } from './database'
import { flickrCall } from './tagIndex'
import { loadToken } from './auth'
import type { KeptPerson, KeptProgress } from '../shared/types'
import { logError } from './logSafe'
import { isNsid, isFlickrPicture } from '../shared/nsid'

// Keep someone else's photos in FlickrFetch (#414). For a person you choose, FlickrFetch keeps the list of their photos your account may see
// (public, and the friends and family ones they share with you), so their On This Day and Timeline (#415) are instant. Rules from the 3.32
// data and security reviews (#547):
//   - The whole stream is read with people.getPhotos, 500 a page (search stops near 4,000), with location in the same request.
//   - The lists live in two tables of their own in the signed-in account's database file, never in your library tables, settings or the page's
//     storage, so your exports, Health Check and backups never see them, and another account never does.
//   - Each refresh re-reads everything and replaces the person's rows only after every page came back: a photo made private, or deleted, is gone.
//   - Nothing about a kept person goes in the logs (no names, IDs, titles, places or picture addresses).
//   - Stop keeping deletes the person's rows in one step. Sign out closes the database, and a refresh checks the account before it writes.
//   - Only picture addresses are kept, never picture files.

export const KEPT_PAGE = 500
export const KEPT_MAX_PAGES = 400        // 200,000 photos; past that the refresh stops rather than run for an hour
export const KEPT_AUTO_EVERY_MS = 24 * 60 * 60 * 1000   // Update re-reads a kept person at most once a day (Dana: a large stream is ~4% of the hourly allowance)
const EXTRAS = 'url_q,url_m,date_taken,date_upload,last_update,media,ispublic,isfriend,isfamily,geo,tags,license'

export function keptTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kept_person (
      nsid TEXT PRIMARY KEY,
      username TEXT NOT NULL DEFAULT '',
      realname TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      added_at INTEGER NOT NULL,
      refreshed_at INTEGER,
      photo_count INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS kept_photo (
      owner TEXT NOT NULL,
      photo_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      date_taken TEXT NOT NULL DEFAULT '',
      date_upload INTEGER,
      last_update INTEGER,
      ispublic INTEGER, isfriend INTEGER, isfamily INTEGER,
      latitude REAL, longitude REAL, geo_accuracy INTEGER NOT NULL DEFAULT 0,
      media TEXT NOT NULL DEFAULT 'photo',
      thumb_url TEXT NOT NULL DEFAULT '',
      medium_url TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '',
      license TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (owner, photo_id)
    ) WITHOUT ROWID;
  `)
}

// A stopped or refreshed list doesn't linger in the file's free pages (Vera). Turned on only while a list is written or forgotten, so the
// rest of the account's deletes (tag index rebuilds, history clean-up) don't pay for it (3.32 code review)
function wipingDeletes(db: Database.Database, work: () => void): void {
  const before = Number(db.pragma('secure_delete', { simple: true }))
  db.pragma('secure_delete = ON')
  try { work() } finally { db.pragma(`secure_delete = ${before ? 'ON' : 'OFF'}`) }
  emptyJournal(db)
}

// The database's side journal (the -wal file) keeps copies of changed pages until it is folded back in. After a list is replaced or removed,
// fold it in and empty it, so removed rows don't linger there (#556). Skipped quietly when another reader holds it; the next one empties it.
function emptyJournal(db: Database.Database): void {
  try { db.pragma('wal_checkpoint(TRUNCATE)') } catch { /* busy: the next write's checkpoint does it */ }
}

export interface KeptRow {
  photo_id: string; title: string; date_taken: string; date_upload: number | null; last_update: number | null
  ispublic: number | null; isfriend: number | null; isfamily: number | null
  latitude: number | null; longitude: number | null; geo_accuracy: number; media: string; thumb_url: string; medium_url: string; tags: string; license: string
}

/** One photo record from Flickr as a kept row. A missing location stays missing (it clears the stored one on refresh). */
export function keptRowFrom(p: Record<string, unknown>): KeptRow | null {
  const id = String(p.id ?? '')
  if (!/^\d+$/.test(id)) return null
  const num = (v: unknown): number | null => (v === undefined || v === null || v === '' ? null : Number(v))
  const lat = num(p.latitude), lon = num(p.longitude)
  const located = lat !== null && lon !== null && !(lat === 0 && lon === 0)
  return {
    photo_id: id,
    title: String(p.title ?? ''),
    date_taken: String(p.datetaken ?? ''),
    date_upload: num(p.dateupload),
    last_update: num(p.lastupdate),
    ispublic: num(p.ispublic), isfriend: num(p.isfriend), isfamily: num(p.isfamily),
    latitude: located ? lat : null, longitude: located ? lon : null, geo_accuracy: located ? Number(p.accuracy ?? 0) || 0 : 0,
    media: p.media === 'video' ? 'video' : 'photo',
    thumb_url: String(p.url_q ?? ''), medium_url: String(p.url_m ?? ''),
    tags: String(p.tags ?? ''), license: String(p.license ?? ''),
  }
}

function requireDb(): Database.Database {
  const db = getDb()
  if (!db) throw new Error('Not signed in')
  keptTables(db)
  return db
}

export function listKept(db: Database.Database): KeptPerson[] {
  keptTables(db)
  return (db.prepare('SELECT nsid, username, realname, avatar_url, added_at, refreshed_at, photo_count, failed FROM kept_person ORDER BY lower(coalesce(nullif(realname, \'\'), username))').all() as
    { nsid: string; username: string; realname: string; avatar_url: string; added_at: number; refreshed_at: number | null; photo_count: number; failed: number }[])
    .map(r => ({ nsid: r.nsid, username: r.username, realname: r.realname, avatarUrl: r.avatar_url, addedAt: r.added_at, refreshedAt: r.refreshed_at, photoCount: r.photo_count, failed: r.failed === 1, reading: running.has(r.nsid) }))   // reading: so a tab never says "Reading…" when nothing is (a read cut short, or the app quit mid-read)
}

export function isKept(db: Database.Database, nsid: string): boolean {
  keptTables(db)
  return db.prepare('SELECT 1 FROM kept_person WHERE nsid = ?').get(nsid) !== undefined
}

/** Replaces a person's whole list in one step. Called only once every page has been read. */
export function replaceKept(db: Database.Database, owner: string, rows: KeptRow[], at: number): void {
  keptTables(db)
  const put = db.prepare(`INSERT OR REPLACE INTO kept_photo (owner, photo_id, title, date_taken, date_upload, last_update, ispublic, isfriend, isfamily,
    latitude, longitude, geo_accuracy, media, thumb_url, medium_url, tags, license) VALUES (@owner, @photo_id, @title, @date_taken, @date_upload, @last_update,
    @ispublic, @isfriend, @isfamily, @latitude, @longitude, @geo_accuracy, @media, @thumb_url, @medium_url, @tags, @license)`)
  wipingDeletes(db, () => db.transaction(() => {
    db.prepare('DELETE FROM kept_photo WHERE owner = ?').run(owner)
    for (const r of rows) put.run({ owner, ...r })
    db.prepare('UPDATE kept_person SET refreshed_at = ?, photo_count = ?, failed = 0 WHERE nsid = ?').run(at, rows.length, owner)
  })())
}

/** Stop keeping someone: their rows and their entry go in one step. */
export function forgetKept(db: Database.Database, owner: string): void {
  keptTables(db)
  wipingDeletes(db, () => db.transaction(() => {
    db.prepare('DELETE FROM kept_photo WHERE owner = ?').run(owner)
    db.prepare('DELETE FROM kept_person WHERE nsid = ?').run(owner)
  })())
}

// What the page sends is checked as text, and the picture address must be Flickr's (Vera, 3.32 release pass; #556)
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')

export function addKept(db: Database.Database, p: { nsid: string; username?: string; realname?: string; avatarUrl?: string }, at: number): void {
  keptTables(db)
  db.prepare('INSERT INTO kept_person (nsid, username, realname, avatar_url, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(nsid) DO UPDATE SET username = excluded.username, realname = excluded.realname, avatar_url = excluded.avatar_url')
    .run(p.nsid, text(p.username, 200), text(p.realname, 200), isFlickrPicture(p.avatarUrl) ? p.avatarUrl : '', at)   // a picture from Flickr only (#556)
}

const running = new Map<string, { stop: boolean; done: Promise<void> }>()
/** True while someone's list is being read (the Sign out box says so, #538) */
export const keptReading = (): boolean => running.size > 0
// Goes up at Sign out: a refresh or the daily loop started before it stops at its next step, so the old sign-in is never used again (Vera, 3.32 code review)
let session = 0
// Flickr's answer when the person's account is gone (deleted, or not visible to you): their list is emptied, not kept forever (Vera)
export const GONE = /unknown user|user not found|user deleted|no user/i

/** Reads a kept person's whole stream and replaces their list. Never writes if the account changed, or if any page failed. */
export async function refreshKept(owner: string, progress?: (p: KeptProgress) => void): Promise<{ ok: boolean; count: number; reason?: 'signedOut' | 'failed' | 'stopped' | 'tooBig' | 'busy' }> {
  // A read that was told to stop (Stop keeping, then Add again) ends at its next page: wait for it rather than answer "already reading"
  // Two callers waiting on the same stopped read must not both start: after each wait, look again (3.32 code review)
  for (let prev = running.get(owner); prev; prev = running.get(owner)) {
    if (!prev.stop) return { ok: false, count: 0, reason: 'busy' }
    await prev.done
  }
  const tokenData = loadToken()
  if (!tokenData) return { ok: false, count: 0, reason: 'signedOut' }
  const gen = dbGeneration()
  const mySession = session
  let release = (): void => undefined
  const flag = { stop: false, done: new Promise<void>(r => { release = r }) }
  running.set(owner, flag)
  const rows: KeptRow[] = []
  try {
    let page = 1, pages = 1
    do {
      if (flag.stop || mySession !== session) return { ok: false, count: 0, reason: 'stopped' }
      const data = await flickrCall(tokenData, 'flickr.people.getPhotos', { user_id: owner, extras: EXTRAS, per_page: KEPT_PAGE, page })
      const photos = (data.photos ?? {}) as { photo?: Record<string, unknown>[]; pages?: number | string; total?: number | string }
      pages = Number(photos.pages ?? 1) || 1
      if (pages > KEPT_MAX_PAGES) { const db = getDb(); if (db && gen === dbGeneration() && isKept(db, owner)) db.prepare('UPDATE kept_person SET failed = 1 WHERE nsid = ?').run(owner); return { ok: false, count: 0, reason: 'tooBig' } }
      for (const p of photos.photo ?? []) { const r = keptRowFrom(p); if (r) rows.push(r) }
      progress?.({ owner, done: Math.min(page, pages), pages, photos: rows.length })
      page++
    } while (page <= pages)
    if (gen !== dbGeneration() || flag.stop || mySession !== session) return { ok: false, count: 0, reason: gen !== dbGeneration() || mySession !== session ? 'signedOut' : 'stopped' }
    const db = getDb()
    if (!db) return { ok: false, count: 0, reason: 'signedOut' }
    if (!isKept(db, owner)) return { ok: false, count: 0, reason: 'stopped' }   // stopped keeping while it read
    const seen = new Set<string>()
    replaceKept(db, owner, rows.filter(r => (seen.has(r.photo_id) ? false : (seen.add(r.photo_id), true))), Date.now())
    return { ok: true, count: seen.size }
  } catch (e) {
    const db = getDb()
    const message = e instanceof Error ? e.message : ''
    if (GONE.test(message) && db && gen === dbGeneration() && mySession === session && isKept(db, owner)) {
      replaceKept(db, owner, [], Date.now())   // the account is gone: nothing of theirs stays on this Mac
      return { ok: true, count: 0 }
    }
    // Only the message, never the person or the request (Vera, #535)
    logError('Kept photos: a refresh failed', message || 'unknown error')
    if (db && gen === dbGeneration() && isKept(db, owner)) db.prepare('UPDATE kept_person SET failed = 1 WHERE nsid = ?').run(owner)
    return { ok: false, count: 0, reason: 'failed' }
  } finally {
    running.delete(owner)
    release()
  }
}

/** Stops every refresh: Sign out calls this before the database closes. */
export function stopAllKept(): void { session++; for (const f of running.values()) f.stop = true }

/** Called after your own Update: re-reads each kept person last read more than a day ago, one at a time. */
export async function refreshKeptDue(now = Date.now()): Promise<void> {
  const db = getDb()
  if (!db) return
  const gen = dbGeneration()
  const mySession = session
  for (const p of listKept(db)) {
    if (gen !== dbGeneration() || mySession !== session) return
    if (p.refreshedAt !== null && now - p.refreshedAt < KEPT_AUTO_EVERY_MS) continue
    await refreshKept(p.nsid)
  }
}

export function registerKeptIpc(getWindow: () => BrowserWindow | null): void {
  const nsidOk = isNsid
  ipcMain.handle('kept:list', () => { const db = getDb(); return db ? listKept(db) : [] })
  ipcMain.handle('kept:add', async (_e, p: { nsid: string; username?: string; realname?: string; avatarUrl?: string }) => {
    if (!p || !nsidOk(p.nsid)) throw new Error('Not a Flickr account')
    const db = requireDb()
    addKept(db, p, Date.now())
    return refreshKept(p.nsid, pr => getWindow()?.webContents.send('kept:progress', pr))
  })
  ipcMain.handle('kept:refresh', async (_e, nsid: string) => {
    if (!nsidOk(nsid)) throw new Error('Not a Flickr account')
    if (!isKept(requireDb(), nsid)) return { ok: false, count: 0, reason: 'stopped' }
    return refreshKept(nsid, pr => getWindow()?.webContents.send('kept:progress', pr))
  })
  ipcMain.handle('kept:remove', (_e, nsid: string) => {
    if (!nsidOk(nsid)) return
    const f = running.get(nsid); if (f) f.stop = true
    forgetKept(requireDb(), nsid)
    void getWindow()?.webContents.session.clearCache().catch(() => undefined)   // their pictures shown in the window go too (Vera)
  })
}
