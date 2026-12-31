import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FixAllButton, FixWordButton } from '../src/renderer/components/TitleFixes'
import { lineVerb } from '../src/shared/editLine'
import { doThisBtn } from '../src/renderer/ui/kit'
import type { TagEditProgress } from '../src/shared/types'

// 3.43 fix pass: five repairs from Clara's review of every change to many things at once (#766), and lists that open at their first row (#764).

const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8')

test('the fix buttons are blue and never off, whatever else is going', () => {
  const word = renderToStaticMarkup(React.createElement(FixWordButton, { offer: { word: 'Harbro', to: 'Harbor', photos: 5 }, named: false, onPress: () => undefined }))
  const all = renderToStaticMarkup(React.createElement(FixAllButton, { total: 40, onPress: () => undefined }))
  for (const html of [word, all]) { assert.doesNotMatch(html, /disabled|opacity/); assert.ok(html.includes(`color:${doThisBtn.color as string}`), html) }
  const panel = src('renderer/components/HealthPanel.tsx')
  assert.match(panel, /groupFix = !!offer && offer\.photos > 1/); assert.match(panel, /\|\| groupFix \|\| waits\.length \? quietBtn : doThisBtn/)
  assert.doesNotMatch(panel + src('renderer/components/TitleFixes.tsx'), /useFixWait|Wait for them to finish/)
})

test('nothing is in the way of a title fix any more: the check says when its turn comes, and Fix stays on (one queue, 3.44)', () => {
  const card = src('renderer/components/TitleFixes.tsx')
  assert.match(card, /aheadLine\(/)
  assert.doesNotMatch(card, /inWay|reread|TAGS_BUSY/)
  assert.doesNotMatch(src('main/titleBatch.ts'), /TAGS_BUSY|ONE_AT_A_TIME/, 'a second long edit joins the queue instead of being refused')
})

test('Undo of several photos asks first, from a finished or a paused edit; one photo, and carrying on with an Undo, do not', () => {
  const box = src('renderer/components/EditQueue.tsx')
  assert.match(box, /const onePress = n === 1 && !others/, 'tags that go back as your own ask, however few')
  assert.match(box, /onePress \|\| d\.back \? act\(\(\) => window\.flickrAPI\.undoEdit\(d\.id\)\) : onUndo\(d\)/)
  assert.match(box, /const oneBack = canPutBack === 1 && now\?\.tags\?\.kind !== 'others'[\s\S]+?if \(oneBack\) act\(\(\) => window\.flickrAPI\.undoEdit\(now\.id\)\); else setOver\('now'\)/)
  assert.match(src('renderer/components/ChangesList.tsx'), /<UndoEditCard edit=\{undoAsk\(asking\.done\)\}/, 'History asks with the same question')
})

test('the box says how the edit stands', () => {
  const tags = (p: Partial<TagEditProgress>): TagEditProgress => ({ runId: 9, state: 'running', message: '', total: 17, done: 3, changed: 3, skipped: 0, tooMany: 0, failed: 0, undone: 0, ...p })
  assert.equal(lineVerb({ kind: 'tags', back: false, tags: tags({}) }), 'Editing tags')
  assert.equal(lineVerb({ kind: 'tags', back: true, tags: tags({}) }), 'Putting tags back')
  assert.equal(lineVerb({ kind: 'tags', back: false, tags: tags({ kind: 'others' }) }), 'Removing tags')
  assert.equal(lineVerb({ kind: 'titles', back: false }), 'Fixing titles'); assert.equal(lineVerb({ kind: 'titles', back: true }), 'Putting titles back')
})

test('every list in Health Check goes back to its first row when what it shows changes, not on an update', () => {
  const keys: Record<string, string> = { HealthPanel: "condition, status, year, album?.id ?? '', typed, sort, reason", AuditPanel: 'category, status, sortNow, typed, reason', AlbumsPanel: "condition, status, typed, sort, reason, only?.id ?? ''", BackupPanel: 'list, typed, sort', DuplicatesList: "status, search, album ?? '', sort" }
  for (const [f, key] of Object.entries(keys)) {
    const s = src(`renderer/components/${f}.tsx`)
    assert.ok(s.includes(`= [${key}].join('|')\n`) && s.includes('const listRef = useToTop(listKey)') || s.includes(`const listRef = useToTop([${key}].join('|'))`), f); assert.match(s, /<div ref=\{listRef\} style=\{styles\.list\}>/, f)
  }
  assert.match(src('renderer/hooks/useToTop.ts'), /if \(last\.current === key\) return/)
})

test('a word on its own is American too: Canceling, Canceled', () => {
  const files = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [] })
  for (const f of files(join(process.cwd(), 'src'))) assert.doesNotMatch(readFileSync(f, 'utf8'), /['"`>]Cancell(ing|ed)/, f)
})
