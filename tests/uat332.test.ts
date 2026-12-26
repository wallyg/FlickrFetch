import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 3.32 UAT fix pass: what Tess and the owner found, the second code review, and the design changes the owner chose during UAT
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

test('seek: the nearest earlier and later dates with photos, skipping empty days, wrapping round the year', async () => {
  const { seekDays } = await import('../src/main/dateViews')
  const rows = [{ md: '01-03', n: 2 }, { md: '03-10', n: 5 }, { md: '11-14', n: 3 }, { md: '12-03', n: 1 }, { md: '06-01', n: 0 }]
  // Nov 28, with nothing on the days around it: back to Nov 14, ahead to Dec 3
  assert.deepEqual(seekDays(rows, 11, 28), { prev: { month: 11, day: 14, count: 3, videos: 0 }, next: { month: 12, day: 3, count: 1, videos: 0 } })
  // The year wraps: after Dec 3 comes Jan 3; before Jan 3 comes Dec 3
  assert.deepEqual(seekDays(rows, 12, 3).next, { month: 1, day: 3, count: 2, videos: 0 })
  assert.deepEqual(seekDays(rows, 1, 3).prev, { month: 12, day: 3, count: 1, videos: 0 })
  // A date with no photos (count 0) is skipped; with no other dates there is nowhere to go
  assert.deepEqual(seekDays(rows, 5, 31).next, { month: 11, day: 14, count: 3, videos: 0 }, 'June 1 has no photos, so it is skipped')
  assert.deepEqual(seekDays([{ md: '07-04', n: 4 }], 7, 4), { prev: null, next: null })
  const otd = read('src/renderer/components/OnThisDayPanel.tsx')
  assert.match(otd, /disabled=\{!data\.seekPrev\} onClick=\{\(\) => data\.seekPrev && step\(data\.seekPrev\)\}/)
  assert.match(otd, /disabled=\{!data\.seekNext\} onClick=\{\(\) => data\.seekNext && step\(data\.seekNext\)\}/)
  assert.match(otd, /onClick=\{\(\) => step\(data\.prev\)\}/, 'the one-day arrows stay')
})

test('second code review: an early-morning page read again is counted once', async () => {
  const { withEarlyMorning } = await import('../src/main/flickr')
  const ph = (id: string, taken: string): { id: string; title: string; dateTaken: string } => ({ id, title: id, dateTaken: taken })
  const search = { dateField: 'taken' as const, dateMin: '2019-11-30', dateMax: '2019-11-30' }
  const edge = async (): Promise<ReturnType<typeof ph>[]> => []
  await withEarlyMorning('u1', search, 'date-taken-asc', 1, { photos: [ph('a', '2019-11-30 10:00:00')], page: 1, pages: 2, total: 200 }, edge)
  const page2 = { photos: [ph('b', '2019-11-30 11:00:00'), ph('late', '2019-12-01 01:00:00')], page: 2, pages: 2, total: 200 }
  const first = await withEarlyMorning('u1', search, 'date-taken-asc', 2, page2, edge)
  const again = await withEarlyMorning('u1', search, 'date-taken-asc', 2, page2, edge)
  assert.equal(first.total, 199)
  assert.equal(again.total, 199, 'reading page 2 again doesn\'t take the misfiled photo off twice')
})

test('Back to the photo brings the full viewer back; its back button names where it goes', () => {
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(page, /drillFromViewer\(\{ kind: 'date', field, day, photo: asPeek\(detailPhoto\) \}, photoDetailReturnView, asPeek\(detailPhoto\), \{ photos: detailPhotos, index: photoDetailIndex!, name: detailSourceName \}\)/)
  assert.match(page, /cleanup: 'Health Check'/)
  assert.match(page, /\} else if \(!detailSnapshot\) \{\n\s*waitingToAdvanceRef\.current = true/, 'a brought-back viewer never fetches more photos at the end')
})

