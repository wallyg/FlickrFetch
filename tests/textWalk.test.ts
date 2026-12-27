import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import RowActions from '../src/renderer/components/RowActions'
import { afterUpdate, appended, nextUnsaved, oneStep, withSaved, type Held } from '../src/shared/textWalk'
import { textFieldOf } from '../src/shared/textEdit'
import { HEALTH_CONDITIONS } from '../src/shared/healthChecks'

// Going down a title or description list (#337).
const rows = (...ids: string[]): { photoId: string }[] => ids.map(photoId => ({ photoId }))
const held = (id: string, at: number): [string, Held<{ photoId: string }>] => [id, { row: { photoId: id }, at }]
const ids = (list: { photoId: string }[]): string => list.map(r => r.photoId).join('')

test('a saved photo stays where it was after the list is read again without it', () => {
  assert.equal(ids(withSaved(rows('a', 'c', 'e'), new Map([held('d', 3), held('b', 1)]))), 'abcde')
  assert.equal(ids(withSaved(rows('a', 'b'), new Map([held('b', 1)]))), 'ab', 'one the list still has is not drawn twice')
  assert.equal(ids(withSaved(rows(), new Map([held('z', 7)]))), 'z')
})

test('a library update takes the saved rows off, but not one saved after it or one that has something to say (#741)', () => {
  const kept = new Map([held('a', 0), held('b', 1), held('c', 2)])
  assert.deepEqual([...afterUpdate(kept, new Set(['a', 'b']), id => id === 'b').keys()], ['b', 'c'])
  assert.equal(afterUpdate(kept, new Set(), () => false), kept)
  const panel = readFileSync(join(process.cwd(), 'src/renderer/components/HealthPanel.tsx'), 'utf8')
  assert.match(panel, /readFor !== due\.key \|\| editText \|\| addTags \|\| fixBox\) return/, 'waits for the new list, and for an open card or the box of a title fix (#751) to close')
})

test('Save and next goes to the next photo not saved yet, and copes with one that left the list', () => {
  const list = rows('a', 'b', 'c', 'd')
  assert.equal(nextUnsaved(list, 'a', 0, new Set(['a', 'b']))?.photoId, 'c')
  assert.equal(nextUnsaved(list, 'd', 0, new Set())?.photoId, undefined)
  assert.equal(nextUnsaved(rows('a', 'c', 'd'), 'b', 1, new Set())?.photoId, 'c', 'marked fine: what followed it stands where it was')
  assert.equal(ids(appended(rows('a', 'b'), rows('b', 'c'))), 'abc')
})

test('the title and description checks, and only those, are fixed with Edit, and No tags with Add tags (#145)', () => {
  const by = (field: string | null): string[] => HEALTH_CONDITIONS.filter(c => textFieldOf(c) === field)
  assert.deepEqual(by('title'), ['title', 'titleGarbled', 'titleSpelling', 'titleSpacing', 'titleNumber', 'locTitle'])   // #372, #540, #548 (3.42)
  assert.deepEqual(by('description'), ['description', 'descLink', 'descCopy', 'descMarkup', 'descTags'])
  const panel = readFileSync(join(process.cwd(), 'src/renderer/components/HealthPanel.tsx'), 'utf8')
  assert.match(panel, /fix=\{textField \|\| tagsList \? undefined : photoPage\(p\)\}/)
  assert.match(panel, /places=\{condition === 'locTitle' \? otherPlaces\(p\) : textField \|\| tagsList \? \[\.\.\.otherPlaces\(p\), photoPage\(p\)\] : otherPlaces\(p\)\}/)   // Open on Flickr moves under Open
})

test('a row just saved has what the save left, the button to edit again and Open, with nothing about plans', () => {
  const html = renderToStaticMarkup(React.createElement(RowActions, {
    status: 'open', onStatus: () => undefined, done: React.createElement('button', null, 'Undo'), edit: React.createElement('button', null, 'Edit title…'),
    places: [{ line: 'In FlickrFetch', button: 'x', inApp: true }, { line: 'On Flickr', button: 'y' }]
  }))
  assert.deepEqual([...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim()), ['Undo', 'Edit title…', 'Open'])
})

test('a screen can never slide up out of its frame (#695)', () => {
  const main = readFileSync(join(process.cwd(), 'src/renderer/pages/MainPage.tsx'), 'utf8')
  for (const name of ['tabPane', 'tabPaneHidden']) assert.match(main, new RegExp(`  ${name}: \\{[^}]*overflow: 'clip'`), `${name} clips`)
  const dot = readFileSync(join(process.cwd(), 'src/renderer/ui/StatusDot.tsx'), 'utf8')
  assert.match(dot, /position: 'relative', display: 'inline-flex'/, 'the hidden word stays with its dot')
})

test('Previous and Next go one row at a time, saved rows too, stop at the ends, and take the place of a row marked fine (#744)', () => {
  const list = rows('a', 'b', 'c'), step = (l: typeof list, id: string, by: 1 | -1, from = 0): string | undefined => oneStep(l, id, from, by)?.photoId
  assert.deepEqual([step(list, 'a', 1), step(list, 'b', -1), step(list, 'a', -1), step(list, 'c', 1)], ['b', 'a', undefined, undefined])
  assert.deepEqual([step(rows('a', 'c'), 'b', 1, 1), step(rows('a', 'c'), 'b', -1, 1), step(rows('b', 'c'), 'a', -1, 0)], ['c', 'a', undefined], 'b, or a, was marked fine')
})
