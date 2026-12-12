import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { estimateDownload, evenSample, photoBytes, freeSpace, VIDEO_COPY_BYTES, VIDEO_ORIGINAL_BYTES } from '../src/main/downloadEstimate'
import { aboutSize, freeText, spaceWarning } from '../src/shared/downloadPlaces'
import type { PhotoSize } from '../src/shared/types'

// #116: Confirm download says about how big a download is, how much room is free, and warns when it won't fit or would leave under 20 GB.

const size = (label: string, w: number, h: number): PhotoSize => ({ label, width: w, height: h, source: `https://live.staticflickr.com/1/x_${label}.jpg`, media: 'photo' })
const pick = (sizes: PhotoSize[]): PhotoSize | undefined => sizes[sizes.length - 1]

test('a few photos spread through the list are measured; the rest are estimated from them', async () => {
  const asked: string[] = []
  const ids = Array.from({ length: 100 }, (_v, k) => String(k))
  const out = await estimateDownload(ids, 0, tmpdir(), 'original', async id => { asked.push(id); return [size('Original', 4000, 3000)] }, pick)
  assert.deepEqual(asked, ['0', '12', '25', '37', '50', '62', '75', '87'], 'eight, spread evenly')
  assert.equal(out.measured, 8)
  assert.equal(out.bytes, Math.round(100 * 4000 * 3000 * 0.4))
  assert.ok(out.free !== null && out.free > 0)
})

test('a smaller size is measured by what the picture server says; an original by its pixels (the server no longer sends originals)', async () => {
  assert.equal(await photoBytes(size('Large', 1024, 683), async () => 250_000), 250_000)
  assert.equal(await photoBytes(size('Large', 1000, 1000), async () => null), 250_000, 'no size given: from its pixels')
  assert.equal(await photoBytes(size('Original', 1000, 1000), async () => { throw new Error('never asked') }), 400_000)
})

test('videos are a rough guess: Flickr\'s copy, or the original when originals are being saved', async () => {
  const copies = await estimateDownload([], 10, tmpdir(), 'original', async () => [], pick)
  assert.equal(copies.bytes, 10 * VIDEO_COPY_BYTES)
  assert.equal(copies.videosGuessed, true)
  const originals = await estimateDownload([], 10, tmpdir(), 'original', async () => [], pick, true)
  assert.equal(originals.bytes, 10 * VIDEO_ORIGINAL_BYTES)
})

test('when no photo can be asked, the size is unknown rather than zero', async () => {
  const out = await estimateDownload(['1', '2'], 0, tmpdir(), 'original', async () => { throw new Error('offline') }, pick)
  assert.equal(out.bytes, null)
  assert.equal(out.fit, 'unknown')
})

test('a folder not made yet is judged by the disk it would be on', () => {
  assert.ok(freeSpace(join(tmpdir(), 'not', 'made', 'yet')) !== null)
})

test('sizes read as estimates', () => {
  assert.equal(aboutSize(125 * 1024 ** 3), 'about 125 GB')
  assert.equal(aboutSize(2.46 * 1024 ** 3), 'about 2.5 GB')
  assert.equal(aboutSize(340 * 1024 ** 2), 'about 340 MB')
  assert.equal(aboutSize(10), 'about 1 MB')
  assert.equal(freeText(436.7 * 1024 ** 3), '436 GB free')
  assert.deepEqual(evenSample([1, 2, 3], 8), [1, 2, 3])
})

test('Confirm download shows the size and the warning', () => {
  const m = readFileSync(join(process.cwd(), 'src/renderer/components/DownloadConfirmModal.tsx'), 'utf8')
  assert.match(m, /window\.flickrAPI\.estimateDownload\(pending\.scope, originals\)/)   // follows the Videos choice (3.28)
  assert.match(m, /'Working out the size…'/)
  assert.match(m, /\{warning && <p style=\{s\.spaceWarning\} role="alert">\{warning\}<\/p>\}/)
})
