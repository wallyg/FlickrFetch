import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ownKeyLimitMessage, OWN_KEY_LIMIT_MESSAGE } from '../src/main/keyLimit'

// A key of your own can only search your own photos (Flickr code 22): the screens say so in plain words instead of showing Flickr's sentence.

const FLICKR_SAYS = { stat: 'fail', code: 22, message: "This API key can only search the calling user's own photos" }

test("with a key of your own, Flickr's code 22 becomes a plain notice that says what to do", () => {
  const plain = ownKeyLimitMessage(FLICKR_SAYS, true)
  assert.equal(plain, OWN_KEY_LIMIT_MESSAGE)
  assert.match(plain ?? '', /switch back to the built-in key/)
  assert.doesNotMatch(plain ?? '', /API key/)
})

test('with the built-in key, other answers, or nothing at all, Flickr is left to speak for itself', () => {
  assert.equal(ownKeyLimitMessage(FLICKR_SAYS, false), null)
  assert.equal(ownKeyLimitMessage({ stat: 'fail', code: 98, message: 'Invalid auth token' }, true), null)
  assert.equal(ownKeyLimitMessage({ stat: 'ok', photos: {} }, true), null)
  assert.equal(ownKeyLimitMessage('<html>', true), null)
  assert.equal(ownKeyLimitMessage(null, true), null)
})

test('only the answer to a photo search is rewritten: another method with the same code is left to Flickr', () => {
  const search = 'https://api.flickr.com/services/rest/?method=flickr.photos.search&user_id=1'
  assert.equal(ownKeyLimitMessage(FLICKR_SAYS, true, search), OWN_KEY_LIMIT_MESSAGE)
  assert.equal(ownKeyLimitMessage(FLICKR_SAYS, true, 'https://api.flickr.com/services/rest/?method=flickr.photos.getInfo'), null)
})

// The class of mistake this prevents: a second place that shows the raw sentence, or the shared client losing the rewrite
test("every Flickr call goes through the client that rewrites it, and nothing shows Flickr's raw wording", () => {
  const flickr = readFileSync(join(process.cwd(), 'src/main/flickr.ts'), 'utf8')
  assert.match(flickr, /ownKeyLimitMessage\(res\.data, usingOwnKey\(\), res\.config\?\.url\)/)
  assert.doesNotMatch(flickr, /only search the calling/)
})
