import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sortFindings } from '../src/main/tagAudit'

// Audit lists can be put in order by how sure each row is: Most sure first (the suggested order) or Least sure first.

type Row = { display: string; count: number; confidence: 'high' | 'medium' | 'low' }
const rows: Row[] = [
  { display: 'aphordite', count: 1, confidence: 'medium' },
  { display: 'aragon', count: 1, confidence: 'high' },
  { display: 'aprodite', count: 1, confidence: 'medium' },
  { display: 'atalanta', count: 1, confidence: 'high' }
]

test('Least sure first turns the suggested order over by confidence, and each group keeps its order', () => {
  assert.deepEqual(sortFindings(rows, 'unsure').map(r => r.display), ['aphordite', 'aprodite', 'aragon', 'atalanta'])
})

test('the suggested order is left exactly as the detection gave it, and the other sorts still work', () => {
  assert.deepEqual(sortFindings(rows, 'suggested'), rows)
  assert.deepEqual(sortFindings(rows, undefined), rows)
  assert.deepEqual(sortFindings(rows, 'alpha').map(r => r.display), ['aphordite', 'aprodite', 'aragon', 'atalanta'])
  assert.deepEqual(sortFindings(rows, 'alphaDesc').map(r => r.display), ['atalanta', 'aragon', 'aprodite', 'aphordite'])
  assert.deepEqual(rows.map(r => r.display), ['aphordite', 'aragon', 'aprodite', 'atalanta'], 'the list given is not changed')
})

// Only checks whose rows differ in how sure they are get these two choices; the rest keep "Suggested order", where "sure" would mean nothing
test('the sort box offers Most sure first and Least sure first only where the rows differ in confidence', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/components/AuditPanel.tsx'), 'utf8')
  assert.match(src, /label: 'Most sure first'/)
  assert.match(src, /label: 'Least sure first'/)
  assert.match(src, /sureSort \? \[/)
  assert.match(src, /\(!sureSort && sort === 'unsure'\) \|\| \(category !== 'sentence' && sort === 'longest'\) \? 'suggested'/)
})
