import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ipcMain, safeStorage } from 'electron'
import { openDatabase, getDb } from '../src/main/database'
import { saveToken } from '../src/main/auth'
import { loadSecrets } from '../src/main/secretStore'
import { getTagIndexStatus } from '../src/main/tagIndex'
import { countMatches, listedPhotos, makeList, pickAsk, pickItems } from '../src/main/pickList'
import { chosenPhotos, registerTagEditIpc } from '../src/main/tagEdit'
import { canSearchLibrary, librarySearchPage } from '../src/main/librarySearch'
import { askFor, MAX_SELECTED, sampleOf } from '../src/shared/pick'
import { aboutPicked, afterSearch, type PhotoPicker } from '../src/renderer/hooks/usePhotoSelection'
import { furtherDown, oncePerPhoto, searchWords } from '../src/renderer/components/PhotoGridShared'
import PhotoSelectBar from '../src/renderer/components/PhotoSelectBar'
import { addPhotos, addTag, libraryTables } from './helpers'
import type { FrozenPick, MatchList, PickFilters } from '../src/shared/types'

// Select all, for everything a search finds, and picking across searches (#621, #622, 3.47): Vera's rules. Everything here is made up.

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')
const db = (): NonNullable<ReturnType<typeof getDb>> => getDb()!
const none: PickFilters = { media: 'all', privacy: 'all', downloaded: 'all', license: 'all' }
const list = (r: MatchList): { list: number; ids: string[] } => { assert.ok(r.ok, JSON.stringify(r)); return r as { ok: true; list: number; ids: string[] } }
const pick = (r: { list: number; ids: string[] }, more: Partial<FrozenPick> = {}): FrozenPick => ({ list: r.list, without: [], also: [], count: r.ids.length, ...more })
const calls = new Map<string, (...a: unknown[]) => unknown>()
const ask = (name: string, ...a: unknown[]): unknown => calls.get(name)!(null, ...a)
const meta = (k: string, v: string): void => { db().prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(k, v) }
const inIndex = (ids: string[]): void => { const put = db().prepare('INSERT OR REPLACE INTO tag_indexed_photo (photo_id, last_update, scan_id) VALUES (?, 1, 1)'); for (const id of ids) put.run(id) }
const BIG = 6000

function fill(): void {
  libraryTables(db()); getTagIndexStatus()
  meta('has_photo_meta', '1')
  meta('has_catalog_v2', '1'); meta('has_scan_36', '1')
  const rows = [
    { id: '1', title: 'Old Mill at dawn', taken: '2012-05-01 09:00:00', uploaded: 1336000000 },
    { id: '2', title: 'Old Mill, the wheel', taken: '2012-05-31 23:30:00', uploaded: 1336000001, media: 'video' },
    { id: '3', title: 'Pier', taken: '2012-06-01 08:00:00', uploaded: 1336000002, privacy: 4 },
    { id: '4', title: 'Old Mill in snow', taken: '2013-01-01 08:00:00', uploaded: 1336000003, privacy: 3 }
  ]
  addPhotos(db(), rows); inIndex(rows.map(r => r.id))
  addPhotos(db(), [{ id: '5', title: 'Old Mill, half read' }])   // not in the list whole: an edit couldn't reach it
  addTag(db(), 'Lakeport', ['1', '3']); addTag(db(), 'Harbor', ['1', '4'])
  const many = Array.from({ length: BIG }, (_, i) => String(10000 + i))
  addPhotos(db(), many.map(id => ({ id, title: 'Galery wall' }))); inIndex(many)
  addTag(db(), 'Wall', many)
  db().prepare("UPDATE photo_meta SET license = '4' WHERE photo_id IN ('1','2')").run(); db().prepare("UPDATE photo_meta SET license = '0' WHERE photo_id = '4'").run()
  db().prepare("INSERT INTO photo_download_record (photo_id, last_downloaded_at) VALUES ('1', 1)").run()
}
before(async () => {
  const flip = (t: string): string => t.split('').reverse().join('')
  Object.assign(safeStorage, { isEncryptionAvailable: () => true, encryptString: (t: string) => Buffer.from(flip(t), 'utf-8'), decryptString: (b: Buffer) => flip(b.toString('utf-8')) })
  await loadSecrets([])
  saveToken({ accessToken: 'a', accessTokenSecret: 'b', nsid: '1@N01', username: 'me', realname: 'Me', perms: 'write' })
  Object.assign(ipcMain, { handle: (n: string, f: (...a: unknown[]) => unknown) => { calls.set(n, f) }, on: () => undefined })
  openDatabase('select347@N00'); fill(); registerTagEditIpc(() => null)
})

