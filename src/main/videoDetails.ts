import type Database from 'better-sqlite3'
import axios from 'axios'
import { ipcMain } from 'electron'
import { USER_AGENT } from './userAgent'
import { isFlickrWebUrl } from './flickrWeb'
import type { FixCheck, FlickrTokenData, VideoPill, VideoDetailRow, VideoSummary, VideoAlbumRow, VideoReadProgress } from '../shared/types'

// Every video's details, read once (#424): its original's size and kind from Flickr's list, and where Flickr's app link for it really goes
// (the re-made copy apps get, or nothing at all). From those each video gets a tag saying what the regular download loses, and the Backup
// list "Video originals" orders them worst first. Flickr keeps every original; saving one needs the owner's own Download click on flickr.com.

export const VIDEO_DDL = `
  CREATE TABLE IF NOT EXISTS video_detail (
    photo_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    width INTEGER NOT NULL DEFAULT 0,            -- the original's size, as Flickr lists it
    height INTEGER NOT NULL DEFAULT 0,
    original_format TEXT NOT NULL DEFAULT '',    -- mov, mp4, avi… ("jpg" on old uploads)
    original_secret TEXT NOT NULL DEFAULT '',
    path_alias TEXT NOT NULL DEFAULT '',
    date_taken TEXT NOT NULL DEFAULT '',
    thumb_url TEXT NOT NULL DEFAULT '',
    landed TEXT NOT NULL DEFAULT '',             -- what the app link ended at: orig, 1080p, 700, appletv… ('' = not checked)
    link_status TEXT NOT NULL DEFAULT 'unknown', -- ok | broken | unknown
    checked_at INTEGER NOT NULL DEFAULT 0
  );
`
export function ensureVideoTable(db: Database.Database): void { db.exec(VIDEO_DDL) }

// iPhone 12, the first to film in HDR (Dolby Vision) by default, came out on 23 Oct 2020. Flickr's list doesn't say whether a video is HDR, so a
// QuickTime original filmed since then is taken to have been: an estimate, and the tag says so.
export const HDR_FROM = '2020-10-23'

/** The long side of Flickr's copy, from the name its app link ended at. "1080p" means 1080 high: an upright video comes down 608 × 1080. */
export function copyLongSide(landed: string, width: number, height: number): number | null {
  const p = landed.match(/^(\d{3,4})p$/i)
  if (p) {
    const tall = Number(p[1])
    return width > height && height > 0 ? Math.round(tall * width / height) : tall
  }
  const named: Record<string, number> = { '700': 700, appletv: 1280, iphone_wifi: 640, mobile: 480, site: 640 }
  return named[landed.toLowerCase()] ?? null
}

/** What the regular download loses for one video, worst first: no copy at all, fewer pixels, no HDR, or only heavier compression. "original"
 *  when the app link really sends the original (Flickr has put it back). */
export function videoPill(v: { width: number; height: number; originalFormat: string; dateTaken: string; landed: string; linkStatus: string }): VideoPill {
  if (v.linkStatus === 'broken') return 'broken'
  if (v.landed.toLowerCase() === 'orig') return 'original'
  const copy = copyLongSide(v.landed, v.width, v.height)
  const long = Math.max(v.width, v.height)
  if (copy !== null && long > copy + 2) return 'resolution'
  if (v.originalFormat.toLowerCase() === 'mov' && v.dateTaken >= HDR_FROM) return 'hdr'
  return 'compressed'
}
export const PILL_ORDER: VideoPill[] = ['broken', 'resolution', 'hdr', 'compressed', 'original']

/** Flickr's app link for a video's original, as getSizes gives it. */
export function appLink(id: string, pathAlias: string, owner: string, originalSecret: string): string {
  return `https://www.flickr.com/photos/${pathAlias || owner}/${id}/play/orig/${originalSecret}/`
}

// A move off Flickr is never followed (#539): the check then answers unknown
function onlyFlickr(options: Record<string, unknown>): void {
  if (!isFlickrWebUrl(`https://${String(options.hostname ?? options.host ?? '')}/`)) throw new Error('moved off Flickr')
}

