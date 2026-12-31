import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { albumsDb } from './albumDb'
import { dbGeneration, onDatabaseChange } from './database'
import { boundsOf, worldPixel, wrapLon, type LonLatBox } from '../shared/mapGeo'
import { cleanTag } from '../shared/tags'
import { searchFold } from '../shared/straighten'
import type { AlbumKind, MapAccuracy, MapAlbumFar, MapAlbumHit, MapCellPage, MapCellQuery, MapCluster, MapFilter, MapSpot, MapView, MapViewQuery } from '../shared/types'
import { farFromRest } from '../shared/albumFar'
import { countryAt } from './libraryStats'
import { albumKindFor } from './albumFit'
import { isNsid } from '../shared/nsid'

// The Photo Map (3.10): every photo with a location, kept in memory as plain numbers and grouped into dots and numbered circles for
// whatever part of the world is on screen. Nothing here is fetched from Flickr and nothing is written: it reads the local library list.

export interface MapPoint {
  id: string; lat: number; lon: number
  taken: number       // YYYYMMDD, 0 when unknown
  posted: number      // YYYYMMDD the photo was uploaded, 0 when unknown
  privacy: number     // 0 public, 1 friends, 2 family, 3 friends and family, 4 private
  video: boolean
  acc: number         // Flickr's precision of the location, 1 (world) to 16 (street); 0 when not recorded
}

const CELL_PX = 56          // a circle stands for the photos inside one square of about this many pixels
export { worldPixel }

// The grid at one zoom: a whole number of cells round the world (so the cell size is a little more or less than CELL_PX), shifted half a cell
// sideways so the date line runs through the middle of one cell. Photos on either side of the date line then land in the same cell and become
// one circle (Fiji, the Aleutians), instead of two circles that touch.
interface Grid { world: number; n: number; cell: number }
function gridAt(zoom: number): Grid {
  const world = 256 * 2 ** zoom
  const n = Math.max(1, Math.round(world / CELL_PX))
  return { world, n, cell: world / n }
}
const cellOf = (x: number, y: number, g: Grid): { cx: number; cy: number } => ({ cx: Math.floor((x + g.cell / 2) / g.cell) % g.n, cy: Math.floor(y / g.cell) })

const ymd = (d: Date): number => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate()

// The photos that have a usable location. A location at exactly 0, 0 is a failed lookup (Health Check has its own check for it), so it is left off.
export function loadPoints(db: Database.Database, src = 'photo_meta', params: unknown[] = []): { points: MapPoint[]; photos: number } {
  const photos = (db.prepare(`SELECT COUNT(*) AS n FROM ${src}`).get(...params) as { n: number }).n
  const rows = db.prepare(`SELECT photo_id, latitude, longitude, date_taken, privacy, media, date_upload, geo_accuracy FROM ${src} WHERE latitude IS NOT NULL AND longitude IS NOT NULL`)
    .all(...params) as { photo_id: string; latitude: number; longitude: number; date_taken: string; privacy: number; media: string; date_upload: number | null; geo_accuracy: number | null }[]
  const points: MapPoint[] = []
  for (const r of rows) {
    if (!Number.isFinite(r.latitude) || !Number.isFinite(r.longitude) || (r.latitude === 0 && r.longitude === 0)) continue
    if (Math.abs(r.latitude) > 90 || Math.abs(r.longitude) > 180) continue
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(r.date_taken ?? '')
    const taken = m && Number(m[1]) >= 1900 ? Number(m[1] + m[2] + m[3]) : 0
    const up = typeof r.date_upload === 'number' && r.date_upload > 0 ? new Date(r.date_upload * 1000) : null
    const posted = up && up.getUTCFullYear() >= 1990 ? ymd(up) : 0
    points.push({ id: r.photo_id, lat: r.latitude, lon: r.longitude, taken, posted, privacy: r.privacy ?? 0, video: r.media === 'video', acc: Math.max(0, Math.min(16, r.geo_accuracy ?? 0)) })
  }
  return { points, photos }
}

const accuracyOk = (acc: number, want: MapAccuracy): boolean => (want === 'street' ? acc >= 15 : want === 'town' ? acc >= 11 : acc >= 1 && acc <= 10)

