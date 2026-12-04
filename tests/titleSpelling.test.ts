import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { healthList, healthSet, healthSummary, titleSpellingKnown, titleSpellingReady } from '../src/main/photoHealth'
import { healthPlan, lookForFixes, planItems } from '../src/main/healthPlan'
import { askAboutTitles } from '../src/main/titleSpelling'
import { askSpellChecker, setSpellRunner } from '../src/main/spellChecker'
import { allCorrectionRows, correctionCount } from '../src/main/correctionLog'
import { respelled, suspectWords, titleWords, wordKey } from '../src/shared/titleSpelling'
import { HEALTH_CONDITIONS } from '../src/shared/healthChecks'
import { logicOf, ruleById, fineReasonsFor } from '../src/shared/cleanupRules'
import { addPhotos, libraryTables } from './helpers'

// #347: titles with a word that looks like a typo of one you use often, and that the Mac's spell checker does not know

const many = (word: string, n = 30): string[] => Array.from({ length: n }, (_, i) => `${word} - Street ${String.fromCharCode(65 + (i % 26))}${i}`)

test('a word in one or two titles, one letter off a word in very many, is suspected', () => {
  const titles = [...many('Philadelphia'), 'Phialdelphia - mural', 'Philadelpha - bell']
  assert.deepEqual(suspectWords(titles).map(s => [s.word, s.suggestion]).sort(), [['Phialdelphia', 'Philadelphia'], ['Philadelpha', 'Philadelphia']])
})

test('a plural, a possessive, a short word, a word used often enough, or a word near nothing common is not suspected', () => {
  const titles = [...many('Station'), ...many('Bell', 30), 'Stations at night', "Station's roof", 'Belt', 'Zyzzyva', 'Statian one', 'Statian two', 'Statian three']
  assert.deepEqual(suspectWords(titles), [])
  assert.deepEqual(suspectWords([...many('Boston', 20), 'Bostn']).length, 0, 'the common word must be in 25 times as many titles')
})

test('a title counts once however many photos carry it, and a garbled title is left to its own list', () => {
  assert.deepEqual(suspectWords([...many('Harbor'), 'Harbr', 'Harbr', 'Harbr']).map(s => s.word), ['Harbr'])
  assert.deepEqual(suspectWords([...many('Harbor'), 'Harbr &amp; boats']), [])
})

test('an accent saved as a mark of its own does not cut a word in two', () => {
  const apart = 'Honvéd-emlék'.normalize('NFD')
  assert.notEqual(apart, 'Honvéd-emlék')
  assert.deepEqual(titleWords(apart).map(wordKey), ['honved', 'emlek'])
  // Many titles saved that way once made "emle" look like a common word, and the properly saved emlék look like a typo of it
  assert.deepEqual(suspectWords([...many('emlék').map(t => t.normalize('NFD')), 'Honvéd-emlék']), [])
})

test('the corrected title keeps your capitals', () => {
  const fix = new Map([['mountan', 'Mountain']])
  assert.equal(respelled('Rocky mountan - Mountan - MOUNTAN', fix), 'Rocky mountain - Mountain - MOUNTAIN')
})

