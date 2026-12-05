import test from 'node:test'
import assert from 'node:assert/strict'
import { listUpdateKey } from '../src/shared/tagEdit'
import type { TagEditProgress } from '../src/shared/types'

// The Tags list is asked to update once for each set of changes, not once for each run and state (#396)

const prog = (p: Partial<TagEditProgress>): TagEditProgress => ({ runId: 5, state: 'done', message: '', total: 5, done: 5, changed: 5, skipped: 0, tooMany: 0, failed: 0, undone: 0, ...p })

test('Finish here on a stopped Undo is a new change, although the run was done before', () => {
  assert.notEqual(listUpdateKey(prog({ changed: 3, undone: 2 })), listUpdateKey(prog({})))
})

test('Try Undo again that puts more back is a new change, although the run was undone before', () => {
  assert.notEqual(listUpdateKey(prog({ state: 'undone', changed: 0, undone: 5 })), listUpdateKey(prog({ state: 'undone', changed: 2, undone: 3 })))
})

test('the same outcome reported twice is asked for once', () => {
  assert.equal(listUpdateKey(prog({ message: 'a' })), listUpdateKey(prog({ message: 'b' })))
})
