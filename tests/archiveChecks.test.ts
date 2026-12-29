import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { downloadToFolder, readPictureSize, type DownloadHooks } from '../src/main/downloader'
import { isPictureFile, looksLikeText, sizeFromFile, isStandIn } from '../src/main/originals'
import { fetchOriginal, clearFlickrBusy, flickrBusyFor, FlickrBusyError, PausedWhileWaitingError } from '../src/main/flickrWeb'
import { copiedSmaller } from '../src/main/shareFile'
import { openDatabase, writePhotoRecord, getPhotoRecord } from '../src/main/database'
import type { PhotoSize } from '../src/shared/types'

// Third review, 6 Dec: nothing that isn't the photo is ever recorded as downloaded. Real downloads from a stand-in Flickr on this computer:
// empty replies, error pages, files cut short, a move to a "photo unavailable" picture, and originals through Flickr's download link.

function jpeg(width: number, height: number, extra = Buffer.alloc(0)): Buffer {
  const app1 = Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00])
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, extra, sof, Buffer.alloc(200, 0), Buffer.from([0xff, 0xd9])])
}
const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0xf4, 0x01, 0x76, 0x01, 0, 0, 0])   // 500 × 374, like Flickr's old stand-in
const tiff = Buffer.concat([Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]), Buffer.alloc(100, 0)])

const routes: Record<string, { body: Buffer; type: string; status?: number; headers?: Record<string, string> }> = {
  '/empty_o.jpg': { body: Buffer.alloc(0), type: 'image/jpeg' },
  '/page_o.jpg': { body: Buffer.from('<!DOCTYPE html><html><body>Something went wrong</body></html>'), type: 'image/jpeg' },
  '/small_b.jpg': { body: jpeg(500, 374), type: 'image/jpeg' },                 // asked for the 1024 Large, a 500 picture came
  '/gif_b.jpg': { body: gif, type: 'image/gif' },
  '/moved_b.jpg': { body: Buffer.alloc(0), type: 'text/html', status: 302, headers: { location: 'http://localhost:1/photo_unavailable.png' } },
  '/tiff_o.jpg': { body: tiff, type: 'image/jpeg' },
  '/large_b.jpg': { body: jpeg(1024, 683), type: 'image/jpeg' },
}
let server: Server
let base = ''
test.before(async () => {
  server = createServer((req, res) => {
    const r = routes[req.url ?? '']
    if (!r) { res.writeHead(404).end(); return }
    res.writeHead(r.status ?? 200, { 'content-type': r.type, 'content-length': r.body.length, ...r.headers }).end(r.body)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  openDatabase('test@N00')
})
test.after(() => { server.close() })

const sizes = (original: string, large = '/large_b.jpg'): PhotoSize[] => [
  { label: 'Large', width: 1024, height: 683, source: `${base}${large}`, media: 'photo' },
  { label: 'Original', width: 3000, height: 2000, source: `${base}${original}`, media: 'photo' },
]
const folder = (): string => mkdtempSync(join(tmpdir(), 'flickrfetch-checks-'))
const noLink: DownloadHooks = { original: async () => null }   // as when Flickr's download link doesn't offer the original

test('an empty reply or an error page fails the photo and leaves nothing behind', async () => {
  const dir = folder()
  await assert.rejects(downloadToFolder(sizes('/empty_o.jpg'), 'empty', dir, undefined, undefined, 'rename', 'original', undefined, undefined, noLink), /empty file/)
  await assert.rejects(downloadToFolder(sizes('/page_o.jpg'), 'page', dir, undefined, undefined, 'rename', 'original', undefined, undefined, noLink), /didn't send a picture/)
  assert.deepEqual(readdirSync(dir), [], 'no half file and no photo name taken')
})

test('a file cut short of what Flickr said it would send fails the photo', async () => {
  const dir = folder()
  const short: DownloadHooks = { original: async () => new Response(jpeg(3000, 2000), { headers: { 'content-type': 'image/jpeg', 'content-length': '999999' } }) }
  await assert.rejects(downloadToFolder(sizes('/x_o.jpg'), 'short', dir, undefined, undefined, 'rename', 'original', undefined, undefined, short), /only part of the file/)
  assert.deepEqual(readdirSync(dir), [])
})

test('a stand-in picture is never saved as the photo: a move off Flickr, a smaller picture, or a GIF in place of a JPEG', async () => {
  const dir = folder()
  await assert.rejects(downloadToFolder(sizes('/x_o.jpg', '/moved_b.jpg'), 'moved', dir, undefined, undefined, 'rename', 'large'), /stand-in/)
  await assert.rejects(downloadToFolder(sizes('/x_o.jpg', '/small_b.jpg'), 'small', dir, undefined, undefined, 'rename', 'large'), /stand-in/)
  await assert.rejects(downloadToFolder(sizes('/x_o.jpg', '/gif_b.jpg'), 'gif', dir, undefined, undefined, 'rename', 'large'), /stand-in/)
  assert.deepEqual(readdirSync(dir), [])
  assert.equal(isStandIn({ label: 'Original', width: 3000, height: 2000, limited: false }, { width: 1024, height: 683 }), false, 'a smaller original is recorded as smaller, not refused')
})

test('originals through Flickr\'s download link: the real file is the Original, a held-back one is smaller', async () => {
  const full: DownloadHooks = { original: async () => new Response(jpeg(3000, 2000), { headers: { 'content-type': 'image/jpeg' } }) }
  const out = await downloadToFolder(sizes('/x_o.jpg'), 'linked', folder(), undefined, undefined, 'rename', 'original', undefined, undefined, full)
  if (out.status !== 'downloaded') { assert.fail(out.status); return }
  assert.deepEqual(out.size, { label: 'Original', width: 3000, height: 2000, limited: false })
  const held: DownloadHooks = { original: async () => new Response(jpeg(1024, 683), { headers: { 'content-type': 'image/jpeg', downgradedfrom: 'o' } }) }
  const small = await downloadToFolder(sizes('/x_o.jpg'), 'held', folder(), undefined, undefined, 'rename', 'original', undefined, undefined, held)
  if (small.status !== 'downloaded') { assert.fail(small.status); return }
  assert.equal(small.size.limited, true)
})

test('an original that can\'t be measured counts as the Original only when it came from the download link', async () => {
  const fromServer = await downloadToFolder(sizes('/tiff_o.jpg'), 'tiff', folder(), undefined, undefined, 'rename', 'original', undefined, undefined, noLink)
  if (fromServer.status !== 'downloaded') { assert.fail(fromServer.status); return }
  assert.equal(fromServer.size.limited, true, 'the picture server now holds originals back: unchecked, it stays on the smaller list')
  const asked = { label: 'Original', width: 3000, height: 2000, limited: false }
  assert.deepEqual(sizeFromFile([], asked, false, null, true), asked, 'from the download link, the real file')
})

test('sizes are read past several megabytes of camera details, without reading the whole file', () => {
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1, 0xff, 0xff]), Buffer.alloc(0xfffd, 0x20)])   // a full 64 KB extra-details segment
  const big = jpeg(4080, 3072, Buffer.concat(Array.from({ length: 80 }, () => segment)))               // about 5 MB before the size
  assert.ok(big.length > 5 * 1024 * 1024)
  const file = join(folder(), 'portrait.jpg')
  writeFileSync(file, big)
  assert.deepEqual(readPictureSize(file), { width: 4080, height: 3072 })
})

