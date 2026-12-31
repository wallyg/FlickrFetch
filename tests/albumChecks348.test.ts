import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openDatabase, getDb } from '../src/main/database'
import { compute, fitCsv, fitCounts, fitKinds, fitPhotos, fitPlanLines, fitQuery, fitSet, fitSetKind, fitStats, levelFrom } from '../src/main/albumFit'
import { fineReasonsFor, setFineReason } from '../src/main/fineReasons'
import { healthIds, healthList, healthOverview, healthSummary, duplicateGroups } from '../src/main/photoHealth'
import { farFromRest, strayEdge, STRAY_KM } from '../src/shared/albumFar'
import { steps } from '../src/renderer/ui/arrowSteps'
import { fineLead, fineSaved } from '../src/renderer/ui/fineReason'
import { reasonsLine } from '../src/renderer/ui/useFineReasons'
import { ensureFixTables, goneCount, observe } from '../src/main/fixRecord'
import { doneItems } from '../src/main/planDone'
import { logicOf } from '../src/shared/cleanupRules'
import { alreadyThere, fitJob, judgedText, kindChanged, milesText, shortDays, takenText, whyMissing, whyNotFit } from '../src/shared/albumFitWords'
import { addAlbum, addPhotos, addTag, farDate, libraryTables, memoryDb, type PhotoRow } from './helpers'

// 3.48 Album Checks: better finds (#506, #595, #494), rows that group photos with one problem (#491), marks on photos instead of albums (#589), photos counted
// everywhere (#490) and one album's problems on every photo check (#516). Every title and place is made up.

const src = (p: string): string => readFileSync(p, 'utf8')
const HARBOR = { lat: 45.0, lon: 10.0 }
const KM = 1 / 111.195   // a kilometer in degrees of latitude
const spread = (prefix: string, title: string, n: number, at = HARBOR, from = 0): PhotoRow[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, title: `${title} ${i}`, taken: `${farDate(i + from)} 00:00:00`, lat: at.lat + (i % 10) * 0.001, lon: at.lon + Math.floor(i / 10) * 0.001 }))
const found = (db: ReturnType<typeof memoryDb>, set = {}): string[] => compute(db, levelFrom(set)).misfits.map(m => `${m.photoId}|${m.albumId}:${m.types.join('+')}`).sort()

// ---- #506: a batch of photos far away can't hide itself
test('strays begin at 10 times the usual distance and 25 km out, and only when they are a tenth of the album or less', () => {
  const near = Array.from({ length: 95 }, () => 1)
  assert.equal(strayEdge([...near, 40, 40, 40]), STRAY_KM)
  assert.equal(strayEdge([...near, 20, 20]), Infinity, 'under 25 km is not a stray')
  assert.equal(strayEdge([...near.map(() => 30), 200]), Infinity, 'a big area: 10 times 30 km is further than 200 km')
  assert.equal(strayEdge([...near.map(() => 30), 400]), 300)
  assert.equal(strayEdge([...near, ...Array.from({ length: 20 }, () => 40)]), Infinity, 'one in six is a second place, not strays')
  assert.equal(strayEdge([]), Infinity)
})
const withStrays = (n: number, away: number, kind = 'place'): ReturnType<typeof memoryDb> => {
  const db = memoryDb(), rows = spread('h', 'Boats', 100), out = spread('s', 'Hill', n, { lat: HARBOR.lat + away * KM, lon: HARBOR.lon }, 200)
  addPhotos(db, [...rows, ...out]); addAlbum(db, 'A', 'Lakeport: Harbor', [...rows, ...out].map(r => r.id), kind)
  return db
}
test('a batch of ten photos 60 km from a place album is found, and every one of them', () => {
  assert.equal(found(withStrays(10, 60)).filter(x => x.startsWith('s')).length, 10)
  assert.equal(found(withStrays(10, 60)).filter(x => x.startsWith('h')).length, 0, 'and none of the album’s own photos')
})
test('an album judged by date or subject keeps its old measure', () => {
  const db = withStrays(10, 60, 'date')
  assert.ok(!found(db).some(x => x.includes('place')))
})
test('the album map lists the same batch in a place album, and not in a trip', () => {
  const at = (n: number, d: number, p: string): { id: string; lat: number; lon: number }[] => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, lat: HARBOR.lat + d * KM + i * 0.0001, lon: HARBOR.lon }))
  const spots = [...at(100, 0, 'h'), ...at(8, 60, 's')]
  assert.equal(farFromRest(spots, 'place').far.length, 8)
  assert.equal(farFromRest(spots, 'date').far.length, 0)
})

