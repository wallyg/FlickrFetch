import test from 'node:test'
import assert from 'node:assert/strict'
import { parseNewTags, addTypedTags, replaceOnPhoto, tagsParam, MAX_TAGS_PER_PHOTO } from '../src/shared/tagEdit'

// What an edit does to one photo's tags (#311).

test('typed and pasted tags: commas, new lines and quotes all work', () => {
  assert.deepEqual(parseNewTags('nyc, new york city'), ['nyc', 'new york city'])
  assert.deepEqual(parseNewTags('nyc; ny\nbig apple'), ['nyc', 'ny', 'big apple'])
  assert.deepEqual(parseNewTags('nyc "new york" ny'), ['nyc', 'new york', 'ny'])
  assert.deepEqual(parseNewTags('“nyc” “new york”'), ['nyc', 'new york'])
  assert.deepEqual(parseNewTags('  '), [])
  assert.deepEqual(parseNewTags('"a", , "b"'), ['a', 'b'])
})

test('two typed tags that are the same tag on Flickr are added once, and it says so', () => {
  const r = addTypedTags([], ['New York', 'newyork', 'paris'])
  assert.deepEqual(r.list, ['New York', 'paris'])
  assert.equal(r.notes.length, 1)
  assert.match(r.notes[0], /same tag as “New York”/)
  assert.deepEqual(addTypedTags([], ['a', 'a']).notes, [])   // the very same spelling needs no note
})

test('rename: the old tag comes off in any spelling, the new one goes on, everything else stays in place', () => {
  const r = replaceOnPhoto(['sunset', 'NYC', 'beach'], ['nyc'], ['New York City'])
  assert.deepEqual(r.next, ['sunset', 'beach', 'New York City'])
  assert.equal(r.changed, true)
  assert.equal(replaceOnPhoto(['sunset', 'New York', 'beach'], ['newyork'], ['nyc']).next.join(','), 'sunset,beach,nyc')
})

test('split: one tag becomes several; merge: a new tag the photo already has is not added again', () => {
  assert.deepEqual(replaceOnPhoto(['Kantō'], ['kantō'], ['Kanto', 'Japan']).next, ['Kanto', 'Japan'])
  assert.deepEqual(replaceOnPhoto(['nyc', 'new york city'], ['nyc'], ['New York City']).next, ['new york city'])
})

test('keeping the old tag as one of the new ones adds the others; a photo that already has them is left alone', () => {
  assert.deepEqual(replaceOnPhoto(['Kantō', 'x'], ['kantō'], ['Kantō', 'Kanto']).next, ['x', 'Kantō', 'Kanto'])
  const done = replaceOnPhoto(['x', 'Kantō', 'Kanto'], ['kantō'], ['Kantō', 'Kanto'])
  assert.equal(done.changed, false)
})

test('a photo that does not have the tag is untouched', () => {
  const r = replaceOnPhoto(['a', 'b'], ['nyc'], ['x'])
  assert.deepEqual(r.next, ['a', 'b'])
  assert.equal(r.changed, false)
})

test('a spelling fix keeps the tag and puts the typed spelling on it', () => {
  const r = replaceOnPhoto(['SunsetBeach', 'x'], ['sunsetbeach'], ['Sunset Beach'])
  assert.deepEqual(r.next, ['x', 'Sunset Beach'])
  assert.equal(r.changed, true)
  // already spelled that way: nothing to do
  assert.equal(replaceOnPhoto(['Sunset Beach'], ['sunsetbeach'], ['Sunset Beach']).changed, false)
})

test('an empty list takes the tag off and nothing goes on', () => {
  assert.deepEqual(replaceOnPhoto(['a', 'nyc'], ['nyc'], []).next, ['a'])
})

test('machine tags and other tags come through untouched', () => {
  const r = replaceOnPhoto(['geo:lat=40.7', 'nyc', 'taxi'], ['nyc'], ['New York'])
  assert.deepEqual(r.next, ['geo:lat=40.7', 'taxi', 'New York'])
})

test('a photo that would pass 75 tags is flagged so nothing is written to it', () => {
  const many = Array.from({ length: MAX_TAGS_PER_PHOTO }, (_, i) => `t${i}`)
  assert.equal(replaceOnPhoto([...many.slice(0, MAX_TAGS_PER_PHOTO - 1), 'old'], ['old'], ['a', 'b']).overLimit, true)
  assert.equal(replaceOnPhoto([...many.slice(0, MAX_TAGS_PER_PHOTO - 1), 'old'], ['old'], ['a']).overLimit, false)
})

test('the list sent to Flickr puts a tag with a space in double quotes', () => {
  assert.equal(tagsParam(['nyc', 'New York', 'Kantō']), 'nyc "New York" Kantō')
  assert.equal(tagsParam([]), '')
})

import { previewReplace } from '../src/shared/tagEdit'

test('the preview counts the photos that carry the tag and how many would change', () => {
  const photos = [['nyc', 'x'], ['nyc', 'newyork'], ['nyc'], ['other']]
  assert.deepEqual(previewReplace(photos, ['nyc'], ['newyork'], false), { photos: 3, willChange: 3, alreadyHave: 0 })
  // keeping the old tag among the new ones: only photos missing one of the new tags change
  assert.deepEqual(previewReplace([['kantō', 'kanto'], ['kantō']], ['kantō'], ['kantō', 'kanto'], false), { photos: 2, willChange: 1, alreadyHave: 1 })
  // a spelling fix changes every photo that carries the tag
  assert.deepEqual(previewReplace([['sunsetbeach'], ['sunsetbeach', 'a']], ['sunsetbeach'], ['sunsetbeach'], true), { photos: 2, willChange: 2, alreadyHave: 0 })
  assert.deepEqual(previewReplace([], ['nyc'], ['x'], false), { photos: 0, willChange: 0, alreadyHave: 0 })
})

import { parseTypedEntry } from '../src/shared/tagEdit'
import { readFileSync as readSrc, readdirSync as listSrc } from 'node:fs'
import { join as joinPath } from 'node:path'

test('a typed entry is one tag with its spaces unless it has a comma; a pasted list with no commas splits at spaces', () => {
  assert.deepEqual(parseTypedEntry('luna grogu'), ['luna grogu'])
  assert.deepEqual(parseTypedEntry('"new york"'), ['new york'])
  assert.deepEqual(parseTypedEntry('paris, travel'), ['paris', 'travel'])
  assert.deepEqual(parseTypedEntry('   '), [])
  assert.deepEqual(parseNewTags('luna grogu'), ['luna', 'grogu'])
})

// The class of mistake (#315): a tag filter that is a plain text box works differently from every other tag box
test('every place that filters by tags uses the chip tag box, not a plain text box', () => {
  const dir = joinPath(__dirname, '..', 'src', 'renderer')
  const files: string[] = []
  const walk = (d: string): void => { for (const f of listSrc(d, { withFileTypes: true })) { const p = joinPath(d, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx$/.test(f.name)) files.push(p) } }
  walk(dir)
  let found = 0
  for (const file of files) {
    for (const line of readSrc(file, 'utf-8').split('\n')) {
      if (!line.includes('placeholder="paris, travel')) continue
      found++
      assert.ok(/<TagQueryBox/.test(line), `${file} filters by tags with a plain text box; use TagQueryBox from ui/TagBox`)
    }
  }
  assert.ok(found >= 5, 'the tag filters (Photostream, Albums, Map, Discover people, Discover groups) were found')
})
