import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { auditList, auditOverview, auditPhotoIds, auditPlan, auditSet, auditSummary, listCsvRows, oddStatus, planText } from '../src/main/tagAudit'
import { correctionRows } from '../src/main/correctionLog'
import { previewEdit } from '../src/main/tagEdit'
import { oddPhotos, oddTable, readSpellings, STOPPED_MESSAGE } from '../src/main/oddCounts'
import { oddCountLabel, oddReason, splitSpellings } from '../src/shared/oddTags'
import { previewTyped } from '../src/shared/tagEdit'
import { planLine } from '../src/shared/planLine'
import { libraryTables } from './helpers'
import type { AuditFinding, AuditOdd } from '../src/shared/types'

// #338: Flickr counts "MoMA:" and "MoMA" as one tag, so the odd spelling is counted by reading each photo, and the row, the photos and the
// edit then cover only those. The class of mistake this guards against: a number shown for one thing that really counts something wider.

const PHOTOS = ['1', '2', '3', '4', '5']
const TYPED: Record<string, string[]> = { 1: ['MoMA:'], 2: ['MoMA'], 3: ['moma'], 4: ['MoMA:', 'art'], 5: ['MoMA'] }
let momaId = 0
before(() => {
  openDatabase('odd@N00')
  const db = getDb()!
  libraryTables(db)
  db.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  const put = (name: string, display: string, photos: string[], raws: string[]): number => {
    const id = Number(db.prepare('INSERT INTO tag_names (name, display, photo_count) VALUES (?, ?, ?)').run(name, display, photos.length).lastInsertRowid)
    for (const p of photos) db.prepare('INSERT INTO tag_photo (photo_id, tag_id) VALUES (?, ?)').run(p, id)
    for (const r of raws) db.prepare('INSERT INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, ?, ?)').run(id, r, r.toLowerCase())
    return id
  }
  momaId = put('moma', 'MoMA', PHOTOS, ['MoMA', 'moma', 'MoMA:'])
  put('lonely', '#lonely', ['9'], ['#lonely'])   // only ever typed the odd way
  for (const p of [...PHOTOS, '9']) db.prepare('INSERT INTO tag_indexed_photo (photo_id, last_update, scan_id) VALUES (?, 100, 1)').run(p)
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '1')").run()
})

const row = (tag = 'moma'): AuditFinding => auditList({ category: 'junk', status: 'open', offset: 0, limit: 50 }).rows.find(r => r.tag === tag)!
const read = (ids: readonly string[], extra: Partial<Parameters<typeof readSpellings>[2]> = {}): ReturnType<typeof readSpellings> =>
  readSpellings(getDb()!, ids, { read: async id => TYPED[id], stopped: () => false, progress: () => undefined, paceMs: 0, ...extra })

test('what counts as odd, and which tags have a normal spelling too', () => {
  assert.equal(oddReason('MoMA:'), 'ends with punctuation')
  assert.equal(oddReason("'George"), 'starts with punctuation')
  assert.equal(oddReason('MoMA'), null)
  assert.deepEqual(splitSpellings(['MoMA', 'MoMA:', 'moma']), { odd: ['MoMA:'], normal: ['MoMA', 'moma'] })
})

test('before counting, the row says its number is for the whole tag; a tag only ever typed oddly needs no counting', () => {
  const r = row()
  assert.equal(r.count, 5)
  assert.deepEqual(r.odd, { spellings: ['MoMA:'], tagCount: 5, found: 0, unread: 5 })
  assert.equal(oddCountLabel(r.odd!), 'Up to 5 photos · not counted yet')
  assert.equal(row('lonely').odd, undefined)
  assert.deepEqual([oddStatus().rows, oddStatus().toRead], [1, 5])
  assert.equal(auditPhotoIds('moma', 'junk').length, 5)
  assert.match(listCsvRows({ category: 'junk', status: 'open' }).find(c => c[1].includes('MoMA'))!.join('|'), /not counted yet: the photo count includes photos spelled normally/)
})

test('stopping partway keeps what was read, and says how much is left', async () => {
  let seen = 0
  const end = await read(['5', '4', '3'], { stopped: () => seen >= 2, read: async id => { seen++; return TYPED[id] } })
  assert.equal(end.running, false)
  const r = row()
  assert.equal(r.odd!.unread, 4)   // the second photo was read as Stop was pressed, and is not kept
  assert.equal(r.count, 5)
  assert.equal(oddCountLabel(r.odd!), 'Up to 4 photos · not all counted yet')
})

test('once every photo is read, the row, its photos, its link, the plan and the overview cover only the odd ones', async () => {
  await read(PHOTOS)
  const r = row()
  assert.equal(r.count, 2)
  assert.equal(oddCountLabel(r.odd!), '2 photos spelled MoMA: · 3 spelled normally')
  assert.deepEqual(auditPhotoIds('moma', 'junk'), ['4', '1'])   // newest first
  assert.match(r.flickrUrl, /\/4$|photo_id=4$|id=4$/)
  assert.equal(oddStatus().toRead, 0)
  assert.equal(auditOverview().byType.find(t => t.category === 'junk')!.photos, 3)   // the two typed MoMA: and the one #lonely
  auditSet({ tag: 'moma', category: 'junk', status: 'plan' })
  assert.equal(auditPlan()[0].count, 2)
  assert.match(planText(), /Replace "MoMA:" with MoMA \(2 photos\)\n {6}\S*4/)
  auditSet({ tag: 'moma', category: 'junk', status: 'open' })
})

