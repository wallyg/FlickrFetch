import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanTag } from '../src/shared/tags'
import { alsoAdds, longRunNotice, respellTooBig } from '../src/shared/tagEdit'
import { TagEditor, StopEdit, TagLimitError, NOT_CARRIED_NOTE, STUCK_MESSAGE, OTHERS_TAGS_NOTE, NO_OWNER_NOTE, PER_TAG_NOTE, THEIRS_STAYS_NOTE, THEIRS_GONE_NOTE, halfwayMessage, TRIED_NOTE, type Lost, type EditStore, type EditRow, type EditFlickr, type EditableTag, type EditRunInfo, type ClearRow, SaidNo } from '../src/main/tagEditRun'
import type { TagEditState, TagEditProgress } from '../src/shared/types'

// Running a tag edit across photos (#311): the log, Undo, stopping and picking up again.

function memoryStore(theirs: Record<string, { tag: string; author: string }[]> = {}): EditStore & { rows: Map<string, EditRow>; lost: Map<string, Lost[]>; clears: Map<string, ClearRow>; state: () => TagEditState } {
  const rows = new Map<string, EditRow>()
  const clears = new Map<string, ClearRow>()
  const lost = new Map<string, Lost[]>()
  let info: EditRunInfo | null = null
  return {
    rows, clears, lost,
    missing: (_r, id) => lost.get(id) ?? [],
    setMissing(_r, id, list) { if (list.length) lost.set(id, list); else lost.delete(id) },
    theirsOn: (_r, photoId) => theirs[photoId] ?? [],
    nextClearRow() { const open = [...clears.values()]; const r = open.find(c => c.state === 'adding') ?? open.find(c => c.state === 'todo'); return r ? { ...r } : null },
    saveClearRow(_r, row) { clears.set(row.photoId, { ...row }) },
    state: () => info?.state ?? 'done',
    createRun(from, to, ids, kind, limited) { info = { id: 1, from, to, state: 'paused', ...(kind ? { kind } : {}), ...(limited ? { limited } : {}) }; ids.forEach(id => rows.set(id, { photoId: id, status: 'pending' })); return 1 },
    getRun() { return info },
    nextRow() { return [...rows.values()].find(r => r.status === 'pending' || r.status === 'writing') ?? null },
    saveRow(_r, row) { rows.set(row.photoId, row) },
    undoRows() { return [...rows.values()].filter(r => ['changed', 'undofailed', 'unsure', 'writing'].includes(r.status)) },
    counts() {
      const c = (s: string): number => [...rows.values()].filter(r => r.status === s).length
      return { total: rows.size, changed: c('changed') + c('undofailed'), skipped: c('skipped'), tooMany: c('toomany'), failed: c('failed'), undone: c('undone') }
    },
    setState(_r, state) { if (info) info.state = state },
    statusOf: (_r, id) => rows.get(id)?.status ?? null,
    endHere() {   // as the app's own store does it: what wasn't reached is given up on, and one cut off in the middle may have been saved
      for (const r of rows.values()) { if (r.status === 'pending') r.status = 'dropped'; else if (r.status === 'writing') r.status = 'unsure' }
      if (info) info.state = 'done'
    }
  }
}
const tag = (raw: string, extra: Partial<EditableTag> = {}): EditableTag => ({ raw, machine: false, author: 'me', ...extra })
// A pretend Flickr that behaves as the 3.38 trial showed the real one does (flickr-quirks, Editing 9): setTags replaces the whole list, other people's tags
// included; addTags ignores a tag the photo already has in any spelling and is all or nothing at 75; removeTag takes a full id (number-photo-number).
const tagNum = (clean: string): number => { let h = 7; for (const c of clean) h = (h * 31 + (c.codePointAt(0) ?? 0)) % 1000000007; return h }
// flickrRule: how this pretend Flickr names a tag; it can differ from FlickrFetch's own cleanTag, to test the two disagreeing (#668, Vera N9)
let flickrRule: (raw: string) => string = cleanTag
const cleanOf = (t: EditableTag): string => t.clean ?? flickrRule(t.raw)
const withId = (p: string, t: EditableTag): EditableTag => ({ ...t, clean: cleanOf(t), id: t.id ?? `9-${p}-${tagNum(cleanOf(t))}` })
function fakeFlickr(photos: Record<string, EditableTag[]>, hooks: { onSet?: (id: string, tags: string[]) => void; failSet?: (id: string) => Error | null; failRemove?: (id: string) => Error | null; rule?: (raw: string) => string } = {}): EditFlickr & { photos: Record<string, EditableTag[]>; sets: [string, string[]][]; adds: [string, string[]][]; removes: [string, string][] } {
  flickrRule = hooks.rule ?? cleanTag
  const sets: [string, string[]][] = [], adds: [string, string[]][] = [], removes: [string, string][] = []
  return {
    photos, sets, adds, removes,
    async getTags(id) { return photos[id].map(t => withId(id, t)) },
    async setTags(id, tags) {
      const err = hooks.failSet?.(id); if (err) throw err
      sets.push([id, tags]); photos[id] = tags.map(t => tag(t)); hooks.onSet?.(id, tags)
    },
    async addTags(id, tags) {
      const fresh = tags.filter((t, i) => !photos[id].some(x => cleanOf(x) === flickrRule(t)) && tags.findIndex(u => flickrRule(u) === flickrRule(t)) === i)
      if (photos[id].length + fresh.length > 75) throw new TagLimitError('This photo already has 75 tags, the most Flickr allows.')
      adds.push([id, tags]); photos[id] = [...photos[id], ...fresh.map(t => tag(t))]
    },
    async removeTag(id, tagId) {
      const err = hooks.failRemove?.(id); if (err) throw err
      removes.push([id, tagId]); photos[id] = photos[id].filter(t => withId(id, t).id !== tagId)
    }
  }
}
const editor = (store: EditStore, flickr: EditFlickr, extra: { onProgress?: (p: TagEditProgress) => void } = {}): TagEditor =>
  new TagEditor(store, flickr, { ownerNsid: 'me', paceMs: 0, sleep: async () => undefined, ...extra })

test('each photo is read, its old and new tags logged, then written; photos without the tag are skipped', async () => {
  const store = memoryStore(); const id = store.createRun(['nyc'], ['New York'], ['1', '2', '3'])
  const flickr = fakeFlickr({ '1': [tag('nyc'), tag('x')], '2': [tag('a')], '3': [tag('NYC')] })
  await editor(store, flickr).run(id)
  assert.equal(store.state(), 'done')
  assert.deepEqual(flickr.sets, [['1', ['x', 'New York']], ['3', ['New York']]])
  assert.deepEqual(store.rows.get('1'), { photoId: '1', status: 'changed', before: ['nyc', 'x'], after: ['x', 'New York'] })
  assert.equal(store.rows.get('2')?.status, 'skipped')
  assert.deepEqual(store.counts(id), { total: 3, changed: 2, skipped: 1, tooMany: 0, failed: 0, undone: 0 })
})

test('Undo puts each changed photo back to its logged earlier tags, exactly', async () => {
  const store = memoryStore(); const id = store.createRun(['nyc'], ['New York'], ['1', '2'])
  const flickr = fakeFlickr({ '1': [tag('Big Apple'), tag('nyc')], '2': [tag('nyc'), tag('geo:lat=1', { machine: true })] })
  const ed = editor(store, flickr)
  await ed.run(id)
  await ed.undo(id)
  assert.equal(store.state(), 'undone')
  assert.deepEqual(flickr.photos['1'].map(t => t.raw), ['Big Apple', 'nyc'])
  assert.deepEqual(flickr.photos['2'].map(t => t.raw), ['nyc', 'geo:lat=1'])
  assert.equal(store.counts(id).undone, 2)
})