// ---- #595: areas that overlap
function overlap(title: string, own: number, inBoth = false): string[] {
  const db = memoryDb(), MILL = { lat: HARBOR.lat + 1 * KM, lon: HARBOR.lon }
  const harbor = spread('h', 'Lakeport - Harbor: Boats', 40), mill = spread('m', 'Lakeport - Old Mill: Wheel', 40, MILL, 60)
  const named = spread('n', 'Lakeport - Old Mill: Lane', own, HARBOR, 120)   // this album's own photos whose titles name the other place
  const odd: PhotoRow = { id: 'odd', title, taken: `${farDate(200)} 00:00:00`, ...MILL }
  addPhotos(db, [...harbor, ...mill, ...named, odd])
  addAlbum(db, 'H', 'Lakeport: Harbor', [...harbor, ...named].map(r => r.id).concat('odd'), 'place')
  addAlbum(db, 'M', 'Lakeport: Old Mill', [...mill.map(r => r.id), ...(inBoth ? ['odd'] : [])], 'place')
  return compute(db, levelFrom({})).misfits.filter(m => m.photoId === 'odd' && m.albumId === 'H').flatMap(m => m.types)
}
test('a photo is called misfiled only when its own title names the other place', () => {
  assert.ok(overlap('Lakeport - Old Mill: Wheel', 0).includes('wrong'))
  assert.ok(!overlap('Sunset', 0).includes('wrong'), 'photos beside it in the other album are not enough')
})
test('an album whose own titles often name the other place holds both, so nothing is misfiled', () => {
  assert.ok(!overlap('Lakeport - Old Mill: Wheel', 20).includes('wrong'))
})

// ---- #494: an album goes by what its series goes by
function series(kinds: ('place' | 'date')[], chosen?: string): ReturnType<typeof compute> {
  const db = memoryDb()
  kinds.forEach((k, a) => {
    // place: one spot over years; date: one week over many places
    const rows: PhotoRow[] = Array.from({ length: 30 }, (_, i) => k === 'place' ? { id: `a${a}p${i}`, taken: `${farDate(i)} 00:00:00`, lat: 40 + a + i * 0.0001, lon: 5 }
      : { id: `a${a}p${i}`, taken: `2015-03-${String(1 + (i % 7)).padStart(2, '0')} 00:00:00`, lat: 20 + i * 0.5, lon: 5 + i * 0.5 })
    addPhotos(db, rows); addAlbum(db, `A${a}`, `Lakeport: Part ${a}`, rows.map(r => r.id), a === kinds.length - 1 ? chosen : undefined)
  })
  return compute(db, levelFrom({}))
}
test('the odd one out in a series goes by what at least three others go by', () => {
  const p = series(['place', 'place', 'place', 'date']).profiles.get('A3')!
  assert.deepEqual([p.kind, p.guessed, p.series], ['place', true, { name: 'Lakeport', agree: 3, of: 3 }])
  assert.equal(series(['place', 'place', 'date']).profiles.get('A2')!.kind, 'date', 'two others are too few')
  assert.equal(series(['place', 'date', 'place', 'date', 'date']).profiles.get('A4')!.kind, 'date', 'and half and half says nothing')
})
test('your own choice is never changed by the series', () => {
  const p = series(['place', 'place', 'place', 'date'], 'date').profiles.get('A3')!
  assert.deepEqual([p.kind, p.guessed], ['date', false])
})

