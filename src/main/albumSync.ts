import type Database from 'better-sqlite3'

// Reads the user's albums and which photo is in which album, and keeps them in the local library list (3.7). Read-only toward Flickr.
//   Rebuild reads every album. Update reads the album list and the collection tree (two or three calls), then only the albums
//   whose photo count or last-update time changed since the last read.

export const ALBUMS_DDL = `
  CREATE TABLE IF NOT EXISTS album (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    photo_count INTEGER NOT NULL DEFAULT 0,
    date_create INTEGER,
    date_update INTEGER,
    in_collection INTEGER NOT NULL DEFAULT 0,
    thumb_url TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS album_photo (
    album_id TEXT NOT NULL,
    photo_id TEXT NOT NULL,
    PRIMARY KEY (album_id, photo_id)
  );
  CREATE INDEX IF NOT EXISTS idx_album_photo_photo ON album_photo (photo_id);
  CREATE TABLE IF NOT EXISTS album_health_state (
    album_id TEXT NOT NULL,
    condition TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (album_id, condition)
  );
  CREATE TABLE IF NOT EXISTS album_short (
    album_id TEXT PRIMARY KEY,
    got INTEGER NOT NULL,
    said INTEGER NOT NULL,
    date_update INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS album_kind (
    album_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS album_fit_state (
    key TEXT NOT NULL,
    condition TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (key, condition)
  );
  CREATE TABLE IF NOT EXISTS photo_health_state (
    photo_id TEXT NOT NULL,
    condition TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (photo_id, condition)
  );
`

export type FlickrCall = (method: string, params: Record<string, string | number>) => Promise<Record<string, unknown>>

interface AlbumInfo { id: string; title: string; description: string; count: number; created: number | null; updated: number | null; thumb: string }

// Flickr sends text fields either as a plain string or as { _content }
const text = (v: unknown): string =>
  typeof v === 'string' ? v : v && typeof v === 'object' && '_content' in v ? String((v as { _content: unknown })._content ?? '') : ''

/**
 * Every album on Flickr, in Flickr's order, and whether that really is all of them (#824). Complete only when Flickr gives the same total on
 * every page, no page comes back empty early, no album comes twice, and the number of albums is that total. Anything that removes albums, or
 * their marks, must go by `complete`: a page that came back short would otherwise look like albums deleted on Flickr.
 */
export async function readAlbumList(call: FlickrCall, nsid: string): Promise<{ albums: AlbumInfo[]; complete: boolean }> {
  const found = new Map<string, AlbumInfo>()
  let page = 1
  let pages = 1
  let total: number | null = null
  let sound = true
  while (page <= pages) {
    const data = await call('flickr.photosets.getList', { user_id: nsid, per_page: 500, page })
    const sets = data.photosets as { pages?: number | string; total?: number | string; photoset?: Record<string, unknown>[] } | undefined
    const said = sets?.total === undefined || !/^\d+$/.test(String(sets.total)) ? null : Number(sets.total)
    if (said === null || (total !== null && said !== total)) sound = false
    total = said
    pages = Math.max(pages, Number(sets?.pages ?? 1) || 1)
    const list = sets?.photoset ?? []
    if (page > 1 && list.length === 0) sound = false
    for (const s of list) {
      const id = String(s.id)
      if (!/^\d+$/.test(id) || found.has(id)) { sound = false; continue }
      found.set(id, {
        id, title: text(s.title), description: text(s.description),
        count: (Number(s.photos) || 0) + (Number(s.videos) || 0),
        created: Number(s.date_create) || null, updated: Number(s.date_update) || null,
        thumb: s.server && s.primary && s.secret ? `https://live.staticflickr.com/${s.server}/${s.primary}_${s.secret}_q.jpg` : ''
      })
    }
    page++
  }
  return { albums: [...found.values()], complete: sound && found.size === total }
}

interface Collected { known: boolean; any: boolean; ids: Set<string> }

// Which albums sit in a collection, anywhere in the tree. `known` is false when Flickr didn't give the tree: each album then keeps what the library
// has (#828). `any` is false when there are no collections at all.
async function readCollected(call: FlickrCall, nsid: string): Promise<Collected> {
  const unknown: Collected = { known: false, any: false, ids: new Set() }
  let data: Record<string, unknown>
  try { data = await call('flickr.collections.getTree', { user_id: nsid }) } catch { return unknown }
  if (!data.collections || typeof data.collections !== 'object') return unknown
  const top = (data.collections as { collection?: Record<string, unknown>[] }).collection ?? []
  const ids = new Set<string>()
  const walk = (c: Record<string, unknown>): void => {
    for (const s of (c.set as Record<string, unknown>[] | undefined) ?? []) ids.add(String(s.id))
    for (const sub of (c.collection as Record<string, unknown>[] | undefined) ?? []) walk(sub)
  }
  top.forEach(walk)
  return { known: true, any: top.length > 0, ids }
}

// The photos of one album, each once, and how many Flickr said there are in that same answer (null when it didn't say)
async function readAlbumPhotoIds(call: FlickrCall, nsid: string, albumId: string): Promise<{ ids: string[]; said: number | null }> {
  const ids = new Set<string>()
  let page = 1
  let pages = 1
  let said: number | null = null
  while (page <= pages) {
    const data = await call('flickr.photosets.getPhotos', { photoset_id: albumId, user_id: nsid, per_page: 500, page })
    const set = data.photoset as { pages?: number | string; total?: number | string; photo?: { id: string }[] } | undefined
    pages = Number(set?.pages ?? 1) || 1
    if (set?.total !== undefined && /^\d+$/.test(String(set.total))) said = Math.max(said ?? 0, Number(set.total))
    for (const p of set?.photo ?? []) ids.add(String(p.id))
    page++
  }
  return { ids: [...ids], said }
}

