import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { plainError } from '../src/renderer/ui/errorDetails'

// A failed call shows its sentence, not Electron's wrapper around it ("Error invoking remote method ...").

test("Electron's wrapper is taken off, and a message without it is left alone", () => {
  assert.equal(plainError(new Error("Error invoking remote method 'discover:getPublicPhotos': Error: Flickr only lets your own key search your own photos."), 'x'), 'Flickr only lets your own key search your own photos.')
  assert.equal(plainError(new Error("Error invoking remote method 'a:b': Not signed in"), 'x'), 'Not signed in')
  assert.equal(plainError(new Error('Plain message'), 'x'), 'Plain message')
})

test('with nothing to say, the fallback is shown', () => {
  assert.equal(plainError(undefined, "Couldn't load photos."), "Couldn't load photos.")
  assert.equal(plainError(new Error(''), 'Fallback'), 'Fallback')
  assert.equal(plainError('A string', 'Fallback'), 'A string')
})

// The class of mistake this prevents: a Discover screen showing the raw message again
test('no Discover screen shows a raw error message', () => {
  const dir = join(process.cwd(), 'src/renderer/components')
  for (const f of readdirSync(dir).filter(n => /^Discover.*\.tsx$/.test(n))) {
    const src = readFileSync(join(dir, f), 'utf8')
    assert.doesNotMatch(src, /instanceof Error \? \w+\.message/, `${f} shows a raw error message; use plainError()`)
  }
})
