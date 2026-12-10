import test from 'node:test'
import assert from 'node:assert/strict'
import { tagPageUrl } from '../src/shared/tagLink'

// UAT 3.27 (9 Dec): Flickr's tag page for one of your tags says "no matches" when the tag has an accented letter
// ("…nationaleetrégionale"), while Flickr's search of your photos finds all 57. So an accented tag links to that search instead.
const ME = '12345678@N00'

test('a plain tag still goes to its tag page', () => {
  assert.equal(tagPageUrl(ME, 'brooklynbridge'), 'https://www.flickr.com/photos/12345678@N00/tags/brooklynbridge')
})

test('an accented tag goes to a search of your photos for it', () => {
  const url = tagPageUrl(ME, 'inventairesuissedesbiensculturelsdimportancenationaleetrégionale')
  assert.equal(url, 'https://www.flickr.com/search/?user_id=12345678%40N00&tags=inventairesuissedesbiensculturelsdimportancenationaleetr%C3%A9gionale&view_all=1')
})

test('any letter outside plain English letters counts (ā, ç, ü, Japanese)', () => {
  for (const t of ['kantō', 'garçon', 'zürich', '東京']) assert.match(tagPageUrl(ME, t), /^https:\/\/www\.flickr\.com\/search\/\?user_id=/, t)
})

test('no account id, no link', () => {
  assert.equal(tagPageUrl('', 'paris'), '')
})

test('the Health Check tag links use it', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(process.cwd(), 'src/main/tagAudit.ts'), 'utf8')
  assert.match(src, /tagPageUrl\(/)
})
