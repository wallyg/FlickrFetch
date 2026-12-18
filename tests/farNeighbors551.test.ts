import test from 'node:test'
import assert from 'node:assert/strict'
import { farFromNeighbors } from '../src/main/photoHealth'

// #551: made-up dates one second apart, and photos pinned at the same spot in the same moment, no longer mislead "far from the photos before and after it"
const NYC = { lat: 40.75, lon: -73.99 }, LA = { lat: 34.05, lon: -118.24 }, DC = { lat: 38.9, lon: -77.03 }
const p = (id: string, t: number, at: { lat: number; lon: number }): { id: string; t: number; lat: number; lon: number } => ({ id, t, ...at })

test('a run of 8+ photos a second apart is left out, so the real photo beside it is not flagged', () => {
  const trip = [p('a', 0, DC), p('b', 600, DC), p('c', 1200, DC)]
  const run = Array.from({ length: 12 }, (_, i) => p(`r${i}`, 1500 + i, LA))   // a whole event "in 12 seconds"
  const all = [...trip, ...run, p('d', 1530, DC), p('e', 2000, DC)].sort((x, y) => x.t - y.t)
  assert.deepEqual(farFromNeighbors(all), [])
})

test('a real slip is still found, also when a photo at the same spot in the same moment sits beside it', () => {
  assert.deepEqual(farFromNeighbors([p('a', 0, NYC), p('m', 600, LA), p('b', 1200, NYC)]), ['m'])
  // two photos pinned together at the wrong place: each one's neighbor was the other, so neither was found before
  const pair = farFromNeighbors([p('a', 0, NYC), p('m1', 600, LA), p('m2', 614, LA), p('b', 1200, NYC)])
  assert.deepEqual(pair, ['m1', 'm2'])
})

test('a short run (fewer than 8) is kept: burst photos are real', () => {
  const burst = Array.from({ length: 5 }, (_, i) => p(`s${i}`, 600 + i, LA))
  assert.deepEqual(farFromNeighbors([p('a', 0, NYC), ...burst, p('b', 1200, NYC)]).length, 5)
})