// ---- the lists, on the app's own database
const meta = (key: string, value: string): void => { getDb()!.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
before(() => {
  openDatabase('checks348@N00')
  const db = getDb()!
  libraryTables(db)
  meta('has_photo_meta', '1'); meta('has_albums_37', '1'); meta('last_scan_at', '1'); meta('albums_scanned_at', '1')
  const harbor = spread('h', 'Boats', 100), out = spread('s', 'Hill', 4, { lat: HARBOR.lat + 60 * KM, lon: HARBOR.lon }, 200)
  // Photos that belong with the pier shots: taken within minutes of them, in the same spot
  const pier: PhotoRow[] = Array.from({ length: 24 }, (_, i) => ({ id: `p${i}`, title: `Pier ${i}`, taken: `2018-03-03 10:0${i % 8}:${10 + i}`, ...HARBOR }))
  const beside: PhotoRow[] = [1, 2, 3].map(i => ({ id: `x${i}`, title: `Gull ${i}`, taken: `2018-03-03 10:0${i}:30`, ...HARBOR }))
  addPhotos(db, [...harbor, ...out, ...pier, ...beside])
  addAlbum(db, 'A', 'Lakeport: Harbor', [...harbor, ...out, ...pier].map(r => r.id), 'place')
  // An album where most photos have no title, in a library where few do
  const plain = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, title: i < 30 ? '' : `Café Verde ${i}`, taken: `${farDate(i)} 08:00:00` }))
  addPhotos(db, plain); addAlbum(db, 'T', 'Café Verde: Lunch', plain.map(r => r.id), 'anything')
  db.prepare('UPDATE photo_meta SET has_description = 1').run()
})
const open = (condition: 'misfit' | 'missing', status: 'open' | 'plan' | 'fine' = 'open') => fitQuery({ condition, status, sort: 'newest' }, 50, 0)

