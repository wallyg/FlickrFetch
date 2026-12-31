import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { albumsDb } from '../src/main/albumDb'
import { albumFlagged, albumList, albumSet, albumSummary, lookUpAlbum } from '../src/main/albumChecks'
import { albumNamesFailed, albumNamesKnown, albumNamesNow, askAboutAlbumNames, slipWhy } from '../src/main/albumNames'
import { readAlbumList, syncAlbums } from '../src/main/albumSync'
import { setSpellRunner } from '../src/main/spellChecker'
import { whatChanged } from '../src/main/fixRecord'
import { ruleById, ruleState } from '../src/shared/cleanupRules'
import { ALBUM_SORTS, albumItems, canSort, isAlbumSort, matchNames, sortAlbums } from '../src/shared/albumOrder'
import { followList } from '../src/shared/viewerList'
import { suspectWords } from '../src/shared/titleSpelling'
import { addAlbum, addPhotos, farDate, libraryTables, memoryDb, type PhotoRow } from './helpers'

// 3.49 Album Lists & Names: sorting and searching albums (#468, #822), Next in the order on screen (#823), the organizer line (#385), See what's flagged
// (#819), album names to tidy (#492), Empty albums off (#619) and a short album list that removes nothing (#824). Every name is made up.

const src = (p: string): string => readFileSync(p, 'utf8')
const db = (): NonNullable<ReturnType<typeof getDb>> => getDb()!

// ---- #824: the album list from Flickr
type Page = { pages?: number; total?: number | string; ids: (string | number)[] }
const flickr = (pages: Page[]) => async (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
  if (method === 'flickr.collections.getTree') return { collections: { collection: [] } }
  if (method === 'flickr.photosets.getPhotos') return { photoset: { pages: 1, photo: [{ id: `p${String(params.photoset_id)}` }] } }
  const p = pages[Number(params.page) - 1]
  return { photosets: { pages: p.pages ?? pages.length, ...(p.total === undefined ? {} : { total: p.total }), photoset: p.ids.map(id => ({ id, title: { _content: `Album ${id}` }, description: { _content: '' }, photos: 1 })) } }
}
const complete = async (pages: Page[]): Promise<boolean> => (await readAlbumList(flickr(pages) as never, '1@N01')).complete

test('the album list is complete only when Flickr accounts for every album (#824)', async () => {
  assert.equal(await complete([{ total: 3, ids: ['1', '2'] }, { total: 3, ids: ['3'] }]), true)
  assert.equal(await complete([{ total: '2', ids: ['1', '2'] }]), true, 'Flickr sometimes sends numbers as text')
  assert.equal(await complete([{ total: 0, ids: [] }]), true, 'no albums at all')
  assert.equal(await complete([{ total: 3, ids: ['1', '2'] }, { total: 3, ids: [] }]), false, 'an empty second page')
  assert.equal(await complete([{ total: 2, ids: ['1', '2'] }, { total: 2, ids: [] }]), false, 'an empty second page, even when the number is right')
  assert.equal(await complete([{ ids: ['1', '2'] }]), false, 'no total')
  assert.equal(await complete([{ total: 3, ids: ['1', '2'] }, { total: 2, ids: ['3'] }]), false, 'a total that changes between pages')
  assert.equal(await complete([{ total: 3, ids: ['1', '2'] }, { total: 3, ids: ['2'] }]), false, 'an album twice')
  assert.equal(await complete([{ total: 2, ids: ['1', '2;drop'] }]), false, 'a number that is not one')
})

test('a short list saves what came, removes no album and no mark; the next whole one removes what is really gone (#824)', async () => {
  const d = memoryDb()
  for (const id of ['1', '2', '3']) addAlbum(d, id, `Lakeport ${id}`, [`p${id}`])
  d.prepare("INSERT INTO album_health_state (album_id, condition, status, updated_at) VALUES ('3', 'noDesc', 'fine', 1)").run()
  const opts = { nsid: '1@N01', mode: 'refresh' as const, cancelled: () => false, progress: () => undefined }
  const ids = (): string[] => (d.prepare('SELECT id FROM album ORDER BY id').all() as { id: string }[]).map(r => r.id)
  assert.equal(await syncAlbums(d, flickr([{ total: 3, ids: ['1', '2'] }, { total: 3, ids: [] }]) as never, opts), 'partial')
  assert.deepEqual(ids(), ['1', '2', '3']); assert.equal((d.prepare('SELECT COUNT(*) AS n FROM album_health_state').get() as { n: number }).n, 1)
  assert.equal(await syncAlbums(d, flickr([{ total: 2, ids: ['1', '2'] }]) as never, opts), 'whole')
  assert.deepEqual(ids(), ['1', '2']); assert.equal((d.prepare('SELECT COUNT(*) AS n FROM album_health_state').get() as { n: number }).n, 0)
  assert.match(src('src/renderer/components/TagScanParts.tsx'), /albumsPartial/, 'and the screen says so')
})

