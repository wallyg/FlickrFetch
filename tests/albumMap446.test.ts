import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { farFromRest, km, kmLabel } from '../src/shared/albumFar'
import { albumFarFor, type MapPoint } from '../src/main/mapPoints'
import { addAlbum, addPhotos, memoryDb } from './helpers'

// #446: the map of one album, with its photos placed far from the rest. The rule is the one the library trial chose (option 4).
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
const around = (prefix: string, lat: number, lon: number, n: number): { id: string; lat: number; lon: number }[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, lat: lat + (i % 5) * 0.002, lon: lon + Math.floor(i / 5) * 0.002 }))

test('distances are along the Earth: Rome to Florence is about 230 km', () => {
  const d = km({ lat: 41.9, lon: 12.5 }, { lat: 43.77, lon: 11.25 })
  assert.ok(d > 220 && d < 240, String(d))
  assert.equal(kmLabel(1903.4), '1,903 km')
})

test('one photo placed in Spain, in an album taken in Rome, is listed', () => {
  const album = [...around('r', 41.9, 12.5, 30), { id: 'spain', lat: 40.4, lon: -3.7 }]
  const r = farFromRest(album)
  assert.deepEqual(r.far.map(f => f.id), ['spain'])
  assert.ok(r.far[0].km > 1300)
})

test('an album with two real places is not broken: a day trip with many photos stays quiet', () => {
  const album = [...around('r', 41.9, 12.5, 200), ...around('f', 43.77, 11.25, 40)]
  assert.deepEqual(farFromRest(album).far, [])
})

test('a few photos far away but together (each with 3 others nearby) are listed only when more than 300 km off', () => {
  const near = [...around('r', 41.9, 12.5, 30), ...around('t', 42.4, 12.1, 4)]   // four together, about 65 km away: a short trip
  assert.deepEqual(farFromRest(near).far, [])
  const farAway = [...around('r', 41.9, 12.5, 60), ...around('ny', 40.7, -74, 4)]   // four together, but across the ocean (under 10% of the album)
  assert.equal(farFromRest(farAway).far.length, 4)
  const three = [...around('r', 41.9, 12.5, 30), ...around('t', 42.4, 12.1, 3)]   // three together: each has only 2 others nearby, so each is alone
  assert.equal(farFromRest(three).far.length, 3)
})

test('fewer than 5 photos with a location: nothing to compare', () => {
  assert.deepEqual(farFromRest(around('a', 1, 1, 4)), { far: [], farKm: 0, middle: null })
})

test('the album list uses the Map\'s photos, so a 0, 0 location is never counted, and says how many have none', () => {
  const db = memoryDb()
  addPhotos(db, [...around('r', 41.9, 12.5, 6).map(s => ({ id: s.id, lat: s.lat, lon: s.lon })), { id: 'spain', lat: 40.4, lon: -3.7 }, { id: 'none' }, { id: 'zero', lat: 0, lon: 0 }])
  addAlbum(db, 'A', 'Rome', ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'spain', 'none', 'zero'])
  const pts: MapPoint[] = [...around('r', 41.9, 12.5, 6), { id: 'spain', lat: 40.4, lon: -3.7 }].map(s => ({ ...s, taken: 0, posted: 0, privacy: 0, video: false, acc: 16 }))
  const r = albumFarFor(db, pts, 'A')
  assert.equal(r.total, 9); assert.equal(r.located, 7); assert.equal(r.farCount, 1)
  assert.equal(r.far[0].id, 'spain'); assert.equal(r.far[0].country, 'Spain')
})

test('the album page opens the Map with only this album, and the Map lists the far photos beside it', () => {
  const page = read('src/renderer/pages/MainPage.tsx')
  const map = read('src/renderer/components/MapPanel.tsx')
  assert.match(page, /<Icon name="pin" size=\{albumIconsOnly \? 20 : undefined\} \/>\{albumIconsOnly \? '' : ' Show on the Map'\}/)   // just the pin in a narrow window (3.31 UAT)
  // 3.31 UAT: its own button beside Select photos, not hidden in ⋯ (which keeps only Clear download records)
  const header = page.slice(page.indexOf("view === 'album-detail' && selectedAlbum && ("), page.indexOf('Clear download records'))
  assert.ok(header.indexOf('Show on the Map') > header.indexOf('setAlbumSelectMode(true)'), 'Show on the Map comes after Select photos, which pairs with Download album')
  assert.ok(header.indexOf('Show on the Map') < header.indexOf('setShowAlbumOverflow(o => !o)'), 'and not inside the ⋯ menu')
  assert.match(page, /openMap\(\{ from: selectedAlbum\.title \|\| 'the album', filter: \{ albumIds: \[selectedAlbum\.id\] \}/)
  assert.match(map, /const farAlbum = albums\.length === 1 \? albums\[0\]\.id : null/)
  assert.match(map, /<b>Far from the rest \(\{n\(far\.farCount\)\}\)<\/b>/)
  assert.match(map, /from where most of this album was taken/)
  assert.ok(!/This one is fine/.test(map), 'the list helps you look; fixes happen on Flickr')
})

// 3.31 UAT: a Paris and London trip album listed every London photo, because a place-album rule ran on every album (Dana's re-trial, option F)
test('a trip album with two cities lists only its small far groups (airports, home), not the second city', () => {
  const trip = [...around('p', 48.86, 2.35, 1800), ...around('l', 51.5, -0.12, 1100), ...around('lga', 40.77, -73.87, 8), ...around('yyz', 43.68, -79.63, 4), ...around('h', 40.65, -73.95, 3)]
  const far = farFromRest(trip, 'date').far.map(f => f.id)
  assert.equal(far.length, 15)
  assert.ok(far.every(id => !id.startsWith('l') || id.startsWith('lga')), 'no London photo is listed')
  assert.equal(farFromRest(trip, 'anything').far.length, 15)
})

test('in a place album, a big far group stays quiet even past 300 km; a small one is still listed', () => {
  const twoCities = [...around('a', 41.9, 12.5, 100), ...around('b', 45.46, 9.19, 40)]   // Rome and Milan, about 480 km: 29% of the album
  assert.deepEqual(farFromRest(twoCities, 'place').far, [])
  const slip = [...around('a', 41.9, 12.5, 100), ...around('ny', 40.7, -74, 5)]   // a batch placed across the ocean: under 10%
  assert.equal(farFromRest(slip, 'place').far.length, 5)
})

test('in a trip or subject album, a group under 2% of the album is listed, a bigger one is not', () => {
  const big = [...around('a', 41.9, 12.5, 300), ...around('ny', 40.7, -74, 5)]   // 5 of 305: under 2%
  assert.equal(farFromRest(big, 'tag').far.length, 5)
  const small = [...around('a', 41.9, 12.5, 100), ...around('ny', 40.7, -74, 5)]   // 5 of 105: about 5%, an outing, not a slip
  assert.deepEqual(farFromRest(small, 'tag').far, [])
})
