import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SelectAll } from '../src/renderer/components/TitleFixes'
import test, { beforeEach, mock } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { libraryTables } from './helpers'
import * as line from '../src/main/editLine'
import { registerEngine, type LineEngine } from '../src/main/editLine'
import { ensureTitleBatchTables } from '../src/main/titleBatch'
import { auditList, auditSet, stillFine } from '../src/main/tagAudit'
import { dbStore, editInWay, ensureTagEditTables, latestProgress, markedFine, photosFor, registerTagEngine, startGroup, startOrQueue, tagsBusy, undoWhy } from '../src/main/tagEdit'
import { checkGroup, startChecked, typeInGroup } from '../src/main/tagGroup'
import { ensurePairs, type TagPair } from '../src/main/tagPairs'
import { StopEdit, addsOnly, LEFT_SINCE_NOTE, TagEditor, type EditFlickr, type EditableTag } from '../src/main/tagEditRun'
import { ensureCorrectionTables, noteCorrections } from '../src/main/correctionLog'
import { groupTyped, groupAdd, groupPhotos, type GroupCheck } from '../src/shared/tagGroup'
import { doneLine, lineVerb, type LineDone } from '../src/shared/editLine'
import { editLabel, finishLines, onlyAccentsDiffer } from '../src/shared/tagEdit'
import { tagsInLine } from '../src/renderer/ui/editLine'
import type { TagEditProgress } from '../src/shared/types'

// 3.45 Batch Tag Fixes (#330): several accented tags get their plain spelling in one edit. The rules are Vera's (docs/reviews/security-3.44-start.md 20 to 34,
// as changed by security-3.45-start.md). Every tag is made up.