// ---- #468, #822: sorting and searching
const A = (id: string, title: string, photoCount?: number, created?: number, videoCount = 0): { id: string; title: string; photoCount?: number; videoCount: number; created?: number } => ({ id, title, photoCount, videoCount, created })
test('albums sort by title, size and date; ties keep the order on Flickr, and the list itself is not changed', () => {
  const list = [A('1', 'Route 10', 5, 300), A('2', 'Éclair Shop', 9, 100), A('3', 'route 2', 5, 200, 4), A('4', 'Dock', 5)]
  const by = (s: Parameters<typeof sortAlbums>[1]): string => sortAlbums(list, s).map(a => a.id).join('')
  assert.equal(by('flickr'), '1234'); assert.equal(by('title'), '4231'); assert.equal(by('title-desc'), '1324')
  assert.equal(by('most'), '2314'); assert.equal(by('fewest'), '1423'); assert.equal(by('newest'), '1324', 'one without a date goes last')
  assert.equal(list.map(a => a.id).join(''), '1234')
  assert.equal(new Set(ALBUM_SORTS.map(s => s.id)).size, 6); assert.equal(isAlbumSort('most'), true); assert.equal(isAlbumSort('toString'), false)
  assert.equal(canSort([A('1', 'x')], 'count'), false); assert.equal(canSort([A('1', 'x'), A('2', 'y', 3)], 'count'), true); assert.equal(canSort([A('1', 'x')]), true)
  assert.equal(albumItems({ photoCount: 1, videoCount: 2 }), '1 photo · 2 videos')
})

