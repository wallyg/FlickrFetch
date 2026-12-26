import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryDb } from './helpers'
import { TitleBatchRunner, THREE_FAILED, type TitleRunOptions } from '../src/main/titleBatchRun'
import { batchProgress, createBatch, earlierBatches, ensureTitleBatchTables, leftOf, linesToStart, titleStore } from '../src/main/titleBatch'
import { saveText, undoText, NOT_SHOWN, type TextFlickr } from '../src/main/textEditRun'
import { textLog, textShape } from '../src/main/textEdit'
import { StopEdit } from '../src/main/tagEditRun'
import { oneAtATime } from '../src/main/saveQueue'
import { groupLines } from '../src/renderer/components/TitleFixes'
import { tidyPlan, markFixed, markSlips, TIDY_DEFAULT } from '../src/shared/titleTidy'
import { batchAt, batchEnd, batchEnded, batchEndPill, batchLine, batchLook, batchPill, titleTime, type TitleLine } from '../src/shared/titleBatch'
import { restoreTables } from '../src/main/backup'
import type { PhotoText, TextChange } from '../src/shared/types'

// Fix many titles at once (#372, 3.42). Every title is made up. The rules are Vera's (docs/reviews/security-3.42-start.md).

const ME = '1@N01'
type How = 'ok' | 'nothing' | 'error before' | 'error after' | 'stop' | 'no read after'
class Fake implements TextFlickr {
  photos = new Map<string, PhotoText & { owner: string }>()
  sent: { id: string; change: TextChange }[] = []
  reads = 0
  how: (id: string, n: number) => How = () => 'ok'       // what the nth write does
  readFails: (id: string) => boolean = () => false
  onWrite: (id: string) => void = () => undefined
  private blind = new Map<string, number>()
  constructor(titles: string[], description = 'By the lake, <a href="https://example.com/?a=1&amp;b=2">more</a> &amp; more') { titles.forEach((t, i) => this.photos.set(`${i + 1}`, { title: t, description, owner: ME })) }
  async read(id: string): Promise<PhotoText & { owner: string }> {
    this.reads++
    const left = this.blind.get(id) ?? 0
    if (left > 0) { this.blind.set(id, left - 1); throw new Error('timeout') }
    if (this.readFails(id)) throw new Error('timeout')
    return { ...this.photos.get(id)! }
  }
  async write(id: string, change: TextChange): Promise<void> {
    const how = this.how(id, this.sent.length)
    if (how === 'stop') throw new StopEdit('Flickr is asking us to slow down.')
    this.sent.push({ id, change })
    if (how === 'error before') throw new Error('timeout')
    if (how !== 'nothing') { const p = this.photos.get(id)!; if (change.title !== undefined) p.title = change.title.trim(); if (change.description !== undefined) p.description = change.description }
    this.onWrite(id)
    if (how === 'no read after') this.blind.set(id, 2)
    if (how === 'error after') throw new Error('timeout')
  }
  title(i: number | string): string { return this.photos.get(String(i))!.title }
}
const noWait = async (): Promise<void> => undefined
const TITLES = ['Lakeport - Old Mill:  Water Wheel', 'Lakeport, , Riverside: Clock Tower', 'Harbor Hill - Pier: Rosa’s  Boat', 'Millbrook - Garden:  Rose Arbor', 'Cedar Falls -  Union Station']
const linesOf = (titles: string[]): TitleLine[] => titles.map((t, i) => { const p = tidyPlan(t, TIDY_DEFAULT); assert.ok(!('skip' in p), t); return { photoId: `${i + 1}`, before: t, after: p.after, kinds: p.kinds } })

function setup(titles = TITLES): { db: ReturnType<typeof memoryDb>; flickr: Fake; id: number; lines: TitleLine[]; runner: (o?: Partial<TitleRunOptions>) => TitleBatchRunner; now: () => NonNullable<ReturnType<typeof batchProgress>>; states: () => string[] } {
  const db = memoryDb(); ensureTitleBatchTables(db)
  const flickr = new Fake(titles), lines = linesOf(titles), id = createBatch(db, lines)
  return { db, flickr, id, lines, now: () => batchProgress(db, id)!, states: () => (db.prepare('SELECT state FROM title_batch_row WHERE batch_id = ? ORDER BY seq').all(id) as { state: string }[]).map(r => r.state),
    runner: o => new TitleBatchRunner(titleStore(db), textLog(db), flickr, { ownerNsid: ME, line: job => job(), sleep: async () => undefined, ...o }) }
}

