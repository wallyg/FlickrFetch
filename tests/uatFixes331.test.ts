import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeEntities } from '../src/shared/description'
import { clusterSpots } from '../src/shared/mapGeo'
import { albumMediaCounts } from '../src/main/mapPoints'
import { addAlbum, addPhotos, memoryDb } from './helpers'

// The 3.31 UAT fix pass: Tess's checklist and walk, and the owner's own pass
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

test('On This Day: each hour label sits under its own hour, not spread edge to edge', () => {
  const otd = read('src/renderer/components/OnThisDayPanel.tsx')
  assert.ok(!/justifyContent: 'space-between'[^\n]*<span>12 am<\/span><span>6 am<\/span>/.test(otd), 'the four labels are no longer spread across the width')
  assert.match(otd, /const HOUR_MARKS = \[0, 6, 12, 18\]/)
  assert.match(otd, /left: `\$\{hourCentre\(h\)\}%`/)
  // the middle of bar h of 24: 6 pm (18) sits three quarters of the way across, not at the right edge
  const centre = (h: number): number => ((h + 0.5) / 24) * 100
  assert.ok(Math.abs(centre(18) - 77.08) < 0.01)
  assert.ok(Math.abs(centre(12) - 52.08) < 0.01)
})

test('On This Day: four columns in a wide band, two by two when narrower, one when small; all four cards on every day', () => {
  const otd = read('src/renderer/components/OnThisDayPanel.tsx')
  assert.match(otd, /const BAND_WIDE = 'minmax\(180px, 1fr\) minmax\(160px, 1fr\) minmax\(200px, 1\.2fr\) minmax\(260px, 1\.6fr\)'/)
  assert.match(otd, /bandW >= 830 \? BAND_WIDE : bandW >= 440 \? 'repeat\(2, minmax\(0, 1fr\)\)' : 'minmax\(0, 1fr\)'/)
  assert.match(otd, /const TOP_YEARS = 8/)
  assert.match(otd, /None of these photos have tags\./)
  assert.match(otd, /None of these photos show what time they were taken\./)
  assert.ok(!/insightStack/.test(otd), 'tags and time no longer share a stacked column')
  assert.match(otd, /ins\.topTags\.slice\(0, 6\)/)
  assert.match(otd, /aria-pressed=\{on\}/)   // a screen reader hears which tag is on
  assert.match(otd, /height: 40 \}\}>/)   // a shorter chart
})

test('Discover › Groups: web codes in group names become characters', () => {
  assert.equal(decodeEntities('&gt;&gt; Visit Paris'), '>> Visit Paris')
  assert.equal(decodeEntities('AIA 150: America&#039;s Favorite Architecture'), "AIA 150: America's Favorite Architecture")
  assert.match(read('src/main/flickr.ts'), /name: decodeEntities\(String\(g\.name \?\? ''\)\)/)
})

test('the small map never draws one circle on top of another', () => {
  // two groups on either side of a grid line, 2 and 125 photos, used to land on top of each other
  const spots = [...Array.from({ length: 125 }, () => ({ lat: 40.70, lon: -74.0 })), { lat: 40.72, lon: -73.98 }, { lat: 40.72, lon: -73.98 }]
  const groups = clusterSpots(spots, 5, 40)
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) assert.ok(Math.hypot(groups[i].x - groups[j].x, groups[i].y - groups[j].y) >= 40)
  assert.equal(groups.reduce((a, g) => a + g.n, 0), 127)
  const sorted = clusterSpots([{ lat: 40.7, lon: -74 }, { lat: 40.7, lon: -74 }, { lat: 48.85, lon: 2.35 }], 3)
  assert.deepEqual(sorted.map(g => g.n), [1, 2], 'the biggest is drawn last, so its number shows')
})

test('an album opened from Health Check counts its videos apart', () => {
  const db = memoryDb()
  addPhotos(db, [{ id: 'p1' }, { id: 'p2' }, { id: 'v1', media: 'video' }, { id: 'v2', media: 'video' }, { id: 'v3', media: 'video' }])
  addAlbum(db, 'a', 'Videos 2', ['p1', 'p2', 'v1', 'v2', 'v3'])
  assert.deepEqual(albumMediaCounts(db, 'a'), { photos: 2, videos: 3, located: 0 })
  assert.deepEqual(albumMediaCounts(db, 'none'), { photos: 0, videos: 0, located: 0 })
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(page, /getAlbumMediaCounts\(id\)/)
  assert.match(page, /selectedAlbum\.photoCount \+ selectedAlbum\.videoCount > 0/)   // a videos-only album still shows its count
})