test('the viewer fills privacy and dates from the photo\'s details, counts the tag, names each copy button, and offers the organizer', () => {
  const d = read('src/renderer/components/PhotoDetail.tsx')
  assert.match(d, /if \(out\.ispublic === undefined && info\.visibility\)/)
  assert.match(d, /if \(!out\.datePosted && info\.datePosted\) out\.datePosted = String\(info\.datePosted\)/)
  assert.match(d, /const privacyBadge = getPrivacyBadge\(filled\)/)
  assert.match(d, /\{filled\.datePosted && \(/)
  assert.match(d, /countTagPhotos\(editNames\(tag\), 'any'\)/)
  assert.match(d, /<TagMenu where="viewer" tag=\{tag\} photo=\{photo\} count=\{count\}/)
  assert.match(d, /Photo \{\(index \+ 1\)\.toLocaleString\('en-US'\)\} of \{total\.toLocaleString\('en-US'\)\}/)
  for (const what of ['title', 'location', 'description', 'tags', 'Flickr link', 'photo ID']) assert.match(d, new RegExp(`<CopyButton what="${what}"`))
  assert.match(d, /aria-label=\{`Copy the \$\{what\}`\}/)
  assert.match(d, /\{!discoverMode && \(\n\s*<MoreMenu trigger="arrow" ariaLabel="More ways to open this photo on Flickr"/)
  assert.match(d, /<BatchEditButton style=\{styles\.menuBtn\} label="Flickr's organizer" getIds=\{async \(\) => \[photo\.id\]\} \/>/)
  const f = read('src/main/flickr.ts')
  assert.match(f, /datePosted: Number\(photo\.dates\.posted\)/)
  assert.match(f, /visibility: \{ ispublic: Number\(photo\.visibility\.ispublic\) \|\| 0/)
})

test('every select row uses the same words: albums, a Timeline day and On This Day', () => {
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(page, /\{albumSelectedIds\.size > 0 \? `\$\{countOf\(albumSelectedIds\.size, 'photo'\)\} selected` : 'Click photos to select them\. Shift-click another photo to also select all the photos in between\.'\}/)
  const roll = read('src/renderer/components/CameraRoll.tsx')
  assert.match(roll, />Select all \{peekList\.length\.toLocaleString\(\)\} shown<\/button>/)
  const otd = read('src/renderer/components/OnThisDayPanel.tsx')
  assert.match(otd, /`\$\{countOf\(selected\.size, 'photo'\)\} selected` : 'Click photos to select them\.'/)
  assert.match(otd, />Select all \{shown\.length\.toLocaleString\(\)\} shown<\/button>/)
  assert.match(otd, /\{selected\.size > 0 \? `Download \$\{countOf\(selected\.size, 'photo'\)\}` : 'Download selected'\}/)
  assert.match(otd, />Clear selection<\/button>/)
})

test('the Tags tray says what is selected, flags a selection the search hides, and opens photos in FlickrFetch', () => {
  const t = read('src/renderer/components/TagsPanel.tsx')
  assert.match(t, /\{countOf\(selected\.size, 'tag'\)\} selected\{matchCount === null \? '' : ` · \$\{selectedCountLine\(matchCount, shared\)\}`\}/)
  assert.match(t, /\{countOf\(hiddenTicks\.size, 'selected tag isn’t', 'selected tags aren’t'\)\} shown by this search/)
  assert.match(t, /borderStyle: 'dashed'/)
  assert.match(t, /aria-label=\{`Unselect the tag “\$\{display\}”`\}/)
  assert.match(t, /: 'Shows these photos here in FlickrFetch\.'\} onClick=\{viewTicked\}>Open in FlickrFetch/)
})

test('one search bar for names, and Health Check\'s filter on the list\'s count line', () => {
  const rail = read('src/renderer/components/RuleRail.tsx')
  assert.match(rail, /\{count \?\? ''\}<\/span>\n\s*\{action && [^\n]*\}\n\s*\{filter\}\n\s*\{sort\}/)
  assert.match(rail, /minHeight: 28, flexWrap: 'wrap'/)
  for (const f of ['AuditPanel', 'HealthPanel', 'AlbumsPanel']) {
    const p = read(`src/renderer/components/${f}.tsx`)
    assert.doesNotMatch(p, /<RailHead>Filter<\/RailHead>/, `${f}: the filter left the rail`)
    assert.match(p, /<ListHead filter=\{(<span [^\n]*?>)?<input ref=\{filterRef\} style=\{\{ \.\.\.filterInput, width: 240, minWidth: 160/, `${f}: the filter is on the count line, and Cmd+F still finds it`)
  }
})

test('someone\'s kept photos: tabs on their page, the owner\'s wording, a reading state, and People you keep', () => {
  const k = read('src/renderer/components/KeptTabs.tsx')
  assert.match(k, /`See the photos \$\{name\} took on this date in past years\.` : `See every month and day \$\{name\} took photos\.`/)
  assert.match(k, /To show them, FlickrFetch keeps a list on your Mac of the photos \{name\} shares with you: their public photos, plus any they share with friends or family if you’re on those lists\. It refreshes the list once a day until you remove it\. Nothing is downloaded, and nothing changes on Flickr\./)
  assert.match(k, /`Show \$\{name\}’s On This Day` : `Show \$\{name\}’s Timeline`/)
  assert.match(k, /Remove the list of \$\{name\}’s photos\?`, `\$\{name\}’s On This Day and Timeline tabs will be empty until you click their Show button again\. Nothing changes on Flickr\. Time Machine backups of this Mac may still have an older copy\.`, 'Remove list'/)   // reworded in 3.33 after Paige's cold read (#556)
  assert.match(k, /Reading \{name\}’s photos…/)
  assert.match(k, />Refresh list<\/button>\n\s*<button style=\{styles\.link\} onClick=\{\(\) => void remove\(\)\}>Remove list<\/button>/)
  assert.doesNotMatch(k, /isn’t told|Stop keeping/)
  const people = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(people, /<ChevronLeftIcon \/>People<\/button>/)
  assert.match(people, /<PeopleYouKeep people=\{keptPeople\} onOpen=/)
  assert.match(people, /style=\{userTab === 'onthisday' \? undefined : \{ display: 'none' \}\}/, 'their tabs stay drawn, so switching keeps your place')
  assert.doesNotMatch(people, /KeptControl/)
  // Their viewer's tag and date clicks go to their Photos tab
  assert.match(read('src/renderer/components/PhotoPeek.tsx'), /onTagClick=\{notMine \? \(onTheirDrill \? tag => onTheirDrill\(\{ kind: 'tag', tag \}\) : undefined\)/)
  for (const f of ['OnThisDayPanel', 'CameraRoll']) assert.match(read(`src/renderer/components/${f}.tsx`), /<PhotoPeek inPane notMine=\{!mine\} onTheirDrill=\{mine \? undefined : onTheirDrill\}/)
  // An empty list is never a reason to rebuild your library
  for (const f of ['OnThisDayPanel', 'TimelinePanel']) assert.match(read(`src/renderer/components/${f}.tsx`), /if \(!data\.hasData && owner\) return/)
})

test('photo tiles: privacy words in the hover, no right-click menu on someone else\'s photo, and badges on Discover\'s grids', () => {
  const tile = read('src/renderer/components/DateViewParts.tsx')
  assert.match(tile, /title=\{`\$\{photo\.title \|\| '\(no title\)'\}\$\{privacy \? `\\n\$\{privacy\}` : ''\}/)
  assert.match(tile, /if \(mine\) window\.flickrAPI\.showPhotoMenu/)
  assert.match(tile, /\$\{mine \? ' Right-click for more\.' : ''\}/)
  assert.match(read('src/renderer/components/PhotoGridShared.tsx'), /export function TilePrivacyBadge\(\{ photo \}: \{ photo: FlickrPhoto \}\)/)
  assert.equal((read('src/renderer/components/DiscoverPeople.tsx').match(/<TilePrivacyBadge photo=\{photo\} \/>/g) ?? []).length, 2)
  for (const f of ['DiscoverGroups', 'DiscoverExplore']) assert.match(read(`src/renderer/components/${f}.tsx`), /<TilePrivacyBadge photo=\{photo\} \/>/)
})

test('re-check fixes: Discover\'s Grid tiles carry the marks, Back to the photo keeps its list, seek says videos, names on Explore and Groups', () => {
  const ex = read('src/renderer/components/DiscoverExplore.tsx')
  const tile = ex.slice(ex.indexOf('export function DiscoverTile'), ex.indexOf('interface SelectBarProps'))
  assert.match(tile, /<TilePrivacyBadge photo=\{photo\} \/>/)
  assert.match(tile, /photo\.media === 'video' && \(/)
  assert.match(read('src/renderer/components/PhotoPeek.tsx'), /stays: inPane, list: photos, at \}/)
  assert.match(read('src/renderer/components/OnThisDayPanel.tsx'), /nearest later date with photos \(\$\{itemsLabel\(data\.seekNext\.count, data\.seekNext\.videos \?\? 0\)\}\)/)
  assert.match(read('src/renderer/components/OnThisDayPanel.tsx'), /data\.years\.flatMap\(y => expanded\[y\.year\] \?\? y\.photos\.slice\(0, PREVIEW\)\)/, 'the viewer steps through the photos on screen')
  for (const f of ['DiscoverExplore', 'DiscoverGroups']) for (const n of ['List', 'Grid', 'Rows']) assert.match(read(`src/renderer/components/${f}.tsx`), new RegExp(`aria-label="${n}" title="${n}" aria-pressed=`))
  const wn = read('src/renderer/data/changelog.ts')
  assert.doesNotMatch(wn.slice(wn.indexOf("version: '3.32'"), wn.indexOf("version: '3.31'")), /’/, 'one kind of apostrophe in the 3.32 entry')
})

test('Vera\'s release pass: a person is saved as text with a web picture address, and Sign out forgets the early-morning memory', async () => {
  const Database = (await import('better-sqlite3')).default
  const { addKept, listKept } = await import('../src/main/keptPeople')
  const db = new Database(':memory:')
  addKept(db, { nsid: '1@N01', username: 'ana', realname: 7 as unknown as string, avatarUrl: 'file:///etc/passwd' }, 1)
  const [p] = listKept(db)
  assert.equal(p.realname, '', 'a number is not a name')
  assert.equal(p.avatarUrl, '', 'only a web address is kept as a picture')
  addKept(db, { nsid: '1@N01', username: 'ana', avatarUrl: 'https://farm.staticflickr.com/x.jpg' }, 1)
  assert.equal(listKept(db)[0].avatarUrl, 'https://farm.staticflickr.com/x.jpg')
  assert.match(read('src/main/index.ts'), /stopAllKept\(\)[^\n]*\n  clearEarlyMorning\(\)/)
})

test('basic code review: a background read is watched until it ends, Esc only reaches the Timeline on screen, and the tray asks only about selected tags', async () => {
  const k = read('src/renderer/components/KeptTabs.tsx')
  assert.match(k, /if \(!kept\?\.reading \|\| busy\) return\n\s*const t = setInterval\(\(\) => window\.dispatchEvent\(new Event\(KEPT_CHANGED\)\), 3000\)/)
  assert.match(read('src/renderer/pages/MainPage.tsx'), /active=\{appMode === 'you' && view === 'timeline'/)
  assert.equal((read('src/renderer/components/DiscoverPeople.tsx').match(/active=\{findActive && userTab === '(onthisday|timeline)'\}/g) ?? []).length, 2)
  assert.match(read('src/renderer/components/TagsPanel.tsx'), /window\.flickrAPI\.tagsShownOf\(query, \[\.\.\.selected\.values\(\)\]\)/)
  const Database = (await import('better-sqlite3')).default
  assert.ok(Database)
  assert.match(read('src/main/tagIndex.ts'), /AND COALESCE\(display, name\) IN \(\$\{wanted\.map\(\(\) => '\?'\)\.join\(','\)\}\)/, 'the names are bound values')
})
