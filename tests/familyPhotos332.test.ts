import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 3.32 Family Photos
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

test('#549: a person\'s whole photostream is read with people.getPhotos, which has no 4,000-photo limit', () => {
  const f = read('src/main/flickr.ts')
  assert.match(f, /const plainStream = !search\?\.query && !search\?\.tagQuery && !search\?\.dateMin && !search\?\.dateMax && sort === 'date-posted-desc'/)
  assert.match(f, /method=\$\{plainStream \? 'flickr\.people\.getPhotos' : 'flickr\.photos\.search'\}/)
  // Download all for a person reads the plain stream (no search, newest first), so it gets every photo too
  assert.match(read('src/main/index.ts'), /everyPage\(page => \(job\.type === 'discover-user' \? getPublicPhotos\(job\.discoverNsid!, tokenData, page\)/)
})

test('#414: a kept list replaces a person\'s rows in one step, clears a missing location, and stop keeping removes everything', async () => {
  const Database = (await import('better-sqlite3')).default
  const { keptTables, keptRowFrom, addKept, replaceKept, forgetKept, listKept, isKept } = await import('../src/main/keptPeople')
  const db = new Database(':memory:')
  keptTables(db)
  addKept(db, { nsid: '1@N01', username: 'someone', realname: 'Some One' }, 1)
  const a = keptRowFrom({ id: '11', title: 'Beach', datetaken: '2020-07-04 10:00:00', dateupload: '1600000000', ispublic: '0', isfriend: '1', isfamily: '1', latitude: '40.7', longitude: '-74', accuracy: '16', url_q: 'https://live.staticflickr.com/x_q.jpg' })
  const b = keptRowFrom({ id: '12', title: 'Zero', latitude: '0', longitude: '0' })
  assert.ok(a && b)
  assert.equal(b?.latitude, null, 'a 0, 0 location is no location')
  assert.equal(keptRowFrom({ id: 'abc' }), null)
  replaceKept(db, '1@N01', [a!, b!], 100)
  assert.equal(listKept(db)[0].photoCount, 2)
  // the next refresh: photo 12 was made private (Flickr no longer returns it) and 11 lost its location
  const a2 = keptRowFrom({ id: '11', title: 'Beach', ispublic: '0', isfriend: '1', isfamily: '1' })
  replaceKept(db, '1@N01', [a2!], 200)
  const rows = db.prepare('SELECT photo_id, latitude FROM kept_photo WHERE owner = ?').all('1@N01') as { photo_id: string; latitude: number | null }[]
  assert.deepEqual(rows, [{ photo_id: '11', latitude: null }])
  assert.equal(listKept(db)[0].refreshedAt, 200)
  forgetKept(db, '1@N01')
  assert.equal(isKept(db, '1@N01'), false)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM kept_photo').get() as { n: number }).n, 0)
})

test('#414: kept lists stay out of the logs and out of your library, and every page is read before anything is written', () => {
  const k = read('src/main/keptPeople.ts')
  // the only log line gives the error's message, nothing about the person
  const logs = k.split('\n').filter(l => /console\.(log|warn|error|info)|\blog(Error|Line)\(/.test(l) && !/^import /.test(l))
  assert.equal(logs.length, 1)
  assert.match(logs[0], /logError\('Kept photos: a refresh failed', message \|\| 'unknown error'\)/)   // through logSafe since 3.33 (#535)
  assert.ok(!/photo_meta|tag_photo|album_photo|settings\.json|localStorage/.test(k), 'never your library tables, settings or page storage')
  assert.match(k, /flickr\.people\.getPhotos/)
  assert.match(k, /if \(gen !== dbGeneration\(\) \|\| flag\.stop \|\| mySession !== session\)/)   // the account is checked before writing
  const idx = read('src/main/index.ts')
  // Sign out stops kept-list reads first, before any of its waits, so no request goes out with the account you're leaving (Vera, release pass)
  assert.match(idx, /async function endAccountSession\(\): Promise<void> \{\n  try \{ await leaveAccount\(\) \}[^\n]*\n\}\nasync function leaveAccount\(\): Promise<void> \{\n  stopAllKept\(\)/)
})

test('#415: On This Day and the Timeline read a kept person\'s photos when asked, and your own otherwise', async () => {
  const { openDatabase, getDb } = await import('../src/main/database')
  const { dayView, timelineMonths, cameraRoll } = await import('../src/main/dateViews')
  const { keptTables, addKept, replaceKept, keptRowFrom } = await import('../src/main/keptPeople')
  const { addPhotos, tagTables, libraryTables } = await import('./helpers')
  openDatabase('kept415@N00')
  const db = getDb()!
  libraryTables(db); tagTables(db)
  addPhotos(db, [{ id: 'mine', taken: '2019-12-14 10:00:00' }])
  keptTables(db)
  addKept(db, { nsid: '9@N09', username: 'family' }, 1)
  const row = (id: string, taken: string, extra: Record<string, string> = {}): ReturnType<typeof keptRowFrom> => keptRowFrom({ id, datetaken: taken, ispublic: '0', isfriend: '1', isfamily: '1', tags: 'beach mountain', ...extra })
  replaceKept(db, '9@N09', [row('101', '2016-12-14 12:00:00')!, row('102', '2018-12-14 09:00:00', { ispublic: '1', tags: 'beach' })!, row('103', '2018-06-01 09:00:00')!], 2)
  const theirs = dayView({ month: 12, day: 14, scope: 'all', owner: '9@N09' })
  assert.equal(theirs.total, 2)
  assert.deepEqual(theirs.levels, [1, 0, 0, 1, 0], 'one public, one friends and family')
  assert.equal(theirs.insights.topTags[0].key, 'beach')
  assert.equal(dayView({ month: 12, day: 14, scope: 'all', owner: '9@N09', tag: 'mountain' }).total, 1)
  assert.equal(dayView({ month: 12, day: 14, scope: 'all' }).total, 1, 'your own day is still yours')
  assert.equal(dayView({ month: 12, day: 14, scope: 'all', owner: 'nobody@N01' }).total, 0, 'someone you don\'t keep shows no photos, never your own (Vera, release pass)')
  assert.equal(timelineMonths('all', { owner: 'nobody@N01' }).total, 0)
  assert.equal(dayView({ month: 12, day: 14, scope: 'all' }).total, 1, 'and your own day is still yours afterwards')
  assert.equal(timelineMonths('all', { owner: '9@N09' }).total, 3)
  assert.equal(cameraRoll({ from: '2018-01-01', to: '2018-12-31', scope: 'all', order: 'asc', offset: 0, limit: 10, owner: '9@N09' }).totalPhotos, 2)
})

test('#415: someone else\'s day hides your own tools, and their downloads go the Discover way', () => {
  const otd = read('src/renderer/components/OnThisDayPanel.tsx')
  assert.match(otd, /const onShowOnMap = mine \? showOnMapProp : undefined/)   // the Map shows only your photos
  assert.match(otd, /\{mine && <button style=\{styles\.cta\}/)                   // no collage for someone else (it would print your links)
  assert.match(otd, /hideAlbums=\{!mine\}/)
  assert.match(otd, /<PhotoPeek inPane notMine=\{!mine\}/)
  const roll = read('src/renderer/components/CameraRoll.tsx')
  assert.match(roll, /\.\.\.\(mine \? \[\{ key: 'stream', label: 'Open in Photostream'/)
  assert.match(roll, /<PhotoPeek inPane notMine=\{!mine\}/)
  assert.ok(roll.indexOf('downloadAll()}>Download all') < roll.indexOf('setSelectMode(true)'), 'camera roll: Download all first, then Select photos')
  assert.match(read('src/renderer/components/PhotoPeek.tsx'), /discoverMode=\{notMine\}/)
  // 3.32 UAT: their On This Day and Timeline are tabs on their Discover page; My Flickr shows only your own photos, with no Whose photos choice
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.doesNotMatch(page, /WhosePhotos|photosOwner/)
  const kept = read('src/renderer/components/KeptTabs.tsx')
  assert.match(kept, /startDiscoverSelectedBatch\(photos, `\$\{who\}: \$\{title\} \(\$\{photos\.length\}\)`, \['Users', owner\.username \|\| who, title\], true\)/)
  const people = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(people, />On This Day<\/button>[\s\S]{0,200}>Timeline<\/button>/)
  assert.match(people, /<KeptPane person=\{foundUser\} kept=\{keptNow\} tab="onthisday"/)
  assert.match(people, /<KeptPane person=\{foundUser\} kept=\{keptNow\} tab="timeline"/)
})

test('#542: one rule for a tag or date clicked in a viewer: the photos with it, a chip, and a way back to the photo', () => {
  const detail = read('src/renderer/components/PhotoDetail.tsx')
  assert.match(detail, /onDateClick\('taken', photo\.dateTaken\.slice\(0, 10\)\)/)
  assert.match(detail, /onDateClick\('posted', /)
  assert.match(detail, /discoverMode\s*\n\s*\/\/[^\n]*\n\s*\? <button key=\{tag\} style=\{styles\.tagButton\}/)   // someone else's tag: no edit menu
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(page, /backToTagsLabel=\{tagBackView === 'photo' \? 'the photo'/)
  assert.match(page, /setDateSearchRequest\(\{ from: d\.day, to: d\.day, dateField: d\.field, backLabel: 'the photo'/)
  assert.match(page, /window\.addEventListener\(DRILL_EVENT, on\)/)
  assert.match(read('src/renderer/components/PhotoGrid.tsx'), /const field = dateSearchRequest\.dateField \?\? 'taken'/)
  const dp = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(dp, /onTagClick=\{foundUser \? tag => \{ setDetailIndex\(null\); setView\('user-photos'\)/)
})

test('#324: a range also finds early-morning photos Flickr files under the day before, and the total stays right', async () => {
  const { dayBefore, edgeDates, withEarlyMorning } = await import('../src/main/flickr')
  assert.equal(dayBefore('2019-11-30'), '2019-11-29')
  assert.equal(dayBefore('2020-03-01'), '2020-02-29')
  assert.equal(dayBefore('2021-01-01'), '2020-12-31')
  assert.deepEqual(edgeDates('2019-11-30'), { min: '2019-11-29', max: '2019-11-29 23:59:59' })
  const ph = (id: string, taken: string): { id: string; title: string; dateTaken: string } => ({ id, title: id, dateTaken: taken })
  const search = { dateField: 'taken' as const, dateMin: '2019-11-30', dateMax: '2019-11-30' }
  // Flickr's own answer for the day: 40 photos, one of them really taken early on Dec 1 (left out); the day before holds the 4:43 AM video
  const base = { photos: [ph('a', '2019-11-30 12:00:00'), ph('next', '2019-12-01 02:00:00')], page: 1, pages: 1, total: 40 }
  const edge = async (): Promise<ReturnType<typeof ph>[]> => [ph('video', '2019-11-30 04:43:22'), ph('before', '2019-11-29 20:00:00')]
  const r = await withEarlyMorning('t1', search, 'date-taken-asc', 1, base, edge)
  assert.deepEqual(r.photos.map(p => p.id), ['video', 'a'], 'the early-morning video first; the next day\'s photo left out')
  assert.equal(r.total, 40, '40 from Flickr, less 1 from the next day, plus 1 early-morning')
  // Newest taken first: the early-morning photos are the last of the range, so they come on the last page, and the first page agrees on the total
  const p1 = await withEarlyMorning('t2', search, 'date-taken-desc', 1, { photos: [ph('x', '2019-11-30 22:00:00')], page: 1, pages: 2, total: 150 }, edge)
  assert.deepEqual(p1.photos.map(p => p.id), ['x'])
  assert.equal(p1.total, 151)
  const p2 = await withEarlyMorning('t2', search, 'date-taken-desc', 2, { photos: [ph('y', '2019-11-30 08:00:00')], page: 2, pages: 2, total: 150 }, async () => { throw new Error('not asked again') })
  assert.deepEqual(p2.photos.map(p => p.id), ['y', 'video'])
  // Flickr finds nothing on the day, but the early-morning video is there: it shows instead of "no photos match"
  const none = await withEarlyMorning('t3', search, 'date-posted-desc', 1, { photos: [], page: 1, pages: 0, total: 0 }, edge)
  assert.deepEqual(none.photos.map(p => p.id), ['video'])
  assert.equal(none.pages, 1); assert.equal(none.total, 1)
  // A failed extra read leaves Flickr's answer as it was; uploaded-date searches are untouched
  assert.equal((await withEarlyMorning('t4', search, 'date-taken-asc', 1, base, async () => { throw new Error('offline') })).total, 39)
  const posted = { photos: [ph('n', '2019-12-01 02:00:00')], page: 1, pages: 1, total: 1 }
  assert.equal(await withEarlyMorning('t5', { ...search, dateField: 'posted' as const }, 'date-taken-asc', 1, posted, edge), posted)
  // Both your own Photostream and Discover use it, and the search itself asks for exactly the chosen range
  const f = read('src/main/flickr.ts')
  assert.equal((f.match(/return withEarlyMorning\(/g) ?? []).length, 2)
  assert.ok(!/encodeURIComponent\(dayBefore\(search\.dateMin\)\)/.test(f))
})

test('#428, #429, #435, #365: copies say when they fail, a photo found by ID knows whose it is, and the shown count waits for the search', () => {
  assert.match(read('src/main/index.ts'), /message: 'Couldn’t copy the link'/)
  assert.match(read('src/renderer/components/PhotoDetail.tsx'), /\.catch\(\(\) => \{ setFailed\(true\)/)
  const grid = read('src/renderer/components/PhotoGrid.tsx')
  assert.match(grid, /setIdPeekNotMine\(!\(info\.ownerNsid && me && info\.ownerNsid === me\)\)/)
  assert.match(grid, /if \(ask !== idLookup\.current\) return/)
  assert.match(grid, /onFilteredPhotosChange\?\.\(loading \? \[\] : filteredPhotos\)/)
  assert.match(read('src/main/flickr.ts'), /ownerNsid: String\(photo\.owner\?\.nsid \?\? ''\)/)
})

test('#557, #544, #546: Select all on Health Check lists, a collection album\'s count, and videos that look like videos', () => {
  const rail = read('src/renderer/components/RuleRail.tsx')
  assert.match(rail, /el\.indeterminate = ticked > 0 && !all/)
  for (const f of ['HealthPanel', 'AlbumsPanel', 'AuditPanel']) assert.match(read(`src/renderer/components/${f}.tsx`), /selectAll=\{/, `${f} has the Select all box`)
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(page, /a\.photoCount \+ a\.videoCount === 0 \? \{ \.\.\.a, photoCount: c\.photos, videoCount: c\.videos \}/)
  assert.match(page, /disabled=\{selectedAlbum\.photoCount \+ selectedAlbum\.videoCount === 0\}/)
  assert.match(read('src/renderer/components/DiscoverPeople.tsx'), /photoCount: albumResult\.total as number/)
  assert.match(read('src/renderer/components/DateViewParts.tsx'), /photo\.media === 'video' && <span aria-hidden="true"[^>]*><Icon name="play" \/>/)
  assert.match(read('src/main/dateViews.ts'), /UPDATE photo_meta SET thumb_url = \? WHERE photo_id = \? AND media = 'video'/)
})

test('Vera\'s 3.32 code review: Sign out stops the daily loop, a gone account empties the list, unknown privacy is private', () => {
  const k = read('src/main/keptPeople.ts')
  assert.match(k, /export function stopAllKept\(\): void \{ session\+\+;/)
  assert.match(k, /if \(gen !== dbGeneration\(\) \|\| mySession !== session\) return/)
  assert.match(k, /replaceKept\(db, owner, \[\], Date\.now\(\)\)   \/\/ the account is gone/)
  assert.match(read('src/main/dateViews.ts'), /CASE WHEN k\.ispublic = 1 THEN 0/)
  assert.ok(!/ispublic IS NULL OR ispublic = 1/.test(read('src/main/mapPoints.ts')))
})

test('3.32 code review: a drill from a viewer over the window closes it and can reopen the photo; Back to the photo is used once', () => {
  const peek = read('src/renderer/components/PhotoPeek.tsx')
  assert.match(peek, /: tag => \{ if \(!inPane\) onClose\(\); drill\(\{ kind: 'tag', tag, photo, stays: inPane, list: photos, at \}\) \}\}/)
  for (const f of ['OnThisDayPanel', 'CameraRoll', 'MapPanel']) assert.match(read(`src/renderer/components/${f}.tsx`), /<PhotoPeek inPane /, `${f}: its viewer is inside a tab`)
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(page, /setShowHistory\(false\); setReturnPeek\(null\); setAppMode\('you'\)/)
  assert.match(page, /drillFromViewer\(d, v === 'photo-detail' \? returnViewForDrill\.current : v, d\.stays \? null : d\.photo\)/)
  assert.match(page, /if \(tagBackView === 'photo'\) \{ setTagSearchRequest\(null\); setTagBackView\('tags'\) \}/)
  assert.match(page, /if \(dateBackView === 'photo'\) \{ setDateSearchRequest\(null\); setDateBackView\('onthisday'\) \}/)
  // 3.32 UAT: the Photostream's own viewer comes back whole (its photos as they were, the same place), and a one-photo viewer names the screen it closes to
  assert.match(page, /setDetailSnapshot\(\{ photos: b\.detail\.photos, name: b\.detail\.name \}\)\n\s*setPhotoDetailIndex\(b\.detail\.index\)/)
  assert.match(page, /if \(b\.photo\) setReturnPeek\(\{ photo: b\.photo, name: viewLabel\(b\.view\), \.\.\.\(b\.list \? \{ list: b\.list, at: b\.at \?\? 0 \} : \{\}\) \}\)/)
  // the one-photo viewer comes back with the photos it stepped through, at the same place (Tess's re-check: it said Photo 1 of 1)
  assert.match(page, /<PhotoPeek photos=\{returnPeek\.list \?\? \[returnPeek\.photo\]\} start=\{returnPeek\.at \?\? 0\} sourceName=\{returnPeek\.name\}/)
  assert.match(page, /const detailHasMore = !detailSnapshot &&/)
})

test('3.32 code review: someone else\'s On This Day opens their Flickr pages, never your Photostream, and starts clean', () => {
  const otd = read('src/renderer/components/OnThisDayPanel.tsx')
  assert.match(otd, /\.\.\.\(mine \? \[\{ key: 'app', label: 'In FlickrFetch'/)
  assert.match(otd, /const pageNsid = owner \? owner\.nsid : nsid/)
  assert.match(otd, /dayPageUrl\(pageNsid, g\.year, month, day\)/)
  assert.match(otd, /useEffect\(\(\) => \{ setTag\(null\); setAlbums\(\[\]\) \}, \[ownerKey\]\)/)
  assert.match(otd, /extraNote\(media, mine \? albums : \[\], privacy\)/)
  assert.match(read('src/renderer/components/TimelinePanel.tsx'), /extraNote\(media, mine \? albums : \[\], privacy\)/)
  assert.match(read('src/renderer/components/DateFilterBar.tsx'), /\{!hideAlbums && <div style=\{\{ \.\.\.sharedStyles\.drawerRow/)
})

test('3.32 code review: the keep line only shows the person on screen, and Add after Stop keeping waits for the old read', () => {
  const kc = read('src/renderer/components/KeptTabs.tsx')
  assert.match(kc, /if \(who !== person\.nsid\) return/)
  assert.match(kc, /useEffect\(\(\) => \{ setProgress\(null\); setNote\(null\); setBusy\(false\) \}, \[person\.nsid\]\)/)
  const k = read('src/main/keptPeople.ts')
  // Two callers waiting on the same stopped read look again after each wait, so only one starts (second code review)
  assert.match(k, /for \(let prev = running\.get\(owner\); prev; prev = running\.get\(owner\)\) \{\n    if \(!prev\.stop\) return \{ ok: false, count: 0, reason: 'busy' \}\n    await prev\.done/)
  assert.match(k, /running\.delete\(owner\)\n    release\(\)/)
})

test('3.32 code review: wiping deletes only while a kept list is written or forgotten', async () => {
  const Database = (await import('better-sqlite3')).default
  const { keptTables, addKept, replaceKept, forgetKept } = await import('../src/main/keptPeople')
  const db = new Database(':memory:')
  db.pragma('secure_delete = OFF')
  keptTables(db)
  assert.equal(Number(db.pragma('secure_delete', { simple: true })), 0, 'making the tables leaves it off')
  addKept(db, { nsid: '1@N01', username: 'someone' }, 1)
  replaceKept(db, '1@N01', [], 2)
  forgetKept(db, '1@N01')
  assert.equal(Number(db.pragma('secure_delete', { simple: true })), 0, 'and it is off again after')
  assert.match(read('src/main/keptPeople.ts'), /wipingDeletes\(db, \(\) => db\.transaction/)
})

test('3.32 code review: a kept tag with % or _ matches only itself; a Discover date click survives the next search; kept downloads use Discover\'s folder', async () => {
  const { openDatabase, getDb } = await import('../src/main/database')
  const { dayView } = await import('../src/main/dateViews')
  const { keptTables, addKept, replaceKept, keptRowFrom } = await import('../src/main/keptPeople')
  const { tagTables, libraryTables } = await import('./helpers')
  openDatabase('keptlike@N00')
  const db = getDb()!
  libraryTables(db); tagTables(db); keptTables(db)
  addKept(db, { nsid: '8@N08', username: 'family' }, 1)
  const row = (id: string, tags: string): NonNullable<ReturnType<typeof keptRowFrom>> => keptRowFrom({ id, datetaken: '2018-12-14 09:00:00', ispublic: '1', tags })!
  replaceKept(db, '8@N08', [row('1', 'new_york'), row('2', 'newxyork'), row('3', '100%')], 2)
  assert.equal(dayView({ month: 12, day: 14, scope: 'all', owner: '8@N08', tag: 'new_york' }).total, 1, '_ is not a wildcard')
  assert.equal(dayView({ month: 12, day: 14, scope: 'all', owner: '8@N08', tag: '100%' }).total, 1)
  assert.match(read('src/renderer/components/DiscoverPeople.tsx'), /setDateField\(field\); setDateMode\('between'\); setDateCustomMin\(day\); setDateCustomMax\(day\)/)
  assert.match(read('src/renderer/components/KeptTabs.tsx'), /\['Users', owner\.username \|\| who, title\]/)
  assert.match(read('src/renderer/pages/MainPage.tsx'), /onFirstPage=\{\(total, videos\) =>/)
  assert.match(read('src/main/index.ts'), /\.then\(\(\) => clipboard\.readText\(\)\)\.then\(t => t === url, \(\) => false\)/)
})

test('3.32 polish: one set of privacy words, readable, with hover text that says why you can see someone else\'s photo', async () => {
  const { PRIVACY_WORDS, privacyHover, privacyLevelOfNumber } = await import('../src/shared/privacy')
  assert.deepEqual(Object.values(PRIVACY_WORDS), ['Public', 'Friends only', 'Family only', 'Friends and family', 'Private', 'Privacy unknown'])
  assert.deepEqual([0, 1, 2, 3, 4].map(privacyLevelOfNumber), ['public', 'friends', 'family', 'friendsFamily', 'private'])
  assert.match(privacyHover('friends', 'Ana'), /^Ana shares this with friends only\. You see it because you’re on their friends list\.$/)
  assert.match(privacyHover('family'), /marked as family/)
  for (const f of ['src/renderer/components/PhotoGridShared.tsx', 'src/renderer/components/DateFilterBar.tsx', 'src/renderer/components/PhotoDetail.tsx']) assert.ok(!/Friends & Family|friends & family/.test(read(f)), `${f}: Friends and family, one spelling`)
  const detail = read('src/renderer/components/PhotoDetail.tsx')
  assert.ok(!/color: 'var\(--ff-success\)'|color: 'var\(--ff-error\)'|#e67e22|#2980b9|#8e44ad/.test(detail), 'badge words use the ink colors')
  assert.match(detail, /title=\{privacyHover\(privacyBadge\.level/)
  assert.match(read('src/renderer/components/PhotoGridShared.tsx'), /<span role="img" aria-label=\{PRIVACY_WORDS\[level\]\} title=\{PRIVACY_WORDS\[level\]\}/)
  assert.match(read('src/renderer/components/DateViewParts.tsx'), /role="img" aria-label=\{PRIVACY_WORDS\[privacyLevelOfNumber\(photo\.privacy\)\]\}/)
  assert.ok(!/Copy the picture/.test(detail), 'a Flickr photo is a photo; picture is for the Collage')
})

test('3.32 polish: the viewer takes focus, keeps Tab inside, reads out each move, leaves a playing video\'s arrows alone, and gives way in a small window', () => {
  const d = read('src/renderer/components/PhotoDetail.tsx')
  assert.match(d, /backRef\.current\?\.focus\(\{ preventScroll: true \}\)/)
  assert.match(d, /before\.focus\(\{ preventScroll: true \}\)/)
  assert.match(d, /aria-label=\{`Back to \$\{sourceName\}`\}/)
  assert.match(d, /if \(e\.key === 'Tab' && rootRef\.current\)/)
  assert.match(d, /aria-live="polite"[^\n]*`Photo \$\{\(index \+ 1\)\.toLocaleString\(\)\} of \$\{total\.toLocaleString\(\)\}/)
  assert.match(d, /if \(tag === 'VIDEO' && \(e\.key === 'ArrowLeft' \|\| e\.key === 'ArrowRight'\)\) return/)
  assert.match(d, /aria-label=\{videoResolving \? 'Loading video…' : 'Play video'\}/)
  assert.match(d, /width: `min\(\$\{panelWidth\}px, 45%\)`/)
  assert.match(d, /Loading details…/)
  assert.match(d, /Couldn’t load this photo’s details\. Check your internet connection, then click <button style=\{linkBtn\} onClick=\{\(\) => setDetailTry\(n => n \+ 1\)\}>Try again<\/button>\./)
  assert.match(read('src/renderer/components/PhotoPeek.tsx'), /role="dialog" aria-modal="true" aria-label=\{sourceName\}/)
})

test('3.32 polish: Photostream tiles work from the keyboard, its choices say which is on, and small buttons have names', () => {
  const shared = read('src/renderer/components/PhotoGridShared.tsx')
  assert.match(shared, /export function tileKeys\(/)
  assert.match(shared, /aria-label=\{`Remove filter \$\{label\}`\}/)
  const grid = read('src/renderer/components/PhotoGrid.tsx')
  assert.equal((grid.match(/\{\.\.\.tileKeys\(/g) ?? []).length, 2, 'grid and rows tiles (list rows get it in PhotoListRow)')
  for (const n of ['List', 'Grid', 'Rows']) assert.match(grid, new RegExp(`aria-label="${n}" title="${n}" aria-pressed=`))
  assert.match(grid, /aria-label="Photo size"/)
  // The search and Tags boxes are shared since 3.37: their clear buttons and the Any/All menu are named there
  for (const n of ['Clear search', 'Clear tags', 'Match any or all tags', 'Search by']) assert.match(shared, new RegExp(`aria-label="${n}"`))
  for (const v of ['mediaFilter === v', 'privacyFilter === v', 'dateField === f']) assert.ok(grid.includes(`aria-pressed={${v}}`), v)
  assert.match(grid, /of the first \$\{photos\.length\.toLocaleString\(\)\} photos match · \$\{countOf\(total, 'photo'\)\} in all/)
})

test('3.32 polish: Esc in Select photos on the camera roll leaves Select and keeps the day; one set of select words; the Timeline points to Updated', () => {
  const t = read('src/renderer/components/TimelinePanel.tsx')
  assert.match(t, /if \(roll && rollSelecting\) setLeaveSelect\(n => n \+ 1\)\n\s*else if \(roll\) setRoll\(null\)/)
  assert.match(t, /aria-label=\{n \? `\$\{MONTHS\[drill\.month - 1\]\} \$\{d\}, \$\{drill\.year\}, \$\{countOf\(n, 'photo'\)\}` : undefined\}/)
  assert.match(t, /Press Open Health Check, then press the Library button at the top and choose Rebuild from scratch\./)
  assert.ok(!/Tags tab\)/.test(t))
  const roll = read('src/renderer/components/CameraRoll.tsx')
  assert.match(roll, /useEffect\(\(\) => \{ if \(leaveSelect > 0\) \{ setSelectMode\(false\); setSelected\(new Map\(\)\) \} \}, \[leaveSelect\]\)/)
  assert.match(roll, /aria-pressed=\{order === o\}/)
  assert.match(roll, />Clear selection<\/button>/)
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(page, /Select all \{photostreamFilteredPhotos\.length\.toLocaleString\(\)\} shown/)
  assert.match(page, /Select all \{albumFilteredPhotos\.length\.toLocaleString\(\)\} shown/)
  assert.ok(!/onClick=\{exitPhotostreamSelect\}>Cancel|onClick=\{exitAlbumSelect\}>Cancel/.test(page), 'Done, not Cancel')
  assert.match(read('src/renderer/components/SelectBar.tsx'), /Select all \{shown\.toLocaleString\(\)\} shown/)
})