test('every filter counts, together, and the list is the same photos the grid shows', () => {
  const ids = (s: object, f: Partial<PickFilters> = {}): string[] => list(makeList(s, { ...none, ...f })).ids
  assert.deepEqual(ids({ query: 'old mill' }), ['4', '2', '1'], 'newest first, and only photos an edit can reach')
  assert.deepEqual(ids({ query: 'old mill' }, { media: 'video' }), ['2']); assert.deepEqual(ids({ query: 'old mill' }, { media: 'photo' }), ['4', '1'])
  assert.deepEqual(ids({}, { privacy: 'private' }), ['3']); assert.deepEqual(ids({}, { privacy: 'friendsFamily' }), ['4'])
  assert.deepEqual(ids({ query: 'mill' }, { downloaded: 'downloaded' }), ['1']); assert.deepEqual(ids({ query: 'mill' }, { downloaded: 'not-downloaded' }), ['4', '2'])
  assert.deepEqual(ids({ tagQuery: 'lakeport, harbor', tagMode: 'any' }), ['4', '3', '1']); assert.deepEqual(ids({ tagQuery: 'lakeport, harbor', tagMode: 'all' }), ['1'])
  assert.deepEqual(ids({ dateField: 'taken', dateMin: '2012-05-01', dateMax: '2012-05-31' }), ['2', '1'], 'the last day counts whole')
  assert.deepEqual(ids({ query: 'mill', tagQuery: 'harbor' }, { privacy: 'public' }), ['1'])
  assert.deepEqual(ids({ tagQuery: 'nosuchtag' }), [], 'a tag nobody has finds nothing, never everything')
  // The page of photos keeps its matches in memory; Select all reads them there and gets the same answer
  const s = { query: 'old mill' } as const, before = ids(s)
  librarySearchPage(db(), 1, 'date-posted-desc', s)
  assert.deepEqual(ids(s), before)
})

test('a license or description search needs a Rebuild first, and is never read as "no filter"', () => {
  assert.deepEqual(makeList({}, { ...none, license: 'cc' }), { ok: false, no: 'rebuild' })
  assert.deepEqual(countMatches({ query: 'mill', operator: 'desc' }, none), { ok: false, no: 'rebuild' })
  meta('has_search_37', '1')
  assert.deepEqual(list(makeList({}, { ...none, license: 'cc' })).ids, ['2', '1']); assert.deepEqual(list(makeList({}, { ...none, license: 'arr' })).ids, ['4'])
})

test('no search and no filter, or one it doesn’t know: no list', () => {
  for (const [s, f] of [[{}, none], [{ query: '  ', tagQuery: ' , ' }, none], [undefined, none], [{ query: 'x' }, undefined], [{ query: 'x' }, { ...none, media: 'gif' }], [{ query: 'x' }, { media: 'all' }], [{ query: 'x', color: 'red' }, none],
    [{ query: 'x', operator: 'regex' }, none], [{ dateMin: '2012-01-01' }, none], [{ dateField: 'taken', dateMin: 'May' }, none], [{ query: 'x' }, { ...none, license: 'toString' }], [{ query: 'x', photoId: '1' }, none]] as [unknown, unknown][]) {
    assert.equal(pickAsk(s, f), null, JSON.stringify([s, f])); assert.deepEqual(makeList(s, f), { ok: false, no: 'off' })
  }
  assert.ok(!/photoId/.test(src('src/renderer/components/PhotoGrid.tsx').split('buildSearchParams =')[1].split('return params')[0]), 'a photo ID in the box is not a filter (#673)')
})