test('a photo with tags added by someone else is changed one tag at a time; one that would pass 75 tags and one that fails are set aside, and the rest go on', async () => {
  const store = memoryStore(); const id = store.createRun(['old'], ['a', 'b'], ['1', '2', '3', '4'])
  const full = Array.from({ length: 74 }, (_, i) => tag(`t${i}`)).concat(tag('old'))
  const flickr = fakeFlickr({ '1': [tag('old'), tag('theirs', { author: 'someone' })], '2': full, '3': [tag('old')], '4': [tag('old')] },
    { failSet: id => (id === '3' ? new SaidNo('Flickr said no') : null) })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')   // since 3.38: changed one tag at a time, and their tag stays
  assert.deepEqual(flickr.photos['1'].map(t => `${t.raw}:${t.author}`), ['theirs:someone', 'a:me', 'b:me'])
  assert.equal(store.rows.get('2')?.status, 'toomany')
  assert.equal(store.rows.get('3')?.status, 'failed')
  assert.equal(store.rows.get('4')?.status, 'changed')
  assert.deepEqual(flickr.sets.map(s => s[0]), ['4'])
  assert.equal(store.state(), 'done')
})

test('Pause stops after the photo in hand and Resume picks up with the next one', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1', '2', '3'])
  const flickr = fakeFlickr({ '1': [tag('x')], '2': [tag('x')], '3': [tag('x')] })
  const ed = editor(store, flickr)
  flickr.setTags = ((orig) => async (p: string, t: string[]) => { await orig(p, t); if (p === '1') ed.pause() })(flickr.setTags)
  await ed.run(id)
  assert.equal(store.state(), 'paused')
  assert.equal(store.counts(id).changed, 1)
  await ed.run(id)
  assert.equal(store.state(), 'done')
  assert.equal(store.counts(id).changed, 3)
})

test('Pause pressed during the last photo ends the run as done, not paused for ever with nothing to resume', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1', '2'])
  const flickr = fakeFlickr({ '1': [tag('x')], '2': [tag('x')] })
  const ed = editor(store, flickr)
  flickr.setTags = ((orig) => async (p: string, t: string[]) => { await orig(p, t); if (p === '2') ed.pause() })(flickr.setTags)
  await ed.run(id)
  assert.equal(store.state(), 'done')
  assert.equal(store.counts(id).changed, 2)
})

test('when Flickr says to stop the run pauses with a message, and the photo in hand is picked up again without losing its first log', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1', '2'])
  let slow = true
  const flickr = fakeFlickr({ '1': [tag('x'), tag('keep')], '2': [tag('x')] }, { failSet: p => (p === '2' && slow ? new StopEdit('Flickr is asking us to slow down.') : null) })
  const seen: TagEditProgress[] = []
  const ed = editor(store, flickr, { onProgress: p => seen.push(p) })
  await ed.run(id)
  assert.equal(store.state(), 'paused')
  assert.equal(store.rows.get('2')?.status, 'writing')
  assert.deepEqual(store.rows.get('2')?.before, ['x'])
  assert.match(seen[seen.length - 1].message, /slow down/)
  slow = false
  await ed.run(id)
  assert.equal(store.state(), 'done')
  assert.deepEqual(store.rows.get('2'), { photoId: '2', status: 'changed', before: ['x'], after: ['y'] })
})

test('a photo whose write went through before the app stopped is recognized as done, with its first log kept', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1'])
  store.saveRow(id, { photoId: '1', status: 'writing', before: ['x', 'k'], after: ['k', 'y'] })
  const flickr = fakeFlickr({ '1': [tag('k'), tag('y')] })
  await editor(store, flickr).run(id)
  assert.deepEqual(flickr.sets, [])
  assert.deepEqual(store.rows.get('1'), { photoId: '1', status: 'changed', before: ['x', 'k'], after: ['k', 'y'] })
})

