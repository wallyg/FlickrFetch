import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { duplicateGroups, healthIds, healthList, healthOverview, healthSet, healthSummary } from '../src/main/photoHealth'
import { albumList, albumSet, albumSummary } from '../src/main/albumChecks'
import { fullPlanCsvRows, fullPlanText, healthPlan, lookForFixes, planItems, planPhotoIds, removePlanGroup, clearPlanDone } from '../src/main/healthPlan'
import { observe, whatChanged } from '../src/main/fixRecord'
import { allCorrectionRows, correctionCount } from '../src/main/correctionLog'
import { HEALTH_CONDITIONS, ALBUM_CONDITIONS } from '../src/shared/healthChecks'
import { healthJob } from '../src/shared/planLine'
import { addAlbum, addPhotos, libraryTables } from './helpers'

// #343 and #344: Add to plan on the photo and album checks, one plan with the tags, and a record of what gets fixed, planned or not.

let stamp = 0
const meta = (key: string, value: string): void => { getDb()!.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
const scan = (): void => { stamp++; meta('last_scan_at', String(stamp)); meta('albums_scanned_at', String(stamp)) }
const set = (sql: string, ...args: unknown[]): void => { getDb()!.prepare(sql).run(...args) }
const open = (c: 'title' | 'description'): number => healthSummary().rows.find(r => r.condition === c)!.open
const planned = (c: 'title' | 'description'): number => healthSummary().rows.find(r => r.condition === c)!.plan
const record = (): string[][] => allCorrectionRows().map(r => [r[7], r[2], r[3], r[4], r[5]])

before(() => {
  openDatabase('plan@N00')
  const db = getDb()!
  libraryTables(db)
  meta('has_photo_meta', '1'); meta('has_albums_37', '1')
  addPhotos(db, [
    { id: '1', title: 'IMG_0001', taken: '2020-05-01 10:00:00' }, { id: '2', title: 'IMG_0002', taken: '2020-05-02 10:00:00' },
    { id: '3', title: '', taken: '2020-05-03 10:00:00' }, { id: '4', title: 'A good title', taken: '2020-05-04 10:00:00' }
  ])
  set('UPDATE photo_meta SET has_description = 0')
  addAlbum(db, 'a1', 'Harbor', ['1', '2', '3', '4'])
  addAlbum(db, 'a2', 'Murals', ['1', '4'])
  scan()
  lookForFixes(false)   // the first look only remembers what is there
})

test('the first look records nothing', () => {
  assert.equal(correctionCount(), 0)
})

test('Add to plan moves a photo from Open to In plan, and it still counts as unfixed on the overview', () => {
  const issues = healthOverview().byType.find(t => t.condition === 'title')!.open
  assert.deepEqual([open('title'), planned('title')], [3, 0])
  planItems({ report: 'photos', condition: 'title', ids: ['1', '2'], status: 'plan' })
  assert.deepEqual([open('title'), planned('title')], [1, 2])
  assert.deepEqual(healthList({ condition: 'title', status: 'plan', offset: 0, limit: 10 }).rows.map(r => [r.photoId, r.status]), [['2', 'plan'], ['1', 'plan']])
  assert.deepEqual(healthIds({ condition: 'title', status: 'open' }), ['3'])
  assert.equal(healthOverview().byType.find(t => t.condition === 'title')!.open, issues)
})

test('albums park the same way, and the album summary still counts them', () => {
  const before = albumSummary().groups.albums.total
  const issueBefore = albumSummary().groups.albums.issue + albumSummary().groups.albums.warning
  planItems({ report: 'albums', condition: 'noDesc', ids: ['a1'], status: 'plan' })
  const row = albumSummary().rows.find(r => r.condition === 'noDesc')!
  assert.deepEqual([row.open, row.plan], [1, 1])
  assert.deepEqual(albumList({ condition: 'noDesc', status: 'plan', offset: 0, limit: 10 }).rows.map(r => r.id), ['a1'])
  assert.equal(albumSummary().groups.albums.total, before)
  assert.equal(albumSummary().groups.albums.issue + albumSummary().groups.albums.warning, issueBefore)
})

test('an album row says which album it is, so FlickrFetch can open it', () => {
  assert.deepEqual(albumList({ condition: 'noDesc', status: 'plan', offset: 0, limit: 10 }).rows[0].album, { id: 'a1', title: 'Harbor', photos: 4 })
})

test('the plan is grouped by check, photos first, with the photos for the organizer', () => {
  const plan = healthPlan()
  assert.deepEqual(plan.groups.map(g => [g.report, g.condition, g.count, g.unit, g.organizer]), [['photos', 'title', 2, 'photo', true], ['albums', 'noDesc', 1, 'album', false]])
  assert.equal(plan.total, 3)
  assert.deepEqual(planPhotoIds('photos', 'title'), ['2', '1'])
  assert.deepEqual(planPhotoIds('albums', 'noDesc'), [])
})

test('the checklist and the spreadsheet carry every planned photo and album, worded as a job', () => {
  const text = fullPlanText()
  assert.match(text, /^Fixes to make on Flickr\n\nPhotos: No title, or a camera-file title \(2\)\n\[ \] Give "IMG_0002" a real title\n {6}https:/)
  assert.match(text, /Albums: Albums with no description \(1\)\n\[ \] Add a description to the album "Harbor"/)
  assert.equal(fullPlanCsvRows().length, 3)
})

test('nothing is looked at while a scan is writing, or before a newer one', () => {
  set("UPDATE photo_meta SET title = 'Ferry at dusk' WHERE photo_id = '1'")
  assert.equal(lookForFixes(false), 0)     // same scan as last time
  scan()
  assert.equal(lookForFixes(true), 0)      // a scan is still writing
  assert.equal(planned('title'), 2)
})

test('after the next scan a fixed photo drops off the plan and is recorded, planned or not', () => {
  set("UPDATE photo_meta SET title = 'Station roof' WHERE photo_id = '3'")   // never planned
  assert.equal(lookForFixes(false), 2)
  assert.deepEqual(healthIds({ condition: 'title', status: 'plan' }), ['2'])
  assert.deepEqual(record().sort(), [
    ['"photos:title"', '"(no title)"', '"(no title)"', '"Station roof"', '"outside your plan"'],
    ['"photos:title"', '"IMG_0001"', '"IMG_0001"', '"Ferry at dusk"', '"plan item"']
  ])
})

test('an album that gains a description drops off the plan and is recorded', () => {
  set("UPDATE album SET description = 'Boats' WHERE id = 'a1'")
  set("UPDATE album SET description = 'Walls' WHERE id = 'a2'")
  scan()
  lookForFixes(false)
  assert.equal(healthPlan().groups.some(g => g.report === 'albums'), false)
  assert.deepEqual(record().filter(r => r[0] === '"albums:noDesc"').map(r => [r[1], r[3], r[4]]).sort(), [['"Harbor"', '"Boats"', '"plan item"'], ['"Murals"', '"Walls"', '"outside your plan"']])
})

test('something no longer flagged because a neighbor or a rule changed is not recorded: only a change to the item itself is', () => {
  for (const c of HEALTH_CONDITIONS) {
    const facts = { t: 'x', d: 0, f: 0, n: 1, loc: '', taken: '2020-01-01 00:00:00', u: 0 }
    assert.equal(whatChanged(`photos:${c}`, facts, { ...facts }), null, c)
  }
  for (const c of ALBUM_CONDITIONS.filter(c => c !== 'missing')) {
    const facts = { t: 'x', d: '', c: 1, col: 0, albums: '', album: 'A', in: 1 }
    assert.equal(whatChanged(`albums:${c}`, facts, { ...facts }), null, c)
  }
})

test('every photo and album check has its own checklist wording and records a thing that has gone', () => {
  const facts = { t: 'x', d: 0, f: 0, n: 1, loc: '', taken: '', u: 0, c: 1, col: 0, albums: '', album: 'A', in: 1 }
  for (const check of [...HEALTH_CONDITIONS.map(c => `photos:${c}`), ...ALBUM_CONDITIONS.map(c => `albums:${c}`)]) {
    if (check !== 'albums:misfit' && check !== 'albums:missing') assert.ok(!healthJob(check, 'x').startsWith('Fix "x"'), check)   // those two are worded by fitJob
    assert.ok(whatChanged(check, facts, null), check)
  }
})

test('May be missing records each suggested photo that was added, even while others are still suggested', () => {
  const found = (ids: string[]): Parameters<typeof observe>[1] => [{ check: 'albums:missing', keys: ids.map(id => `${id}|a2`) }]
  observe(getDb()!, found(['2', '3']))
  set("INSERT INTO album_photo (album_id, photo_id) VALUES ('a2', '2')")
  assert.equal(observe(getDb()!, found(['3'])), 1)
  assert.deepEqual(record().filter(r => r[0] === '"albums:missing"').map(r => [r[2], r[3]]), [['"suggested for Murals"', '"added to the album"']])
  assert.equal(observe(getDb()!, found(['3'])), 0)
})

test('a photo taken out of an album it did not fit is recorded, and a planned one drops off', () => {
  const found = (keys: string[]): Parameters<typeof observe>[1] => [{ check: 'albums:misfit', keys }]
  observe(getDb()!, found(['4|a1']))
  albumSet({ id: '4|a1', condition: 'misfit', status: 'plan' })
  set("DELETE FROM album_photo WHERE album_id = 'a1' AND photo_id = '4'")
  assert.equal(observe(getDb()!, found([])), 1)
  assert.equal((getDb()!.prepare("SELECT COUNT(*) AS n FROM album_fit_state WHERE status = 'plan'").get() as { n: number }).n, 0)
  assert.deepEqual(record().find(r => r[0] === '"albums:misfit"')!.slice(2), ['"in Harbor"', '"taken out of the album"', '"plan item"'])
})

test('a whole group can be taken off the plan, and marking a planned photo fine takes it off too', () => {
  planItems({ report: 'photos', condition: 'description', ids: ['1', '2', '3'], status: 'plan' })
  healthSet({ photoId: '1', condition: 'description', status: 'fine' })
  assert.equal(planned('description'), 2)
  removePlanGroup('photos', 'description')
  assert.equal(planned('description'), 0)
  assert.equal(healthSummary().rows.find(r => r.condition === 'description')!.fine, 1)
})

test('a group of possible duplicates is in one list at a time: In plan when any photo in it is planned', () => {
  addPhotos(getDb()!, [{ id: '8', title: 'Twice', taken: '2021-03-03 12:00:01', uploaded: 1000 }, { id: '9', title: 'Twice', taken: '2021-03-03 12:00:01', uploaded: 900000 }])
  const groups = (status: 'open' | 'plan' | 'fine'): number => duplicateGroups({ status, offset: 0, limit: 10 }).total
  assert.deepEqual([groups('open'), groups('plan'), groups('fine')], [1, 0, 0])
  healthSet({ photoId: '8', condition: 'duplicates', status: 'plan' })
  assert.deepEqual([groups('open'), groups('plan'), groups('fine')], [0, 1, 0])
  removePlanGroup('photos', 'duplicates')
  assert.deepEqual([groups('open'), groups('plan')], [1, 0])
})

test('with only tags planned, the checklist reads as it always has', () => {
  removePlanGroup('photos', 'title')
  clearPlanDone()   // earlier tests' fixes wait under Done until cleared (3.37), and the checklist lists them
  assert.equal(fullPlanText(), 'No tag fixes planned.')
})
