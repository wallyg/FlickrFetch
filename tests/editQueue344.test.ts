import test, { beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openDatabase, getDb } from '../src/main/database'
import { libraryTables, addPhotos, addTag, memoryDb } from './helpers'
import * as line from '../src/main/editLine'
import { registerEngine, type LineEngine, type LineRow } from '../src/main/editLine'
import { createBatch, ensureTitleBatchTables, joinTitles, leftOf, planLines, registerTitleEngine, titlesAhead, titlesInLine } from '../src/main/titleBatch'
import { dbStore, editInWay, markedFine, queuedEdit, registerTagEngine, startOrQueue, ensureTagEditTables, laterWhy } from '../src/main/tagEdit'
import { LookNo } from '../src/main/flickrSaid'
import { TagEditor, SaidNo, THREE_LOST, AGAIN_NOTE, StopEdit, type EditFlickr, type EditableTag } from '../src/main/tagEditRun'
import { acceptTitleWord, ensureTitleSpellingTables } from '../src/main/titleSpelling'
import { ensureTidyTables, setTidyFine } from '../src/main/titleTidy'
import { restoreTables } from '../src/main/backup'
import { aheadLine, doneLine, inQueue, linePill, pillLine, quitWords, sizeLine, undoGone, undoWaits, upToLine, NO_LINE, REMOVED_MS, type EditLine, type LineDone, type LineKind } from '../src/shared/editLine'
import { RESTORED } from '../src/shared/tagEdit'
import type { TagEditProgress } from '../src/shared/types'
import { renderToStaticMarkup } from 'react-dom/server'
import { FixAllButton } from '../src/renderer/components/TitleFixes'
import React from 'react'
import EditFacts, { editDetails } from '../src/renderer/components/EditFacts'
import { forgetSaved, keepSaved, samePress, tagsInLine } from '../src/renderer/ui/editLine'

// One queue for every fix of titles and tags (#765, 3.44). The rules are Vera's (docs/reviews/security-3.44-start.md). Every title and tag is made up.

const ME = '1@N01'
let account = 0
let editing = true
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 })
const tick = (ms = 1000): void => mock.timers.tick(ms)

// ── Two pretend engines, so the order can be followed without Flickr ──
interface Fake extends LineEngine { why?: string; log: string[]; state: Map<number, string>; back: Set<number>; next: number; end(over?: boolean, updating?: boolean): void; drops: Map<number, string>; busy: number | null }
function fake(kind: LineKind): Fake {
  const f: Fake = {
    log: [], state: new Map(), back: new Set(), next: kind === 'titles' ? 1 : 1, drops: new Map(), busy: null,
    working: () => f.busy, unfinished: () => [...f.state].filter(([, s]) => s === 'paused').map(([id]) => id).sort((a, b) => b - a),
    begin: (r: LineRow) => { if (f.drops.has(r.id)) return { drop: f.drops.get(r.id)! }; return { ref: r.back ? r.ref as number : f.next++ } },
    go: (ref, back) => { f.busy = ref; f.state.set(ref, 'going'); if (back) f.back.add(ref); f.log.push(`${back ? 'undo ' : ''}${kind} ${ref}`) },
    goesBack: ref => f.back.has(ref), turnBack: ref => { f.back.add(ref) }, pause: () => { f.log.push('pause') }, stop: () => { f.log.push('stop') },
    resumeWhy: () => f.why ?? '', finish: ref => { f.state.set(ref, 'done'); return '' }, undoWhy: () => '', undoCount: () => 5,
    progress: () => ({ tags: { runId: 1, state: 'done', message: '', total: 5, done: 5, changed: 5, skipped: 0, tooMany: 0, failed: 0, undone: 0 } }),
    item: r => ({ name: `${kind} ${r.id}` }), seen: () => undefined,
    end: (over = true, updating = false) => { const ref = f.busy as number; f.busy = null; f.state.set(ref, over ? 'done' : 'paused'); line.editEnded({ kind, ref, over, updating }) }
  }
  registerEngine(kind, f)
  return f
}
let T: Fake, G: Fake   // titles, tags
const join = (kind: LineKind, photos = 20, may = 0): line.Joined => line.joinLine({ kind, photos, may, ask: kind === 'tags' ? '{"from":["a"],"to":["b"]}' : '' })
const S = (): EditLine => line.lineStatus()
const states = (): string => (getDb()!.prepare('SELECT state FROM edit_line ORDER BY id').all() as { state: string }[]).map(r => r.state).join(' ')

beforeEach(() => {
  mock.timers.tick(200_000)   // whatever the test before left waiting
  openDatabase(`queue344-${process.pid}-${account++}@N00`)
  libraryTables(getDb()!)
  getDb()!.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  editing = true
  line.editingCheck(() => { if (!editing) throw new Error('Editing is off.') })
  T = fake('titles'); G = fake('tags')
  line.lineStays()
})

test('titles and tags wait in one line, first pressed, first done, one at a time (rule 1)', () => {
  const a = join('titles'), b = join('tags'), c = join('titles')
  assert.deepEqual([a.ahead, b.ahead, c.ahead], [0, 1, 2])
  assert.deepEqual(T.log, ['titles 1']); assert.deepEqual(G.log, [])
  assert.deepEqual(S().waiting.map(w => w.id), [b.id, c.id])
  T.end(); assert.deepEqual(G.log, [], 'a moment between two edits'); assert.equal(S().soon, true)
  tick(); assert.deepEqual(G.log, ['tags 1'])
  G.end(); tick(); assert.deepEqual(T.log, ['titles 1', 'titles 2'])
  T.end(); tick()
  assert.equal(S().now, null); assert.equal(S().finished.length, 3)
  line.seenLine(); assert.equal(S().finished.length, 0)
})

test('the next edit waits for the library update after the one before, or a minute and a half without one (rule 16)', () => {
  G.needsUpdate = () => true   // a whole-tag edit; the others start at once (#797)
  join('tags'); join('tags')
  G.end(true, true); tick(5000)
  assert.equal(G.log.length, 1)
  line.updateFinished(Date.now() - 60_000); tick(); assert.equal(G.log.length, 1, 'an update that began before the edit ended doesn’t count')
  line.updateFinished(Date.now()); tick(); assert.equal(G.log.length, 2)
  join('tags'); G.end(true, true); tick(89_000); assert.equal(G.log.length, 2); tick(2000); assert.equal(G.log.length, 3)
})

test('Pause holds the whole line, whenever it is pressed: during an edit, on its last photo, or between two (rule 8)', () => {
  join('titles'); join('tags'); join('tags')
  line.pauseLine(); assert.deepEqual(T.log, ['titles 1', 'pause'])
  T.end()   // Pause landed on the last photo, so it finished
  tick(5000); assert.deepEqual(G.log, [], 'the next one still waits'); assert.equal(S().held, true); assert.equal(S().why, '')
  assert.deepEqual(line.resumeLine(null), { ok: true }); assert.deepEqual(G.log, ['tags 1'])
  G.end(); line.pauseLine(); tick(5000)
  assert.equal(G.log.length, 1); assert.equal(S().held, true)
  assert.deepEqual(line.resumeLine(null), { ok: true }); assert.equal(G.log.length, 2)
})

