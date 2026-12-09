import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// #339: Open in FlickrFetch on a counted Odd characters row showed at most 400 photos; it now reads them all, 400 at a time.
test('the odd-spelling viewer reads every photo, 400 at a time', () => {
  const s = readFileSync(join(process.cwd(), 'src/renderer/ui/tagFinding.ts'), 'utf8')
  assert.match(s, /for \(let i = 0; i < ids\.length; i \+= CARD_PAGE\) photos\.push\(\.\.\.await window\.flickrAPI\.getPhotoCards\(ids\.slice\(i, i \+ CARD_PAGE\)\)\)/)
  assert.match(readFileSync(join(process.cwd(), 'src/main/photoCards.ts'), 'utf8'), /const CAP = 400/, 'the page size matches the cap')
})
