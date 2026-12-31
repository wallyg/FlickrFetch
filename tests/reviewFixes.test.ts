import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { healthCsvRows, healthIds, healthList, healthSet, healthSummary, spellingSoon, titleSpellingReady } from '../src/main/photoHealth'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { albumList, albumSet, albumSummary } from '../src/main/albumChecks'
import { fullPlanCsvRows, fullPlanText, healthPlan, lookForFixes, planItems, planDoneGroup } from '../src/main/healthPlan'
import { observe } from '../src/main/fixRecord'
import { previewEdit } from '../src/main/tagEdit'
import { auditList, auditOverview, auditPlan, auditSet, auditSummary } from '../src/main/tagAudit'
import { duplicateGroups } from '../src/main/photoHealth'
import { saveSettings } from '../src/main/settings'
import { setSpellRunner } from '../src/main/spellChecker'
import { fineSummary, setFineReason } from '../src/main/fineReasons'
import { suspectWords } from '../src/shared/titleSpelling'
import { addAlbum, addPhotos, addTag, libraryTables } from './helpers'

// The eight findings from the code review of 3.20 (#348)

let stamp = 500
const meta = (key: string, value: string): void => { getDb()!.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
const scan = (): void => { stamp++; meta('last_scan_at', String(stamp)); meta('albums_scanned_at', String(stamp)) }
const set = (sql: string, ...args: unknown[]): void => { getDb()!.prepare(sql).run(...args) }
const status = (id: string, condition: string): string => (getDb()!.prepare('SELECT status FROM photo_health_state WHERE photo_id = ? AND condition = ?').get(id, condition) as { status: string } | undefined)?.status ?? 'open'
const many = (word: string, from: number): { id: string; title: string }[] => Array.from({ length: 30 }, (_, i) => ({ id: String(from + i), title: `${word} - Street ${String.fromCharCode(65 + (i % 26))}${'x'.repeat(i % 5)} corner ${'abcdefghijklmnopqrstuvwxyzabcd'[i]}` }))

before(() => {
  openDatabase('review@N00')
  const db = getDb()!
  libraryTables(db)
  meta('has_photo_meta', '1'); meta('has_albums_37', '1')
  addPhotos(db, [...many('Philadelphia', 1000), { id: '1', title: 'Phialdelphia - mural', taken: '2020-01-01 10:00:00' }, { id: '2', title: 'Phialdelphia - mural', taken: '2020-01-02 10:00:00' },
    { id: '8', title: 'Twice', taken: '2021-03-03 12:00:01', uploaded: 1000 }, { id: '9', title: 'Twice', taken: '2021-03-03 12:00:01', uploaded: 900000 }])
  addAlbum(db, 'a1', 'Harbor', ['1', '2'])
  addTag(db, 'MoMA:', ['1'])
  addTag(db, 'brooklyn', ['2'])
  scan()
  setSpellRunner(async words => new Map(words.map(w => [w, false])))
})

test('1: a planned photo stays planned when the check stops finding it but nothing about the photo changed', async () => {
  await titleSpellingReady()
  lookForFixes(false)
  planItems({ report: 'photos', condition: 'titleSpelling', ids: ['1'], status: 'plan' })
  addPhotos(getDb()!, [{ id: '3', title: 'Phialdelphia - bell tower' }, { id: '4', title: 'Phialdelphia - skyline at night' }, ...[...'abcdefghijkl'].map(x => ({ id: `4${x}`, title: `Phialdelphia - pier ${x}` }))])   // now in many titles, and the right word in fewer than 8 times as many (#594): no longer suspected
  scan()
  await titleSpellingReady()
  lookForFixes(false)
  assert.deepEqual(healthIds({ condition: 'titleSpelling', status: 'open' }), [])
  assert.deepEqual(healthIds({ condition: 'titleSpelling', status: 'plan' }), ['1'])
  // Still planned, but no longer a to-do: it waits under Done until Clear done (3.37, #620)
  assert.equal(healthPlan().groups.find(g => g.condition === 'titleSpelling'), undefined)
  assert.ok(planDoneGroup().items.some(d => d.kind === 'unflagged' && d.key === 'photos:titleSpelling|1'))
  scan(); lookForFixes(false)   // and it is still there after the scan after that
  assert.deepEqual(healthIds({ condition: 'titleSpelling', status: 'plan' }), ['1'])
})

test('1: once its own title is put right it drops off, even though the check had already stopped finding it', () => {
  set("UPDATE photo_meta SET title = 'Philadelphia - mural' WHERE photo_id = '1'")
  scan(); lookForFixes(false)
  assert.deepEqual(healthIds({ condition: 'titleSpelling', status: 'plan' }), [])
})

test('1: a May not fit or May be missing item in your plan is still listed and counted when it is no longer suggested', () => {
  albumSet({ id: '2|a1', condition: 'misfit', status: 'plan' })
  albumSet({ id: '', ids: ['8|a1'], condition: 'missing', status: 'plan' })   // a photo that is not in the album
  const row = (c: string): number => albumSummary().rows.find(r => r.condition === c)!.plan
  assert.deepEqual([row('misfit'), row('missing')], [1, 1])
  assert.deepEqual(albumList({ condition: 'misfit', status: 'plan', offset: 0, limit: 10 }).rows.map(r => r.keys), [['2|a1']])
  const missing = albumList({ condition: 'missing', status: 'plan', offset: 0, limit: 10 }).rows
  assert.deepEqual(missing.map(r => [r.album?.id, r.keys, r.unflagged]), [['a1', ['8|a1'], true]])
  observe(getDb()!, [{ check: 'albums:misfit', keys: [] }, { check: 'albums:missing', keys: [] }])
  observe(getDb()!, [{ check: 'albums:misfit', keys: [] }, { check: 'albums:missing', keys: [] }])
  assert.deepEqual([row('misfit'), row('missing')], [1, 1])
  set("DELETE FROM album_photo WHERE album_id = 'a1' AND photo_id = '2'")
  observe(getDb()!, [{ check: 'albums:misfit', keys: [] }])
  assert.equal(row('misfit'), 0, 'taking the photo out of the album is the fix')
})

test('2: adding ticked photos to the plan, or removing them, leaves a photo of its own marked fine alone', () => {
  healthSet({ photoId: '8', condition: 'duplicates', status: 'fine' })
  planItems({ report: 'photos', condition: 'duplicates', ids: ['8', '9'], status: 'plan' })
  assert.deepEqual([status('8', 'duplicates'), status('9', 'duplicates')], ['fine', 'plan'])
  planItems({ report: 'photos', condition: 'duplicates', ids: ['8', '9'], status: 'open' })
  assert.deepEqual([status('8', 'duplicates'), status('9', 'duplicates')], ['fine', 'open'])
})

test('3: counts do not wait for a slow spell checker, and say it is still checking', async () => {
  addPhotos(getDb()!, [{ id: '5', title: 'Philadelpha - gate' }])
  scan()
  let answer: () => void = () => undefined
  setSpellRunner(words => new Promise(resolve => { answer = () => resolve(new Map(words.map(w => [w, false]))) }))
  let late = 0
  const done = new Promise<void>(resolve => { void spellingSoon(() => { late++; resolve() }, 10).then(() => assert.equal(healthSummary().spelling, 'checking')) })
  await new Promise(r => setTimeout(r, 60))
  assert.equal(late, 0)
  answer()
  await done
  assert.equal(late, 1)
  assert.equal(healthSummary().spelling, undefined)
  setSpellRunner(async words => new Map(words.map(w => [w, false])))
})

test('3: a quick answer is waited for, so nothing is announced late', async () => {
  let late = 0
  await spellingSoon(() => { late++ }, 1000)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(late, 0)
})

test('4: when a photo needs counting again, an edit limited to the odd spelling offers nothing rather than the whole tag', () => {
  const p = previewEdit(['MoMA:'], ['MoMA'], 'moma')
  assert.deepEqual([p.photos, p.willChange, p.needsCount], [0, 0, true])
})

test('5: Undo on one photo takes back the reason given on another photo with that spelling', async () => {
  addPhotos(getDb()!, [{ id: '6', title: 'Philadelpha - gate' }])
  scan()
  await titleSpellingReady()
  healthSet({ photoId: '5', condition: 'titleSpelling', status: 'fine' })
  setFineReason({ checkId: 'photos:titleSpelling', key: '5', label: 'Philadelpha - gate', reason: 'It is a name' })
  const reasons = (): number => fineSummary().filter(r => r.checkId === 'photos:titleSpelling').length
  assert.equal(reasons(), 1)
  healthSet({ photoId: '6', condition: 'titleSpelling', status: 'open' })
  assert.deepEqual([status('5', 'titleSpelling'), status('6', 'titleSpelling')], ['open', 'open'])
  assert.equal(reasons(), 0)
  assert.ok(healthList({ condition: 'titleSpelling', status: 'open', offset: 0, limit: 10 }).rows.length >= 2)
})

test('6: a slip copied through a numbered series is still one slip', () => {
  const titles = [...many('Philadelphia', 1).map(r => r.title), 'Phialdelphia 1', 'Phialdelphia 2', 'Phialdelphia 3', 'Phialdelphia (4)']
  assert.deepEqual(suspectWords(titles).map(s => s.word), ['Phialdelphia'])
  const long = Array.from({ length: 18 }, (_, i) => `Calle Lanin ${i}`)
  assert.deepEqual(suspectWords([...many('Latin', 1).map(r => r.title), ...long]), [], 'a word carried through a long series is a name')
})

test("7: a typo typed in capitals is not let through by the Mac's checker", { skip: process.platform !== 'darwin' }, async () => {
  setSpellRunner(null)
  const { askSpellChecker } = await import('../src/main/spellChecker')
  const answers = await askSpellChecker(['MUESUM', 'MUSEUM'])
  assert.deepEqual([answers.get('MUESUM'), answers.get('MUSEUM')], [false, true])
})

test('8: every row of the plan spreadsheet names its check in words', () => {
  const row = auditList({ category: 'junk', status: 'open', offset: 0, limit: 10 }).rows[0]
  auditSet({ tag: row.tag, category: 'junk', status: 'plan' })
  const types = fullPlanCsvRows().map(r => r[1])
  assert.ok(types.includes('"Odd characters"'), types.join(' | '))
  assert.ok(!types.includes('junk'))
})

test('Too many tags says how many tags each photo carries, on screen and in the spreadsheet', () => {
  const db = getDb()!
  addPhotos(db, [{ id: '700', title: 'Crowded', taken: '2022-02-02 10:00:00' }])
  for (let i = 0; i < 66; i++) addTag(db, `crowd${i}`, ['700'])
  const rows = healthList({ condition: 'tagsMany', status: 'open', offset: 0, limit: 10 }).rows
  assert.deepEqual(rows.map(r => [r.photoId, r.tags]), [['700', 66]])
  assert.equal(healthCsvRows({ condition: 'tagsMany', status: 'open' })[0][2], '"66 tags"')
  assert.equal(healthList({ condition: 'title', status: 'open', offset: 0, limit: 5 }).rows[0]?.tags, undefined)
})

// The class of mistake this prevents: state of one album carried to the next one opened (#351)
test('opening another album starts it fresh: no ticks, no filters from the last one', () => {
  const page = readFileSync(join(process.cwd(), 'src/renderer/pages/MainPage.tsx'), 'utf8')
  assert.match(page, /useEffect\(\(\) => \{ exitAlbumSelect\(\) \}, \[openAlbumId, exitAlbumSelect\]\)/)
  assert.match(page, /<AlbumPhotoGrid\n\s+key=\{`\$\{selectedAlbum\.id\}:\$\{albumFreshOpen\}`\}/)
})

// J2 in testing: a planned item its check no longer flags is kept, and labeled so
test('a planned photo the check no longer flags is labeled, on its list, in the Plan box and in the checklist', () => {
  planItems({ report: 'photos', condition: 'tagsMany', ids: ['700'], status: 'plan' })
  const row = (): boolean | undefined => healthList({ condition: 'tagsMany', status: 'plan', offset: 0, limit: 10 }).rows[0].unflagged
  assert.equal(row(), undefined)
  saveSettings({ healthTagLimit: 70 })
  try {
    assert.equal(row(), true)
    // Not a to-do any more: listed under Done, in the box and in the checklist (3.37, #620)
    assert.equal(healthPlan().groups.find(g => g.condition === 'tagsMany'), undefined)
    assert.ok(planDoneGroup().items.some(d => d.kind === 'unflagged' && d.title === 'Crowded'))
    assert.match(fullPlanText(), /\[x\] Crowded · [^\n]* · No longer flagged/)
  } finally { saveSettings({ healthTagLimit: 65 }) }
  assert.equal(row(), undefined)
  planItems({ report: 'photos', condition: 'tagsMany', ids: ['700'], status: 'open' })
})

test('an album row the check no longer flags is labeled too', () => {
  planItems({ report: 'albums', condition: 'noDesc', ids: ['a1'], status: 'plan' })
  const row = (): boolean | undefined => albumList({ condition: 'noDesc', status: 'plan', offset: 0, limit: 10 }).rows[0].unflagged
  assert.equal(row(), undefined)
  set("UPDATE album SET description = 'Boats' WHERE id = 'a1'")
  assert.equal(row(), true)
  planItems({ report: 'albums', condition: 'noDesc', ids: ['a1'], status: 'open' })
})

test('planned duplicates that stop being a group stay listed under In plan, labeled', () => {
  planItems({ report: 'photos', condition: 'duplicates', ids: ['9'], status: 'plan' })
  const groups = (): ReturnType<typeof duplicateGroups>['groups'] => duplicateGroups({ status: 'plan', offset: 0, limit: 10 }).groups
  assert.deepEqual(groups().map(g => [g.unflagged, g.photos.length]), [[undefined, 2]])
  set("UPDATE photo_meta SET date_taken = '2019-09-09 09:09:09' WHERE photo_id = '8'")
  assert.deepEqual(groups().map(g => [g.unflagged, g.photos.map(p => p.photoId)]), [[true, ['9']]])
  planItems({ report: 'photos', condition: 'duplicates', ids: ['9'], status: 'open' })
  assert.deepEqual(groups(), [])
})

test('a planned tag a rule stops flagging stays listed, labeled, out of the overview counts, and can be removed', () => {
  getDb()!.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, scan_id INTEGER, last_update INTEGER)')
  addTag(getDb()!, 'photo', ['1', '2'])
  scan()
  auditSet({ tag: 'photo', category: 'generic', status: 'plan' })
  const flagged = auditOverview().flaggedPhotos
  saveSettings({ auditGenericWords: ['nothingmatches'] })
  try {
    const rows = auditList({ category: 'generic', status: 'plan', offset: 0, limit: 10 }).rows
    assert.deepEqual(rows.map(r => [r.tag, r.unflagged]), [['photo', true]])
    assert.equal(auditPlan().find(r => r.tag === 'photo')!.unflagged, true)
    assert.equal(auditSummary().rows.find(r => r.category === 'generic')!.plan, 1)
    assert.ok(auditOverview().flaggedPhotos <= flagged)
    auditSet({ tag: 'photo', category: 'generic', status: 'open' })
    assert.equal(auditPlan().some(r => r.tag === 'photo'), false)
    assert.equal(auditList({ category: 'generic', status: 'open', offset: 0, limit: 10 }).rows.length, 0)
  } finally { saveSettings({ auditGenericWords: undefined }) }
})

// The class of mistake this prevents: a list that keeps an unflagged plan item without saying so
test('every In plan list and the Plan box show the No longer flagged label', () => {
  for (const f of ['HealthPanel', 'AlbumsPanel', 'AlbumFitRows', 'DuplicatesList', 'AuditPanel']) assert.match(readFileSync(join(process.cwd(), `src/renderer/components/${f}.tsx`), 'utf8'), /unflagged && <(div[^>]*><)?NotFlagged|unflagged \? <NotFlagged/, f)
  // The Plan box lists them under Done, with the same explanation on hover (3.37, #620)
  assert.match(readFileSync(join(process.cwd(), 'src/renderer/components/PlanBox.tsx'), 'utf8'), /title=\{d\.kind === 'unflagged' \? DONE_UNFLAGGED_NOTE : undefined\}>\{d\.detail\}/)
})

