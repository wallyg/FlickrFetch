import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REASON_GROUPS, LOOKALIKE_REASONS, reasonMatches, oddReason } from '../src/shared/oddTags'

// #455 (3.27): Odd characters stays one row; its Reason filter groups the reasons as broken characters or stray punctuation.
test('every reason the check can give sits in one of the groups', () => {
  const src = readFileSync(join(process.cwd(), 'src/shared/oddTags.ts'), 'utf8')
  const fn = src.slice(src.indexOf('export function oddReason'), src.indexOf('return null', src.indexOf('export function oddReason')))
  const given = [...fn.matchAll(/return '([^']+)'/g)].map(m => m[1])
  assert.equal(given.length, 11)   // four lookalike kinds added in 3.36
  const grouped = [...REASON_GROUPS.flatMap(g => g.reasons), ...LOOKALIKE_REASONS]   // lookalikes are their own list since 3.36 UAT
  assert.deepEqual(given.filter(r => !grouped.includes(r)), [], 'a new reason needs a group or the Lookalike list')
  assert.equal(new Set(grouped).size, grouped.length, 'no reason in both groups')
})

test('the filter matches one reason or a whole group', () => {
  assert.equal(reasonMatches('garbled characters', 'group:broken'), true)
  assert.equal(reasonMatches('stray quote mark', 'group:broken'), false)
  assert.equal(reasonMatches(oddReason('MoMA:')!, 'group:stray'), true)
  assert.equal(reasonMatches('hashtag symbol', 'hashtag symbol'), true)
  assert.equal(reasonMatches('anything', ''), true)
})

test('the description says what the filter does', () => {
  assert.match(readFileSync(join(process.cwd(), 'src/shared/cleanupRules.ts'), 'utf8'), /Use the Reason menu to see one kind at a time\./)
})
