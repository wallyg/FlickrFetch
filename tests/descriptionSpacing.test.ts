import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { listCount, onListCount } from '../src/renderer/ui/listCount'

// 3.27 "Description and empty-state spacing" (owner's pick, 9 Dec: layout D + centered box). The description sits in a soft panel across the
// full width; a list bar under it has the count on the left and Reason / Sort on the right; an empty list is a centered box in the list area.
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')
const LISTS = ['AuditPanel', 'HealthPanel', 'AlbumsPanel', 'BackupPanel'].map(n => `src/renderer/components/${n}.tsx`)

test('the list bar count is worded for the Show choice', () => {
  assert.equal(listCount(4, 'tag', 'open'), '4 tags to review')
  assert.equal(listCount(1, 'photo', 'open'), '1 photo to review')
  assert.equal(listCount(1234, 'album', 'open'), '1,234 albums to review')
  assert.equal(listCount(3, 'tag', 'plan'), '3 in your plan')
  assert.equal(listCount(7, 'photo', 'fine'), '7 marked fine')
  assert.equal(listCount(0, 'tag', 'open'), '', 'an empty list says nothing on the bar; the box says it')
  assert.equal(onListCount(12), '12 on this list')
  assert.equal(onListCount(0), '')
})

test('the description panel comes first, then the bar with the count and the sort', () => {
  const r = src('src/renderer/components/RuleRail.tsx')
  const panel = r.indexOf('data-list-panel'), bar = r.indexOf('data-list-bar'), sort = r.indexOf('{sort}', bar)
  assert.ok(panel > 0 && bar > panel && sort > bar, 'Sort sits on the bar below the description, not beside it')
  assert.match(r, /background: 'var\(--ff-warm\)'/)
})

test('every Health Check list gives the bar a count', () => {
  for (const f of LISTS) assert.match(src(f), /<ListHead[\s\S]*?count=\{/, f)
})

test('no empty list falls back to a plain grey line (class guard)', () => {
  const dir = join(process.cwd(), 'src/renderer/components')
  const bad = readdirSync(dir).filter(f => f.endsWith('.tsx')).filter(f =>
    /<div style=\{styles\.muted\}>\{[^}]*'Nothing (left|from this check|marked fine)/.test(src(`src/renderer/components/${f}`)))
  assert.deepEqual(bad, [])
})

test('"nothing left" is the all-clear box with its second line', () => {
  for (const f of ['AuditPanel', 'HealthPanel', 'AlbumsPanel', 'DuplicatesList'])
    assert.match(src(`src/renderer/components/${f}.tsx`), /<EmptyList clear title="[^"]+">\{ALL_CLEAR_LINE\}<\/EmptyList>/, f)
  assert.match(src('src/renderer/components/RuleRail.tsx'), /ALL_CLEAR_LINE = 'Everything this check found is fixed, in your plan, or marked fine\.'/)
})