test('any edit that isn’t finished holds the line, titles and tags alike, not only the newest; Finish here lets the rest go on (rules 9 and 10)', () => {
  const a = join('titles'); join('tags')
  T.end(false); tick(5000)
  assert.deepEqual(G.log, []); assert.equal(S().now?.going, false); assert.equal(S().held, true)
  assert.equal(line.finishEdit(a.id).ok, true); tick(); assert.deepEqual(G.log, ['tags 1'])
  // One left halfway by an earlier version, with a newer one done since
  G.state.set(7, 'paused'); G.state.set(9, 'done')
  G.end(); join('titles'); tick(5000)
  assert.equal(S().now?.ref, 7); assert.equal(T.log.length, 1, 'it still holds')
  line.resumeLine(S().now!.id); assert.equal(G.log.at(-1), 'tags 7')
})

test('Stop ends the edit and the next one starts; a press about an edit that has moved on does nothing', () => {
  const a = join('tags'); join('tags')
  assert.equal(line.stopEdit(a.id + 1).ok, false); assert.equal(line.stopEdit(a.id).ok, true); assert.equal(G.log.at(-1), 'stop')
  G.end(); tick(); assert.equal(G.log.at(-1), 'tags 2')
  assert.equal(line.stopEdit(a.id).ok, false); assert.equal(line.finishEdit(a.id).ok, false); assert.equal(line.resumeLine(a.id).ok, false)
})

test('after a quit or a sign-out nothing starts by itself, and one press goes on (rule 14)', () => {
  const who = `queue344-again-${process.pid}@N00`
  openDatabase(who); libraryTables(getDb()!); T = fake('titles'); G = fake('tags')
  join('titles'); join('tags'); join('tags')
  T.state.set(1, 'paused'); T.busy = null
  openDatabase(who)
  tick(100_000); assert.deepEqual(G.log, []); assert.equal(S().why, 'closed')
  T.state.set(1, 'done')
  line.next(); tick(100_000); assert.deepEqual(G.log, [], 'not even with nothing halfway'); assert.equal(pillLine(linePill(S())), 'Paused · 2 queued')
  line.resumeLine(null); assert.deepEqual(G.log, ['tags 1'])
})

test('while signing out, quitting or restoring nothing starts, whatever ends or is pressed (rule 13)', () => {
  join('tags'); join('tags')
  line.lineLeaving()
  G.end(); tick(100_000); assert.equal(G.log.length, 1)
  assert.equal(line.resumeLine(null).ok, false); assert.notEqual(line.whyNot(), '')
  line.lineStays(); line.resumeLine(null); assert.equal(G.log.length, 2)
})

test('editing turned off holds the line and says so; turning it on waits for one press (rule 14, Clara 5)', () => {
  join('tags'); join('tags')
  editing = false; G.end(); tick(5000)
  assert.equal(G.log.length, 1); assert.equal(S().why, 'off'); assert.equal(pillLine(linePill(S())), 'Editing is off · 1 queued')
  assert.deepEqual(line.resumeLine(null), { ok: false, message: 'Editing is off.' })
  editing = true; line.next(); assert.equal(G.log.length, 1)
  line.resumeLine(null); assert.equal(G.log.length, 2)
})

test('a change to one photo goes next, beside a fix of titles or while one is paused, but never beside another tag edit (rule 17)', () => {
  join('titles'); join('tags')
  const one = join('tags', 1)
  assert.equal(one.ref, 1, 'started right away'); assert.equal(T.busy, 1)
  const two = join('tags', 1); assert.equal(two.ref, undefined); assert.equal(two.ahead, 1)
  assert.equal(S().now?.kind, 'titles', 'the box stays with the titles')
  G.end(); tick(); assert.deepEqual(G.log, ['tags 1', 'tags 2'])
  G.end(); T.end(false); tick(); assert.equal(G.log.length, 2, 'the long one waits behind the pause')
  assert.equal(join('tags', 1).ref, 3)
  G.end(false); assert.equal(join('tags', 1).ref, undefined, 'a tag edit that isn’t finished holds one photo too')
})

test('Undo goes next: after the edit that’s going, before the ones that wait, and never twice (rule 18)', () => {
  const a = join('tags'); G.end(); tick()
  join('titles'); join('tags')
  assert.equal(line.undoEdit('tags', 1).ok, true); assert.equal(line.undoEdit('tags', 1).ok, true)
  assert.deepEqual(S().waiting.map(w => w.back), [true, false])
  assert.equal(S().finished.find(d => d.id === a.id)?.undoing, 'queued')
  assert.equal(line.undoEdit('titles', 1).ok, false, 'not the one that’s going')
  T.end(); tick(); assert.equal(G.log.at(-1), 'undo tags 1'); assert.equal(S().now?.back, true)
  assert.equal(S().finished.find(d => d.id === a.id)?.undoing, 'going')
  G.end(); tick(); assert.equal(G.log.at(-1), 'tags 2')
  const done = S().finished.filter(d => d.kind === 'tags')
  assert.deepEqual(done.map(d => d.back), [true], 'the Undo takes the place of what it put back')
})

test('Undo of the paused edit starts at once, and an Undo that pauses goes on putting back (rules 9 and 18)', () => {
  join('titles'); join('tags'); T.end(false); tick()
  assert.equal(line.undoEdit('titles', 1).ok, true); assert.equal(T.log.at(-1), 'undo titles 1')
  T.end(false); tick(5000); assert.deepEqual(G.log, [])
  line.resumeLine(S().now!.id); assert.equal(T.log.at(-1), 'undo titles 1'); T.end(); tick(); assert.deepEqual(G.log, ['tags 1'])
})

test('one that can’t start is set aside with its reason, and doesn’t hold up the others (rule 10)', () => {
  join('titles'); const b = join('tags'); join('tags')
  G.drops.set(b.id, 'Now it’s 312.')
  T.end(); tick(); assert.deepEqual(G.log, ['tags 1'])
  assert.deepEqual(S().dropped.map(d => d.message), ['Now it’s 312.'])
  assert.match(pillLine(linePill(S())), / · 1 couldn’t start$/)
  line.removeEdit(b.id); assert.equal(S().dropped.length, 0)
})

test('Remove can be taken back for a few seconds, in the same place (#678)', () => {
  join('titles'); const b = join('tags'), c = join('tags')
  line.removeEdit(b.id)
  assert.deepEqual(S().waiting.map(w => [w.id, !!w.removed]), [[b.id, true], [c.id, false]]); assert.equal(inQueue(S()).length, 1)
  assert.equal(line.takeBackEdit(b.id).ok, true); assert.deepEqual(inQueue(S()).map(w => w.id), [b.id, c.id])
  line.removeEdit(b.id); T.end(); tick(); assert.equal(G.log.length, 1); G.end(); tick(REMOVED_MS)
  assert.equal(line.takeBackEdit(b.id).ok, false); assert.equal(states(), 'started removed started')
})