test('progress counts what has been looked at', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1', '2'])
  const flickr = fakeFlickr({ '1': [tag('x')], '2': [tag('q')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  const p = ed.progress(id)
  assert.equal(p.total, 2); assert.equal(p.done, 2); assert.equal(p.changed, 1); assert.equal(p.skipped, 1)
})

// ── Leftover tags (#390): Flickr's search lists a photo under a tag it does not have ────────────────────────────────────────────

const queue = (store: ReturnType<typeof memoryStore>, ids: string[], add = ['ghost']): void => ids.forEach(id => store.saveClearRow(1, { photoId: id, state: 'todo', add }))
const raws = (f: ReturnType<typeof fakeFlickr>, id: string): string[] => f.photos[id].map(t => t.raw)

test('a delete notes the photos that turn out not to have the tag, apart from photos that already match an edit', async () => {
  const store = memoryStore(); const id = store.createRun(['ghost'], [], ['1'])
  await editor(store, fakeFlickr({ '1': [tag('a')] })).run(id)
  assert.equal(store.rows.get('1')?.note, NOT_CARRIED_NOTE)
  const other = memoryStore(); const id2 = other.createRun(['nyc'], ['New York'], ['1', '2'])
  await editor(other, fakeFlickr({ '1': [tag('New York')], '2': [tag('q')] })).run(id2)
  assert.equal(other.rows.get('1')?.note, 'Already has these tags.')
  assert.equal(other.rows.get('2')?.note, NOT_CARRIED_NOTE)
})

test('clearing puts the tag on and takes it off again, and the photo ends with the tags it had', async () => {
  const store = memoryStore(); const id = store.createRun(['ghost'], [], ['1'])
  const flickr = fakeFlickr({ '1': [tag('a'), tag('Big Apple')] })
  await editor(store, flickr).run(id)
  queue(store, ['1'])
  await editor(store, flickr).run(id)
  assert.deepEqual(flickr.sets, [])   // the tag goes on and comes off by itself; the photo's list is never sent (3.38, W8)
  assert.deepEqual(flickr.adds, [['1', ['ghost']]]); assert.equal(flickr.removes.length, 1)
  assert.deepEqual(raws(flickr, '1'), ['a', 'Big Apple'])
  assert.equal(store.clears.get('1')?.state, 'cleared')
  assert.equal(store.rows.get('1')?.status, 'skipped')   // the delete's own result stands, so its Undo is untouched
  assert.equal(store.state(), 'done')
})

test('a photo that has the tag by now, or is full, is left alone; one with someone else\'s tags is cleared and keeps theirs', async () => {
  const store = memoryStore(); const id = store.createRun(['ghost'], [], [])
  const flickr = fakeFlickr({ '1': [tag('Ghost'), tag('a')], '2': [tag('theirs', { author: 'someone' })], '3': Array.from({ length: 75 }, (_, i) => tag(`t${i}`)) })
  queue(store, ['1', '2', '3'])
  await editor(store, flickr).run(id)
  assert.deepEqual(flickr.sets, [])
  assert.deepEqual(flickr.adds.map(a => a[0]), ['2'])
  assert.deepEqual([...store.clears.values()].map(c => c.state), ['left', 'cleared', 'left'])
  assert.deepEqual(flickr.photos['2'].map(t => `${t.raw}:${t.author}`), ['theirs:someone'])
})

test('cut off between adding and removing: the photo stays marked, the run pauses, and Resume takes the tag off first', async () => {
  const store = memoryStore(); const id = store.createRun(['ghost'], [], [])
  let down = true
  const flickr = fakeFlickr({ '1': [tag('a')], '2': [tag('b')] }, { failRemove: () => (down ? new Error('no answer') : null) })
  queue(store, ['1', '2'])
  const seen: TagEditProgress[] = []
  const ed = editor(store, flickr, { onProgress: p => seen.push(p) })
  await ed.run(id)
  assert.equal(store.state(), 'paused')
  assert.equal(store.clears.get('1')?.state, 'adding')
  assert.equal(seen[seen.length - 1].message, STUCK_MESSAGE)
  assert.deepEqual(raws(flickr, '1'), ['a', 'ghost'])
  assert.deepEqual(raws(flickr, '2'), ['b'])   // nothing further is touched while one photo is not finished
  down = false
  await ed.run(id)
  assert.equal(store.state(), 'done')
  assert.deepEqual(raws(flickr, '1'), ['a']); assert.deepEqual(raws(flickr, '2'), ['b'])
  assert.deepEqual([...store.clears.values()].map(c => c.state), ['cleared', 'cleared'])
})

test('picking up a photo marked as adding whose tag never went on does the whole photo again', async () => {
  const store = memoryStore(); const id = store.createRun(['ghost'], [], [])
  store.saveClearRow(id, { photoId: '1', state: 'adding', add: ['ghost'], before: ['a'] })
  const flickr = fakeFlickr({ '1': [tag('a')] })
  await editor(store, flickr).run(id)
  assert.deepEqual(flickr.adds, [['1', ['ghost']]]); assert.equal(flickr.removes.length, 1)
  assert.deepEqual(raws(flickr, '1'), ['a'])
  assert.equal(store.clears.get('1')?.state, 'cleared')
})

test('an add that reports failure is still followed by the removal, in case it went through', async () => {
  const store = memoryStore(); const id = store.createRun(['ghost'], [], [])
  const flickr = fakeFlickr({ '1': [tag('a')] })
  const add = flickr.addTags
  flickr.addTags = async (p, t) => { await add(p, t); throw new Error('timed out') }
  queue(store, ['1'])
  await editor(store, flickr).run(id)
  assert.deepEqual(raws(flickr, '1'), ['a'])
  assert.equal(store.clears.get('1')?.state, 'failed')
})

test('Stop waits for the photo in hand to be finished, and a tag added by hand in the moment between is kept', async () => {
  const store = memoryStore(); const id = store.createRun(['ghost'], [], [])
  const flickr = fakeFlickr({ '1': [tag('a')], '2': [tag('b')] })
  let ed: TagEditor
  const add = flickr.addTags
  flickr.addTags = async (p, t) => { await add(p, t); ed.stop(); flickr.photos[p].push(tag('new')) }
  queue(store, ['1', '2'])
  ed = editor(store, flickr)
  await ed.run(id)
  assert.equal(store.state(), 'done')
  assert.deepEqual(raws(flickr, '1'), ['a', 'new'])
  assert.deepEqual([...store.clears.values()].map(c => c.state), ['cleared', 'todo'])
})

// ── Undo that is safe (#349) ───────────────────────────────────────────────────────────────────────────────────────────────

test('Undo looks first: tags added since the edit stay, and only what the edit did is reversed', async () => {
  const store = memoryStore(); const id = store.createRun(['nyc'], ['New York'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('nyc'), tag('keep')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  flickr.photos['1'].push(tag('added later'))
  await ed.undo(id)
  assert.deepEqual(raws(flickr, '1'), ['keep', 'added later', 'nyc'])
  assert.equal(store.rows.get('1')?.status, 'undone')
})

test('a photo whose Undo fails is not dropped: it stays marked, and Undo can be tried again', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1', '2'])
  let broken = false
  const flickr = fakeFlickr({ '1': [tag('x')], '2': [tag('x')] }, { failSet: p => (broken && p === '1' ? new Error('no answer') : null) })
  const ed = editor(store, flickr)
  await ed.run(id)
  broken = true
  await ed.undo(id)
  assert.equal(store.rows.get('1')?.status, 'undofailed')
  assert.equal(store.rows.get('2')?.status, 'undone')
  assert.equal(store.counts(id).changed, 1)   // it still carries the edit
  broken = false
  await ed.undo(id)
  assert.equal(store.rows.get('1')?.status, 'undone')
  assert.deepEqual(raws(flickr, '1'), ['x'])
})

test('a save that gets no answer is checked: gone through counts as changed, not seen yet as not known, and a no from Flickr as failed (Vera, 3.44)', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1', '2'])
  const flickr = fakeFlickr({ '1': [tag('x')], '2': [tag('x')] })
  const set = flickr.setTags
  flickr.setTags = async (p, t) => { if (p === '1') await set(p, t); throw new Error('timed out') }
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.equal(store.rows.get('2')?.status, 'unsure'); assert.deepEqual(store.rows.get('2')?.before, ['x'], 'it may still land, so Undo can look')
  const again = memoryStore(), no = again.createRun(['x'], ['y'], ['1']), said = fakeFlickr({ '1': [tag('x')] })
  said.setTags = async () => { throw new SaidNo('Flickr said: no') }
  await editor(again, said).run(no); assert.equal(again.rows.get('1')?.status, 'failed')
})

test('a save that gets no answer and cannot be checked is kept for Undo, which looks and puts back only what was saved', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1', '2'])
  const flickr = fakeFlickr({ '1': [tag('x')], '2': [tag('x')] })
  const set = flickr.setTags; const get = flickr.getTags
  let down = false
  flickr.setTags = async (p, t) => { if (p === '1') await set(p, t); down = true; throw new Error('timed out') }
  flickr.getTags = async p => { if (down) { down = false; throw new Error('no answer') } return get(p) }
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.deepEqual([...store.rows.values()].map(r => r.status), ['unsure', 'unsure'])
  flickr.setTags = set; flickr.getTags = get
  await ed.undo(id)
  assert.deepEqual(raws(flickr, '1'), ['x']); assert.deepEqual(raws(flickr, '2'), ['x'])
  assert.deepEqual([...store.rows.values()].map(r => r.status), ['undone', 'failed'])   // the second was never saved
})

test('Undo after a run was cut off in the middle of a save puts that photo back too', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1'])
  store.saveRow(id, { photoId: '1', status: 'writing', before: ['x', 'k'], after: ['k', 'y'] })
  const flickr = fakeFlickr({ '1': [tag('k'), tag('y')] })
  await editor(store, flickr).undo(id)
  assert.deepEqual(raws(flickr, '1'), ['x', 'k'])
  assert.equal(store.rows.get('1')?.status, 'undone')
})

test('Undo puts a photo back one tag at a time when someone else has added a tag since, and keeps theirs (3.38, W6)', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('x')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  flickr.photos['1'].push(tag('theirs', { author: 'someone' }))
  const writes = flickr.sets.length
  await ed.undo(id)
  assert.equal(flickr.sets.length, writes)   // the whole list is never sent to a photo with someone else's tag
  assert.equal(store.rows.get('1')?.status, 'undone')
  assert.deepEqual(flickr.photos['1'].map(t => `${t.raw}:${t.author}`), ['theirs:someone', 'x:me'])
})

test('Undo never takes off a tag someone else added: when their copy is the one Undo would remove, the photo stays marked (3.38, W6c)', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('x')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  flickr.photos['1'] = [tag('y', { author: 'someone' })]   // their copy of the new tag is all that's left
  await ed.undo(id)
  assert.equal(store.rows.get('1')?.status, 'undofailed')
  assert.deepEqual(flickr.removes, [])
  assert.deepEqual(flickr.photos['1'].map(t => `${t.raw}:${t.author}`), ['y:someone'])
})

test('picking up a half-saved photo whose save went through, with a tag added since, keeps it in Undo', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], [], ['1'])
  store.saveRow(id, { photoId: '1', status: 'writing', before: ['x', 'k'], after: ['k'] })
  const flickr = fakeFlickr({ '1': [tag('k'), tag('new')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  await ed.undo(id)
  assert.deepEqual(raws(flickr, '1'), ['k', 'new', 'x'])
})

// ── What the code review found (#396) ──────────────────────────────────────────────────────────────────────────────────────

test('a half-saved photo that cannot be read on picking up stays where Undo will look', async () => {
  const store = memoryStore(); const id = store.createRun(['a'], ['b'], ['1'])
  store.saveRow(id, { photoId: '1', status: 'writing', before: ['a'], after: ['b'] })
  const flickr = fakeFlickr({ '1': [tag('b')] })
  flickr.getTags = async () => { throw new Error('no answer') }
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'unsure')
  assert.deepEqual(store.undoRows(id).map(r => [r.photoId, r.before, r.after]), [['1', ['a'], ['b']]])
})

test('a half-saved photo that gained someone else\'s tag keeps its log if the save went through, and is finished one tag at a time if it did not', async () => {
  const store = memoryStore(); const id = store.createRun(['a'], ['b'], ['1', '2'])
  for (const p of ['1', '2']) store.saveRow(id, { photoId: p, status: 'writing', before: ['a'], after: ['b'] })
  const theirs = tag('theirs', { author: 'someone' })
  const flickr = fakeFlickr({ '1': [tag('b'), theirs], '2': [tag('a'), theirs] })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.equal(store.rows.get('2')?.status, 'changed')   // since 3.38 it is finished one tag at a time, and their tag stays
  assert.deepEqual(raws(flickr, '2'), ['theirs', 'b'])
  assert.deepEqual(flickr.sets, [])
})