test('what the check showed is exactly what is sent: only the title, for titles with several kinds of slip, and Undo all puts every one back exactly', async () => {
  const s = setup()
  await s.runner().run(s.id)
  assert.equal(s.now().state, 'done'); assert.equal(s.now().fixed, 5)
  assert.deepEqual(s.flickr.sent.map(x => x.change), s.lines.map(l => ({ title: l.after })))
  assert.deepEqual(s.flickr.sent.map(x => x.change.title), ['Lakeport - Old Mill: Water Wheel', 'Lakeport, Riverside: Clock Tower', "Harbor Hill - Pier: Rosa's Boat", 'Millbrook - Garden: Rose Arbor', 'Cedar Falls - Union Station'])
  await s.runner().undo(s.id)
  assert.equal(s.now().state, 'undone'); assert.equal(s.now().undone, 5); assert.equal(s.now().canUndo, 0)
  assert.deepEqual([1, 2, 3, 4, 5].map(i => s.flickr.title(i)), TITLES)
})

test('a title that changed since the check is left alone, and one that is already right is not counted or undone', async () => {
  const s = setup()
  s.flickr.photos.get('1')!.title = 'My own words'
  s.flickr.photos.get('2')!.title = s.lines[1].after
  s.flickr.photos.get('3')!.owner = '2@N02'
  await s.runner().run(s.id)
  assert.deepEqual(s.states(), ['changed', 'right', 'gone', 'saved', 'saved'])
  assert.equal(s.now().fixed, 2); assert.equal(s.now().left, 3)
  assert.deepEqual(leftOf(s.db, s.id).map(l => l.photoId), ['1', '2', '3'])
  await s.runner().undo(s.id)
  assert.equal(s.flickr.title(1), 'My own words'); assert.equal(s.flickr.title(2), s.lines[1].after); assert.equal(s.flickr.title(4), TITLES[3])
})

test('Undo all leaves alone a title you changed after it was fixed, and never touches a description', async () => {
  const s = setup()
  await s.runner().run(s.id)
  s.flickr.photos.get('2')!.title = 'Written by hand since'
  s.flickr.photos.get('3')!.description = 'A new description'
  s.flickr.sent = []
  await s.runner().undo(s.id)
  assert.equal(s.flickr.title(2), 'Written by hand since')
  assert.equal(s.flickr.photos.get('3')!.description, 'A new description'); assert.equal(s.flickr.title(3), TITLES[2])
  assert.ok(s.flickr.sent.every(x => x.change.description === undefined))
  assert.equal(s.now().kept, 1)
  assert.equal(batchLine(s.now()).rest, ' · 1 left alone')
})

test('an OK that did nothing is never called saved, stays in Undo\'s reach, and three in a row pause the run', async () => {
  const s = setup(); s.flickr.how = () => 'nothing'
  await s.runner().run(s.id)
  assert.equal(s.now().state, 'paused'); assert.equal(s.now().message, THREE_FAILED)
  assert.deepEqual(s.states(), ['unsure', 'unsure', 'unsure', 'todo', 'todo'])
  assert.equal(s.now().fixed, 0); assert.equal(s.now().canUndo, 3)
  s.flickr.how = () => 'ok'
  await s.runner().run(s.id)
  assert.equal(s.now().state, 'done'); assert.equal(s.now().fixed, 2); assert.equal(s.now().unsure, 3)
})

test('the first "slow down" pauses it, and Resume does that photo first', async () => {
  const s = setup(); s.flickr.how = id => (id === '2' ? 'stop' : 'ok')
  await s.runner().run(s.id)
  assert.equal(s.now().state, 'paused'); assert.match(s.now().message, /slow down/)
  assert.deepEqual(s.states(), ['saved', 'todo', 'todo', 'todo', 'todo'])
  s.flickr.how = () => 'ok'
  await s.runner().run(s.id)
  assert.equal(s.now().fixed, 5)
})

test('a description that changed at the same moment pauses the run and names the photo', async () => {
  const s = setup(); s.flickr.onWrite = id => { if (id === '2') s.flickr.photos.get('2')!.description = 'something else' }
  await s.runner().run(s.id)
  assert.equal(s.now().state, 'paused'); assert.match(s.now().message, /description of “Lakeport, Riverside: Clock Tower”/)
  assert.equal(s.flickr.sent.length, 2)
})

