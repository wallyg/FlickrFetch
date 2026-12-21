import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { listTagNames, addTagSqlFunctions } from '../src/main/tagIndex'
import { noPhotosLine, selectedCountLine, tagCountLine, tagsAsText } from '../src/shared/tagText'
import { addTag, tagTables } from './helpers'

before(() => {
  openDatabase('tagtext@N00')
  const db = getDb()!
  tagTables(db)
  addTagSqlFunctions(db)
  addTag(db, 'North Park', ['1'])
  addTag(db, 'North, Park Row', ['1', '2'])
  addTag(db, 'South Gate', ['3'])
})

test('tags are copied as one comma-separated line, and a tag with a comma or quote of its own is quoted', () => {
  assert.equal(tagsAsText(['10th ward', 'park']), '10th ward, park')
  assert.equal(tagsAsText(['washington, dc', 'the "loop"', 'park']), '"washington, dc", "the ""loop""", park')
  assert.equal(tagsAsText([]), '')
})

test('Copy all takes every tag the list matches, as shown and in the list order', () => {
  assert.deepEqual(listTagNames({ text: 'north', sort: 'alpha' }), ['North Park', 'North, Park Row'])
  assert.deepEqual(listTagNames({ text: 'north', sort: 'count' }), ['North, Park Row', 'North Park'])
  assert.equal(listTagNames({ limit: 1 }).length, 3)   // the page size of the list does not cap it
})

test('the count line agrees with the number of tags', () => {
  assert.equal(tagCountLine(80, 'arr', 'contains', false), '80 tags contain “arr”')
  assert.equal(tagCountLine(1, 'arr', 'contains', false), '1 tag contains “arr”')
  assert.equal(tagCountLine(2, ' new ', 'startsWith', true), '2 tags start with “new” within the chosen letter')
  assert.equal(tagCountLine(3, 'ing', 'endsWith', false), '3 tags end with “ing”')
  assert.equal(tagCountLine(1, 'loop', 'exact', false), '1 tag exactly matches “loop”')
  assert.equal(tagCountLine(1200, '', 'contains', false), '1,200 different tags in total')
  assert.equal(tagCountLine(12, '', 'contains', true), '12 tags')
})

test('the selected tags’ photo count says the photos are different ones when some photo has more than one of the tags', () => {
  assert.equal(selectedCountLine(3, true), '3 different photos')
  assert.equal(selectedCountLine(3, false), '3 photos')
  assert.equal(selectedCountLine(1, true), '1 photo')
  assert.equal(selectedCountLine(0, false), '0 photos')
  assert.equal(selectedCountLine(1200, true), '1,200 different photos')
})

test('the organizer button under the selected tags is always there, and its note is drawn away from the buttons (#379)', () => {
  const panel = readFileSync('src/renderer/components/TagsPanel.tsx', 'utf8')
  assert.match(panel, /<BatchEditButton key=\{[^\n]*noteHost=\{noteHost\} off=\{matchCount === 0 \?/)
  assert.doesNotMatch(panel, /matchCount !== 0 && <BatchEditButton/)
})

test('no photos is said in words, for the tags and the any or all choice', () => {
  assert.equal(noPhotosLine(4, 'all'), 'No photo has all 4 of these tags')
  assert.equal(noPhotosLine(2, 'all'), 'No photo has both of these tags')
  assert.equal(noPhotosLine(3, 'any'), 'No photos have these tags')
  assert.equal(noPhotosLine(1, 'all'), 'No photos have this tag')
})

test('with no photos in the library list, the organizer is off and says why; Open in FlickrFetch stays on and says it asks Flickr (#387)', () => {
  const panel = readFileSync('src/renderer/components/TagsPanel.tsx', 'utf8')
  assert.equal(panel.match(/matchCount === 0 \? \{ \.\.\.styles\.\w+, \.\.\.offLook \}/g)?.length, 1)
  assert.match(panel, /off=\{matchCount === 0 \? `Nothing to open\./)
  assert.match(panel, /in your library list, but it may be out of date\. This asks Flickr\.` : 'Shows these photos here in FlickrFetch\.'\} onClick=\{viewTicked\}>Open in FlickrFetch/)
  // a disabled button gets no pointer events, so the hover card finds it only when it carries the tip itself
  assert.match(readFileSync('src/renderer/components/BatchEditButton.tsx', 'utf8'), /disabled=\{busy \|\| !!off\} data-tip=\{off\}/)
})

// Guards for two kinds of bug found on this screen
const sources = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(n) ? [p] : [] })

test('no menu choice holds an icon or other element: it can only show text, so the element vanishes (#360)', () => {
  const bad = sources('src/renderer').flatMap(f => [...readFileSync(f, 'utf8').matchAll(/<option\b[^\n]*?<\/option>/g)]
    .filter(m => /<[A-Z]/.test(m[0])).map(m => `${f}: ${m[0]}`))
  assert.deepEqual(bad, [])
})

test('no message calls the library button by its hidden name, which is not on screen (#358)', () => {
  const bad = sources('src/renderer').flatMap(f => readFileSync(f, 'utf8').split('\n')
    .filter(line => /Library data/.test(line.replace(/aria-label="[^"]*"/g, ''))).map(line => `${f}: ${line.trim()}`))
  assert.deepEqual(bad, [])
})
