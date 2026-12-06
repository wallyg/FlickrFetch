import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nextAfter } from '../src/renderer/ui/tagFinding'

// Working down a tag list: Change, then Fix the next typo (#408)

const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
type Row = { tag: string; editable?: boolean }
const rows = (...tags: string[]): Row[] => tags.map(tag => ({ tag, editable: !tag.startsWith('~') }))
const key = (r: Row): string => r.tag
const can = (r: Row): boolean => r.editable !== false

test('the next finding is the row below the one the card was opened from', () => {
  assert.equal(nextAfter(rows('pairs', 'londn', 'chicgo'), key, { key: 'londn', at: 1 }, can)?.row.tag, 'chicgo')
})

test('once the list is read again without the fixed row, the row now in its place is next', () => {
  assert.equal(nextAfter(rows('pairs', 'chicgo', 'bostn'), key, { key: 'londn', at: 1 }, can)?.row.tag, 'chicgo')
})

test('rows that cannot be edited are passed over, and the end of the list has no next', () => {
  assert.equal(nextAfter(rows('londn', '~odd', 'chicgo'), key, { key: 'londn', at: 0 }, can)?.row.tag, 'chicgo')
  assert.equal(nextAfter(rows('pairs', 'londn'), key, { key: 'londn', at: 1 }, can), null)
  assert.equal(nextAfter(rows('pairs'), key, { key: 'londn', at: 5 }, can), null)
})

test('a finding opens straight on Before and After, and the finished screen offers the next one with Close made quiet', () => {
  const card = read('src/renderer/components/EditTagCard.tsx')
  assert.match(card, /if \(step !== 'choose' \|\| !straightOnce\.current\) return[\s\S]*toPreview\(\)/)
  assert.match(card, /onClick=\{close\}>Close<\/button>\{nextHere && <button[\s\S]{0,120}?onClick=\{fixNext\}>\{next\.label\}/)
  assert.match(card, /offer > 0 \|\| nextHere \? quietBtn : primaryBtn/)
  assert.match(card, /onClick=\{close\}>Cancel<\/button><button[^\n]*\{straight && !editedFix \? 'Edit the fix' : 'Back'\}/, 'Before and After has Cancel, and Edit the fix when opened from a finding')
  const panel = read('src/renderer/components/AuditPanel.tsx')
  assert.match(panel, /'Fix the next typo'/)
})
