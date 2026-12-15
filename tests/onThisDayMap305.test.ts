import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { albumsDb } from '../src/main/albumDb'
import { dayView } from '../src/main/dateViews'
import { cleanFilter, matchingSpots, passes, type MapPoint } from '../src/main/mapPoints'
import { boundsOf, clusterSpots, fitMaxZoom, fitView } from '../src/shared/mapGeo'
import { countOf } from '../src/shared/counts'
import { addPhotos, tagTables } from './helpers'

// #305: the On This Day map. The Map can show one month and day in every year, every screen opens the Map the same way, the map fits the
// photos without zooming into a plain square, and the count under the card matches the dots.
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
const pt = (id: string, lat: number, lon: number, taken: number): MapPoint => ({ id, lat, lon, taken, posted: 0, privacy: 0, video: false, acc: 16 })

test('the Map can show photos taken on one month and day in any year, early morning included (#324 stays out of here)', () => {
  const pts = [pt('a', 40, -74, 20151213), pt('b', 40, -74, 20191213), pt('c', 40, -74, 20191212), pt('d', 40, -74, 0)]
  const f = { monthDay: 1213 }
  assert.deepEqual(pts.filter(p => passes(p, f)).map(p => p.id), ['a', 'b'])
  assert.deepEqual(pts.filter(p => passes(p, { monthDay: 1213, skipYear: 2019 })).map(p => p.id), ['a'])   // today leaves out this year, as On This Day does
  // The day comes from the date taken as written, so a photo at 4:43 in the morning stays on its own day (the Photostream's #324 is a time zone question)
  openDatabase('map305@N00')
  const db = getDb()!
  tagTables(db); albumsDb()
  addPhotos(db, [{ id: 'early', taken: '2015-12-13 04:43:00', lat: 40.7, lon: -74 }])
  assert.equal(dayView({ month: 12, day: 13, scope: 'all' }).total, 1)
})

test('only a real month and day get through to the Map', () => {
  assert.deepEqual(cleanFilter({ monthDay: 1213, skipYear: 2026 }), { monthDay: 1213, skipYear: 2026 })
  assert.deepEqual(cleanFilter({ monthDay: 1332 }), {})
  assert.deepEqual(cleanFilter({ monthDay: 1300 }), {})
  assert.deepEqual(cleanFilter({ skipYear: 12 }), {})
})

test('the photos that match, as plain spots for fitting the map, newest first', () => {
  const pts = [pt('old', 48.85, 2.35, 20101213), pt('new', 40.7, -74, 20201213), pt('other', 1, 1, 20201212)]
  const r = matchingSpots(pts, { monthDay: 1213 })
  assert.equal(r.total, 2)
  assert.deepEqual(r.spots.map(s => s.id), ['new', 'old'])
})

test('fitting the map: every photo shows, a single town stops at about country level, and the box can cross the date line', () => {
  const nyParis = boundsOf([{ lat: 40.7, lon: -74 }, { lat: 48.85, lon: 2.35 }])!
  const v = fitView(nyParis, 800, 500, fitMaxZoom(false))
  assert.ok(v.zoom > 1 && v.zoom < 5, `zoom ${v.zoom}`)
  assert.ok(v.centre.lon > -74 && v.centre.lon < 2.35)
  const town = boundsOf([{ lat: 40.7, lon: -74 }, { lat: 40.71, lon: -74.01 }])!
  assert.equal(fitView(town, 800, 500, fitMaxZoom(false)).zoom, 5)    // the outlines only: about country level, not a plain square with a dot
  assert.equal(fitView(town, 800, 500, fitMaxZoom(true)).zoom, 13)    // with the street map: about neighborhood level
  const fiji = boundsOf([{ lat: -17, lon: 178 }, { lat: -16.5, lon: -179.8 }])!
  assert.ok(fiji.west > fiji.east, 'the box crosses the date line instead of spanning the whole world')
  assert.equal(boundsOf([]), null)
})

test('the card groups close dots into numbered circles', () => {
  const c = clusterSpots([{ id: 'a', lat: 40.7, lon: -74 }, { id: 'b', lat: 40.71, lon: -74 }, { id: 'c', lat: 48.85, lon: 2.35 }], 3)
  assert.deepEqual(c.map(x => x.n).sort(), [1, 2])
})

test('the location count under the card counts the way the Map does, and says how many sit at 0, 0', () => {
  openDatabase('map305b@N00')
  const db = getDb()!
  tagTables(db); albumsDb()
  addPhotos(db, [
    { id: 'l1', taken: '2015-12-13 10:00:00', lat: 40.7, lon: -74 },
    { id: 'l2', taken: '2016-12-13 10:00:00', lat: 0, lon: 0 },
    { id: 'l3', taken: '2017-12-13 10:00:00' }
  ])
  const v = dayView({ month: 12, day: 13, scope: 'all' })
  assert.equal(v.insights.withLocation, 1)
  assert.equal(v.insights.atZero, 1)
  assert.equal(countOf(1, 'more is', 'more are'), '1 more is')
})

test('every screen opens the Map one way: filters replaced, fitted or marked, and a Back link that lasts while you stay', () => {
  const page = read('src/renderer/pages/MainPage.tsx')
  const map = read('src/renderer/components/MapPanel.tsx')
  const otd = read('src/renderer/components/OnThisDayPanel.tsx')
  assert.match(page, /const openMap = \(a: Omit<MapArrival, 'nonce'>, back: \{ label: string; view: MainView \}\): void =>/)
  assert.match(page, /openMap\(\{ from: 'Health Check', filter: \{\}, mark: \{ lat, lon \} \}/)
  assert.match(page, /openMap\(\{ from: 'On This Day', filter, albums \}, \{ label: 'On This Day', view: 'onthisday' \}\)/)
  assert.match(map, /setMonthDay\(a\.monthDay \?\? null\); setSkipYear\(a\.skipYear \?\? null\)/)
  assert.match(map, /void fitTo\(a\)/)
  assert.match(map, /if \(backTo\) return\s*\n\s*setMarker\(null\)/)   // the mark goes with the way back
  assert.match(map, /if \(fromTrip\.current\) \{ fromTrip\.current = false; clearAll\(\) \}/)   // and so do the trip's filters (3.31 walk)
  // A fit asked for before the box has a size, or followed by a resize before you touch the map, is done again (3.31 UAT: "0 in view")
  assert.match(map, /if \(!measured\.current\) return   \/\/ the size watcher fits it/)
  assert.match(map, /if \(lastFit\.current\) \{\s*\n\s*const v = fitView\(lastFit\.current, next\.w, next\.h/)
  assert.match(map, /The place from \{marker\.from\} is marked\./)
  assert.match(map, /Taken on \$\{dayLabel\}, any year/)
  assert.match(map, /Zoom to show all \{n\(data\.matching\)\}/)
  // On This Day: a still picture that opens the Map, a link in the folded line, and On the Map in the Open menus
  assert.match(otd, /<DayMapCard filter=\{mine \? mapFilter : \{ \.\.\.mapFilter, owner: owner\?\.nsid \}\} onOpen=\{mine \? showDayOnMap : undefined\}/)
  assert.match(otd, /key: 'map', label: 'On the Map', disabled: located === 0/)
  assert.match(otd, /title="Open these photos on the Map">\{locatedText\}<\/button>/)
  assert.ok(!/canvas[^>]*onWheel/.test(read('src/renderer/components/DayMapCard.tsx')), 'the card never catches the scroll')
})
