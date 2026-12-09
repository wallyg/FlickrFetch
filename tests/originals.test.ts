import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { originalDownloadUrl, heldBackSize } from '../src/main/originals'

// #421: Flickr's picture servers now send a 1024-pixel copy when asked for an original (marked "downgradedfrom: o").
// Originals are asked for at Flickr's download link first, and a held-back copy is recorded as the smaller size it is.

const size = (label: string, width: number, height: number, source: string, media: 'photo' | 'video' = 'photo') => ({ label, width, height, source, media })

test('an Original is fetched from Flickr\'s download link, built from its picture-server address', () => {
  assert.equal(originalDownloadUrl(size('Original', 3000, 2000, 'https://live.staticflickr.com/1234/5550001111_ab12cd34ef_o.jpg')),
    'https://www.flickr.com/photo_download.gne?id=5550001111&secret=ab12cd34ef&size=o')
  assert.equal(originalDownloadUrl(size('Original', 3000, 2000, 'https://farm3.staticflickr.com/1234/5550001111_ab12cd34ef_o.png')),
    'https://www.flickr.com/photo_download.gne?id=5550001111&secret=ab12cd34ef&size=o')
})

test('only an Original photo gets the download link; anything odd keeps its own address', () => {
  assert.equal(originalDownloadUrl(size('Large 2048', 2048, 1365, 'https://live.staticflickr.com/1234/5550001111_ff00ff00ff_k.jpg')), null)
  assert.equal(originalDownloadUrl(size('Original', 3000, 2000, 'https://live.staticflickr.com/1234/5550001111_ab12cd34ef_o.jpg', 'video')), null)
  assert.equal(originalDownloadUrl(size('Original', 3000, 2000, 'http://live.staticflickr.com/1234/5550001111_ab12cd34ef_o.jpg')), null, 'https only')
  assert.equal(originalDownloadUrl(size('Original', 3000, 2000, 'https://example.com/1234/5550001111_ab12cd34ef_o.jpg')), null, 'Flickr\'s picture servers only')
  assert.equal(originalDownloadUrl(size('Original', 3000, 2000, 'https://live.staticflickr.com/1234/5550001111_ab12cd34ef_o.jpg?x=1')), null)
})

test('a held-back copy is recorded as Flickr\'s 1024 Large and counted as smaller', () => {
  const asked = { label: 'Original', width: 3000, height: 2000, limited: false }
  const sizes = [size('Large', 1024, 683, 'https://live.staticflickr.com/1/2_3_b.jpg'), size('Original', 3000, 2000, 'https://live.staticflickr.com/1/2_4_o.jpg')]
  assert.deepEqual(heldBackSize(sizes, asked), { label: 'Large', width: 1024, height: 683, limited: true })
  assert.deepEqual(heldBackSize([], { label: 'Original', width: 2000, height: 3000, limited: false }), { label: 'Large', width: 683, height: 1024, limited: true }, 'no Large listed: scaled to 1024 on the long side')
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('every download goes through the download-link step, and records the size that really came down', () => {
  const d = src('src/main/downloader.ts')
  assert.equal((d.match(/await openWithFallback\(sizes, chosen, signal(, hooks)?\)/g) ?? []).length, 2, 'single and batch downloads both use it')
  assert.match(d, /if \(chosen\.media !== 'video'\) return openDownload\(chosen, signal, hooks\)/, 'a photo goes straight to the download-link step; a video tries its sizes through it (#424)')
  assert.equal((d.match(/url: chosen\.source/g) ?? []).length, 1, 'only the download-link step asks the picture server, as its fallback')
  assert.ok(d.indexOf('url: chosen.source') > d.indexOf('async function openDownload'))
  assert.match(d, /HELD_BACK_HEADER/)
  const i = src('src/main/index.ts')
  assert.doesNotMatch(i, /describeSize\(/, 'the record uses the size the download reports, not the one asked for')
  assert.equal((i.match(/noteSize\(outcome\.size\)/g) ?? []).length, 5, 'own batches and Discover batches count smaller copies')
})

test('Copy photo (original) uses the download link too, and says so when Flickr held the original back', () => {
  const s = src('src/main/share.ts')
  assert.match(s, /originalDownloadUrl\(size\)/)
  assert.match(s, /'smaller'/)
  assert.match(src('src/renderer/components/PhotoDetail.tsx'), /Flickr held back the original/)
  assert.match(src('src/main/index.ts'), /r === 'smaller'/)
})

// Originals of friends, family and private photos need a flickr.com sign-in, kept in a window and session of its own
import { isFlickrWebUrl, isSignInPage, isRedirectRefusal } from '../src/main/flickrWeb'

test('the flickr.com sign-in window stays on Flickr\'s own pages', () => {
  assert.ok(isFlickrWebUrl('https://identity.flickr.com/login'))
  assert.ok(isFlickrWebUrl('https://www.flickr.com/photo_download.gne?id=1&secret=a&size=o'))
  assert.ok(isFlickrWebUrl('https://live.staticflickr.com/1/2_3_o.jpg'))
  assert.ok(!isFlickrWebUrl('http://www.flickr.com/'), 'https only')
  assert.ok(!isFlickrWebUrl('https://flickr.com.example.net/'), 'a look-alike address is not Flickr')
  assert.ok(!isFlickrWebUrl('https://example.com/?flickr.com'))
})

test('Flickr\'s sign-in pages are told apart from being signed in', () => {
  assert.ok(isSignInPage('https://identity.flickr.com/login'))
  assert.ok(isSignInPage('https://www.flickr.com/signin/?redir=%2Faccount%2F'))
  assert.ok(!isSignInPage('https://www.flickr.com/account/'))
  assert.ok(!isSignInPage('https://www.flickr.com/photos/me/'))
})

test('originals use the flickr.com sign-in; signing out of the app forgets it too', () => {
  assert.match(src('src/main/downloader.ts'), /fetchOriginal\(link, \{ signal, pause \}\)/)
  assert.match(src('src/main/share.ts'), /fetchOriginal\(link, \{ signal, attempts: 2 \}\)/)
  const w = src('src/main/flickrWeb.ts')
  assert.match(w, /partition: WEB_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false/, 'the sign-in window has no access to the app')
  assert.match(w, /will-navigate', \(e, url\) => \{ if \(!isFlickrWebUrl\(url\)\) e\.preventDefault\(\)/)
  const i = src('src/main/index.ts')
  const end = i.slice(i.indexOf('async function endAccountSession'), i.indexOf('async function endAccountSession') + 700)
  assert.match(end, /webSignOut\(\)/, 'a sign-out of the app clears the flickr.com sign-in')
  assert.match(src('src/renderer/components/FlickrAccessSettings.tsx'), /Sign in to flickr\.com…/)
})

test('signed out is told apart from offline: Electron reports Flickr\'s move to the sign-in page as "Redirect was cancelled"', () => {
  assert.ok(isRedirectRefusal(new Error('Redirect was cancelled')))
  assert.ok(!isRedirectRefusal(new Error('net::ERR_INTERNET_DISCONNECTED')), 'offline is not signed out')
  assert.ok(!isRedirectRefusal(new Error('The operation was aborted due to timeout')))
})

test('no test-only switch is left in the app: the debug port, and the flickr.com sign-in kept where it lasts', () => {
  assert.doesNotMatch(src('src/main/index.ts'), /remote-debugging-port|TEMP-DEBUG/)
  assert.match(src('src/main/flickrWeb.ts'), /export const WEB_PARTITION = 'persist:flickr-web'/)
})
