import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { dialog } from 'electron'
import { downloadPhoto } from '../src/main/downloader'
import { isGoneFromFlickr, GONE_REASON } from '../src/main/failures'
import { openDatabase, writeBatchLog, getBatchLog } from '../src/main/database'
import type { PhotoSize } from '../src/shared/types'
import { allowTestRedirects } from '../src/main/downloader'

// 3.26 small download fixes: #425 photos deleted on Flickr, #431 one-photo downloads named for what Flickr sent, #434 honest Backup help.

function jpeg(width: number, height: number): Buffer {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.alloc(400, 0), Buffer.from([0xff, 0xd9])])
}
const mov = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  '), Buffer.alloc(200, 2)])
let server: Server
let base = ''
test.before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/png_o.png') { const b = jpeg(1024, 683); res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': b.length }).end(b); return }
    if (req.url === '/play/orig') { res.writeHead(302, { location: `${base}/video/9/x/orig.mov` }).end(); return }
    if (req.url === '/video/9/x/orig.mov') { res.writeHead(200, { 'content-type': 'binary/octet-stream', 'content-length': mov.length }).end(mov); return }
    res.writeHead(404).end()
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  allowTestRedirects(['127.0.0.1'])   // the pretend Flickr runs here; real downloads stay on Flickr (#539)
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  openDatabase('small@N00')
})
test.after(() => { server.close() })

const win = { webContents: { send: () => {} } } as unknown as Parameters<typeof downloadPhoto>[2]
function saveTo(path: string): void { (dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async () => ({ canceled: false, filePath: path }) }

test('#431: a one-photo download is named for what Flickr really sent (a JPEG for a PNG original)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'flickrfetch-single-'))
  saveTo(join(dir, 'Sign.png'))
  const sizes: PhotoSize[] = [{ label: 'Large', width: 1024, height: 683, source: `${base}/none_b.jpg`, media: 'photo' }, { label: 'Original', width: 1024, height: 683, source: `${base}/png_o.png`, media: 'photo' }]
  const out = await downloadPhoto(sizes, 'Sign', win)
  assert.ok(out?.filePath.endsWith('Sign.jpg'), out?.filePath)
  assert.deepEqual(readdirSync(dir), ['Sign.jpg'])
})

test('#431: a one-photo video download takes the kind of file it really is', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'flickrfetch-single-'))
  saveTo(join(dir, 'Clip.mp4'))
  const out = await downloadPhoto([{ label: 'Video Original', width: 1920, height: 1080, source: `${base}/play/orig`, media: 'video' }], 'Clip', win)
  assert.ok(out?.filePath.endsWith('Clip.mov'), out?.filePath)
  assert.equal(out?.size.label, 'Video Original')
})

test('#425: Flickr\'s "photo not found" means no longer on Flickr; other errors stay failures', () => {
  assert.equal(isGoneFromFlickr(new Error('Flickr returned an error: Photo not found')), true)
  assert.equal(isGoneFromFlickr(new Error('Flickr returned an error: Photo "4660975042" not found (invalid ID)')), true)
  assert.equal(isGoneFromFlickr(new Error('Flickr sent an empty file. Try again.')), false)
  assert.equal(isGoneFromFlickr(new Error('Flickr has no copy of this video for apps: every size answered "not found".')), false, 'a missing video size is not a deleted photo')
})

test('#425: Download history keeps photos no longer on Flickr apart from failed ones', () => {
  writeBatchLog({ createdAt: Date.now(), source: 'Album with a deleted photo', sourceType: 'album', total: 3, downloaded: 1, skippedCollision: 0, failed: 1, status: 'partial',
    failedPhotos: [{ id: '1', title: 'Broke', reason: 'Flickr sent an empty file. Try again.' }], gonePhotos: [{ id: '2', title: 'Deleted', reason: GONE_REASON }] })
  const e = getBatchLog().find(x => x.source === 'Album with a deleted photo')
  assert.deepEqual(e?.failedPhotos?.map(p => p.id), ['1'])
  assert.deepEqual(e?.gonePhotos?.map(p => p.id), ['2'])
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('#425: every download counts a deleted photo apart, not as failed, and never tries it again', () => {
  const i = src('src/main/index.ts')
  assert.equal((i.match(/const why = await whyFailed\(err, photo, tokenData\); if \(why\.gone\) gonePhotos\.push\(why\.photo\); else \{ failedCount\+\+; failedPhotos\.push\(why\.photo\) \}/g) ?? []).length, 5)
  const logs = i.split('\n').filter(l => l.includes('writeBatchLog({'))
  assert.equal(logs.length, 15)
  assert.deepEqual(logs.filter(l => !l.includes('failedPhotos, gonePhotos }')), [], 'every Download history entry keeps them')
  assert.deepEqual(i.split('\n').filter(l => l.includes("status: 'done'") && l.includes('failedPhotos') && !l.includes('gonePhotos')), [], 'and so does the bar when a download ends')
  // 3.28 (#479): the bar's summary of an ended download is written once, in batchSummary, and the bar uses it everywhere
  assert.equal((src('src/shared/batchSummary.ts').match(/no longer on Flickr`\)/g) ?? []).length, 1, 'the bar says so wherever it counts')
  const bar = src('src/renderer/components/DownloadQueueBar.tsx')
  assert.equal((bar.match(/endedSummary\(/g) ?? []).length, 4)
  assert.doesNotMatch(bar, /retryFailed\([^)]*gone/i, 'Try again is for failed photos only')
  assert.match(src('src/renderer/components/HistoryPanel.tsx'), /no longer on Flickr — show details/)
})

test('#434: the Backup "smaller" help no longer promises a full-size copy for every row', () => {
  const b = src('src/renderer/components/BackupPanel.tsx')
  assert.match(b, /Anything still on the list after that, Flickr won&apos;t send at full size\./)
  assert.match(b, /<strong>Photos that came down smaller than you asked for\.<\/strong>/)
  assert.match(b, /<strong>Why:<\/strong>[\s\S]{0,300}<strong>What to do:<\/strong>/, 'what it is, why, what to do (rewritten 8 Dec)')
})
