import test from 'node:test'
import assert from 'node:assert/strict'
import { undoPlan } from '../src/shared/tagUndo'
import { finishLines, toPutBack, stillToDo, needsListUpdate } from '../src/shared/tagEdit'
import type { TagEditProgress } from '../src/shared/types'

// What putting a photo back means (#349), and what the screen says.

test('a photo untouched since goes back exactly, order and spelling', () => {
  assert.deepEqual(undoPlan(['b', 'New York'], ['nyc', 'b'], ['b', 'New York']), { kind: 'write', next: ['nyc', 'b'] })
})

test('a photo that shows nothing of the edit needs no write', () => {
  assert.deepEqual(undoPlan(['nyc', 'b'], ['nyc', 'b'], ['b', 'New York']), { kind: 'nothing' })
  assert.deepEqual(undoPlan(['b', 'nyc', 'later'], ['nyc', 'b'], ['b', 'New York']), { kind: 'nothing' })
})

test('only the edit is reversed: a tag removed since stays removed, and a spelling fix goes back', () => {
  assert.deepEqual(undoPlan(['New York'], ['nyc', 'b'], ['b', 'New York']), { kind: 'write', next: ['nyc'] })
  assert.deepEqual(undoPlan(['Sunset Beach', 'z'], ['SunsetBeach'], ['Sunset Beach']), { kind: 'write', next: ['z', 'SunsetBeach'] })
})

test('putting a tag back on a photo that has filled up since is not tried', () => {
  const full = Array.from({ length: 75 }, (_, i) => `t${i}`)
  assert.deepEqual(undoPlan(full, ['gone', 'a'], ['a']), { kind: 'toomany' })
})

const prog = (p: Partial<TagEditProgress>): TagEditProgress => ({ runId: 1, state: 'done', message: '', total: 0, done: 0, changed: 0, skipped: 0, tooMany: 0, failed: 0, undone: 0, ...p })

test('the screen says what could not be put back, and what may or may not have been saved', () => {
  assert.deepEqual(finishLines(prog({ state: 'undone', undone: 3, changed: 1, undoFailed: 1 })), ['Undone. 3 photos have the earlier tags back.', "1 photo couldn't be put back. It still has the change."])
  assert.match(finishLines(prog({ unsure: 2 })).join(' '), /2 photos may or may not have been saved/)
  assert.equal(toPutBack(prog({ changed: 1, unsure: 2, cutOff: 1 })), 4)
  assert.equal(stillToDo(prog({ total: 10, changed: 2, unsure: 1, cutOff: 1 })), 7)
  assert.equal(needsListUpdate(prog({ unsure: 1 })), true)
})

test('when nothing could be put back the screen does not say Undone, and names the button that tries again', () => {
  const lines = finishLines(prog({ state: 'undone', undone: 0, unsure: 1 }))
  assert.equal(lines[0], 'Nothing could be put back.')
  assert.match(lines[1], /Try Undo again checks it/)
})