test('the list stays as it was when pressed, and anything that doesn’t add up is refused', () => {
  const r = list(makeList({ query: 'old mill' }, none))
  addPhotos(db(), [{ id: '7', title: 'Old Mill, new', uploaded: 1336000009 }]); inIndex(['7'])   // a library update brings one more
  assert.deepEqual(listedPhotos(pick(r)), r.ids); assert.deepEqual(listedPhotos(pick(r, { without: ['2'], also: ['3'], count: 3 })), ['4', '1', '3'])
  assert.deepEqual(countMatches({ query: 'old mill' }, none), { ok: true, count: 4 })
  const bad: unknown[] = [pick(r, { count: 4 }), pick(r, { list: 999 }), pick(r, { without: ['3'], count: 2 }), pick(r, { also: ['2'] }), pick(r, { also: ['1; DROP'], count: 4 }), { list: r.list, also: [], count: 3 }, { list: r.list, without: [], count: 3 },
    { list: r.list, without: [], also: [] }, pick(r, { without: [...r.ids], count: 0 }), null, 'all', {}]
  for (const v of bad) { assert.equal(listedPhotos(v), null, JSON.stringify(v)); assert.equal(chosenPhotos(v), null); assert.equal(pickItems(v), null) }
  db().prepare("DELETE FROM photo_meta WHERE photo_id = '7'").run(); db().prepare("DELETE FROM tag_indexed_photo WHERE photo_id = '7'").run()
})

test('5,000 is the most for tags, and over it nothing starts; a download takes them all, with titles from the library list', () => {
  const r = list(makeList({ tagQuery: 'wall' }, none)), whole = pick(r)
  assert.equal(r.ids.length, BIG); assert.equal(chosenPhotos(whole), null)
  const off = r.ids.slice(0, BIG - MAX_SELECTED - 1)
  assert.equal(chosenPhotos(pick(r, { without: off, count: MAX_SELECTED + 1 })), null, 'one over')
  assert.equal(chosenPhotos(pick(r, { without: r.ids.slice(0, BIG - MAX_SELECTED), count: MAX_SELECTED }))?.length, MAX_SELECTED)
  for (const [name, ...a] of [['tagEdit:startAddOnPhotos', 'Gallery', whole, BIG], ['tagEdit:startOnPhotos', ['wall'], whole, BIG]] as [string, ...unknown[]][]) {
    assert.deepEqual(ask(name, ...a), { ok: false, message: 'To add or remove a tag, select 5,000 photos or fewer. Nothing was changed.' })
  }
  const items = pickItems(whole)!
  assert.equal(items.length, BIG); assert.deepEqual(items[0], { id: r.ids[0], title: 'Galery wall', media: 'photo' })
})

test('Add starts only with the number its button showed', () => {
  const r = list(makeList({ query: 'old mill' }, none))
  for (const shown of [undefined, 0, 2, 4, '3']) {
    const got = ask('tagEdit:startAddOnPhotos', 'Mill', pick(r), shown) as { ok: boolean; grown?: true; message: string }
    assert.equal(got.ok, false); assert.equal(got.grown, true); assert.match(got.message, /would now add the tag to 3 photos, so no tags were added\./)
  }
  assert.equal((ask('tagEdit:startAddOnPhotos', 'Mill', { ...pick(r), without: undefined }, 3) as { message: string }).message, "Couldn't tell which photos were selected. Nothing was changed. Close this and select them again.")
  assert.deepEqual(ask('tagEdit:notInLibrary', ['1', '99']), ['99'])
})

test('a list ends with the account it was made for', () => {
  const r = list(makeList({ query: 'old mill' }, none))
  openDatabase('someoneelse@N00'); fill()
  assert.equal(listedPhotos(pick(r)), null)
})