test('waiting tag edits from 3.43 move over once, and wait for Resume (rule 19)', () => {
  openDatabase(`queue344-old-${process.pid}@N00`)
  const d = getDb()!; libraryTables(d)
  d.exec("CREATE TABLE tag_edit_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, ask_json TEXT NOT NULL, state TEXT NOT NULL, photos INTEGER, run_id INTEGER, message TEXT NOT NULL DEFAULT ''); INSERT INTO tag_edit_queue (created, ask_json, state, photos) VALUES (1, '{\"from\":[\"a\"],\"to\":[\"b\"]}', 'waiting', 9), (2, '{}', 'started', 1), (3, '{\"from\":[\"c\"],\"to\":[]}', 'waiting', 4)")
  assert.deepEqual(S().waiting.map(w => w.photos), [9, 4])
  tick(100_000); assert.deepEqual(G.log, []); assert.equal(S().held, true)
  assert.equal((d.prepare("SELECT COUNT(*) AS n FROM tag_edit_queue WHERE state = 'waiting'").get() as { n: number }).n, 0, 'an older version finds nothing to start twice')
  line.moveOver(d); assert.equal(S().waiting.length, 2)
})

// ── The real title engine ──
const titleLib = (titles: string[]): void => {
  registerTitleEngine(() => null); ensureTitleBatchTables(getDb()!); ensureTidyTables(getDb()!); ensureTitleSpellingTables(getDb()!)
  addPhotos(getDb()!, titles.map((title, i) => ({ id: `${i + 1}`, title })))
}
const fix = (id: string, before: string, after: string, ahead?: true) => ({ photoId: id, before, after, kinds: [], ...(ahead ? { ahead } : {}) })

test('a title fix saves its exact list when it joins, and a second fix is worked out from how the first will leave the title (rules 3 and 5, Clara 2)', () => {
  titleLib(['Harbro - Dsuk over the Pier', 'Harbro  Lights'])
  join('tags')   // a tag edit is going, so titles wait
  joinTitles([fix('1', 'Harbro - Dsuk over the Pier', 'Harbor - Dsuk over the Pier'), fix('2', 'Harbro  Lights', 'Harbor  Lights')], 'word:harbro')
  const d = getDb()!, ahead = titlesAhead(d)
  assert.equal(ahead.get('1'), 'Harbor - Dsuk over the Pier')
  const plan = planLines(d, ['2'], ahead)
  assert.deepEqual(plan.lines.map(l => [l.before, l.after, l.ahead]), [['Harbor  Lights', 'Harbor Lights', true]])
  assert.deepEqual(titlesInLine(), { 1: ['word:harbro'], 2: ['word:harbro'] })
  assert.equal(S().waiting[0].name, 'Harbro → Harbor'); assert.equal(sizeLine(S().waiting[0]), '2 titles')
  assert.equal(d.prepare('SELECT COUNT(*) AS n FROM title_batch').pluck().get(), 0, 'nothing waits in the old title table, which 3.43 couldn’t end (rule 19)')
  // Spacing that a fix ahead already takes care of isn't listed again
  joinTitles(plan.lines, 'spacing')
  assert.deepEqual([planLines(d, ['2'], titlesAhead(d)).lines.length, planLines(d, ['2'], titlesAhead(d)).queued], [0, 1])
})

test('marking the misspelling as right takes its waiting fix out of the line and says why (rule 4, Clara 7)', () => {
  titleLib(['Harbro at Night']); join('tags')
  joinTitles([fix('1', 'Harbro at Night', 'Harbor at Night')], 'word:Harbro')
  acceptTitleWord(getDb()!, 'harbro'); line.sweepLine()
  assert.equal(S().waiting.length, 0); assert.match(S().dropped[0].message ?? '', /^You marked “Harbro” as a correct spelling/)
})

test('titles whose spacing was marked as fine since are taken out when the turn comes; nothing is ever added (rule 4)', () => {
  titleLib(['Old Mill  Wheel', 'Old Mill  Pond']); join('tags')
  const d = getDb()!, plan = planLines(d, ['1', '2'])
  joinTitles(plan.lines, 'spacing')
  setTidyFine(d, '1', true)
  G.end(); tick()
  assert.deepEqual(d.prepare('SELECT photo_id FROM title_batch_row').pluck().all(), ['2'])
  assert.equal(S().now?.kind, 'titles')
})

test('a title left alone because the fix ahead didn’t change it says so (rule 5)', () => {
  const d = memoryDb(); ensureTitleBatchTables(d)
  addPhotos(d, [{ id: '1', title: 'Harbro  Lights' }])
  const id = createBatch(d, [fix('1', 'Harbor  Lights', 'Harbor Lights', true)])
  d.prepare("UPDATE title_batch_row SET state = 'changed'").run()
  assert.match(leftOf(d, id)[0].why, /^The edit ahead of it didn’t change this title/)
})

// ── The real tag engine ──
const tagLib = (): void => { registerTagEngine(() => null); ensureTagEditTables(); getDb()!.exec("INSERT INTO tag_indexed_photo SELECT value, 0, 1 FROM json_each('[\"1\",\"2\",\"3\",\"4\",\"5\"]')") }

test('a whole-tag edit may only grow by what the edits ahead bring in; past that it’s set aside (rule 7)', () => {
  tagLib(); join('titles')
  addTag(getDb()!, 'Harbro', ['1', '2']); const harbor = addTag(getDb()!, 'Harbor', ['3'])
  const a = startOrQueue({ from: ['Harbro'], to: ['Harbor'] }), b = startOrQueue({ from: ['Harbor'], to: ['Harbor', 'Pier'] })
  assert.ok(a.ok && b.ok && a.queued !== undefined && b.queued !== undefined)
  assert.deepEqual(S().waiting.map(w => [w.photos, w.upTo]), [[2, undefined], [1, 3]])
  assert.equal(sizeLine(S().waiting[1]), '1 photo'); assert.equal(upToLine(S().waiting[1]), 'May be up to 3 when it starts')
  assert.deepEqual(startOrQueue({ from: ['Harbro'], to: ['Harbor'] }), { ok: true, queued: a.queued, ahead: 0, already: true }, 'the same edit doesn’t join twice (rule 6)')
  assert.match(editInWay('harbro'), /queue/)
  line.removeEdit(a.queued!); tick(REMOVED_MS)
  for (const p of ['1', '2', '4', '5']) getDb()!.prepare('INSERT INTO tag_photo (photo_id, tag_id) VALUES (?, ?)').run(p, harbor)
  T.end(); tick()
  assert.deepEqual(queuedEdit(b.queued!)?.state, 'dropped')
  assert.equal(S().dropped[0].message, 'It was for 1 photo when you queued it. Now it’s 5. Find it in its list and start again.')
})

