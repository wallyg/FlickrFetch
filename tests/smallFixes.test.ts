import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openDatabase, getDb } from '../src/main/database'
import { auditSet, planText, planCsvRows, listCsvRows } from '../src/main/tagAudit'
import { libraryTables } from './helpers'

const src = (path: string): string => readFileSync(path, 'utf-8')

// #332: a checklist or spreadsheet leaves the app, and Flickr's own tag page shows no matches for a tag with a symbol Flickr keeps in it
before(() => {
  openDatabase('links@N00')
  const db = getDb()!
  libraryTables(db)
  const put = (name: string, display: string, photos: string[]): void => {
    const id = db.prepare('INSERT INTO tag_names (name, display, photo_count) VALUES (?, ?, ?)').run(name, display, photos.length).lastInsertRowid
    for (const p of photos) db.prepare('INSERT INTO tag_photo (photo_id, tag_id) VALUES (?, ?)').run(p, id)
  }
  put('yaxcabã', 'Yaxcabã¡', ['999', '1000'])
  put('moma', 'MoMA:', ['5'])
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '1')").run()
})

test('a tag with an odd character links to its newest photo in the checklist and the spreadsheets', () => {
  auditSet({ tag: 'yaxcabã', category: 'junk', status: 'plan' })
  assert.match(planText(), /photo\.gne\?id=1000/)
  assert.match(planCsvRows()[0][5], /photo\.gne\?id=1000/)
  const rows = listCsvRows({ category: 'junk', status: 'open' })
  assert.equal(rows.length, 1)
  assert.doesNotMatch(rows[0][5], /photo\.gne/, 'an ordinary tag keeps its tag page')
})

// #333
test('Check with Flickr asks about the editing sign-in too, and shows the answer under Editing', () => {
  assert.match(src('src/main/index.ts'), /edit \? checkSignIn\(edit, 'edit'\) : Promise\.resolve\(null\)/)
  assert.match(src('src/renderer/components/AppHealthModal.tsx'), /check\.editing \? checkText\(check\.editing\)/)
})