test('what the window sends: the list’s number with what was unticked and added since, or just the photos picked by hand', () => {
  assert.deepEqual(askFor(new Set(['1', '2'])), ['1', '2'])
  assert.deepEqual(askFor(new Set(['1', '9']), { list: 4, ids: new Set(['1', '2']) }), { list: 4, without: ['2'], also: ['9'], count: 2 })
})

test('a changed search clears a Select all and says so; photos picked by hand stay, and are counted', () => {
  assert.equal(afterSearch(772, true), 'Selection of 772 photos cleared, because the search changed.')
  assert.equal(afterSearch(12, false), ''); assert.equal(afterSearch(0, true), '')
  assert.equal(aboutPicked(new Set(['1', '2']), null, '', 0), '')
  assert.equal(aboutPicked(new Set(['1', '2', '3']), null, '', 2), '2 of them aren’t on the screen behind this box.')
  const frozen = { list: 1, ids: new Set(['1', '2', '3']) }, words = searchWords({ query: 'old mill', tagQuery: 'harbor, lakeport' }, { ...none, media: 'video' })
  assert.equal(words, 'Title contains: old mill · Tags: harbor or lakeport · Videos only')
  assert.equal(aboutPicked(new Set(['1', '2', '3']), frozen, words, 1), `The photos you selected are all the ones your search found (${words}). 1 of them isn’t on the screen behind this box.`)
  const page = src('src/renderer/pages/MainPage.tsx')
  assert.match(page, /const photostreamAsked = JSON\.stringify\(\[\{ \.\.\.photostreamSearch, needLicense: undefined \}, photostreamFilters\]\)/, 'the search and every filter')
  assert.equal((page.match(/\.picked\(\)/g) ?? []).length, 2, 'Add and Remove act on the same photos'); assert.match(page, /sel\.frozen \? await window\.flickrAPI\.getPickItems\(sel\.pick\(\)\)/, 'and so does Download')
  assert.match(page, /if \(!items \|\| items\.length !== sel\.ids\.size\)/, 'a download is of the number on the bar, or doesn’t start')
})

test('a long selection shows its first photos and a few from all through the rest', () => {
  const ids = Array.from({ length: 5000 }, (_, i) => String(i)), s = sampleOf(ids)
  assert.equal(s.length, 400); assert.equal(new Set(s).size, 400); assert.equal(s[389], '389'); assert.equal(s[399], '4999'); assert.ok(Number(s[390]) > 800)
  assert.deepEqual(sampleOf(ids.slice(0, 400)), ids.slice(0, 400)); assert.equal(new Set(sampleOf(ids.slice(0, 401))).size, 400)
})

const bar = (n: number, more: Partial<PhotoPicker> = {}): string => renderToStaticMarkup(createElement(PhotoSelectBar, {
  sel: { ids: new Set(Array.from({ length: n }, (_, i) => String(i))), frozen: null, hidden: 0, note: '', clear: () => undefined, ...more } as PhotoPicker,
  all: { label: 'Select all 772', title: '', go: () => undefined }, onDownload: () => undefined, onAdd: () => undefined, onRemove: () => undefined, onDone: () => undefined }))
