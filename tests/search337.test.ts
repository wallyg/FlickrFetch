import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { titleMatcher, searchChip, SEARCH_CHOICES } from '../src/shared/titleSearch'
import { canSearchLibrary, librarySearchPage } from '../src/main/librarySearch'
import { PHOTO_META_DDL } from '../src/main/tagIndex'

// 3.37 Search Upgrades (#610): title choices look at titles only, Title or description adds the description, and your own Photostream answers
// title searches from the library list

test('Title contains looks only at the title, wants every word, and folds curly marks and accents', () => {
  const m = titleMatcher('contains', 'gate golden')
  assert.equal(m('Golden Gate Bridge at dusk'), true)
  assert.equal(m('Golden Hour', 'at the gate'), false, 'a word in the description is not a title match')
  assert.equal(titleMatcher('contains', "d'Orsay")("Musée d’Orsay clock"), true)
  assert.equal(titleMatcher('contains', 'Dali')('Salvador Dalí museum'), true)
  assert.equal(titleMatcher('contains', 'musee')('Musée d’Orsay'), true)
})

test('Starts with, Ends with and Is exactly compare the whole title', () => {
  assert.equal(titleMatcher('starts', 'golden')('Golden Gate'), true)
  assert.equal(titleMatcher('starts', 'gate')('Golden Gate'), false)
  assert.equal(titleMatcher('ends', 'gate')('Golden  Gate'), true)
  assert.equal(titleMatcher('exact', 'golden gate')('Golden Gate'), true)
  assert.equal(titleMatcher('exact', 'golden')('Golden Gate'), false)
})

test('Title or description finds a word in either, but never in tags', () => {
  const m = titleMatcher('desc', 'sunset')
  assert.equal(m('Harbor at dawn', 'Fishing boats coming in at sunset'), true)
  assert.equal(m('Sunset over the canyon', ''), true)
  assert.equal(m('IMG_4821', ''), false, 'a photo tagged sunset with no such word in title or description is left out')
  assert.equal(titleMatcher('desc', 'harbor sunset')('Harbor at dawn', 'boats at sunset'), true, 'words may be split between title and description')
})

test('every screen uses one list of choices, and the chip names the field', () => {
  assert.deepEqual(SEARCH_CHOICES.map(c => c.label), ['Title contains', 'Title starts with', 'Title ends with', 'Title is exactly', 'Title or description'])
  assert.equal(searchChip('contains', ' sunset '), 'Title contains: sunset')
  assert.equal(searchChip('desc', 'sunset'), 'Title or description: sunset')
})

