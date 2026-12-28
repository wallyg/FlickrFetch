import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { dbStore, latestProgress, queueClearing, finishRunHere } from '../src/main/tagEdit'
import { finishLines, clearedLines, stillToDo, isClearing } from '../src/shared/tagEdit'
import { NOT_CARRIED_NOTE, OTHERS_TAGS_NOTE } from '../src/main/tagEditRun'

// The saved log of tag edits, against the app's real database code (#349, #390).

before(() => {
  openDatabase('editlog@N00')
  // The log as 3.21 left it, with one finished run in it
  getDb()!.exec(`
    CREATE TABLE tag_edit_run (id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, from_json TEXT NOT NULL, to_json TEXT NOT NULL, state TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', touched INTEGER);
    CREATE TABLE tag_edit_row (run_id INTEGER NOT NULL, photo_id TEXT NOT NULL, seq INTEGER NOT NULL, status TEXT NOT NULL, before_json TEXT, after_json TEXT, note TEXT NOT NULL DEFAULT '', PRIMARY KEY (run_id, photo_id)) WITHOUT ROWID;
    INSERT INTO tag_edit_run (created, from_json, to_json, state) VALUES (1, '["old"]', '[]', 'done');
    INSERT INTO tag_edit_row (run_id, photo_id, seq, status) VALUES (1, 'z', 0, 'changed');`)
})

test('a log from before 3.22 is brought up to date, and its finished runs are not shown again', () => {
  const p = latestProgress()
  assert.equal(p?.state, 'done'); assert.equal(p?.unseen, false); assert.equal(p?.changed, 1); assert.equal(p?.clearing, undefined)
})

test('a new run that finishes is unseen, counts photos without the tag, and clearing them is counted apart from the delete', () => {
  const id = dbStore.createRun(['ghost'], [], ['1', '2', '3', '4'])
  dbStore.saveRow(id, { photoId: '1', status: 'changed', before: ['ghost'], after: [] })
  dbStore.saveRow(id, { photoId: '2', status: 'skipped', note: NOT_CARRIED_NOTE })
  dbStore.saveRow(id, { photoId: '3', status: 'skipped', note: NOT_CARRIED_NOTE })
  dbStore.saveRow(id, { photoId: '4', status: 'skipped', note: `${OTHERS_TAGS_NOTE}: x.` })
  dbStore.setState(id, 'done')
  let p = latestProgress()!
  assert.equal(p.unseen, true); assert.equal(p.notCarried, 2); assert.equal(p.othersTags, 1); assert.equal(p.changed, 1); assert.deepEqual(p.from, ['ghost'])
  queueClearing(id, [{ photoId: '2', tags: ['ghost'] }, { photoId: '3', tags: ['ghost'] }])
  assert.deepEqual(dbStore.nextClearRow(id)?.photoId, '2')
  dbStore.saveClearRow(id, { photoId: '3', state: 'adding', add: ['ghost'], before: ['a'] })
  assert.deepEqual(dbStore.nextClearRow(id), { photoId: '3', state: 'adding', add: ['ghost'], before: ['a'], note: undefined })   // the one cut off in the middle comes first
  // Left 'running' with nothing running it, as after quitting: paused, not done, while leftovers remain
  dbStore.setState(id, 'running')
  p = latestProgress()!
  assert.equal(p.state, 'paused'); assert.deepEqual(p.clearing, { total: 2, cleared: 0, left: 0, failed: 0, midway: 1, dropped: 0 })
  assert.equal(p.changed, 1); assert.equal(p.skipped, 3)   // the delete's own result is as it was
})

test('photos that could not be put back, or may not have been saved, are all there for Undo', () => {
  const id = dbStore.createRun(['x'], ['y'], ['1', '2', '3', '4'])
  dbStore.saveRow(id, { photoId: '1', status: 'undofailed', before: ['x'], after: ['y'] })
  dbStore.saveRow(id, { photoId: '2', status: 'unsure', before: ['x'], after: ['y'] })
  dbStore.saveRow(id, { photoId: '3', status: 'writing', before: ['x'], after: ['y'] })
  assert.deepEqual(dbStore.undoRows(id).map(r => r.photoId), ['2', '3', '1'], 'one that already failed is tried last, so it never holds up the rest')
  const c = dbStore.counts(id)
  assert.equal(c.changed, 1); assert.equal(c.undoFailed, 1); assert.equal(c.unsure, 1); assert.equal(c.cutOff, 1)
})

