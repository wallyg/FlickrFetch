import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { FollowUp } from '../src/main/followUp'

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
  state.busy = false; followUp.ended(false)
  assert.equal(state.due.length, 0)
})

test('asked for while one is running, it runs once more after that one ends, however often it was asked', () => {
  const { followUp, state, job } = rig()
  followUp.ask(job); followUp.ask(job); followUp.ask(job)
  assert.equal(state.runs, 1)
  state.busy = false; followUp.ended(false)
  assert.equal(state.due.length, 1)
  state.due[0]()
  assert.equal(state.runs, 2)
  state.busy = false; followUp.ended(false)
  assert.equal(state.due.length, 1)
})

test('when another run has started in the meantime, it waits for that one too', () => {
  const { followUp, state, job } = rig()
  followUp.ask(job); followUp.ask(job)
  state.busy = false; followUp.ended(false)
  state.busy = true   // Update now was pressed before the follow-up came due
  state.due[0]()
  assert.equal(state.runs, 1)
  state.busy = false; followUp.ended(false)
  state.due[1]()
  assert.equal(state.runs, 2)
})

test('a cancelled run takes the waiting one with it', () => {
  const { followUp, state, job } = rig()
  followUp.ask(job); followUp.ask(job)
  state.busy = false; followUp.ended(true)
  assert.equal(state.due.length, 0)
  followUp.ended(false)
  assert.equal(state.due.length, 0)
})

test('the update after an edit goes through the follow-up, and every scan that ends reports to it', () => {
  const index = readFileSync('src/main/tagIndex.ts', 'utf8')
  assert.match(index, /followUp\.ask\(/)
  assert.match(index, /followUp\.ended\(cancelRequested\)/)
  assert.match(readFileSync('src/main/tagEdit.ts', 'utf8'), /refreshAfterChange\(getWindow\)/)
})