// Every filter has to pass (an album or tag filter arrives as `allow`, the set of photo ids those choices cover)
export const passes = (p: MapPoint, f: MapFilter, allow?: Set<string>): boolean => {
  if (f.media && (f.media === 'video') !== p.video) return false
  if (f.privacy !== undefined && p.privacy !== f.privacy) return false
  if (f.dateFrom !== undefined || f.dateTo !== undefined) {
    const d = f.dateField === 'posted' ? p.posted : p.taken
    if (d === 0 || (f.dateFrom !== undefined && d < f.dateFrom) || (f.dateTo !== undefined && d > f.dateTo)) return false
  }
  if (f.monthDay !== undefined && (p.taken === 0 || p.taken % 10000 !== f.monthDay)) return false
  if (f.skipYear !== undefined && Math.floor(p.taken / 10000) === f.skipYear) return false
  if (f.accuracy && !accuracyOk(p.acc, f.accuracy)) return false
  if (allow && !allow.has(p.id)) return false
  return true
}

/** The photos that pass the filters, as plain spots: for fitting the map to them and for the On This Day card. At most `limit`, newest first. */
export function matchingSpots(points: MapPoint[], f: MapFilter, allow?: Set<string>, limit = 20000): { spots: MapSpot[]; total: number; box: LonLatBox | null } {
  const hits = points.filter(p => passes(p, f, allow))
  hits.sort((a, b) => b.taken - a.taken || (a.id < b.id ? 1 : -1))
  // The box covers every match, not only the spots sent, so Zoom to show all really shows all (code review, 3.31)
  return { spots: hits.slice(0, limit).map(p => ({ id: p.id, lat: p.lat, lon: p.lon })), total: hits.length, box: boundsOf(hits) }
}

// The dots and circles for the window: photos are dropped into square cells of CELL_PX pixels at this zoom, and each cell becomes one circle
// (or one dot, when it holds a single photo). A little beyond the window is included so circles at the edge keep their full count.
export function clusterPoints(points: MapPoint[], q: MapViewQuery, allow?: Set<string>): { clusters: MapCluster[]; inView: number; matching: number } {
  const lo = worldPixel(q.north, q.west, q.zoom), hi = worldPixel(q.south, q.east, q.zoom)
  const pad = CELL_PX
  const wraps = q.west > q.east    // the window crosses the date line
  const g = gridAt(q.zoom)
  const cells = new Map<string, { n: number; lat: number; sx: number; lat0: number; lon0: number; id: string; cx: number; cy: number }>()
  let inView = 0, matching = 0
  for (const p of points) {
    if (!passes(p, q, allow)) continue
    matching++
    const { x, y } = worldPixel(p.lat, p.lon, q.zoom)
    if (y < lo.y - pad || y > hi.y + pad) continue
    const near = (xx: number): boolean => xx >= lo.x - pad && xx <= hi.x + pad
    // a window at the edge of the map also takes the photos just across the date line, so a circle there keeps its full count
    const inX = wraps ? (x >= lo.x - pad || x <= hi.x + pad) : (near(x) || near(x - g.world) || near(x + g.world))
    if (!inX) continue
    if (y >= lo.y && y <= hi.y && (wraps ? (x >= lo.x || x <= hi.x) : (x >= lo.x && x <= hi.x))) inView++
    const { cx, cy } = cellOf(x, y, g)
    const key = `${cx}|${cy}`
    const ux = cx === 0 && x > g.world / 2 ? x - g.world : x   // the photos right of the date line count as just left of the seam, so the average lands next to it
    const c = cells.get(key)
    if (c) { c.n++; c.lat += p.lat; c.sx += ux } else cells.set(key, { n: 1, lat: p.lat, sx: ux, lat0: p.lat, lon0: p.lon, id: p.id, cx, cy })
  }
  const clusters: MapCluster[] = []
  for (const c of cells.values()) {
    const lon = c.n === 1 ? c.lon0 : wrapLon((c.sx / c.n / g.world) * 360 - 180)
    clusters.push({ lat: c.n === 1 ? c.lat0 : c.lat / c.n, lon, count: c.n, cx: c.cx, cy: c.cy, ...(c.n === 1 ? { id: c.id } : {}) })
  }
  return { clusters, inView, matching }
}

