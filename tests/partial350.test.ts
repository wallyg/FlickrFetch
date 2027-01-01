import { asked, replies } from './pretendFlickr'
import test, { before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { safeStorage } from 'electron'
import { openDatabase, getDb } from '../src/main/database'
import { saveToken } from '../src/main/auth'
import { forgetOwnerNsid } from '../src/main/owner'
import { loadSecrets } from '../src/main/secretStore'
import { syncAlbums } from '../src/main/albumSync'
import { followUpAfter, getTagIndexStatus, scanRunning, startTagScan } from '../src/main/tagIndex'
import { stayHere } from '../src/main/leaving'
import { addAlbum, addPhotos, addTag, libraryTables, memoryDb } from './helpers'

// #828: when Flickr answers only partly, a library update keeps what it knows. Every name is made up.

// ---- Albums, by themselves
type Album = { id: string; photos: string[]; count?: number; said?: number | null; updated?: number }
interface World { albums: Album[]; tree?: 'fails' | 'missing' | 'none' | string[]; lists?: Album[][]; trees?: World['tree'][] }
let calls: string[] = []
const flickr = (w: World) => async (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
  calls.push(method)
  if (method === 'flickr.collections.getTree') {
    const t = w.trees?.length ? w.trees.shift() : w.tree
    if (t === 'fails') throw new Error('no answer')
    if (t === 'missing') return {}
    return { collections: { collection: Array.isArray(t) ? [{ id: 'c', set: t.map(id => ({ id })) }] : [] } }
  }
  if (method === 'flickr.photosets.getPhotos') {
    const a = w.albums.find(x => x.id === params.photoset_id)!
    return { photoset: { pages: 1, ...(a.said === null ? {} : { total: a.said ?? a.count ?? a.photos.length }), photo: a.photos.map(id => ({ id })) } }
  }
  const list = w.lists?.length ? w.lists.shift()! : w.albums
  return { photosets: { pages: 1, total: list.length, photoset: list.map(a => ({ id: a.id, title: { _content: `Lakeport ${a.id}` }, description: { _content: '' }, photos: a.count ?? a.photos.length, date_update: a.updated ?? 5 })) } }
}
const opts = (mode: 'full' | 'refresh' = 'refresh') => ({ nsid: '1@N01', mode, cancelled: () => false, progress: () => undefined })
const sync = (d: ReturnType<typeof memoryDb>, w: World, mode?: 'full' | 'refresh') => { calls = []; return syncAlbums(d, flickr(w) as never, opts(mode)) }
const photosOf = (d: ReturnType<typeof memoryDb>, id: string): string => (d.prepare('SELECT photo_id AS p FROM album_photo WHERE album_id = ? ORDER BY photo_id').all(id) as { p: string }[]).map(r => r.p).join('')
const row = (d: ReturnType<typeof memoryDb>, id: string) => d.prepare('SELECT photo_count AS n, date_update AS at, in_collection AS c FROM album WHERE id = ?').get(id) as { n: number; at: number | null; c: number }
const listed = (d: ReturnType<typeof memoryDb>): string => (d.prepare('SELECT id FROM album ORDER BY id').all() as { id: string }[]).map(r => r.id).join('')

for (const tree of ['fails', 'missing'] as const) test(`collections ${tree === 'fails' ? 'that Flickr can’t give' : 'left out of the answer'}: each album stays as it was, a new one isn’t flagged`, async () => {
  const d = memoryDb(), albums = [{ id: '1', photos: ['a'] }, { id: '2', photos: ['b'] }]
  await sync(d, { albums, tree: ['1'] })
  assert.deepEqual([row(d, '1').c, row(d, '2').c], [1, 0])
  await sync(d, { albums: [...albums, { id: '3', photos: ['c'] }], tree })
  assert.deepEqual([row(d, '1').c, row(d, '2').c, row(d, '3').c], [1, 0, 1])
})
test('“no collections” is asked twice when there were some, and then believed', async () => {
  const d = memoryDb(), albums = [{ id: '1', photos: ['a'] }, { id: '2', photos: ['b'] }]
  await sync(d, { albums, tree: ['1'] })
  await sync(d, { albums, trees: ['none', ['1']] }); assert.equal(row(d, '2').c, 0, 'the second answer had them')
  await sync(d, { albums, trees: ['none', 'fails'] }); assert.equal(row(d, '2').c, 0, 'no second answer')
  await sync(d, { albums, trees: ['none', 'none'] }); assert.equal(row(d, '2').c, 1)
  await sync(d, { albums, tree: 'none' }); assert.equal(calls.filter(c => c.includes('getTree')).length, 1, 'an account without collections is asked once')
})

test('an album that comes back short keeps its photos, count and date, and is read again next time', async () => {
  const d = memoryDb()
  await sync(d, { albums: [{ id: '1', photos: ['a', 'b', 'c'] }], tree: 'none' })
  await sync(d, { albums: [{ id: '1', photos: ['a'], count: 4, updated: 9 }], tree: 'none' })
  assert.equal(calls.filter(c => c.includes('photosets.getPhotos')).length, 2, 'read once more first')
  assert.equal(photosOf(d, '1'), 'abc'); assert.deepEqual([row(d, '1').n, row(d, '1').at], [3, 5])
  await sync(d, { albums: [{ id: '1', photos: ['a', 'b', 'c', 'd'], updated: 9 }], tree: 'none' })
  assert.equal(photosOf(d, '1'), 'abcd'); assert.deepEqual([row(d, '1').n, row(d, '1').at], [4, 9])
})
test('the same short answer in the next update is believed, so an odd album isn’t read forever', async () => {
  const d = memoryDb(), odd = { albums: [{ id: '1', photos: ['a', 'b'], count: 4, updated: 9 }], tree: 'none' as const }
  await sync(d, { albums: [{ id: '1', photos: ['a', 'b', 'c'] }], tree: 'none' })
  await sync(d, odd); assert.equal(photosOf(d, '1'), 'abc')
  await sync(d, odd); assert.equal(photosOf(d, '1'), 'ab')
  await sync(d, odd); assert.equal(calls.some(c => c.includes('photosets.getPhotos')), false)
})
test('a new album that comes back short keeps what came and is read again; one without a total goes by the album list', async () => {
  const d = memoryDb()
  await sync(d, { albums: [{ id: '1', photos: ['a'], count: 3 }], tree: 'none' })
  assert.equal(photosOf(d, '1'), 'a'); assert.equal(row(d, '1').at, null)
  await sync(d, { albums: [{ id: '1', photos: ['a', 'b', 'c'], said: null }], tree: 'none' })
  assert.equal(photosOf(d, '1'), 'abc'); assert.equal(row(d, '1').at, 5)
  await sync(d, { albums: [{ id: '1', photos: ['a'], count: 3, said: null, updated: 8 }], tree: 'none' })
  assert.equal(photosOf(d, '1'), 'abc')
})

test('all albums, or many at once, leave only when Flickr says so twice', async () => {
  const d = memoryDb(), five = ['1', '2', '3', '4', '5'].map(id => ({ id, photos: [id] }))
  await sync(d, { albums: five, tree: 'none' })
  await sync(d, { albums: five, lists: [[], five], tree: 'none' }); assert.equal(listed(d), '12345')
  await sync(d, { albums: five, lists: [five.slice(0, 1), five.slice(0, 4)], tree: 'none' }); assert.equal(listed(d), '1234', 'gone from both lists')
  assert.equal(await sync(d, { albums: [], tree: 'none' }), 'whole'); assert.equal(listed(d), '')
  await sync(d, { albums: five.slice(0, 1), tree: 'none' })
  await sync(d, { albums: five, lists: [[], five], tree: 'none' }); assert.equal(listed(d), '1', 'even an only album')
})

// ---- Rebuild and Update, against a pretend Flickr
const db = (): NonNullable<ReturnType<typeof getDb>> => getDb()!
const meta = (key: string, value: string): void => { db().prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
const metaOf = (key: string): string | undefined => (db().prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(key) as { value: string } | undefined)?.value
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))
let ended: { phase: string; error?: string }[] = []
const win = (): never => ({ webContents: { send: (c: string, p?: { phase?: string; error?: string }) => { if (c === 'tags:scanProgress' && p?.phase && ['done', 'error', 'cancelled'].includes(p.phase)) ended.push({ phase: p.phase, error: p.error }) } } }) as never
const run = async (mode: 'full' | 'refresh'): Promise<{ phase: string; error?: string }> => {
  ended = []; asked.length = 0
  assert.equal(startTagScan(mode, win).started, true)
  for (let i = 0; i < 2000 && (scanRunning() || ended.length === 0); i++) await sleep(2)
  return ended[0]
}
const photo = (id: string) => ({ id, title: 'Pier', tags: 'lakeport', datetaken: '2012-01-01 10:00:00', dateupload: '1325412000', lastupdate: '1325412000', ispublic: 1, isfriend: 0, isfamily: 0, media: 'photo' })
const count = (): number => (db().prepare('SELECT COUNT(*) AS n FROM tag_indexed_photo').get() as { n: number }).n
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => String(i + 1))