test('photos of one album with the same problem are one row, counted as photos (#491, #490)', () => {
  const l = open('misfit')
  assert.deepEqual([l.total, l.photos, l.reasons!.all, l.reasons!.place], [1, 4, 4, 4])
  assert.equal(l.rows[0].title, '4 photos in Lakeport: Harbor')
  assert.deepEqual([...l.rows[0].keys!].sort(), ['s0|A', 's1|A', 's2|A', 's3|A'])
  assert.match(l.rows[0].why, /miles from the middle of this album\. Most of its photos are within/)
  assert.equal(fitCounts().misfit.open, 4)
  assert.equal(fitPhotos(l.rows[0].keys!).length, 4)
  assert.match(fitPhotos(['s0|A'])[0].note!, /^3\d miles$/)
  assert.deepEqual(fitPhotos(['gone|A']), [])
})
test('the filter finds a group by one of its photos or by its album, with or without accents', () => {
  const find = (search: string): number => fitQuery({ condition: 'misfit', status: 'open', search }, 50, 0).total
  assert.deepEqual([find('hill 2'), find('LAKEPORT'), find('museum')], [1, 1, 0])
})
test('part of a group goes to the plan and the rest stays, each saying so', () => {
  fitSet({ id: '', ids: ['s0|A', 's1|A'], condition: 'misfit', status: 'plan' })
  assert.match(open('misfit').rows[0].detail, / · 2 more in your plan$/)
  assert.deepEqual([open('misfit').photos, open('misfit', 'plan').photos], [2, 2])
  const row = open('misfit', 'plan').rows[0]
  assert.equal(fitPlanLines('misfit', row).job, 'Check whether 2 photos belong in Lakeport: Harbor')
  assert.deepEqual(fitPlanLines('misfit', row).photos.map(p => p.title), ['Hill 0', 'Hill 1'])
})
test('a spreadsheet has a line for each photo, with why and the album', () => {
  const rows = fitCsv({ condition: 'misfit', status: 'open' })
  assert.deepEqual(rows.map(r => [r.title, r.album]).sort(), [['Hill 2', 'Lakeport: Harbor'], ['Hill 3', 'Lakeport: Harbor']])
  assert.ok(rows.every(r => /^Taken .* miles from the middle/.test(r.why)))
})
test('a reason goes with its fine mark, back to Open or straight back to the plan', () => {
  for (const status of ['open', 'plan'] as const) {
    fitSet({ id: '', ids: ['s0|A'], condition: 'misfit', status: 'fine' })
    setFineReason({ checkId: 'albums:misfit', key: 's0|A', keys: ['s0|A'], label: 'Hill 0', reason: 'other', note: 'It belongs' })
    assert.ok(fineReasonsFor('albums:misfit', ['s0|A'])['s0|A'])
    fitSet({ id: '', ids: ['s0|A'], condition: 'misfit', status })
    assert.equal(fineReasonsFor('albums:misfit', ['s0|A'])['s0|A'], undefined)
  }
  fitSet({ id: '', ids: ['s0|A', 's1|A'], condition: 'misfit', status: 'open' })
})
test('These don’t belong is about the photos: the others are still suggested (#589)', () => {
  assert.deepEqual([open('missing').rows[0].title, open('missing').photos], ['Lakeport: Harbor', 3])
  assert.match(open('missing').rows[0].detail, /^3 photos may belong here/)
  fitSet({ id: '', ids: ['x1|A'], condition: 'missing', status: 'fine' })
  assert.deepEqual(open('missing').rows[0].keys!.sort(), ['x2|A', 'x3|A'])
  assert.deepEqual(open('missing', 'fine').rows[0].keys, ['x1|A'])
  assert.equal(open('missing', 'fine').rows[0].detail, '1 photo you said doesn\'t belong here')
  fitSet({ id: '', ids: ['x1|A'], condition: 'missing', status: 'open' })
})
test('an album marked fine before 3.48 becomes a mark on each photo it suggests now, so new ones can show', () => {
  getDb()!.prepare("INSERT INTO album_fit_state (key, condition, status, updated_at) VALUES ('A', 'missing', 'fine', 5)").run()
  assert.equal(open('missing').total, 0)
  assert.equal(open('missing', 'fine').photos, 3)
  assert.equal((getDb()!.prepare("SELECT COUNT(*) AS n FROM album_fit_state WHERE condition = 'missing' AND instr(key, '|') = 0").get() as { n: number }).n, 0)
  addPhotos(getDb()!, [{ id: 'x4', title: 'Gull 4', taken: '2018-03-03 10:04:30', ...HARBOR }]); meta('last_scan_at', '2')
  assert.deepEqual(open('missing').rows[0].keys, ['x4|A'])
  fitSet({ id: '', ids: ['x1|A', 'x2|A', 'x3|A'], condition: 'missing', status: 'open' })
})
test('a mark with an odd key is refused, never read as the whole album', () => {
  const n = (): number => (getDb()!.prepare('SELECT COUNT(*) AS n FROM album_fit_state').get() as { n: number }).n, was = n()
  for (const id of ['A', '', '|A', 'x1|']) fitSet({ id, condition: 'missing', status: 'fine' })
  assert.equal(n(), was)
})
test('changing how an album is judged says how many photos left the list, and Undo brings them back', () => {
  assert.deepEqual(fitSetKind('A', 'anything'), { kind: 'anything', left: { misfit: 4, missing: 4 } })
  assert.equal(fitKinds().find(k => k.albumId === 'A')!.overridden, true)
  assert.deepEqual(fitSetKind('A', 'place'), { kind: 'place', left: { misfit: -4, missing: -4 } })
})