// The photos behind one circle, newest first: the same cell the circle was made from
export function cellPhotos(points: MapPoint[], q: MapCellQuery, allow?: Set<string>): MapCellPage {
  const hits: MapPoint[] = []
  const g = gridAt(q.zoom)
  for (const p of points) {
    if (!passes(p, q, allow)) continue
    const { x, y } = worldPixel(p.lat, p.lon, q.zoom)
    const c = cellOf(x, y, g)
    if (c.cx === q.cx && c.cy === q.cy) hits.push(p)
  }
  hits.sort((a, b) => b.taken - a.taken || (a.id < b.id ? 1 : -1))
  const offset = Math.max(0, q.offset)
  return { ids: hits.slice(offset, offset + Math.max(1, Math.min(q.limit, 500))).map(p => p.id), total: hits.length }
}

// ── In the app: the points are read once per library update and kept ──
let cache: { stamp: string; points: MapPoint[]; photos: number } | null = null
onDatabaseChange(() => { cache = null })
function current(): { points: MapPoint[]; photos: number; stamp: string } {
  const db = albumsDb()   // makes sure the photo list table exists
  const stamp = `${dbGeneration()}|${(db.prepare("SELECT value FROM tag_index_meta WHERE key = 'last_scan_at'").get() as { value: string } | undefined)?.value ?? ''}`   // (the database's number too: another account can share a scan time)
  if (!cache || cache.stamp !== stamp) cache = { stamp, ...loadPoints(db) }
  return cache
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const date = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 19000101 && v <= 99991231 ? v : undefined)
const strings = (v: unknown, max: number, len: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= len).slice(0, max) : [])

/** Only what the Map understands, in the shape it expects: anything else sent along is dropped. */
export function cleanFilter(f: MapFilter | undefined): MapFilter {
  const g = f ?? {}
  const tags = strings(g.tags, 20, 100), albumIds = strings(g.albumIds, 100, 40)
  const from = date(g.dateFrom), to = date(g.dateTo)
  const md = typeof g.monthDay === 'number' && Number.isInteger(g.monthDay) && Math.floor(g.monthDay / 100) >= 1 && Math.floor(g.monthDay / 100) <= 12 && g.monthDay % 100 >= 1 && g.monthDay % 100 <= 31 ? g.monthDay : undefined
  const skip = typeof g.skipYear === 'number' && Number.isInteger(g.skipYear) && g.skipYear >= 1900 && g.skipYear <= 9999 ? g.skipYear : undefined
  const owner = isNsid(g.owner) ? g.owner : undefined
  return {
    ...(owner ? { owner } : {}),
    ...(md !== undefined ? { monthDay: md } : {}), ...(skip !== undefined ? { skipYear: skip } : {}),
    ...(g.media === 'photo' || g.media === 'video' ? { media: g.media } : {}),
    ...(g.privacy !== undefined && [0, 1, 2, 3, 4].includes(g.privacy) ? { privacy: g.privacy } : {}),
    ...(from !== undefined || to !== undefined ? { dateField: g.dateField === 'posted' ? 'posted' as const : 'taken' as const } : {}),
    ...(from !== undefined ? { dateFrom: from } : {}), ...(to !== undefined ? { dateTo: to } : {}),
    ...(tags.length ? { tags, tagMode: g.tagMode === 'all' ? 'all' as const : 'any' as const } : {}),
    ...(albumIds.length ? { albumIds } : {}),
    ...(g.accuracy === 'street' || g.accuracy === 'town' || g.accuracy === 'vague' ? { accuracy: g.accuracy } : {})
  }
}

/** The photo ids the album and tag choices cover: albums add up, tags add up (any) or must all be present (all), and the two groups both have to match.
 *  Nothing to restrict by gives undefined, and a choice that matches nothing gives an empty set. */