const ME = '1@N01'
let account = 0
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 })
beforeEach(() => {
  mock.timers.tick(200_000)
  openDatabase(`group345-${process.pid}-${account++}@N00`)
  const d = getDb()!
  libraryTables(d)
  d.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  d.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', ?)").run(String(account))
  line.editingCheck(() => undefined); line.lineStays(); line.lostInRow.n = 0
  ensureTagEditTables(); ensureTitleBatchTables(d)
})
const clean = (t: string): string => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
function put(display: string, photos: string[]): void {
  const d = getDb()!, id = Number(d.prepare('INSERT INTO tag_names (name, display, photo_count) VALUES (?, ?, ?)').run(clean(display), display, photos.length).lastInsertRowid)
  d.prepare('INSERT INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, ?, ?)').run(id, display, display.toLowerCase())
  for (const p of photos) { d.prepare('INSERT INTO tag_photo (photo_id, tag_id) VALUES (?, ?)').run(p, id); d.prepare('INSERT OR IGNORE INTO tag_indexed_photo VALUES (?, 100, 1)').run(p) }
}
type Rows = Record<string, string[]>
interface Side extends EditFlickr { calls: string[]; theirs: Set<string>; fail?: (id: string) => Error | null }
const named: string[] = []   // a tag keeps its number, as on Flickr
const idOf = (raw: string): number => (named.includes(raw) ? named.indexOf(raw) : named.push(raw) - 1)
const side = (photos: Rows): Side => {
  const f: Side = { calls: [], theirs: new Set(),
    async getTags(id) { return photos[id].map((raw): EditableTag => ({ raw, machine: raw.includes(':'), author: f.theirs.has(`${id}|${raw}`) ? '2@N02' : ME, id: `9-${id}-${idOf(raw)}`, clean: clean(raw) })) },
    async setTags(id, tags) { f.calls.push(`SET ${id}`); photos[id] = [...tags] },
    async addTags(id, tags) { const e = f.fail?.(id); if (e) throw e; f.calls.push(`add ${id}: ${tags.join(' + ')}`); photos[id].push(...tags) },
    async removeTag(id, tagId) { const t = named[Number(tagId.split('-')[2])]; f.calls.push(`off ${id}: ${t}`); photos[id].splice(photos[id].indexOf(t), 1) } }
  return f
}
const ed = (f: EditFlickr): TagEditor => new TagEditor(dbStore, f, { ownerNsid: ME, paceMs: 0, sleep: async () => undefined })
const states = (run: number): string => (getDb()!.prepare('SELECT status FROM tag_edit_row WHERE run_id = ? ORDER BY seq').pluck().all(run) as string[]).join(' ')
/** The line starts nothing on its own here: a run is begun as the line does it, then worked through by the test's own runner. */
const idle = (): LineEngine[] => { const log: LineEngine[] = []; registerEngine('titles', { working: () => null, unfinished: () => [], begin: () => ({ drop: '' }), go: () => undefined, goesBack: () => false, turnBack: () => undefined, pause: () => undefined, stop: () => undefined, resumeWhy: () => '', finish: () => '', undoWhy: () => '', undoCount: () => 0, progress: () => ({}), item: () => ({ name: '' }), seen: () => undefined } as LineEngine); return log }
/** Puts a group in the line behind a pause, so it waits. */
const waits = (pairs: TagPair[]): number => { const r = startGroup(pairs); assert.equal(r.ok, true); return (r as { queued: number }).queued }
const pair = (keep: string, add: string, photoIds: string[]): TagPair => ({ tag: clean(keep), category: 'notwin', keep, add, photoIds })
/** A group that has started, as the line starts it, with nothing done yet. */
function begun(pairs: TagPair[]): number {
  const d = getDb()!
  ensurePairs(d)
  const ids = [...new Set(pairs.flatMap(p => p.photoIds))], run = dbStore.createRun([], [], ids, 'group')
  const ins = d.prepare('INSERT INTO tag_edit_pair (line_id, seq, photo_id, run_id, tag, category, keep, added) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  pairs.forEach((p, i) => p.photoIds.forEach(id => ins.run(1000 + run, i, id, run, p.tag, p.category, p.keep, p.add)))
  return run
}
const CAFE = 'Café Verde', PORT = 'Fête du Port'
const ok = (r: ReturnType<typeof checkGroup>): GroupCheck => { assert.equal(r.ok, true, JSON.stringify(r)); return (r as { check: GroupCheck }).check }

// ── The check ──
test('the check works its lines out from the list: photos counted once, and each row that can’t be fixed left out with a reason (rules 20 and 21)', () => {
  put(CAFE, ['1', '2']); put(PORT, ['2', '3']); put('Señor Pier', ['4']); put('Côte Bleue', ['5']); put('Musée Rouge', ['6'])
  const c = ok(checkGroup('notwin', [{ tag: 'caféverde' }, { tag: 'fêteduport', box: 'Fête du Port, Fete du Port' }, { tag: 'señorpier', box: 'Senor Pier' }, { tag: 'côtebleue', box: 'Côte Bleue, Beach' }, { tag: 'muséerouge', box: 'Musée Rouge, Musee Rouge, Art' }, { tag: 'gone' }]))
  assert.deepEqual(c.lines.map(l => [l.keep, l.add, l.on.length]), [[CAFE, 'Cafe Verde', 2], [PORT, 'Fete du Port', 2]])
  assert.equal(groupPhotos(c.lines), 3, 'photo 2 has both tags and counts once')
  assert.deepEqual(c.left.map(l => l.why), ['It’s no longer in this list.', 'This would take “Señor Pier” off its photos. Fix it on its own row.', '“Beach” isn’t the same name with other accents. Fix it on its own row.', 'Its box has more than one tag to add. Fix it on its own row.'].sort((a, b) => c.left.findIndex(l => l.why === a) - c.left.findIndex(l => l.why === b)))
})
test('what the window sends is checked: nothing, too many, twice the same or another list is refused, never taken as all (rule 20)', () => {
  put(CAFE, ['1'])
  const many = Array.from({ length: 501 }, (_, i) => ({ tag: `t${i}` }))
  for (const bad of [[], undefined, 'all', many, [{ tag: 'caféverde' }, { tag: 'caféverde' }], [{ tag: '' }], [{ tag: 5 }], [null], [{ tag: 'caféverde', box: 4 }]]) assert.equal(checkGroup('notwin', bad).ok, false, JSON.stringify(bad)?.slice(0, 60))
  assert.equal(checkGroup('typo', [{ tag: 'caféverde' }]).ok, false)
})
test('only the accents may differ, in the row’s box and in the check (rule 21)', () => {
  assert.deepEqual([['Café Verde', 'Cafe Verde'], ['Café Verde', 'café verde'], ['Café Verde', 'Cafe Verdi'], ['Café Verde', 'CafeVerde'], ['Cafe', 'Café'], ['Åsgate', 'Asgate']].map(([a, b]) => onlyAccentsDiffer(a, b)), [true, false, false, false, true, true])
  assert.deepEqual(groupAdd('Louvre, Grèce', 'Louvre, Grèce, Louvre, Grece', 'notwin'), { add: 'Louvre, Grece' }, 'a tag with a comma in its own name')
  put(CAFE, ['1'])
  const c = ok(checkGroup('notwin', [{ tag: 'caféverde' }]))
  assert.equal(typeInGroup(c.id, 'caféverde', 'Green Cafe').ok, false)
  assert.deepEqual(typeInGroup(c.id, 'caféverde', '  Cafe  verde '), { ok: true, line: { tag: 'caféverde', keep: CAFE, add: 'Cafe verde', offered: 'Cafe Verde', on: [0] } })
  assert.equal(typeInGroup(c.id + 1, 'caféverde', 'Cafe Verde').ok, false)
})
test('1,000 photos fit in one edit; a row that would go past is left out whole and named (rule 24)', () => {
  const ids = (from: number, n: number): string[] => Array.from({ length: n }, (_, i) => String(from + i))
  put(CAFE, ids(1, 600)); put(PORT, ids(601, 400)); put('Señor Pier', ids(2000, 1)); put('Côte Bleue', ids(3000, 1001))
  const c = ok(checkGroup('notwin', [{ tag: 'caféverde' }, { tag: 'fêteduport' }, { tag: 'señorpier' }, { tag: 'côtebleue' }]))
  assert.equal(groupPhotos(c.lines), 1000)
  assert.deepEqual(c.left.map(l => [l.name, l.why]), [['Señor Pier', 'One edit can change 1,000 photos at most. Fix this one afterward.'], ['Côte Bleue', 'It’s on more than 1,000 photos. Fix it on its own row.']])
})
test('Fix starts what was on the screen or nothing: the check, the tags left out, both counts and each spelling (rule 22)', () => {
  idle(); registerTagEngine(() => ed(side({})), () => null)
  put(CAFE, ['1', '2']); put(PORT, ['2', '3'])
  const open = (): GroupCheck => ok(checkGroup('notwin', [{ tag: 'caféverde' }, { tag: 'fêteduport' }]))
  let c = open()
  const both = ['Cafe Verde', 'Fete du Port']
  for (const [id, out, tags, photos, adds] of [[c.id + 1, [], 2, 3, both], [c.id, [], 1, 3, both], [c.id, [], 2, 4, both], [c.id, ['other'], 2, 3, both], [c.id, [], 2, 3, ['Cafe Verde', 'Fete Du Port']], [c.id, ['caféverde', 'fêteduport'], 0, 0, []], [c.id, 'all', 2, 3, both]] as const) assert.equal(startChecked(id, out, tags, photos, adds).ok, false)
  assert.equal(getDb()!.prepare('SELECT COUNT(*) FROM edit_line').pluck().get(), 0)
  auditSet({ tag: 'fêteduport', category: 'notwin', status: 'fine' })
  assert.equal(stillFine('fêteduport', 'notwin'), true)
  assert.equal(startChecked(c.id, [], 2, 3, both).ok, false, 'one was marked as fine since')
  c = open()
  assert.deepEqual(c.left.map(l => l.why), ['It’s no longer in this list.'])
})

// ── The edit ──
test('one pass over the photos: each gets the plain spellings it lacks in one add, and its whole list is never saved (rules 25 and 26)', async () => {
  const photos: Rows = { 1: ['Harbor', CAFE], 2: [CAFE, PORT, 'x'], 3: [PORT, 'Fete du Port'], 4: ['Harbor'] }, f = side(photos)
  const run = begun([pair(CAFE, 'Cafe Verde', ['1', '2', '4']), pair(PORT, 'Fete du Port', ['2', '3'])])
  await ed(f).run(run)
  assert.deepEqual(f.calls, ['add 1: Cafe Verde', 'add 2: Cafe Verde + Fete du Port'])
  assert.deepEqual(photos[2], [CAFE, PORT, 'x', 'Cafe Verde', 'Fete du Port'])
  assert.equal(states(run), 'changed changed skipped skipped')
  assert.equal(addsOnly(dbStore.getRun(run)!), true)
  const p = latestProgress(run)!
  assert.deepEqual([p.kind, p.adds, p.label, p.notCarried], ['group', true, 'Café Verde and 1 more tag', 1])
  assert.deepEqual(p.savedTags, [PORT], 'the first tag’s row still has a photo to look at')
})
test('73, 74 and 75 tags: both new ones have to fit, or the photo is left alone whole (rule 27)', async () => {
  const full = (n: number): string[] => [CAFE, PORT, ...Array.from({ length: n - 2 }, (_, i) => (i < 3 ? `m:x=${i}` : `t${i}`))]
  const photos: Rows = { 73: full(73), 74: full(74), 75: full(75) }, f = side(photos)
  const run = begun([pair(CAFE, 'Cafe Verde', ['73', '74', '75']), pair(PORT, 'Fete du Port', ['73', '74', '75'])])
  await ed(f).run(run)
  assert.equal(states(run), 'changed toomany toomany'); assert.deepEqual(f.calls, ['add 73: Cafe Verde + Fete du Port']); assert.equal(photos[74].length, 74)
})
test('a plain tag someone else added is already there, so nothing is added; an accented one of theirs stays theirs', async () => {
  const photos: Rows = { 1: [CAFE, 'Cafe Verde'], 2: [CAFE] }, f = side(photos)
  f.theirs.add('1|Cafe Verde')
  const run = begun([pair(CAFE, 'Cafe Verde', ['1', '2'])])
  await ed(f).run(run)
  assert.deepEqual(f.calls, ['add 2: Cafe Verde'])
})

// ── Undo ──
const three = (): [Rows, Side, number] => { const photos: Rows = { 1: [CAFE, PORT], 2: [CAFE], 3: [PORT, 'x'] }; return [photos, side(photos), begun([pair(CAFE, 'Cafe Verde', ['1', '2']), pair(PORT, 'Fete du Port', ['1', '3'])])] }
test('three accented versions of one name on a photo get their plain spelling once', async () => {
  const names = ['Café Fête', 'Cafe Fête', 'Café Fete'], photos: Rows = { 1: [...names] }, f = side(photos)
  await ed(f).run(begun(names.map(n => pair(n, 'Cafe Fete', ['1'])))); assert.deepEqual([f.calls, photos[1]], [['add 1: Cafe Fete'], [...names, 'Cafe Fete']])
})
test('a guess is shown before its box is checked, and typing the same tag again says so (Tess, 3.45)', () => {
  assert.match(readFileSync('src/renderer/components/TagGroupCard.tsx', 'utf8'), /guess \? <span style=\{check\.hint\}>\{l\.keep\} \+ \{l\.add\}/)
  assert.deepEqual(groupTyped('Café Verde', ' Café Verde '), { why: 'That’s the tag it already has. Type it with other accents.' })
})
test('Undo takes off only what the group put on, one tag at a time, and leaves the rest of each photo as it is (rule 29)', async () => {
  const [photos, f, run] = three()
  photos[3].push('Fete du Port')   // it had the plain one already
  await ed(f).run(run); photos[2].push('Sunset'); f.calls = []
  await ed(f).undo(run)
  assert.deepEqual(photos, { 1: [CAFE, PORT], 2: [CAFE, 'Sunset'], 3: [PORT, 'x', 'Fete du Port'] })
  assert.deepEqual(f.calls, ['off 1: Cafe Verde', 'off 1: Fete du Port', 'off 2: Cafe Verde'])
})
test('Undo leaves a photo alone when the tag it was put beside is gone, or a later edit changed it (rules 29 and 30)', async () => {
  const [photos, f, run] = three()
  await ed(f).run(run)
  photos[2] = ['Cafe Verde']   // the accented one was taken off on Flickr: this is the only one left
  const later = dbStore.createRun(['Fete du Port'], ['Port Party'], ['3']); await ed(f).run(later); f.calls = []
  await ed(f).undo(run)
  assert.deepEqual(photos[2], ['Cafe Verde']); assert.ok(photos[3].includes('Port Party')); assert.deepEqual(photos[1], [CAFE, PORT])
  assert.equal(getDb()!.prepare('SELECT COUNT(*) FROM tag_edit_row WHERE run_id = ? AND note = ?').pluck().get(run, LEFT_SINCE_NOTE), 2)
  assert.equal(latestProgress(run)!.leftSince, 2)
})
test('a photo cut off while its new tag went on keeps it when the tag it was put beside is gone since (#775, Vera, built review M2)', async () => {
  const photos: Rows = { 1: [CAFE] }, f = side(photos), run = begun([pair(CAFE, 'Cafe Verde', ['1'])])
  f.addTags = async (id, tags) => { photos[id].push(...tags); throw new StopEdit('Flickr said to slow down') }
  await ed(f).run(run); assert.deepEqual([photos[1], states(run)], [[CAFE, 'Cafe Verde'], 'writing'])
  photos[1] = ['Cafe Verde']; await ed(f).undo(run)
  assert.deepEqual([photos[1], states(run), latestProgress(run)!.leftSince], [['Cafe Verde'], 'changed', 1])
})
test('after a restore the group’s list is gone, and Undo works from what each photo had before and after (rule 32)', async () => {
  const [photos, f, run] = three()
  await ed(f).run(run)
  getDb()!.prepare('DELETE FROM tag_edit_pair').run()
  assert.equal(latestProgress(run)!.label, 'Café Verde and 1 more tag')
  photos[2] = ['Cafe Verde']; await ed(f).undo(run)
  assert.deepEqual(photos, { 1: [CAFE, PORT], 2: ['Cafe Verde'], 3: [PORT, 'x'] })
})

// ── In the queue ──
test('a group waits with its own list, starts as it was approved, and an older FlickrFetch would find nothing to do (rules 23 and 28)', () => {
  idle()
  let unfinished = [1]
  registerTagEngine(() => ed(side({})), () => null)
  put('Harbro', ['8']); put(CAFE, ['1', '2']); put(PORT, ['2'])
  const held = dbStore.createRun(['Harbro'], ['Harbor'], ['8']); unfinished = [held]
  const id = waits([pair(CAFE, 'Cafe Verde', ['1', '2', '77']), pair(PORT, 'Fete du Port', ['2'])])
  const ask = JSON.parse(line.lineRow(id)!.ask_json) as { from: string[]; to: string[]; group?: boolean }
  assert.deepEqual(ask, { from: [], to: [], group: true })
  assert.deepEqual(photosFor({ from: [], to: [] }).hasOwnProperty('message'), true, 'an empty list is never the whole library')
  assert.equal(photosFor({ from: [], to: [], group: true }).hasOwnProperty('message'), true)
  const item = line.lineStatus().waiting[0]
  assert.deepEqual([item.name, item.photos, item.tagKind, item.from], ['Café Verde and 1 more tag', 3, 'group', [CAFE, PORT]])
  assert.match(editInWay('caféverde'), /queue|waiting/i)
  assert.deepEqual([...tagsBusy()].sort(), ['caféverde', 'fêteduport', 'harbro'])
  assert.equal(tagsInLine(line.lineStatus()).edits.get('caféverde'), 'queued')
  assert.equal(unfinished.length, 1)
})
test('marking one row as fine takes only that tag out of a group, waiting or paused (rule 23)', async () => {
  idle(); registerTagEngine(() => ed(side({})), () => null)
  dbStore.createRun(['Harbro'], ['Harbor'], ['8'])
  const id = waits([pair(CAFE, 'Cafe Verde', ['1', '2']), pair(PORT, 'Fete du Port', ['2', '3'])])
  const fine = (keep: string): void => markedFine([{ name: clean(keep), display: keep, to: [keep], adds: false, mark: { tag: clean(keep), category: 'notwin' } }])
  fine(CAFE)
  assert.deepEqual([line.lineRow(id)!.state, line.lineRow(id)!.photos, line.lineStatus().waiting[0].name], ['waiting', 2, 'Fête du Port → Fête du Port, Fete du Port'])
  fine(PORT)
  assert.deepEqual([line.lineRow(id)!.state, line.lineRow(id)!.message], ['dropped', 'You marked “Fête du Port” as fine, so nothing was changed.'])
  // Paused halfway: photos it hasn't reached don't get it
  const photos: Rows = { 1: [CAFE], 2: [CAFE, PORT], 3: [PORT] }, f = side(photos), run = begun([pair(CAFE, 'Cafe Verde', ['1', '2']), pair(PORT, 'Fete du Port', ['2', '3'])])
  fine(CAFE); await ed(f).run(run)
  assert.deepEqual(f.calls, ['add 2: Fete du Port', 'add 3: Fete du Port'])
})
test('a tag marked as fine doesn’t come back with an edit taken off the queue a moment ago (rule 23, Vera, built review S2)', () => {
  idle(); registerTagEngine(() => ed(side({})), () => null)
  put('Harbro', ['8']); put(CAFE, ['1']); dbStore.createRun(['Harbro'], ['Harbor'], ['8'])
  const fine = (keep: string, to = [keep], adds = false): void => markedFine([{ name: clean(keep), display: keep, to, adds, mark: { tag: clean(keep), category: 'notwin' } }])
  const group = waits([pair(CAFE, 'Cafe Verde', ['1']), pair(PORT, 'Fete du Port', ['2'])])
  line.removeEdit(group); fine(CAFE); assert.equal(line.takeBackEdit(group).ok, true)
  assert.deepEqual([line.lineStatus().waiting[0].name, line.lineStatus().waiting[0].photos], ['Fête du Port → Fête du Port, Fete du Port', 1])
  line.removeEdit(group); fine(PORT)
  assert.deepEqual([line.takeBackEdit(group).ok, line.lineStatus().waiting.length, line.lineStatus().dropped.length], [false, 0, 0], 'nothing is left of it, and it was taken off anyway, so nothing is said')
  const one = startOrQueue({ from: [CAFE], to: [CAFE, 'Cafe Verde'] }) as unknown as { queued: number }
  line.removeEdit(one.queued); fine(CAFE, [CAFE, 'Cafe Verde']); assert.equal(line.takeBackEdit(one.queued).ok, false)
})
test('a group taken off the queue leaves nothing behind when the app closes at once (Vera, built review H2)', () => {
  idle(); registerTagEngine(() => ed(side({})), () => null)
  dbStore.createRun(['Harbro'], ['Harbor'], ['8'])
  const gone = waits([pair(CAFE, 'Cafe Verde', ['1'])]), stays = waits([pair(PORT, 'Fete du Port', ['2'])]), run = begun([pair('Señor Pier', 'Senor Pier', ['3'])])
  line.removeEdit(gone); line.moveOver(getDb()!)   // what opening the library again does
  assert.deepEqual(getDb()!.prepare('SELECT line_id FROM tag_edit_pair ORDER BY line_id').pluck().all(), [stays, 1000 + run])
})
test('the same tag isn’t put in two edits: rows in the queue are left out of a check', () => {
  idle(); registerTagEngine(() => ed(side({})), () => null)
  put('Harbro', ['8']); put(CAFE, ['1']); put(PORT, ['2'])
  dbStore.createRun(['Harbro'], ['Harbor'], ['8'])
  assert.equal(startOrQueue({ from: [CAFE], to: [CAFE, 'Cafe Verde'] }).ok, true)
  const c = ok(checkGroup('notwin', [{ tag: 'caféverde' }, { tag: 'fêteduport' }]))
  assert.deepEqual([c.lines.map(l => l.keep), c.left.map(l => l.why)], [[PORT], ['It’s already in the queue.']])
})

// ── What it says ──
const P = (x: Partial<TagEditProgress>): TagEditProgress => ({ runId: 1, state: 'done', message: '', total: 6, done: 6, changed: 5, skipped: 0, tooMany: 1, failed: 0, undone: 0, othersTags: 0, from: [CAFE, PORT], to: [CAFE, PORT, 'Cafe Verde', 'Fete du Port'], kind: 'group', adds: true, ...x })
test('an edit that only adds says it adds, and its Undo takes the new tags off', () => {
  const d = (x: Partial<TagEditProgress>, back = false): LineDone => ({ id: 1, kind: 'tags', ref: 1, back, name: 'x', tags: P(x) })
  assert.equal(lineVerb({ kind: 'tags', back: false, tags: P({}) }), 'Adding tags'); assert.equal(lineVerb({ kind: 'tags', back: true, tags: P({}) }), 'Taking tags off')
  assert.equal(doneLine(d({ state: 'undone', undone: 5, changed: 0, tooMany: 0 }, true)).main, 'New tags taken off 5 photos')
  assert.equal(doneLine(d({ state: 'undone', undone: 1, changed: 0, tooMany: 0, from: [CAFE], to: [CAFE, 'Cafe Verde'] }, true)).main, 'New tag taken off 1 photo')
  assert.equal(finishLines(P({ state: 'undone', undone: 5, changed: 0, tooMany: 0 }))[0], 'Undone. The new tags are off 5 photos.')
  assert.equal(editLabel({ from: [CAFE], to: [CAFE, 'Cafe Verde'], kind: 'group' }), 'Café Verde → Café Verde, Cafe Verde')
})
test('each row says Saved for its own tag, even when another tag’s photo was left alone (Clara)', () => {
  const l = { ...line.lineStatus(), finished: [{ id: 1, kind: 'tags' as const, ref: 1, back: false, name: 'x', tags: P({ savedTags: [PORT] }) }] }
  const { edits } = tagsInLine(l, new Map())
  assert.deepEqual([edits.get('fêteduport'), edits.get('caféverde')], ['saved', undefined])
})

// ── Which plain tags are listed (#761), and what counts as fixed (#770) ──
test('a plain tag is listed only when your accented spelling is used three times as often, never when the accented tag is there already (#761)', () => {
  const ids = (from: number, n: number): string[] => Array.from({ length: n }, (_, i) => String(from + i))
  for (const t of ['Café Noir', 'Café Rouge', 'Café Jaune']) put(t, ids(1, 3))
  put('Cafe Vert', ids(20, 2))                                                                  // café in three of your tags, cafe in one: listed
  for (const t of ['Fête Bleue', 'Fête Noire']) put(t, ids(30, 2))
  put('Fete Rose', ids(40, 1))                                                                  // fête in two, fete in one: not enough
  put('Cafe Noir', ids(1, 3))                                                                    // a plain copy beside its accented tag: neither listed nor counted
  const rows = auditList({ category: 'noaccent', status: 'open', offset: 0, limit: 50 }).rows
  assert.deepEqual(rows.map(r => [r.display, r.replacement]), [['Cafe Vert', 'Cafe Vert, Café Vert']])
})
test('a group counts as a fix once per tag, only from photos seen with both, and not once it’s undone (#770, rule 33)', async () => {
  const d = getDb()!, names = (...n: string[]): Set<string> => new Set(n), flag = (tag: string, category: string, suggested: string) => ({ tag, category, display: tag, suggested, count: 1 }) as never
  ensureCorrectionTables(d)
  const used = (): unknown[] => d.prepare('SELECT tag_name, used, source FROM tag_correction ORDER BY id').raw().all()
  noteCorrections(d, [flag('cafevert', 'noaccent', 'Café Vert'), flag('feterose', 'noaccent', 'Fête Rose')], names('cafevert', 'feterose'), 'k', [], Date.now())
  const run = begun([{ ...pair('Cafe Vert', 'Café Vert', ['1']), category: 'noaccent' }, { ...pair('Fete Rose', 'Fête Rose', ['2']), category: 'noaccent' }])
  await ed(side({ 1: ['Cafe Vert'], 2: ['x'] })).run(run)
  noteCorrections(d, [flag('feterose', 'noaccent', 'Fête Rose')], names('cafevert', 'cafévert', 'feterose'), 'k', [], Date.now() + 5, new Map([['cafevert', 'Café Vert']]))
  assert.deepEqual(used(), [['cafevert', 'Cafe Vert, Café Vert', 'edit run']])
  noteCorrections(d, [], names('cafevert', 'feterose'), 'other rules', [], Date.now() + 9)
  assert.equal(used().length, 1, 'a rule that changed isn’t a fix')
  assert.equal(undoWhy(run), '')
})

test('both checks say Select all in words, on a line of its own, and Go back returns the keyboard (3.45 UAT)', () => {
  for (const f of ['TagGroupCard', 'TitleFixes']) {
    const src = readFileSync(`src/renderer/components/${f}.tsx`, 'utf8')
    assert.match(src, /lines\.length > 1 && <SelectAll /); assert.match(src, /lineHead \}\}><span \/><span>On Flickr now/); assert.match(src, /\[askClose, setAskClose\] = useAskClose\(\)/)
    assert.match(src, /on(?:\.length)? \? `Check the changes: \$\{(?:tagsWord|titlesWord)\(on(?:\.length)?\)\}/, 'the heading counts the checked ones, as the button does')
    assert.match(src, /'Fix (?:tags|titles)'/)
    assert.match(src, /onKeyDown=\{onceOnly\} onClick=\{\(\) => void start\(\)\}/, 'Enter still held from Go back doesn’t press Fix')
  }
  assert.match(renderToStaticMarkup(createElement(SelectAll, { on: false, some: true, words: '3 tags', onChange: () => undefined })), /^<label[^>]*><input type="checkbox"[^>]*aria-label="Select all 3 tags"[^>]*\/>Select all 3 tags<\/label>$/)
})