test('cut off in the middle, by a quit or a crash: Resume asks the photo first, whether or not the save went through', async () => {
  for (const landed of [true, false]) {
    const s = setup()
    const editId = textLog(s.db).add('1', { title: TITLES[0], description: s.flickr.photos.get('1')!.description }, { title: s.lines[0].after })
    s.db.prepare("UPDATE title_batch_row SET state = 'sending', edit_id = ? WHERE batch_id = ? AND seq = 0").run(editId, s.id)
    if (landed) s.flickr.photos.get('1')!.title = s.lines[0].after
    await s.runner().run(s.id)
    assert.equal(s.now().fixed, 5)
    assert.equal(s.flickr.sent.filter(x => x.id === '1').length, landed ? 0 : 1)
    await s.runner().undo(s.id)
    assert.equal(s.flickr.title(1), TITLES[0])
  }
  const other = setup()
  const editId = textLog(other.db).add('1', { title: TITLES[0], description: 'd' }, { title: other.lines[0].after })
  other.db.prepare("UPDATE title_batch_row SET state = 'sending', edit_id = ? WHERE batch_id = ? AND seq = 0").run(editId, other.id)
  other.flickr.photos.get('1')!.title = 'Mine'
  await other.runner().run(other.id); await other.runner().undo(other.id)
  assert.equal(other.flickr.title(1), 'Mine')
})

test('whatever fails, wherever, and whatever is pressed next: no photo is called fixed or put back with another title on it, and none has a title nobody chose', async () => {
  const hows: How[] = ['ok', 'nothing', 'error before', 'error after', 'stop', 'no read after']
  for (const first of hows) for (const second of hows) for (const press of ['resume', 'undo', 'finish', 'pause'] as const) for (const at of [0, 1, 4]) {
    const s = setup(); let n = 0
    s.flickr.how = () => (n++ === at ? first : n === at + 2 ? second : 'ok')
    const runner = s.runner({ onChange: () => { if (press === 'pause' && n === at + 1) runner.pause() } })
    await runner.run(s.id)
    const honest = (when: string): void => {
      const rows = s.db.prepare('SELECT photo_id AS id, before, after, state FROM title_batch_row WHERE batch_id = ?').all(s.id) as { id: string; before: string; after: string; state: string }[]
      for (const r of rows) {
        const now = s.flickr.title(r.id), what = `${first}/${second}/${press}/${at} ${when} photo ${r.id} ${r.state}`
        assert.ok(now === r.before || now === r.after, what)
        if (r.state === 'saved') assert.equal(now, r.after, what)
        if (r.state === 'undone' || r.state === 'todo') assert.equal(now, r.before, what)
      }
    }
    honest('after the run')
    if (press === 'finish' && s.now().state === 'paused') titleStore(s.db).setState(s.id, 'done')
    if (press === 'resume' || press === 'pause') { await s.runner().run(s.id); honest('after Resume') }
    s.flickr.how = () => 'ok'
    for (let i = 0; i < 3 && s.now().state !== 'undone'; i++) await s.runner().undo(s.id)
    honest('after Undo all')
    assert.equal(s.now().state, 'undone')
    assert.deepEqual([1, 2, 3, 4, 5].map(i => s.flickr.title(i)), TITLES, `${first}/${second}/${press}/${at}: everything is back`)
  }
})

test('an Undo all that fails partway can be pressed again', async () => {
  const s = setup()
  await s.runner().run(s.id)
  s.flickr.how = () => 'nothing'
  await s.runner().undo(s.id)
  assert.equal(s.now().state, 'undopaused'); assert.equal(s.now().undoFail, 3)
  s.flickr.how = () => 'ok'
  await s.runner().undo(s.id)
  assert.equal(s.now().state, 'undone'); assert.equal(s.now().undone, 5)
  assert.deepEqual([1, 2, 3, 4, 5].map(i => s.flickr.title(i)), TITLES)
})

test('two fixes over the same photo, undone in either order, never put back a title from the wrong one', async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const s = setup(['Lakeport - Pier:  Boat'])
    await s.runner().run(s.id)
    const second = createBatch(s.db, [{ photoId: '1', before: 'Lakeport - Pier: Boat', after: 'Lakeport - Pier: Boats', kinds: [] }])
    await s.runner().run(second)
    const ids = [s.id, second]
    for (const i of order) await s.runner().undo(ids[i])
    assert.equal(s.flickr.title(1), order[0] === 1 ? 'Lakeport - Pier:  Boat' : 'Lakeport - Pier: Boat', 'the first alone leaves a later change; both, newest first, go all the way back')
  }
})

