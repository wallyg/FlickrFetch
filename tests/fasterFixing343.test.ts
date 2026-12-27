import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import EditProgress, { type EditProgressProps } from '../src/renderer/components/EditProgress'
import SelectBar from '../src/renderer/components/SelectBar'
import CardWalk from '../src/renderer/components/CardWalk'
import { sharedWord } from '../src/renderer/components/TitleFixes'
import { pillWords } from '../src/shared/tagEdit'
import type { TagEditProgress } from '../src/shared/types'

// 3.43 Faster Fixing: the shared progress box (#758), every title listed when there is one kind of fix (#757), and a tidier Misspelled title.

const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8')
const none = (): void => undefined
const show = (p: Partial<EditProgressProps>): string => renderToStaticMarkup(React.createElement(EditProgress, { label: 'Fixing titles', count: '2 of 47 titles', at: 2, of: 47, going: true, pill: 'Fixing titles', onPause: none, onResume: none, onStop: none, ...p }))
const buttons = (html: string): string[] => [...html.matchAll(/<button[^>]*>([^<]*)</g)].map(m => m[1])

test('the progress box: Pause then Stop under the bar, Resume in the same spot, and words that say it can be closed and how to come back', () => {
  const going = show({})
  assert.deepEqual(buttons(going), ['Pause', 'Stop']); assert.ok(going.indexOf('progressbar') < going.indexOf('Pause'))
  assert.match(going, /<b>You can close this\. It keeps going\.<\/b> To see it again, press Fixing titles at the top of the window\./)
  assert.match(going, /aria-valuemax="47" aria-valuenow="2"/)
  assert.match(show({ waiting: true }), /Waiting for Flickr’s hourly limit\. It starts again by itself\. <b>You can close this/)
  const held = show({ going: false, pill: 'Titles paused' })
  assert.deepEqual(buttons(held), ['Resume']); assert.match(held, /<b>Nothing more happens until you press Resume\.<\/b> To come back here, press Titles paused at the top of the window\./)
  assert.deepEqual(buttons(show({ onPause: undefined })), ['Stop'], 'putting tags back can only be stopped')
  assert.deepEqual(buttons(show({ going: false, onResume: undefined })), [])
})

test('titles and tags use the same progress box, with Close at the bottom of both', () => {
  for (const f of ['TitleFixes', 'EditTagCard']) assert.match(src(`renderer/components/${f}.tsx`), /<EditProgress /)
  assert.match(src('renderer/components/TitleFixes.tsx'), /\? <button key="close" style=\{primaryBtn\} onClick=\{onClose\}>Close<\/button>/)
  const p = { state: 'running', done: 3, total: 9, waiting: 2, dropped: 1 } as unknown as TagEditProgress
  assert.equal(pillWords(p), 'Editing tags'); assert.equal(pillWords({ ...p, state: 'paused' }), 'Tag edit paused'); assert.equal(pillWords({ ...p, state: 'stopped' }), 'Tag edit stopped')
})