before(async () => {
  const flip = (t: string): string => t.split('').reverse().join('')
  Object.assign(safeStorage, { isEncryptionAvailable: () => true, encryptString: (t: string) => Buffer.from(flip(t), 'utf-8'), decryptString: (b: Buffer) => flip(b.toString('utf-8')) })
  await loadSecrets([])
  saveToken({ accessToken: 'a', accessTokenSecret: 'b', nsid: '1@N01', username: 'me', realname: 'Me', perms: 'read' }); forgetOwnerNsid()
})
let n = 0
beforeEach(() => {
  openDatabase(`partial${++n}@N00`); libraryTables(db()); getTagIndexStatus()
  addPhotos(db(), ids(20).map(id => ({ id, title: 'Pier', taken: '2012-01-01' })))
  db().prepare('UPDATE photo_meta SET has_tags = 1, tags_verified = 1').run()
  const tag = addTag(db(), 'Lakeport', ids(20)); db().prepare("INSERT INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, 'Lakeport', 'lakeport')").run(tag)
  for (const id of ids(20)) db().prepare('INSERT INTO tag_indexed_photo (photo_id, last_update, scan_id) VALUES (?, 0, 1)').run(id)
  for (const [k, v] of [['last_scan_start', '1'], ['scan_id', '1'], ['last_scan_at', '1000'], ['last_full_scan_at', '1000'], ['has_photo_meta', '1'], ['last_sweep_day', new Date().toDateString()]]) meta(k, v)
  followUpAfter.ms = 30; stayHere()
  replies['flickr.photos.recentlyUpdated'] = () => ({ photos: { pages: 1, total: 0, photo: [] } })
  replies['flickr.photosets.getList'] = () => ({ photosets: { page: 1, pages: 1, total: 0, photoset: [] } })
  replies['flickr.collections.getTree'] = () => ({ collections: { collection: [] } })
  replies['flickr.tags.getListUserRaw'] = () => ({ who: { tags: { tag: [] } } })
})
const library = (photos: string[], totals: (number | undefined)[]): void => {
  let k = 0
  replies['flickr.people.getPhotos'] = p => { const total = totals[Math.min(k++, totals.length - 1)]; return { photos: { pages: 1, ...(total === undefined ? {} : { total }), photo: p.get('per_page') === '1' ? [] : photos.map(photo) } } }
}

