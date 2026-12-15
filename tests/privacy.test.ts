import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { privacyLevelOf, privacyFlagsFrom } from '../src/shared/privacy'

// "Friends & Family" on screen is the same set of photos the album download takes.
test('every level of the Privacy filter can be told from Flickr\'s three flags', () => {
  assert.equal(privacyLevelOf({ ispublic: 1, isfriend: 0, isfamily: 0 }), 'public')
  assert.equal(privacyLevelOf({ ispublic: 0, isfriend: 1, isfamily: 0 }), 'friends')
  assert.equal(privacyLevelOf({ ispublic: 0, isfriend: 0, isfamily: 1 }), 'family')
  assert.equal(privacyLevelOf({ ispublic: 0, isfriend: 1, isfamily: 1 }), 'friendsFamily')
  assert.equal(privacyLevelOf({ ispublic: 0, isfriend: 0, isfamily: 0 }), 'private')
  assert.equal(privacyLevelOf({}), 'public')   // a very old library list has no flags (#433)
})

test('the grids and the album download use the one rule', () => {
  const grid = readFileSync(join(process.cwd(), 'src/renderer/components/PhotoGridShared.tsx'), 'utf8')
  const main = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.ok(/getPrivacyLevel\(photo: FlickrPhoto\): PrivacyLevel \{\s*return privacyLevelOf\(photo\)/.test(grid))
  assert.ok(/privacyLevelOf\(p\) === privacyFilter/.test(main))
  assert.ok(!/getPrivacyLevel\s*=/.test(main), 'the download has no privacy rule of its own')
})

// #505: signed in, Discover shows someone's friends and family photos too, and called each one Public.
test('someone else\'s photo keeps the privacy Flickr sent with it', () => {
  const fromFlickr = privacyFlagsFrom({ id: '1', ispublic: 0, isfriend: 1, isfamily: 1 })
  assert.deepEqual(fromFlickr, { ispublic: 0, isfriend: 1, isfamily: 1 })
  assert.equal(privacyLevelOf(fromFlickr), 'friendsFamily')
  assert.deepEqual(privacyFlagsFrom({ ispublic: '1', isfriend: '0', isfamily: '0' }), { ispublic: 1, isfriend: 0, isfamily: 0 })
  assert.deepEqual(privacyFlagsFrom({ id: '2' }), { ispublic: undefined, isfriend: undefined, isfamily: undefined })
})

test('Discover lists ask for the privacy flags, and the viewer never assumes Public', () => {
  const flickr = readFileSync(join(process.cwd(), 'src/main/flickr.ts'), 'utf8')
  const detail = readFileSync(join(process.cwd(), 'src/renderer/components/PhotoDetail.tsx'), 'utf8')
  const mapper = flickr.slice(flickr.indexOf('function mapPublicPhotos'), flickr.indexOf('export async function findDiscoverUser'))
  assert.ok(/privacyFlagsFrom\(p\)/.test(mapper), 'the Discover photo list reads the flags')
  const album = flickr.slice(flickr.indexOf('export async function getPublicAlbumPhotos'), flickr.indexOf('export async function getAlbumPhotos'))
  assert.ok(/ispublic,isfriend,isfamily/.test(album) && /privacyFlagsFrom\(p\)/.test(album), 'someone\'s album reads the flags')
  const search = flickr.slice(flickr.indexOf('export async function getPublicPhotos'))
  assert.ok(/ispublic,isfriend,isfamily/.test(search.slice(0, 1600)), 'someone\'s photos ask for the flags')
  assert.ok(!/discoverMode\s*\?\s*\{\s*label: 'Public'/.test(detail), 'no Public badge just because it is Discover')
})
