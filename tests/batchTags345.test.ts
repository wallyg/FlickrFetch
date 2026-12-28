import test, { beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { libraryTables, addTag } from './helpers'
import * as line from '../src/main/editLine'
import { registerEngine, type LineEngine, type LineRow } from '../src/main/editLine'
import { createBatch, ensureTitleBatchTables, titleStore, batchProgress } from '../src/main/titleBatch'
import { TitleBatchRunner } from '../src/main/titleBatchRun'
import { textLog } from '../src/main/textEdit'
import { dbStore, registerTagEngine, startOrQueue, ensureTagEditTables, laterTouched, laterWhy, previewEdit, undoWhy, latestProgress, markedFine, fineSince, RUNNING_SAME } from '../src/main/tagEdit'
import { TagEditor, LEFT_SINCE_NOTE, type EditFlickr, type EditableTag } from '../src/main/tagEditRun'
import { LookNo, SaidNo, LeaveAlone, TagLimitError, THREE_FAILED, THREE_LOST, answered, newRow, pausedOnThree, whyOf, type InRow } from '../src/main/flickrSaid'
import { changedSince, looksHalfway, tagsTouched } from '../src/shared/tagUndo'
import { doneLine, lineLook, type LineDone, type LineKind } from '../src/shared/editLine'
import { editLabel, finishLines, spacingOnly } from '../src/shared/tagEdit'

// 3.45 Batch Tag Fixes, the repairs: what Flickr's answers mean (#795), Undo photo by photo (#801, #775), the count the check showed (#802), marked fine
// while paused (#788), the order of Undos, and the shorter wait (#797). The rules are Vera's (docs/reviews/security-3.45-start.md). Every tag is made up.

const ME = '1@N01'
let account = 0
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 })
const tick = (ms = 1000): void => mock.timers.tick(ms)
beforeEach(() => {
  mock.timers.tick(200_000)
  openDatabase(`batch345-${process.pid}-${account++}@N00`); libraryTables(getDb()!)
  getDb()!.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  line.editingCheck(() => undefined); line.lineStays(); line.lostInRow.n = 0
  ensureTagEditTables(); ensureTitleBatchTables(getDb()!)
})
interface Fake extends LineEngine { log: string[]; busy: number | null; end(updating?: boolean): void }
/** An engine that only notes what it's asked to do. */
function fake(kind: LineKind, more: Partial<LineEngine> = {}): Fake {
  const f = { log: [] as string[], busy: null as number | null, working: () => f.busy, unfinished: () => [], begin: (r: LineRow) => ({ ref: r.ref ?? 900 + r.id }), go: (ref: number, back: boolean) => { f.busy = ref; f.log.push(`${back ? 'undo ' : ''}${ref}`) },
    goesBack: () => false, turnBack: () => undefined, pause: () => undefined, stop: () => undefined, resumeWhy: () => '', finish: () => '', undoWhy: () => '', undoCount: () => 3, progress: () => ({}), item: (r: LineRow) => ({ name: `${kind} ${r.id}` }), seen: () => undefined,
    end: (updating = false) => { const ref = f.busy as number; f.busy = null; line.editEnded({ kind, ref, over: true, updating }) }, ...more }
  registerEngine(kind, f); return f
}
type Rows = Record<string, string[]>
interface Side extends EditFlickr { calls: string[]; save?: (id: string) => Error | null; look?: (id: string) => Error | null; after?: () => void }
const side = (photos: Rows): Side => {
  const f: Side = { calls: [],
    async getTags(id) { const e = f.look?.(id); if (e) throw e; return photos[id].map((raw, i): EditableTag => ({ raw, machine: false, author: ME, id: `9-${id}-${i}`, clean: raw.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') })) },
    async setTags(id, tags) { f.calls.push(`set ${id}`); const e = f.save?.(id); if (e) throw e; photos[id] = [...tags] },
    async addTags(id, tags) { f.calls.push(`add ${id}`); const e = f.save?.(id); if (e) throw e; photos[id].push(...tags); f.after?.() },
    async removeTag(id, tagId) { f.calls.push(`remove ${id}`); photos[id].splice(Number(tagId.split('-')[2]), 1) } }
  return f
}
const ed = (f: EditFlickr, lost?: InRow): TagEditor => new TagEditor(dbStore, f, { ownerNsid: ME, paceMs: 0, sleep: async () => undefined, ...(lost ? { lost } : {}) })
const states = (run: number): string => (getDb()!.prepare('SELECT status FROM tag_edit_row WHERE run_id = ? ORDER BY seq').pluck().all(run) as string[]).join(' ')
const message = (run: number): string => getDb()!.prepare('SELECT message FROM tag_edit_run WHERE id = ?').pluck().get(run) as string
const state = (run: number): string => dbStore.getRun(run)?.state ?? ''
const six = (tag = 'Harbro'): Rows => Object.fromEntries(['1', '2', '3', '4', '5', '6'].map(id => [id, [tag]]))
const LOST = new Error('timeout'), TROUBLE = new SaidNo('Flickr said: Write operation failed', 106), NO = new SaidNo('Flickr said: Not allowed here', 40), GONE = new SaidNo('Flickr said: Photo not found', 1)

// ── What Flickr's answers mean (#795) ──
test('each answer from Flickr has its one meaning, for a save and for a look (rule 33)', () => {
  assert.deepEqual([LOST, TROUBLE, NO, GONE, new LookNo('Flickr said: Photo not found', 1), new LookNo('Flickr said: Service currently unavailable', 105), new LookNo('Flickr said: No', 3), new LeaveAlone('x'), new TagLimitError('x'), { response: { status: 503 } }, new SaidNo('Flickr said: Method not found', 112)].map(whyOf),
    ['lost', 'trouble', 'refused', 'own', 'own', 'trouble', 'refused', 'own', 'own', 'trouble', 'refused'])
  assert.deepEqual([LOST, TROUBLE, NO, GONE, new LookNo('Flickr said: No', 3), new TagLimitError('x')].map(answered), [false, false, true, true, false, true], 'only a firm no to a save means nothing was changed')
})
test('three of a kind in a row pause a tag edit and name the right reason; the photo’s own reason never does (rules 33, 34 and 36)', async () => {
  for (const [err, says, left] of [[LOST, THREE_LOST, 'unsure unsure unsure pending pending pending'], [TROUBLE, /^Flickr is having trouble/, 'unsure unsure unsure pending pending pending'],
    [NO, /^Flickr refused changes to three photos in a row, so it paused\. Flickr’s reason: “Not allowed here”\. Press Resume to try again and go on/, 'pending pending pending pending pending pending']] as const) {
    const f = side(six()), run = dbStore.createRun(['Harbro'], ['Harbor'], Object.keys(six())); f.save = () => err
    await ed(f).run(run)
    assert.equal(state(run), 'paused'); assert.equal(states(run), left); assert.equal(pausedOnThree(message(run)), true)
    if (typeof says === 'string') assert.equal(message(run), says); else assert.match(message(run), says)
  }
  const f = side(six()), run = dbStore.createRun(['Harbro'], ['Harbor'], Object.keys(six())); f.save = () => GONE
  await ed(f).run(run); assert.equal(state(run), 'done'); assert.equal(states(run), 'failed failed failed failed failed failed')
})
test('a refusal of every photo is tried once more after Resume, then left as it is (rule 36)', async () => {
  const photos = six(), f = side(photos), run = dbStore.createRun(['Harbro'], ['Harbor'], Object.keys(photos)); f.save = id => (Number(id) <= 3 ? NO : null)
  await ed(f).run(run); assert.equal(state(run), 'paused')
  await ed(f).run(run); assert.equal(states(run), 'failed failed failed pending pending pending'); assert.match(message(run), /Press Resume to leave them as they are and go on with the rest/)
  await ed(f).run(run); assert.equal(state(run), 'done'); assert.equal(states(run), 'failed failed failed changed changed changed')
})
test('a look that’s refused counts like a refused save, not a lost connection (rule 36)', async () => {
  const f = side(six()), run = dbStore.createRun(['Harbro'], ['Harbor'], Object.keys(six())); f.look = () => new LookNo('Flickr said: No access', 3)
  await ed(f).run(run); assert.match(message(run), /Flickr’s reason: “No access”/)
})
test('three edits of one photo count together, and a mix of kinds says so with the last reason (rules 33 and 35)', async () => {
  const lost = newRow(), errs = [LOST, TROUBLE, NO], runs = ['1', '2', '3'].map(id => dbStore.createRun(['Harbro'], ['Harbor'], [id]))
  for (const [i, r] of runs.entries()) { const f = side(six()); f.save = () => errs[i]; await ed(f, lost).run(r) }
  assert.deepEqual(runs.map(state), ['done', 'done', 'paused'])
  assert.equal(message(runs[2]), 'Three changes in a row couldn’t be saved, so it paused. The last reason: Flickr said “Not allowed here”. Press Resume to try again and go on with the rest, or Stop to end here.')
  assert.equal(lost.n, 0)
})
test('a save that failed for now stays in Undo’s reach, and Undo puts it back if it landed after all (rule 33)', async () => {
  const photos: Rows = { 1: ['Harbro'] }, f = side(photos), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1']); f.save = () => TROUBLE
  await ed(f).run(run); assert.equal(states(run), 'unsure'); photos[1] = ['Harbor']; f.save = undefined
  assert.equal(undoWhy(run), ''); await ed(f).undo(run); assert.deepEqual(photos[1], ['Harbro']); assert.equal(states(run), 'undone')
})
test('adding tags follows the same table (rule 33)', async () => {
  for (const [err, end, row] of [[NO, 'paused', 'pending'], [TROUBLE, 'paused', 'unsure'], [GONE, 'done', 'failed']] as const) {
    const f = side(six()), run = dbStore.createRun([], ['Pier'], ['1', '2', '3'], 'add'); f.save = () => err
    if (err === GONE) { let n = 0; f.look = () => (n++ % 4 ? new LookNo('Flickr said: Photo not found', 1) : null) }
    await ed(f).run(run); assert.equal(state(run), end, err.message); assert.equal(states(run), [row, row, row].join(' '), err.message)
  }
})
test('an Undo follows it too: refused three times it pauses with the reason, and a deleted photo is passed over (rule 33)', async () => {
  const photos = six(), f = side(photos), run = dbStore.createRun(['Harbro'], ['Harbor'], Object.keys(photos)); await ed(f).run(run)
  f.save = () => NO; await ed(f).undo(run)
  assert.equal(state(run), 'stopped'); assert.match(message(run), /Flickr’s reason: “Not allowed here”\. Press Resume to try again, or Stop to leave the rest as they are\.$/)
  f.save = undefined; f.look = id => (id === '5' ? new LookNo('Flickr said: Photo not found', 1) : null); await ed(f).undo(run)
  assert.equal(state(run), 'undone'); assert.equal(states(run), 'undone undone undone undone undofailed undone')
})

// ── Titles ──
interface Titles { now: Record<string, string>; save?: (id: string) => Error | null; look?: (id: string) => Error | null }
const runner = (t: Titles, lost?: InRow): TitleBatchRunner => new TitleBatchRunner(titleStore(getDb()!), textLog(getDb()!), {
  async read(id: string) { const e = t.look?.(id); if (e) throw e; return { title: t.now[id], description: '', owner: ME } }, async write(id: string, c: { title?: string }) { const e = t.save?.(id); if (e) throw e; t.now[id] = c.title! }
} as never, { ownerNsid: ME, line: job => job(), sleep: async () => undefined, ...(lost ? { lost } : {}) })
const fixes = (t: Titles, a: string, b: string): number => createBatch(getDb()!, Object.entries(t.now).map(([photoId, before]) => ({ photoId, before, after: before.replace(a, b), kinds: [] })), 'word')
const titleStates = (id: number): string => (getDb()!.prepare('SELECT state FROM title_batch_row WHERE batch_id = ? ORDER BY seq').pluck().all(id) as string[]).join(' ')
const four = (): Titles => ({ now: { 1: 'Harbro 1', 2: 'Harbro 2', 3: 'Harbro 3', 4: 'Harbro 4' } })
test('titles use the same table: a refused one couldn’t be saved, and a deleted one is passed over (rule 37)', async () => {
  for (const [err, end, rows, says] of [[NO, 'paused', 'failed failed failed todo', /^Flickr refused changes to three titles in a row.*“Not allowed here”.*try again and go on/], [TROUBLE, 'paused', 'unsure unsure unsure todo', /^Flickr is having trouble/], [GONE, 'done', 'gone gone gone gone', /^$/]] as const) {
    const t = four(), id = fixes(t, 'Harbro', 'Harbor'); t.save = () => err
    await runner(t).run(id); const p = batchProgress(getDb()!, id)!
    assert.equal(p.state, end); assert.equal(titleStates(id), rows); assert.match(p.message, says)
  }
  const t = four(), id = fixes(t, 'Harbro', 'Harbor'); t.look = () => LOST
  await runner(t).run(id); assert.equal(batchProgress(getDb()!, id)!.message, THREE_FAILED)
})
test('titles and tags that fail one after another count together, and the pause says they were of different kinds (rule 35)', async () => {
  const lost = newRow(), t: Titles = { now: { 1: 'Harbro', 2: 'Harbro' }, save: () => NO }, id = fixes(t, 'Harbro', 'Harbor')
  await runner(t, lost).run(id); assert.equal(batchProgress(getDb()!, id)!.state, 'done')
  const f = side(six()), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1']); f.look = () => LOST
  await ed(f, lost).run(run); assert.equal(state(run), 'paused'); assert.match(message(run), /^Three changes in a row couldn’t be saved, so it paused\. The last reason: Flickr couldn’t be reached\./)
})
test('a title an Undo left alone stays in its reach: two fixes of one title undone in either order both go back (rule 30)', async () => {
  for (const order of ['new first', 'old first'] as const) {
    const t: Titles = { now: { 1: 'Harbro  Lights' } }
    const a = fixes(t, 'Harbro', 'Harbor'); await runner(t).run(a)
    const b = fixes(t, '  ', ' '); await runner(t).run(b); assert.equal(t.now[1], 'Harbor Lights')
    if (order === 'old first') { await runner(t).undo(a); const p = batchProgress(getDb()!, a)!; assert.equal(t.now[1], 'Harbor Lights'); assert.deepEqual([p.kept, p.canUndo], [1, 1]) }
    await runner(t).undo(b); await runner(t).undo(a)
    assert.equal(t.now[1], 'Harbro  Lights', order); assert.equal(batchProgress(getDb()!, a)!.canUndo, 0)
  }
})

// ── Undo, photo by photo (#801, #775) ──
test('whether a photo changed since is told from its own tags (rule 28)', () => {
  assert.equal(changedSince(['Harbor', 'Night'], ['Harbro'], ['Harbor']), false, 'a tag added since stays, and is no reason to leave it')
  assert.equal(changedSince(['Harbor Pier'], ['Harbro'], ['Harbor']), true)
  assert.equal(changedSince(['Harbor', 'Harbro'], ['Harbro'], ['Harbor']), true, 'one it took off is back')
  assert.equal(changedSince(['harbor'], ['Harbro'], ['Harbor']), true, 'retyped since')
  assert.equal(changedSince(['Old Mill'], ['OldMill'], ['Old Mill']), false, 'a respelling isn’t taken for the old one coming back')
  assert.equal(changedSince(['Cafe'], ['Café'], ['Café', 'Cafe'], ['Café']), true); assert.equal(changedSince(['Café', 'Cafe'], ['Café'], ['Café', 'Cafe'], ['Café']), false)
  assert.deepEqual(tagsTouched(['a', 'b'], ['b', 'c']), ['a', 'c'])
})
test('a photo changed on Flickr since is left alone, listed, and stays in reach; the rest go back (rules 28, 29 and 30)', async () => {
  const photos: Rows = { 1: ['Harbro'], 2: ['Harbro'], 3: ['Harbro'] }, f = side(photos), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2', '3']); await ed(f).run(run)
  photos[1] = ['Harbor Pier']; await ed(f).undo(run)
  assert.deepEqual(photos, { 1: ['Harbor Pier'], 2: ['Harbro'], 3: ['Harbro'] })
  const p = latestProgress(run)!; assert.deepEqual([p.state, p.undone, p.leftSince, p.changed], ['undone', 2, 1, 1])
  const d = { id: 1, kind: 'tags', ref: run, back: true, name: 'x', tags: p } as LineDone
  assert.deepEqual(doneLine(d), { main: 'Tags put back on 2 photos', rest: ' · 1 left alone' }); assert.equal(lineLook(d), 1)
  assert.deepEqual(finishLines(p), ['Undone. 2 photos have the earlier tags back.', '1 photo changed since, so it was left alone.'])
  photos[1] = ['Harbor']; assert.equal(undoWhy(run), ''); await ed(f).undo(run); assert.deepEqual(photos[1], ['Harbro']); assert.equal(latestProgress(run)!.leftSince, undefined)
})
test('a plain tag added beside an accented one stays when the accented one has gone since, so no photo loses both (#775)', async () => {
  const photos: Rows = { 1: ['Café'], 2: ['Café'] }, f = side(photos), run = dbStore.createRun(['Café'], ['Café', 'Cafe'], ['1', '2']); await ed(f).run(run)
  photos[1] = ['Cafe']; await ed(f).undo(run)
  assert.deepEqual(photos, { 1: ['Cafe'], 2: ['Café'] }); assert.equal(states(run), 'changed undone')
})
test('a later edit stands in the way only on photos where it changed the same tag, and not once it’s undone (rule 27)', async () => {
  const photos: Rows = { 1: ['Harbro'], 2: ['Harbro'], 3: ['Harbro'] }, f = side(photos), a = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2', '3']); await ed(f).run(a)
  const b = dbStore.createRun([], ['Night'], ['1', '2', '3'], 'add'); await ed(f).run(b); assert.equal(laterTouched(a).size, 0, 'another tag')
  const c = dbStore.createRun(['Harbor'], ['Harbor Pier'], ['1']); await ed(f).run(c); assert.deepEqual([...laterTouched(a)], ['1']); assert.equal(undoWhy(a), '')
  await ed(f).undo(a); assert.deepEqual(Object.values(photos).map(t => [...t].sort()), [['Harbor Pier', 'Night'], ['Harbro', 'Night'], ['Harbro', 'Night']])
  assert.equal(undoWhy(a), laterWhy(1), 'only that photo is left, and it waits for the later edit')
  await ed(f).undo(c); assert.equal(undoWhy(a), ''); await ed(f).undo(a); assert.deepEqual([...photos[1]].sort(), ['Harbro', 'Night']); assert.equal(states(a), 'undone undone undone')
})
test('an Undo that pauses goes on with the rest, without looking again at the ones it left alone', async () => {
  const photos = six(), f = side(photos), run = dbStore.createRun(['Harbro'], ['Harbor'], Object.keys(photos)); await ed(f).run(run)
  photos[1] = ['Harbor Pier']; const e = ed(f); let looks: string[] = []
  f.look = id => { looks.push(id); if (id === '2') e.pause(); return null }
  await e.undo(run); assert.equal(state(run), 'stopped'); looks = []; f.look = id => { looks.push(id); return null }
  await ed(f).undo(run); assert.equal(looks.includes('1'), false); assert.equal(states(run), 'changed undone undone undone undone undone'); assert.equal(dbStore.counts(run).leftSince, 1)
})
test('an Undo cut off with some of a photo’s tags back is finished, not taken for a photo that changed since (rule 28)', async () => {
  const photos: Rows = { 1: ['Harbor'] }, f = side(photos), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1'])
  dbStore.saveRow(run, { photoId: '1', status: 'changed', before: ['Harbro'], after: ['Harbor'], note: 'Changing one tag at a time' }); dbStore.setState(run, 'stopped')
  photos[1] = ['Harbor', 'Harbro']; await ed(f).undo(run); assert.deepEqual(photos[1], ['Harbro'])
  assert.notEqual(LEFT_SINCE_NOTE, '')
})
test('a photo cut off partway and then changed by a later edit is finished once that edit is undone (code review)', async () => {
  const photos: Rows = { 1: ['Harbor', 'Harbro'] }, f = side(photos), a = dbStore.createRun(['Harbro'], ['Harbor'], ['1'])
  dbStore.saveRow(a, { photoId: '1', status: 'undofailed', before: ['Harbro'], after: ['Harbor'], note: 'Changing one tag at a time: no answer' }); dbStore.setState(a, 'undone')
  const b = dbStore.createRun(['Harbor'], ['Harbor Pier'], ['1']); await ed(f).run(b); await ed(f).undo(a)
  assert.equal(states(a), 'changed'); assert.equal(dbStore.counts(a).leftSince, 1); assert.deepEqual([...photos[1]].sort(), ['Harbor Pier', 'Harbro'])
  await ed(f).undo(b); await ed(f).undo(a)
  assert.deepEqual(photos[1], ['Harbro']); assert.equal(states(a), 'undone')
})
test('a photo that was cut off counts as halfway only when it still looks like the edit left it (Vera, built review M1)', async () => {
  // Saved, but the last look got no answer; then the tag was changed on Flickr
  const photos: Rows = { 1: ['Harbor Pier'], 2: ['Harbor Pier'], 3: ['Harbor', 'Harbro'], 4: ['Old Mill', 'galery'] }, f = side(photos), run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2', '3', '4'])
  const note = 'Changing one tag at a time', row = { before: ['Harbro'], after: ['Harbor'] }
  dbStore.saveRow(run, { photoId: '1', status: 'unsure', ...row, note: `${note}: Flickr gave no answer.` })
  dbStore.saveRow(run, { photoId: '2', status: 'changed', ...row, note })   // its Undo was halted before anything was sent
  dbStore.saveRow(run, { photoId: '3', status: 'writing', ...row, note })   // cut off between the two: finished
  dbStore.saveRow(run, { photoId: '4', status: 'writing', before: ['OldMill', 'galery'], after: ['Old Mill', 'Galery'], note })   // two respellings, one of them done
  dbStore.setState(run, 'done'); await ed(f).undo(run)
  assert.deepEqual([photos[1], photos[2], photos[3]], [['Harbor Pier'], ['Harbor Pier'], ['Harbro']]); assert.deepEqual([...photos[4]].sort(), ['OldMill', 'galery'])
  assert.deepEqual(states(run), 'changed changed undone undone'); assert.equal(dbStore.counts(run).leftSince, 2)
})
test('halfway is told from the photo’s own tags', () => {
  const half = (now: string[], before = ['Harbro'], after = ['Harbor']): boolean => looksHalfway(now, before, after)
  assert.deepEqual([half(['Harbor']), half(['Harbro']), half(['Harbro', 'Harbor', 'x']), half(['Harbor Pier']), half([])], [true, true, true, false, false])
  assert.equal(half(['Cafe\u0301  Verde'], ['x'], ['Café Verde']), true, 'spaces and how an accent is written may differ')
  assert.deepEqual([half(['Old Mill', 'galery'], ['OldMill', 'galery'], ['Old Mill', 'Galery']), half(['Old Mill', 'GALERY'], ['OldMill', 'galery'], ['Old Mill', 'Galery'])], [true, false])
})

// ── The check, the queue and marked fine ──
const lib = (tag: string, ids: string[]): number => { const d = getDb()!; for (const id of ids) d.prepare('INSERT OR IGNORE INTO tag_indexed_photo VALUES (?, 0, 1)').run(id); return addTag(d, tag, ids) }
test('an edit that would now change more photos than its check showed starts nothing (#802)', () => {
  const T = fake('titles'); registerTagEngine(() => null); T.busy = 1
  const tag = lib('Harbro', ['1']), a = { from: ['Harbro'], to: ['Harbor'] }, shown = previewEdit(a.from, a.to).willChange
  for (let i = 2; i <= 40; i++) getDb()!.prepare('INSERT INTO tag_photo VALUES (?, ?)').run(`${i}`, tag)
  const r = startOrQueue(a, shown); assert.equal(r.ok, false); assert.equal(!r.ok && r.grown, true); assert.match(!r.ok ? r.message : '', /would now change 40 photos\. Nothing was changed/)
  assert.equal(line.lineStatus().waiting.length, 0)
  for (const bad of [0, null, 1.5, '40']) assert.equal(startOrQueue(a, bad).ok, false, String(bad))
  assert.equal(startOrQueue(a, 40).ok, true)
})
test('the same edit of one photo isn’t done twice (rule 6, Vera B7)', () => {
  fake('titles'); registerTagEngine(() => null); lib('Harbro', ['1', '2'])
  const run = dbStore.createRun(['Harbro'], ['Harbor'], ['1']); dbStore.setState(run, 'paused')
  assert.deepEqual(startOrQueue({ from: ['Harbro'], to: ['Harbor'], onlyPhotoId: '1' }), { ok: false, message: RUNNING_SAME })
  assert.equal(startOrQueue({ from: ['Harbro'], to: ['Harbor'], onlyPhotoId: '2' }).ok, true, 'another photo is another edit')
})
test('a paused edit doesn’t go on once its row is marked as fine, unless the mark is taken back (#788)', () => {
  fake('titles'); registerTagEngine(() => null); lib('Harbro', ['1', '2'])
  getDb()!.exec("CREATE TABLE IF NOT EXISTS tag_audit_state (tag_name TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL, replacement TEXT, updated_at INTEGER, PRIMARY KEY (tag_name, category))")
  getDb()!.prepare("INSERT INTO tag_audit_state (tag_name, category, status, updated_at) VALUES ('harbro', 'typo', 'fine', 1)").run()
  const run = dbStore.createRun(['Harbro'], ['Harbor'], ['1', '2']), other = dbStore.createRun(['Pire'], ['Pier'], ['1', '2']); dbStore.setState(run, 'paused'); dbStore.setState(other, 'paused')
  markedFine([{ display: 'Harbro', to: ['Harbor'], adds: false, mark: { tag: 'harbro', category: 'typo' } }])
  assert.match(fineSince(run), /^You marked “Harbro” as fine, so nothing more was changed\. To keep the changes already made, press Stop/); assert.equal(fineSince(other), '')
  getDb()!.prepare('DELETE FROM tag_audit_state').run(); assert.equal(fineSince(run), '')
})
test('Undos and saves of one photo run in the order they were pressed (rule 31)', () => {
  const T = fake('titles'), G = fake('tags'); line.joinLine({ kind: 'titles', photos: 5 }); line.joinLine({ kind: 'titles', photos: 6 })
  for (const ref of [21, 22]) getDb()!.prepare("INSERT INTO edit_line (created, kind, state, place, ref) VALUES (1, 'tags', 'started', 1, ?)").run(ref)
  line.undoEdit('tags', 22); line.undoEdit('tags', 21); line.joinLine({ kind: 'titles', photos: 7 })
  assert.deepEqual(line.lineStatus().waiting.map(w => w.ref ?? w.photos), [22, 21, 6, 7])
  T.end(); tick(); assert.deepEqual(G.log, ['undo 22']); G.end(); tick(); assert.deepEqual(G.log, ['undo 22', 'undo 21']); void T
})
test('only an edit of a whole tag waits for the library update before it (#797)', () => {
  const T = fake('titles'), G = fake('tags', { needsUpdate: r => r.ask_json === 'whole' })
  line.joinLine({ kind: 'tags', ask: 'whole', photos: 9 }); line.joinLine({ kind: 'titles', photos: 5 }); line.joinLine({ kind: 'tags', ask: 'whole', photos: 9 }); line.joinLine({ kind: 'titles', photos: 5 })
  G.end(true); tick(); assert.equal(T.log.length, 1, 'titles have their list already')
  T.end(true); tick(5000); assert.equal(G.log.length, 1, 'the whole tag waits'); assert.equal(T.log.length, 1, 'and nothing overtakes it')
  line.updateFinished(Date.now()); tick(); assert.equal(G.log.length, 2)
})
test('an edit of only spaces says what it did, instead of the same words twice (#794)', () => {
  assert.equal(editLabel({ from: ['Old  Mill'], to: ['Old Mill'] }), '“Old Mill”: extra space removed'); assert.equal(spacingOnly('Old   Mill ', 'Old Mill'), 'extra spaces removed')
  assert.equal(editLabel({ from: ['OldMill'], to: ['Old Mill'] }), 'OldMill → Old Mill'); assert.equal(spacingOnly('Old Mill', 'Old Mill'), '')
})
