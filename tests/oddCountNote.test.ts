import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nothingLeftNote } from '../src/main/tagAudit'

// 3.26 UAT: after Count odd spellings, a row with no photo left carrying the odd spelling drops off the list. The bar now says why.
test('says how many rows left the list and how many are still to fix, with an example (3.39)', () => {
  assert.equal(nothingLeftNote([]), '')
  assert.equal(nothingLeftNote(["'girl"]), "Counted. 1 row was for a spelling no photo uses anymore (the spelling 'girl), so it was removed.")
  assert.equal(nothingLeftNote(['Church”', 'MoMA:'], 7), 'Counted. 2 rows were for spellings no photo uses anymore (like the spelling Church”), so they were removed. The other 7 still have photos to fix.')
  assert.equal(nothingLeftNote(['a:'], 1), 'Counted. 1 row was for a spelling no photo uses anymore (the spelling a:), so it was removed. The other 1 still has photos to fix.')
})

test('the note is worked out when a count finishes, from the rows of the list it was counting', () => {
  const s = readFileSync(join(process.cwd(), 'src/main/tagAudit.ts'), 'utf8')
  assert.match(s, /const waiting = uncountedOddRows\(db\)\.filter\(r => inScope\(scope, r\.category\)\)/)
  assert.match(s, /const left = waiting\.filter\(r => leftNothing\(db, r\.tag, r\.category\)\); gone = nothingLeftNote\(left\.map\(r => r\.spelling\), waiting\.length - left\.length\)/)
})
