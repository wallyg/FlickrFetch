import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { fixInWay, type TitleBatchProgress } from '../src/shared/titleBatch'
import { FixAllButton, FixWordButton } from '../src/renderer/components/TitleFixes'
import { runHeading } from '../src/renderer/components/EditTagCard'
import { doThisBtn } from '../src/renderer/ui/kit'
import type { TagEditProgress, TagEditState } from '../src/shared/types'

// 3.43 fix pass: five repairs from Clara's review of every change to many things at once (#766), and lists that open at their first row (#764).

const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8')
const titles = (p: Partial<TitleBatchProgress>): TitleBatchProgress => ({ batchId: 4, state: 'running', message: '', created: 0, total: 19, fixed: 6, unsure: 0, left: 0, notReached: 0, toDo: 13, undone: 0, kept: 0, undoFail: 0, canUndo: 6, seen: false, word: { from: 'Harbro', to: 'Harbor' }, ...p } as TitleBatchProgress)
const tags = (state: TagEditState, p: Partial<TagEditProgress> = {}): TagEditProgress => ({ runId: 9, state, message: '', total: 17, done: 3, changed: 3, skipped: 0, tooMany: 0, failed: 0, undone: 0, label: 'old mil → Old Mill', ...p })

test('the fix buttons are blue and never off, whatever else is going', () => {
  const word = renderToStaticMarkup(React.createElement(FixWordButton, { offer: { word: 'Harbro', to: 'Harbor', photos: 5 }, named: false, onPress: () => undefined }))
  const all = renderToStaticMarkup(React.createElement(FixAllButton, { total: 40, onPress: () => undefined }))
  for (const html of [word, all]) { assert.doesNotMatch(html, /disabled|opacity/); assert.ok(html.includes(`color:${doThisBtn.color as string}`), html) }
  const panel = src('renderer/components/HealthPanel.tsx')
  assert.match(panel, /groupFix = !!offer && offer\.photos > 1/); assert.match(panel, /\|\| groupFix \? quietBtn : doThisBtn/)
  assert.doesNotMatch(panel + src('renderer/components/TitleFixes.tsx'), /useFixWait|Wait for them to finish/)
})

test('what is in the way of a title fix is said in the check, with how far it is; nothing else counts as in the way', () => {
  assert.equal(fixInWay(titles({}), null)?.text, 'The fix of Harbro → Harbor is still going: 6 of its 19 titles done.')
  assert.match(fixInWay(titles({ word: undefined }), null)!.text, /^The fix of spacing and punctuation is still going/)
  const held = fixInWay(titles({ state: 'paused' }), null)!
  assert.equal(held.paused, true); assert.match(held.text, /is paused, so these titles can’t be fixed yet\. Press Cancel to close this box\. Then press Titles paused at the top of the window, and press Resume or Finish here\./)
  const tag = fixInWay(null, tags('running'))!
  assert.equal(tag.text, 'A tag edit (old mil → Old Mill) is still going: 3 of 17 photos done.'); assert.equal(tag.titles, false)
  assert.match(fixInWay(null, tags('undoing', { undone: 1 }))!.text, /is being undone: 1 of 4 photos done/)
  assert.equal(fixInWay(titles({ state: 'undoing' }), null)!.over, 'The undo of the fix of Harbro → Harbor has finished.')
  // Titles can start while a tag edit is paused, so that isn't in the way (the main process says the same)
  for (const s of ['paused', 'stopped', 'done', 'undone'] as const) assert.equal(fixInWay(null, tags(s, { waiting: 2 })), null, s)
  for (const s of ['done', 'undone'] as const) assert.equal(fixInWay(titles({ state: s }), null), null, s)
  assert.match(src('main/titleBatch.ts'), /if \(longEditGoing\('tags'\)\) return TAGS_BUSY\n\s*if \(titleBatchGoing\(\)\) return ONE_AT_A_TIME/, 'the main process still refuses a second long edit')
})

test('Fix waits for the other edit, and titles are read again when a title fix ends, so none it fixed is offered again', () => {
  const card = src('renderer/components/TitleFixes.tsx')
  assert.match(card, /canStart = on > 0 && !busy && !inWay && !reread &&/)
  assert.match(card, /if \(blocker\.current\.titles\) setReread\(true\)/)
  assert.match(card, /asking \|\| hold \|\| settled !== text/)
  assert.match(card, /!reread \|\| !preview \|\| spelling\.asking\) return/, 'typing as the other fix ends never holds up the reading, or both would wait for ever')
  assert.match(card, /catch\(\(\) => \{ if \(alive\) \{ setPreview\(\{ \.\.\.preview, lines: \[\]/, 'titles that could not be read again leave nothing to start')
  assert.doesNotMatch(card, /\[reread, !preview, spelling\.waiting\]/)
})

test('Undo of several photos asks first, from a finished or a paused edit; one photo, and carrying on with an Undo, do not', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /p\.state === 'done' && toPutBack\(p\) > 0 && <button[^\n]*\(toPutBack\(p\) > 1 \? setAskEnd\(true\) : undoNow\(p\.runId\)\)/)
  assert.match(card, /\(toPutBack\(p\) > 1 && !putting \? setAskEnd\(true\) : undoNow\(p\.runId\)\)/)
  assert.match(card, /if \(askEnd\) \{[^}]*?body = <>\{p\.label/, 'only the question, with no second pink button')
  assert.match(card, /setAskUndo\(false\) \}, \[last\?\.runId\]\)/, 'the question never passes on to a newer edit')
  assert.match(card, /const escape = \(\): void => \{ if \(askEnd\) \{ setAskEnd\(false\); return \}/)
  assert.match(card, /setAskUndo\(true\)\}>\{undoWords\(last\.kind\)\}…</, 'the Last edit line always asks, so its button has the dots')
  assert.equal((card.match(/flickrAPI\.undoTagEdit\(/g) ?? []).length, 3, 'after the question, from the Last edit line after its question, and Try Undo again')
})

test('the tag box says how the edit stands', () => {
  assert.deepEqual((['running', 'undoing', 'paused', 'stopped', 'done', 'undone'] as const).map(s => runHeading(tags(s))), ['Editing tags', 'Putting tags back', 'Paused', 'Paused', 'Finished', 'Finished'])
  assert.equal(runHeading(tags('done', { waiting: 2 }), true), 'Editing tags', 'between two queued edits')
  assert.equal(runHeading(tags('running', { kind: 'others' })), 'Removing tags')
  assert.doesNotMatch(src('renderer/components/EditTagCard.tsx'), /'Tag edits'/)
})

test('every list in Health Check goes back to its first row when what it shows changes, not on an update', () => {
  const keys: Record<string, string> = { HealthPanel: 'condition, status, year, typed, sort, reason', AuditPanel: 'category, status, sortNow, typed, reason', AlbumsPanel: 'condition, status, typed, sort, reason', BackupPanel: 'list, typed, sort', DuplicatesList: 'status, search, sort' }
  for (const [f, key] of Object.entries(keys)) {
    const s = src(`renderer/components/${f}.tsx`)
    assert.ok(s.includes(`const listRef = useToTop([${key}].join('|'))`), f); assert.match(s, /<div ref=\{listRef\} style=\{styles\.list\}>/, f)
  }
  assert.match(src('renderer/hooks/useToTop.ts'), /if \(last\.current === key\) return/)
})

test('a word on its own is American too: Canceling, Canceled', () => {
  const files = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [] })
  for (const f of files(join(process.cwd(), 'src'))) assert.doesNotMatch(readFileSync(f, 'utf8'), /['"`>]Cancell(ing|ed)/, f)
})
