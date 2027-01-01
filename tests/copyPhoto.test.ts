import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pickCopySize } from '../src/main/shareFile'

// Copy photo and Copy Flickr link (3.25 UAT): two picture sizes and the link, in the side panel's Copy menu and on a tile's right-click menu

const size = (label: string, width: number, height: number, media: 'photo' | 'video' = 'photo') => ({ label, width, height, source: `https://live.staticflickr.com/x/${label}.jpg`, media })
const mine = [size('Thumbnail', 100, 75), size('Large', 1024, 768), size('Large 1600', 1600, 1200), size('Large 2048', 2048, 1536), size('X-Large 3K', 3072, 2304), size('Original', 5712, 4284)]

test('for messages is the biggest size up to 2048 pixels on the long side; original is Flickr\'s Original', () => {
  assert.equal(pickCopySize(mine, 'messages')?.label, 'Large 2048')
  assert.equal(pickCopySize(mine, 'original')?.label, 'Original')
  const tall = [size('Large 1600', 1200, 1600), size('Large 2048', 1536, 2048), size('Original', 3024, 4032)]
  assert.equal(pickCopySize(tall, 'messages')?.label, 'Large 2048', 'a portrait photo is measured on its long side too')
})

test('a small photo copies its biggest size, and a photo with no Original has no original to copy', () => {
  const small = [size('Small', 240, 180), size('Medium', 500, 375), size('Original', 640, 480)]
  assert.equal(pickCopySize(small, 'messages')?.label, 'Medium', 'the Original is never used for messages')
  const noOriginal = mine.filter(s => s.label !== 'Original')
  assert.equal(pickCopySize(noOriginal, 'original'), null)
  assert.equal(pickCopySize(noOriginal, 'messages')?.label, 'Large 2048')
  assert.equal(pickCopySize([size('X-Large 4K', 4096, 3072)], 'messages')?.label, 'X-Large 4K', 'if every size is bigger, the smallest')
  assert.equal(pickCopySize([size('Site MP4', 1280, 720, 'video')], 'messages'), null, 'video files are never copied as a picture')
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('the side panel Copy menu offers both photo sizes and the link, before Attribution and All details', () => {
  const s = src('src/renderer/components/PhotoDetail.tsx')
  const order = ["label: 'Photo (for messages)'", "'Photo (largest size)' : 'Photo (original)'", "label: 'Flickr link'", "label: 'Attribution'", "label: 'All details'"].map(l => s.indexOf(l))
  assert.ok(order.every(i => i > 0), 'all five choices are there')
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in this order')
  assert.match(s, /'Copying…'/, 'a photo says it is copying until it is ready to paste')
})

test('the right-click menu adds both photo sizes under Copy Flickr link, but not for a video', () => {
  const s = src('src/main/index.ts')
  assert.ok(s.indexOf("label: 'Copy Flickr link'") < s.indexOf("label: 'Copy photo (for messages)'"))
  assert.match(s, /label: 'Copy photo \(original\)'/)
  assert.match(s, /media === 'video' \? \[\]/)
  for (const f of ['src/renderer/components/PhotoGrid.tsx', 'src/renderer/components/AlbumPhotoGrid.tsx', 'src/renderer/components/DateViewParts.tsx']) {
    assert.doesNotMatch(src(f), /showPhotoMenu\(photo\.id\)/, `${f} tells the menu whether it is a video`)
  }
})

test('a JPEG goes on the clipboard as it is, not turned into a PNG first (that held up the app for seconds)', () => {
  const s = src('src/main/share.ts')
  assert.match(s, /format="public\.jpeg"/)
  assert.match(s, /if \(type === 'image\/jpeg'\)/)
})
