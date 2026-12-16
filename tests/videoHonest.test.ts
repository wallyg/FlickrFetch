import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { downloadToFolder } from '../src/main/downloader'
import { videoSizeFrom, videoKind, videoTries } from '../src/main/originals'
import type { PhotoSize } from '../src/shared/types'
import { allowTestRedirects } from '../src/main/downloader'

// #424: Flickr's "Video Original" link for apps moves on to a re-made copy. A video is recorded by where the link really landed, named for the
// kind of file it really is, and an old video whose app link answers "not found" is tried at its other sizes. Real downloads from a stand-in
// Flickr on this computer that moves the way the real one does (checked on 8 Dec).

const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), Buffer.alloc(200, 1)])
const mov = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  '), Buffer.alloc(200, 2)])

const routes: Record<string, { status: number; body?: Buffer; type?: string; location?: string }> = {
  '/play/orig/copy': { status: 302, location: '/video/1/abc/1080p.mp4' },
  '/video/1/abc/1080p.mp4': { status: 200, body: mp4, type: 'video/mp4' },
  '/play/orig/real': { status: 302, location: '/video/2/def/orig.mov' },
  '/video/2/def/orig.mov': { status: 200, body: mov, type: 'binary/octet-stream' },
  '/play/orig/gone': { status: 302, location: '/video/3/ghi/700.mp4' },
  '/video/3/ghi/700.mp4': { status: 404 },
  '/play/720p/old': { status: 302, location: '/video/3/ghi/720p.mp4' },
  '/video/3/ghi/720p.mp4': { status: 200, body: mp4, type: 'video/mp4' },
  '/play/360p/none': { status: 404 },
}
let server: Server
let base = ''
test.before(async () => {
  server = createServer((req, res) => {
    const r = routes[req.url ?? '']
    if (!r) { res.writeHead(404).end(); return }
    if (r.location) { res.writeHead(r.status, { location: `${base}${r.location}` }).end(); return }
    res.writeHead(r.status, r.body ? { 'content-type': r.type ?? 'video/mp4', 'content-length': r.body.length } : {}).end(r.body)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  allowTestRedirects(['127.0.0.1'])   // the pretend Flickr runs here; real downloads stay on Flickr (#539)
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.after(() => { server.close() })

const folder = (): string => mkdtempSync(join(tmpdir(), 'flickrfetch-video-'))
const video = (label: string, path: string, w = 0, h = 0): PhotoSize => ({ label, width: w, height: h, source: `${base}${path}`, media: 'video' })

test('the app link moved on to the 1080p copy: saved, and recorded as Flickr\'s copy, not as the original', async () => {
  const sizes = [video('1080p', '/video/1/abc/1080p.mp4', 1080, 1920), video('Video Original', '/play/orig/copy', 1080, 1920)]
  const out = await downloadToFolder(sizes, 'knicks', folder())
  if (out.status !== 'downloaded') { assert.fail(out.status); return }
  assert.deepEqual(out.size, { label: 'Flickr copy (1080p)', width: 1080, height: 1920, limited: true })
  assert.ok(out.filePath.endsWith('knicks.mp4'))
})

test('the link really sent the original: recorded as the Video Original and named .mov, as Flickr sent it', async () => {
  const dir = folder()
  const out = await downloadToFolder([video('Video Original', '/play/orig/real', 1920, 1080)], 'budapest', dir)
  if (out.status !== 'downloaded') { assert.fail(out.status); return }
  assert.deepEqual(out.size, { label: 'Video Original', width: 1920, height: 1080, limited: false })
  assert.deepEqual(readdirSync(dir), ['budapest.mov'])
  assert.deepEqual(readFileSync(join(dir, 'budapest.mov')).subarray(4, 12).toString(), 'ftypqt  ')
})

test('an old video whose app link answers "not found" is saved at its next size, and says so', async () => {
  const sizes = [video('Video Original', '/play/orig/gone'), video('720p', '/play/720p/old', 720, 1280), video('360p', '/play/360p/none', 360, 640)]
  const out = await downloadToFolder(sizes, 'old', folder())
  if (out.status !== 'downloaded') { assert.fail(out.status); return }
  assert.equal(out.size.label, 'Flickr copy (720p)')
  assert.equal(out.size.limited, true)
})

test('when every size answers "not found", the failure says the original can still be saved from Flickr\'s page', async () => {
  await assert.rejects(downloadToFolder([video('Video Original', '/play/orig/gone'), video('360p', '/play/360p/none')], 'nothing', folder()), /every size answered "not found"/)
})

test('a video\'s kind is read from its first bytes', () => {
  assert.equal(videoKind(mov), 'mov')
  assert.equal(videoKind(mp4), 'mp4')
  assert.equal(videoKind(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('AVI LIST')])), 'avi')
  assert.equal(videoKind(Buffer.concat([Buffer.alloc(4), Buffer.from('moov')])), 'mov', 'an older QuickTime file')
  assert.equal(videoKind(Buffer.from('????????????'), 'video/quicktime'), 'mov', 'unknown bytes: the type Flickr gave')
  assert.equal(videoKind(Buffer.from('????????????'), 'binary/octet-stream'), null)
})

test('where the link landed decides; sizes are tried largest first', () => {
  const sizes = [video('Video Original', '/a', 1920, 1080), video('1080p', '/b', 1920, 1080), video('360p', '/c', 640, 360), video('700', '/d')]
  assert.equal(videoSizeFrom(sizes, 'https://live.staticflickr.com/video/1/x/orig.mov?s=abc').label, 'Video Original')
  assert.equal(videoSizeFrom(sizes, 'https://live.staticflickr.com/video/1/x/700.mp4').label, 'Flickr copy (700)')
  assert.equal(videoSizeFrom(sizes, 'not an address').label, 'Flickr copy')
  assert.deepEqual(videoTries(sizes, sizes[0]).map(s => s.label), ['Video Original', '1080p', '360p', '700'])
})

test('videos stay off the Backup "saved smaller" list: their originals get their own list', () => {
  assert.match(readFileSync(join(process.cwd(), 'src/main/backupReport.ts'), 'utf8'), /d\.size_limited = 1 AND p\.media != 'video'/)
})