/** Where a video's app link really goes: follows Flickr's moves and reads only the start of the reply. */
export async function whereLinkLands(url: string): Promise<{ landed: string; status: 'ok' | 'broken' | 'unknown' }> {
  try {
    const res = await axios.get(url, { headers: { 'User-Agent': USER_AGENT, Range: 'bytes=0-0', 'Accept-Encoding': 'identity' }, responseType: 'stream', timeout: 30000, maxRedirects: 6, validateStatus: () => true, beforeRedirect: onlyFlickr })
    ;(res.data as { destroy?: () => void }).destroy?.()
    const finalUrl = String((res.request as { res?: { responseUrl?: string } } | undefined)?.res?.responseUrl ?? url)
    if (res.status === 404 || res.status === 410) return { landed: nameOf(finalUrl), status: 'broken' }
    if (res.status >= 200 && res.status < 300) return { landed: nameOf(finalUrl), status: 'ok' }
    return { landed: '', status: 'unknown' }
  } catch { return { landed: '', status: 'unknown' } }
}
function nameOf(url: string): string {
  try { return (new URL(url).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '') } catch { return '' }
}

interface ListedVideo { id: string; title?: string; o_width?: string | number; o_height?: string | number; originalformat?: string; originalsecret?: string; pathalias?: string; datetaken?: string; url_q?: string; owner?: string }

/** Reads every video's details from Flickr's list (a few requests in all), then checks where each app link goes, a few at a time. Videos
 *  checked in the last week are not checked again unless all is set. */
export async function readVideoDetails(
  db: Database.Database, tokenData: FlickrTokenData,
  call: (tokenData: FlickrTokenData, method: string, params: Record<string, string | number>) => Promise<Record<string, unknown>>,
  onProgress: (done: number, total: number) => void = () => {},
  check: (url: string) => Promise<{ landed: string; status: 'ok' | 'broken' | 'unknown' }> = whereLinkLands,
  all = false, stop: () => boolean = () => false,
): Promise<number> {
  ensureVideoTable(db)
  const listed: ListedVideo[] = []
  let reported = 0
  for (let page = 1, pages = 1; page <= pages; page++) {
    const data = await call(tokenData, 'flickr.people.getPhotos', { user_id: 'me', media: 'videos', extras: 'o_dims,original_format,path_alias,date_taken,url_q', per_page: 500, page })
    const p = (data.photos ?? {}) as { photo?: ListedVideo[]; pages?: number | string; total?: number | string }
    listed.push(...(p.photo ?? []))
    pages = Number(p.pages ?? 1)
    reported = Number(p.total ?? reported)
  }
  const keep = db.prepare(`INSERT INTO video_detail (photo_id, title, width, height, original_format, original_secret, path_alias, date_taken, thumb_url)
    VALUES (@id, @title, @w, @h, @f, @s, @a, @d, @q)
    ON CONFLICT(photo_id) DO UPDATE SET title = excluded.title, width = excluded.width, height = excluded.height, original_format = excluded.original_format,
      original_secret = excluded.original_secret, path_alias = excluded.path_alias, date_taken = excluded.date_taken, thumb_url = excluded.thumb_url`)
  db.transaction(() => {
    for (const v of listed) keep.run({ id: v.id, title: v.title ?? '', w: Number(v.o_width ?? 0), h: Number(v.o_height ?? 0), f: v.originalformat ?? '', s: v.originalsecret ?? '', a: v.pathalias ?? '', d: v.datetaken ?? '', q: v.url_q ?? '' })
  })()
  // Videos no longer listed are dropped, but only when the listing saw (nearly) all Flickr reported: a short or empty answer keeps what is stored,
  // as the library Rebuild does (code review, 8 Dec)
  const expected = reported > 0 ? reported : (db.prepare('SELECT COUNT(*) AS n FROM video_detail').get() as { n: number }).n   // no total from Flickr: judge by what is stored
  if (listed.length > 0 && listed.length >= expected - Math.ceil(expected * 0.005)) {
    const ids = new Set(listed.map(v => v.id))
    for (const r of db.prepare('SELECT photo_id FROM video_detail').all() as { photo_id: string }[]) if (!ids.has(r.photo_id)) db.prepare('DELETE FROM video_detail WHERE photo_id = ?').run(r.photo_id)
  }

  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000
  const due = listed.filter(v => v.originalsecret && (all || !(db.prepare('SELECT checked_at FROM video_detail WHERE photo_id = ? AND checked_at > ?').get(v.id, weekAgo))))
  const mark = db.prepare('UPDATE video_detail SET landed = ?, link_status = ?, checked_at = ? WHERE photo_id = ?')
  let done = 0
  onProgress(0, due.length)
  for (let i = 0; i < due.length; i += 4) {
    if (stop()) break
    const batch = due.slice(i, i + 4)
    const results = await Promise.all(batch.map(v => check(appLink(v.id, v.pathalias ?? '', v.owner ?? '', v.originalsecret ?? ''))))
    batch.forEach((v, k) => mark.run(results[k].landed, results[k].status, Date.now(), v.id))
    done += batch.length
    onProgress(done, due.length)
  }
  return listed.length
}