test('the one line bar: the number stands once and is never cut, and over the limit the tag buttons give way to why', () => {
  const some = bar(1234, { hidden: 672, tag: 'Old Mill' })
  assert.match(some, /<b[^>]*>1,234<\/b> selected · <span[^>]*>672 not shown here/); assert.match(some, /aria-label="Remove “Old Mill” from 1,234 photos…"/); assert.match(some, /Add a tag…/)
  const over = bar(5001)
  assert.match(over, /To add or remove a tag, select 5,000 photos or fewer\./); assert.doesNotMatch(over, /Add a tag…|Remove a tag…/); assert.match(over, /Download/)
  const zero = bar(0, { note: afterSearch(3, true) })
  assert.match(zero, /Selection of 3 photos cleared, because the search changed\./); assert.match(zero, /<button[^>]*disabled=""[^>]*aria-label="Download"/); assert.match(zero, /Cancel<\/button>/)
  const s = src('src/renderer/components/PhotoSelectBar.tsx')
  assert.doesNotMatch(s, /flexWrap/, 'one line at every width'); assert.match(s, /count: \{ flexShrink: 0/)
})

test('the search tools stay on screen while photos are picked, on the Photostream and in albums (#621)', () => {
  for (const f of ['PhotoGrid', 'AlbumPhotoGrid']) assert.doesNotMatch(src(`src/renderer/components/${f}.tsx`), /\{!selectMode && \(\s*<div style=\{styles\.toolbarWrap\}>/, f)
})

// ── Vera's pass over the finished code ───────────────────────────────────────

test('a remembered title search never crosses to another account', () => {
  const find = { query: 'old mill' }
  const start = (who: string, titles: [string, string][]): void => {
    openDatabase(who); libraryTables(db()); getTagIndexStatus(); meta('has_photo_meta', '1')
    addPhotos(db(), titles.map(([id, title]) => ({ id, title }))); inIndex(titles.map(t => t[0]))
  }
  const ids = (): string[] => librarySearchPage(db(), 1, 'date-posted-desc', find).photos.map(p => p.id)
  start('ann347@N00', [['901', 'Old Mill, Ann']]); start('ben347@N00', [['902', 'Old Mill, Ben']])
  // Opened again with nothing written since, so both have made the same number of changes
  openDatabase('ann347@N00'); assert.deepEqual(ids(), ['901'])
  openDatabase('ben347@N00')
  assert.deepEqual(list(makeList(find, none)).ids, ['902']); assert.deepEqual(ids(), ['902'])
  openDatabase('select347@N00')
})

test('a tag with a minus in front makes no list: Flickr reads it as "without", the library list would take the opposite photos', () => {
  for (const tagQuery of ['-harbor', 'lakeport, -harbor']) {
    assert.equal(pickAsk({ tagQuery }, none), null); assert.equal(makeList({ tagQuery }, none).ok, false)
    assert.equal(canSearchLibrary({ query: 'mill', tagQuery }, 'date-posted-desc', { titles: true, descriptions: true }), false, 'the photos then come from Flickr')
  }
  assert.ok(pickAsk({ tagQuery: 'half-timbered' }, none), 'a hyphen inside a tag is fine')
})

test('a list from before privacy, media and upload dates were saved asks for a rebuild, never takes the wrong photos', () => {
  const no = (r: { ok: boolean }): string => (r as { no?: string }).no ?? 'ok'
  meta('has_catalog_v2', '0'); assert.equal(no(countMatches({}, { ...none, privacy: 'public' })), 'rebuild'); meta('has_catalog_v2', '1')
  meta('has_scan_36', '0')
  assert.equal(no(countMatches({}, { ...none, media: 'video' })), 'rebuild'); assert.equal(no(countMatches({ dateField: 'posted', dateMin: '2012-01-01' }, none)), 'rebuild')
  assert.equal(no(countMatches({ query: 'old mill' }, none)), 'ok')
  meta('has_scan_36', '1')
})

test('the boxes say how many photos aren’t on screen even while a search loads; a late Select all is dropped; ⌘A is the Select all button', () => {
  const hook = src('src/renderer/hooks/usePhotoSelection.ts'), page = src('src/renderer/pages/MainPage.tsx')
  assert.match(hook, /const hidden = loading \? 0 : away/); assert.match(hook, /aboutPicked\(ids, frozen, all\?\.words \?\? '', away\)/)
  assert.match(page, /selecting\.current !== mine\) return/); assert.match(page, /setRemoveHint\(null\); selecting\.current\+\+/)
  assert.match(page, /albumAll\?\.go\(\)/); assert.match(page, /if \(photostreamAll && !photostreamAll\.busy\) photostreamAll\.go\(\)/)
  const frozen = { list: 1, ids: new Set(['1', '2', '3']) }
  assert.equal(aboutPicked(new Set(['1', '2']), frozen, 'x', 0), 'The photos you selected were found by your search (x).')
  assert.equal(aboutPicked(new Set(['1', '8', '9']), frozen, 'x', 0), '1 of the photos you selected was found by your search (x).')
})

// ── Tess's smoke test ────────────────────────────────────────────────────────

test('Refresh keeps every page you had loaded, however many, and no photo twice', () => {
  const page = (from: number): { id: string }[] => Array.from({ length: 3 }, (_, i) => ({ id: String(from + i) }))
  assert.deepEqual(oncePerPhoto(page(1), page(3), page(6), page(9)).map(p => p.id), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'])
  assert.deepEqual(oncePerPhoto(page(1)).map(p => p.id), ['1', '2', '3'])
  assert.match(src('src/renderer/components/PhotoGrid.tsx'), /oncePerPhoto\(first\.photos, \.\.\.rest\.map\(r => r\.photos\), kept\)/)
})

test('Return in the search box doesn’t also press what opens, a box remembers where you were before it drew, and "-harbor" is no tag to remove', () => {
  assert.match(src('src/renderer/components/PhotoGridShared.tsx'), /if \(e\.key === 'Enter'\) \{ e\.preventDefault\(\); onSubmit\(\) \}/)
  assert.match(src('src/renderer/ui/Dialog.tsx'), /const before = opener\.current/)
  assert.match(src('src/renderer/hooks/usePhotoSelection.ts'), /!tags\[0\]\.startsWith\('-'\)/)
})

test('the count line offers ⌘R only when the library list is the short one', () => {
  const grid = src('src/renderer/components/PhotoGrid.tsx')
  assert.match(grid, /apart > 0 \? ` · Select all finds [^`]* fewer\. Press ⌘R to update your library list` : apart < 0 \? ` · Select all includes [^`]* more from your library list` : ''/)
})

// ── The 3.47 checklist ───────────────────────────────────────────────────────

test('when the matches are further down, the screen says what to press now, and never to press Select all again', () => {
  assert.deepEqual(furtherDown(178, 'looking', true, 1100), { title: '178 matches, but none are showing yet', body: 'They aren’t among the 1,100 photos scanned so far. To look for them here, press Scan next 1,000 or Scan the rest. To select them all without scanning, press Select photos, then Select all 178.' })
  assert.equal(furtherDown(178, 'selecting', false, 1100).body, 'They aren’t among the 1,100 photos scanned so far. To select them all without scanning, press Select all 178 at the top.')
  assert.deepEqual(furtherDown(178, 'selected', true, 1100), { title: 'All 178 matches are selected', body: 'They aren’t among the 1,100 photos scanned so far. You can still press Download, Add a tag… or the other buttons at the top. To look for them here first, press Scan next 1,000 or Scan the rest.' })
  assert.deepEqual(furtherDown(1, 'selected', false, 1100), { title: 'The one match is selected', body: 'It isn’t among the 1,100 photos scanned so far. You can still press Download, Add a tag… or the other buttons at the top.' })
  assert.equal(furtherDown(1, 'looking', false, 1100).title, '1 match, but it isn’t showing yet')
})

test('Remove a tag says how many photos aren’t on screen before you choose the tag, as Add does', () => {
  assert.match(src('src/renderer/components/EditTagCard.tsx'), /\{selection\.about && <span style=\{styles\.hint\}>\{selection\.about\}<\/span>\}\s*<span style=\{styles\.hint\}>Choose the tag to remove\./)
})

test('Back to the top, and the room for the On This Day card, are last in what scrolls inside an album, in every view (#720)', () => {
  assert.match(src('src/renderer/components/AlbumPhotoGrid.tsx'), /<LoadMoreRow [^\n]*\n\s*\)\}\n\s*<BackToTop \/>[^\n]*\n\s*<\/div>\n\s*\)\n\}/)
})