export function resolveAllow(db: Database.Database, f: MapFilter): Set<string> | undefined {
  const groups: Set<string>[] = []
  if (f.albumIds?.length) {
    const marks = f.albumIds.map(() => '?').join(',')
    groups.push(new Set((db.prepare(`SELECT DISTINCT photo_id FROM album_photo WHERE album_id IN (${marks})`).all(...f.albumIds) as { photo_id: string }[]).map(r => r.photo_id)))
  }
  if (f.tags?.length) {
    const names = [...new Set(f.tags.map(cleanTag).filter(n => n !== ''))]
    if (names.length === 0) groups.push(new Set())
    else {
      const marks = names.map(() => '?').join(',')
      const ids = (db.prepare(`SELECT id FROM tag_names WHERE name IN (${marks})`).all(...names) as { id: number }[]).map(r => r.id)
      if (f.tagMode === 'all' && ids.length < names.length) groups.push(new Set())   // one of the tags does not exist, so nothing carries all of them
      else if (ids.length === 0) groups.push(new Set())
      else {
        const m2 = ids.map(() => '?').join(',')
        const sql = f.tagMode === 'all'
          ? `SELECT photo_id FROM tag_photo WHERE tag_id IN (${m2}) GROUP BY photo_id HAVING COUNT(DISTINCT tag_id) = ${ids.length}`
          : `SELECT DISTINCT photo_id FROM tag_photo WHERE tag_id IN (${m2})`
        groups.push(new Set((db.prepare(sql).all(...ids) as { photo_id: string }[]).map(r => r.photo_id)))
      }
    }
  }
  if (groups.length === 0) return undefined
  const [first, ...rest] = groups
  return new Set([...first].filter(id => rest.every(g => g.has(id))))
}

// The same album and tag choice is asked for again with every move of the map, so the last few answers are kept for this library update
export function makeAllowCache(getDb: () => Database.Database): (f: MapFilter, stamp: string) => Set<string> | undefined {
  let cache: { stamp: string; key: string; set: Set<string> | undefined }[] = []
  return (f, stamp) => {
    if (!f.albumIds?.length && !f.tags?.length) return undefined
    const key = JSON.stringify([[...(f.albumIds ?? [])].sort(), [...(f.tags ?? [])].map(cleanTag).sort(), f.tagMode ?? 'any'])
    const hit = cache.find(c => c.stamp === stamp && c.key === key)
    if (hit) return hit.set
    const set = resolveAllow(getDb(), f)
    cache = [{ stamp, key, set }, ...cache.filter(c => c.stamp === stamp)].slice(0, 8)   // an answer from before the last library update is dropped
    return set
  }
}
const allowFor = makeAllowCache(albumsDb)

export function mapView(q: MapViewQuery): MapView {
  const { points, photos, stamp } = current()
  const f = cleanFilter(q)
  const zoom = Math.max(0, Math.min(20, num(q.zoom, 2)))
  const r = clusterPoints(points, { ...f, west: num(q.west, -180), south: num(q.south, -85), east: num(q.east, 180), north: num(q.north, 85), zoom }, allowFor(f, stamp))
  const scanned = (albumsDb().prepare("SELECT value FROM tag_index_meta WHERE key = 'has_catalog_v2'").get() as { value: string } | undefined)?.value === '1'
  return { clusters: r.clusters, inView: r.inView, matching: r.matching, located: points.length, photos, scanned }
}

// A kept person's photos as map points (#415): their kept list, shaped like your own. The account ID is a bound value, never query text (#556)
const KEPT_POINTS = `(SELECT photo_id, latitude, longitude, date_taken, CASE WHEN ispublic = 1 THEN 0 WHEN isfriend = 1 AND isfamily = 1 THEN 3 WHEN isfriend = 1 THEN 1 WHEN isfamily = 1 THEN 2 ELSE 4 END AS privacy, media, date_upload, geo_accuracy FROM kept_photo WHERE owner = ?)`

export function mapSpots(q: MapFilter): { spots: MapSpot[]; total: number; box: LonLatBox | null } {
  const f = cleanFilter(q)
  if (f.owner) {
    let db: Database.Database | null = null
    try { db = albumsDb() } catch { db = null }
    const kept = db && db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'kept_person'").get() && db.prepare('SELECT 1 FROM kept_person WHERE nsid = ?').get(f.owner)
    if (!db || !kept) return { spots: [], total: 0, box: null }
    const { owner: _o, albumIds: _a, ...rest } = f   // albums hold only your own photos
    return matchingSpots(loadPoints(db, KEPT_POINTS, [f.owner]).points, rest)
  }
  const { points, stamp } = current()
  return matchingSpots(points, f, allowFor(f, stamp))
}