let stamp = 100
const meta = (key: string, value: string): void => { getDb()!.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
const scan = (): void => { stamp++; meta('last_scan_at', String(stamp)) }
const retitle = (id: string, title: string): void => { getDb()!.prepare('UPDATE photo_meta SET title = ? WHERE photo_id = ?').run(title, id) }
const list = (status: 'open' | 'plan' | 'fine'): string[] => healthList({ condition: 'titleSpelling', status, offset: 0, limit: 50 }).rows.map(r => r.photoId).sort()
const counts = (): number[] => { const r = healthSummary().rows.find(x => x.condition === 'titleSpelling')!; return [r.open, r.plan, r.fine] }
const asked: string[] = []

before(() => {
  openDatabase('spelling@N00')
  const db = getDb()!
  libraryTables(db)
  meta('has_photo_meta', '1')
  addPhotos(db, [
    ...many('Philadelphia').map((title, i) => ({ id: String(1000 + i), title })), ...many('Taylor').map((title, i) => ({ id: String(2000 + i), title })),
    { id: '1', title: 'Phialdelphia - mural', taken: '2020-01-01 10:00:00' }, { id: '2', title: 'Phialdelphia - mural', taken: '2020-01-02 10:00:00' },
    { id: '3', title: 'Tayloe house', taken: '2020-01-03 10:00:00' }, { id: '4', title: 'Tayler house', taken: '2020-01-04 10:00:00' }
  ])
  scan()
  setSpellRunner(async words => { asked.push(...words); return new Map(words.map(w => [w, w === 'Tayler'])) })   // this checker knows "Tayler" as a name
})

test('until the spell checker has answered, the list is not looked at for fixes', async () => {
  assert.equal(titleSpellingKnown(), false)
  assert.deepEqual(counts(), [0, 0, 0])
  await titleSpellingReady()
  assert.equal(titleSpellingKnown(), true)
})

test('what the spell checker knows is let be; the rest is listed with how the title should read', () => {
  assert.deepEqual(list('open'), ['1', '2', '3'])
  const row = healthList({ condition: 'titleSpelling', status: 'open', offset: 0, limit: 50 }).rows.find(r => r.photoId === '1')!
  assert.equal(row.kind, 'Spelling')
  assert.equal(row.hint, 'Should read: Philadelphia - mural · Phialdelphia is in 2 photo titles')
})

test('the checker is only asked about words it has not seen', async () => {
  const before = asked.length
  scan()
  await titleSpellingReady()
  assert.equal(asked.length, before)
})

test('This spelling is fine accepts the word in every title that has it, and Undo takes it back', () => {
  healthSet({ photoId: '1', condition: 'titleSpelling', status: 'fine' })
  assert.deepEqual([list('open'), list('fine')], [['3'], ['1', '2']])
  healthSet({ photoId: '2', condition: 'titleSpelling', status: 'open' })
  assert.deepEqual([list('open'), list('fine')], [['1', '2', '3'], []])
})

test('a photo that arrives later with an accepted word is fine already', async () => {
  healthSet({ photoId: '1', condition: 'titleSpelling', status: 'fine' })
  addPhotos(getDb()!, [{ id: '5', title: 'Phialdelphia - mural', taken: '2020-01-05 10:00:00' }])
  scan()
  await titleSpellingReady()
  assert.deepEqual(list('fine'), ['1', '2', '5'])
  healthSet({ photoId: '5', condition: 'titleSpelling', status: 'open' })
})

test('Remove from plan is not an Undo: it leaves accepted spellings alone', () => {
  planItems({ report: 'photos', condition: 'titleSpelling', ids: ['3'], status: 'plan' })
  assert.deepEqual(list('plan'), ['3'])
  assert.equal(healthPlan().groups.find(g => g.condition === 'titleSpelling')!.count, 1)
  healthSet({ photoId: '3', condition: 'titleSpelling', status: 'open' })
  assert.deepEqual(list('plan'), [])
})

test('a retyped title drops off the plan and is recorded', async () => {
  await titleSpellingReady()
  lookForFixes(false)
  planItems({ report: 'photos', condition: 'titleSpelling', ids: ['3'], status: 'plan' })
  const before = correctionCount()
  retitle('3', 'Taylor house')
  scan()
  await titleSpellingReady()
  lookForFixes(false)
  assert.equal(correctionCount() > before, true)
  assert.deepEqual(list('plan'), [])
  assert.deepEqual(allCorrectionRows().filter(r => r[7] === '"titleSpelling"' || r[7] === '"photos:titleSpelling"').map(r => [r[3], r[4], r[5]]), [['"Tayloe house"', '"Taylor house"', '"plan item"']])
})

test('if the spell checker cannot be asked, the list says so, and a planned photo stays planned', async () => {
  planItems({ report: 'photos', condition: 'titleSpelling', ids: ['1'], status: 'plan' })
  addPhotos(getDb()!, [{ id: '6', title: 'Taylorr yard', taken: '2020-01-06 10:00:00' }])
  scan()
  setSpellRunner(async () => { throw new Error('no checker') })
  const quiet = console.error
  console.error = () => undefined
  try { await askAboutTitles(getDb()!) } finally { console.error = quiet }
  assert.equal(healthSummary().spelling, 'unavailable')
  lookForFixes(false)
  assert.equal(healthPlan().groups.find(g => g.condition === 'titleSpelling')!.count, 1)
})

test('it is a listed Photos check, a Warning, right after Garbled title, with its note and reasons', () => {
  assert.equal(HEALTH_CONDITIONS.indexOf('titleSpelling'), HEALTH_CONDITIONS.indexOf('titleGarbled') + 1)
  assert.equal(ruleById('photos:titleSpelling')?.defaultState, 'optional')
  assert.match(logicOf('photos:titleSpelling') ?? '', /spell checker/)
  assert.ok(fineReasonsFor('photos:titleSpelling').includes('It is a name'))
})

// The real checker, on the Mac the tests run on: what it returns arrives as text, which once made every word look misspelled
test("the Mac's spell checker knows a word and does not know a typo", { skip: process.platform !== 'darwin' }, async () => {
  setSpellRunner(null)
  const answers = await askSpellChecker(['Frame', 'Francico', 'Québec'])
  assert.deepEqual([answers.get('Frame'), answers.get('Francico'), answers.get('Québec')], [true, false, true])
})