test('a title put back by hand first is not touched by Undo all', async () => {
  const s = setup()
  await s.runner().run(s.id)
  const editId = (s.db.prepare('SELECT edit_id AS e FROM title_batch_row WHERE batch_id = ? AND seq = 0').get(s.id) as { e: number }).e
  await undoText(textLog(s.db), s.flickr, editId)
  s.flickr.sent = []
  await s.runner().undo(s.id)
  assert.ok(!s.flickr.sent.some(x => x.id === '1')); assert.equal(s.now().undone, 5)
})

test('Pause finishes the photo in hand, Stop keeps what is fixed, and a pause on the last photo is the end', async () => {
  const s = setup(); let done = 0
  const r = s.runner({ onChange: c => { if (c.last && ++done === 2) r.pause() } })
  await r.run(s.id)
  assert.equal(s.now().state, 'paused'); assert.deepEqual(s.states(), ['saved', 'saved', 'todo', 'todo', 'todo'])
  const stop = s.runner({ onChange: c => { if (c.last) stop.stop() } })
  await stop.run(s.id)
  assert.equal(s.now().state, 'done'); assert.equal(s.now().notReached, 2); assert.equal(s.now().canUndo, 3)
  assert.equal(batchLine(s.now()).rest, ' · stopped with 2 to go')
  const last = setup(['Lakeport -  Pier']); const lr = last.runner({ onChange: c => { if (c.last) lr.pause() } })
  await lr.run(last.id)
  assert.equal(last.now().state, 'done')
})

test('it goes at most one photo every four seconds, and waits when Flickr\'s hour is nearly used', async () => {
  const s = setup(); let clock = 0; const starts: number[] = []
  const write = s.flickr.write.bind(s.flickr); s.flickr.write = async (id, c) => { starts.push(clock); clock += 900; await write(id, c) }
  let full = 0; const waits: boolean[] = []
  await s.runner({ now: () => clock, sleep: async ms => { clock += ms }, shouldWait: () => full++ < 3, onChange: c => { waits.push(c.waiting) } }).run(s.id)
  assert.ok(starts.slice(1).every((t, i) => t - starts[i] === 4000), String(starts))
  assert.ok(starts[0] >= 30_000, 'waited for the limit first'); assert.ok(waits.includes(true))
})

test('a title saved by hand during a run goes next', async () => {
  const s = setup(); const queue = oneAtATime(); const order: string[] = []
  const write = s.flickr.write.bind(s.flickr)
  s.flickr.write = async (id, c) => { order.push(id); if (id === '2') void queue.run(async () => { order.push('hand') }); await write(id, c) }
  await s.runner({ line: async job => { while (queue.pending > 0) await queue.idle(); return queue.run(job) } }).run(s.id)
  assert.deepEqual(order, ['1', '2', 'hand', '3', '4', '5'])
})

test('Start is refused, changing nothing, for a missing or wrong list of photos to leave out, or a count that does not match', () => {
  const lines = linesOf(TITLES)
  assert.equal(linesToStart(lines, [], 5)?.length, 5)
  assert.deepEqual(linesToStart(lines, ['2'], 4)?.map(l => l.photoId), ['1', '3', '4', '5'])
  for (const [out, n] of [[undefined, 5], [null, 5], ['2', 4], [{}, 5], [[2], 4], [['99'], 5], [['2', '2'], 4], [['2'], 5], [[], 4], [[], undefined], [['1', '2', '3', '4', '5'], 0]] as [unknown, unknown][]) assert.equal(linesToStart(lines, out, n), null, JSON.stringify([out, n]))
})

test('the window never sends a title for many photos, and the calls to check are apart', () => {
  const main = readFileSync(join(process.cwd(), 'src/main/titleBatch.ts'), 'utf8'), pre = readFileSync(join(process.cwd(), 'src/preload/index.ts'), 'utf8')
  assert.match(pre, /startTitleFixes: \(checkId: number, leaveOut: string\[\], count: number\)/)
  assert.match(main, /'titleBatch:checkAll'/); assert.match(main, /'titleBatch:checkSome'/)
  assert.ok(!/logError\([^)]*(title|photoId|before|after)\b[^')]*\)/.test(main.replace(/'[^']*'/g, "''")), 'no title or photo number in the log file')
})