test('Discover: whichever tab of a person is showing loads itself, however you got there', () => {
  const dp = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(dp, /else if \(userTab === 'collections' && !collectionsError\) void loadCollections\(\)/)
  assert.ok(!/setUserTab\('collections'\); void loadCollections\(\)/.test(dp), 'the tab buttons only switch tabs; the effect loads')
  assert.match(dp, /\{counting \? 'Counting…' : <>\{agoLabel\(updatedAt, clock\)\}/)   // no "Updated just now" while the tiles still count
})

test('smaller fixes: the Uploaded label fits, a one-day range reads as one day, Explore says Select photos', () => {
  assert.match(read('src/renderer/components/PhotoDetail.tsx'), /width: '64px',   \/\/ fits "Uploaded"/)
  assert.match(read('src/renderer/components/PhotoGridShared.tsx'), /if \(min && max && min === max\) return `\$\{label\} on \$\{fmt\(min\)\}`/)
  assert.match(read('src/renderer/components/DiscoverExplore.tsx'), />Select photos<\/button>/)
  assert.match(read('src/renderer/components/MapPanel.tsx'), /None of the photos on this map are far from the rest\./)
  assert.match(read('src/renderer/ui/ScreenTop.tsx'), /flexWrap: 'wrap', justifyContent: 'flex-end'/)
})

test('Tags: one design for My Flickr and Discover, with Fewest photos first on both and Recently used on My Flickr', async () => {
  const { tagMatches, TAG_SORTS, OPERATOR_LABELS } = await import('../src/renderer/components/tagListShared')
  assert.deepEqual(TAG_SORTS.map(o => o.label), ['A to Z', 'Z to A', 'Most photos first', 'Fewest photos first', 'Newest uploads first'])
  assert.equal(OPERATOR_LABELS.contains, 'Contains')
  assert.ok(tagMatches('newyork', 'new york', 'contains'), '"new york" finds "newyork", as on My Flickr')
  assert.ok(tagMatches('Québec City', 'quebec', 'startsWith'))
  assert.ok(!tagMatches('brooklyn', 'york', 'startsWith'))
  assert.ok(tagMatches('anything', '  ', 'exact'), 'an empty box matches every tag')
  const dp = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(dp, /TAG_SORTS\.filter\(o => o\.value !== 'recent'\)/)   // no dates for someone else's tags
  assert.match(dp, /'their 500 most-used tags'/)
  assert.match(dp, /<span aria-hidden="true" style=\{s\.tagGo\}>›<\/span>/)
  assert.match(dp, /tagsList: \{ display: 'flex', flexDirection: 'column'/)   // rows, not tiles
  assert.match(dp, /if \(e\.key === 'Escape'\) \{ setTagsFilter\(''\)/)
  const mine = read('src/renderer/components/TagsPanel.tsx')
  assert.match(mine, /aria-label=\{`Select \$\{row\.display\}`\}/)
  assert.match(read('src/renderer/components/TagScanParts.tsx'), /Tags on your <strong>\{status\.indexedPhotos\.toLocaleString\(\)\}<\/strong> photos/)
  const idx = read('src/main/tagIndex.ts')
  assert.match(idx, /if \(q\.sort === 'countAsc'\) return 'photo_count ASC, name ASC'/)
  assert.match(idx, /MAX\(p\.date_upload\) FROM tag_photo tp JOIN photo_meta p/)
})

test('the album header wraps in a narrow window instead of squeezing', () => {
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(page, /albumHeader: \{\s*\n\s*display: 'flex',\s*\n\s*alignItems: 'center',\s*\n\s*gap: '12px',\s*\n\s*flexWrap: 'wrap'/)
  assert.match(read('src/renderer/components/SmartDownloadButton.tsx'), /whiteSpace: 'nowrap'/)
})

test('Refresh is the same size as Download all beside it, on the Photostream, Albums and Collections', () => {
  for (const f of ['src/renderer/pages/MainPage.tsx', 'src/renderer/components/AlbumList.tsx', 'src/renderer/components/CollectionList.tsx']) {
    const src = read(f)
    const i = src.indexOf('<Icon name="refresh" />')
    assert.ok(i > 0, f)
    const button = src.slice(src.lastIndexOf('<button', i), i)
    assert.match(button, /style=\{toolbarBtn\}/, `${f}: Refresh uses the toolbar size`)
  }
  assert.match(read('src/renderer/ui/kit.ts'), /export const toolbarBtn: CSSProperties = \{ \.\.\.quietBtn, padding: '6px 12px', lineHeight: 1/)
})

// The 3.31 code review (high), before release
test('review: Zoom to show all fits every match, not only the spots sent', async () => {
  const { matchingSpots } = await import('../src/main/mapPoints')
  const pts = [
    { id: 'new', lat: 40.7, lon: -74, taken: 20250101, uploaded: 0, privacy: 0, media: 'photo', accuracy: 16, tags: [] },
    { id: 'old', lat: 35.6, lon: 139.7, taken: 20050101, uploaded: 0, privacy: 0, media: 'photo', accuracy: 16, tags: [] },
  ] as unknown as Parameters<typeof matchingSpots>[0]
  const r = matchingSpots(pts, {}, undefined, 1)
  assert.equal(r.spots.length, 1, 'only the newest is sent')
  assert.ok(r.box && r.box.north >= 40.7 && r.box.south <= 35.6, 'but the box reaches Tokyo too')
  assert.match(read('src/renderer/components/MapPanel.tsx'), /const b = box \?\? boundsOf\(spots\)/)
})

test('review: smaller fixes are in place', () => {
  const dp = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(dp, /setCollectionsError\(null\); void loadCollections\(\) \}\}>Try again<\/button>/)
  assert.match(dp, /if \(load === followLoad\.current\) setMutual\(/)
  assert.match(dp, /followLoad\.current\+\+/)
  assert.match(dp, /writeText\(tagsAsText\(shown\.map/)
  assert.match(read('src/main/followers.ts'), /if \(first\.pages > MUTUAL_MAX_PAGES\) return \{ ok: false, reason: 'unreadable' \}/)
  assert.match(read('src/main/tagIndex.ts'), /SUM\(photo_count \* \(id % 1000003\)\)/)
  assert.match(read('src/main/albumFit.ts'), /return \(cache\?\.fit \?\? fit\(\)\)\.profiles/)
  assert.match(read('src/main/flickrWeb.ts'), /if \(size > LIMIT\) \{ await reader\.cancel\(\)/)
  assert.match(read('src/renderer/components/MapPanel.tsx'), /'-'\]\.includes\(e\.key\)\) lastFit\.current = null/)
})

test('review: the far rule stops counting once the answer is known, with the same results', async () => {
  const { farFromRest } = await import('../src/shared/albumFar')
  const around = (prefix: string, lat: number, lon: number, n: number): { id: string; lat: number; lon: number }[] =>
    Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, lat: lat + (i % 5) * 0.002, lon: lon + Math.floor(i / 5) * 0.002 }))
  const big = [...around('p', 48.86, 2.35, 3000), ...around('l', 51.5, -0.12, 1300), ...around('a', 40.77, -73.87, 8)]
  const t = Date.now()
  const r = farFromRest(big, 'date')
  assert.equal(r.far.length, 8)
  assert.ok(Date.now() - t < 1500, `took ${Date.now() - t} ms`)
})

test('fresh check of the review fixes: nothing carries over between people, and a far-row zoom survives a resize', () => {
  const dp = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(dp, /setAlbumsError\(null\); setAlbumsLoading\(false\)   \/\/ nothing carries over/)
  assert.match(dp, /if \(still\(\)\) setUserAlbums\(albums\)/)
  assert.match(dp, /const result = await window\.flickrAPI\.discoverGetCollectionTree\(nsid\)\s*\n\s*if \(!still\(\)\) return/)
  assert.match(dp, /window\.clearTimeout\(tagsCopiedTimer\.current\)/)
  assert.match(read('src/renderer/components/MapPanel.tsx'), /const goToFar = \(row: \{ lat: number; lon: number \}\): void => \{\s*\n\s*lastFit\.current = null/)
})