test('an Undo that later edits got in the way of is refused with the reason, when asked and when its turn comes (rule 18)', () => {
  tagLib()
  const run = dbStore.createRun(['a'], ['b'], ['1', '2']); for (const photoId of ['1', '2']) dbStore.saveRow(run, { photoId, status: 'changed', before: ['a'], after: ['b'] }); dbStore.setState(run, 'done')
  join('titles'); assert.equal(line.undoEdit('tags', run).ok, true); assert.equal(S().waiting[0].name, 'Undo a → b')
  const later = dbStore.createRun(['b'], ['c'], ['1', '2']); for (const photoId of ['1', '2']) dbStore.saveRow(later, { photoId, status: 'changed', before: ['b'], after: ['c'] }); dbStore.setState(later, 'done')
  assert.deepEqual(line.undoEdit('tags', run), { ok: false, message: laterWhy(2) })
  T.end(); tick(); assert.deepEqual(S().dropped.map(d => d.message), [laterWhy(2)])
})

test('a removal of someone else’s tag forgets the account once it starts, is removed or can’t start (Vera, 3.41 H2)', () => {
  tagLib(); line.lineStatus(); getDb()!.prepare('INSERT INTO edit_line (created, kind, state, place, ask_json, photos) VALUES (1, \'tags\', \'waiting\', 1, ?, 1)').run(JSON.stringify({ from: [], to: [], theirs: { by: '9@N09', items: [['1', 'pier']] } }))
  const id = S().waiting[0].id
  line.removeEdit(id); assert.match(getDb()!.prepare('SELECT ask_json FROM edit_line').pluck().get() as string, /9@N09/, 'it can still be taken back')
  tick(REMOVED_MS); assert.doesNotMatch(getDb()!.prepare('SELECT ask_json FROM edit_line').pluck().get() as string, /9@N09/)
})

test('a restore ends what wasn’t finished, so it can’t hold the line, and empties the queue (rules 9 and 15)', () => {
  tagLib(); join('titles')
  const d = getDb()!, run = dbStore.createRun(['a'], ['b'], ['1'])
  const cols = (d.prepare('PRAGMA table_info(tag_edit_run)').all() as { name: string }[]).map(c => c.name)
  const rows = [cols.map(c => (d.prepare('SELECT * FROM tag_edit_run WHERE id = ?').get(run) as Record<string, unknown>)[c])]
  restoreTables(d, { format: 'flickrfetch-backup', version: 1, account: { nsid: ME, username: '' }, tables: { tag_edit_run: { columns: cols, rows } } } as never, ME)
  const r = dbStore.getRun(run)
  assert.equal(r?.state, 'done'); assert.equal(d.prepare('SELECT message FROM tag_edit_run WHERE id = ?').pluck().get(run), RESTORED)
  assert.equal(d.prepare('SELECT COUNT(*) FROM edit_line').pluck().get(), 0)
})