test('a photo is marked as one that can be given up on only once a Resume has failed on it, and not when Flickr stops the run', async () => {
  const store = memoryStore(); const id = store.createRun(['ghost'], [], [])
  let fail: Error | null = new Error('Flickr said: no')
  const flickr = fakeFlickr({ '1': [tag('a')] }, { failRemove: () => fail })
  queue(store, ['1'])
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.equal(store.clears.get('1')?.note, undefined)        // the first try: Resume comes first
  fail = new StopEdit('slow down'); await ed.run(id)
  assert.equal(store.clears.get('1')?.note, undefined)        // not about this photo
  fail = new Error('Flickr said: no'); await ed.run(id)
  assert.equal(store.clears.get('1')?.state, 'adding')
  assert.equal(store.clears.get('1')?.note, 'Flickr said: no')
  fail = null; await ed.run(id)
  assert.equal(store.clears.get('1')?.state, 'cleared')       // and a Resume that works finishes it
  assert.equal(store.clears.get('1')?.note, undefined)
})

test('a photo with a tag holding a straight double quote is left alone, by an edit and by Undo, and says why (#394)', async () => {
  const store = memoryStore(); const id = store.createRun(['nyc'], ['New York'], ['1', '2'])
  const flickr = fakeFlickr({ '1': [tag('nyc'), tag('12" vinyl')], '2': [tag('nyc')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.deepEqual(flickr.sets, [['2', ['New York']]], 'only the photo without a quote mark is sent')
  assert.equal(store.rows.get('1')?.status, 'skipped')
  assert.match(store.rows.get('1')?.note ?? '', /straight double quote.*12" vinyl/)
  // A quote-mark tag added on Flickr after the edit: Undo will not send that list back either
  flickr.photos['2'] = [tag('New York'), tag('7" single')]
  await ed.undo(id)
  assert.equal(flickr.sets.length, 1, 'nothing more was sent')
  assert.match(store.rows.get('2')?.note ?? '', /straight double quote/)
})

// ── One tag at a time on photos with someone else's tags (3.38 fix pass, Vera's review) ─────────────────────────────────────

const theirs = (raw: string): EditableTag => tag(raw, { author: 'someone' })
const who = (f: ReturnType<typeof fakeFlickr>, p: string): string[] => f.photos[p].map(t => `${t.raw}:${t.author}`)

test('a respell Flickr counts as the same tag: the add does nothing, so our spelling comes off first and the new one goes on (W4)', async () => {
  const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('ff other')] })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(who(flickr, '1'), ['ff other:someone', 'FF Trial:me'])
  assert.deepEqual(flickr.sets, [])
})

test('a spelling Flickr counts as a different tag (a curly apostrophe today): the new one goes on first, then ours comes off (W4)', async () => {
  const store = memoryStore(); const id = store.createRun(['Musée d’Orsay'], ['Musée d\'Orsay'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('Musée d’Orsay', { clean: 'muséed’orsay' }), theirs('w 1360')] })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(flickr.adds, [['1', ['Musée d\'Orsay']]])
  assert.deepEqual(who(flickr, '1'), ['w 1360:someone', 'Musée d\'Orsay:me'])
})

test('an edit that would take off a tag someone else added leaves the photo as it is, and nothing is sent (W1)', async () => {
  const store = memoryStore(); const id = store.createRun(['columbusohio'], ['Columbus'], ['1'])
  const flickr = fakeFlickr({ '1': [theirs('columbusohio'), tag('ohio')] })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'skipped')
  assert.match(store.rows.get('1')?.note ?? '', new RegExp(`^${OTHERS_TAGS_NOTE}: columbusohio`))
  assert.deepEqual([flickr.sets, flickr.adds, flickr.removes], [[], [], []])
})

test('a full photo with someone else\'s tag: the add is refused at 75, nothing comes off, and it is counted as too many (W7)', async () => {
  const store = memoryStore(); const id = store.createRun(['old'], ['new'], ['1'])
  const flickr = fakeFlickr({ '1': [...Array.from({ length: 73 }, (_, i) => tag(`t${i}`)), tag('old'), theirs('theirs')] })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'toomany')
  assert.deepEqual(flickr.removes, [])
  assert.ok(flickr.photos['1'].some(t => t.raw === 'old'))
})

test('a one-photo list (the viewer card) never takes off someone else\'s tag, even one in a spelling it removes (W9)', async () => {
  const store = memoryStore(); const id = store.createRun(['a', 'shared'], ['b'], ['1'], 'photo')
  const flickr = fakeFlickr({ '1': [tag('a'), theirs('shared'), tag('k')] })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(who(flickr, '1').sort(), ['b:me', 'k:me', 'shared:someone'])
  assert.deepEqual(flickr.sets, [])
})

test('when it can\'t tell which account is signed in, nothing is written (W5)', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], ['y'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('x'), theirs('t')] })
  await new TagEditor(store, flickr, { ownerNsid: '', paceMs: 0, sleep: async () => undefined }).run(id)
  assert.equal(store.rows.get('1')?.status, 'failed')
  assert.equal(store.rows.get('1')?.note, NO_OWNER_NOTE)
  assert.deepEqual([flickr.sets, flickr.adds, flickr.removes], [[], [], []])
})

// Stopped after every single call: Resume always ends exactly at the new tags, and Undo always returns exactly to the old ones (W2, W6)
for (const [name, from, to, start, end] of [
  ['respell (same Flickr tag)', ['ff trial'], ['FF Trial'], ['ff trial', 'k'], ['k', 'FF Trial']],
  ['rename (a different tag)', ['nyc'], ['New York'], ['nyc', 'k'], ['k', 'New York']]
] as [string, string[], string[], string[], string[]][]) {
  for (let k = 1; k <= 5; k++) {
    test(`one tag at a time, ${name}, stopped after call ${k}: Resume finishes it, Undo puts it back`, async () => {
      const store = memoryStore(); const id = store.createRun(from, to, ['1'])
      const flickr = fakeFlickr({ '1': [...start.map(t => tag(t)), theirs('theirs')] })
      let calls = 0, armed = true
      const add = flickr.addTags.bind(flickr), remove = flickr.removeTag.bind(flickr)
      const trip = (): void => { calls++; if (armed && calls === k) { armed = false; throw new StopEdit('slow down') } }
      flickr.addTags = async (p, t) => { await add(p, t); trip() }
      flickr.removeTag = async (p, t) => { await remove(p, t); trip() }
      const ed = editor(store, flickr)
      await ed.run(id)
      if (calls >= k && !armed) assert.equal(store.rows.get('1')?.note === PER_TAG_NOTE || store.rows.get('1')?.status === 'changed', true)
      await ed.run(id)
      assert.equal(store.rows.get('1')?.status, 'changed')
      assert.deepEqual(who(flickr, '1').sort(), [...end.map(t => `${t}:me`), 'theirs:someone'].sort())
      await ed.undo(id)
      if (store.rows.get('1')?.status !== 'undone') await ed.undo(id)   // a stop that lands inside Undo: pressing Undo again finishes it
      assert.equal(store.rows.get('1')?.status, 'undone')
      assert.deepEqual(who(flickr, '1').sort(), [...start.map(t => `${t}:me`), 'theirs:someone'].sort())
      assert.deepEqual(flickr.sets, [])
    })
  }
}

// Vera's code review (N1–N3): a photo is never left without the owner's tag
test('when the new spelling won\'t go on after the old one came off, the old spelling goes back and the photo is as it was (N2)', async () => {
  const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
  const add = flickr.addTags.bind(flickr)
  flickr.addTags = async (p, t) => { if (t.includes('FF Trial') && flickr.removes.length > 0) throw new Error('timed out'); await add(p, t) }
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'failed')
  assert.deepEqual(who(flickr, '1').sort(), ['ff trial:me', 't:someone'])
})

