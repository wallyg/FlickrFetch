import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { videoIdFromUrl, isOriginalVideoUrl, videoExtension, videoDimsFrom } from '../src/main/videoFile'
import { headline, subline, pageLabel, summary, folderText, fileSize, savedNote, smallerNote } from '../src/shared/saveWindowText'
import { openDatabase, writePhotoRecord, alreadyDownloaded, savedOriginals } from '../src/main/database'
import type { SaveWindowState } from '../src/shared/types'

// 3.28 Saving Video Originals (#453): the save window, the Videos choice in Confirm download, Save on Video originals, and file numbers (#432).

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

// ---- What a caught download is ----

test('a Flickr video download is recognized by its address, and only the original file counts as the original', () => {
  const orig = 'https://live.staticflickr.com/video/55675341306/3a74639b5d/orig.mov?s=eyJpIjo1NTY3NTM0MTMwNiwiZSI6MTc2NX0'
  const copy = 'https://live.staticflickr.com/video/55675341306/38dbd05202/1080p.mp4'
  assert.equal(videoIdFromUrl(orig), '55675341306')
  assert.equal(videoIdFromUrl(copy), '55675341306')
  assert.equal(isOriginalVideoUrl(orig), true)
  assert.equal(isOriginalVideoUrl(copy), false)
  assert.equal(isOriginalVideoUrl('https://live.staticflickr.com/video/1/2/700.mp4'), false)
  assert.equal(videoIdFromUrl('https://example.com/video/55675341306/x/orig.mov'), null, 'not Flickr')
  assert.equal(videoIdFromUrl('http://live.staticflickr.com/video/1/x/orig.mov'), null, 'not https')
  assert.equal(videoIdFromUrl('https://live.staticflickr.com/65535/123_abc_o.jpg'), null, 'a photo, not a video')
  assert.equal(videoExtension(orig), 'mov')
  assert.equal(videoExtension('https://live.staticflickr.com/video/1/2/orig', '1_2_vm.MP4'), 'mp4')
  assert.equal(videoExtension('https://live.staticflickr.com/video/1/2/orig', ''), null)
})

/** A tiny QuickTime file: ftyp, then moov › trak › tkhd with a width, height and turn, then a sound track with no picture. */
function movie(width: number, height: number, turned: boolean, version = 0): Buffer {
  const box = (type: string, body: Buffer): Buffer => { const h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, body]) }
  const tkhd = (w: number, h: number): Buffer => {
    const matrixAt = version === 1 ? 52 : 40
    const b = Buffer.alloc(matrixAt + 44)
    b[0] = version
    // identity matrix, or a quarter turn (0, 1, -1, 0)
    const m = turned ? [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000] : [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]
    m.forEach((v, i) => b.writeInt32BE(v, matrixAt + i * 4))
    b.writeUInt32BE(w * 65536, matrixAt + 36)
    b.writeUInt32BE(h * 65536, matrixAt + 40)
    return box('tkhd', b)
  }
  const sound = box('trak', tkhd(0, 0))
  const video = box('trak', tkhd(width, height))
  return Buffer.concat([box('ftyp', Buffer.from('qt  ', 'latin1')), box('moov', Buffer.concat([sound, video])), box('mdat', Buffer.alloc(32))])
}
const reader = (b: Buffer) => (pos: number, len: number): Buffer => b.subarray(pos, Math.min(b.length, pos + len))

test('a video file\'s picture size is read from its header, turned the way it plays', () => {
  const sideways = movie(1920, 1080, false)
  assert.deepEqual(videoDimsFrom(reader(sideways), sideways.length), { width: 1920, height: 1080 })
  const upright = movie(1920, 1080, true)   // how an iPhone stores an upright video
  assert.deepEqual(videoDimsFrom(reader(upright), upright.length), { width: 1080, height: 1920 })
  const v1 = movie(3840, 2160, false, 1)
  assert.deepEqual(videoDimsFrom(reader(v1), v1.length), { width: 3840, height: 2160 })
  const page = Buffer.from('<!DOCTYPE html><html><body>Not found</body></html>')
  assert.equal(videoDimsFrom(reader(page), page.length), null)
})