test('searching album names ignores accents, capitals and curly marks', () => {
  const list = [A('1', 'Café Verde'), A('2', 'Old Mill’s Yard'), A('3', 'Verde')]
  const f = (q: string, op: Parameters<typeof matchNames>[2] = 'contains'): string => matchNames(list, q, op).map(a => a.id).join('')
  assert.equal(f('cafe'), '1'); assert.equal(f("MILL'S"), '2'); assert.equal(f('verde'), '13'); assert.equal(f('verde', 'starts'), '3')
  assert.equal(f('verde', 'ends'), '13'); assert.equal(f('verde', 'exact'), '3'); assert.equal(f('  '), '123')
  for (const p of ['AlbumList', 'CollectionList', 'CollectionDetail']) assert.match(src(`src/renderer/components/${p}.tsx`), /matchNames\(/, p)
})

test('a list that did not all load says so, keeps what came, and Refresh is on the empty screen too (#822)', () => {
  const s = src('src/renderer/components/AlbumList.tsx')
  assert.match(s, /Couldn’t load all your albums\./); assert.match(s, /You have no albums on Flickr yet\.<\/p>\{refreshBtn\}/)
  assert.match(s, /if \(keep\) \{ setAlbums\(/, 'a refresh swaps the whole list in at once')
})

// ---- #822, #823, #385: inside an album
test('sorting an album loads the rest first, and Next follows the photos on screen (#822, #823)', () => {
  const grid = src('src/renderer/components/AlbumPhotoGrid.tsx'), page = src('src/renderer/pages/MainPage.tsx')
  assert.match(grid, /Loading the rest to sort them…/); assert.match(grid, /Couldn’t load the rest, so only /)
  assert.doesNotMatch(grid, /onPhotosLoaded/); assert.doesNotMatch(page, /loadedAlbumPhotos/)
  assert.match(page, /albumPhotos/)
})
test('the album’s ⋯ opens the photos shown in the organizer, and waits until every match is found (#385)', () => {
  const page = src('src/renderer/pages/MainPage.tsx'), menu = page.slice(page.indexOf('ariaLabel="More actions for this album"'))
  assert.match(menu.slice(0, 1600), /BatchEditButton/); assert.match(menu.slice(0, 1600), /Finding all matches…/); assert.match(menu.slice(0, 1800), /Clear download records/)
})

// ---- #492: names; #819: one album looked up. On the app's own database
const HARBOR = { lat: 45, lon: 10 }
before(() => {
  openDatabase('albums349@N00'); libraryTables(db()); albumsDb()
  const mk = (n: number, prefix: string, title: (i: number) => string): PhotoRow[] => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, title: title(i), taken: `${farDate(i)} 00:00:00`, lat: HARBOR.lat + (i % 10) * 0.0001, lon: HARBOR.lon + Math.floor(i / 10) * 0.0001 }))
  const letters = (i: number): string => String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26))
  const a = mk(100, '1', i => `Lakeport ${letters(i)}`), b = mk(60, '2', i => `Zora'i ${letters(i)}`), c = mk(60, '3', i => `Fairmoor ${letters(i)}`)
  addPhotos(db(), [...a, ...b, ...c, { id: '9', title: 'Stray', taken: `${farDate(300)} 00:00:00`, lat: 60, lon: 40 }])
  addAlbum(db(), '101', 'Lakeport: Harbor', [...a.map(p => p.id), '9'], 'place')
  addAlbum(db(), '102', 'Lakport: Old Mill', [])
  addAlbum(db(), '103', 'Old Mill ', ['10'])
  addAlbum(db(), '104', ' Lakport ', ['11'])
  addAlbum(db(), '105', 'Zoraʻi', ['20'])
  addAlbum(db(), '106', 'Fairrmoor', ['30'])
  addAlbum(db(), '107', 'Lakepart Days', ['12'])
  db().prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('has_albums_37', '1'), ('last_scan_at', '5'), ('albums_scanned_at', '5')").run()
})
after(() => setSpellRunner(null))

test('album names: before the Mac has answered, only extra spaces are listed, and the list says it is not whole (#492)', async () => {
  assert.equal(albumNamesKnown(db()), false); assert.equal(albumSummary().spelling, 'checking')
  assert.deepEqual([...albumNamesNow(db()).keys()].sort(), ['103', '104'])
  setSpellRunner(async () => { throw new Error('no checker') })
  await askAboutAlbumNames(db())
  assert.equal(albumNamesFailed(db()), true); assert.equal(albumSummary().spelling, 'unavailable')
})

test('album names: typos counted with your photo titles, less the words the Mac knows and the spellings you accepted (#492)', async () => {
  const asked: string[] = []
  setSpellRunner(async words => { asked.push(...words); return new Map(words.map(w => [w, w === 'Lakepart'])) })
  db().prepare("UPDATE tag_index_meta SET value = '6' WHERE key = 'last_scan_at'").run()   // a new update: it asks again at once
  await askAboutAlbumNames(db())
  assert.deepEqual([...new Set(asked)].sort(), ['Fairrmoor', 'Lakepart', 'Lakport'], 'a word is asked about once, and Zoraʻi is no typo of Zora\'i')
  assert.equal(albumNamesKnown(db()), true); assert.equal(albumSummary().spelling, undefined)
  db().prepare("INSERT INTO title_spelling_ok (word, at) VALUES ('fairrmoor', 1)").run()
  const now = albumNamesNow(db())
  assert.deepEqual([...now.keys()].sort(), ['102', '103', '104'])
  assert.equal(now.get('102')!.shouldRead, 'Lakeport: Old Mill'); assert.equal(now.get('104')!.shouldRead, 'Lakeport'); assert.equal(now.get('104')!.stray, 'both')
  assert.equal(slipWhy(now.get('102')!), '“Lakeport” is in 101 of your photo titles and album names.')
  assert.equal(slipWhy(now.get('103')!), 'There’s an extra space at the end.')
})