export function mapCell(q: MapCellQuery): MapCellPage {
  const { points, stamp } = current()
  const f = cleanFilter(q)
  return cellPhotos(points, { ...f, zoom: Math.max(0, Math.min(20, num(q.zoom, 2))), cx: num(q.cx, 0), cy: num(q.cy, 0), offset: num(q.offset, 0), limit: num(q.limit, 100) }, allowFor(f, stamp))
}

/** One album's photos far from the rest (#446), from the photos the Map has (so a location at 0, 0 is never counted). */
export function albumFarFor(db: Database.Database, points: MapPoint[], albumId: string, limit = 25, kind: AlbumKind = 'place'): MapAlbumFar {
  const ids = new Set(db.prepare('SELECT a.photo_id FROM album_photo a JOIN photo_meta p ON p.photo_id = a.photo_id WHERE a.album_id = ?').pluck().all(albumId) as string[])
  const located = points.filter(p => ids.has(p.id))
  const r = farFromRest(located.map(p => ({ id: p.id, lat: p.lat, lon: p.lon })), kind)
  const at = new Map(located.map(p => [p.id, p]))
  const far = r.far.slice(0, limit).map(f => { const p = at.get(f.id) as MapPoint; return { id: f.id, km: f.km, lat: p.lat, lon: p.lon, country: countryAt(p.lat, p.lon) } })
  return { total: ids.size, located: located.length, farKm: r.farKm, farCount: r.far.length, far }
}
export function albumFar(albumId: string): MapAlbumFar {
  const { points } = current()
  const id = typeof albumId === 'string' ? albumId.slice(0, 40) : ''
  return albumFarFor(albumsDb(), points, id, 25, albumKindFor(id))
}

/** An album's photos and videos counted apart, from the library list. Health Check opens an album knowing only its total (3.31 walk: "Videos 2" said 5 photos). */
export function albumMediaCounts(db: Database.Database, albumId: string): { photos: number; videos: number; located: number } {
  // located counts the way the Map does: a 0, 0 location is no location
  const r = db.prepare(`SELECT SUM(CASE WHEN p.media = 'video' THEN 0 ELSE 1 END) AS photos, SUM(CASE WHEN p.media = 'video' THEN 1 ELSE 0 END) AS videos,
      SUM(CASE WHEN p.latitude IS NOT NULL AND p.longitude IS NOT NULL AND NOT (p.latitude = 0 AND p.longitude = 0) THEN 1 ELSE 0 END) AS located
    FROM album_photo a JOIN photo_meta p ON p.photo_id = a.photo_id WHERE a.album_id = ?`)
    .get(typeof albumId === 'string' ? albumId.slice(0, 40) : '') as { photos: number | null; videos: number | null; located: number | null }
  return { photos: r.photos ?? 0, videos: r.videos ?? 0, located: r.located ?? 0 }
}

/** Albums whose title contains what was typed (the ones that start with it first), for the album box. */
export function findAlbums(db: Database.Database, text: string): MapAlbumHit[] {
  const t = typeof text === 'string' ? text.trim().slice(0, 80) : ''
  const esc = searchFold(t).replace(/[\\%_]/g, m => '\\' + m)   // capitals and accents don't matter, as in the other search boxes (3.48)
  const rows = db.prepare("SELECT id, title, photo_count FROM album WHERE ff_fold(title) LIKE ? ESCAPE '\\' ORDER BY (ff_fold(title) = ?) DESC, (ff_fold(title) LIKE ? ESCAPE '\\') DESC, photo_count DESC, title LIMIT 12")
    .all(`%${esc}%`, searchFold(t), `${esc}%`) as { id: string; title: string; photo_count: number }[]
  return rows.map(r => ({ id: r.id, title: r.title, count: r.photo_count }))
}

export function registerMapIpc(): void {
  ipcMain.handle('map:view', (_event, q: MapViewQuery) => mapView(q ?? ({} as MapViewQuery)))
  ipcMain.handle('map:cell', (_event, q: MapCellQuery) => mapCell(q ?? ({} as MapCellQuery)))
  ipcMain.handle('map:spots', (_event, q: MapFilter) => mapSpots(q ?? {}))
  ipcMain.handle('map:albumFar', (_event, albumId: string) => albumFar(albumId))
  ipcMain.handle('albums:mediaCounts', (_event, albumId: string) => albumMediaCounts(albumsDb(), albumId))
  ipcMain.handle('map:albums', (_event, text: string) => findAlbums(albumsDb(), text))
}