test('Edit tag on a counted row is limited to the photos typed that way', () => {
  assert.deepEqual(previewEdit(['MoMA:'], ['MoMA'], 'moma'), { photos: 2, willChange: 2, alreadyHave: 0, typedOnly: true })
  assert.deepEqual(previewEdit(['MoMA:'], [], 'moma'), { photos: 2, willChange: 2, alreadyHave: 0, typedOnly: true })
  assert.equal(previewEdit(['MoMA:'], ['MoMA']).photos, 5)   // without the limit it is the whole tag
  assert.deepEqual(previewTyped(3, ['MoMA:'], ['MoMA:']), { photos: 3, willChange: 0, alreadyHave: 3, typedOnly: true })
})

test('a photo that has changed since it was read is read again', () => {
  getDb()!.prepare("UPDATE tag_indexed_photo SET last_update = 200 WHERE photo_id = '4'").run()
  const r = row()
  assert.equal(r.odd!.unread, 1)
  assert.equal(r.count, 5)
  assert.equal(oddCountLabel(r.odd!), 'At least 1 photo spelled MoMA: · not all counted yet')
  assert.deepEqual(oddPhotos(getDb()!, momaId, ['MoMA:']).unread, ['4'])
})

test('a counted tag with no photo typed the odd way leaves the list, the plan and the counts, and comes back to be read when a photo changes', async () => {
  const junk = (): number => auditSummary().rows.find(r => r.category === 'junk')!.open
  await read(PHOTOS)
  auditSet({ tag: 'moma', category: 'junk', status: 'plan' })
  assert.equal(auditPlan().length, 1)
  TYPED['1'] = ['MoMA']; TYPED['4'] = ['MoMA', 'art']   // both fixed on Flickr, which still lists the old spelling
  getDb()!.prepare("UPDATE tag_indexed_photo SET last_update = 300 WHERE photo_id IN ('1', '4')").run()
  assert.equal(auditPlan().length, 1)                   // not read yet: nothing is assumed
  await read(['1', '4'])
  assert.deepEqual(auditPlan(), [])
  assert.equal(row(), undefined)
  assert.equal(junk(), 1)                               // only #lonely
  assert.equal(auditSummary().rows.find(r => r.category === 'junk')!.plan, 0)
  assert.equal(auditOverview().byType.find(t => t.category === 'junk')!.photos, 1)
  assert.equal(correctionRows(getDb()!).filter(r => r[2] === '"MoMA:"' && r[5] === '"plan item"').length, 1)
  getDb()!.prepare("UPDATE tag_indexed_photo SET last_update = 400 WHERE photo_id = '2'").run()
  assert.equal(oddCountLabel(row().odd!), 'Up to 1 photo · not all counted yet')
  assert.equal(auditPlan().length, 0)
})

test('one you marked fine stays under Marked fine', async () => {
  await read(['2'])
  assert.equal(row(), undefined)
  getDb()!.prepare("INSERT INTO tag_audit_state (tag_name, category, status, updated_at) VALUES ('moma', 'junk', 'fine', 1)").run()
  getDb()!.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '2')").run()
  assert.deepEqual(auditList({ category: 'junk', status: 'fine', offset: 0, limit: 50 }).rows.map(r => r.tag), ['moma'])
})

test('a row says how many photos to fix and how many are fine, and an uncounted plan line says so', () => {
  const one: AuditOdd = { spellings: ["'William"], tagCount: 24, found: 1, unread: 0 }
  assert.equal(oddCountLabel(one), "1 photo spelled 'William · 23 spelled normally")
  assert.equal(oddCountLabel({ ...one, found: 24 }), "24 photos spelled 'William")
  assert.equal(planLine("'William", 'William', 24, 'junk', false, true), "Replace \"'William\" with William (up to 24 photos, not counted yet)")
})

test('no photo typed that way is said plainly', () => {
  const none: AuditOdd = { spellings: ['MoMA:', '#MoMA'], tagCount: 1200, found: 0, unread: 0 }
  assert.equal(oddCountLabel(none), 'No photos spelled MoMA: or #MoMA')
})

test('counting stops itself after several failures in a row, and one bad photo does not stop it', async () => {
  oddTable(getDb()!)
  const down = await read(PHOTOS.concat(['6', '7']), { read: async () => { throw new Error('no') } })
  assert.equal(down.message, STOPPED_MESSAGE)
  assert.equal(down.done, 4)
  const one = await read(['1', '2'], { read: async id => { if (id === '1') throw new Error('gone'); return TYPED[id] } })
  assert.match(one.message, /^1 photo couldn't be read/)
  assert.equal(one.done, 2)
})
