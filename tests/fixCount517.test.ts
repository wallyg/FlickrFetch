import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureFixTables, fixCount, goneCount, fixRows } from '../src/main/fixRecord'
import { memoryDb } from './helpers'

// #517: photos that left the library are not fixes; each counts once, however many checks had flagged it
test('a removed photo is counted once and apart from fixes, and shows once in the spreadsheet', () => {
  const db = memoryDb(); ensureFixTables(db)
  const put = db.prepare('INSERT INTO health_fix (at, check_id, item_key, label, before, after, planned) VALUES (?, ?, ?, ?, ?, ?, 0)')
  put.run(1, 'photos:title', 'p1', 'IMG_1', 'IMG_1', 'title changed to Harbor')
  for (const c of ['photos:title', 'photos:tags', 'photos:location']) put.run(2, c, 'p2', 'IMG_2', 'IMG_2', 'no longer in your library')
  assert.equal(fixCount(db), 1)
  assert.equal(goneCount(db), 1)
  const rows = fixRows(db, s => s)
  assert.equal(rows.length, 2)
  assert.equal(rows.find(r => r[2] === 'IMG_2')?.[5], 'left your library')
})