// ── Finish here (#389) ──

test('Finish here keeps what was changed, gives up on the rest, and keeps a half-saved photo for Undo', () => {
  const id = dbStore.createRun(['x'], [], ['1', '2', '3', '4'])
  dbStore.saveRow(id, { photoId: '1', status: 'changed', before: ['x'], after: [] })
  dbStore.saveRow(id, { photoId: '2', status: 'writing', before: ['x'], after: [] })
  dbStore.setState(id, 'stopped')
  assert.deepEqual(finishRunHere(id), { ok: true, runId: id })
  const p = latestProgress()!
  assert.equal(p.state, 'done'); assert.equal(p.unseen, true); assert.equal(p.changed, 1); assert.equal(p.unsure, 1); assert.equal(p.notReached, 2); assert.equal(stillToDo(p), 0)
  assert.equal(finishLines(p).at(-1), 'You stopped before the other 2 photos. They are unchanged.')
  assert.equal(finishLines({ ...p, notReached: 1 }).at(-1), 'You stopped before the other photo. It is unchanged.')
  assert.equal(dbStore.nextRow(id), null)
  assert.deepEqual(dbStore.undoRows(id).map(r => r.photoId), ['1', '2'])
  assert.equal(finishRunHere(id).ok, false)   // already finished
})

test('Finish here while clearing: not with a tag still on a photo; otherwise unstarted leftovers are offered again, or counted as not cleared', () => {
  const id = dbStore.createRun(['g'], [], ['1', '2', '3'])
  for (const p of ['1', '2', '3']) dbStore.saveRow(id, { photoId: p, status: 'skipped', note: NOT_CARRIED_NOTE })
  queueClearing(id, ['1', '2', '3'].map(photoId => ({ photoId, tags: ['g'] })))
  dbStore.saveClearRow(id, { photoId: '1', state: 'adding', add: ['g'] })
  dbStore.setState(id, 'paused')
  assert.equal(finishRunHere(id).ok, false)
  dbStore.saveClearRow(id, { photoId: '1', state: 'todo', add: ['g'] })
  assert.equal(finishRunHere(id).ok, true)
  assert.equal(latestProgress()!.clearing, undefined)   // nothing cleared yet: back to the offer
  queueClearing(id, ['1', '2', '3'].map(photoId => ({ photoId, tags: ['g'] })))
  dbStore.saveClearRow(id, { photoId: '1', state: 'cleared', add: ['g'] })
  dbStore.setState(id, 'stopped')
  assert.equal(finishRunHere(id).ok, true)
  const p = latestProgress()!
  assert.equal(isClearing(p), false)
  assert.ok(clearedLines(p).includes("2 photos weren't cleared. Delete the tag again to clear them."))
})

// ── A photo that cannot be un-tagged (#396) ──

test('once a Resume has failed on a photo, Finish here can give up on it, and it is named', () => {
  const id = dbStore.createRun(['g'], [], ['1', '2'])
  for (const p of ['1', '2']) dbStore.saveRow(id, { photoId: p, status: 'skipped', note: NOT_CARRIED_NOTE })
  queueClearing(id, ['1', '2'].map(photoId => ({ photoId, tags: ['g'] })))
  dbStore.saveClearRow(id, { photoId: '1', state: 'adding', add: ['g'], note: 'Flickr said: no' })
  dbStore.setState(id, 'paused')
  assert.equal(latestProgress()!.clearing!.blocked, 1)
  assert.equal(finishRunHere(id).ok, true)
  const p = latestProgress()!
  assert.equal(p.state, 'done'); assert.equal(isClearing(p), false); assert.equal(dbStore.nextClearRow(id), null)
  assert.deepEqual(p.clearing!.stuckIds, ['1'])
  assert.ok(clearedLines(p).includes("1 photo may still have this tag, which couldn't be removed: g. Remove it from that photo on Flickr."))
  assert.ok(clearedLines(p).includes("1 photo wasn't cleared. Delete the tag again to clear it."))
})