test('left out of the check, with a reason: joined emoji, right-to-left with an invisible mark, garbled, nothing left, nothing to change; a very long title is fine', () => {
  const skip = (t: string): string => { const p = tidyPlan(t, TIDY_DEFAULT); return 'skip' in p ? p.skip : 'fixed' }
  assert.equal(skip('Lakeport  \u{1F468}\u200D\u{1F469}\u200D\u{1F467}'), 'joiner')
  assert.equal(skip('\u05E9\u05DC\u05D5\u05DD\u200F  Lakeport'), 'direction')
  assert.equal(skip('\u200B'), 'empty'); assert.equal(skip(' , '), 'empty')
  assert.equal(skip('Lakeport'), 'same')
  assert.equal(skip(`${'Old Mill '.repeat(200)} Pier`), 'fixed')
})

test('a save by hand that Flickr says OK to and never shows is not called saved, and an ignored Undo can be pressed again', async () => {
  const s = setup(); const log = textLog(s.db), quick = async (): Promise<void> => undefined
  s.flickr.how = () => 'nothing'
  const r = await saveText(log, s.flickr, ME, { photoId: '1', opened: { ...s.flickr.photos.get('1')! }, change: { title: 'New' } }, quick)
  assert.ok(!r.ok && r.why === 'unsure' && r.message === NOT_SHOWN)
  s.flickr.how = () => 'ok'
  const ok = await saveText(log, s.flickr, ME, { photoId: '2', opened: { ...s.flickr.photos.get('2')! }, change: { title: 'New' } }, quick)
  assert.ok(ok.ok && ok.editId)
  s.flickr.how = () => 'nothing'
  assert.equal((await undoText(log, s.flickr, ok.ok ? ok.editId! : 0, quick)).ok, false)
  s.flickr.how = () => 'ok'
  assert.equal((await undoText(log, s.flickr, ok.ok ? ok.editId! : 0, quick)).ok, true)
  assert.equal(s.flickr.title(2), TITLES[1])
})

test('what the window sends to save one photo is checked for its shape', () => {
  assert.deepEqual(textShape({ title: 'a', description: '', extra: 1 }, true), { title: 'a', description: '' })
  assert.deepEqual(textShape({ title: 'a' }, false), { title: 'a' })
  for (const bad of [null, 'a', [], { title: 1 }, { title: 'a' }]) assert.equal(textShape(bad, true), null)
})