// ---- The window's words ----

const base: SaveWindowState = { phase: 'ready', source: 'NYC: MSG', sourceKind: 'album', index: 3, total: 21, currentTitle: 'Knicks warm-ups', saved: 3, skipped: 0, smaller: 0, note: null, folders: [] }

test('the top bar says which video, what to do, and how far it has got', () => {
  assert.equal(headline(base), 'Video 4 of 21 from “NYC: MSG” · click the ↓ arrow at the bottom right, just below the video')
  assert.equal(headline({ ...base, phase: 'signin', index: 0 }), 'Video 1 of 21 from “NYC: MSG” · sign in to Flickr first')
  assert.equal(headline({ ...base, source: 'your photostream', sourceKind: 'photostream' }), 'Video 4 of 21 from your photostream · click the ↓ arrow at the bottom right, just below the video')
  assert.equal(subline(base), '3 saved so far')
  assert.equal(subline({ ...base, phase: 'saving', receivedBytes: 120 * 1024 ** 2, totalBytes: 187 * 1024 ** 2 }), '3 saved so far · saving 120 MB of 187 MB')
  assert.match(subline({ ...base, phase: 'signin' }), /^Flickr shows its Download button only when you’re signed in\. Sign in on Flickr’s page below\. You’ll stay signed in next time\.$/)
  assert.equal(pageLabel({ ...base, phase: 'signin' }), 'Flickr’s own sign-in page (flickr.com)')
  assert.equal(pageLabel(base), 'Flickr’s video page, signed in')
})

test('a smaller copy is named as one, and a saved original says where it went', () => {
  const small = smallerNote('Knicks warm-ups', { width: 1280, height: 720 }, 48 * 1024 ** 2)
  assert.equal(small.title, 'That wasn’t the original of “Knicks warm-ups”')
  assert.match(small.detail, /^Flickr sent a smaller copy \(1280 × 720, 48 MB\)\. Click Download again and choose Original, the largest size\. FlickrFetch deleted the smaller copy\. Or press Skip to save this one later\.$/)
  const saved = savedNote('Knicks Intros', { width: 1080, height: 1920 }, 187 * 1024 ** 2, 'Pictures › FlickrFetch › NYC- MSG', true)
  assert.equal(saved.title, 'Saved the original of “Knicks Intros”')
  assert.equal(saved.detail, '1080 × 1920 · 187 MB, in Pictures › FlickrFetch › NYC- MSG. The next video is open.')
  assert.equal(fileSize(1.5 * 1024 ** 3), '1.5 GB')
  assert.equal(folderText('/Users/me/Pictures/FlickrFetch/NYC- MSG', '/Users/me'), 'Pictures › FlickrFetch › NYC- MSG')
  assert.equal(folderText('/Volumes/Archive/Videos', '/Users/me'), 'Volumes › Archive › Videos')
})

test('the finished and stopped cards count what happened and say where to go next', () => {
  const done = summary({ ...base, phase: 'finished', saved: 19, skipped: 1, smaller: 1 }, 'Pictures › FlickrFetch › NYC- MSG')
  assert.equal(done.heading, 'Saved 19 of 21 originals from “NYC: MSG”')
  assert.deepEqual(done.lines.map(l => l.text), ['19 saved at full quality', '1 skipped', '1 was a smaller copy from Flickr, so it wasn’t saved'])
  assert.equal(done.where, 'Saved in Pictures › FlickrFetch › NYC- MSG. To save the other 2, go to Health Check › Backup › Video originals.')
  const all = summary({ ...base, phase: 'finished', saved: 21 }, 'Pictures › FlickrFetch › NYC- MSG')
  assert.equal(all.where, 'Saved in Pictures › FlickrFetch › NYC- MSG. ')
  const stopped = summary({ ...base, phase: 'stopped', saved: 8 }, 'Pictures › FlickrFetch › NYC- MSG')
  assert.equal(stopped.heading, 'Stopped: 8 of 21 originals saved from “NYC: MSG”')
  assert.deepEqual(stopped.lines.map(l => l.text), ['8 saved at full quality', '13 not saved yet'])
  assert.match(stopped.where, /To finish later, go to Health Check › Backup › Video originals, or download this album again \(photos you already have can be skipped\)\. You’ll only be asked for the 13 that are left\.$/)
  assert.match(summary({ ...base, phase: 'stopped', sourceKind: 'list', saved: 0 }, null).where, /^To finish later, go to Health Check › Backup › Video originals, or download these again/)
})