test('a Rebuild whose answer has no total removes nothing and says so', async () => {
  library([], [undefined]); const a = await run('full')
  assert.equal(a.phase, 'error'); assert.match(a.error ?? '', /nothing was removed/); assert.equal(count(), 20)
  library(ids(3), [undefined]); assert.equal((await run('full')).phase, 'error'); assert.equal(count(), 20)
})
test('a Rebuild that finds far fewer photos asks Flickr again: kept when it disagrees, removed when it’s true', async () => {
  library(ids(3), [3, 20]); assert.equal((await run('full')).phase, 'error'); assert.equal(count(), 20)
  library([], [0, 20]); assert.equal((await run('full')).phase, 'error'); assert.equal(count(), 20, 'none at all')
  library(ids(3), [3, undefined]); assert.equal((await run('full')).phase, 'error'); assert.equal(count(), 20)
  library(ids(3), [3, 3]); assert.equal((await run('full')).phase, 'done'); assert.equal(count(), 3)
})
test('an ordinary Rebuild removes the few that are gone without asking again', async () => {
  library(ids(18), [18]); assert.equal((await run('full')).phase, 'done'); assert.equal(count(), 18)
  assert.equal(asked.filter(a => a === 'flickr.people.getPhotos').length, 1)
})

test('a Rebuild whose list is only a little short keeps the photos it left out, and removes only those Flickr says are gone', async () => {
  library(ids(17), [20])   // within what a shifting list is allowed
  const began = Date.now(), slips = new Set<string>()
  replies['flickr.photos.getInfo'] = p => {
    if (p.get('photo_id') === '18') throw new Error('no answer')
    if (p.get('photo_id') === '19') throw new Error('Photo "19" not found (invalid ID)')
    if (!slips.has('20')) { slips.add('20'); throw new Error('Photo "20" not found (invalid ID)') }   // one wrong answer, then the right one
    return { photo: { id: p.get('photo_id') } }
  }
  assert.equal((await run('full')).phase, 'done')
  assert.deepEqual((db().prepare("SELECT photo_id AS p FROM tag_indexed_photo WHERE photo_id IN ('18', '19', '20') ORDER BY photo_id").all() as { p: string }[]).map(r => r.p), ['18', '20'])
  assert.equal(count(), 19)
  assert.ok(Date.now() - began < 900, 'no pauses of a second between tries')
  library(ids(17), [20]); assert.equal((await run('full')).phase, 'done'); assert.equal(count(), 19, 'the next Rebuild keeps them too')
  delete replies['flickr.photos.getInfo']
})

test('an Update given fewer changed photos than Flickr says looks from the same moment next time, once', async () => {
  library(ids(20), [20])
  replies['flickr.photos.recentlyUpdated'] = () => ({ photos: { pages: 1, total: 3, photo: ids(1).map(photo) } })
  assert.equal((await run('refresh')).phase, 'done'); assert.equal(metaOf('last_scan_start'), '1')
  assert.equal((await run('refresh')).phase, 'done'); assert.notEqual(metaOf('last_scan_start'), '1', 'the same number again is how Flickr counts')
})
test('an Update keeps Flickr’s photo total and the typed tags when an answer leaves them out', async () => {
  library(ids(20), [20]); await run('refresh'); assert.equal(metaOf('flickr_total'), '20')
  library(ids(20), [undefined]); await run('refresh'); assert.equal(metaOf('flickr_total'), '20')
  assert.equal((db().prepare('SELECT COUNT(*) AS n FROM tag_raw').get() as { n: number }).n, 1)
})