// ---- #516: one album on every photo check
test('an album narrows the list, its ids and the counts on the left the same way', () => {
  const page = healthList({ condition: 'title', status: 'open', offset: 0, limit: 5, album: 'T' })
  assert.equal(page.total, 30)
  assert.equal(healthIds({ condition: 'title', status: 'open', album: 'T' }).length, 30)
  assert.equal(healthSummary('T').rows.find(r => r.condition === 'title')!.open, 30)
  assert.equal(healthSummary('A').rows.find(r => r.condition === 'title')!.open, 0)
  assert.equal(healthList({ condition: 'title', status: 'open', offset: 0, limit: 5, album: 'none' }).total, 0, 'an album that isn’t there is no photos, never all of them')
  assert.equal(healthSummary('T').photos, 40)
})
test('Possible duplicates keeps a whole group when one of its photos is in the album', () => {
  addPhotos(getDb()!, ['d1', 'd2'].map(id => ({ id, title: 'Rose Arbor', taken: '2019-07-07 09:09:09', uploaded: id === 'd1' ? 1000 : 900000 })))
  addAlbum(getDb()!, 'D', 'Lakeport: Garden', ['d1'])
  const q = { status: 'open' as const, sort: 'newest' as const, offset: 0, limit: 10 }
  assert.deepEqual(duplicateGroups({ ...q, album: 'D' }).groups.map(g => g.photos.map(p => p.photoId).sort()), [['d1', 'd2']])
  assert.equal(duplicateGroups({ ...q, album: 'T' }).groups.length, 0)
})
test('an album stands out when a problem is much more common in it than in the library', () => {
  const t = healthOverview().albums.find(a => a.albumId === 'T' && a.condition === 'title')!
  assert.deepEqual([t.title, t.count, t.total], ['Café Verde: Lunch', 30, 40])
  assert.ok(!healthOverview().albums.some(a => a.albumId === 'A' && a.condition === 'title'))
})
test('Fix all titles follows the album filter, and an odd one starts nothing', () => {
  const main = src('src/main/titleBatch.ts'), panel = src('src/renderer/components/HealthPanel.tsx')
  assert.match(main, /!text\(q\.album, 40\)/); assert.match(main, /album: q\.album/)
  const calls = panel.match(/year: year \|\| undefined,/g)!.length
  assert.equal(panel.match(/year: year \|\| undefined, album: album\?\.id/g)!.length, calls, 'every call that passes the year passes the album')
  assert.ok(calls >= 7)
})

// ---- the words
test('every line has a form for one photo and for more', () => {
  const f = { count: 1, types: ['tag', 'wrong'], visits: [], noPlace: false, km: [], within: 1, tags: ['harbor'], how: 'title' as const, start: 'Lakeport - Old Mill' }
  assert.deepEqual(whyNotFit(f), ['It doesn\'t have this album\'s usual tag, harbor.', 'Its title starts with "Lakeport - Old Mill".'])
  assert.deepEqual(whyNotFit({ ...f, count: 3, tags: ['harbor', 'boats'] }), ['They have none of this album\'s usual tags, such as harbor and boats.', 'Their titles start with "Lakeport - Old Mill".'])
  assert.deepEqual(whyMissing({ count: 1, title: 0, near: 1, both: 0, subject: false, tags: [], words: [], named: 0, minutes: 30 }), ['It was taken within 30 minutes of photos in this album.'])
  assert.deepEqual(whyMissing({ count: 5, title: 5, near: 5, both: 5, subject: false, tags: ['harbor'], words: ['pier'], named: 1, minutes: 30 }), ['They all match by title and by photos taken nearby.', 'They all have the tag harbor.', '1 of 5 has "pier" in its title or tags.'])
})
test('a plan line says what to do on Flickr, by title for one photo and by count for more', () => {
  const mill = { title: 'Old Mill', already: false }
  assert.equal(fitJob('misfit', 12, 'x', 'Harbor', mill), 'Move 12 photos from Harbor to Old Mill')
  assert.equal(fitJob('misfit', 1, 'Boats', 'Harbor', { ...mill, already: true }), 'Take "Boats" out of Harbor')
  assert.equal(fitJob('misfit', 1, '', 'Harbor'), 'Check whether "(no title)" belongs in Harbor')
  assert.equal(fitJob('missing', 9, 'x', 'Harbor'), 'Add 9 photos to Harbor')
})
test('dates, miles and kinds in words', () => {
  assert.equal(takenText(['2019-06-14 10:00:00', '2019-06-12 09:00:00']), 'Taken Jun 12 to Jun 14, 2019')
  assert.equal(takenText(['2018-12-31', '2019-01-01']), 'Taken Dec 31, 2018 to Jan 1, 2019')
  assert.deepEqual([takenText(['2019-06-12', '2019-06-12 10:00:00']), takenText(['', ''])], ['Taken Jun 12, 2019', ''])
  assert.deepEqual([milesText(1.609344), milesText(0.01), milesText(60)], ['1 mile', '0.1 miles', '37 miles'])
  assert.equal(judgedText('Lakeport: Harbor', { kind: 'place', guessed: true, visits: 0, series: { name: 'Lakeport', agree: 4, of: 5 } }), 'Lakeport: Harbor is judged by place (the app\'s pick, like most of your other Lakeport albums).')
  assert.equal(judgedText('Lunch', { kind: 'anything', guessed: false, visits: 0 }), 'Lunch isn\'t checked (your choice).')
  assert.equal(kindChanged('Harbor', 'anything', 1), 'Harbor is no longer checked. 1 photo is off this list now.')
  assert.equal(kindChanged('Harbor', 'date', -2), 'Harbor is now judged by date. 2 photos joined this list.')
})

