import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { detectFindings, auditList, auditSet, looksLikeName } from '../src/main/tagAudit'
import { ruleState } from '../src/shared/cleanupRules'
import { addTag, libraryTables } from './helpers'

// Check Tuning (3.20): a wider net for typos (#336), fewer false alarms (#335).

type Tag = { id: number; name: string; display: string; count: number; raws: string[] }
let id = 0
const tag = (display: string, count: number, raws: string[] = [display]): Tag => ({ id: ++id, name: display.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), display, count, raws })
// Other tags that use a word, so it counts as one of yours
const using = (word: string, n: number): Tag[] => Array.from({ length: n }, (_, i) => tag(`${word} ${'abcdefghij'[i]}qzx${'jklmnopqrs'[i]}`, 1))
const typo = (tags: Tag[], name: string): ReturnType<typeof detectFindings>[number] | undefined => detectFindings(tags).find(f => f.category === 'typo' && f.tag === name)

test('a typo within the usual limits keeps its usual level', () => {
  const tags = [tag('Brooklyn', 40), ...using('Brooklyn', 5), tag('Brooklyin', 1)]
  assert.equal(typo(tags, 'brooklyin')?.confidence, 'high')
})

test('one limit stretched lists the typo as less certain, and says which', () => {
  const onMore = [tag('Brooklyn', 60), ...using('Brooklyn', 5), tag('Brooklyin', 5)]
  assert.equal(typo(onMore, 'brooklyin')?.confidence, 'low')
  assert.match(typo(onMore, 'brooklyin')?.evidence ?? '', /less certain, because it is on 5 photos/)
  const smallTarget = [tag('Brooklyn', 9), ...using('Brooklyn', 5), tag('Brooklyin', 1)]
  assert.match(typo(smallTarget, 'brooklyin')?.evidence ?? '', /the other spelling is on only 9 photos/)
  const fewTags = [tag('Brooklyn', 40), ...using('Brooklyn', 1), tag('Brooklyin', 1)]
  assert.match(typo(fewTags, 'brooklyin')?.evidence ?? '', /the other word is in only 2 of your tags/)
  const repeated = [tag('Brooklyn', 40), ...using('Brooklyn', 5), ...using('Brooklyin', 3), tag('Brooklyin', 1)]
  assert.match(typo(repeated, 'brooklyin')?.evidence ?? '', /the odd word is in 4 of your tags/)
})

test('two limits stretched at once is not listed, and nor is a tag past the wider limit', () => {
  assert.equal(typo([tag('Brooklyn', 9), ...using('Brooklyn', 1), tag('Brooklyin', 1)], 'brooklyin'), undefined)
  assert.equal(typo([tag('Brooklyn', 90), ...using('Brooklyn', 5), tag('Brooklyin', 7)], 'brooklyin'), undefined)
})

test('a run-on you have also typed with a space is left alone', () => {
  const parts = [tag('baseball', 50), tag('stadium', 50)]
  const runon = (t: Tag): boolean => detectFindings([...parts, t]).some(f => f.category === 'runon')
  assert.equal(runon(tag('baseballstadium', 2)), true)
  assert.equal(runon(tag('baseballstadium', 2, ['baseballstadium', 'Baseball stadium'])), false)
})

test('a spaced run-on you already planned or marked fine stays listed', () => {
  const tags = [tag('baseball', 50), tag('stadium', 50), tag('baseballstadium', 2, ['baseballstadium', 'Baseball stadium'])]
  assert.equal(detectFindings(tags, [], new Set(['baseballstadium'])).some(f => f.category === 'runon'), true)
})

test('a mostly capitalized long name comes last among sentence tags, a pasted sentence does not', () => {
  const name = 'National Museum of the American Indian George Gustav Heye Center Lower Manhattan New York'
  const sentence = 'the park served as a zone for prostitution and drug trafficking for a great many long years'
  assert.equal(looksLikeName(name), true); assert.equal(looksLikeName(sentence), false)
  const found = detectFindings([tag(name, 3), tag(sentence, 1)]).filter(f => f.category === 'sentence')
  assert.deepEqual(found.map(f => f.confidence), ['medium', 'low'])
  assert.equal(found[1].display, name)
})

test('Possessive on its own is off unless you turn it on', () => {
  assert.equal(ruleState(undefined, 'tags:possessive'), 'off')
  assert.equal(ruleState({ 'tags:possessive': 'optional' }, 'tags:possessive'), 'optional')
})

// ---- "This one is fine" covers the accent twin
before(() => {
  openDatabase('tuning@N00')
  const db = getDb()!
  libraryTables(db)
  addTag(db, 'Kyoto', Array.from({ length: 5 }, (_, i) => `k${i}`))
  const put = (name: string, display: string): void => {
    const r = db.prepare('INSERT INTO tag_names (name, display, photo_count) VALUES (?, ?, 1)').run(name, display)
    db.prepare("INSERT INTO tag_photo (photo_id, tag_id) VALUES ('x', ?)").run(r.lastInsertRowid)
  }
  put('manju123', '#manju123'); put('mánju123', '#mánju123')
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '1')").run()
})
const list = (status: 'open' | 'fine'): string[] => auditList({ category: 'junk', status, offset: 0, limit: 50 } as Parameters<typeof auditList>[0]).rows.map(r => r.tag).sort()
const rescan = (n: number): void => { getDb()!.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', ?)").run(String(n)) }

test('marking a tag fine covers its accent twin on the same check, now and after a scan, and undo brings both back', () => {
  assert.deepEqual(list('open'), ['manju123', 'mánju123'])
  assert.deepEqual(auditSet({ tag: 'manju123', category: 'junk', status: 'fine' }).map(t => t.tag), ['mánju123'])
  assert.deepEqual(list('fine'), ['manju123', 'mánju123'])
  rescan(2)
  assert.deepEqual(list('fine'), ['manju123', 'mánju123'])
  // Undo from the twin, which has no mark of its own
  assert.deepEqual(auditSet({ tag: 'mánju123', category: 'junk', status: 'open' }).map(t => t.tag), ['manju123'])
  assert.deepEqual(list('open'), ['manju123', 'mánju123'])
  rescan(3)
  assert.deepEqual(list('open'), ['manju123', 'mánju123'])
})
