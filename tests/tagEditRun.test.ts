import test from 'node:test'
import assert from 'node:assert/strict'
import { TagEditor, StopEdit, type EditStore, type EditRow, type EditFlickr, type EditableTag, type EditRunInfo } from '../src/main/tagEditRun'
import type { TagEditState, TagEditProgress } from '../src/shared/types'

// Running a tag edit across photos (#311): the log, Undo, stopping and picking up again.

function memoryStore(): EditStore & { rows: Map<string, EditRow>; state: () => TagEditState } {
  const rows = new Map<string, EditRow>()
  let info: EditRunInfo | null = null
  return {
    rows,
    state: () => info?.state ?? 'done',
    createRun(from, to, ids) { info = { id: 1, from, to, state: 'paused' }; ids.forEach(id => rows.set(id, { photoId: id, status: 'pending' })); return 1 },
    getRun() { return info },
    nextRow() { return [...rows.values()].find(r => r.status === 'pending' || r.status === 'writing') ?? null },
    saveRow(_r, row) { rows.set(row.photoId, row) },
    changedRows() { return [...rows.values()].filter(r => r.status === 'changed') },
    counts() {
      const c = (s: string): number => [...rows.values()].filter(r => r.status === s).length
      return { total: rows.size, changed: c('changed'), skipped: c('skipped'), tooMany: c('toomany'), failed: c('failed'), undone: c('undone') }
    },
    setState(_r, state) { if (info) info.state = state }
  }
}
const tag = (raw: string, extra: Partial<EditableTag> = {}): EditableTag => ({ raw, machine: false, author: 'me', ...extra })
function fakeFlickr(photos: Record<string, EditableTag[]>, hooks: { onSet?: (id: string, tags: string[]) => void; failSet?: (id: string) => Error | null } = {}): EditFlickr & { photos: Record<string, EditableTag[]>; sets: [string, string[]][] } {
  const sets: [string, string[]][] = []
  return {
    photos, sets,
    async getTags(id) { return photos[id].map(t => ({ ...t })) },
    async setTags(id, tags) {
      const err = hooks.failSet?.(id); if (err) throw err
      sets.push([id, tags]); photos[id] = tags.map(t => tag(t)); hooks.onSet?.(id, tags)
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

test('a photo with tags added by someone else, one that would pass 75 tags, and one that fails are each set aside, and the rest go on', async () => {
  const store = memoryStore(); const id = store.createRun(['old'], ['a', 'b'], ['1', '2', '3', '4'])
  const full = Array.from({ length: 74 }, (_, i) => tag(`t${i}`)).concat(tag('old'))
  const flickr = fakeFlickr({ '1': [tag('old'), tag('theirs', { author: 'someone' })], '2': full, '3': [tag('old')], '4': [tag('old')] },
    { failSet: id => (id === '3' ? new Error('Flickr said no') : null) })
  await editor(store, flickr).run(id)
  assert.equal(store.rows.get('1')?.status, 'skipped')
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
