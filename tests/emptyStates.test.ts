import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 3.27 UAT: an empty list is said the same way on every Health Check list, in a box of its own under the description, and the description
// sits in a note panel of its own instead of loose text (it doesn't repeat the check's name from the left column).
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('every Health Check list says an empty list with the shared box', () => {
  for (const f of ['AuditPanel', 'HealthPanel', 'AlbumsPanel', 'BackupPanel', 'DuplicatesList']) {
    const s = src(`src/renderer/components/${f}.tsx`)
    assert.match(s, /<ListEmpty good=/, f)
    assert.doesNotMatch(s, /<div style=\{styles\.muted\}>\{status === 'open' \? '(Nothing left|No possible)/, `${f}: no loose empty line left`)
  }
  assert.match(src('src/renderer/components/VideoOriginalsList.tsx'), /<ListEmpty>None of your videos are in an album\.<\/ListEmpty>/)
})

test('the empty box: good news in green with a tick, anything else a plain note', () => {
  const s = src('src/renderer/components/RuleRail.tsx')
  assert.match(s, /export function ListEmpty\(\{ good, children \}/)
  assert.match(s, /role="status"/)
  assert.match(s, /good \? \{ background: 'var\(--ff-success-bg\)'/)
  assert.match(s, /<Icon name=\{good \? 'check' : 'info'\}/)
})

test('the description sits in a pale blue note, with no heading repeating the left column', () => {
  const s = src('src/renderer/components/RuleRail.tsx')
  assert.match(s, /background: 'var\(--ff-info-bg\)', border: '1px solid var\(--ff-info-line\)'/)
  assert.doesNotMatch(s, /export function ListHead\(\{ title/)
})

test('a list emptied by a filter is not said as good news (third review)', () => {
  const h = src('src/renderer/components/HealthPanel.tsx')
  assert.match(h, /<ListEmpty good=\{status === 'open' && !search && !year && !reason/)
  assert.match(h, /Press Rebuild in the notice at the top\.' : search \?/, 'the Rebuild and spell-checker notices come before the search message')
  for (const f of ['AuditPanel', 'AlbumsPanel']) assert.match(src(`src/renderer/components/${f}.tsx`), /<ListEmpty good=\{status === 'open' && !search && !reason\}>/, f)
})