test('a picture is known by its first bytes; a web page is not one', () => {
  assert.equal(isPictureFile(jpeg(10, 10)), true)
  assert.equal(isPictureFile(gif), true)
  assert.equal(isPictureFile(tiff), true)
  assert.equal(isPictureFile(Buffer.from('<html>')), false)
  assert.equal(isPictureFile(Buffer.alloc(0)), false)
  assert.equal(looksLikeText(Buffer.from('  \n<!DOCTYPE html>')), true)
  assert.equal(looksLikeText(Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70])), false, 'a video file')
})

test('only a full Original clears the Backup "smaller" mark', () => {
  writePhotoRecord('70001', 0, 'a', '', { label: 'Large', width: 1024, height: 683, limited: true })
  writePhotoRecord('70001', 0, 'a', '', { label: 'Large', width: 1024, height: 683, limited: false })   // downloaded again at Large
  assert.equal(getPhotoRecord('70001')?.sizeLimited, true, 'still no original in the archive')
  writePhotoRecord('70001', 0, 'a', '', { label: 'Original', width: 3000, height: 2000, limited: false })
  assert.equal(getPhotoRecord('70001')?.sizeLimited, false)
})

test('a copied original is checked by measuring it, not only by Flickr\'s label', () => {
  const size = { width: 3000, height: 2000 }
  assert.equal(copiedSmaller(size, jpeg(1024, 683), false), true)
  assert.equal(copiedSmaller(size, jpeg(3000, 2000), false), false)
  assert.equal(copiedSmaller(size, jpeg(3000, 2000), true), true)
})

const busyReply = (seconds: string): Response => new Response('busy', { status: 429, headers: { 'content-type': 'text/html', 'retry-after': seconds } })

test('once Flickr says it is busy, every original waits it out together', async () => {
  clearFlickrBusy()
  await assert.rejects(fetchOriginal('https://www.flickr.com/a', { attempts: 1, get: async () => busyReply('1') }), (err: unknown) => err instanceof FlickrBusyError)
  assert.ok(flickrBusyFor() > 500, 'the busy time is shared')
  const started = Date.now()
  let askedAt = 0
  await fetchOriginal('https://www.flickr.com/b', { attempts: 1, get: async () => { askedAt = Date.now(); return new Response('x', { headers: { 'content-type': 'image/jpeg' } }) } })
  assert.ok(askedAt - started >= 500, `the next photo waited before asking (${askedAt - started} ms)`)
  clearFlickrBusy()
})

test('Pause stops a wait for a busy Flickr, so the photo can be tried again after Resume', async () => {
  clearFlickrBusy()
  const pause = new AbortController()
  const going = fetchOriginal('https://www.flickr.com/c', { pause: pause.signal, get: async () => busyReply('30') })
  setTimeout(() => pause.abort(), 20)
  await assert.rejects(going, (err: unknown) => err instanceof PausedWhileWaitingError)
  clearFlickrBusy()
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('every batch pauses when Flickr keeps saying it is busy, and passes Pause to its downloads', () => {
  const i = src('src/main/index.ts')
  assert.match(i, /again: tryAgainAfterPause,/)
  assert.match(src('src/main/downloadRun.ts'), /if \(env\.again\(err\)\) continue/)   // the same photo again: the place in the list hasn't moved
  assert.match(i, /book, \{ pause: pauseController\.signal \}\)/)
  assert.match(src('src/renderer/components/DownloadQueueBar.tsx'), /Flickr keeps saying it&apos;s busy/)
  assert.match(src('src/main/flickrWeb.ts'), /cache: 'no-store'/, 'originals are not kept in the sign-in\'s cache')
})