test('one kind of fix lists every title with no heading; the box grows with its titles instead of leaving an empty space', () => {
  const card = src('renderer/components/TitleFixes.tsx')
  assert.match(card, /all = single \|\| open\.has\(g\.kind\)/); assert.match(card, /\{!single && <div data-kind=/)
  assert.doesNotMatch(card, /\bheight: 'min\(720px/)
})

test('why selected titles can\'t be fixed together is said in the bar, in place of a dimmed button', () => {
  const bar = (wait: string): string => renderToStaticMarkup(React.createElement(SelectBar, { count: 2, shown: 5, onSelectAll: none, onClear: none, fix: { label: 'Fix 2 titles…', run: none, wait } }))
  assert.match(bar(''), />Fix 2 titles…</)
  const why = (sharedWord([{ words: [{ word: 'Harbro', to: 'Harbor', photos: 5 }] }, { words: [{ word: 'Gardne', to: 'Garden', photos: 2 }] }]) as { why: string }).why
  assert.match(bar(why), /These titles have different misspellings, so they can’t be fixed together\./); assert.doesNotMatch(bar(why), /Fix 2 titles/)
})

test('Misspelled title has one link for what was fixed, and titles fixed together have no Undo of their own', () => {
  const card = src('renderer/components/TitleFixes.tsx'), panel = src('renderer/components/HealthPanel.tsx')
  assert.match(card, />Recent title fixes…</); assert.doesNotMatch(card + panel, /Undo earlier title fixes|TitleFixLine/)
  assert.match(src('renderer/components/TextUndoLine.tsx'), /\{!mark\.group && <button/); assert.match(src('renderer/ui/titleFixes.ts'), /group: true \}, changed: true, many: true/)
  assert.match(panel, /p\.kind === 'Less certain'\) && <span/)
})

test('Previous, the count and Next: off at the ends with the reason, named for a screen reader, the keys on hover (#744)', () => {
  const at = (first: boolean, last: boolean, disabled = false): string => renderToStaticMarkup(React.createElement(CardWalk, { count: '3 of 349', first, last, disabled, onMove: none }))
  const mid = at(false, false)
  assert.match(mid, /aria-label="Previous photo" title="Previous photo \(⌘\[\)"[\s\S]*Previous<\/button>[\s\S]*3 of 349[\s\S]*aria-label="Next photo" title="Next photo \(⌘\]\)">Next/); assert.doesNotMatch(mid, /disabled/)
  assert.match(at(true, false), /disabled=""[^>]*aria-label="Previous photo" title="This is the first photo in the list"/); assert.match(at(false, true), /disabled=""[^>]*aria-label="Next photo" title="This is the last photo in the list"/)
  assert.equal((at(false, false, true).match(/disabled=""/g) ?? []).length, 2)
})

test('both cards you go down photo by photo share it; Skip is gone from both, and every way off a photo with something typed asks first (#744, #701)', () => {
  const card = src('renderer/components/EditTextCard.tsx'), tags = src('renderer/components/AddTagsCard.tsx')
  for (const c of [card, tags]) { assert.match(c, /<CardWalk /); assert.doesNotMatch(c, />Skip|press Skip|Press Skip/) }
  assert.match(card, /\{walk && count && <CardWalk/, 'only from a list: a card opened from the plan or a photo\'s page has none')
  assert.match(tags, /if \(unsaved && !end && !sure\) \{ setLeaving\(how\); return \}/)
  assert.match(tags, /onClick=\{\(\) => leave\('fine'\)\}/); assert.doesNotMatch(tags, /onClick=\{next\}/)
  assert.match(card, /news\.photoId === target\.photoId && news\.mark\?\.editId === null/, 'an Undo on the open photo reads it again')
})

test('on both cards nothing typed is lost on the way to another photo, and a question goes when its photo does (Vera, 3.43)', () => {
  const card = src('renderer/components/EditTextCard.tsx'), tags = src('renderer/components/AddTagsCard.tsx')
  assert.equal((card.match(/disabled=\{working\} readOnly=\{turning\}/g) ?? []).length, 2, 'both boxes')
  assert.equal((card.match(/setTurning\(true\)/g) ?? []).length, 2); assert.equal((card.match(/finally \{[^}]*setTurning\(false\)/g) ?? []).length, 2)
  assert.match(tags, /setMessage\(''\); setLeaving\(null\)   \/\/ a question/); assert.match(tags, /setUndoNote\(''\); setLeaving\(null\)/)
  assert.match(tags, /const markFine = \(\): void => \{ const id = p!\.photoId; setBusy\(true\)/)
})

test('Clara and Tess, dev app: the spelling box says what is wrong in yellow, shows which spelling is picked, and keeps its note while you type', () => {
  const s = readFileSync(join(process.cwd(), 'src/renderer/components/TitleFixes.tsx'), 'utf8')
  assert.match(s, /warn: spelling\.noteFor !== '' && plainWord\(spelling\.noteFor\) !== plainWord\(word\.offered\.from\)/, 'an empty box or the same word is not a warning')
  assert.match(s, /style=\{spelling\.text === o \? \{ \.\.\.quietBtn, \.\.\.selectedOn \} : quietBtn\} aria-pressed=\{spelling\.text === o\}/)
  assert.ok(!/waiting \? '' : said/.test(s) && !/spelling\.waiting \? null/.test(s), 'the note does not come and go under the box')
  assert.match(s, /if \(lookedUp\.current === looked\) setUnknown\(known \? '' : text\.trim\(\)\)/, 'a late answer about an earlier spelling is dropped')
  assert.match(s, /If you close this, your new spelling\$\{unchecked/)
  assert.ok(!s.includes('the spelling you typed'), 'it may have been picked, not typed')
})

test('Tess, dev app: Keep editing goes back to the box you were in, and a long word can not push Save and next to a second line', () => {
  const s = readFileSync(join(process.cwd(), 'src/renderer/components/EditTextCard.tsx'), 'utf8')
  assert.match(s, /onFocus=\{e => \{ if \(e\.target instanceof HTMLTextAreaElement\) from\.current = e\.target \}\}/)
  assert.ok(!s.includes('from.current = document.activeElement'))
  assert.match(s, /fineFoot: \{[^}]*minWidth: 0, flex: '1 1 160px' \}/)
  assert.match(s, /<span style=\{styles\.cut\}>\{fineText\}<\/span>\{fineEnd\}<\/button>/, 'the word is cut short, never ", next"')
  assert.match(readFileSync(join(process.cwd(), 'src/renderer/components/SelectBar.tsx'), 'utf8'), /minWidth: fix\?\.wait \? 200 : 0/)
})