const SAVED = "EXISTS (SELECT 1 FROM photo_download_record d WHERE d.photo_id = v.photo_id AND d.size_label = 'Video Original')"

function rowOf(r: Record<string, unknown>): VideoDetailRow {
  const v = { width: Number(r.width), height: Number(r.height), originalFormat: String(r.original_format), dateTaken: String(r.date_taken), landed: String(r.landed), linkStatus: String(r.link_status) }
  return {
    photoId: String(r.photo_id), title: String(r.title), thumbUrl: String(r.thumb_url), dateTaken: v.dateTaken, width: v.width, height: v.height,
    originalFormat: v.originalFormat, landed: v.landed, checked: Number(r.checked_at) > 0, pill: videoPill(v), saved: Number(r.saved) === 1,
  }
}

/** Every video, worst loss first and newest first within each, optionally only one album's */
export function listVideos(db: Database.Database, albumId?: string): VideoDetailRow[] {
  ensureVideoTable(db)
  const rows = (albumId
    ? db.prepare(`SELECT v.*, ${SAVED} AS saved FROM video_detail v JOIN album_photo a ON a.photo_id = v.photo_id WHERE a.album_id = ?`).all(albumId)
    : db.prepare(`SELECT v.*, ${SAVED} AS saved FROM video_detail v`).all()) as Record<string, unknown>[]
  return rows.map(rowOf).sort((a, b) => PILL_ORDER.indexOf(a.pill) - PILL_ORDER.indexOf(b.pill) || b.dateTaken.localeCompare(a.dateTaken))
}

export function videoSummary(db: Database.Database): VideoSummary {
  const rows = listVideos(db)
  const byPill: Record<VideoPill, number> = { broken: 0, resolution: 0, hdr: 0, compressed: 0, original: 0 }
  for (const r of rows) if (!r.saved) byPill[r.pill]++
  const last = (db.prepare('SELECT MAX(checked_at) AS t FROM video_detail').get() as { t: number | null }).t
  return { total: rows.length, saved: rows.filter(r => r.saved).length, checked: rows.filter(r => r.checked).length, byPill, lastChecked: last || null, fixCheck: fixState(db) }
}

/** Albums that hold videos, the ones with the most at-risk videos first (by the worst tag, then how many) */
export function videoAlbums(db: Database.Database): VideoAlbumRow[] {
  ensureVideoTable(db)
  const rows = db.prepare(`SELECT a.album_id, al.title AS album_title, v.*, ${SAVED} AS saved FROM video_detail v JOIN album_photo a ON a.photo_id = v.photo_id JOIN album al ON al.id = a.album_id`).all() as Record<string, unknown>[]
  const by = new Map<string, VideoAlbumRow>()
  for (const r of rows) {
    const id = String(r.album_id)
    const row = by.get(id) ?? { albumId: id, title: String(r.album_title ?? ''), videos: 0, saved: 0, byPill: { broken: 0, resolution: 0, hdr: 0, compressed: 0, original: 0 } }
    const v = rowOf(r)
    row.videos++
    if (v.saved) row.saved++
    else row.byPill[v.pill]++
    by.set(id, row)
  }
  const score = (a: VideoAlbumRow): number[] => PILL_ORDER.slice(0, 4).map(p => a.byPill[p])
  return [...by.values()].sort((a, b) => {
    const sa = score(a), sb = score(b)
    for (let k = 0; k < sa.length; k++) if (sa[k] !== sb[k]) return sb[k] - sa[k]
    return a.title.localeCompare(b.title)
  })
}

