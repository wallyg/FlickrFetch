import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nothingLeftNote } from '../src/main/tagAudit'

// 3.26 UAT: after Count odd spellings, a row with no photo left carrying the odd spelling drops off the list. The bar now says why.
test('says which rows left the list and why', () => {
  assert.equal(nothingLeftNote([]), '')
  assert.equal(nothingLeftNote(["'girl"]), "Counted. No photo has 'girl anymore (Flickr still listed that spelling), so there's nothing to fix and it left the list.")
  assert.equal(nothingLeftNote(["'girl", 'MoMA:']), "Counted. No photo has 'girl or MoMA: anymore (Flickr still listed those spellings), so there's nothing to fix and they left the list.")
  assert.match(nothingLeftNote(['a:', 'b:', 'c:', 'd:']), /No photo has a:, b: or 2 others anymore/)
})

test('the note is worked out when a count finishes, from the rows it was counting', () => {
  const s = readFileSync(join(process.cwd(), 'src/main/tagAudit.ts'), 'utf8')
  assert.match(s, /const waiting = uncountedOddRows\(db\)/)
  assert.match(s, /nothingLeftNote\(waiting\.filter\(r => leftNothing\(db, r\.tag\)\)\.map\(r => r\.spelling\)\)/)
})