test('album names: the list, the counts, the marks and the look after an update agree (#492)', () => {
  const list = albumList({ condition: 'names', status: 'open', sort: 'title', offset: 0, limit: 50 })
  assert.equal(list.total, 3)
  const row = list.rows.find(r => r.id === '103')!
  assert.equal(row.title, 'Old Mill ', 'the space is still there to be shown'); assert.equal(row.stray, true); assert.equal(row.isPhoto, false)
  albumSet({ id: '103', condition: 'names', status: 'fine' }); albumSet({ id: '104', condition: 'names', status: 'plan' })
  const counts = albumSummary().rows.find(r => r.condition === 'names')!
  assert.deepEqual([counts.open, counts.fine, counts.plan], [1, 1, 1]); assert.deepEqual(albumFlagged('names').sort(), ['102', '104'])
  assert.deepEqual(albumList({ condition: 'names', status: 'fine', offset: 0, limit: 50 }).rows.map(r => r.id), ['103'])
  // Renamed on Flickr and updated: in the plan it's no longer flagged
  db().prepare("UPDATE album SET title = 'Lakeport' WHERE id = '104'").run()
  assert.equal(albumList({ condition: 'names', status: 'plan', offset: 0, limit: 50 }).rows[0].unflagged, true)
  assert.deepEqual(whatChanged('albums:names', { t: 'Lakport' }, { t: 'Lakeport' }), { before: 'Lakport', after: 'Lakeport' })
  assert.deepEqual(whatChanged('albums:names', { t: 'Old Mill ' }, { t: 'Old Mill' }), { before: 'Old Mill, with an extra space', after: 'Old Mill' })
  assert.equal(whatChanged('albums:names', { t: 'Lakport', c: 1 }, { t: 'Lakport', c: 2 }), null)
  // The app shows names as text and never changes one: every way to fix it opens Flickr
  assert.match(src('src/renderer/components/AlbumsPanel.tsx'), /item\.stray \? <StrayTitle title=\{item\.title\} \/>/)
})

test('asking about a few words gives what asking about all of them does (#492)', async () => {
  const { suspectWordSteps } = await import('../src/shared/titleSpelling')
  const titles = Array.from({ length: 40 }, (_, i) => `Harbor ${String.fromCharCode(97 + i % 26)}${i}x`).concat('Harbro', 'Hrabor')
  const w = suspectWordSteps(titles, new Set(['harbro'])); let s = w.next(); while (!s.done) s = w.next()
  assert.deepEqual(s.value.map(x => ({ key: x.key, suggestion: x.suggestion, used: x.used })), [{ key: 'harbro', suggestion: 'Harbor', used: 40 }])
  assert.equal(suspectWords(titles).length, 2); assert.equal('used' in suspectWords(titles)[0], false)
})

test('See what’s flagged looks an album up by its number, and never gives a false all-clear (#819)', () => {
  assert.deepEqual(lookUpAlbum('101'), { id: '101', title: 'Lakeport: Harbor', known: true, read: true, misfit: 1, missing: 0 })
  assert.deepEqual(lookUpAlbum('999'), { id: '999', title: '', known: false, read: true, misfit: 0, missing: 0 })
  for (const bad of ['', '1 OR 1=1', "1'", 101, null, { id: '101' }, '1'.repeat(26)]) assert.equal(lookUpAlbum(bad).known, false)
  const page = src('src/renderer/pages/MainPage.tsx'), panel = src('src/renderer/components/HealthPanel.tsx')
  assert.match(page, /setAlbumCheck\(\{ id: a\.id, nonce: Date\.now\(\) \}\)/, 'the window sends only its number')
  assert.match(page, /if \(view !== 'cleanup'\) setCleanupBack\(null\)/, 'leaving another way drops the way back')
  assert.match(panel, /This album isn’t in your library yet/)
})

test('Empty albums starts switched off, and a choice you made stays (#619)', () => {
  assert.equal(ruleById('albums:empty')?.defaultState, 'off'); assert.equal(ruleState(undefined, 'albums:empty'), 'off')
  assert.equal(ruleState({ 'albums:empty': 'on' }, 'albums:empty'), 'on'); assert.equal(ruleState(undefined, 'albums:names'), 'optional')
})