// ---- Found in the dev app before the build (Tess and Clara, 30 Dec)
test('the dates under a row’s photos leave out what the row already says', () => {
  assert.equal(shortDays(['2019-06-12 10:00:00', '2019-06-12 18:00:00'])('2019-06-12 10:00:00'), undefined)
  assert.equal(shortDays(['2019-06-12', '2019-07-01'])('2019-07-01'), 'Jul 1')
  assert.equal(shortDays(['2019-06-12', '2020-07-01'])('2020-07-01'), 'Jul 1, 2020')
  assert.equal(shortDays(['2019-06-12', ''])('2019-06-12'), 'Jun 12, 2019')
})
test('the counts under Tune checks and the Reason menu name and count reasons the same way: each photo once (#490)', () => {
  const menu = open('misfit').reasons!, tune = fitStats().byReason
  for (const k of ['date', 'place', 'tag', 'wrong', 'double'] as const) assert.equal(tune[k], menu[k], k)
  assert.match(src('src/renderer/components/AlbumFitSettings.tsx'), /time · .* distance · .* subject · .* wrong place · .* two places/)
})
test('the bar at the bottom leaves out the photos unchecked in a row, as the row’s own buttons do (#589)', () => {
  const panel = src('src/renderer/components/AlbumsPanel.tsx'), row = src('src/renderer/components/AlbumFitRows.tsx')
  assert.match(panel, /const planTicked = [^]*?selected\.has\(r\.id\)\)\.flatMap\(checkedKeys\)/)
  assert.match(panel, /const photoIds = [^\n]*checkedKeys\(r\)/)
  assert.match(row, /const on = keys\.filter\(k => !off\.has\(k\)\)/, 'and hiding the photos doesn’t check them again')
})
test('every line of the plan has a picture or an icon, and one job has one organizer button', () => {
  const box = src('src/renderer/components/PlanBox.tsx')
  assert.match(box, /<Icon name=\{album \? 'album' : tag \? 'tag' : 'photo'\}/)
  assert.match(box, /item\.ids && !\(g\.organizer && g\.lines === 1\) && <BatchEditButton/)
})
test('the words after These don’t belong match the button, and the album to take a photo out of is named (Paige)', () => {
  assert.equal(fineLead('', 'May be missing from an album', 5, 'albums:missing'), "5 photos won't be suggested for this album again. Why don't they belong?")
  assert.match(fineLead('', 'May not fit its album', 5, 'albums:misfit'), /^Marked 5 photos fine/)
  assert.equal(alreadyThere(1, 'Lakeport: Harbor'), "It's already there, so just take it out of Lakeport: Harbor.")
})