test('if even putting the old spelling back fails, the run pauses with the photo marked, and Resume finishes it (N2)', async () => {
  const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
  const add = flickr.addTags.bind(flickr)
  let down = false
  flickr.addTags = async (p, t) => { if (down) throw new Error('offline'); await add(p, t) }
  const remove = flickr.removeTag.bind(flickr)
  flickr.removeTag = async (p, t) => { await remove(p, t); down = true }
  const seen: TagEditProgress[] = []
  const ed = editor(store, flickr, { onProgress: p => seen.push(p) })
  await ed.run(id)
  assert.equal(store.state(), 'paused')
  assert.equal(seen[seen.length - 1].message, halfwayMessage('ff trial'))
  assert.equal(store.rows.get('1')?.status, 'writing'); assert.equal(store.rows.get('1')?.note, PER_TAG_NOTE)
  down = false; flickr.removeTag = remove
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(who(flickr, '1').sort(), ['FF Trial:me', 't:someone'])
})

test('Resume after a stop keeps a tag added on Flickr since: the logged change is applied, not the logged list (N3)', async () => {
  const store = memoryStore(); const id = store.createRun(['nyc'], ['New York'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('nyc'), theirs('t')] })
  const add = flickr.addTags.bind(flickr)
  let first = true
  flickr.addTags = async (p, t) => { await add(p, t); if (first) { first = false; throw new StopEdit('slow down') } }
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'writing')
  flickr.photos['1'].push(tag('added later'))
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(who(flickr, '1').sort(), ['New York:me', 'added later:me', 't:someone'])
})

// ── #668: Vera's N9 tests for per-tag saving ──────────────────────────────────────────────────────────────────────────

test('FlickrFetch thinks two spellings are different tags but Flickr calls them one: the add is ignored, so ours comes off first and the photo never loses the tag', async () => {
  const store = memoryStore(); const id = store.createRun(['colorz'], ['colors'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('colorz'), theirs('t')] }, { rule: raw => cleanTag(raw).replace(/z/g, 's') })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(who(flickr, '1').sort(), ['colors:me', 't:someone'])
})

for (let k = 1; k <= 4; k++) {
  test(`a plain error (not a stop) after call ${k} never leaves the photo without the tag while it's marked anything but in progress`, async () => {
    const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
    const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
    let calls = 0
    const add = flickr.addTags.bind(flickr), remove = flickr.removeTag.bind(flickr)
    const trip = (): void => { if (++calls === k) throw new Error('timed out') }
    flickr.addTags = async (p, t) => { await add(p, t); trip() }
    flickr.removeTag = async (p, t) => { await remove(p, t); trip() }
    await editor(store, flickr).run(id)
    const has = flickr.photos['1'].some(x => cleanTag(x.raw) === 'fftrial')
    const status = store.rows.get('1')?.status
    assert.ok(has || status === 'writing' || status === 'unsure', `photo lost the tag while marked ${status}`)
  })
}

// ── #412: Add tag ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Add tag puts one tag on each photo with addTags only, skips photos that already have it, and Undo takes off only that tag (#412, Vera W2)', async () => {
  const store = memoryStore(); const id = store.createRun([], ['Paris'], ['1', '2', '3'], 'add')
  const flickr = fakeFlickr({ '1': [tag('eiffel')], '2': [tag('paris'), tag('louvre')], '3': [tag('seine'), theirs('t')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.deepEqual(flickr.sets, [], 'never a whole-list save')
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.equal(store.rows.get('2')?.status, 'skipped')   // already has it, in another spelling
  assert.equal(store.rows.get('3')?.status, 'changed')
  assert.deepEqual(who(flickr, '3').sort(), ['Paris:me', 'seine:me', 't:someone'])
  await ed.undo(id)
  assert.deepEqual(flickr.sets, [])
  assert.deepEqual(who(flickr, '1'), ['eiffel:me'])
  assert.deepEqual(who(flickr, '3').sort(), ['seine:me', 't:someone'])
  assert.deepEqual(who(flickr, '2').sort(), ['louvre:me', 'paris:me'], 'a photo that already had it keeps it')
})

test('Add tag on a full photo is counted as too many and nothing is sent; a stop after the add is finished by Resume (#412)', async () => {
  const store = memoryStore(); const id = store.createRun([], ['new'], ['1', '2'], 'add')
  const flickr = fakeFlickr({ '1': Array.from({ length: 75 }, (_, i) => tag(`t${i}`)), '2': [tag('a')] })
  const add = flickr.addTags.bind(flickr)
  let first = true
  flickr.addTags = async (p, t) => { await add(p, t); if (first && p === '2') { first = false; throw new StopEdit('slow down') } }
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'toomany')
  assert.equal(store.rows.get('2')?.status, 'writing')
  await ed.run(id)
  assert.equal(store.rows.get('2')?.status, 'changed')
  assert.deepEqual(who(flickr, '2').sort(), ['a:me', 'new:me'])
})

test('a several-tag add cut off after only some went on logs every tag it put on once resumed, so Undo takes them all off (3.39 code review)', async () => {
  const store = memoryStore(); const id = store.createRun([], ['pier', 'river'], ['1'], 'add')
  const flickr = fakeFlickr({ '1': [tag('nyc')] })
  const add = flickr.addTags.bind(flickr)
  let first = true
  flickr.addTags = async (p, t) => { if (first) { first = false; await add(p, t.slice(0, 1)); throw new StopEdit('slow down') } await add(p, t) }
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'writing')
  assert.deepEqual(who(flickr, '1').sort(), ['nyc:me', 'pier:me'], 'only the first tag went on before the stop')
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual([...(store.rows.get('1')?.after ?? [])].sort(), ['nyc', 'pier', 'river'])
  await ed.undo(id)
  assert.deepEqual(who(flickr, '1'), ['nyc:me'], 'both added tags come off, the photo\'s own tag stays')
})

// ── #730: a tag put back must be seen on the photo ─────────────────────────────────────────────────────────────────────

test('Flickr says OK to the put-back but the tag never shows: the run pauses, names the missing tag, and Resume finishes it (#730)', async () => {
  const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
  const add = flickr.addTags.bind(flickr)
  let deaf = true
  flickr.addTags = async (p, t) => { if (deaf && flickr.removes.length > 0) return; await add(p, t) }   // OK, and nothing happens
  const seen: TagEditProgress[] = []
  const ed = editor(store, flickr, { onProgress: p => seen.push(p) })
  await ed.run(id)
  assert.equal(store.state(), 'paused')
  assert.equal(seen[seen.length - 1].message, halfwayMessage('ff trial'))
  assert.equal(store.rows.get('1')?.status, 'writing')
  deaf = false
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(who(flickr, '1').sort(), ['FF Trial:me', 't:someone'])
})

test('a tag Flickr is only slow to show is waited for, not added twice (#730)', async () => {
  const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
  const get = flickr.getTags.bind(flickr)
  let late = 1
  flickr.getTags = async p => { const now = await get(p); return flickr.removes.length > 0 && late-- > 0 ? now.filter(t => t.raw !== 'FF Trial') : now }
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(flickr.adds.filter(a => a[1].includes('FF Trial')).length, 2, 'the first add Flickr ignored, and the one after the old spelling came off')
})

// ── #698: an edit that keeps its tag and adds another ──────────────────────────────────────────────────────────────────

