import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dayLinkText } from '../src/shared/dayLinks'

// The Collage window's words (3.29 copy review). Curly apostrophes and quotes in everything people read there, so a straight one can't creep back.
// Files are listed one by one: the rest of the app still has straight ones, and gets its own pass.
const CURLY_FILES = ['src/renderer/components/ShareDialog.tsx', 'src/shared/dayLinks.ts']

const stripComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')

/** Straight apostrophes in words (Couldn't, Couldn\'t, photos') and straight quotes around words people read. */
export function straightQuotes(code: string): string[] {
  const c = stripComments(code)
  const apostrophes = [...c.matchAll(/[A-Za-z]\\?'(?:t|s|re|ll|ve|d|m)\b/g)].map(m => m[0])
  const quotes = [...c.matchAll(/(?:turn off|Turn off|called|named|says?|choose|pick|press|click) \\?"[^"]*"/g)].map(m => m[0])
  return [...apostrophes, ...quotes]
}

test('the rule itself: straight apostrophes and quotes are caught, curly ones and code are not', () => {
  for (const bad of ["setNote('Couldn\\'t copy')", '`Couldn\'t load ${x}`', '<span>Couldn\'t load</span>', 'Turn off "Public photos only"', "the photo's links"])
    assert.ok(straightQuotes(bad).length > 0, bad)
  for (const ok of ['Couldn’t copy', 'Turn off “Public photos only.”', "key: 'auto'", "x === 'year' ? 1 : 2", '// don\'t worry, a comment', 'font: \'22px "Apple Color Emoji"\''])
    assert.deepEqual(straightQuotes(ok), [], ok)
})

test('the Collage window uses curly apostrophes and quotes', () => {
  for (const f of CURLY_FILES) assert.deepEqual(straightQuotes(readFileSync(f, 'utf8')), [], f)
})

test('the copy review wording is in place, and the old wording is gone', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  for (const gone of ['Make it anyway', 'Use public photos only', 'Large (2×)', 'One photo makes a single card', 'Loading bigger pictures', 'Image copied', 'Copy image', 'for this look', 'Couldn\\\'t open sharing', 'This look and shape fit', 'friends only or family only', '>Arrangement<', '>Look<', 'Only people allowed on Flickr', 'Saved as ', 'You need to be my contact'])
    assert.ok(!code.includes(gone), gone)
  for (const here of ['Continue anyway', 'turn off Public photos only in step 3 (Photos).', 'Large (double size)', 'there’s no layout to choose', 'Copy picture', 'for this style', 'Couldn’t open the Share menu. Try again.',
    'Check your internet connection, then click Try again.', 'The height adjusts to fit the photos', "name: 'Square'", 'Saved “${file}” in the ${folder} folder.', 'Only people who can see', 'Click a photo to select it, or double-click to replace it.', 'Click a photo and choose Use this one', 'Links aren’t available while you’re showing one tag'])
    assert.ok(code.includes(here), here)
  // The verb follows the number that isn't public: "1 of 4 photos isn't public", and one photo on its own is "This photo"
  assert.match(code, /\$\{nonPublic\} of \$\{chosen\.length\} photos \$\{nonPublic === 1 \? 'isn’t' : 'aren’t'\} public\./)
  assert.match(code, /chosen\.length === 1 \? 'This photo isn’t public\.'/)
  // The sentence about links shows only when links are sent
  assert.match(code, /send === 'pictureLinks' \? `\\n\\n\$\{linkLine\}` : ''/)
  assert.match(code, /confirmPrivacy\(withLinks \? 'pictureLinks' : 'picture'\)/)
  assert.match(code, /confirmPrivacy\('links'\)/)
})

test('the links text sent with a picture says plainly who can open which photos', () => {
  const text = dayLinkText('x', [{ year: '2021', count: 2, videos: 0 }], 11, 27, { everyone: false })
  assert.ok(text.endsWith('Anyone can see the public photos. The others are for my friends and family on Flickr: sign in to Flickr to see them.'))
})
