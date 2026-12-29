import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { classifyOriginalReply, retryDelayMs } from '../src/main/originals'
import { fetchOriginal, clearFlickrBusy } from '../src/main/flickrWeb'
import { stallGuard } from '../src/main/downloader'
import { pictureType } from '../src/main/shareFile'

// Code review of the originals work (#421), 6 Dec: reliable archiving. A busy Flickr is waited out instead of settling for the 1024 copy,
// a stalled download fails instead of hanging, and an original labeled as a plain file is still taken.

test('a busy or throttling Flickr is asked again; "not here" falls back; a picture is taken', () => {
  assert.equal(classifyOriginalReply(429, 'text/html', null), 'retry', 'too many requests')
  assert.equal(classifyOriginalReply(503, 'text/html', null), 'retry')
  assert.equal(classifyOriginalReply(404, 'text/html', null), 'not-offered', 'a non-public photo while signed out')
  assert.equal(classifyOriginalReply(200, 'text/html; charset=UTF-8', null), 'not-offered', 'a web page, not a picture')
  assert.equal(classifyOriginalReply(200, 'image/jpeg', 'attachment; filename=1_a_o.jpg'), 'ok')
  assert.equal(classifyOriginalReply(200, 'application/octet-stream', 'attachment; filename=1_a_o.png'), 'ok', 'a picture labeled as a plain file')
  assert.equal(classifyOriginalReply(200, 'application/octet-stream', 'attachment; filename="1_a_o.TIF"'), 'ok')
  assert.equal(classifyOriginalReply(200, 'application/octet-stream', 'attachment; filename=notes.txt'), 'not-offered')
})

test('waits follow Flickr\'s Retry-After in seconds, else 5, 10, 20 seconds, never more than two minutes', () => {
  assert.equal(retryDelayMs(0, '7'), 7000)
  assert.equal(retryDelayMs(0, '9999'), 120000)
  assert.equal(retryDelayMs(0, null), 5000)
  assert.equal(retryDelayMs(1, null), 10000)
  assert.equal(retryDelayMs(2, null), 20000)
  assert.equal(retryDelayMs(1, 'Wed, 21 Oct 2026 07:28:00 GMT'), 10000, 'a date is not seconds')
})

const reply = (status: number, type: string, headers: Record<string, string> = {}): Response =>
  new Response(status === 200 ? 'picture' : 'busy', { status, headers: { 'content-type': type, ...headers } })

test('the download link is asked again after "too many requests", and the original is taken when it comes', async () => {
  const answers = [reply(429, 'text/html', { 'retry-after': '0' }), reply(503, 'text/html', { 'retry-after': '0' }), reply(200, 'image/jpeg')]
  let asked = 0
  const res = await fetchOriginal('https://www.flickr.com/photo_download.gne?id=1&secret=a&size=o', { get: async () => answers[asked++] })
  assert.equal(asked, 3)
  assert.equal(res?.status, 200)
})

test('Flickr refusing every time fails the photo (to try again later) rather than saving the 1024 copy', async () => {
  let asked = 0
  await assert.rejects(
    fetchOriginal('https://www.flickr.com/photo_download.gne?id=1&secret=a&size=o', { attempts: 3, get: async () => { asked++; return reply(429, 'text/html', { 'retry-after': '0' }) } }),
    /Couldn't get the original: Flickr said too many requests/)
  assert.equal(asked, 3)
})

test('"not offered here" falls back at once, and a cancel stops the waiting', async () => {
  let asked = 0
  assert.equal(await fetchOriginal('https://www.flickr.com/x', { get: async () => { asked++; return reply(404, 'text/html') } }), null)
  assert.equal(asked, 1, 'a 404 is not asked again')
  const stop = new AbortController()
  const going = fetchOriginal('https://www.flickr.com/x', { signal: stop.signal, get: async () => reply(429, 'text/html', { 'retry-after': '30' }) })
  setTimeout(() => stop.abort(new Error('cancelled')), 20)
  await assert.rejects(going, /cancelled/)
  clearFlickrBusy()
})

test('a download that stops arriving fails instead of waiting forever', async () => {
  const silent = new Readable({ read() { /* sends one piece, then nothing */ } })
  silent.push(Buffer.from('start'))
  const sink = new Writable({ write(_c, _e, done) { done() } })
  await assert.rejects(pipeline(silent, stallGuard(50), sink), /stopped sending the file/)
  const steady = Readable.from([Buffer.from('a'), Buffer.from('b')])
  await pipeline(steady, stallGuard(50), new Writable({ write(_c, _e, done) { done() } }))   // a whole file passes untouched
})

test('a copied picture\'s kind comes from the file itself', () => {
  assert.equal(pictureType(new Uint8Array([0xff, 0xd8, 0xff]), 'application/octet-stream'), 'image/jpeg')
  assert.equal(pictureType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), ''), 'image/png')
  assert.equal(pictureType(new Uint8Array([0x47, 0x49, 0x46, 0x38]), 'image/gif'), 'image/gif')
  assert.equal(pictureType(new Uint8Array([0x49, 0x49, 0x2a, 0x00]), 'image/tiff; x=1'), 'image/tiff')
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('the review fixes are wired in', () => {
  const i = src('src/main/index.ts')
  assert.match(i, /const \{ downloadFolder, downloadSize \} = batchSettings\(\)\n  const base = \{ label: job\.albumTitle, track: job\.track \?\? true, size: downloadSize \}/, 'every batch runs at the size it was queued at')
  assert.match(i, /downloadSize: job\.downloadSize \?\? loadSettings\(\)\.downloadSize/)
  for (const handler of ['discover:downloadPhoto', 'batch:startDiscoverUser', 'batch:startDiscoverSelected', 'batch:tryAgain']) {
    const at = i.indexOf(`ipcMain.handle('${handler}'`)
    assert.match(i.slice(at, i.indexOf('\n})', at)), /await okToDownloadOriginals\(/, `${handler} warns before downloading originals while signed out`)
  }
  assert.match(i, /flickrWeb:status', \(\): Promise<'yes' \| 'no' \| 'unknown'>/, 'offline is not shown as signed out')
  const w = src('src/main/flickrWeb.ts')
  assert.match(w, /if \(signingIn && signInWindow && !signInWindow\.isDestroyed\(\)\) \{ signInWindow\.focus\(\); return signingIn \}/, 'a second sign-in request waits for the open window')
  assert.match(src('src/main/share.ts'), /t !== 'image\/gif' \|\| size\.label === 'Original'/, 'a GIF original can be copied')
  assert.match(src('src/renderer/components/BackupPanel.tsx'), /the smaller files stay where they are/)
})
