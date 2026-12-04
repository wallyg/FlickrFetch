import test from 'node:test'
import assert from 'node:assert/strict'
import { isGarbled, repairGarbled, titleProblem, hasWebCode } from '../src/shared/garbled'
import { detectFindings } from '../src/main/tagAudit'
import { healthList, healthSummary } from '../src/main/photoHealth'
import { CLEANUP_RULES, fineReasonsFor, logicOf } from '../src/shared/cleanupRules'
import { openDatabase, getDb } from '../src/main/database'
import { addPhotos, tagTables } from './helpers'

// Garbled text (#325): web codes, runs of question marks and scrambled letters, in titles and tags.

// What happens to a text whose UTF-8 bytes are read as Windows-1252: the scrambled forms below are made this way, so they cannot be mistyped
const scramble = (s: string): string => {
  const windows = new TextDecoder('windows-1252')
  return windows.decode(new TextEncoder().encode(s))
}

test('scrambled letters are found and put right, whatever the letter', () => {
  for (const word of ['Geneviève', 'São Paulo', 'Mañana', 'Manjusrī', 'Tōkyō', 'Łódź', 'Lucy’s', '“Quoted”', 'Αθήνα', 'Москва', '東京大仏']) {
    const bad = scramble(word)
    assert.notEqual(bad, word)
    assert.ok(isGarbled(bad), word)
    assert.equal(repairGarbled(bad), word)
  }
  assert.equal(repairGarbled(scramble(scramble('Geneviève'))), 'Geneviève', 'scrambled twice')
})

test('ordinary words with accents, capitals and French spacing are never taken for scrambled ones', () => {
  const space = String.fromCharCode(0xa0)
  for (const fine of ['Geneviève', 'SÃO PAULO', 'Ålesund', 'Århus', 'Ärger', 'CAFÉ’S', '„Gruß“', 'Gruß…', '«BLÅ»', 'PEÑ’S Bar', `« le marché${space}»`, `« voilà${space}»`, 'Kantō', 'MAÑANA…', 'IRMÃ', 'naïve café — crème brûlée', '東京', 'Rock ’n’ roll']) {
    assert.equal(isGarbled(fine), false, fine)
    assert.equal(repairGarbled(fine), fine)
  }
})

test('a title says what kind of problem it has, and how it should read when the whole of it can be put right', () => {
  assert.deepEqual(titleProblem('Lucy&#39;s sweetgrass flower'), { kind: 'Web code', shouldRead: 'Lucy\'s sweetgrass flower' })
  assert.deepEqual(titleProblem('Freedom &amp; Fireworks'), { kind: 'Web code', shouldRead: 'Freedom & Fireworks' })
  assert.deepEqual(titleProblem('Freedom &amp;#39; twice'), { kind: 'Web code', shouldRead: 'Freedom \' twice' })
  assert.deepEqual(titleProblem(scramble('Geneviève')), { kind: 'Scrambled letters', shouldRead: 'Geneviève' })
  assert.deepEqual(titleProblem('Bathroom - ????'), { kind: 'Question marks' })
  assert.deepEqual(titleProblem(`broken ${String.fromCharCode(0xfffd)} here`), { kind: 'Scrambled letters' }, 'a lost character cannot be put back')
})

test('ordinary titles are left alone', () => {
  for (const fine of ['', 'Barnes & Noble', 'AT&T; the tower', 'What?', 'Really??', 'Q&A', 'R&D; lab', 'Crème brûlée', 'IMG_1234']) assert.equal(titleProblem(fine), null, fine)
  assert.equal(hasWebCode('Tom &amp; Jerry'), true)
})

test('a garbled tag with a scrambled long vowel is now found under Odd characters, with the repair filled in', () => {
  const bad = scramble('Manjusrī')
  const found = detectFindings([{ id: 1, name: bad.toLowerCase(), display: bad, count: 1, raws: [bad] }]).find(f => f.category === 'junk')
  assert.equal(found?.evidence, 'garbled characters')
  assert.equal(found?.replacement, 'Manjusrī')
})

test('a tag that can only be half repaired is not offered half repaired', () => {
  const half = `${scramble('大')}${String.fromCharCode(0xe6, 0xbe)}`   // one whole character, then one that lost its last byte
  const found = detectFindings([{ id: 1, name: half, display: half, count: 1, raws: [half] }]).find(f => f.category === 'junk')
  assert.equal(found?.evidence, 'garbled characters')
  assert.equal(found?.replacement, half)
})

test('the Garbled title photo check lists only garbled titles, says what kind, and how one should read', () => {
  openDatabase('garbled@N00')
  const db = getDb()!
  tagTables(db)
  healthSummary()   // makes the tables the check reads
  addPhotos(db, [{ id: '1', title: 'Lucy&#39;s flower' }, { id: '2', title: 'Bathroom - ????' }, { id: '3', title: 'An ordinary title' }, { id: '4', title: '' }])
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('has_photo_meta', '1')").run()
  assert.equal(healthSummary().rows.find(r => r.condition === 'titleGarbled')?.open, 2)
  const rows = healthList({ condition: 'titleGarbled', status: 'open', offset: 0, limit: 50 }).rows
  const one = rows.find(r => r.photoId === '1')
  assert.equal(one?.kind, 'Web code'); assert.equal(one?.hint, 'Should read: Lucy\'s flower')
  assert.equal(rows.find(r => r.photoId === '2')?.kind, 'Question marks')
  assert.equal(rows.find(r => r.photoId === '2')?.hint, undefined)
})

test('the check is listed beside the other title check, with its note and reasons for "This one is fine"', () => {
  const photos = CLEANUP_RULES.filter(r => r.report === 'photos').map(r => r.id)
  assert.equal(photos.indexOf('photos:titleGarbled'), photos.indexOf('photos:title') + 1)
  assert.match(logicOf('photos:titleGarbled') ?? '', /question marks/)
  assert.ok(fineReasonsFor('photos:titleGarbled').includes('The question marks are meant'))
})
