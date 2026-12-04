import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openDatabase, getDb } from '../src/main/database'
import { duplicateStats } from '../src/main/photoHealth'
import { pixelSizes, uploadedSize } from '../src/main/photoSizes'
import { isLargest, sizeText, sizeVerdict, wholeThumb } from '../src/shared/duplicateSizes'
import type { PhotoSize } from '../src/shared/types'
import { addPhotos, tagTables } from './helpers'

const size = (label: string, width: number, height: number, media: 'photo' | 'video' = 'photo'): PhotoSize => ({ label, width, height, source: '', media })

before(() => {
  openDatabase('sizes@N00')
  const db = getDb()!
  tagTables(db)
  duplicateStats()
  addPhotos(db, ['s1', 's2', 's3'].map(id => ({ id, taken: '2010-05-05 10:00:00', uploaded: 1_300_000_000 })))
  db.prepare("UPDATE photo_meta SET thumb_url = 'https://example.test/' || photo_id || '_abc_q.jpg'").run()
})

test('the size is the original, or the largest picture when there is no original', () => {
  assert.deepEqual(uploadedSize([size('Large', 1024, 768), size('Original', 800, 600)]), { width: 800, height: 600 })
  assert.deepEqual(uploadedSize([size('Small', 240, 180), size('Large', 1024, 768), size('Video Original', 4000, 3000, 'video')]), { width: 1024, height: 768 })
  assert.equal(uploadedSize([]), null)
})

test('a group says same or different only once every size is known', () => {
  const a = { width: 4000, height: 3000 }, b = { width: 2000, height: 1500 }
  assert.equal(sizeVerdict([a, { ...a }]), 'same')
  assert.equal(sizeVerdict([a, b]), 'different')
  assert.equal(sizeVerdict([a, undefined]), null)
  assert.equal(sizeVerdict([a]), null)
  assert.equal(isLargest(a, [a, b]), true)
  assert.equal(isLargest(b, [a, b]), false)
  assert.equal(isLargest(a, [a, a]), false)
  assert.equal(sizeText(a), '4,000 × 3,000')
})

test('the card shows the whole picture, not the square cut', () => {
  assert.equal(wholeThumb('https://example.test/1_abc_q.jpg'), 'https://example.test/1_abc_n.jpg')
  assert.equal(wholeThumb('https://example.test/other.jpg'), 'https://example.test/other.jpg')
  const list = readFileSync('src/renderer/components/DuplicatesList.tsx', 'utf8')
  assert.match(list, /wholeThumb\(p\.thumbUrl\)/)
  assert.match(list, /objectFit: 'contain'/)
})

test('each size is asked once, and asked again when the picture is replaced', async () => {
  const db = getDb()!
  const asked: string[] = []
  const ask = async (id: string): Promise<PhotoSize[]> => { asked.push(id); return [size('Original', 400, 300)] }
  assert.deepEqual(Object.keys(await pixelSizes(db, ['s1', 's2', 's1', 'gone'], ask)).sort(), ['s1', 's2'])
  assert.deepEqual(asked.sort(), ['s1', 's2'])
  await pixelSizes(db, ['s1', 's2'], ask)
  assert.equal(asked.length, 2)
  db.prepare("UPDATE photo_meta SET thumb_url = 'https://example.test/s1_new_q.jpg' WHERE photo_id = 's1'").run()
  await pixelSizes(db, ['s1', 's2'], ask)
  assert.deepEqual(asked.slice(2), ['s1'])
})

test('a photo Flickr cannot answer for is left out and asked again; signed out, only kept sizes show', async () => {
  const db = getDb()!
  assert.deepEqual(await pixelSizes(db, ['s3'], async () => { throw new Error('no answer') }), {})
  assert.deepEqual(await pixelSizes(db, ['s3'], null), {})
  assert.deepEqual(await pixelSizes(db, ['s3'], async () => [size('Original', 10, 20)]), { s3: { width: 10, height: 20 } })
  assert.deepEqual(Object.keys(await pixelSizes(db, ['s2', 's3'], null)).sort(), ['s2', 's3'])
})

test('asking stops when Flickr keeps failing', async () => {
  const db = getDb()!
  addPhotos(db, Array.from({ length: 40 }, (_, i) => ({ id: `f${i}`, taken: '2011-01-01 10:00:00', uploaded: 1 })))
  let calls = 0
  await pixelSizes(db, Array.from({ length: 40 }, (_, i) => `f${i}`), async () => { calls++; throw new Error('down') })
  assert.ok(calls < 12, `asked ${calls} times`)
})
