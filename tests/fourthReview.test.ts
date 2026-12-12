import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { gzipSync } from 'node:zlib'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { downloadToFolder } from '../src/main/downloader'
import { fetchOriginal, clearFlickrBusy, flickrBusyFor, FlickrBusyError } from '../src/main/flickrWeb'
import { afterFailure } from '../src/main/busyPause'
import type { PhotoSize } from '../src/shared/types'

// Fourth review, 6 Dec. Each test here failed on the code before its fix (shown first, then fixed): good photos refused, a pause the bar
// forgot, file numbers that skipped, a pause that still counted a photo as failed, and one broken photo slowing everyone down.

function jpeg(width: number, height: number): Buffer {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.alloc(4000, 0), Buffer.from([0xff, 0xd9])])
}
const gif1024 = Buffer.concat([Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x00, 0x04, 0xab, 0x02]), Buffer.alloc(50, 0)])   // 1024 × 683

const routes: Record<string, { body: Buffer; headers: Record<string, string> }> = {
  '/zipped_b.jpg': { body: gzipSync(jpeg(1024, 683)), headers: { 'content-type': 'image/jpeg', 'content-encoding': 'gzip' } },
  '/held_k.jpg': { body: jpeg(1024, 683), headers: { 'content-type': 'image/jpeg', downgradedfrom: 'k' } },
  '/anim_b.jpg': { body: gif1024, headers: { 'content-type': 'image/gif' } },
}
let server: Server
let base = ''
test.before(async () => {
  server = createServer((req, res) => {
    const r = routes[req.url ?? '']
    if (!r) { res.writeHead(404).end(); return }
    // A compressing server sends the compressed size, and only when it was asked for compression
    const zipped = r.headers['content-encoding'] === 'gzip'
    if (zipped && !/gzip/.test(String(req.headers['accept-encoding'] ?? ''))) {
      const plain = jpeg(1024, 683)
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': plain.length }).end(plain); return
    }
    res.writeHead(200, { ...r.headers, 'content-length': r.body.length }).end(r.body)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.after(() => { server.close() })

const folder = (): string => mkdtempSync(join(tmpdir(), 'flickrfetch-fourth-'))
const large = (path: string): PhotoSize[] => [
  { label: 'Large', width: 1024, height: 683, source: `${base}${path}`, media: 'photo' },
  { label: 'Original', width: 3000, height: 2000, source: `${base}/none_o.jpg`, media: 'photo' },
]

test('1: a photo is downloaded whole and accepted, never refused because of how it traveled', async () => {
  const out = await downloadToFolder(large('/zipped_b.jpg'), 'zipped', folder(), undefined, undefined, 'rename', 'large')
  assert.equal(out.status, 'downloaded')
})

test('5: a size Flickr marks as held back is saved and counted as smaller, not refused', async () => {
  const sizes: PhotoSize[] = [
    { label: 'Large', width: 1024, height: 683, source: `${base}/x_b.jpg`, media: 'photo' },
    { label: 'Large 2048', width: 2048, height: 1365, source: `${base}/held_k.jpg`, media: 'photo' },
  ]
  const out = await downloadToFolder(sizes, 'heldk', folder(), undefined, undefined, 'rename', 'xlarge')
  if (out.status !== 'downloaded') { assert.fail(out.status); return }
  assert.deepEqual(out.size, { label: 'Large', width: 1024, height: 683, limited: true })
})

test('7: a real GIF at the size asked for is saved (the guessed GIF rule is gone)', async () => {
  const out = await downloadToFolder(large('/anim_b.jpg'), 'anim', folder(), undefined, undefined, 'rename', 'large')
  if (out.status !== 'downloaded') { assert.fail(out.status); return }
  assert.ok(out.filePath.endsWith('anim.gif'), out.filePath)
})

test('4: a busy failure after Pause was pressed is tried again after Resume, never counted as failed', () => {
  const busy = new FlickrBusyError('busy')
  assert.deepEqual(afterFailure(busy, 0, true), { retry: true, pause: false, busyFailures: 0 })
  assert.deepEqual(afterFailure(busy, 0, false), { retry: false, pause: false, busyFailures: 1 }, 'not paused: counted, as designed')
  assert.deepEqual(afterFailure(busy, 2, false), { retry: true, pause: true, busyFailures: 0 }, 'the third in a row pauses')
})

const reply = (status: number): Response => new Response('x', { status, headers: { 'content-type': 'text/html', 'retry-after': '0' } })

test('6: only "too many requests" (or "unavailable") counts as Flickr busy; one photo\'s server error does not slow everyone', async () => {
  clearFlickrBusy()
  await assert.rejects(fetchOriginal('https://www.flickr.com/a', { attempts: 2, get: async () => reply(500) }),
    (err: unknown) => err instanceof Error && !(err instanceof FlickrBusyError) && /Flickr answered 500/.test(err.message))
  assert.equal(flickrBusyFor(), 0)
  await assert.rejects(fetchOriginal('https://www.flickr.com/b', { attempts: 1, get: async () => reply(503) }), (err: unknown) => err instanceof FlickrBusyError)
  clearFlickrBusy()
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('2: the bar keeps showing a pause when the queue changes', () => {
  const i = src('src/main/index.ts')
  for (const where of ['function tryAgainAfterPause', "ipcMain.on('batch:pause'", "ipcMain.on('batch:resume'"]) {
    const at = i.indexOf(where)
    assert.match(i.slice(at, i.indexOf('\n}', at)), /lastBatchProgress = \{ \.\.\.lastBatchProgress, paused:/, `${where} remembers the pause`)
  }
  for (const where of ['function enqueueBatch', "ipcMain.handle('batch:removeFromQueue'"]) {
    const at = i.indexOf(where)
    assert.match(i.slice(at, i.indexOf('\n}', at)), /paused: isPaused, pausedReason:/, `${where} sends the pause as it is`)
  }
})

test('3: file numbers follow the photo\'s place in the list, so a photo tried again after a pause keeps its number', () => {
  const i = src('src/main/index.ts')
  assert.doesNotMatch(i, /[sS]eqNum\+\+/)
  // 3.28 (#432): an album photo takes its number in the whole album, a listed or photostream photo the number it came with; Discover keeps the list's
  assert.equal((i.match(/buildFilename\(fileNaming, photo\.id, photo\.title, photoInfo, i \+ 1, downloadSize\)/g) ?? []).length, 2)
  assert.equal((i.match(/buildFilename\(fileNaming, photo\.id, photo\.title, photoInfo, photo\.seq \?\? i \+ 1, downloadSize\)/g) ?? []).length, 2)
  assert.equal((i.match(/buildFilename\(fileNaming, photo\.id, photo\.title, photoInfo, photo\.seq, downloadSize\)/g) ?? []).length, 1)
})

test('UAT: the big photo in the viewer has the same right-click menu as a tile, for your own photos only', () => {
  const d = src('src/renderer/components/PhotoDetail.tsx')
  const menu = d.match(/const photoMenu = [^\n]+/)?.[0] ?? ''
  assert.match(menu, /discoverMode \? undefined/, 'not on someone else\'s photo (the link would be to your own account)')
  assert.match(menu, /window\.flickrAPI\.showPhotoMenu\(photo\.id, photo\.media\)/)
  assert.match(d, /<img key=\{photo\.id\}[^\n]*onContextMenu=\{photoMenu\}/)
  assert.match(d, /<video[\s\S]{0,400}?onContextMenu=\{photoMenu\}/)
})
