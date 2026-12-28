import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { openDatabase, getDb } from '../src/main/database'
import { libraryTables } from './helpers'
import * as line from '../src/main/editLine'
import { registerEngine, type LineEngine } from '../src/main/editLine'
import { batchProgress, ensureTitleBatchTables } from '../src/main/titleBatch'
import { ensureTextEditTable } from '../src/main/textEdit'
import { dbStore, ensureTagEditTables, registerTagEngine } from '../src/main/tagEdit'
import { LEFT_SINCE_NOTE, OTHERS_TAGS_NOTE } from '../src/main/tagEditRun'
import { restoreTables } from '../src/main/backup'
import { anyChanges, changesPage, leftPhotos, undoChange } from '../src/main/history'
import { dayWord, singlesName, timeOf, type GroupChange, type SinglesChange } from '../src/shared/history'
import { UndoEditCard, undoAsk } from '../src/renderer/components/EditQueue'
import { pushDialog, popDialog, isTopDialog } from '../src/renderer/ui/dialogStack'
import { joinViewers, viewerOver } from '../src/renderer/ui/viewerStack'
import { doneLine, type LineDone } from '../src/shared/editLine'
import { finishLines } from '../src/shared/tagEdit'
import type { TagEditProgress } from '../src/shared/types'

// 3.45: History's list of what was changed on Flickr (#783) and the photos an edit left alone (#732). Vera's rules 23 to 32 and 38
// (docs/reviews/security-3.45-start.md). Every title and tag is made up.

