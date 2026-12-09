import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLEANUP_RULES, logicOf } from '../src/shared/cleanupRules'

// #452 (3.27): each check has a short name, two or three lines above its list, and Show details for the full rules (owner's layout, 8 Dec).
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('every description fits in two or three lines', () => {
  const long = CLEANUP_RULES.filter(r => r.blurb.split(/\s+/).length > 50).map(r => `${r.id}: ${r.blurb.split(/\s+/).length} words`)
  assert.deepEqual(long, [])
})

test('the rules open with Show details, in place of the (i) hover', () => {
  const r = src('src/renderer/components/RuleRail.tsx')
  assert.match(r, /\{open \? 'Hide details' : 'Show details'\}/)
  assert.match(r, /aria-expanded=\{open\}/)
  assert.doesNotMatch(r, /HoverNote/)
})

test('no rule text tells you a Rebuild is needed (owner: drop it everywhere)', () => {
  assert.deepEqual(CLEANUP_RULES.filter(r => /Rebuild/.test(logicOf(r.id) ?? '')).map(r => r.id), [])
})

test('the owner\'s answers are in', () => {
  const name = (id: string): string => CLEANUP_RULES.find(r => r.id === id)!.name
  assert.equal(name('tags:noaccent'), 'Plain tags missing an accented spelling')
  assert.equal(name('tags:notwin'), 'Accented tags missing a plain spelling', 'named as a pair')
  assert.match(CLEANUP_RULES.find(r => r.id === 'tags:generic')!.blurb, /You choose the words/)
  assert.match(logicOf('tags:numbers')!, /press This one is fine/)
  assert.match(logicOf('photos:locFar')!, /# What to do/)
  assert.match(logicOf('photos:locNull')!, /show under “No location” too/)
  assert.equal(CLEANUP_RULES.find(r => r.id === 'photos:titleGarbled')!.blurb, 'Titles with web codes like &#39;, three or more question marks, or scrambled letters.', 'kept as is')
})

test('names shown on the Tags overview come from the one list of checks', () => {
  assert.doesNotMatch(src('src/renderer/components/AuditOverview.tsx'), /'Names stuck together'|'Run-ons'/)
})

test('rule texts name other checks by their current names (review fix)', () => {
  const text = src('src/shared/cleanupRules.ts')
  for (const old of ['Plain tags that may need accents', 'Accented tags with no plain twin', 'Names stuck together', 'Placeholder date', 'Located at 0, 0', 'Possessive on its own']) assert.ok(!text.includes(old), old)
})
