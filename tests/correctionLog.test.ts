import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { noteCorrections, correctionRows, ensureCorrectionTables, SOURCE_PLAN, SOURCE_EDIT, SOURCE_OUTSIDE, type Flagged } from '../src/main/correctionLog'

// The permanent log of tag corrections (#322): what a check flagged, and what became of it.

const flag = (tag: string, category: string, suggested = ''): Flagged => ({ tag, category, display: tag.toUpperCase(), suggested, count: 3 })
const rows = (db: Database.Database): { check_id: string; tag_name: string; suggested: string; used: string; source: string }[] =>
  db.prepare('SELECT check_id, tag_name, suggested, used, source FROM tag_correction ORDER BY id').all() as never
const memory = (): Database.Database => { const db = new Database(':memory:'); ensureCorrectionTables(db); return db }
const names = (...n: string[]): Set<string> => new Set(n)

test('the first look only remembers what is flagged; nothing is a correction yet', () => {
  const db = memory()
  assert.equal(noteCorrections(db, [flag('nyc', 'noaccent', 'NYC')], names('nyc'), 'k', []), 0)
  assert.equal(rows(db).length, 0)
})

test('a flagged tag that is gone after the next scan is logged with the check, what it suggested and how it was fixed', () => {
  const db = memory()
  noteCorrections(db, [flag('pairis', 'typo', 'paris')], names('pairis'), 'k', [])
  assert.equal(noteCorrections(db, [], names('paris'), 'k', []), 1)
  assert.deepEqual(rows(db), [{ check_id: 'typo', tag_name: 'pairis', suggested: 'paris', used: '', source: SOURCE_OUTSIDE }])
  // and it is not logged twice by the scan after that
  noteCorrections(db, [], names('paris'), 'k', [])
  assert.equal(rows(db).length, 1)
})

test('a plan item that drops off keeps what you put in the plan next to what the check suggested', () => {
  const db = memory()
  noteCorrections(db, [flag('kanto', 'noaccent', 'Kantō')], names('kanto'), 'k', [])
  const dropped = [{ tag_name: 'kanto', category: 'noaccent', replacement: 'Kantō, Kanto', display: 'Kanto', photo_count: 3 }]
  noteCorrections(db, [], names('kantō'), 'k', dropped)
  assert.deepEqual(rows(db), [{ check_id: 'noaccent', tag_name: 'kanto', suggested: 'Kantō', used: 'Kantō, Kanto', source: SOURCE_PLAN }])
})

test('a tag fixed with Edit tag records what the run changed it to, and an undone run does not count', () => {
  const db = memory()
  db.exec('CREATE TABLE tag_edit_run (id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER, from_json TEXT, to_json TEXT, state TEXT, message TEXT DEFAULT \'\')')
  db.prepare('INSERT INTO tag_edit_run (created, from_json, to_json, state) VALUES (1, ?, ?, ?)').run(JSON.stringify(['Pairis']), JSON.stringify(['Paris']), 'undone')
  noteCorrections(db, [flag('pairis', 'typo', 'paris'), flag('lodnon', 'typo', 'london')], names('pairis', 'lodnon'), 'k', [], 1)
  db.prepare('INSERT INTO tag_edit_run (created, from_json, to_json, state) VALUES (2, ?, ?, ?)').run(JSON.stringify(['Lodnon']), JSON.stringify(['London', 'UK']), 'done')
  noteCorrections(db, [], names('london', 'uk'), 'k', [], 3)
  const by = Object.fromEntries(rows(db).map(r => [r.tag_name, r]))
  assert.equal(by['lodnon'].source, SOURCE_EDIT)
  assert.equal(by['lodnon'].used, 'London, UK')
  assert.equal(by['pairis'].source, SOURCE_OUTSIDE, 'an undone run is not what fixed it')
})

test('a changed rule or number is not a correction, and a tag still flagged is not either', () => {
  const db = memory()
  noteCorrections(db, [flag('a', 'typo'), flag('b', 'typo')], names('a', 'b'), 'old rules', [])
  assert.equal(noteCorrections(db, [flag('b', 'typo')], names('a', 'b'), 'new rules', []), 0, 'the rules changed, so a missing flag proves nothing')
  assert.equal(noteCorrections(db, [flag('b', 'typo')], names('a', 'b'), 'new rules', []), 0, 'still flagged')
})

test('checks that also stop for other reasons count only when the tag itself is gone; missing is never logged', () => {
  const db = memory()
  noteCorrections(db, [flag('x', 'usedonce'), flag('y', 'usedonce'), flag('z', 'missing')], names('x', 'y', 'z'), 'k', [])
  noteCorrections(db, [], names('x'), 'k', [])
  assert.deepEqual(rows(db).map(r => r.tag_name), ['y'], 'x only got more photos; z is a missing-tag finding')
})

test('the spreadsheet rows carry date, check, tag, suggestion, what was used, how, photos', () => {
  const db = memory()
  noteCorrections(db, [flag('pairis', 'typo', 'paris')], names('pairis'), 'k', [])
  noteCorrections(db, [], names('paris'), 'k', [])
  const [row] = correctionRows(db)
  assert.equal(row.length, 8)
  assert.equal(row[2].replace(/"/g, ''), 'PAIRIS')
  assert.equal(row[3].replace(/"/g, ''), 'paris')
  assert.equal(row[7].replace(/"/g, ''), 'typo')
})

// The class of mistake this prevents: someone later deleting corrections together with the plan rows or "fixed" rows the audit cleans up
test('nothing in the app deletes from the correction log', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'correctionLog.ts'), 'utf-8')
  assert.ok(!/DELETE FROM tag_correction/i.test(src))
  const audit = readFileSync(join(__dirname, '..', 'src', 'main', 'tagAudit.ts'), 'utf-8')
  assert.ok(!/tag_correction/.test(audit), 'the audit only calls noteCorrections')
})

// Found by the 3.18 code review
test('a possible typo that merely gained photos is not logged as corrected: the tag has to be gone', () => {
  const db = memory()
  noteCorrections(db, [flag('pairis', 'typo', 'paris'), flag('kanto', 'noaccent', 'Kantō')], names('pairis', 'kanto'), 'k', [])
  assert.equal(noteCorrections(db, [], names('pairis', 'kanto'), 'k', []), 0)
})

test('an edit run from before the checks were last looked at is not credited with a later fix', () => {
  const db = memory()
  db.exec('CREATE TABLE tag_edit_run (id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER, touched INTEGER, from_json TEXT, to_json TEXT, state TEXT, message TEXT DEFAULT \'\')')
  db.prepare('INSERT INTO tag_edit_run (created, touched, from_json, to_json, state) VALUES (10, 20, ?, ?, ?)').run(JSON.stringify(['Lodnon']), JSON.stringify(['London']), 'done')
  noteCorrections(db, [flag('lodnon', 'typo', 'london')], names('lodnon'), 'k', [], 100)
  noteCorrections(db, [], names('london'), 'k', [], 200)
  assert.equal(rows(db)[0].source, SOURCE_OUTSIDE)
  // a run that did something since then is credited, even when it was started before
  noteCorrections(db, [flag('pairis', 'typo', 'paris')], names('pairis'), 'k', [], 300)
  db.prepare('INSERT INTO tag_edit_run (created, touched, from_json, to_json, state) VALUES (250, 350, ?, ?, ?)').run(JSON.stringify(['Pairis']), JSON.stringify(['Paris']), 'done')
  noteCorrections(db, [], names('paris'), 'k', [], 400)
  assert.equal(rows(db).find(r => r.tag_name === 'pairis')?.source, SOURCE_EDIT)
})
