import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Search boxes: one focus ring around the whole box, room for Open, and Return looks up a photo ID (#418)

const dir = join(process.cwd(), 'src/renderer/components')
const read = (f: string): string => readFileSync(join(dir, f), 'utf8')

test('every search box carries the ff-search class, so its focus ring is drawn around the whole box and is never clipped', () => {
  const files = readdirSync(dir).filter(f => f.endsWith('.tsx'))
  let boxes = 0
  for (const f of files) {
    for (const m of read(f).matchAll(/<div[^>]*\.(?:searchGroup|searchBox|tagsBox)\}[^>]*>/g)) {
      boxes++
      assert.match(m[0], /className="ff-search"/, `${f}: ${m[0]}`)
    }
  }
  assert.ok(boxes >= 6, `found ${boxes} search boxes`)   // the three photo screens share one search box and one Tags box since 3.37
  const html = readFileSync(join(process.cwd(), 'src/renderer/index.html'), 'utf8')
  assert.match(html, /\.ff-search:focus-within \{ outline: 2px solid var\(--ff-blue\)/)
  assert.match(html, /\.ff-search input:focus-visible \{ outline: none !important; \}/)
  assert.match(html, /\.ff-search button:focus-visible, \.ff-search select:focus-visible \{ outline: 2px solid var\(--ff-blue\)/, 'a button inside a search box shows where Tab is (3.37 UAT)')
})

test('Return in the photo ID box opens the photo, and Open has room beside the field', () => {
  // Return in the shared box calls onSubmit, which opens the photo in Photo ID mode (3.37)
  assert.match(read('PhotoGridShared.tsx'), /if \(e\.key === 'Enter'\) \{ e\.preventDefault\(\); onSubmit\(\) \}/)
  assert.match(read('PhotoGrid.tsx'), /onSubmit=\{\(\) => \{ if \(searchMode === 'id'\) \{ if \(photoIdQuery\.trim\(\)\) void handlePhotoIdLookup\(photoIdQuery\) \}/)
  assert.match(read('PhotoGridShared.tsx'), /idOpenDetailBtn: \{[^}]*padding: '0 6px'/)
})

test('a photo ID not among the loaded photos opens in the one-photo view instead of doing nothing (#418)', () => {
  const grid = read('PhotoGrid.tsx')
  assert.match(grid, /setIdPeek\(\{ photoId: trimmed/)
  assert.match(grid, /\{idPeek && <PhotoPeek notMine=\{idPeekNotMine\} photos=\{\[idPeek\]\}/)   // someone else's photo opens as Discover shows it (#435)
})