test('a restore from a backup clears the saved fixes, and a backup never holds them', async () => {
  const s = setup(); await s.runner().run(s.id)
  assert.equal(earlierBatches(s.db).length, 1)
  restoreTables(s.db, { account: { nsid: ME }, tables: {} } as unknown as Parameters<typeof restoreTables>[1], ME)
  assert.equal(earlierBatches(s.db).length, 0)
  assert.ok(!/'title_batch/.test(readFileSync(join(process.cwd(), 'src/main/backup.ts'), 'utf8').split('BACKUP_TABLES = [')[1].split(']')[0]))
})

test('quit, sign-out, restore, library updates, counting and tag edits all know about a run', () => {
  const src = (f: string): string => readFileSync(join(process.cwd(), 'src/main', f), 'utf8')
  assert.match(src('index.ts'), /const titles = n === 0 \? titleBatchRunning\(\) : null/)
  assert.match(src('index.ts'), /pauseTitleBatch\(QUIT_PAUSED\), pauseTagEditForQuit\(\)/)
  assert.match(src('index.ts'), /await pauseTitleBatch\(\)/)
  assert.match(src('index.ts'), /if \(titleBatchGoing\(\)\) return 'Titles are being fixed\. Wait for that to finish, then restore/)
  assert.match(src('tagIndex.ts'), /if \(!scanning && longEditGoing\('titles'\)\) \{\s*if \(!silent\) \{\s*asked = \{ mode: [^\n]*\n\s*throw new Error\(UPDATE_WAITS\)/)
  // An Update or Rebuild pressed meanwhile is remembered, for the same account only, and is the one that runs afterward
  assert.match(src('tagIndex.ts'), /asked\?\.opened === dbGeneration\(\) && asked\.mode === 'full' \? 'full' : mode/)
  assert.match(src('tagIndex.ts'), /want\.opened !== dbGeneration\(\)\) \{ refreshAfterChange\(getWindow\); return \}\s*followUp\.ask\(\(\) => \{ if \(want\.opened === dbGeneration\(\)\) try \{ startTagScan\(want\.mode, getWindow\)/)
  // A restore asks again whether something is running once its safety copy is saved
  assert.match(src('backupIpc.ts'), /await writeBackup\(db, savedCurrent[\s\S]*?const now = deps\.busy\(\)[^\n]*\n\s*if \(now\) return \{ error: now \}\s*try \{\s*ensureAllTables\(db\)\s*restoreTables/)
  assert.match(src('titleBatch.ts'), /holdCounting\(\(\) => \(titleBatchGoing\(\) \? 'edit' : ''\)\)/)
  assert.match(src('titleBatch.ts'), /if \(longEditGoing\('tags'\)\) return TAGS_BUSY/)
  assert.match(src('tagEdit.ts'), /if \(titles && found\.ids\.length > 1\) return/)
  assert.match(src('tagEdit.ts'), /if \(titlesFirst\(runId\)\) return \{ ok: false, message: TITLES_BUSY \}/)
})

test('the words: time, the button at the top, and the finish line', async () => {
  assert.equal(titleTime(1), 'less than a minute'); assert.equal(titleTime(120), 'about 8 minutes'); assert.equal(titleTime(15), 'about 1 minute'); assert.equal(titleTime(860), 'about 55 minutes')
  const s = setup()
  assert.equal(batchPill(s.now()), 'Titles paused · 0 of 5')
  await s.runner().run(s.id)
  assert.equal(batchPill(s.now()), ''); assert.deepEqual(batchLine(s.now()), { main: '5 titles fixed', rest: '' })
  assert.deepEqual(batchAt(s.now()), { at: 5, of: 5 })
  await s.runner().undo(s.id)
  assert.deepEqual(batchLine(s.now()), { main: '5 titles put back', rest: '' })
})

test('how it ends: its box has Undo all beside Close, and the button at the top says so until someone looks (3.42 UAT)', async () => {
  const s = setup()
  assert.equal(batchEnded(s.now()), false)
  await s.runner().run(s.id)
  const done = s.now()
  assert.ok(batchEnded(done)); assert.equal(batchEnd(done), 'Titles fixed'); assert.equal(batchEndPill(done), 'Titles fixed'); assert.equal(batchLook(done), 0)
  assert.equal(batchEndPill({ ...done, unsure: 1 }), 'Titles fixed · 1 to check')
  assert.equal(batchLook({ ...done, left: 2, unsure: 1 }), 3)
  assert.equal(batchEnd({ ...done, fixed: 0 }), 'No titles fixed'); assert.equal(batchEnd({ ...done, fixed: 1 }), 'Title fixed')
  await s.runner().undo(s.id)
  assert.equal(batchEnd(s.now()), 'Titles put back'); assert.equal(batchLook({ ...s.now(), kept: 1 }), 1)
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/TitleFixes.tsx'), 'utf8')
  assert.match(card, /\{ended \? <>\{p\.canUndo > 0 && <button style=\{quietBtn\} onClick=\{\(\) => setOver\('undo'\)\}>Undo all…<\/button>\}<button key="close" style=\{primaryBtn\}/, 'Close keeps its place')
  assert.match(card, /return p && batchPill\(p\) \?/, 'one that has ended never holds up the Fix buttons')
  assert.doesNotMatch(card, />Earlier title fixes|You can close this box/)
})

test('the fixed title shows what changed, and never shows a title other than the one sent', () => {
  for (const l of linesOf([...TITLES, 'Lakeport ,: Pier  “North”', 'Lakeport - Cafe\u0301:  Pier', 'Old\u200B Mill'])) assert.equal(markFixed(l.before, l.after, l.kinds).map(x => x.text).join(''), l.after)
  assert.deepEqual(markFixed('Old  Mill', 'Old Mill', ['space']).filter(x => x.kind).map(x => x.text), [' '])
})

test('in the check, a title with two kinds of slip is listed once, under the rarer one', () => {
  const g = groupLines(linesOf(TITLES))
  assert.deepEqual(g.map(x => [x.kind, x.lines.length]), [['space', 3], ['comma', 1], ['curly', 1]])
  assert.deepEqual(groupLines(linesOf(['Cafe\u0301  Lakeport'])).map(x => x.kind), ['space'], 'accents every save joins are not why it is here')
})

// ── From Vera's check of the built code (docs/reviews/security-3.42-built.md) ──
const cutOff = (s: ReturnType<typeof setup>): number => {
  const editId = textLog(s.db).add('1', { title: TITLES[0], description: s.flickr.photos.get('1')!.description }, { title: s.lines[0].after })
  s.db.prepare("UPDATE title_batch_row SET state = 'sending', edit_id = ? WHERE batch_id = ? AND seq = 0").run(editId, s.id)
  return editId
}

test('a photo cut off mid-save that can never be read again does not hold up the rest', async () => {
  const s = setup(); cutOff(s); s.flickr.readFails = id => id === '1'
  await s.runner().run(s.id)
  assert.equal(s.now().state, 'done'); assert.deepEqual(s.states(), ['unsure', 'saved', 'saved', 'saved', 'saved'])
  assert.equal(s.now().canUndo, 5)
})

test('a title put back by hand after a crash is not changed again by Resume', async () => {
  for (const landed of [true, false]) {
    const s = setup(), editId = cutOff(s)
    if (landed) s.flickr.photos.get('1')!.title = s.lines[0].after
    assert.equal((await undoText(textLog(s.db), s.flickr, editId, noWait)).ok, true)
    await s.runner().run(s.id)
    assert.equal(s.flickr.title(1), TITLES[0]); assert.equal(s.states()[0], 'changed')
    assert.equal(batchLine(s.now()).main, '4 titles fixed')
  }
})

test('Undo of a save that lands late takes the new title off again', async () => {
  const s = setup(); s.flickr.how = () => 'nothing'
  await s.runner().run(s.id)
  assert.equal(s.now().state, 'paused'); s.flickr.how = () => 'ok'
  let late = false
  await s.runner({ sleep: async () => { if (!late) { late = true; s.flickr.photos.get('1')!.title = s.lines[0].after } } }).undo(s.id)
  assert.equal(late, true); assert.equal(s.flickr.title(1), TITLES[0]); assert.equal(s.now().state, 'undone')
})

test('a description that moves pauses it after a crash and during Undo all too; one changed by hand before Undo does not', async () => {
  const s = setup(); cutOff(s); Object.assign(s.flickr.photos.get('1')!, { title: s.lines[0].after, description: 'moved' })
  await s.runner().run(s.id)
  assert.equal(s.now().state, 'paused'); assert.match(s.now().message, /description of/); assert.equal(s.states()[0], 'saved')
  await s.runner().run(s.id); assert.equal(s.now().fixed, 5)
  s.flickr.onWrite = id => { if (id === '2') s.flickr.photos.get('2')!.description = 'moved' }
  await s.runner().undo(s.id)
  assert.equal(s.now().state, 'undopaused'); assert.match(s.now().message, /description of/); assert.equal(s.now().undone, 2)
  await s.runner().undo(s.id); assert.equal(s.now().state, 'undone')
})

test('told to slow down right after a title was put back: it is not counted as still fixed', async () => {
  const s = setup(['Lakeport -  Pier']); await s.runner().run(s.id)
  const read = s.flickr.read.bind(s.flickr)
  s.flickr.onWrite = () => { s.flickr.read = async () => { throw new StopEdit('Flickr is asking us to slow down.') } }
  await s.runner().undo(s.id)
  assert.equal(s.states()[0], 'undofail'); assert.match(s.now().message, /slow down/)
  s.flickr.read = read; s.flickr.onWrite = () => undefined
  await s.runner().undo(s.id); assert.equal(s.now().state, 'undone')
})

test('a stray emoji marker is marked in the check, and a real emoji is not', () => {
  assert.deepEqual(markSlips('Lakeport\uFE0F Pier', ['hidden']).filter(x => x.kind).map(x => x.kind), ['hidden'])
  assert.equal(markSlips('Lakeport \u2764\uFE0F Pier', ['hidden']).some(x => x.kind), false)
})

test('signing out or quitting starts nothing new, and an old run that ends late never ends the new one', () => {
  const src = readFileSync(join(process.cwd(), 'src/main/titleBatch.ts'), 'utf8')
  assert.match(src, /if \(current\?\.runner !== runner\) return[\s\S]{0,400}if \(leaving\) return[^\n]*\n\s*updateAfterTitles\(getWindow\)[^\n]*\n\s*longEditEnded\('titles'\)/)
  assert.match(src, /c\.leaving = true\s*c\.runner\.pause\(\)/)
})