function libraryDb(): Database.Database {
  const db = new Database(':memory:')
  db.exec(PHOTO_META_DDL)
  db.exec("ALTER TABLE photo_meta ADD COLUMN description TEXT NOT NULL DEFAULT ''")
  db.exec('ALTER TABLE photo_meta ADD COLUMN license TEXT')
  db.exec('CREATE TABLE tag_names (id INTEGER PRIMARY KEY, name TEXT UNIQUE)')
  db.exec('CREATE TABLE tag_photo (photo_id TEXT, tag_id INTEGER)')
  const add = db.prepare('INSERT INTO photo_meta (photo_id, title, description, date_taken, date_upload, privacy, media, thumb_url, license) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  add.run('1', 'Sunset over the Grand Canyon', '', '2020-06-01 19:00:00', 1600000000, 0, 'photo', 'q1', '4')
  add.run('2', 'IMG_4821', '', '2021-01-01 10:00:00', 1610000000, 4, 'photo', 'q2', '0')
  add.run('3', 'Harbor at dawn', 'Fishing boats coming in at sunset', '2019-05-05 06:00:00', 1590000000, 1, 'video', 'q3', null)
  add.run('4', 'Sunset Boulevard sign', '', '2022-03-03 12:00:00', 1640000000, 3, 'photo', 'q4', '0')
  db.exec("INSERT INTO tag_names (id, name) VALUES (1, 'sunset'), (2, 'losangeles')")
  db.exec("INSERT INTO tag_photo VALUES ('2', 1), ('4', 2), ('1', 1)")
  return db
}

test('your own Photostream answers a title search from the library list: complete, a true count, and tags never count as a title match', () => {
  const db = libraryDb()
  const r = librarySearchPage(db, 1, 'date-posted-desc', { query: 'sunset', operator: 'contains' })
  assert.deepEqual(r.photos.map(p => p.id), ['4', '1'])
  assert.equal(r.total, 2)
  assert.equal(r.fromLibrary, true)
  assert.deepEqual(librarySearchPage(db, 1, 'date-taken-asc', { query: 'sunset', operator: 'desc' }).photos.map(p => p.id), ['3', '1', '4'])
})

test('a library-list search keeps the tags, dates and privacy the grid filters on', () => {
  const db = libraryDb()
  assert.deepEqual(librarySearchPage(db, 1, 'date-posted-desc', { query: 'sunset', tagQuery: 'losangeles' }).photos.map(p => p.id), ['4'])
  assert.deepEqual(librarySearchPage(db, 1, 'date-posted-desc', { query: 'sunset', dateField: 'taken', dateMin: '2021-01-01', dateMax: '2022-12-31' }).photos.map(p => p.id), ['4'])
  const p4 = librarySearchPage(db, 1, 'date-posted-desc', { query: 'boulevard' }).photos[0]
  assert.deepEqual([p4.ispublic, p4.isfriend, p4.isfamily, p4.license, p4.thumbnailUrl], [0, 1, 1, '0', 'q4'])
})

test('the library list is used only when it can answer: titles read, no interestingness sort, descriptions and licenses read when needed', () => {
  const ready = { titles: true, descriptions: false }
  assert.equal(canSearchLibrary({ query: 'x' }, 'date-posted-desc', ready), true)
  assert.equal(canSearchLibrary({ query: ' ' }, 'date-posted-desc', ready), false)
  assert.equal(canSearchLibrary({ query: 'x' }, 'interestingness-desc', ready), false)
  assert.equal(canSearchLibrary({ query: 'x', operator: 'desc' }, 'date-posted-desc', ready), false)
  assert.equal(canSearchLibrary({ query: 'x', needLicense: true }, 'date-posted-desc', ready), false)
  assert.equal(canSearchLibrary({ query: 'x', operator: 'desc' }, 'date-posted-desc', { titles: true, descriptions: true }), true)
  assert.equal(canSearchLibrary({ query: 'x' }, 'date-posted-desc', { titles: false, descriptions: false }), false)
})

test('no photo screen builds its own search menu: the menu, its names and Esc live in the shared search box (Clara F1, F6, F10)', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (f: string): string => readFileSync(`src/renderer/components/${f}`, 'utf8')
  for (const f of ['PhotoGrid.tsx', 'AlbumPhotoGrid.tsx', 'DiscoverPeople.tsx']) {
    const src = read(f)
    assert.match(src, /<TitleSearchBox/, f)
    assert.match(src, /<TagsSearchBox/, f)
    assert.ok(!/<option value="(starts|ends|exact)">/.test(src), `${f} lists title choices of its own`)
    assert.ok(!/Tags \(\$\{/.test(src), `${f} writes the old "Tags (any)" chip`)
  }
  const shared = read('PhotoGridShared.tsx')
  assert.match(shared, /SEARCH_CHOICES\.filter/)
  assert.match(shared, /e\.key === 'Escape'\) \{ if \(value\) \{ e\.stopPropagation\(\); onClear\(\) \} else e\.currentTarget\.blur\(\) \}/)
  assert.match(shared, /const many = tagCount\(value\) >= 2/, 'Any/All shows only with two or more tags')
  assert.match(shared, /\{many && \(\n\s*<select/)
  assert.match(shared, /oneLine chipsOnly/, 'tags stay inside the box on one line, and count once they are chips (3.37 UAT, layout C)')
})

test('the Filters number no longer counts tags, since the Tags box is in plain view (Clara F8)', async () => {
  const { readFileSync } = await import('node:fs')
  for (const f of ['PhotoGrid.tsx', 'AlbumPhotoGrid.tsx']) {
    const src = readFileSync(`src/renderer/components/${f}`, 'utf8')
    const start = src.indexOf('const drawerBadgeCount')
    const badge = src.slice(start, src.indexOf('\n  const ', start + 10))
    assert.ok(badge.length > 20 && !/tagQuery/i.test(badge), `${f}: ${badge}`)
  }
})

test('a search that stopped early says how far it got, and an empty search says what to try', async () => {
  const { searchCountLine, searchEmptyText } = await import('../src/shared/titleSearch')
  assert.equal(searchCountLine({ query: 'harbor' }, 12, 12, { capped: true, checked: 1000 }), '12 found. FlickrFetch checked the first 1,000 photos that mention “harbor” anywhere on Flickr, so more may be after these. Add another word, so there are fewer photos to check.')
  assert.equal(searchCountLine({ query: 'harbor' }, 240, 100, { fromLibrary: true }), '240 photos found · 100 loaded · Load more at the bottom')
  assert.equal(searchEmptyText({ query: 'sonic', operator: 'starts' }, {}).body, 'No title starts with “sonic”. Choose Title contains in the menu beside the search box, or remove a filter.')
  assert.equal(searchEmptyText({ query: 'harbor sunset' }, { capped: true, checked: 1000 }).body, 'FlickrFetch checked the first 1,000 photos that mention “harbor sunset” anywhere on Flickr, and none has all your words in its title. More may be after these. Add another word, so there are fewer photos to check.')
  assert.equal(searchEmptyText({ tagQuery: 'paris' }, {}).body, 'No photo has the tag paris. Check the spelling, or remove a filter.')
  assert.equal(searchEmptyText({ query: 'x' }, { capped: true, checked: 1000 }).title, 'No match in the first 1,000 photos')
  assert.equal(searchEmptyText({ tagQuery: 'a, b', tagMode: 'all' }, {}).body, 'No photo has all of these tags. Choose Any of these tags at the front of the Tags box, or remove a tag.')
})

test('a failed Load more keeps the grid on every photo grid: one shared bottom row says so and offers Try again (#552)', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (f: string): string => readFileSync(`src/renderer/components/${f}`, 'utf8')
  for (const f of ['PhotoGrid.tsx', 'AlbumPhotoGrid.tsx', 'DiscoverPeople.tsx']) assert.match(read(f), /<LoadMoreRow\s/, f)
  assert.match(read('PhotoGrid.tsx'), /if \(pageNum > 1\) \{ setMoreFailed\(true\); return \}/, 'only the first page replaces the grid with an error')
  assert.match(read('PhotoGridShared.tsx'), /role="status"[^>]*>Couldn't load more photos\. Check your internet connection, then press Try again\./)
  assert.ok(!/catch \{ \/\* ignore \*\/ \}\n\s*finally \{ setPhotosLoadingMore/.test(read('DiscoverPeople.tsx')), 'someone else\'s photos no longer throw the error away')
  assert.match(read('AlbumPhotoGrid.tsx'), /onClick=\{\(\) => setOpenTry\(n => n \+ 1\)\}>Try again</)
})

test('Edit › Find… is in the menu bar, and ⌘F never takes you to another tab: a screen with no search box does nothing (3.37 UAT)', async () => {
  const { readFileSync } = await import('node:fs')
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /\{ label: 'Find…', accelerator: 'CmdOrCtrl\+F', click: \(\) => mainWindow\?\.webContents\.send\('app:find'\) \}/)
  const main = readFileSync('src/renderer/pages/MainPage.tsx', 'utf8')
  assert.match(main, /window\.flickrAPI\.onMenuFind\(find\)/)
  const findBlock = main.slice(main.indexOf('// Edit › Find… and ⌘F'), main.indexOf('window.flickrAPI.onMenuFind(find)'))
  assert.ok(findBlock.length > 0 && !/setView\(/.test(findBlock), 'Find never switches tabs')
  assert.ok((main.match(/aria-current=\{/g) ?? []).length >= 8, 'the open My Flickr tab is announced')
})

test('a search that stopped early only because the library list predates 3.37 says how to fix that; no other search does', async () => {
  const { searchCountLine } = await import('../src/shared/titleSearch')
  assert.match(searchCountLine({ query: 'x', operator: 'desc' }, 3, 3, { capped: true, checked: 1000, needsRebuild: true }), /press the Library button at the top of Health Check, then choose Rebuild from scratch\. Nothing on Flickr changes\.$/)
  assert.ok(!/Rebuild/.test(searchCountLine({ query: 'x' }, 3, 3, { capped: true, checked: 1000 })))
})

test('code review: a library search more than an hour old says how old the list is, and the empty screen says how to include newer photos', async () => {
  const { searchCountLine, searchEmptyText } = await import('../src/shared/titleSearch')
  const hourAgo = Date.now() - 6 * 3600_000
  assert.match(searchCountLine({ query: 'harbor' }, 3, 3, { fromLibrary: true, libraryAt: hourAgo }), /3 photos found · from your library list, updated 6 h ago$/)
  assert.equal(searchCountLine({ query: 'harbor' }, 3, 3, { fromLibrary: true, libraryAt: Date.now() - 5 * 60_000 }), '3 photos found', 'a fresh list says nothing more')
  assert.equal(searchCountLine({ query: 'harbor' }, 3, 3, { fromLibrary: false, libraryAt: hourAgo }), '3 photos found', 'a Flickr search says nothing about the list')
  assert.match(searchEmptyText({ query: 'harbor' }, { fromLibrary: true, libraryAt: hourAgo }).body, /To search more widely, choose Title or description in the menu beside the search box, or remove a filter\. This search used your library list from 6 hours ago, so it misses photos added or retitled on Flickr since then\. To update your library list, go to Health Check, press the Library button at the top, then choose Update now\.$/)
  const { readFileSync } = await import('node:fs')
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /\{ \.\.\.librarySearchPage\(db, page, sort \?\? 'date-posted-desc', search as PhotoSearchParams\), libraryAt: ready\.at \}/)
})