// ── The daily check for Flickr's fix (3.26) ───────────────────────────────────
// Flickr told the owner (Dec 2026) that apps getting a re-made copy is a temporary change on their end. Once a day FlickrFetch asks where one
// video's app link goes. When it lands on the original again, Video originals says so, and Check again shows which videos now come down in full.
export const FIX_DDL = 'CREATE TABLE IF NOT EXISTS video_fix_check (id INTEGER PRIMARY KEY CHECK (id = 1), checked_at INTEGER NOT NULL, photo_id TEXT NOT NULL, landed TEXT NOT NULL)'
export const FIX_EVERY = 24 * 60 * 60 * 1000

/** The video asked about: one whose link worked but gave a copy, so a change is plain to see. Null before the videos are read. */
export function fixProbe(db: Database.Database, owner: string): { id: string; url: string } | null {
  ensureVideoTable(db)
  const r = db.prepare("SELECT photo_id, path_alias, original_secret FROM video_detail WHERE link_status = 'ok' AND landed != '' AND landed != 'orig' AND original_secret != '' ORDER BY photo_id LIMIT 1").get() as { photo_id: string; path_alias: string; original_secret: string } | undefined
  if (!r || (!r.path_alias && !owner)) return null
  return { id: r.photo_id, url: appLink(r.photo_id, r.path_alias, owner, r.original_secret) }
}

/** The last check, or null if it never ran */
export function fixState(db: Database.Database): FixCheck | null {
  db.exec(FIX_DDL)
  const r = db.prepare('SELECT checked_at, landed FROM video_fix_check WHERE id = 1').get() as { checked_at: number; landed: string } | undefined
  return r ? { checkedAt: r.checked_at, fixed: r.landed === 'orig' } : null
}

/** Runs the check if a day has passed. 'skipped' when it isn't due, there's no video to ask about, or Flickr couldn't be reached. */
export async function checkFlickrFix(db: Database.Database, owner: string, lands = whereLinkLands, now = Date.now()): Promise<'fixed' | 'not yet' | 'skipped'> {
  const last = fixState(db)
  if (last && now - last.checkedAt < FIX_EVERY) return 'skipped'
  const probe = fixProbe(db, owner)
  if (!probe) return 'skipped'
  const r = await lands(probe.url)
  if (r.status !== 'ok') return 'skipped'   // asked again next time
  db.prepare('INSERT INTO video_fix_check (id, checked_at, photo_id, landed) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET checked_at = excluded.checked_at, photo_id = excluded.photo_id, landed = excluded.landed').run(now, probe.id, r.landed)
  return r.landed === 'orig' ? 'fixed' : 'not yet'
}

// ── IPC ───────────────────────────────────────────────────────────────────────
let reading = false
/** Reads every video's details in the background; the window hears how far it got on 'videos:progress'. One read at a time. */
export function registerVideoIpc(getDb: () => Database.Database | null, getToken: () => FlickrTokenData | null,
  call: (tokenData: FlickrTokenData, method: string, params: Record<string, string | number>) => Promise<Record<string, unknown>>,
  getWindow: () => { webContents: { send: (channel: string, value: unknown) => void } } | null): void {
  const send = (p: VideoReadProgress): void => getWindow()?.webContents.send('videos:progress', p)
  ipcMain.handle('videos:summary', () => { const db = getDb(); return db ? videoSummary(db) : null })
  ipcMain.handle('videos:list', (_e, albumId?: string) => { const db = getDb(); return db ? listVideos(db, albumId) : [] })
  ipcMain.handle('videos:albums', () => { const db = getDb(); return db ? videoAlbums(db) : [] })
  // The daily check: shortly after the app opens, then every few hours (it runs only once a day)
  const daily = (): void => { const db = getDb(), token = getToken(); if (db && token) void checkFlickrFix(db, token.nsid).catch(() => {}) }
  setTimeout(daily, 60 * 1000)
  setInterval(daily, 4 * 60 * 60 * 1000)
  ipcMain.handle('videos:read', (_e, all = false) => {
    const db = getDb(), token = getToken()
    if (!db || !token) return { started: false }
    if (reading) return { started: false }
    reading = true
    send({ phase: 'listing', done: 0, total: 0 })
    void readVideoDetails(db, token, call, (done, total) => send({ phase: 'checking', done, total }), whereLinkLands, all)
      .then(n => send({ phase: 'done', done: n, total: n }))
      .catch(err => send({ phase: 'failed', done: 0, total: 0, message: err instanceof Error ? err.message : String(err) }))
      .finally(() => { reading = false })
    return { started: true }
  })
}