const ME = '1@N01', DAY = 86_400_000, NOON = new Date(2026, 5, 10, 12).getTime()
let account = 0
const d = (): NonNullable<ReturnType<typeof getDb>> => getDb()!
const undone: string[] = []
beforeEach(() => {
  openDatabase(`history345-${process.pid}-${account++}@N00`)
  libraryTables(d())
  d().exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  ensureTagEditTables(); ensureTitleBatchTables(d()); ensureTextEditTable(d())
  line.editingCheck(() => undefined); line.lineStays(); undone.length = 0
  registerTagEngine(() => { throw new Error('nothing runs here') }, () => null)
  registerEngine('titles', { working: () => null, unfinished: () => [], begin: () => ({ drop: '' }), go: () => undefined, goesBack: () => false, turnBack: id => { undone.push(`titles ${id}`) }, pause: () => undefined, stop: () => undefined,
    resumeWhy: () => '', finish: () => '', undoWhy: () => '', undoCount: id => batchProgress(d(), id)?.canUndo ?? 0, progress: id => { const p = batchProgress(d(), id); return p ? { titles: p } : {} }, item: () => ({ name: 'Two spaces in a row' }), seen: () => undefined } as LineEngine)
})
/** A tag edit that has ended. each: a photo and how it went. */
function tags(at: number, from: string[], to: string[], each: Record<string, { status?: string; before?: string[]; after?: string[]; note?: string }>, kind = ''): number {
  const id = dbStore.createRun(from, to, Object.keys(each), kind as '')
  for (const [photoId, r] of Object.entries(each)) dbStore.saveRow(id, { photoId, status: (r.status ?? 'changed') as 'changed', before: r.before ?? from, after: r.after ?? to, note: r.note })
  dbStore.setState(id, 'done')
  d().prepare('UPDATE tag_edit_run SET created = ? WHERE id = ?').run(at, id)
  return id
}
function title(at: number, photoId: string, before: string, after: string, status = 'saved', sent: object = { title: after }): number {
  return Number(d().prepare('INSERT INTO text_edit (created, photo_id, before_json, sent_json, after_json, status) VALUES (?, ?, ?, ?, ?, ?)')
    .run(at, photoId, JSON.stringify({ title: before, description: '' }), JSON.stringify(sent), JSON.stringify({ title: after, description: '' }), status).lastInsertRowid)
}
/** Titles fixed together, each with its own line in text_edit, as the app saves them. */
function titles(at: number, each: [string, string, string, string?][]): number {
  const id = Number(d().prepare("INSERT INTO title_batch (created, kind, state) VALUES (?, 'spacing', 'done')").run(at).lastInsertRowid)
  each.forEach(([p, before, after, state], i) => d().prepare('INSERT INTO title_batch_row (batch_id, seq, photo_id, before, after, state, edit_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, i, p, before, after, state ?? 'saved', title(at, p, before, after)))
  return id
}
const groups = (find = ''): GroupChange[] => changesPage(50, find).rows.filter((r): r is GroupChange => r.how === 'group')

test('everything changed on Flickr is listed newest first; titles saved one after another on a day are one line, and a title fixed with others is in its group only', () => {
  assert.equal(anyChanges(d()), false); assert.deepEqual(changesPage(50, '').rows, [])
  title(NOON, 'p1', 'Old  Mill', 'Old Mill'); title(NOON + 1000, 'p2', 'Lakport', 'Lakeport')
  tags(NOON + 2000, ['harbro'], ['Harbor'], { p1: {} })
  title(NOON + 3000, 'p3', 'a', 'b')
  titles(NOON + 4000, [['p4', 'x  y', 'x y'], ['p5', 'z  z', 'z z']])
  title(NOON + DAY, 'p6', 'c', 'd'); title(NOON + DAY + 1, 'p7', 'e', 'f')
  tags(NOON + 5000, ['none'], ['nothing'], { p1: { status: 'skipped' } })   // it changed nothing
  const rows = changesPage(50, '').rows
  assert.deepEqual(rows.map(r => (r.how === 'singles' ? r.items.length : r.done.kind)), [2, 'titles', 1, 'tags', 2])
  assert.equal(anyChanges(d()), true)
  assert.equal((rows[0] as SinglesChange).items[0].title, 'f')
  const first = changesPage(2, ''); assert.equal(first.rows.length, 2); assert.equal(first.more, true); assert.equal(changesPage(5, '').more, false)
  assert.deepEqual(changesPage(2, '', 2).rows.map(r => r.key), rows.slice(2, 4).map(r => r.key), 'Show more reads only the next ones')
  for (const odd of [undefined, -1, 'x', 1e9]) assert.equal(changesPage(odd, null).rows.length, 5)
})

test('find looks in tags, in old and new titles, with accents and capitals ignored', () => {
  tags(NOON, ['Café Verde'], ['Cafe Verde'], { p1: {} }); titles(NOON + 1, [['p4', 'Lakport  pier', 'Lakport pier']]); title(NOON + 2, 'p5', 'Old Mlil', 'Old Mill'); title(NOON + 3, 'p6', 'Harbor', 'Harbor view')
  const kinds = (f: string): string[] => changesPage(50, f).rows.map(r => (r.how === 'singles' ? r.items.map(i => i.title).join() : r.done.kind))
  assert.deepEqual(kinds('cafe'), ['tags']); assert.deepEqual(kinds('CAFÉ'), ['tags']); assert.deepEqual(kinds('lakport'), ['titles']); assert.deepEqual(kinds('mlil'), ['Old Mill']); assert.deepEqual(kinds('zzz'), [])
  assert.deepEqual(kinds('  '), ['Harbor view,Old Mill', 'titles', 'tags'])
})

test('Undo is worked out photo by photo: off only when later edits changed every photo, and back once those are undone (rules 26 and 27)', () => {
  const a = tags(NOON, ['harbro'], ['Harbor'], { p1: {}, p2: {} })
  const row = (id: number): GroupChange => groups().find(g => g.done.ref === id)!
  tags(NOON + 1, ['pier'], ['Pier'], { p1: { before: ['Harbor', 'pier'], after: ['Harbor', 'Pier'] } })
  assert.equal(row(a).done.undoOff, undefined, 'an edit of another tag is in nobody’s way')
  tags(NOON + 2, ['Harbor'], ['Harbour'], { p1: {} })
  assert.equal(row(a).done.undoOff, undefined, 'one photo can still go back')
  const c = tags(NOON + 3, ['Harbor'], ['Harbour'], { p2: {} })
  assert.equal(row(a).done.undoOff, 'Later edits changed all of these photos.')
  d().prepare("UPDATE tag_edit_row SET status = 'undone' WHERE run_id = ?").run(c); dbStore.setState(c, 'undone')
  assert.equal(row(a).done.undoOff, undefined)
  assert.equal(row(c).done.back, true); assert.notEqual(row(c).undoneAt, undefined); assert.equal(row(a).undoneAt, undefined)
})

test('photos an Undo left alone are offered again, by themselves (rule 30, Vera, built review S1)', () => {
  const a = tags(NOON, ['harbro'], ['Harbor'], { p1: { status: 'undone' }, p2: { status: 'undone' }, p3: { note: LEFT_SINCE_NOTE } }); dbStore.setState(a, 'undone')
  const row = (id: number): GroupChange => groups().find(g => g.done.ref === id && g.done.kind === 'tags')!
  assert.deepEqual([row(a).done.back, row(a).rest, row(a).undoneAt !== undefined], [true, 1, true])
  assert.equal(undoAsk({ ...row(a).done, back: false }).count, 1)
  const later = tags(NOON + 1, ['Harbor'], ['Harbour'], { p3: {} })
  assert.equal(row(a).rest, undefined, 'the later edit is in its way')
  d().prepare("UPDATE tag_edit_row SET status = 'undone' WHERE run_id = ?").run(later); dbStore.setState(later, 'undone'); assert.equal(row(a).rest, 1); assert.equal(row(later).rest, undefined)
  assert.equal(undoChange('tags', a, 1).ok, true); assert.equal(undoChange('tags', a, 3).ok, false)
  const t = titles(NOON + 2, [['p4', 'x  y', 'x y', 'undone'], ['p5', 'z  z', 'z z', 'kept']]), b = groups().find(g => g.done.kind === 'titles' && g.done.ref === t)!
  assert.deepEqual([b.done.back, b.rest], [true, 1])
})

test('an Undo is asked for by kind, number and the count that was shown: tag edit 1 and title fix 1 are never mixed up (rule 24)', () => {
  const t = tags(NOON, ['harbro'], ['Harbor'], { p1: {}, p2: {} }), b = titles(NOON + 1, [['p4', 'x  y', 'x y'], ['p5', 'q  q', 'q q'], ['p6', 'r  r', 'r r']])
  assert.equal(t, b)
  assert.equal(undoChange('titles', b, 2).ok, false, 'that is the count of the tag edit'); assert.equal(undoChange('tags', t, 3).ok, false)
  for (const bad of [['other', 1, 2], ['tags', '1', 2], ['tags', 99, 0], ['tags', 1.5, 2], [null, null, null]] as const) assert.equal(undoChange(bad[0], bad[1], bad[2]).ok, false)
  assert.deepEqual(undone, [])
  assert.equal(line.lineStatus().waiting.length, 0, 'nothing joined the queue')
})

test('a title saved on its own: undone, edited again later, and a description are each said', () => {
  const a = title(NOON, 'p1', 'one', 'two'), b = title(NOON + 1, 'p1', 'two', 'three'); title(NOON + 2, 'p2', 'x', 'y', 'undone'); title(NOON + 3, 'p1', 'three', 'three', 'saved', { description: 'new' })
  const items = (changesPage(50, '').rows[0] as SinglesChange).items, of = (id: number) => items.find(i => i.editId === id)!
  assert.match(of(a).no ?? '', /edited again later/); assert.equal(of(b).no, undefined, 'a later change of the description leaves the title’s Undo')
  assert.deepEqual([items[0].what, items[1].undone, items[1].title], ['Description edited', true, 'x'])
  d().prepare("UPDATE text_edit SET status = 'undone' WHERE id = ?").run(b)
  assert.equal((changesPage(50, '').rows[0] as SinglesChange).items.find(i => i.editId === a)!.no, undefined)
  assert.equal(singlesName(items), '4 titles and descriptions, edited one at a time'); assert.equal(singlesName(items.slice(1)), '3 titles, edited one at a time')
})

test('the photos left alone come from the edit’s own record, each with its reason, and only ones still in the library (#732, rule 38)', () => {
  const id = tags(NOON, ['harbro'], ['Harbor'], { p1: {}, p2: { status: 'skipped', note: `${OTHERS_TAGS_NOTE}: harbro` }, p3: { status: 'toomany' }, p4: { status: 'failed' }, p5: { status: 'skipped', note: 'Already right.' }, p6: { status: 'failed' }, p7: { note: LEFT_SINCE_NOTE } })
  for (const p of ['p1', 'p2', 'p3', 'p4', 'p5', 'p7']) d().prepare('INSERT INTO tag_indexed_photo VALUES (?, 1, 1)').run(p)
  const r = leftPhotos('tags', id, false)
  assert.deepEqual(r.photos.map(p => p.id), ['p2', 'p3', 'p4']); assert.equal(r.gone, 1)
  assert.match(r.photos[0].why, /^Left alone: someone else added “.+”$/); assert.equal(r.photos[1].why, 'Left alone: Flickr’s limit is 75 tags')
  assert.deepEqual(leftPhotos('tags', id, true).photos, [{ id: 'p7', why: 'Left alone: its tags have changed since' }])
  const t = titles(NOON, [['p1', 'a', 'b'], ['p2', 'c', 'd', 'changed']])
  assert.deepEqual(leftPhotos('titles', t, false).photos.map(p => p.id), ['p2'])
  for (const bad of ['x', '__proto__', null]) assert.deepEqual(leftPhotos(bad, id, false), { photos: [], gone: 0 })
})

test('an edit from before 3.38 doesn’t blame its own tag for photos that had any tag someone else added (Tess, 3.45)', () => {
  const old = tags(NOON, ['Cafe'], ['Café'], { p1: {}, p2: { status: 'skipped', note: `${OTHERS_TAGS_NOTE}: Smith, 1894.` } }), now = tags(NOON + 1, ['Cafe'], ['Café'], { p1: {}, p2: { status: 'skipped', note: `${OTHERS_TAGS_NOTE}: cafe.` } })
  d().prepare('INSERT INTO tag_indexed_photo VALUES (?, 1, 1)').run('p2')
  assert.deepEqual([old, now].map(id => leftPhotos('tags', id, false).photos[0].why), ['Left alone: it has tags someone else added', 'Left alone: someone else added “cafe”'])
  const says = (id: number): string => finishLines(groups().find(g => g.done.ref === id)!.done.tags!).join(' ')
  assert.match(says(old), /1 photo left alone, because someone else added tags to it too\. FlickrFetch can change photos like this now\./); assert.match(says(now), /someone else added this tag to it/)
})

test('a tag with a comma in its name is still named as the one someone else added (Vera, 3.45)', () => {
  const id = tags(NOON, ['Lakeport, Ohio'], ['Lakeport'], { p1: {}, p2: { status: 'skipped', note: `${OTHERS_TAGS_NOTE}: Lakeport, Ohio.` } }), old = tags(NOON + 1, ['Lakeport, Ohio'], ['Lakeport'], { p1: {}, p2: { status: 'skipped', note: `${OTHERS_TAGS_NOTE}: East Lakeport, Ohio.` } })
  d().prepare('INSERT INTO tag_indexed_photo VALUES (?, 1, 1)').run('p2')
  assert.deepEqual([id, old].map(r => leftPhotos('tags', r, false).photos[0].why), ['Left alone: someone else added “Lakeport, Ohio”', 'Left alone: it has tags someone else added'])
  assert.match(finishLines(groups().find(g => g.done.ref === id)!.done.tags!).join(' '), /someone else added this tag to it/)
})

test('after a backup is restored the list says why groups of titles are missing (rule 32)', () => {
  titles(NOON, [['p1', 'a', 'b']])
  assert.equal(changesPage(50, '').restoredAt, undefined)
  restoreTables(d(), { account: { nsid: ME }, tables: {} } as unknown as Parameters<typeof restoreTables>[1], ME)
  assert.ok((changesPage(50, '').restoredAt ?? 0) > 0)
})

test('the question before an Undo says what will happen: new tags come off, changed tags go back, titles go back', () => {
  Object.assign(globalThis, { window: { flickrAPI: { getEditLine: async () => null, onEditLine: () => () => undefined }, addEventListener: () => undefined, removeEventListener: () => undefined } })
  const p = (o: Partial<TagEditProgress>): TagEditProgress => ({ runId: 1, state: 'done', message: '', total: 9, done: 9, changed: 9, skipped: 0, tooMany: 0, failed: 0, undone: 0, ...o })
  const ask = (tagsP: TagEditProgress): string => renderToStaticMarkup(React.createElement(UndoEditCard, { edit: undoAsk({ kind: 'tags', name: 'X', back: false, tags: tagsP }), onClose: () => undefined, onStarted: () => undefined, go: async () => ({ ok: true as const }) }))
  const added = ask(p({ from: ['Café Verde', 'Fête du Port'], to: ['Café Verde', 'Cafe Verde', 'Fête du Port', 'Fete du Port'], adds: true, kind: 'group' }))
  assert.match(added, /Take the new tags off 9 photos\?/); assert.match(added, /Only the tags this edit added come off\. The ones you had before stay\. Photos changed since are left alone\./); assert.match(added, />Take them off</)
  const one = ask(p({ changed: 1, from: [], to: ['Pier'], adds: true, kind: 'add' }))
  assert.match(one, /Take the new tag off 1 photo\?/); assert.match(one, />Take it off</)
  assert.match(ask(p({ from: ['a'], to: ['b'] })), /Put tags back on 9 photos\?[\s\S]*They get back the tags they had before\. Photos changed since are left alone\./)
  assert.match(ask(p({ kind: 'others', from: [], to: [] })), /They go back as your own tags/)
})

test('days and times read the way people say them', () => {
  const now = new Date(2026, 11, 27, 0, 30).getTime()
  assert.deepEqual([now, now - 3_600_000, new Date(2026, 11, 21, 9).getTime(), new Date(2025, 11, 21, 9).getTime()].map(t => dayWord(t, now)), ['Today', 'Yesterday', 'December 21', 'December 21, 2025'])
  assert.equal(timeOf(new Date(2026, 0, 1, 14, 5).getTime()).replace(/\s/g, ' '), '2:05 PM')
})

test('Esc and Tab belong to a photo opened from a box, not the box under it (#732)', () => {
  const box = pushDialog()
  assert.equal(viewerOver(box), false)
  const seat = joinViewers()
  assert.equal(viewerOver(box), true); assert.equal(seat.isTop(), true, 'the photo hears the keys')
  const over = pushDialog()   // Edit tags…, opened over the photo
  assert.equal(viewerOver(over), false); assert.equal(seat.isTop(), false); assert.equal(isTopDialog(over), true)
  popDialog(over); seat.leave()
  assert.equal(viewerOver(box), false); popDialog(box)
})

test('the keyboard stays in the box on screen, and Esc clears the search before it closes History (Clara, 3.45)', () => {
  const src = (f: string): string => readFileSync(`src/renderer/${f}`, 'utf8')
  assert.match(src('ui/Dialog.tsx'), /querySelectorAll<HTMLElement>\('\[data-dialog\]'\)\]\.filter\(o => o !== el && seen\(o\)\)\.pop\(\) \?\? first\('\[data-focus-home\]'\)/, 'a screen still open under a box gets the focus before anything behind it')
  assert.match(src('components/EditQueue.tsx'), /if \(!document\.querySelector\('\[data-dialog\]'\)\) \(button\.current/)
  const list = src('components/ChangesList.tsx')
  assert.match(list, /e\.key === 'Escape' && typed\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); setTyped\(''\)/)
  for (const f of ['components/ChangesList.tsx', 'components/LeftPhotosButton.tsx']) assert.doesNotMatch(src(f), / disabled=/, 'a button that turns off loses the keyboard')
})

test('the 3.45 fix pass: History’s search boxes keep the keyboard, the short line of an old edit doesn’t blame its tag, and an undone edit opens what it left', () => {
  const list = readFileSync('src/renderer/components/ChangesList.tsx', 'utf8'), panel = readFileSync('src/renderer/components/HistoryPanel.tsx', 'utf8')
  assert.match(list, /!find && !typed && !was\.current\) return <EmptyState/)
  assert.match(panel, /e\.key === 'Escape' && \(titleFilter \|\| photoIdQuery\)/)
  const p = { runId: 1, state: 'done', total: 3, changed: 2, skipped: 1, tooMany: 0, failed: 0, undone: 0, othersTags: 1, from: ['a'], to: ['b'] } as unknown as TagEditProgress
  const d = { id: 1, kind: 'tags', ref: 1, name: 'x', back: false, tags: p } as unknown as LineDone
  assert.match(doneLine(d).rest, /1 left alone: someone else’s tag/); assert.match(doneLine({ ...d, tags: { ...p, othersAny: true } }).rest, /1 left alone: someone else added tags/)
  assert.match(readFileSync('src/renderer/components/EditQueue.tsx', 'utf8'), /undoLeft \|\| !d\.back \? \{ back: d\.back, n: undoLeft \} : \{ back: false, n: lineLook\(\{ \.\.\.d, back: false \}\) \}/)
})
test('the ring round a button in a group isn’t covered by the next one (3.45 UAT)', () => {
  assert.match(readFileSync('src/renderer/ui/kit.ts', 'utf8'), /segBtn: CSSProperties = \{\s*\['--ff-seg'/)
  assert.match(readFileSync('src/renderer/index.html', 'utf8'), /button\[style\*="--ff-seg"\]:focus-visible \{ position: relative; z-index: 1; \}/)
})