// ---- Saved originals ----

test('a video whose download record says "Video Original" counts as saved; a regular copy does not', () => {
  openDatabase('saveoriginals@N00')
  writePhotoRecord('7001', 0, 'Original', '', { label: 'Video Original', width: 1080, height: 1920, limited: false }, '/Users/me/Pictures/FlickrFetch/A/one.mov')
  writePhotoRecord('7002', 0, 'Copy', '', { label: 'Video HD MP4', width: 608, height: 1080, limited: false }, '/Users/me/Pictures/FlickrFetch/A/two.mp4')
  assert.deepEqual([...savedOriginals(['7001', '7002', '7003'])], ['7001'])
  const found = alreadyDownloaded(['7001', '7002', '7003'])
  assert.deepEqual(found.originalIds, ['7001'])
  assert.equal(found.downloaded, 2)
})

// ---- How it's put together ----

test('the save window never presses Flickr\'s buttons, and Flickr\'s page can\'t reach FlickrFetch', () => {
  const v = src('src/main/videoSaver.ts')
  assert.doesNotMatch(v, /executeJavaScript|sendInputEvent/, 'nothing is clicked and no script runs on Flickr\'s page')
  // The one change allowed (3.28 UAT note 10, Wally's yes): a style rule that rings Flickr's download arrow. Looks only; it presses nothing.
  assert.deepEqual(v.match(/insertCSS\([^)]*\)/g), ['insertCSS(FLICKR_DOWNLOAD_RING)'])
  const view = v.match(/new WebContentsView\(\{[^\n]+/)?.[0] ?? ''
  assert.match(view, /partition: 'persist:flickr-web', sandbox: true, contextIsolation: true, nodeIntegration: false/)
  assert.doesNotMatch(view, /preload/)
  assert.match(v, /if \(!view \|\| wc !== view\.webContents\) return/, 'only its own downloads are caught')
  assert.match(v, /wc\.on\('will-navigate', \(e, url\) => \{ if \(!isFlickrWebUrl\(url\)\) e\.preventDefault\(\) \}\)/)
  assert.match(v, /if \(!isOriginalVideoUrl\(url\)\) \{/, 'a copy that isn\'t the original is never recorded as one')
  assert.match(v, /if \(current\) \{ item\.cancel\(\); set\(\{ note: repeatNote \}\); return \}/, 'a second click is turned away')
  for (const ch of ['saveWin:skip', 'saveWin:stop', 'saveWin:showInFinder', 'saveWin:openList', 'saveWin:close']) {
    assert.match(v, new RegExp(`ipcMain\\.on\\('${ch}', e => \\{\\s*if \\(!?fromSaveWindow\\(e\\)`), `${ch} answers the save window only`)
  }
})

test('Confirm download offers Save originals, Regular download or Skip for videos; a ZIP can\'t save originals', () => {
  const m = src('src/renderer/components/DownloadConfirmModal.tsx')
  assert.match(m, />Save originals<\/button>/)
  assert.match(m, />Regular download<\/button>/)
  assert.match(m, /disabled=\{exportFormat === 'zip'\} title=\{exportFormat === 'zip' \? 'To save originals, choose Individual files instead of ZIP archive' : undefined\}/)
  assert.match(m, />Skip those<\/button>[\s\S]{0,300}>Save another copy<\/button>/)
  const page = src('src/renderer/pages/MainPage.tsx')
  assert.match(page, /saveVideoOriginals\(\{ kind: 'album', albumId: selectedAlbum\.id/)
  assert.match(page, /saveVideoOriginals\(\{ kind: 'photostream'/)
  assert.match(page, /saveVideoOriginals\(\{ kind: 'list'/)
  assert.match(src('src/renderer/components/VideoOriginalsList.tsx'), /saveVideoOriginals\(\{ kind: 'album', albumId: a\.albumId, albumTitle: a\.title, skipSaved: true \}\)/)
})

test('#432: files are numbered by their place in the whole album or photostream, and Try again keeps the number', () => {
  const i = src('src/main/index.ts')
  const album = i.slice(i.indexOf('async function runAlbumBatch'), i.indexOf('async function runSelectedBatch'))
  assert.match(album, /getAlbumPhotos\(albumId, tokenData, page\)\n/, 'the whole album is read, not just one kind')
  assert.match(album, /allPhotos\.forEach\(\(p, i\) => \{ p\.seq = i \+ 1 \}\)/)
  assert.match(album, /photoInfo, photo\.seq, downloadSize\)/)
  const stream = i.slice(i.indexOf('async function runPhotostreamBatch'))
  assert.match(stream, /allPhotos\.forEach\(\(p, i\) => \{ p\.seq = i \+ 1 \}\)/)
  assert.match(i, /reason: failureReason\(err\), \.\.\.\(photo\.seq \? \{ seq: photo\.seq \} : \{\}\)/)
  // Try again sends the failed photos as they are, numbers included
  assert.match(src('src/renderer/components/DownloadQueueBar.tsx'), /const photos = b\.failedPhotos \?\? \[\]/)
  assert.match(src('src/renderer/pages/MainPage.tsx'), /const numbered = items\.map\(\(p, i\) => \(\{ id: p\.id, title: p\.title, seq: i \+ 1, video: p\.media === 'video' \}\)\)/)
})

// ---- #457 Not a rule asks why ----

test('#457: Not a rule keeps its reason; said again, the new reason counts; taking it back works with or without one', async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { addNotRule, removeNotRule, readNotRules } = await import('../src/main/myAudits')
  const folder = mkdtempSync(join(tmpdir(), 'ff-notrule-'))
  assert.equal(addNotRule(folder, 'Spring Break > Europe', 'not related'), true)
  assert.equal(addNotRule(folder, 'Rhode Island = Aquidneck island', 'inside: Aquidneck island > Rhode Island'), true)
  assert.equal(addNotRule(folder, 'Spring Break > Europe', 'other: a trip # with a hash'), true)
  assert.deepEqual(readNotRules(folder), ['Rhode Island = Aquidneck island  # inside: Aquidneck island > Rhode Island', 'Spring Break > Europe  # other: a trip  with a hash'])
  assert.equal(addNotRule(folder, 'Lone > Line'), true, 'a reason is optional')
  assert.equal(removeNotRule(folder, 'Spring Break > Europe'), true)
  assert.deepEqual(readNotRules(folder).map(l => l.split('  #')[0]), ['Rhode Island = Aquidneck island', 'Lone > Line'])
})

test('#457: one tag inside the other writes the rule into place-rules.txt, adding to a place\'s line when it has one', async () => {
  const { mkdtempSync, writeFileSync, readFileSync: read } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { addInsideRule } = await import('../src/main/myAudits')
  const file = join(mkdtempSync(join(tmpdir(), 'ff-rules-')), 'place-rules.txt')
  assert.equal(addInsideRule(file, 'Aquidneck island', 'Rhode Island'), false, 'only an existing list of rules is changed')
  writeFileSync(file, '# Place rules\nLondon > England, UK, United Kingdom  # checked 9 Dec\nUK > England, Europe')
  assert.equal(addInsideRule(file, 'Aquidneck island', 'Rhode Island'), true)
  assert.equal(addInsideRule(file, 'london', 'Europe'), true)
  assert.equal(addInsideRule(file, 'London', 'england'), true, 'already there: nothing written twice')
  assert.equal(addInsideRule(file, 'A, B', 'C'), false, 'a comma would split the rule')
  assert.equal(addInsideRule(file, 'X > Y', 'Z'), false)
  assert.equal(read(file, 'utf8'), '# Place rules\nLondon > England, UK, United Kingdom, Europe  # checked 9 Dec\nUK > England, Europe\nAquidneck island > Rhode Island\n')
})

// ---- #456 ----

test('#456: a few photos to read are counted by themselves after an update; a big batch waits for the button', () => {
  const a = src('src/main/tagAudit.ts')
  assert.match(a, /if \(n === 0 \|\| n > AUTO_ODD_MAX\) return false/)
  assert.match(a, /onScanFinished\(\(\) => \{ autoOddCount\(getWindow\) \}\)/)
  assert.match(src('src/main/tagIndex.ts'), /\.then\(\(\) => \{ if \(!cancelRequested\) setTimeout\(\(\) => afterScan\.forEach/)
  const p = src('src/renderer/components/AuditPanel.tsx')
  assert.match(p, /FlickrFetch recounts \$\{oddCount\.rows === 1 \? 'it' : 'them'\} the next time it checks Flickr for changes \(Update\)\./)
  assert.match(p, />Count now<\/button>/)
})

test('photos wait while the save window walks videos: the window opens first, and the download bar says why', () => {
  const i = src('src/main/index.ts')
  const wait = i.slice(i.indexOf('async function waitIfPaused'))
  assert.match(wait, /if \(saveWindowBusy\(\)\) \{/)
  assert.match(wait, /while \(saveWindowBusy\(\) && !activeBatchController\?\.signal\.aborted\) await/, 'Cancel and Skip still end the wait')
  assert.match(src('src/main/videoSaver.ts'), /return !!win && !win\.isDestroyed\(\) && state\.phase !== 'finished' && state\.phase !== 'stopped'/)
  const bar = src('src/renderer/components/DownloadQueueBar.tsx')
  assert.match(bar, /On hold while you save video originals\. The photos start when the save window finishes, or when you press Stop or close it\./)
  assert.match(bar, /\{isPaused && progress\?\.pausedReason !== 'videos' && \(/, 'no Resume while waiting for the save window')
  const page = src('src/renderer/pages/MainPage.tsx')
  const list = page.slice(page.indexOf('const startListDownload'), page.indexOf('const startListDownload') + 1800)
  assert.ok(list.indexOf('await window.flickrAPI.saveVideoOriginals') < list.indexOf('startSelectedBatch('), 'the save window opens before the photos start')
})

// 3.28 UAT note 10: "click Download on the page" wasn't enough to find Flickr's small ↓ arrow. The words now say where it is, and the page rings it.
test('the save window rings Flickr’s download arrow with a style rule only, on Flickr pages other than sign-in', () => {
  const { FLICKR_DOWNLOAD_RING } = require('../src/shared/saveWindowText') as typeof import('../src/shared/saveWindowText')
  assert.match(FLICKR_DOWNLOAD_RING, /\.engagement-item\.download, a\[title\^="Download this"\]:not\(\.engagement-item\.download a\)/, 'Flickr’s download box, or its "Download this…" link when the box is gone')
  assert.match(FLICKR_DOWNLOAD_RING, /outline: 3px solid #FF0084/)
  const saver = readFileSync(join(process.cwd(), 'src/main/videoSaver.ts'), 'utf8')
  assert.match(saver, /if \(isFlickrWebUrl\(url\) && !isSignInPage\(url\)\) wc\.insertCSS\(FLICKR_DOWNLOAD_RING\)/)
  assert.ok(!/executeJavaScript|\.click\(\)/.test(saver), 'FlickrFetch never runs script on Flickr’s page or presses its buttons')
})