// ---- The fix pass after the owner's testing (30 Dec)
test('arrow presses made before the album list is ready still count', () => {
  assert.deepEqual([0, 1, 2, 4, -1, -4].map(p => steps(p, 3)), [-1, 0, 1, 0, 2, 2])
  assert.equal(steps(1, 0), -1)
  const box = src('src/renderer/components/AlbumBox.tsx')
  assert.match(box, /if \(!ready\) \{ waiting\.current \+=/)
  assert.match(box, /const now = textNow\.current === typed, presses = now \? waiting\.current : 0/, 'an answer to earlier letters leaves the presses alone')
  assert.match(box, /if \(ready && active >= 0 && hits\[active\]\)/, 'Return never opens an album from the list before this one')
})
test('a row with every photo unchecked does not look selected, and checking it checks them all', () => {
  const row = src('src/renderer/components/AlbumFitRows.tsx')
  assert.match(row, /const picked = ticked && on\.length > 0/)
  assert.match(row, /checked=\{picked\}[^\n]*if \(e\.currentTarget\.checked && on\.length === 0\) onOff\(new Set\(\)\)/)
})
test('Select all counts only rows with a checked photo', () => {
  assert.match(src('src/renderer/components/AlbumsPanel.tsx'), /ticked: isFit \? rows\.filter\(r => selected\.has\(r\.id\) && checkedKeys\(r\)\.length > 0\)\.length : selected\.size/)
})
test('when every photo has the words, the line says so', () => {
  const base = { title: 0, near: 2, both: 0, subject: false, tags: [], words: ['harbor'], minutes: 30 }
  assert.equal(whyMissing({ ...base, count: 2, named: 2 })[1], 'Both have "harbor" in their title or tags.')
  assert.equal(whyMissing({ ...base, count: 5, near: 5, named: 5 })[1], 'All 5 have "harbor" in their title or tags.')
  assert.equal(whyMissing({ ...base, count: 5, near: 5, named: 1 })[1], '1 of 5 has "harbor" in its title or tags.')
})
test('a distance all the photos share is said once, in the row and not under each photo', () => {
  assert.ok(fitPhotos(['s0|A', 's1|A']).every(p => p.note === undefined))
  assert.match(fitPhotos(['s0|A'])[0].note ?? '', /miles$/)
})

// ---- Code review, 30 Dec
test('an album deleted from Flickr is noted once, and its photos are not called deleted', () => {
  const db = memoryDb(), rows = spread('p', 'Boats', 4)
  addPhotos(db, rows); addAlbum(db, 'G', 'Lakeport: Harbor', [])
  ensureFixTables(db)
  observe(db, [{ check: 'albums:missing', keys: rows.map(r => `${r.id}|G`) }], 1000)
  db.exec("UPDATE health_seen SET planned = 1; DELETE FROM album WHERE id = 'G'")
  assert.equal(observe(db, [{ check: 'albums:missing', keys: [] }], 2000), 1)
  assert.equal(goneCount(db), 1)
  const gone = db.prepare('SELECT item_key AS k, label, planned FROM health_fix').all()
  assert.deepEqual(gone, [{ k: 'G', label: 'Lakeport: Harbor', planned: 1 }])
})
test('a deleted photo is noted for each album but counts as one thing that left', () => {
  const db = memoryDb(), rows = spread('p', 'Boats', 2)
  addPhotos(db, rows); addAlbum(db, 'G', 'Lakeport: Harbor', []); addAlbum(db, 'H', 'Lakeport: Old Mill', [])
  ensureFixTables(db)
  observe(db, [{ check: 'albums:missing', keys: ['p0|G', 'p0|H', 'p1|G'] }], 1000)
  db.exec("DELETE FROM photo_meta WHERE photo_id = 'p0'")
  assert.equal(observe(db, [{ check: 'albums:missing', keys: ['p1|G'] }], 2000), 2)
  assert.equal(goneCount(db), 1)
})
test('a May be missing fix noted before 3.48 opens its album, not a photo with the album’s number', () => {
  const db = memoryDb()
  addAlbum(db, 'G', 'Lakeport: Harbor', []); ensureFixTables(db)
  const now = Date.now()
  db.prepare("INSERT INTO health_fix (at, check_id, item_key, label, before, after, planned) VALUES (?, 'albums:missing', 'G', 'Lakeport: Harbor', '3 photos suggested', '2 of them added', 1)").run(now - 1000)
  const [d] = doneItems(db, [], now)
  assert.equal(d.album, true)
  assert.match(d.flickrUrl ?? '', /\/albums\/G$/)
})
test('a row marked fine gives every reason its photos have, once each', () => {
  assert.equal(reasonsLine([undefined, 'A day trip.', 'A day trip', 'Same event']), 'Your reasons: A day trip · Same event')
  assert.equal(reasonsLine([undefined, 'A day trip']), 'Your reason: A day trip')
  assert.equal(reasonsLine([undefined]), null)
  assert.match(src('src/renderer/components/AlbumsPanel.tsx'), /rows\.flatMap\(r => r\.keys \?\? \[r\.id\]\)/)
})
test('the words after a reason for These don’t belong never say marked fine', () => {
  assert.equal(fineSaved('', 'It belongs somewhere else', undefined, 5, 'albums:missing'), "Reason saved: It belongs somewhere else. 5 photos won't be suggested for this album again.")
  assert.match(src('src/renderer/components/FineReasonHost.tsx'), /fineSaved\(ask\.label, reason, note, count, ask\.checkId\)/)
})
test('what you left out of a row, an album’s counts and the album you arrowed to are not mixed up', () => {
  assert.match(src('src/renderer/components/AlbumsPanel.tsx'), /const markPhotos[\s\S]{0,500}rest\.delete\(item\.id\)/)
  assert.match(src('src/renderer/components/HealthPanel.tsx'), /if \(mine !== summaryAsk\.current\) return\n\s*setSummary\(all\)/)
  assert.match(src('src/renderer/components/AlbumBox.tsx'), /currentTarget\.contains\(e\.relatedTarget as Node \| null\)\) \{ setActive\(-1\)/)
})
test('the details say small albums in a series are checked too', () => {
  for (const c of ['albums:misfit', 'albums:missing']) assert.match(logicOf(c) ?? '', /10[^\n]* if you chose how the album is judged or it's judged like the rest of its series/)
})

// ---- Vera's last pass, 30 Dec
test('a photo taken out of an album deleted later keeps the album’s name, on a line of its own', () => {
  const db = memoryDb(), now = Date.now()
  ensureFixTables(db)
  const add = db.prepare("INSERT INTO health_fix (at, check_id, item_key, label, before, after, planned) VALUES (?, 'albums:misfit', ?, ?, ?, ?, 1)")
  add.run(now - 2000, 'p0|G', 'Boats 0 (in Lakeport: Harbor)', 'in Lakeport: Harbor', 'taken out of the album')
  add.run(now - 1000, 'G', 'Lakeport: Harbor', 'Lakeport: Harbor', 'no longer in your library')
  const done = doneItems(db, [], now)
  assert.deepEqual(done.map(d => d.title), ['Lakeport: Harbor', 'Lakeport: Harbor'])
  assert.equal(new Set(done.map(d => d.key)).size, 2)
})
test('marks from before 3.48 wait while a restored library has no places', () => {
  const fit = src('src/main/albumFit.ts')
  assert.match(fit, /has_location = 1 AND latitude IS NULL LIMIT 1'\)\.get\(\)\) return/)
  assert.match(fit, /filter\(k => k\.includes\('\|'\)\)/)
})
test('Fix all titles refuses an empty album instead of taking the whole library', () => {
  assert.match(src('src/main/titleBatch.ts'), /q\.album === ''/)
})
