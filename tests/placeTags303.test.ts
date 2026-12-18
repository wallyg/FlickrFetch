import test from 'node:test'
import assert from 'node:assert/strict'
import { detectPlaceTags, confirmPlaceTag, confirmedPlaceTags } from '../src/main/placeTags'
import { addPhotos, addTag, memoryDb, type PhotoRow } from './helpers'

// #303: No country or state tag learns each place's tag from your own photos and lists the public photos there without it
const LA = { lat: 34.05, lon: -118.24 }, TOKYO = { lat: 35.68, lon: 139.69 }
const ids = (p: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`)
function library(): ReturnType<typeof memoryDb> {
  const db = memoryDb()
  const rows: PhotoRow[] = [...ids('ca', 30).map(id => ({ id, ...LA })), ...ids('jp', 30).map(id => ({ id, ...TOKYO })),
    { id: 'gap', ...LA }, { id: 'family', ...LA, privacy: 3 }, { id: 'border', ...LA }, { id: 'jpgap', ...TOKYO }]
  addPhotos(db, rows)
  addTag(db, 'California', ids('ca', 30))
  addTag(db, 'CA', ids('ca', 20))
  addTag(db, 'Japan', [...ids('jp', 30), 'border'])   // a photo with another place's tag is left alone
  return db
}

test('the learned tag is suggested for public photos without any of the place\'s tags; private and border photos are left out', () => {
  const r = detectPlaceTags(library(), 'public')
  const ca = r.drafts.find(d => d.place.name === 'California')!
  assert.equal(ca.display, 'California', 'the place\'s own name, also the most used')
  assert.deepEqual(ca.place.tags, ['California', 'CA'])
  assert.deepEqual(r.photoIds.get(ca.tag), ['gap'])
  assert.equal(ca.place.confirmed, false)
  const jp = r.drafts.find(d => d.place.name === 'Japan')!
  assert.deepEqual(r.photoIds.get(jp.tag), ['jpgap'])
})

test('All photos includes the ones that aren\'t public; a confirmed tag is the one suggested and can be forgotten', () => {
  const db = library()
  const ca = (): ReturnType<typeof detectPlaceTags>['drafts'][number] => detectPlaceTags(db, 'all').drafts.find(d => d.place.name === 'California')!
  assert.deepEqual(detectPlaceTags(db, 'all').photoIds.get(ca().tag)?.sort(), ['family', 'gap'])
  confirmPlaceTag(db, 'state:California', 'CA')
  assert.equal(ca().display, 'CA')
  assert.equal(ca().place.confirmed, true)
  assert.deepEqual(confirmedPlaceTags(db), [{ place: 'state:California', name: 'California', tag: 'CA' }])
  confirmPlaceTag(db, 'state:California', null)
  assert.equal(ca().place.confirmed, false)
})

test('a place with fewer than 20 located photos is never judged', () => {
  const db = memoryDb()
  addPhotos(db, [...ids('ca', 10).map(id => ({ id, ...LA })), { id: 'gap', ...LA }])
  addTag(db, 'California', ids('ca', 10))
  assert.equal(detectPlaceTags(db, 'public').drafts.length, 0)
})

test('a tag you type for a place counts as its tag, so photos that already have it are not listed', () => {
  const db = library()
  addTag(db, 'Golden State', ['gap'])
  confirmPlaceTag(db, 'state:California', 'Golden State')
  const ca = detectPlaceTags(db, 'public').drafts.find(d => d.place.name === 'California')
  assert.equal(ca, undefined, 'the only gap already has the tag you chose')
})

test('3.35 UAT: only true names count for a state, so a region on most of its photos (Bay Area) never stands in for it; a country counts its short form, never a part of it', () => {
  const db = memoryDb()
  const SF = { lat: 37.77, lon: -122.42 }, LONDON = { lat: 51.5, lon: -0.12 }
  addPhotos(db, [...ids('sf', 30).map(id => ({ id, ...SF })), ...ids('la', 10).map(id => ({ id, ...LA })), { id: 'bayOnly', ...SF },
    ...ids('uk', 30).map(id => ({ id, ...LONDON })), { id: 'englandOnly', ...LONDON }])
  addTag(db, 'California', [...ids('sf', 30), ...ids('la', 10)])
  addTag(db, 'Bay Area', [...ids('sf', 30), 'bayOnly'])                        // on most California photos, all inside California
  addTag(db, 'UK', ids('uk', 30)); addTag(db, 'England', [...ids('uk', 30), 'englandOnly'])
  const r = detectPlaceTags(db, 'public')
  const ca = r.drafts.find(d => d.place.name === 'California')!
  assert.deepEqual(ca.place.tags, ['California'], 'Bay Area is not a name for California')
  assert.deepEqual(r.photoIds.get(ca.tag), ['bayOnly'], 'a Bay Area photo without California is listed')
  const uk = r.drafts.find(d => d.place.name === 'United Kingdom')!
  assert.deepEqual(uk.place.tags, ['UK'], 'UK is the short name; England is a part of it, not a name for it (the owner)')
  assert.deepEqual(r.photoIds.get(uk.tag), ['englandOnly'])
})

test('3.35 UAT: a state whose name Flickr spells oddly shows its own spelling', () => {
  const db = memoryDb()
  const MIAMI = { lat: 25.76, lon: -80.19 }
  addPhotos(db, [...ids('fl', 30).map(id => ({ id, ...MIAMI })), { id: 'flgap', ...MIAMI }])
  addTag(db, 'Flo-Rida', ids('fl', 30))   // Flickr's own spelling of the tag florida
  const fl = detectPlaceTags(db, 'public').drafts.find(d => d.place.name === 'Florida')
  assert.equal(fl?.display, 'Florida')
})