test('keeping a tag and adding another never sends the photo\'s other tags, and Undo takes off only the added one (#698)', async () => {
  const store = memoryStore(); const id = store.createRun(['Theatre'], ['Theatre', 'Theater'], ['1', '2', '3', '4'])
  const flickr = fakeFlickr({ '1': [tag('Theatre'), tag('Musée d’Orsay')], '2': [tag('Theatre'), tag('Theater')], '3': [tag('other')], '4': [tag('theatre'), theirs('t')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.deepEqual(flickr.sets, [], 'never a whole-list save')
  assert.deepEqual(flickr.removes, [])
  assert.deepEqual(['1', '2', '3', '4'].map(p => store.rows.get(p)?.status), ['changed', 'skipped', 'skipped', 'changed'])
  assert.equal(store.rows.get('3')?.note, NOT_CARRIED_NOTE)
  assert.deepEqual(who(flickr, '4').sort(), ['Theater:me', 't:someone', 'theatre:me'], 'the kept tag stays as this photo spells it')
  await ed.undo(id)
  assert.deepEqual(flickr.sets, [])
  assert.deepEqual(who(flickr, '1'), ['Theatre:me', 'Musée d’Orsay:me'])
  assert.deepEqual(who(flickr, '2'), ['Theatre:me', 'Theater:me'])
})

test('fixing an odd spelling and adding a tag in one edit does both, and Undo puts both back, on photos with and without other people\'s tags (#740)', async () => {
  const store = memoryStore(); const id = store.createRun(['Brooklyn'], ['Brooklyn', 'NYC'], ['1', '2'], '', true)
  const flickr = fakeFlickr({ '1': [tag('BRooklyn'), tag('bridge')], '2': [tag('BRooklyn'), theirs('t')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.deepEqual(['1', '2'].map(p => store.rows.get(p)?.status), ['changed', 'changed'])
  assert.deepEqual(who(flickr, '1').sort(), ['Brooklyn:me', 'NYC:me', 'bridge:me'])
  assert.deepEqual(who(flickr, '2').sort(), ['Brooklyn:me', 'NYC:me', 't:someone'])
  await ed.undo(id)
  assert.deepEqual(who(flickr, '1').sort(), ['BRooklyn:me', 'bridge:me'])
  assert.deepEqual(who(flickr, '2').sort(), ['BRooklyn:me', 't:someone'])
})

test('a spelling fix that also adds a tag never sends the photo\'s whole list, whether or not the spelling was already right, and neither does its Undo (#740, #698)', async () => {
  const store = memoryStore(); const id = store.createRun(['Joe\'s'], ['Joe\'s', 'NYC'], ['1', '2'], '', true)
  const flickr = fakeFlickr({ '1': [tag('Joe\'s'), tag('Old Name')], '2': [tag('JOe\'s'), tag('Old Name')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.deepEqual(who(flickr, '1').sort(), ['Joe\'s:me', 'NYC:me', 'Old Name:me'])
  assert.deepEqual(who(flickr, '2').sort(), ['Joe\'s:me', 'NYC:me', 'Old Name:me'])
  assert.deepEqual(flickr.removes.map(r => r[0]), ['2'], 'nothing comes off a photo whose spelling was right')
  await ed.undo(id)
  assert.deepEqual(who(flickr, '1').sort(), ['Joe\'s:me', 'Old Name:me'])
  assert.deepEqual(who(flickr, '2').sort(), ['JOe\'s:me', 'Old Name:me'])
  assert.deepEqual(flickr.sets, [])
})

test('a failed look after the tag went on doesn\'t stop the run: that photo is not known, the rest go on, and Undo takes the tag off (code review, 3.41)', async () => {
  const store = memoryStore(); const id = store.createRun(['Theatre'], ['Theatre', 'Theater'], ['1', '2'])
  const flickr = fakeFlickr({ '1': [tag('Theatre')], '2': [tag('Theatre')] })
  const read = flickr.getTags.bind(flickr); let down = true
  flickr.getTags = async p => { if (down && p === '1' && flickr.adds.length > 0) throw new Error('timeout'); return read(p) }
  await editor(store, flickr).run(id)
  assert.equal(store.state(), 'done')
  assert.equal(store.rows.get('1')?.status, 'unsure'); assert.equal(store.rows.get('2')?.status, 'changed')
  down = false
  await editor(store, flickr).undo(id)
  assert.deepEqual(['1', '2'].map(p => flickr.photos[p].map(t => t.raw)), [['Theatre'], ['Theatre']])
})

test('an add Flickr took but shows late, or never answered about, keeps its log, so Undo really takes the tag off (3.41)', async () => {
  for (const how of ['late', 'no answer'] as const) {
    const store = memoryStore(); const id = store.createRun(['Theatre'], ['Theatre', 'Theater'], ['1'])
    const flickr = fakeFlickr({ '1': [tag('Theatre')] })
    const read = flickr.getTags.bind(flickr), put = flickr.addTags.bind(flickr); let down = true
    flickr.getTags = async p => { const now = await read(p); if (!down || flickr.adds.length === 0) return now; if (how === 'late') return now.filter(t => t.raw !== 'Theater'); throw new Error('timeout') }
    if (how === 'no answer') flickr.addTags = async (p, t) => { await put(p, t); throw new Error('timeout') }
    await editor(store, flickr).run(id)
    assert.equal(store.rows.get('1')?.status, 'unsure', how)
    down = false
    await editor(store, flickr).undo(id)
    assert.deepEqual(flickr.photos['1'].map(t => t.raw), ['Theatre'], how)
  }
})

test('an add resumed after only some tags went on names them all in its log, so Undo takes off every one (Vera, 3.41)', async () => {
  const store = memoryStore(); const id = store.createRun([], ['one', 'two'], ['1'], 'add')
  store.saveRow(id, { photoId: '1', status: 'writing', before: ['old'], after: ['old', 'one', 'two'], note: PER_TAG_NOTE })
  const flickr = fakeFlickr({ '1': [tag('old'), tag('one')] })
  const read = flickr.getTags.bind(flickr); let down = true
  flickr.getTags = async p => { if (down && flickr.adds.length > 0) throw new Error('timeout'); return read(p) }
  await editor(store, flickr).run(id)
  assert.deepEqual([store.rows.get('1')?.status, store.rows.get('1')?.after], ['unsure', ['old', 'one', 'two']])
  down = false
  await editor(store, flickr).undo(id)
  assert.deepEqual(flickr.photos['1'].map(t => t.raw), ['old'])
})

test('a photo\'s own list saved with only new tags sends only those (#698)', async () => {
  const store = memoryStore(); const id = store.createRun([], ['new'], ['1'], 'photo')
  const flickr = fakeFlickr({ '1': [tag('old name')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.deepEqual([flickr.sets, flickr.adds], [[], [['1', ['new']]]])
  await ed.undo(id)
  assert.deepEqual(who(flickr, '1'), ['old name:me']); assert.deepEqual(flickr.sets, [])
})

// ── #657: taking off tags someone else added (Vera, 3.41) ──────────────────────────────────────────────────────────────

const X = 'someone'
const removal = (list: Record<string, [string, string][]>): { store: ReturnType<typeof memoryStore>; id: number } => {
  const store = memoryStore(Object.fromEntries(Object.entries(list).map(([p, l]) => [p, l.map(([t, author]) => ({ tag: t, author }))])))
  return { store, id: store.createRun([], [], Object.keys(list), 'others') }
}

test('takes off only the listed tags from that person; yours, machine tags and everyone else\'s stay, and no whole list is ever sent', async () => {
  const { store, id } = removal({ '1': [['w 1360', X], ['nice', X]] })
  const flickr = fakeFlickr({ '1': [tag('mine'), theirs('w 1360'), theirs('nice'), theirs('unlisted'), tag('third', { author: 'other' }), tag('geo:lat=1', { machine: true, author: X })] })
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'changed')
  assert.deepEqual(who(flickr, '1').sort(), ['geo:lat=1:someone', 'mine:me', 'third:other', 'unlisted:someone'])
  assert.deepEqual([flickr.sets, flickr.adds], [[], []])
  await ed.undo(id)   // Put back as my tags: they come back as the owner's
  assert.equal(store.rows.get('1')?.status, 'undone')
  assert.deepEqual(who(flickr, '1').sort(), ['geo:lat=1:someone', 'mine:me', 'nice:me', 'third:other', 'unlisted:someone', 'w 1360:me'])
  assert.deepEqual(flickr.sets, []); assert.equal(flickr.removes.length, 2)
})

for (const [name, now] of [
  ['is now one of your own tags', tag('word')], ['is now a different person\'s', tag('word', { author: 'other' })],
  ['has another spelling now', theirs('Word')], ['is gone', null]
] as [string, EditableTag | null][]) {
  test(`nothing is removed when the tag ${name}`, async () => {
    const { store, id } = removal({ '1': [['word', X]] })
    const flickr = fakeFlickr({ '1': [tag('k'), ...(now ? [now] : [])] })
    await editor(store, flickr).run(id)
    assert.deepEqual([flickr.sets, flickr.adds, flickr.removes], [[], [], []])
    assert.equal(store.rows.get('1')?.status, 'skipped'); assert.equal(store.rows.get('1')?.note, THEIRS_GONE_NOTE)
  })
}

test('Flickr says OK but the tag stays: not counted as removed, and there is nothing to put back', async () => {
  const { store, id } = removal({ '1': [['word', X]] })
  const flickr = fakeFlickr({ '1': [theirs('word')] })
  flickr.removeTag = async () => undefined
  const ed = editor(store, flickr)
  await ed.run(id)
  assert.equal(store.rows.get('1')?.status, 'failed'); assert.equal(store.rows.get('1')?.note, THEIRS_STAYS_NOTE)
  assert.equal(store.rows.get('1')?.before, undefined)
  await ed.undo(id)
  assert.deepEqual(flickr.adds, [])
})

test('an empty list, or a run whose list is gone (after a restore), changes nothing', async () => {
  const { store, id } = removal({ '1': [], '2': [['word', '']] })
  const flickr = fakeFlickr({ '1': [theirs('word')], '2': [theirs('word'), tag('word2', { author: '' })] })
  await editor(store, flickr).run(id)
  assert.deepEqual([flickr.sets, flickr.adds, flickr.removes], [[], [], []])
})

for (let k = 1; k <= 7; k++) {
  test(`stopped after call ${k}: Resume finishes exactly the listed tags, and Put back returns exactly those`, async () => {
    const { store, id } = removal({ '1': [['a', X], ['b', X]] })
    const flickr = fakeFlickr({ '1': [tag('mine'), theirs('a'), theirs('b'), theirs('c')] })
    let calls = 0, armed = true
    const trip = (): void => { if (++calls === k && armed) { armed = false; throw new StopEdit('slow down') } }
    const get = flickr.getTags.bind(flickr), remove = flickr.removeTag.bind(flickr)
    flickr.getTags = async p => { const r = await get(p); trip(); return r }
    flickr.removeTag = async (p, t) => { await remove(p, t); trip() }
    const ed = editor(store, flickr)
    await ed.run(id)
    if (store.state() === 'paused') await ed.run(id)
    assert.equal(store.rows.get('1')?.status, 'changed')
    assert.deepEqual(who(flickr, '1').sort(), ['c:someone', 'mine:me'])
    assert.deepEqual([...(store.rows.get('1')?.before ?? [])].sort(), ['a', 'b'])
    await ed.undo(id)
    if (store.rows.get('1')?.status !== 'undone') await ed.undo(id)   // a stop that lands inside the put-back: pressing it again finishes it
    assert.equal(store.rows.get('1')?.status, 'undone')
    assert.deepEqual(who(flickr, '1').sort(), ['a:me', 'b:me', 'c:someone', 'mine:me'])
    assert.deepEqual(flickr.sets, [])
  })
}

test('Put back leaves out a word that is on the photo again, and leaves a full photo alone', async () => {
  const { store, id } = removal({ '1': [['a', X], ['b', X]], '2': [['a', X]] })
  const flickr = fakeFlickr({ '1': [theirs('a'), theirs('b')], '2': [theirs('a')] })
  const ed = editor(store, flickr)
  await ed.run(id)
  flickr.photos['1'] = [theirs('a')]
  flickr.photos['2'] = Array.from({ length: 75 }, (_, i) => tag(`t${i}`))
  await ed.undo(id)
  assert.deepEqual(who(flickr, '1').sort(), ['a:someone', 'b:me'])
  assert.deepEqual(flickr.adds, [['1', ['b']]])
  assert.equal(store.rows.get('2')?.status, 'undofailed')
})

test('a kind of edit this version doesn\'t know changes nothing (Vera W2)', async () => {
  const store = memoryStore(); const id = store.createRun(['x'], [], ['1'], 'later' as never)
  const flickr = fakeFlickr({ '1': [tag('x'), theirs('t')] })
  await editor(store, flickr).run(id)
  assert.deepEqual([flickr.sets, flickr.adds, flickr.removes], [[], [], []]); assert.equal(store.rows.get('1')?.status, 'failed')
})

test('only one place can take off someone else\'s tag, and only for that kind of edit (Vera, 3.41 rule 1)', () => {
  const code = readFileSync(join(process.cwd(), 'src/main/tagEditRun.ts'), 'utf8')
  assert.equal(code.split('this.removeTheirs(').length - 1, 1)
  assert.equal(code.split('this.oneOthers(').length - 1, 1)
  assert.match(code, /if \(run\.kind === 'others'\) \{ await this\.oneOthers\(/)
  const others = code.slice(code.indexOf('private async oneOthers('), code.indexOf('/** Adds tags, trying once more after a plain failure.'))
  assert.ok(others.length > 500); assert.doesNotMatch(others, /setTags|removeOne/)
})

// ── Vera's code check of 3.41 ──────────────────────────────────────────────────────────────────────────────────────────

const deafAfterRemove = (flickr: ReturnType<typeof fakeFlickr>): { hears: (t: string[]) => boolean } => {
  const ears = { hears: (_t: string[]) => false }, add = flickr.addTags.bind(flickr)
  flickr.addTags = async (p, t) => { if (flickr.removes.length > 0 && !ears.hears(t)) return; await add(p, t) }
  return ears
}
test('a Resume that Flickr still ignores pauses again and names the tag; a photo without its tag is never called done (must-fix 3)', async () => {
  const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
  const ears = deafAfterRemove(flickr), ed = editor(store, flickr)
  await ed.run(id); await ed.run(id)
  assert.equal(store.state(), 'paused')
  assert.equal(store.rows.get('1')?.status, 'writing'); assert.equal(store.rows.get('1')?.note, TRIED_NOTE); assert.deepEqual(store.lost.get('1'), [['ff trial', 'FF Trial']])
  ears.hears = t => t.includes('ff trial')   // the new spelling still won't go on, but the old one does
  await ed.run(id)
  assert.equal(store.state(), 'done'); assert.equal(store.rows.get('1')?.status, 'failed')
  assert.deepEqual(who(flickr, '1').sort(), ['ff trial:me', 't:someone']); assert.equal(store.lost.size, 0)
})
test('a Resume whose read fails keeps the photo marked as missing its tag (must-fix 3)', async () => {
  const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
  deafAfterRemove(flickr)
  const ed = editor(store, flickr), get = flickr.getTags.bind(flickr)
  await ed.run(id)
  let reads = 0
  flickr.getTags = async p => { if (++reads > 1) throw new Error('offline'); return get(p) }
  await ed.run(id)
  assert.equal(store.state(), 'paused'); assert.equal(store.rows.get('1')?.status, 'writing')
})
test('an Undo that leaves a photo without the tag pauses and says so, and Resume finishes it (must-fix 3; 3.44)', async () => {
  const store = memoryStore(); const id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
  const seen: TagEditProgress[] = [], ed = editor(store, flickr, { onProgress: p => seen.push(p) })
  await ed.run(id)
  deafAfterRemove(flickr)
  await ed.undo(id)
  assert.equal(store.state(), 'stopped'); assert.equal(seen[seen.length - 1].message, halfwayMessage('FF Trial'))
  await ed.undo(id)
  assert.equal(store.lost.get('1')?.length, 1)
})
test('the second tag on a photo is read again after the first comes off: one that changed hands meanwhile stays', async () => {
  const { store, id } = removal({ '1': [['a', X], ['b', X]] })
  const flickr = fakeFlickr({ '1': [theirs('a'), theirs('b')] })
  const remove = flickr.removeTag.bind(flickr)
  flickr.removeTag = async (p, t) => { await remove(p, t); flickr.photos['1'] = [tag('b')] }
  await editor(store, flickr).run(id)
  assert.deepEqual(who(flickr, '1'), ['b:me']); assert.equal(flickr.removes.length, 1)
  assert.deepEqual(store.rows.get('1')?.before, ['a'])
})
test('a removal that fails, one with no answer, a tag id from another photo and no signed-in account all leave the tags alone and say what is known', async () => {
  const one = (): ReturnType<typeof removal> => removal({ '1': [['a', X]] })
  let { store, id } = one(), flickr = fakeFlickr({ '1': [theirs('a')] }, { failRemove: () => new Error('timed out') })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'failed'); assert.deepEqual(who(flickr, '1'), ['a:someone']);
  ({ store, id } = one()); flickr = fakeFlickr({ '1': [theirs('a')] })
  const get = flickr.getTags.bind(flickr); let reads = 0
  flickr.getTags = async p => { if (++reads > 1) throw new Error('offline'); return get(p) }
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'unsure');
  ({ store, id } = one()); flickr = fakeFlickr({ '1': [tag('a', { author: X, id: '9-2-5' })] })
  await editor(store, flickr).run(id)
  assert.deepEqual(flickr.removes, []); assert.equal(store.rows.get('1')?.status, 'failed');
  ({ store, id } = one()); flickr = fakeFlickr({ '1': [theirs('a')] })
  await new TagEditor(store, flickr, { ownerNsid: '', paceMs: 0, sleep: async () => undefined }).run(id)
  assert.deepEqual(flickr.removes, []); assert.equal(store.rows.get('1')?.note, NO_OWNER_NOTE)
})
test('Put back that Flickr ignores isn\'t called done, and a tag someone else added again isn\'t called yours', async () => {
  for (const again of [false, true]) {
    const { store, id } = removal({ '1': [['a', X]] })
    const flickr = fakeFlickr({ '1': [theirs('a')] }), ed = editor(store, flickr)
    await ed.run(id)
    if (again) flickr.photos['1'] = [theirs('a')]; else flickr.addTags = async () => undefined
    await ed.undo(id)
    assert.equal(store.rows.get('1')?.status, 'undofailed')
  }
})
test('a word Flickr trims counts as put back', async () => {
  const { store, id } = removal({ '1': [['b ', X]] })
  const flickr = fakeFlickr({ '1': [theirs('b ')] }), ed = editor(store, flickr)
  await ed.run(id)
  const add = flickr.addTags.bind(flickr)
  flickr.addTags = (p, t) => add(p, t.map(x => x.trim()))
  await ed.undo(id)
  assert.equal(store.rows.get('1')?.status, 'undone')
})

// Vera's recheck: four ways an edit could end without naming a tag the photo is without
const halfway = (): { store: ReturnType<typeof memoryStore>; id: number; flickr: ReturnType<typeof fakeFlickr>; ed: TagEditor } => {
  const store = memoryStore(), id = store.createRun(['ff trial'], ['FF Trial'], ['1'])
  const flickr = fakeFlickr({ '1': [tag('ff trial'), theirs('t')] })
  return { store, id, flickr, ed: editor(store, flickr) }
}
const isLost = (f: ReturnType<typeof fakeFlickr>): boolean => !f.photos['1'].some(t => cleanTag(t.raw) === 'fftrial')

test('an Undo stopped between taking off and adding has the tag written down (recheck 1)', async () => {
  const { store, id, flickr, ed } = halfway()
  await ed.run(id)
  const n = flickr.removes.length, add = flickr.addTags.bind(flickr)
  flickr.addTags = async (p, t) => { if (flickr.removes.length > n) throw new StopEdit('slow down'); await add(p, t) }
  await ed.undo(id)
  assert.ok(isLost(flickr)); assert.equal(store.lost.get('1')?.[0][0], 'FF Trial')
  flickr.addTags = add
  await ed.undo(id)
  assert.equal(store.rows.get('1')?.status, 'undone'); assert.equal(store.lost.size, 0); assert.ok(!isLost(flickr))
})
test('the removal works but its answer is lost and every later read fails: the run pauses and names the tag (recheck 2)', async () => {
  const { store, id, flickr, ed } = halfway()
  const remove = flickr.removeTag.bind(flickr), get = flickr.getTags.bind(flickr)
  let down = false
  flickr.removeTag = async (p, t) => { await remove(p, t); down = true; throw new Error('timed out') }
  flickr.getTags = async p => { if (down) throw new Error('offline'); return get(p) }
  await ed.run(id)
  assert.ok(isLost(flickr)); assert.equal(store.state(), 'paused'); assert.equal(store.lost.size, 1)
})
test('a Resume that can\'t read the photo at all pauses again, and Finish here may then give up (recheck 3)', async () => {
  const { store, id, flickr, ed } = halfway()
  deafAfterRemove(flickr)
  await ed.run(id)
  const get = flickr.getTags.bind(flickr)
  flickr.getTags = async () => { throw new Error('offline') }
  await ed.run(id)
  assert.equal(store.state(), 'paused'); assert.equal(store.rows.get('1')?.status, 'writing'); assert.equal(store.rows.get('1')?.note, TRIED_NOTE)
  flickr.getTags = get
})
test('an Undo that fails keeps the missing tag written down, whatever reason it gives (recheck 4)', async () => {
  const { store, id, flickr, ed } = halfway()
  deafAfterRemove(flickr)
  await ed.run(id)
  flickr.getTags = async () => { throw new Error('offline') }
  await ed.undo(id)
  assert.equal(store.rows.get('1')?.note, 'offline'); assert.equal(store.lost.get('1')?.[0][0], 'ff trial')
})
test('a removal Flickr is slow to show doesn\'t clear the log of a photo that lost its tag', async () => {
  const { store, id, flickr, ed } = halfway()
  const remove = flickr.removeTag.bind(flickr), get = flickr.getTags.bind(flickr)
  let old: EditableTag[] | null = null
  flickr.removeTag = async (p, t) => { old = [...flickr.photos[p]]; await remove(p, t); throw new Error('timed out') }
  flickr.addTags = async () => undefined
  let staleReads = 2
  flickr.getTags = async p => (old && staleReads-- > 0 ? old.map(t => withId(p, t)) : get(p))
  await ed.run(id)
  assert.ok(isLost(flickr)); assert.equal(store.lost.size, 1); assert.ok(store.rows.get('1')?.before)
})

// ── 3.42 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a tag you add by hand while an edit is stopped partway through a photo is yours: Undo leaves it on (#742)', async () => {
  for (const others of [false, true]) {
    const store = memoryStore(); const id = store.createRun(['old'], ['new'], ['1'])
    const flickr = fakeFlickr({ '1': [tag('old'), tag('k'), ...(others ? [theirs('t')] : [])] })
    // Stopped after the save was logged and before it was sent
    store.saveRow(1, { photoId: '1', status: 'writing', before: flickr.photos['1'].map(t => t.raw), after: [...flickr.photos['1'].map(t => t.raw).filter(t => t !== 'old'), 'new'], ...(others ? { note: PER_TAG_NOTE } : {}) })
    flickr.photos['1'].push(tag('mine'))
    const ed = editor(store, flickr)
    await ed.run(id)
    assert.equal(store.rows.get('1')?.status, 'changed')
    assert.ok(flickr.photos['1'].some(t => t.raw === 'new') && !flickr.photos['1'].some(t => t.raw === 'old'))
    await ed.undo(id)
    assert.deepEqual(flickr.photos['1'].map(t => t.raw).sort(), ['k', 'mine', 'old', ...(others ? ['t'] : [])].sort(), others ? 'one tag at a time' : 'whole list')
  }
})

test('a spelling fix that also adds a tag never sends a whole list when the name has a curly mark or a long dash, and neither does its Undo (#743)', async () => {
  for (const [odd, right] of [['Joe\u2019s', "Joe's"], ['A\u2013B Line', 'A-B Line']]) {
    const store = memoryStore(); const id = store.createRun([odd], [right, 'NYC'], ['1'], '', true)
    const flickr = fakeFlickr({ '1': [tag(odd), tag('Old Name')] })
    const ed = editor(store, flickr)
    await ed.run(id)
    assert.deepEqual(who(flickr, '1').sort(), [`${right}:me`, 'NYC:me', 'Old Name:me'].sort())
    await ed.undo(id)
    assert.deepEqual(who(flickr, '1').sort(), [`${odd}:me`, 'Old Name:me'].sort())
    assert.deepEqual(flickr.sets, [], 'never a whole-list save')
  }
})

test('a new spelling and a new tag at once: both are said, and over the limit the two are suggested separately (#738)', () => {
  assert.equal(alsoAdds(['Cemetery'], ['cemetery', 'graveyard']), '“graveyard”')
  assert.equal(alsoAdds(['Cemetery'], ['cemetery']), '')
  assert.equal(alsoAdds(['a'], ['A', 'b', 'c', 'd']), '“b”, “c” and “d”')
  assert.match(respellTooBig(true, 5000, '“graveyard”')!, /You can still add “graveyard”: keep the tag as it's spelled now/)
  assert.equal(longRunNotice(3000), 'This is a long edit: about 82 minutes. You can pause it, and it picks up where it left off.')
})