test('found in the test app (3.49): your place in Rows view, a download that waits for every match, no stray 0, and the way back always there', () => {
  const src = (f: string): string => readFileSync(join(process.cwd(), 'src/renderer', f), 'utf-8')
  // A hidden screen measures 0 wide. Taking that drew no rows, and coming back put you at the top
  for (const f of ['components/AlbumPhotoGrid.tsx', 'components/PhotoGrid.tsx']) assert.match(src(f), /if \(entry\.contentRect\.width > 0\) setContainerWidth/, f)
  const main = src('pages/MainPage.tsx')
  assert.match(main, /disabled=\{albumFinding \|\| albumFilteredPhotos\.length === 0\}/, 'Download N shown waits for all the matches, like the organizer line')
  assert.doesNotMatch(src('components/EditQueue.tsx'), /\{undoLater && </, 'a count of 0 would be written on screen')
  const panel = src('components/CleanupPanel.tsx')
  assert.equal(panel.split('{back}').length - 1, 3, 'while loading, before the library list is built, and with the reports or an update')
  assert.match(src('components/HealthPanel.tsx'), /elsewhere \? `No photos in \$\{inName\} have this problem` : `Nothing to review in \$\{inName\}`/)
})

// ---- 3.49 code review
test('the viewer follows its album: same photo, new order, and what loads after a photo leaves a filter still comes (#823)', () => {
  const p = (...ids: string[]): { id: string }[] => ids.map(id => ({ id }))
  const list = p('a', 'b', 'c')
  assert.equal(followList(list, list, 1), null)
  assert.deepEqual(followList(p('c', 'b', 'a', 'd'), list, 2), { list: p('c', 'b', 'a', 'd'), index: 0 })
  assert.deepEqual(followList(p('b', 'c', 'd', 'e'), list, 0), { list: p('a', 'b', 'c', 'd', 'e'), index: 0 }, 'photo a was downloaded, with Not downloaded on')
  assert.equal(followList(p('b', 'c'), list, 0), null, 'nothing new: the list it was opened from stays')
  assert.equal(followList(p('x'), [], 0), null, 'no photo open')
  const page = src('src/renderer/pages/MainPage.tsx')
  assert.match(page, /if \(photoDetailIndex === null\) \{ waitingToAdvanceRef\.current = false; return \}/)
  assert.match(page, /const handlePrevPhoto = [^\n]*\n\s*waitingToAdvanceRef\.current = false/)
})

test('album names: the spreadsheet says what to change, and a name not checked yet is never called fixed (#492)', async () => {
  db().prepare("UPDATE album SET title = 'Lakport Pier' WHERE id = '104'").run()
  const { albumsCsvRows } = await import('../src/main/albumChecks')
  const rows = albumsCsvRows({ condition: 'names', status: 'open' })
  assert.match(rows.find(r => r[0].includes('Old Mill'))![1], /Should be “Lakeport: Old Mill”\. “Lakeport” is in /)
  const planned = (): boolean | undefined => albumList({ condition: 'names', status: 'plan', offset: 0, limit: 50 }).rows.find(r => r.id === '104')!.unflagged
  assert.equal(planned(), undefined, 'still a typo')
  db().prepare('DELETE FROM title_spelling_word').run()   // other spelling languages were chosen: every word is asked about again
  assert.equal(albumNamesKnown(db()), false); assert.equal(planned(), undefined)
})

test('album names are worked out in steps for the look after an update, with the same answer', async () => {
  const { albumNamesKnownSteps } = await import('../src/main/albumNames')
  db().prepare("UPDATE tag_index_meta SET value = '7' WHERE key = 'last_scan_at'").run()
  const work = albumNamesKnownSteps(db()); let rests = 0, s = work.next(); while (!s.done) { rests++; s = work.next() }
  assert.ok(rests > 0); assert.equal(s.value, albumNamesKnown(db()))
  assert.match(src('src/main/healthPlan.ts'), /yield\* albumNamesKnownSteps\(albumsDb\(\)\)/)
})

test('a short refresh keeps the albums it had; a partly checked list says so; the album’s own count is read again', () => {
  assert.match(src('src/renderer/components/AlbumList.tsx'), /found\.size < said \? \[\.\.\.found\.values\(\), \.\.\.prev\.filter\(a => !found\.has\(a\.id\)\)\]/)
  assert.match(src('src/renderer/components/AlbumsPanel.tsx'), /rows\.length > 0 && spellingNote/)
  assert.match(src('src/renderer/components/HealthPanel.tsx'), /\[album, refreshKey, !!toolbarLeft\]/)
})