// More albums than this leaving at once is believed only when Flickr's album list says so twice (#828)
const LEAVING_ASKS_AGAIN = 3

export interface AlbumSyncOptions {
  nsid: string
  mode: 'full' | 'refresh'
  cancelled: () => boolean
  progress: (done: number, total: number) => void
}

// 'stopped' when it was cancelled part way (what was read so far is kept). 'partial' when Flickr's album list came back incomplete: the albums
// that came are saved, and none are removed (#824).
export async function syncAlbums(db: Database.Database, call: FlickrCall, opts: AlbumSyncOptions): Promise<'whole' | 'partial' | 'stopped'> {
  db.exec(ALBUMS_DDL)
  const { albums, complete } = await readAlbumList(call, opts.nsid)
  const stored = new Map((db.prepare('SELECT id, photo_count, date_update, in_collection FROM album').all() as { id: string; photo_count: number; date_update: number | null; in_collection: number }[]).map(r => [r.id, r]))
  let collected = await readCollected(call, opts.nsid)
  // "No collections" from an account that had some is asked again before it's believed (#828)
  if (collected.known && !collected.any && [...stored.values()].some(a => a.in_collection === 0)) collected = await readCollected(call, opts.nsid)
  const toRead = new Set(albums.filter(a => {
    if (opts.mode === 'full') return true
    const s = stored.get(a.id)
    return !s || s.photo_count !== a.count || (s.date_update ?? 0) !== (a.updated ?? 0)
  }).map(a => a.id))

  const upsert = db.prepare(`
    INSERT INTO album (id, title, description, photo_count, date_create, date_update, in_collection, thumb_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, photo_count = excluded.photo_count,
      date_create = excluded.date_create, date_update = excluded.date_update, in_collection = excluded.in_collection, thumb_url = excluded.thumb_url
  `)
  // With no collections at all, "in no collection" would flag every album, so it flags none. When Flickr couldn't say, each album stays as it was
  const inCollection = (id: string): number => !collected.known ? stored.get(id)?.in_collection ?? 1 : !collected.any || collected.ids.has(id) ? 1 : 0
  const saveInfo = (a: AlbumInfo, count = a.count, updated = a.updated): void => { upsert.run(a.id, a.title, a.description, count, a.created, updated, inCollection(a.id), a.thumb) }

  // Albums that did not change keep their photos; only their details are refreshed
  db.transaction(() => { for (const a of albums) if (!toRead.has(a.id)) saveInfo(a) })()

  const insertLink = db.prepare('INSERT OR IGNORE INTO album_photo (album_id, photo_id) VALUES (?, ?)')
  const clearLinks = db.prepare('DELETE FROM album_photo WHERE album_id = ?')
  const shortOf = db.prepare('SELECT got, said, date_update FROM album_short WHERE album_id = ?')
  const noteShort = db.prepare('INSERT OR REPLACE INTO album_short (album_id, got, said, date_update) VALUES (?, ?, ?, ?)')
  const forgetShort = db.prepare('DELETE FROM album_short WHERE album_id = ?')
  const isShort = (r: { ids: string[]; said: number | null }, a: AlbumInfo): boolean => r.ids.length < (r.said ?? a.count)
  let done = 0
  for (const a of albums) {
    if (!toRead.has(a.id)) continue
    if (opts.cancelled()) return 'stopped'
    let read = await readAlbumPhotoIds(call, opts.nsid, a.id)
    if (isShort(read, a)) {
      const again = await readAlbumPhotoIds(call, opts.nsid, a.id)
      if (!isShort(again, a) || again.ids.length > read.ids.length) read = again
    }
    const said = read.said ?? a.count
    const before = shortOf.get(a.id) as { got: number; said: number; date_update: number } | undefined
    // Fewer photos than Flickr says (#828): the photos, count and date from before stay, so the next update reads it again. The same short answer
    // from the next update too is believed, so an album whose numbers never add up isn't read forever.
    const short = isShort(read, a) && !(before && before.got === read.ids.length && before.said === said && before.date_update === (a.updated ?? 0))
    const old = stored.get(a.id)
    db.transaction(() => {
      if (short && old) saveInfo(a, old.photo_count, old.date_update)
      else { clearLinks.run(a.id); for (const id of read.ids) insertLink.run(a.id, id); saveInfo(a, a.count, short ? null : a.updated) }
      if (short) noteShort.run(a.id, read.ids.length, said, a.updated ?? 0); else forgetShort.run(a.id)
    })()
    done++
    opts.progress(done, toRead.size)
  }

  if (!complete) return 'partial'
  // Albums that are gone from Flickr. Many at once, or all of them, only when a second reading agrees (#828)
  const live = new Set(albums.map(a => a.id))
  const leaving = [...stored.keys()].filter(id => !live.has(id)).length
  if (leaving > LEAVING_ASKS_AGAIN || (leaving > 0 && live.size === 0)) {
    const again = await readAlbumList(call, opts.nsid)
    if (!again.complete) return 'partial'
    for (const a of again.albums) live.add(a.id)
  }
  db.transaction(() => {
    for (const id of stored.keys()) {
      if (live.has(id)) continue
      db.prepare('DELETE FROM album WHERE id = ?').run(id)
      clearLinks.run(id)
      forgetShort.run(id)
      db.prepare('DELETE FROM album_health_state WHERE album_id = ?').run(id)
      db.prepare('DELETE FROM album_kind WHERE album_id = ?').run(id)
      db.prepare('DELETE FROM album_fit_state WHERE key = ? OR key LIKE ?').run(id, `%|${id}`)   // marks fine for a May belong album, or a photo in it
    }
  })()
  return 'whole'
}