// ── A tag edit that loses the connection, rests or is stopped ──
type Rows = Record<string, string[]>
const side = (photos: Rows, fails: (id: string, n: number) => boolean): EditFlickr & { sent: string[] } => {
  let n = 0
  const sent: string[] = []
  return { sent, async getTags(id) { if (fails(id, n++)) throw new Error('timeout'); return photos[id].map((raw): EditableTag => ({ raw, machine: false, author: ME })) }, async setTags(id, tags) { photos[id] = tags; sent.push(id) }, async addTags() { throw new Error('no') }, async removeTag() { throw new Error('no') } }
}
const editor = (f: EditFlickr, o: Partial<ConstructorParameters<typeof TagEditor>[2]> = {}): TagEditor => new TagEditor(dbStore, f, { ownerNsid: ME, paceMs: 0, sleep: async () => undefined, ...o })
const lib = (n: number): Rows => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${i + 1}`, ['Harbro']]))
const status = (run: number): string => (getDb()!.prepare('SELECT status FROM tag_edit_row WHERE run_id = ? ORDER BY seq').all(run) as { status: string }[]).map(r => r.status).join(' ')

test('three photos in a row without an answer pause a tag edit, and Resume tries them once more (#774, rule 11)', async () => {
  tagLib()
  let down = true
  const f = side(lib(6), () => down), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2', '3', '4', '5', '6'])
  await editor(f).run(run)
  assert.equal(dbStore.getRun(run)?.state, 'paused'); assert.equal(status(run), 'pending pending pending pending pending pending')
  assert.equal(getDb()!.prepare('SELECT message FROM tag_edit_run WHERE id = ?').pluck().get(run), THREE_LOST)
  await editor(f).run(run); assert.equal(status(run), 'failed failed failed pending pending pending', 'their second try'); assert.equal(dbStore.getRun(run)?.state, 'paused')
  assert.equal(AGAIN_NOTE.length > 0, true)
  down = false; await editor(f).run(run); assert.equal(dbStore.getRun(run)?.state, 'done'); assert.deepEqual(f.sent, ['4', '5', '6'])
})

test('one photo that can’t be read doesn’t pause it, and a photo left alone doesn’t count either way (rule 11)', async () => {
  tagLib()
  const f = side(lib(6), id => id === '2' || id === '4'), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2', '3', '4', '5', '6'])
  await editor(f).run(run); assert.equal(dbStore.getRun(run)?.state, 'done'); assert.equal(status(run), 'changed failed changed failed changed changed')
})

test('an Undo that loses the connection pauses too, and Resume finishes it (rules 9 and 11)', async () => {
  tagLib()
  let down = false
  const f = side(lib(5), () => down), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2', '3', '4', '5'])
  await editor(f).run(run); down = true
  await editor(f).undo(run); assert.equal(dbStore.getRun(run)?.state, 'stopped'); assert.match(status(run), /changed changed$/)
  down = false; await editor(f).undo(run); assert.equal(dbStore.getRun(run)?.state, 'undone'); assert.equal(status(run), 'undone undone undone undone undone')
})

test('a tag edit of several photos rests while Flickr’s hour is nearly used, and one photo doesn’t (rule 12)', async () => {
  tagLib()
  let looks = 0; const seen: boolean[] = []
  const f = side(lib(3), () => false), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2'])
  await editor(f, { shouldWait: () => ++looks < 4, onProgress: p => seen.push(!!p.resting) }).run(run)
  assert.equal(dbStore.getRun(run)?.state, 'done'); assert.ok(seen.includes(true)); assert.equal(seen.at(-1), false)
  const one = dbStore.createRun(['Harbro'], ['Harbor'], ['3']); looks = 0
  await editor(f, { shouldWait: () => { looks++; return true } }).run(one); assert.equal(looks, 0); assert.equal(dbStore.getRun(one)?.state, 'done')
})

test('Stop ends a tag edit with what’s done kept, and an Undo the same way; Undo still reaches it', async () => {
  tagLib()
  const f = side(lib(4), () => false), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2', '3', '4'])
  const e: TagEditor = editor(f, { onProgress: p => { if (p.changed === 2) e.stop() } })
  await e.run(run); assert.equal(dbStore.getRun(run)?.state, 'done'); assert.equal(status(run), 'changed changed dropped dropped')
  const u: TagEditor = editor(f, { onProgress: p => { if (p.undone === 1) u.stop() } })
  await u.undo(run); assert.equal(dbStore.getRun(run)?.state, 'done'); assert.equal(status(run), 'undone changed dropped dropped')
  await editor(f).undo(run); assert.equal(dbStore.getRun(run)?.state, 'undone')
})

test('Flickr asking to slow down still pauses at once, with its own words (rule 10)', async () => {
  tagLib()
  const f = side(lib(2), () => false); f.getTags = async () => { throw new StopEdit('Flickr is asking us to slow down.') }
  const run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2']); await editor(f).run(run)
  assert.equal(dbStore.getRun(run)?.state, 'paused'); assert.equal(status(run), 'pending pending')
})

// ── The words ──
const tags = (o: Partial<TagEditProgress> = {}): TagEditProgress => ({ runId: 1, state: 'running', message: '', total: 31, done: 12, changed: 12, skipped: 0, tooMany: 0, failed: 0, undone: 0, ...o })
const L = (o: Partial<EditLine>): EditLine => ({ ...NO_LINE, ...o })
const now = (going = true, back = false): EditLine['now'] => ({ id: 1, kind: 'tags', ref: 1, back, going, name: 'a → b', tags: tags() })
const waits = (n: number): EditLine['waiting'] => Array.from({ length: n }, (_, i) => ({ id: i + 2, kind: 'titles' as const, back: false, name: 'x', photos: 4 }))
const done = (o: Partial<LineDone> = {}): LineDone => ({ id: 1, kind: 'tags', ref: 1, back: false, name: 'a → b', tags: tags({ state: 'done', done: 31, changed: 31 }), ...o })

test('the one button at the top says what’s going, paused, next or finished, with what waits and what couldn’t start', () => {
  assert.equal(linePill(NO_LINE), null)
  assert.equal(pillLine(linePill(L({ now: now(), waiting: waits(2) }))), 'Editing tags · 12 of 31 photos · 2 queued')
  assert.equal(pillLine(linePill(L({ now: now(false), held: true }))), 'Tags paused · 12 of 31 photos')
  assert.equal(pillLine(linePill(L({ waiting: waits(3), soon: true }))), '3 queued · next starts in a moment')
  assert.equal(pillLine(linePill(L({ waiting: waits(2), held: true }))), 'Paused · 2 queued')
  assert.equal(pillLine(linePill(L({ dropped: waits(1) }))), '1 edit couldn’t start')
  assert.equal(pillLine(linePill(L({ finished: [done()] }))), 'Tags changed')
  assert.equal(pillLine(linePill(L({ finished: [done(), done({ id: 2 }), done({ id: 3, tags: tags({ state: 'done', failed: 2 }) })] }))), '3 edits finished · 2 to check')
  assert.equal(pillLine(linePill(L({ finished: [done({ tags: tags({ state: 'done', changed: 4, othersTags: 2 }) })] }))), 'Tags changed · 2 left alone')
})

test('a check box says when its turn comes, and a removed one isn’t counted', () => {
  assert.equal(aheadLine(NO_LINE), '')
  assert.equal(aheadLine(L({ now: now() })), 'Starts after 1 other edit.')
  assert.equal(aheadLine(L({ now: now(), waiting: [...waits(3), { ...waits(1)[0], id: 9, removed: true }] })), 'Starts after 4 other edits.')
  assert.match(aheadLine(L({ now: now(false), held: true })), /^Waits until you resume or stop the paused edit\.$/)
  assert.match(aheadLine(L({ waiting: waits(1), held: true })), /^The queue is paused\./)
})

test('no screen or message says Finish here any more: Stop is the one word for ending an edit early (owner, 3.44)', () => {
  // What's New keeps the words an old version had; comments and names in the code aren't read by anyone using the app
  const words = (f: string): string => readFileSync(`src/${f}`, 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '').replace(/\{?\/\*.*?\*\/\}?/g, '').replace(/ \/\/ .*$/gm, '')
  for (const f of ['main/tagEdit.ts', 'main/titleBatch.ts', 'main/titleBatchRun.ts', 'main/tagEditRun.ts', 'main/editLine.ts', 'shared/tagEdit.ts', 'shared/editLine.ts', 'renderer/components/EditQueue.tsx', 'renderer/components/EditProgress.tsx',
    'renderer/components/EditTagCard.tsx', 'renderer/components/TitleFixes.tsx', 'renderer/components/AddTagsCard.tsx', 'renderer/components/TheirTags.tsx']) assert.doesNotMatch(words(f), /Finish here|resume or finish/, f)
})

test('a check keeps to a line or two, with the rest under Details; a warning about titles out of sight is never folded away (3.44)', () => {
  const h = renderToStaticMarkup(React.createElement(EditFacts, { lead: 'All 47 checked titles will be fixed, not only the ones showing.', behind: 'Starts after 1 other edit.', time: 'about 3 minutes', details: [editDetails(false), false, 'More.'] }))
  assert.match(h, /<b>All 47 checked titles/); assert.match(h, /<b role="status">Starts after 1 other edit\. <\/b>Takes about 3 minutes\. You can undo it later\. <button[^>]*aria-expanded="false"[^>]*>Details</)
  assert.doesNotMatch(h, /Keep FlickrFetch open|More\./)
  assert.match(editDetails(true), /show this photo as recently updated, even after Undo\.$/); assert.match(editDetails(false, true), /show these photos as recently updated\.$/)
  assert.equal(renderToStaticMarkup(React.createElement(EditFacts, { undo: false, details: [] })), '', 'nothing to say, nothing shown')
})

test('the queue is a numbered list, and a removed row has no number (owner, 3.44)', () => {
  const box = readFileSync('src/renderer/components/EditQueue.tsx', 'utf8')
  assert.match(box, /<ol style=\{styles\.rows\}>/); assert.match(box, /w\.removed \? '' : inQueue\(l\)\.indexOf\(w\) \+ 1/); assert.match(box, /n > 1 \? 'Resume starts number 1\.' : 'Resume starts it\.'/)
})

test('quitting asks once, for the edit going and the ones that wait, and not when everything is paused already (rule 14)', () => {
  assert.equal(quitWords(NO_LINE), null); assert.equal(quitWords(L({ now: now(false), held: true, waiting: waits(2) })), null)
  assert.deepEqual(quitWords(L({ now: now(), waiting: waits(2) })), { message: 'Tags are being changed', detail: '12 of 31 photos are done, and 2 more edits are queued. The rest waits until you open FlickrFetch again and press Resume.' })
  assert.deepEqual(quitWords(L({ waiting: waits(1), soon: true })), { message: '1 edit is queued', detail: 'The rest waits until you open FlickrFetch again and press Resume.' })
})

test('a finished edit says what it did and what’s left over', () => {
  assert.deepEqual(doneLine(done()), { main: '31 photos changed', rest: '' })
  assert.deepEqual(doneLine(done({ tags: tags({ state: 'done', changed: 0, skipped: 3, othersTags: 1, tooMany: 1, failed: 2, notReached: 4 }) })), { main: 'No photos changed', rest: ' · 2 already right · 1 left alone: someone else’s tag · 1 left alone: 75-tag limit · 2 couldn’t be saved · ended with 4 to go' })
  assert.deepEqual(doneLine(done({ back: true, tags: tags({ state: 'undone', changed: 1, undoFailed: 1, undone: 9 }) })), { main: 'Tags put back on 9 photos', rest: ' · 1 photo couldn’t be put back' })
})

// ── What Vera and Clara found in the built queue (27 Dec) ──
/** The window, which hears about every step. Every other test here runs without one, which is how the first of these was missed. */
const heard: string[] = []
const pretend = (() => ({ webContents: { send: (what: string) => { heard.push(what) } } })) as never

test('with the window open, an edit is going from the moment it starts, for titles and tags, so Pause and Quit see it', () => {
  tagLib(); registerTitleEngine(pretend); registerTagEngine(pretend)
  ensureTitleBatchTables(getDb()!)
  joinTitles([{ photoId: '1', before: 'Lakport', after: 'Lakeport', kinds: [] }, { photoId: '2', before: 'Lakport 2', after: 'Lakeport 2', kinds: [] }], 'word:lakport')
  assert.ok(heard.includes('titleBatch:progress')); assert.equal(S().now?.kind, 'titles'); assert.equal(S().now?.going, true); assert.ok(quitWords(S()))
  assert.equal(getDb()!.prepare('SELECT state FROM title_batch').pluck().get(), 'running')
  heard.length = 0
  openDatabase(`queue344-${process.pid}-${account++}@N00`); libraryTables(getDb()!)
  getDb()!.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  tagLib(); registerTagEngine(pretend)
  const run = dbStore.createRun(['a'], ['b'], ['1', '2'])
  getDb()!.prepare("UPDATE tag_edit_run SET state = 'paused' WHERE id = ?").run(run)
  assert.equal(line.resumeLine(S().now!.id).ok, true)
  assert.ok(heard.includes('tagEdit:progress')); assert.equal(dbStore.getRun(run)?.state, 'running'); assert.equal(S().now?.going, true)
})

test('Finish here and Pause call off a Resume that was waiting for a one-photo save (rules 8 and 10)', () => {
  for (const how of ['finish', 'pause'] as const) {
    T.log.length = 0; G.log.length = 0; T.state.clear(); G.state.clear(); T.busy = G.busy = null
    const t = join('titles'); T.end(false); tick()
    join('tags', 1)   // goes beside it
    assert.equal(G.busy !== null, true); assert.equal(line.resumeLine(t.id).ok, true); assert.equal(T.busy, null, 'it waits for the save')
    if (how === 'finish') assert.equal(line.finishEdit(t.id).ok, true); else line.pauseLine()
    G.end(); tick(5000)
    assert.equal(T.log.length, 1, `${how}: it didn’t go on`)
    if (how === 'pause') line.finishEdit(t.id)
    tick(200_000)
  }
})

test('an Undo of the paused edit is written down when it’s pressed, so a crash before it starts doesn’t forget it (rule 18)', () => {
  const t = join('titles'); T.end(false); tick(); join('tags', 1)
  assert.equal(line.undoEdit('titles', 1).ok, true); assert.equal(T.busy, null); assert.equal(T.back.has(1), true); assert.ok(t.id)
})

test('a one-photo save beside a paused fix is asked about on Quit, and shows in the box (rules 13 and 14, Clara)', () => {
  join('titles'); assert.equal(S().beside, undefined)
  join('tags', 1); assert.equal(S().now?.kind, 'titles'); assert.deepEqual(S().beside, { name: S().beside!.name, going: true })
  T.end(false); assert.equal(quitWords(S()), null); assert.equal(quitWords(S(), true)?.message, 'A photo’s tags are being saved')
  G.end(false); assert.equal(S().beside?.going, false)
})

test('a lost connection stops the line after three photos, however small the edits (#774, rule 11)', async () => {
  tagLib()
  const lost = { n: 0 }, f = side(lib(6), () => true), runs = ['1', '2', '3', '4'].map(id => dbStore.createRun(['Harbro'], ['Harbor'], [id]))
  for (const r of runs.slice(0, 2)) { await editor(f, { lost }).run(r); assert.equal(dbStore.getRun(r)?.state, 'done') }
  await editor(f, { lost }).run(runs[2]); assert.equal(dbStore.getRun(runs[2])?.state, 'paused'); assert.equal(status(runs[2]), 'pending'); assert.equal(lost.n, 0, 'Resume starts counting again')
  await editor(side(lib(6), () => false), { lost: Object.assign(lost, { n: 2 }) }).run(runs[3]); assert.equal(lost.n, 0, 'one that works ends it')
})

test('a save that may still land is kept for Undo, not tried again as if nothing was sent (rule 11)', async () => {
  tagLib()
  const photos = lib(4), f = side(photos, () => false), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2', '3', '4'])
  f.setTags = async () => { throw new Error('timeout') }
  await editor(f).run(run); assert.equal(dbStore.getRun(run)?.state, 'paused'); assert.equal(status(run), 'unsure unsure unsure pending')
  for (const id of ['1', '2', '3']) photos[id] = ['Harbor']   // they land after all
  await editor(side(photos, () => false)).run(run)
  const back = side(photos, () => false); await editor(back).undo(run); assert.deepEqual(back.sent, ['1', '2', '3', '4'])
  const said = dbStore.createRun(['Harbro'], ['Harbor'], ['1']); f.setTags = async () => { throw new SaidNo('Flickr said: no') }
  await editor(f).run(said); assert.equal(status(said), 'failed')
})

test('marking a row as fine takes its own waiting fix out of the queue and says why, and leaves every other edit alone (Clara 1, Vera C)', () => {
  tagLib(); registerTagEngine(() => null); join('titles')
  const put = (ask: object): number => line.joinLine({ kind: 'tags', ask: JSON.stringify(ask), photos: 5 }).id
  const fix = put({ from: ['harbro'], to: ['Harbor'] }), both = put({ from: ['Cafe', 'Café'], to: ['Cafe', 'Café'] }), row = put({ from: [], to: ['Lakeport'], photoIds: ['1'], add: true, row: 'Lakeport' })
  const stay = [
    put({ from: [], to: ['Harbor'], photoIds: ['1', '2'], add: true }),       // typed for photos you picked
    put({ from: ['harbro'], to: [], photoIds: ['1', '2'] }),                  // taken off photos you picked
    put({ from: ['harbor'], to: ['Harbor'] }),                                // another list's fix of a tag that looks the same
    put({ from: ['Pier', 'Dock'], to: ['Wharf'] }),                           // a merge
    put({ from: ['harbro'], to: ['Harbour'] }),                               // a spelling you typed instead
    put({ from: ['🌊'], to: [] })                                             // an emoji: its plain name is empty
  ]
  const fine = (display: string, to: string[], adds = false): void => markedFine([{ display, to, adds }])
  fine('Harbor', []); fine('Dock', ['Wharf']); fine('🌉', []); fine('Harbor', ['Harbour']); fine('Lakeport', []); assert.equal(S().dropped.length, 0)
  fine('harbro', ['Harbor']); fine('Cafe', ['Café']); fine('Lakeport', [], true)
  assert.deepEqual(S().dropped.map(w => w.id), [fix, both, row]); assert.equal(S().dropped[0].message, 'You marked “harbro” as fine, so nothing was changed.')
  assert.deepEqual(S().waiting.map(w => w.id), stay)
})

test('saves that get no answer stop the line and leave edits waiting, though Flickr can still be read (Vera A)', async () => {
  tagLib()
  const f = side(lib(6), () => false), lost = { n: 0 }; f.setTags = async () => { throw new Error('timeout') }
  const runs = ['1', '2', '3', '4', '5', '6'].map(id => dbStore.createRun(['Harbro'], ['Harbor'], [id]))
  for (const r of runs.slice(0, 3)) await editor(f, { lost }).run(r)
  registerTagEngine(() => null)
  const l = S(); assert.equal(dbStore.getRun(runs[2])?.state, 'paused', 'with no photo left to try, it still isn’t finished')
  assert.ok(l); assert.equal(dbStore.getRun(runs[3])?.state !== 'done', true)
})

test('an Undo of photos that were never saved, or are gone from Flickr, runs to the end (Vera B)', async () => {
  tagLib()
  const ids = ['1', '2', '3', '4', '5', '6', '7'], photos = lib(7), f = side(photos, () => false), run = dbStore.createRun(['Harbro'], ['Harbor'], ids)
  f.setTags = async () => { throw new Error('timeout') }
  for (let i = 0; i < 4 && dbStore.getRun(run)?.state !== 'done'; i++) await editor(f).run(run)
  assert.equal(status(run), Array(7).fill('unsure').join(' '))
  await editor(side(photos, () => false)).undo(run); assert.equal(dbStore.getRun(run)?.state, 'undone', 'all seven were already right')
  const gone = side(lib(7), () => false), two = dbStore.createRun(['Harbro'], ['Harbor'], ids), read = gone.getTags
  gone.getTags = async id => { if (Number(id) < 5) throw new LookNo('Flickr said: Photo "' + id + '" not found (invalid ID)', 1); return read(id) }
  await editor(gone).run(two); assert.equal(dbStore.getRun(two)?.state, 'done'); assert.equal(status(two), 'failed failed failed failed changed changed changed')
})

test('Resume starts counting failures again, and looks once more before a waiting fix goes on (Vera E, F)', () => {
  const t = join('titles'); T.end(false); tick(); join('tags', 1); line.lostInRow.n = 2
  assert.equal(line.resumeLine(t.id).ok, true); assert.equal(line.lostInRow.n, 0)
  T.why = 'You marked this spelling as right.'
  G.end(); tick(5000); assert.equal(T.log.length, 1, 'it stays paused'); assert.equal(S().held, true); T.why = ''
})

test('an Undo on a photo’s page says that it waits, and gives its button back when it won’t happen (Clara 3)', () => {
  const w = { id: 4, kind: 'tags' as const, back: true, name: 'Undo x', photos: 1, ref: 7 }
  assert.equal(undoWaits(NO_LINE, 7), ''); assert.equal(undoWaits(L({ waiting: [w] }), 7), 'Undo queued. It goes next.'); assert.equal(undoWaits(L({ waiting: [w] }), 8), '')
  assert.match(undoWaits(L({ waiting: [w], held: true }), 7), /press Paused at the top of the window, then Resume\.$/)
  assert.equal(undoGone(L({ waiting: [{ ...w, removed: true }] }), 7), 'The Undo was taken out of the queue.'); assert.equal(undoGone(L({ dropped: [{ ...w, message: 'Later edits.' }] }), 7), 'Later edits.')
})

test('editing turned on again no longer reads as off, though it still waits for Resume (Clara 7)', () => {
  editing = false; join('titles'); assert.equal(S().why, 'off')
  editing = true; assert.equal(S().why, ''); assert.equal(S().held, true); assert.equal(T.log.length, 0)
})

test('a tag’s row keeps “Saved to Flickr” after the box is closed, and Undo takes it off again (Clara 4)', () => {
  const saved = done({ kind: 'tags', ref: 9, tags: tags({ state: 'done', changed: 3, from: ['harbro'], to: ['Harbor'] }) })
  forgetSaved()
  keepSaved(L({ finished: [saved] })); assert.equal(tagsInLine(L({})).edits.get('harbro'), 'saved')
  keepSaved(L({ finished: [{ ...saved, undoing: 'queued' }] })); assert.equal(tagsInLine(L({})).edits.has('harbro'), false)
  keepSaved(L({ finished: [saved] })); keepSaved(L({ now: { id: 3, kind: 'tags', ref: 9, back: true, going: true, name: 'x' } })); assert.equal(tagsInLine(L({})).edits.has('harbro'), false)
  forgetSaved()
})

test('buttons that fix several titles count only the ones that aren’t queued yet, and Fix all is off when they all are (Clara 5)', () => {
  const html = (el: unknown): string => renderToStaticMarkup(el as never)
  assert.match(html(FixAllButton({ total: 7, queued: 7, onPress: () => undefined })), /disabled.*These titles are in the queue already|These titles are in the queue already.*disabled/)
  assert.match(html(FixAllButton({ total: 7, queued: 4, onPress: () => undefined })), /Fix the other 3…/); assert.match(html(FixAllButton({ total: 7, onPress: () => undefined })), /Fix all 7…/)
})

test('closing a box whose button has gone puts focus on the list’s link, the edits button or your picture, never nowhere (Clara 9, smoke test 3.44)', () => {
  const src = (f: string): string => readFileSync(`src/renderer/${f}`, 'utf8')
  assert.match(src('ui/Dialog.tsx'), /first\('\[data-focus-home\]'\) \?\? first\('\[data-focus-top\]'\) \?\? first\('\[data-focus-account\]'\)/)
  const shell = src('ui/Dialog.tsx'); assert.match(shell, /getClientRects\(\)\.length > 0/); assert.match(shell, /const first = [^\n]*\.find\(seen\)/, 'a hidden button is never chosen: the keyboard would be on nothing (Tess, 3.45)')
  assert.match(src('components/TitleFixes.tsx'), /data-focus-home/); assert.match(src('components/EditQueue.tsx'), /data-focus-top/); assert.match(src('pages/MainPage.tsx'), /data-focus-account/)
})

test('a press on Pause or Stop shows at once, and only while that edit is still going; Stop on a paused edit lets the next one start (3.44)', () => {
  let flag: 'pause' | 'stop' | null = null
  const a = join('titles'), b = join('tags')
  T.ending = () => flag; T.pause = () => { flag = 'pause' }; T.stop = () => { flag = 'stop' }
  assert.equal(S().now?.ending, undefined)
  line.pauseLine(); assert.equal(S().now?.ending, 'pause')
  T.end(false); assert.equal(S().now?.going, false); assert.equal(S().now?.ending, undefined, 'paused by now, so it no longer says Pausing')
  assert.equal(line.stopEdit(a.id).ok, false, 'the box presses the other one for a paused edit')
  flag = null; assert.deepEqual(line.finishEdit(a.id), { ok: true }); tick(); assert.deepEqual(G.log, ['tags 1']); assert.equal(S().now?.id, b.id)
  G.ending = () => 'stop'; assert.equal(S().now?.ending, 'stop')
  for (const f of ['src/main/titleBatchRun.ts', 'src/main/tagEditRun.ts']) assert.match(readFileSync(f, 'utf8'), /get ending\(\): 'pause' \| 'stop' \| null \{ return this\.flag \}/)
})

test('the second press of a double-click, or a held key, never lands on the button that took its place (Vera, 3.44)', () => {
  const last = { current: 0 }
  assert.equal(samePress(last, 10_000), false); assert.equal(samePress(last, 10_200), true)
  for (let t = 10_250; t < 12_000; t += 50) assert.equal(samePress(last, t), true, 'a held key')
  assert.equal(samePress(last, 12_600), false)
  const box = readFileSync('src/renderer/components/EditQueue.tsx', 'utf8')
  assert.match(box, /const act = [^\n]*\n    if \(samePress\(pressed\)\) return\n/)
})

test('the checks don’t promise more than they know: more photos than the count, an Undo that may be refused, a photo Stop may leave without its tag (Vera, 3.44)', () => {
  const tag = readFileSync('src/renderer/components/EditTagCard.tsx', 'utf8'), add = readFileSync('src/renderer/components/AddTagCard.tsx', 'utf8'), box = readFileSync('src/renderer/components/EditQueue.tsx', 'utf8')
  assert.match(tag, /lead=\{mayGrow && 'An edit ahead may add this tag to more photos\. Those change too\.'\}/); assert.match(tag, /!scope && !mayGrow && [^\n]*a little lower/)
  assert.match(add, /undo="You can usually undo it later\."/)
  assert.match(box, /Stop can leave \$\{[^}]*\} without the tag\./); assert.match(box, /const held = missing \? lost :/)
})

test('once the library has updated, a row that is still listed gets its button back, even while the results haven’t been closed, and after a restart (code review and Tess, 3.44)', () => {
  const one = done({ kind: 'tags', ref: 9, tags: tags({ state: 'done', changed: 3, from: ['harbro'], to: ['Harbor'] }) })
  const next = done({ kind: 'tags', ref: 10, tags: tags({ state: 'done', changed: 2, from: ['galery'], to: ['Gallery'] }) })
  forgetSaved()
  const l = L({ finished: [one] })
  keepSaved(l); assert.equal(tagsInLine(l).edits.get('harbro'), 'saved')
  const later = L({ finished: [next, { ...one, listed: true }] })
  keepSaved(later); assert.equal(tagsInLine(later).edits.has('harbro'), false); assert.equal(tagsInLine(later).edits.get('galery'), 'saved', 'one that finished since still waits for its update')
  forgetSaved()   // as after a restart: only what the main process says is known
  keepSaved(later); assert.equal(tagsInLine(later).edits.has('harbro'), false)
  forgetSaved()
  assert.match(readFileSync('src/renderer/ui/editLine.ts', 'utf8'), /p\.phase === 'done'\) \{ saved = new Map\(\); void readEditLine\(\) \}/)
})

test('an update covers an edit only when it began after the edit ended, and that’s kept in the library (Tess, 3.44)', () => {
  const scan = (at: number): void => { getDb()!.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_start', ?)").run(String(at)) }
  const listed = (): unknown => S().finished[0].listed
  join('tags'); const began = Date.now(); tick(5000); G.end(); const ended = Date.now()
  assert.equal(listed(), undefined, 'no update yet'); scan(began + 1000); assert.equal(listed(), undefined, 'one that began while it was going doesn’t count')
  scan(ended + 2000); assert.equal(listed(), true)
  assert.equal((getDb()!.prepare('SELECT ended FROM edit_line').get() as { ended: number }).ended, ended, 'saved, not only remembered')
  getDb()!.exec('ALTER TABLE edit_line DROP COLUMN ended'); line.ensureEditLine(getDb()!)
  assert.equal(listed(), true, 'a queue made before this was kept gets the column, and goes by when the edit was asked for')
})

test('the Add tag card says what to do above the photos and what will happen beside its buttons, however many photos there are; Esc closes the account menu (Tess, 3.44)', () => {
  const add = readFileSync('src/renderer/components/AddTagCard.tsx', 'utf8'), foot = add.slice(add.indexOf('<div style={styles.foot}>'))
  assert.match(add, /<PhotoStrip [^\n]*hintFirst/); assert.match(foot, /^<div style=\{styles\.foot\}>\s*<div style=\{styles\.facts\}>\s*\{message && <div style=\{styles\.error\} role=\"alert\">\{message\}<\/div>\}\s*\{n > 0 && <EditFacts/)
  assert.match(readFileSync('src/renderer/components/TitleFixes.tsx', 'utf8'), /<div style=\{styles\.foot\}>\s*<div style=\{styles\.facts\}>/)
  const page = readFileSync('src/renderer/pages/MainPage.tsx', 'utf8')
  assert.match(page, /if \(!showAvatarPopover\) return[\s\S]{0,120}e\.key !== 'Escape'[\s\S]{0,260}data-focus-account[\s\S]{0,120}addEventListener\('keydown', onKey, true\)/)
})

test('taking several edits out of the queue one right after another misses none (code review, 3.44)', () => {
  const box = readFileSync('src/renderer/components/EditQueue.tsx', 'utf8')
  assert.match(box, /const last = rowPressed\.current\.get\(row\) \?\? \{ current: 0 \}\n\s+rowPressed\.current\.set\(row, last\)\n\s+if \(!samePress\(last\)\) go\(job\)/)
  assert.match(box, /actOn\(w\.id, \(\) => \(w\.removed \?/); assert.doesNotMatch(box, /[^n]act\(\(\) => \(w\.removed/)
})

test('a finished fix that has something new to say is read again and the window told: This spelling is fine goes once it’s pressed (code review, 3.44)', () => {
  join('titles'); T.end(); tick()
  const was = T.progress(1); let sent: EditLine | null = null
  assert.equal(S().finished[0].tags!.changed, 5)
  T.progress = () => ({ tags: { ...was.tags!, changed: 4 } })
  assert.equal(S().finished[0].tags!.changed, 5, 'counted once while nothing says it changed')
  line.registerEditLineIpc(() => ({ webContents: { send: (_: string, l: EditLine) => { sent = l } } }) as never)
  line.doneChanged(); assert.equal(sent!.finished[0].tags!.changed, 4)
  line.registerEditLineIpc(() => null)
  assert.match(readFileSync('src/main/titleBatch.ts', 'utf8'), /mayReturn\.delete\(batchHere\(id as number\)\); doneChanged\(\); return true/)
})
