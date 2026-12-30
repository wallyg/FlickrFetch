import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { openDatabase, getDb } from '../src/main/database'
import { brokenNamesNow } from '../src/main/brokenNames'
import { auditList, auditPlan, auditSet, auditSummary, BROKEN_RULE } from '../src/main/tagAudit'
import { doneItems } from '../src/main/planDone'
import { flickrTagOf, noteRename, renameOffer } from '../src/main/renameOnFlickr'
import { overLimit, limitLine } from '../src/renderer/components/EditPair'
import { longRunNotice } from '../src/shared/tagEdit'
import { countLine } from '../src/shared/oddTags'
import { logicOf, ruleById } from '../src/shared/cleanupRules'
import { FLICKR_MAX_PHOTOS } from '../src/shared/tagMenu'
import { memoryDb, libraryTables, addTag, addPhotos } from './helpers'
import type Database from 'better-sqlite3'

// The last 3.40 fix pass: the code review, Tess's checklist and Clara's final look (owner, 22 Dec 2026)
const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8')
const T0 = 1_600_000_000, DAY = 86_400
const ids = (p: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`)
const spell = (db: Database.Database, id: number, ...raw: string[]): void => { for (const r of raw) db.prepare('INSERT OR IGNORE INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, ?, ?)').run(id, r, r.toLowerCase()) }
function library(db: Database.Database, tags: Record<string, string[]>, sameDay: string[] = []): void {
  let i = 0
  for (const id of new Set(Object.values(tags).flat())) { i++; addPhotos(db, [{ id, title: 'A photo', uploaded: T0 + (sameDay.includes(id) ? 5 : i) * DAY }]) }
  for (const [t, p] of Object.entries(tags)) addTag(db, t, p)
}
function open(name: string): Database.Database {
  openDatabase(name)
  const db = getDb()!
  libraryTables(db)
  db.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  return db
}
const scanned = (db: Database.Database, at: number): void => { db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', ?)").run(String(at)) }
const until = async (done: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !done(); i++) await new Promise(r => setTimeout(r, 10)) }

test('a row still being counted says to wait, never to change the whole tag on Flickr', () => {
  const f = { tag: 'school', display: "school'", category: 'junk' as const, count: 1155, onFlickr: { ok: true, message: '' }, odd: { spellings: ["school'"], tagCount: 1155, found: 2, unread: 900 } }
  const says = "FlickrFetch is still finding which of this tag’s 1,155 photos are typed “school'”. When it’s done, Edit in FlickrFetch… can change just those."
  assert.equal(limitLine(f, 'School'), `${says} Edit on Flickr… would change all 1,155.`)
  assert.equal(limitLine({ ...f, onFlickr: { ok: false, message: 'x' } }, 'School'), says)
  assert.equal(limitLine({ ...f, odd: { ...f.odd, unread: 0 } }, 'School'), '', 'counted: FlickrFetch does it')
  assert.match(src('renderer/components/EditPair.tsx'), /over && !why && !counting \? doThisBtn : quietBtn/, 'Edit on Flickr… stays, but is not the blue one')
})

test('the 200-photo limit leaves Keep both alone, as the edit itself does', () => {
  const f = { tag: 'kantō', display: 'Kantō', category: 'notwin' as const, count: 640, spellings: ['Kantō'] }
  assert.equal(overLimit(f, 'Kantō, Kanto'), false)
  assert.equal(overLimit({ ...f, spellings: ['Kantō', 'kantō'] }, 'Kantō, Kanto'), true, 'typed two ways, every photo has to be read')
  assert.equal(overLimit(f, 'kantō, Kanto'), true, 'a new way of typing it')
})

test('a long edit that can’t be undone says nothing about Undo, and the line under it follows noUndo', () => {
  assert.doesNotMatch(longRunNotice(7148)!, /undo/i)
  assert.match(src('renderer/components/EditTagCard.tsx'), /undo=\{preview\.willChange > 0 && !preview\.noUndo && \(scope \|\| selection \? 'You can usually undo it later\.' : 'You can undo it later\.'\)\}/)
  assert.match(src('renderer/components/PutBothCard.tsx'), /undo=\{!noUndo && \(two \? 'You can undo each tag later\.' : 'You can undo it later\.'\)\}/)
})

test('the menu knows a tag’s Flickr page was opened, even when that page is off for it', () => {
  const db = memoryDb()
  const id = addTag(db, 'New Jersey', ['a']); spell(db, id, 'New Jersey')
  const t = flickrTagOf(db, 'New Jersey'); assert.ok(t.ok)
  noteRename(db, t, ['Jersey'], 1)
  db.prepare('UPDATE tag_names SET photo_count = ? WHERE id = ?').run(FLICKR_MAX_PHOTOS + 1, id)
  const offer = renameOffer(db, 'New Jersey', () => '')
  assert.deepEqual([offer.ok, offer.opened], [false, true])
  assert.deepEqual(renameOffer(memoryDb(), 'New Jersey', () => '').opened, undefined)
  assert.match(src('renderer/components/TagMenu.tsx'), /editLines\(count, !!photo, editingOn, !!offer\?\.opened\)/)
})

test('a fixed Names broken into pieces plan line is listed under Done; other marks there keep the worked-out answer', async () => {
  const db = open('fixpass1@N00')
  library(db, { 'Orange County': ids('w', 30), Orange: ids('b', 4), County: ids('b', 4) }, ids('b', 4))
  scanned(db, 1); auditSummary(); await until(() => !auditSummary().pending)
  const row = (): ReturnType<typeof auditList>['rows'][number] => auditList({ category: 'broken', status: 'open', offset: 0, limit: 9 }).rows[0]
  const tag = row().tag, worked = auditSummary().computedAt
  await new Promise(r => setTimeout(r, 5))
  auditSet({ tag, category: 'broken', status: 'plan' })
  await new Promise(r => setTimeout(r, 5))
  assert.equal(auditSummary().computedAt, worked, 'planning a row works nothing out again')
  db.prepare("DELETE FROM tag_photo WHERE photo_id LIKE 'b%'").run()
  db.prepare('UPDATE tag_names SET photo_count = (SELECT COUNT(*) FROM tag_photo t WHERE t.tag_id = tag_names.id)').run()
  scanned(db, 2); await until(() => auditPlan().length === 0)
  assert.deepEqual(doneItems(db, []).map(d => [d.title, d.detail]), [['Orange + County', 'Fixed: now “Orange County”']])
})

test('a broken row that was never planned is not logged as fixed', async () => {
  const db = open('fixpass2@N00')
  library(db, { 'Orange County': ids('w', 30), Orange: ids('b', 4), County: ids('b', 4) }, ids('b', 4))
  scanned(db, 1); auditSummary(); await until(() => !auditSummary().pending)
  db.prepare("DELETE FROM tag_photo WHERE photo_id LIKE 'b%'").run()
  db.prepare('UPDATE tag_names SET photo_count = (SELECT COUNT(*) FROM tag_photo t WHERE t.tag_id = tag_names.id)').run()
  scanned(db, 2); await until(() => auditList({ category: 'broken', status: 'open', offset: 0, limit: 9 }).total === 0)
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM tag_correction WHERE check_id = 'broken'").get() as { n: number }).n, 0)
})

test('words typed apart are put in the order you use most: Historic District, not District historic', () => {
  const at = (extra: Record<string, string[]>): string[] => { const db = memoryDb(); library(db, { 'Historic District': ids('h', 90), 'District  historic': ids('d', 14), Historic: ids('b', 3), ...extra }, ids('b', 3)); return brokenNamesNow(db).drafts.map(d => d.replacement) }
  assert.deepEqual(at({ District: ids('b', 3) }), ['Historic District'])
  const db = memoryDb()
  library(db, { 'Historic District': [...ids('h', 90), ...ids('b', 3)], 'District  historic': ids('d', 14), Historic: ids('b', 3), District: ids('b', 3) }, ids('b', 3))
  assert.equal(brokenNamesNow(db).drafts.length, 0, 'no row when the photos already have it')
  const some = memoryDb()   // found through the turned-around name, and one of the three photos has the right one already
  library(some, { 'Historic District': [...ids('h', 90), 'b0'], 'District  historic': ids('d', 14), Historic: [...ids('b', 3), ...ids('x', 3)], District: [...ids('b', 3), ...ids('y', 17)] }, ids('b', 3))
  assert.deepEqual(brokenNamesNow(some).drafts.map(d => [d.replacement, d.count]), [['Historic District', 2]])
})

test('every spelling is accounted for: six are shown, and the rest counted', async () => {
  const db = open('fixpass3@N00')
  const forms = ['New York City', 'new york city', 'NewYorkCity', 'NEW YORK CITY', 'New york city', 'New York city', 'newyorkcity', 'new York City']
  library(db, { 'New York City': ids('n', 9), Oslo: ids('o', 9) })
  const id = (n: string): number => (db.prepare('SELECT id FROM tag_names WHERE name = ?').get(n) as { id: number }).id
  spell(db, id('newyorkcity'), ...forms); spell(db, id('oslo'), 'Oslo', 'oslo', 'O slo')
  scanned(db, 1); auditSummary(); await until(() => !auditSummary().pending)
  const rows = auditList({ category: 'spelling', status: 'open', reason: 'all', offset: 0, limit: 9 }).rows
  const r = rows.find(x => x.tag === 'newyorkcity')!
  assert.deepEqual([r.spellings.length, r.moreSpellings], [6, 2])
  assert.equal(rows.find(x => x.tag === 'oslo')!.moreSpellings, undefined)
  assert.match(src('renderer/components/AuditPanel.tsx'), /f\.moreSpellings \? ` · and \$\{f\.moreSpellings\} more` : ''/)
})

test('the counting line, the introduction and the explanation say only what is true', () => {
  const s = { running: false, done: 0, total: 0, message: '', rows: 2, toRead: 40 }
  for (const x of [s, { ...s, signedOut: true }, { ...s, behind: 'junk' as const, ahead: 9 }, { ...s, behind: 'junk' as const, held: 'edit' as const }, { ...s, running: true, done: 1, total: 41 }]) {
    assert.match(countLine(x), /aren't final/); assert.doesNotMatch(countLine(x), /too high/)
  }
  const blurb = ruleById('tags:spelling')!.blurb
  assert.match(blurb, /Edit in FlickrFetch… \(up to 200 photos\) or Edit on Flickr… \(usually up to 3,000 photos\)\./)
  assert.ok(blurb.split(/\s+/).length <= 50)
  assert.match(logicOf('tags:broken')!, /- a tag looks like pieces of two names, but the photo's title has the same words together[\s\S]*- a word looks like it's on the wrong tag, but the photo's title or description/)
})

test('the back-to-top arrow sits above the On This Day card while the card shows', () => {
  assert.match(src('renderer/ui/BackToTop.tsx'), /bottom: 'calc\(16px \+ var\(--ff-day-card-lift, 0px\)\)'/)
  const card = src('renderer/components/OnThisDayCard.tsx')
  assert.match(card, /setProperty\('--ff-day-card-lift'/); assert.match(card, /removeProperty\('--ff-day-card-lift'\)/); assert.match(card, /ResizeObserver/)
  // #720: a list leaves room for the card at its end, and the card stays away while photos are selected
  assert.match(src('renderer/ui/BackToTop.tsx'), /height: 'var\(--ff-day-card-room, 0px\)'/); assert.match(card, /setProperty\('--ff-day-card-room'/); assert.match(card, /removeProperty\('--ff-day-card-room'\)/)
  const page = src('renderer/pages/MainPage.tsx'); assert.match(page, /!\(view === 'photostream' && photostreamSelectMode\) && !\(view === 'album-detail' && albumSelectMode\)[^\n]*<OnThisDayCard/)
})

test('a changed Names broken into pieces rule works a saved answer out again: when this fails, raise BROKEN_RULE and copy the new mark here', () => {
  // The installed app kept the old rule's answer after an update of the app, because the number wasn't raised (22 Dec 2026)
  const code = (p: string): string => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/ .*$/gm, '').replace(/\s+/g, ' ')
  const mark = createHash('sha256').update(code('main/brokenNames.ts')).digest('hex').slice(0, 12)
  assert.deepEqual([BROKEN_RULE, mark], [4, 'd753adb1641e'])
})
