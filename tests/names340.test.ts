import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { brokenNamesNow, brokenNamesSlowly, tagWords } from '../src/main/brokenNames'
import { auditList, auditOverview, auditPhotoIds, auditPlan, auditSet, auditSummary, planText } from '../src/main/tagAudit'
import { planLine } from '../src/shared/planLine'
import { asTyped, KIND_WORDS } from '../src/shared/brokenNames'
import { logicOf, ruleById, fineReasonsFor } from '../src/shared/cleanupRules'
import { memoryDb, libraryTables, addTag, addPhotos } from './helpers'
import type Database from 'better-sqlite3'

// #690 (3.40): names broken into pieces, by Dana's rule P, learned from the person's own tags.
const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8')
const DAY = 86_400, T0 = 1_600_000_000
const ids = (p: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`)
/** A library from tag → photos, with an upload day and title for each photo. */
function library(db: Database.Database, tags: Record<string, string[]>, about: Record<string, { day?: number; title?: string }> = {}): void {
  const all = new Set(Object.values(tags).flat())
  let i = 0
  for (const id of all) { i++; addPhotos(db, [{ id, title: about[id]?.title ?? 'A photo', uploaded: T0 + (about[id]?.day ?? i) * DAY }]) }
  for (const [t, p] of Object.entries(tags)) addTag(db, t, [...new Set(p)])
}
const rowsOf = (tags: Record<string, string[]>, about: Record<string, { day?: number; title?: string }> = {}): ReturnType<typeof brokenNamesNow> => { const db = memoryDb(); library(db, tags, about); return brokenNamesNow(db) }
const same = (list: string[], day = 5): Record<string, { day: number }> => Object.fromEntries(list.map(p => [p, { day }]))

test('a name typed as separate one-word tags is one row, with only the photos where it is broken', () => {
  const r = rowsOf({ 'Orange County': ids('w', 30), Orange: ids('b', 4), County: ids('b', 4) }, same(ids('b', 4)))
  assert.equal(r.drafts.length, 1)
  const [d] = r.drafts
  assert.deepEqual([d.tag, d.display, d.replacement, d.count, d.evidence], ['split:orange county', 'Orange + County', 'Orange County', 4, KIND_WORDS.split])
  assert.deepEqual([...r.photoIds[0][1]].sort(), ids('b', 4))
})

test('words typed apart on many days are a habit, and all-lowercase pieces are left alone', () => {
  const tags = { 'Royal Palace': ids('w', 60), Royal: ids('b', 6), Palace: ids('b', 6) }
  assert.equal(rowsOf(tags).drafts.length, 0, 'six photos on six days')
  assert.equal(rowsOf(tags, same(ids('b', 6))).drafts.length, 1, 'six photos on one day')
  assert.equal(rowsOf({ 'Royal Palace': ids('w', 60), royal: ids('b', 6), palace: ids('b', 6) }, same(ids('b', 6))).drafts.length, 0)
})

test('a tag cut from two names is found from the tags around it; a real name in the title, or a cut tag alone, is not', () => {
  const tags = { 'Fifth Avenue': ids('f', 20), 'Central Park': ids('c', 20), Fifth: ['x', ...ids('q', 40)], 'Avenue Central': ['x'], Park: ['x', ...ids('k', 40)], 'Paul Schrader taxi': ['x'], driver: ['x'], 'taxi driver': ids('t', 5) }
  const cut = rowsOf(tags).drafts.find(d => d.broken.kind === 'cut')!
  assert.deepEqual([cut.display, cut.broken.meant], ['Avenue Central', ['Fifth Avenue', 'Central Park']])
  assert.deepEqual(cut.broken.also, ['Paul Schrader taxi + driver'], 'the other broken name on the same photo')
  assert.equal(rowsOf(tags, { x: { title: 'Avenue Central: a sign' } }).drafts.some(d => d.broken.kind === 'cut'), false)
  const { 'Paul Schrader taxi': _p, driver: _d, ...alone } = tags
  assert.equal(rowsOf(alone).drafts.length, 0, 'one cut tag and nothing else is mostly a real name')
})

test('a word on the wrong tag is found only when the joined pair is one of your tags, and not when the description says it', () => {
  const tags = { 'Paul Schrader taxi': ['x'], driver: ['x'], 'taxi driver': ids('t', 5) }
  const [d] = rowsOf(tags).drafts
  assert.deepEqual([d.broken.kind, d.broken.tags, d.broken.meant], ['wrong', ['Paul Schrader taxi', 'driver'], ['taxi driver']])
  assert.equal(d.broken.left, 'Paul Schrader', 'what is left of the tag is shown, not lost')
  const [known] = rowsOf({ ...tags, 'Paul Schrader': ids('u', 5) }).drafts
  assert.deepEqual([known.broken.meant, known.broken.left], [['Paul Schrader', 'taxi driver'], undefined], 'and suggested when it is a name of yours')
  assert.equal(rowsOf({ 'Paul Schrader taxi': ['x'], driver: ['x'], 'cab driver': ids('t', 5) }).drafts.length, 0)
  const db = memoryDb(); library(db, tags); db.prepare("UPDATE photo_meta SET description = 'By &quot;Paul Schrader Taxi&quot; <b>again</b>' WHERE photo_id = 'x'").run()
  assert.equal(brokenNamesNow(db).drafts.length, 0)
})

test('loose words never list a photo by themselves; three that point to a name do', () => {
  const w = ids('w', 300)
  const base = { 'National Register Historic': w, 'Historic Register': ids('h', 5) }
  assert.equal(rowsOf({ ...base, National: ['x'], Register: ['x'] }, { x: { day: 1 } }).drafts.filter(d => d.broken.kind === 'loose').length, 0)
  const r = rowsOf({ ...base, National: ['x', 'y'], Register: ['x', 'z'], Historic: ['x', 'v'] })
  const loose = r.drafts.filter(d => d.broken.kind === 'loose')
  assert.ok(loose.length <= 1)
  assert.ok(r.drafts.every(d => d.count === 1))
})

test('worked out in small steps gives the same answer as all at once, and stops when told', async () => {
  const db = memoryDb()
  library(db, { 'Orange County': ids('w', 30), Orange: ids('b', 4), County: ids('b', 4) }, same(ids('b', 4)))
  assert.deepEqual(await brokenNamesSlowly(db, () => false), brokenNamesNow(db))
  assert.equal(await brokenNamesSlowly(db, () => true), null)
  assert.deepEqual(tagWords('U.S.  National Register'), ['us', 'national', 'register'])
})

test('in Health Check: the first look waits instead of saying all clear, then the row has only its own photos, everywhere', async () => {
  openDatabase('broken@N00')
  const db = getDb()!
  libraryTables(db)
  db.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  library(db, { 'Orange County': ids('w', 30), Orange: [...ids('b', 4), 'fruit'], County: ids('b', 4) }, same(ids('b', 4)))
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '1')").run()
  assert.deepEqual(auditSummary().pending, ['broken'])
  for (let i = 0; i < 100 && auditSummary().pending; i++) await new Promise(r => setTimeout(r, 10))
  const list = (status: 'open' | 'fine' = 'open'): ReturnType<typeof auditList> => auditList({ category: 'broken', status, offset: 0, limit: 50 })
  const [row] = list().rows
  assert.deepEqual([row.display, row.count, row.flickrUrl], ['Orange + County', 4, ''])
  assert.deepEqual(list().reasons, { [KIND_WORDS.split]: 1 })
  assert.deepEqual([...auditPhotoIds(row.tag, 'broken')].sort(), ids('b', 4), 'never every photo tagged Orange (Vera W3)')
  assert.deepEqual(auditPhotoIds('orange', 'broken'), [])
  assert.equal(auditOverview().byType.find(t => t.category === 'broken')!.photos, 4)
  auditSet({ tag: row.tag, category: 'broken', status: 'plan' })
  assert.equal(auditPlan()[0].line, 'Replace the tags Orange and County with "Orange County" (4 photos). Type the quotation marks.')
  assert.match(planText(), /\[ \] Replace the tags Orange and County with "Orange County" \(4 photos\)\. Type the quotation marks\.$/)
  auditSet({ tag: row.tag, category: 'broken', status: 'fine' })
  assert.equal(list('fine').total, 1); assert.equal(list().total, 0)
  auditSet({ tag: row.tag, category: 'broken', status: 'open' })
  // Fixed on Flickr, then updated: the row leaves, and nothing is asked while the new answer is worked out
  auditSet({ tag: row.tag, category: 'broken', status: 'plan' })
  db.prepare("DELETE FROM tag_photo WHERE photo_id LIKE 'b%'").run()
  db.prepare("UPDATE tag_names SET photo_count = (SELECT COUNT(*) FROM tag_photo t WHERE t.tag_id = tag_names.id)").run()
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '2')").run()
  assert.equal(auditSummary().pending, undefined, 'the answer from before the update shows meanwhile')
  for (let i = 0; i < 100 && auditPlan().length > 0; i++) await new Promise(r => setTimeout(r, 10))
  assert.equal(auditPlan().length, 0, 'it leaves the plan by itself')
  assert.equal(list().total, 0)
})

test('a cut tag stays out of the accent lists while it is listed, and comes back when marked fine', async () => {
  openDatabase('broken2@N00')
  const db = getDb()!
  libraryTables(db)
  db.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  const cutTag = 'Avenida Pará'
  library(db, { 'Quinta Avenida': ids('f', 20), 'Pará State': ids('c', 20), Quinta: ['x', ...ids('q', 40)], [cutTag]: ['x'], State: ['x', ...ids('k', 40)], 'Paul Schrader taxi': ['x'], driver: ['x'], 'taxi driver': ids('t', 5) })
  db.prepare('UPDATE tag_names SET name = ? WHERE display = ?').run('avenidapará', cutTag)
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '1')").run()
  const accents = (): string[] => auditList({ category: 'notwin', status: 'open', offset: 0, limit: 50 }).rows.map(r => r.display)
  for (let i = 0; i < 100 && auditSummary().pending; i++) await new Promise(r => setTimeout(r, 10))
  const cut = auditList({ category: 'broken', status: 'open', offset: 0, limit: 50 }).rows.find(r => r.broken?.kind === 'cut')!
  assert.equal(cut.display, cutTag)
  assert.equal(accents().includes(cutTag), false)
  auditSet({ tag: cut.tag, category: 'broken', status: 'plan' })
  assert.ok(auditList({ category: 'broken', status: 'open', search: '', sort: 'suggested', offset: 0, limit: 50 }).rows.every(r => !r.broken!.also.includes(cut.display)), 'and no open row links to it')
  auditSet({ tag: cut.tag, category: 'broken', status: 'fine' })
  await new Promise(r => setTimeout(r, 0))
  assert.equal(accents().includes(cutTag), true)
})

test('Copy puts quotation marks around each name with a space, so Flickr keeps it as one tag', () => {
  assert.equal(asTyped(['Paul Schrader', 'taxi driver', 'NYC']), '"Paul Schrader" "taxi driver" NYC')
  assert.equal(asTyped(['“Orange County”', '']), '"Orange County"')
})

test('the list has a row of its own: neither way to edit a tag, the organizer first, no reminder after it, and a filter to the other broken names', () => {
  const row = src('renderer/components/BrokenRow.tsx'), panel = src('renderer/components/AuditPanel.tsx')
  assert.doesNotMatch(row, /<input|EditPair|TagMenu where|EditTagCard/)
  assert.match(row, /fix=\{[^\n]*organizerLabel\(n\)/)
  // Owner, 3.40 UAT: opening the organizer doesn't mean it was fixed. A fixed row leaves after the next library update, as on every list
  assert.doesNotMatch(row, /Update now/); for (const text of [row, panel]) assert.doesNotMatch(text, /UpdateReminder|startTagScan/)
  assert.match(logicOf('tags:broken') ?? '', /Fixed photos leave this list after your library's next update\./)
  assert.match(panel, /'runon', 'broken', 'sentence'/, 'beside its siblings in the rail')
  assert.match(panel, /if \(category === 'broken'\) return \(/)
  assert.match(src('renderer/components/PlanBox.tsx'), /p\.category === 'broken' \? <BatchEditButton/)
  const rule = ruleById('tags:broken')!
  assert.equal(rule.defaultState, 'optional'); assert.equal(rule.added, '3.40')
  assert.match(logicOf('tags:broken') ?? '', /Photos you tag the same way later won't be listed either/)
  assert.equal(fineReasonsFor('tags:broken')[0], 'I type these words apart on purpose')
})

test('a planned row names each tag, keeps a comma inside a name, and says to type the quotation marks only when they are needed', () => {
  assert.equal(planLine('Paul Schrader taxi + driver', 'Paul Schrader; Washington, DC', 1, 'broken'), 'Replace the tags Paul Schrader taxi and driver with "Paul Schrader" and "Washington, DC" (1 photo). Type the quotation marks.')
  assert.equal(planLine('Avenue Central', 'Fifth; Park', 2, 'broken'), 'Replace the tag Avenue Central with Fifth and Park (2 photos)')
})

test('a row’s photos are asked for by its own check, whichever check it is: no name is dropped on the way (dev app, 3.40)', () => {
  const audit = readFileSync(join(process.cwd(), 'src/main/tagAudit.ts'), 'utf8')
  assert.match(audit, /'audit:photoIds'[^\n]*AUDIT_CATEGORIES\.includes\(category\) \? category : undefined/)
})

test('links into the list never land on an empty one: the Kind menu goes back to All (Clara, 3.40 M1)', () => {
  const p = readFileSync(join(process.cwd(), 'src/renderer/components/AuditPanel.tsx'), 'utf8')
  assert.match(p, /setSection\('lists'\)\n    setReason\(''\)/)
  assert.match(p, /onFilter=\{name => \{ setReason\(''\); setSearch\(name\) \}\}/)
})

// Which name is suggested (Dana, 3.40): only one the photo itself supports, because Copy puts it on the photos.
const around = { Filler: ids('z', 30) }
test('a famous name that fits the cut is not suggested when nothing on the photo has its other words', () => {
  const r = rowsOf({ ...around, 'Bank of America Plaza': ids('p', 90), 'Plazoleta de Los Suspiros': ids('q', 9), 'Plaza Plazoleta': ['x'], America: ['x', ...ids('k', 40)], 'Colonial Suspiros': ['x'], 'Paul Schrader taxi': ['x'], driver: ['x'], 'taxi driver': ids('t', 5) })
  const cut = r.drafts.find(d => d.broken.kind === 'cut')
  assert.ok(!cut || !cut.broken.meant.includes('Bank of America Plaza'))
})
test('a name the photo already has whole is never suggested, and the words written in the title win', () => {
  const tags = { 'Fifth Avenue': ids('f', 20), 'Park Avenue': ids('g', 90), 'Central Park': ids('c', 20), Fifth: ['x', ...ids('q', 40)], 'Avenue Central': ['x'], Park: ['x', ...ids('k', 40)], 'Paul Schrader taxi': ['x'], driver: ['x'], 'taxi driver': ids('t', 5) }
  const meant = (t: Record<string, string[]>, title?: string): string[] => rowsOf(t, title ? { x: { title } } : {}).drafts.find(d => d.broken.kind === 'cut')!.broken.meant
  assert.deepEqual(meant(tags, 'Fifth Avenue: a sign'), ['Fifth Avenue', 'Central Park'])
  assert.ok(!meant({ ...tags, 'Park Avenue': ['x', ...ids('g', 90)] }).includes('Park Avenue'))
})
test('a scrap of a wrongly joined tag is not suggested as a tag', () => {
  const w = rowsOf({ ...around, 'Historic District': ids('h', 20), 'District felton': ['x'], Historic: ['x', ...ids('k', 3)] }).drafts.find(d => d.broken.kind === 'wrong')
  if (w) assert.deepEqual(w.broken.meant, ['Historic District'])
})
test('a row with no safe name says so in the plan, and has no Copy', () => {
  assert.equal(planLine('Plaza Plazoleta', '', 2, 'broken'), 'Fix the tag "Plaza Plazoleta" (2 photos). It looks like pieces of two names. Look at the photos to see what it should be.')
  const row = src('renderer/components/BrokenRow.tsx')
  assert.match(row, /b\.half \? <span[\s\S]{0,200}: <button style=\{linkBtn\} title="Copies/); assert.match(row, /b\.meant\.length === 0 && [^\n]*No name to suggest/)
})
