import test from 'node:test'
import assert from 'node:assert/strict'
import { findLeftovers, canSearchFor } from '../src/main/leftoverTags'
import { leftoverLine, clearOffer, clearTime, clearedLines, finishLines, isClearing, runFraction, needsListUpdate } from '../src/shared/tagEdit'
import type { TagEditProgress } from '../src/shared/types'

// Leftover tags (#390): what a delete says, and what is offered.

const prog = (p: Partial<TagEditProgress>): TagEditProgress => ({ runId: 1, state: 'done', message: '', total: 0, done: 0, changed: 0, skipped: 0, tooMany: 0, failed: 0, undone: 0, removing: true, from: ['ghost'], othersTags: 0, ...p })

test('only photos the search still lists count as leftovers, each with the tags it is listed under', async () => {
  const listed: Record<string, string[]> = { one: ['1', '9'], two: ['1', '3'] }
  const found = await findLeftovers(['one', 'two'], ['1', '2', '3'], async tag => new Set(listed[tag]))
  assert.deepEqual(found, [{ photoId: '1', tags: ['one', 'two'] }, { photoId: '3', tags: ['two'] }])
})

test('a tag with a symbol in it, or with no letter or number, is never put to the search', async () => {
  for (const t of ['musã©e', '♥', '!!!', 'new york ©', 'café']) assert.equal(canSearchFor(t), false, t)   // an accent too (3.36): the search would answer for "cafe"
  for (const t of ['new york', "o'brien", 'route66']) assert.equal(canSearchFor(t), true, t)
  const asked: string[] = []
  const found = await findLeftovers(['♥', 'one'], ['1'], async tag => { asked.push(tag); return new Set(['1']) })
  assert.deepEqual(asked, ['one'])
  assert.deepEqual(found, [{ photoId: '1', tags: ['one'] }])
})

test('when the search cannot be asked about a tag, the delete says so and claims nothing about it', () => {
  assert.equal(leftoverLine(prog({ notCarried: 2, from: ['♥'] }), { missing: 2, listed: null, cannotSearch: true }),
    "2 photos don't have this tag on Flickr. FlickrFetch can't check Flickr's search for a tag with symbols in it, so clearing isn't offered.")
})

test('a delete no longer says that photos without the tag already have the right tags', () => {
  assert.deepEqual(finishLines(prog({ skipped: 5, notCarried: 5 })), ['Deleted from 0 photos.', "5 photos don't have this tag on Flickr."])
  assert.deepEqual(finishLines(prog({ skipped: 1, notCarried: 1 }), true), ['Deleted from 0 photos.'])
  assert.deepEqual(finishLines(prog({ removing: false, changed: 2, skipped: 3, notCarried: 1 })).slice(1),
    ["1 photo doesn't have the old tag on Flickr, so it was left alone.", '2 photos already have the right spelling.'])
})

test('Flickr\'s search is only said to list them when it was asked and answered yes', () => {
  const p = prog({ skipped: 5, notCarried: 5 })
  assert.match(leftoverLine(p, null), /Checking whether Flickr's search still lists them/)
  assert.equal(leftoverLine(p, { missing: 5, listed: 5 }), "5 photos don't have this tag on Flickr, although Flickr's search still lists them. That's why the tag stays in your Tags list.")
  assert.match(leftoverLine(p, { missing: 5, listed: 2 }), /still lists 2 of them/)
  assert.match(leftoverLine(p, { missing: 5, listed: 0 }), /no longer lists them/)
  assert.match(leftoverLine(p, { missing: 5, listed: null }), /couldn't check/)
  assert.match(leftoverLine(prog({ notCarried: 1, from: ['a', 'b'] }), { missing: 1, listed: 1 }), /1 photo doesn't have these tags on Flickr, although Flickr's search still lists it\. That's why the tags stay/)
})

test('the offer says what clearing does and how long it takes', () => {
  assert.equal(clearOffer(5), 'Clearing adds the tag to each of these photos and removes it again, which makes Flickr correct its search. Their tags end up as they are now. Takes less than a minute.')
  assert.equal(clearTime(173), 'about 6 minutes')
})

test('while clearing, progress counts the leftovers; afterward it says what was cleared and keeps the delete\'s own Undo in view', () => {
  const going = prog({ state: 'running', total: 200, done: 200, changed: 27, skipped: 173, notCarried: 173, clearing: { total: 100, cleared: 24, left: 1, failed: 0, midway: 1 } })
  assert.equal(isClearing(going), true)
  assert.equal(runFraction(going), 0.25)
  const after = prog({ changed: 27, clearing: { total: 100, cleared: 99, left: 1, failed: 0, midway: 0 } })
  assert.equal(isClearing(after), false)
  assert.deepEqual(clearedLines(after), ["Flickr's search is fixed for 99 photos.", 'Their tags are as they were, so there is nothing to undo.',
    "1 photo left alone: it has changed since the delete, or can't take another tag.", 'The delete itself changed 27 photos. Undo this edit still puts the tag back on them.'])
  assert.equal(needsListUpdate(prog({ clearing: { total: 2, cleared: 2, left: 0, failed: 0, midway: 0 } })), true)
})
