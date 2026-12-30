import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AFTER_EDIT, FollowUp, PRESSED, REBUILD } from '../src/main/followUp'

// An Undo that finished while the Tags list was still updating got no update of its own (#395)

function rig(): { followUp: FollowUp; state: { busy: boolean; runs: number; due: (() => void)[] }; job: () => void } {
  const state = { busy: false, runs: 0, due: [] as (() => void)[] }
  const followUp = new FollowUp(() => state.busy, job => { state.due.push(job) })
  const job = (): void => { state.runs++; state.busy = true }
  return { followUp, state, job }
}

test('asked for while idle, it runs at once and nothing follows', () => {
  const { followUp, state, job } = rig()
  followUp.ask(job)
  assert.equal(state.runs, 1)
  state.busy = false; followUp.ended()
  assert.equal(state.due.length, 0)
})

test('asked for while one is running, it runs once more after that one ends, however often it was asked', () => {
  const { followUp, state, job } = rig()
  followUp.ask(job); followUp.ask(job); followUp.ask(job)
  assert.equal(state.runs, 1)
  state.busy = false; followUp.ended()
  assert.equal(state.due.length, 1)
  state.due[0]()
  assert.equal(state.runs, 2)
  state.busy = false; followUp.ended()
  assert.equal(state.due.length, 1)
})

test('when another run has started in the meantime, it waits for that one too', () => {
  const { followUp, state, job } = rig()
  followUp.ask(job); followUp.ask(job)
  state.busy = false; followUp.ended()
  state.busy = true   // Update now was pressed before the follow-up came due
  state.due[0]()
  assert.equal(state.runs, 1)
  state.busy = false; followUp.ended()
  state.due[1]()
  assert.equal(state.runs, 2)
})

test('a cancelled run takes the waiting one with it', () => {
  const { followUp, state, job } = rig()
  followUp.ask(job); followUp.ask(job)
  state.busy = false; followUp.cancel(); followUp.ended()
  assert.equal(state.due.length, 0)
  followUp.ended()
  assert.equal(state.due.length, 0)
})

test('asked for after Cancel, it still runs once the canceled one has stopped (3.47 code review)', () => {
  const { followUp, state, job } = rig()
  followUp.ask(job); followUp.ask(job, PRESSED); assert.equal(followUp.cancel(), PRESSED); assert.equal(followUp.cancel(), -1)
  followUp.ask(job, PRESSED); state.busy = false; assert.equal(followUp.ended(), true); state.due[0](); assert.equal(state.runs, 2)
  // Canceled in the moment before it starts, it doesn't
  followUp.ask(job, PRESSED); state.busy = false; followUp.ended(); assert.equal(followUp.cancel(), PRESSED); state.due[1](); assert.equal(state.runs, 2)
})

test('the short update after an edit never takes the place of the update or Rebuild you pressed (3.47 code review)', () => {
  const { followUp, state, job } = rig(), ran: string[] = []
  followUp.ask(job); followUp.ask(() => ran.push('pressed'), PRESSED); followUp.ask(() => ran.push('edit'), AFTER_EDIT)
  state.busy = false; followUp.ended(); state.due[0](); assert.deepEqual(ran, ['pressed'])
  state.busy = true; followUp.ask(() => ran.push('edit')); followUp.ask(() => ran.push('rebuild'), REBUILD); followUp.ask(() => ran.push('pressed'), PRESSED)
  state.busy = false; followUp.ended(); state.due[1](); assert.deepEqual(ran, ['pressed', 'rebuild'])
})

test('in the moment before a Rebuild starts, a Refresh and an edit can’t push it out (Vera, 3.47)', () => {
  const { followUp, state, job } = rig(), ran: string[] = []
  state.busy = true; followUp.ask(() => ran.push('rebuild'), REBUILD); state.busy = false; followUp.ended(); assert.equal(followUp.size, REBUILD, 'it counts as ahead')
  state.busy = true; followUp.ask(job); state.busy = false; assert.equal(followUp.ended(), true)
  state.due.forEach(d => d()); assert.deepEqual(ran, ['rebuild']); assert.equal(followUp.size, -1)
})

test('the update after an edit goes through the follow-up, and every scan that ends reports to it', () => {
  const index = readFileSync('src/main/tagIndex.ts', 'utf8')
  assert.match(index, /followUp\.ask\(/)
  assert.match(index, /followUp\.ended\(\)/)
  assert.match(readFileSync('src/main/tagEdit.ts', 'utf8'), /refreshAfterChange\(getWindow\)/)
})
