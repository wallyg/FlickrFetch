import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { downloadToFolder, sentExtension } from '../src/main/downloader'
import { pictureSize, sizeFromFile } from '../src/main/originals'
import { fetchOriginal, isAppRequest } from '../src/main/flickrWeb'
import type { PhotoSize } from '../src/shared/types'

// Second review, 6 Dec: the archive checks itself. Real downloads from a stand-in Flickr on this computer: a held-back copy, a smaller file
// with no warning at all, a full original, and a picture of a different kind than its address said.

/** The start of a JPEG file: just enough for its width and height to be read (a camera-details segment first, as real photos have). */
function jpeg(width: number, height: number): Buffer {
  const app1 = Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00])
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof, Buffer.alloc(200, 0), Buffer.from([0xff, 0xd9])])
}
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(40, 0)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20)
  return b
}

const routes: Record<string, { body: Buffer; type: string; headers?: Record<string, string> }> = {
  '/held_o.jpg': { body: jpeg(1024, 683), type: 'image/jpeg', headers: { downgradedfrom: 'o' } },
  '/quiet_o.jpg': { body: jpeg(1024, 683), type: 'image/jpeg' },            // smaller, and Flickr says nothing
  '/full_o.jpg': { body: jpeg(3000, 2000), type: 'image/jpeg' },
  '/turned_o.jpg': { body: jpeg(4032, 3024), type: 'image/jpeg' },          // listed the other way round, as Flickr does for a turned photo
  '/kind_o.png': { body: jpeg(1024, 683), type: 'image/jpeg' },             // the address says PNG, Flickr sends a JPEG
}
let server: Server
let base = ''
test.before(async () => {
  server = createServer((req, res) => {
    const r = routes[req.url ?? '']
    if (!r) { res.writeHead(404).end(); return }
    res.writeHead(200, { 'content-type': r.type, 'content-length': r.body.length, ...r.headers }).end(r.body)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.after(() => { server.close() })

const sizesFor = (path: string, w = 3000, h = 2000): PhotoSize[] => [
  { label: 'Large', width: 1024, height: Math.round(1024 * Math.min(w, h) / Math.max(w, h)), source: `${base}/large_b.jpg`, media: 'photo' },
  { label: 'Original', width: w, height: h, source: `${base}${path}`, media: 'photo' },
]
const folder = (): string => mkdtempSync(join(tmpdir(), 'flickrfetch-truth-'))

test('a held-back copy is saved and recorded as smaller', async () => {
  const out = await downloadToFolder(sizesFor('/held_o.jpg'), 'held', folder())
  assert.equal(out.status, 'downloaded')
  if (out.status !== 'downloaded') return
  assert.deepEqual(out.size, { label: 'Large', width: 1024, height: 683, limited: true })
})

test('a smaller file is caught even when Flickr gives no sign: the saved file is measured', async () => {
  const out = await downloadToFolder(sizesFor('/quiet_o.jpg'), 'quiet', folder())
  if (out.status !== 'downloaded') { assert.fail(out.status); return }
  assert.equal(out.size.limited, true)
  assert.equal(out.size.width, 1024)
})

test('a real original is recorded as the Original, also when Flickr lists it turned', async () => {
  const full = await downloadToFolder(sizesFor('/full_o.jpg'), 'full', folder())
  if (full.status !== 'downloaded') { assert.fail(full.status); return }
  assert.deepEqual(full.size, { label: 'Original', width: 3000, height: 2000, limited: false })
  const turned = await downloadToFolder(sizesFor('/turned_o.jpg', 3024, 4032), 'turned', folder())
  if (turned.status !== 'downloaded') { assert.fail(turned.status); return }
  assert.equal(turned.size.limited, false, 'compared on the long side')
})

test('a file is named for what Flickr really sent', async () => {
  const dir = folder()
  const out = await downloadToFolder(sizesFor('/kind_o.png'), 'kind', dir)
  if (out.status !== 'downloaded') { assert.fail(out.status); return }
  assert.ok(out.filePath.endsWith('kind.jpg'), out.filePath)
  assert.deepEqual(readdirSync(dir), ['kind.jpg'])
  assert.equal(readFileSync(out.filePath)[0], 0xff)
  assert.equal(sentExtension('image/jpeg', 'jpeg'), null, 'jpeg and jpg are the same kind')
  assert.equal(sentExtension('image/png', 'jpg'), 'png')
  assert.equal(sentExtension('video/mp4', 'jpg'), null, 'only pictures are renamed')
})

test('sizes are read from JPEG, PNG and GIF headers; anything else is not guessed', () => {
  assert.deepEqual(pictureSize(jpeg(5472, 3648)), { width: 5472, height: 3648 })
  assert.deepEqual(pictureSize(png(800, 600)), { width: 800, height: 600 })
  assert.deepEqual(pictureSize(Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00])), { width: 320, height: 240 })
  assert.equal(pictureSize(Buffer.from('not a picture at all')), null)
  assert.equal(pictureSize(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 0, 0, 0])), null, 'picture data before any size')
  const asked = { label: 'Original', width: 3000, height: 2000, limited: false }
  assert.deepEqual(sizeFromFile([], asked, true, { width: 3000, height: 2000 }), asked, 'the file wins over the header when it is full size')
  assert.equal(sizeFromFile([], asked, true, null).limited, true, 'no readable size: the header decides')
})

test('the download link\'s "no answer" and failed connections end in a clear failure', async () => {
  const silent = (_u: string, signal?: AbortSignal): Promise<Response | null> => new Promise((_ok, fail) => signal?.addEventListener('abort', () => fail(signal.reason)))
  await assert.rejects(fetchOriginal('https://www.flickr.com/x', { attempts: 1, get: silent, replyTimeoutMs: 30 }), /Flickr did not answer/)
  await assert.rejects(fetchOriginal('https://www.flickr.com/x', { attempts: 1, get: async () => { throw new Error('ECONNRESET') } }), /the connection failed/)
})

test('only requests FlickrFetch makes itself are held to Flickr\'s addresses', () => {
  assert.equal(isAppRequest({}), true)
  assert.equal(isAppRequest({ webContentsId: 3 }), false, 'the sign-in page\'s own loads')
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('two copies close together: only the newest reaches the clipboard; an album queued during the check is not queued twice', () => {
  const s = src('src/main/share.ts')
  assert.ok(s.indexOf("if (mine !== newestCopy) return 'superseded'") < s.indexOf('await clipboard.write'), 'checked just before the clipboard is written')
  const i = src('src/main/index.ts')
  const at = i.indexOf("ipcMain.handle('batch:startAlbum'")
  const body = i.slice(at, i.indexOf('\n})', at))
  assert.ok(body.lastIndexOf('batchQueue.some(') > body.indexOf('await okToDownloadOriginals('), 'asked again after the wait')
  assert.match(src('src/main/flickrWeb.ts'), /if \(signingIn === mine\) signingIn = null/)
})
