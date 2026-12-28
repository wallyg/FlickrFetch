import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { auditList, auditPhotoIds, oddStatus } from '../src/main/tagAudit'
import { readSpellings } from '../src/main/oddCounts'
import { libraryTables } from './helpers'
import type { AuditFinding } from '../src/shared/types'

// 3.37 (#613): Flickr ignores capitals, so "Pearl HArbor" and "Pearl Harbor" are one tag and its count covers both. Two capitals at the start counts
// the photos typed with the slip, the way Odd characters does, with the same job; a tag only ever typed with two capitals is exact and isn't read.

const TYPED: Record<string, string[]> = { 1: ['Pearl HArbor'], 2: ['Pearl Harbor'], 3: ['Pearl Harbor', 'hawaii'], 4: ['Pearl Harbor'] }
before(() => {
  openDatabase('twocaps337@N00')
  const db = getDb()!
  libraryTables(db)
  db.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  const put = (name: string, display: string, photos: string[], raws: string[]): void => {
    const id = Number(db.prepare('INSERT INTO tag_names (name, display, photo_count) VALUES (?, ?, ?)').run(name, display, photos.length).lastInsertRowid)
    for (const p of photos) db.prepare('INSERT INTO tag_photo (photo_id, tag_id) VALUES (?, ?)').run(p, id)
    for (const r of raws) db.prepare('INSERT INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, ?, ?)').run(id, r, r.toLowerCase())
  }
  put('pearlharbor', 'Pearl Harbor', ['1', '2', '3', '4'], ['Pearl Harbor', 'Pearl HArbor'])
  for (const p of ['1', '2', '3', '4']) db.prepare('INSERT INTO tag_indexed_photo (photo_id, last_update, scan_id) VALUES (?, 100, 1)').run(p)
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '1')").run()
})

const row = (): AuditFinding | undefined => auditList({ category: 'twocaps', status: 'open', offset: 0, limit: 50 }).rows.find(r => r.tag === 'pearlharbor')

test('before counting, a Two capitals row says its number is for the whole tag, and the shared count job has its photos to read', () => {
  const r = row()!
  assert.equal(r.count, 4)
  assert.deepEqual(r.odd, { spellings: ['Pearl HArbor'], tagCount: 4, found: 0, unread: 4 })
  assert.ok(oddStatus().toRead >= 4)
})

test('after counting, the row, its photos and Edit tag cover only the photos typed with two capitals', async () => {
  await readSpellings(getDb()!, ['1', '2', '3', '4'], { read: async id => TYPED[id], stopped: () => false, progress: () => undefined, paceMs: 0 })
  const r = row()!
  assert.equal(r.count, 1)
  assert.deepEqual(r.odd, { spellings: ['Pearl HArbor'], tagCount: 4, found: 1, unread: 0 })
  assert.deepEqual(auditPhotoIds('pearlharbor', 'twocaps'), ['1'])
})

test('code review: a Two capitals row uses its own spellings and photos, even when the tag also has an Odd characters row', async () => {
  const { readFileSync } = await import('node:fs')
  const audit = readFileSync('src/main/tagAudit.ts', 'utf8')
  assert.match(audit, /const f = category && COUNTED\.has\(category\) \? pick\(category\) : pick\('junk'\) \?\? pick\('twocaps'\)/)
  assert.match(audit, /if \(category && COUNTED\.has\(category\)\) return spellingsFor\(category, raws\)\.odd/)
  assert.match(audit, /export const COUNTED: ReadonlySet<AuditCategory> = new Set\(\['junk', 'twocaps', 'possessive'\]\)/, "3.38 (#636): One-word tags ending in 's counts its own photos too")
  assert.match(audit, /const odd = oddPhotoIds\(tag, category\)/)
  const edit = readFileSync('src/main/tagEdit.ts', 'utf8')
  assert.match(edit, /oddTag, oddCategory: oddCheck\(oddCategory\)/, 'the edit itself is limited to the row\'s own photos')
  assert.match(edit, /const typed = typedPhotos\(a\.oddTag, a\.oddCategory\)/)
  assert.match(edit, /const oddCheck = countedCheck/)
  assert.match(readFileSync('src/renderer/ui/tagFinding.ts', 'utf8'), /counted: f\.odd\.unread === 0, category: f\.category/)
  assert.match(readFileSync('src/renderer/components/EditTagCard.tsx', 'utf8'), /startTagEdit\(fromAll, toAll, scope\?\.id, limit, limit \? typed\?\.category : undefined, preview\?\.willChange \?\? 0\)/)
})
