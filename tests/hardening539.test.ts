import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { notePicked, pathAllowed, folderChosen, forgetPicked } from '../src/main/pickedPaths'
import { decode } from '../src/main/followers'
import { stayOnFlickr } from '../src/main/downloader'

// #539: small hardening before 4.0, from the security scans
const read = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('every app window writes sandbox: true out (main, splash, video saver)', () => {
  const index = read('src/main/index.ts')
  assert.match(index, /webPreferences: \{ nodeIntegration: false, contextIsolation: true, sandbox: true \}/, 'splash window')
  assert.match(index, /nodeIntegration: false,\s*contextIsolation: true,\s*sandbox: true/, 'main window')
  assert.match(read('src/main/videoSaver.ts'), /contextIsolation: true, nodeIntegration: false, sandbox: true \}/, 'video-saver window')
  const windows = (index.match(/new BrowserWindow\(/g) ?? []).length
  const sandboxed = (index.match(/sandbox: true/g) ?? []).length
  assert.ok(sandboxed >= windows, `index.ts opens ${windows} windows but writes sandbox: true ${sandboxed} times`)
})

test('the page plays video only from Flickr', () => {
  const html = read('src/renderer/index.html')
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? ''
  const media = /media-src ([^;]+);/.exec(policy)?.[1] ?? ''
  assert.equal(media.trim(), "'self' blob: https://*.staticflickr.com https://*.flickr.com")
})

test('photo and video downloads never follow a move off Flickr', () => {
  assert.doesNotThrow(() => stayOnFlickr({ hostname: 'live.staticflickr.com' }), "Flickr's video links land here")
  assert.doesNotThrow(() => stayOnFlickr({ hostname: 'www.flickr.com' }))
  assert.throws(() => stayOnFlickr({ hostname: 'example.com' }))
  assert.throws(() => stayOnFlickr({ hostname: 'staticflickr.com.example.net' }))
  const dl = read('src/main/downloader.ts')
  assert.match(dl, /^\s*beforeRedirect: stayOnFlickr$/m, 'videos too, not only photos')
  assert.doesNotMatch(dl, /chosen\.media === 'photo' \? \{ beforeRedirect/)
  assert.match(read('src/main/videoDetails.ts'), /maxRedirects: 6, validateStatus: \(\) => true, beforeRedirect: onlyFlickr/)
})

test('a follower name shows exactly as written: &amp; is decoded last', () => {
  assert.equal(decode('Tom &amp;lt;3 Jerry'), 'Tom &lt;3 Jerry')
  assert.equal(decode('Fish &amp; Chips'), 'Fish & Chips')
  assert.equal(decode('&lt;b&gt; &quot;x&quot; &#39;y&#39;'), '<b> "x" \'y\'')
})

test('a path from the page is honored only inside the download folder or a dialog choice', () => {
  forgetPicked()
  const dl = '/Users/me/Pictures/FlickrFetch'
  assert.ok(pathAllowed(`${dl}/Albums/Trip`, dl))
  assert.ok(pathAllowed(dl, dl))
  assert.ok(!pathAllowed('/Users/me/Pictures/FlickrFetchOther/x.jpg', dl), 'a sibling folder with the same start')
  assert.ok(!pathAllowed(`${dl}/../../Library/Keychains`, dl), 'climbing out with ..')
  assert.ok(!pathAllowed('/etc/passwd', dl))
  assert.ok(!pathAllowed('relative/path', dl))
  assert.ok(!pathAllowed(42, dl))
  assert.ok(!pathAllowed('/Users/me/Downloads/list.csv', dl))
  notePicked('/Users/me/Downloads/list.csv')
  assert.ok(pathAllowed('/Users/me/Downloads/list.csv', dl), 'a file saved from a Save dialog')
  assert.ok(!pathAllowed('/Users/me/Downloads/other.csv', dl))
  notePicked('/Volumes/Backup/Exports')
  assert.ok(pathAllowed('/Volumes/Backup/Exports/FlickrFetch library 2026-12-15', dl), 'inside a folder chosen in a dialog')
  forgetPicked()
})

test('the download folder changes only to a folder chosen in the folder dialog', () => {
  forgetPicked()
  const now = '/Users/me/Pictures/FlickrFetch'
  assert.ok(folderChosen(now, now), 'unchanged')
  assert.ok(!folderChosen('/tmp/elsewhere', now))
  notePicked('/Volumes/Photos/Flickr')
  assert.ok(folderChosen('/Volumes/Photos/Flickr', now))
  assert.ok(!folderChosen('/Volumes/Photos/Flickr/sub', now), 'only the folder itself')
  forgetPicked()
  const index = read('src/main/index.ts')
  assert.match(index, /if \(!folderChosen\(next\.downloadFolder, now\.downloadFolder\)\) next\.downloadFolder = now\.downloadFolder/)
  assert.match(index, /return canceled \? null : notePicked\(filePaths\[0\]\)/)
  assert.match(index, /'shell:showInFinder'[\s\S]{0,120}if \(!pathAllowed\(filePath, loadSettings\(\)\.downloadFolder\)\) return/)
  assert.equal((index.match(/if \(!pathAllowed\(targetFolder, loadSettings\(\)\.downloadFolder\)\) return/g) ?? []).length, 2, 'both Try again routes')
  for (const f of ['src/main/csv.ts', 'src/main/share.ts', 'src/main/dashboardPdf.ts', 'src/main/downloader.ts', 'src/main/libraryExport.ts']) assert.match(read(f), /notePicked\(/, `${f} notes its dialog's choice`)
})

test('only the tests ever let a download follow a move to their pretend Flickr', () => {
  const { readdirSync } = require('node:fs') as typeof import('node:fs')
  const callers = readdirSync(join(process.cwd(), 'src/main')).filter(f => f.endsWith('.ts') && f !== 'downloader.ts' && /allowTestRedirects\(/.test(read(`src/main/${f}`)))
  assert.deepEqual(callers, [])
  assert.equal((read('src/main/downloader.ts').match(/allowTestRedirects\(/g) ?? []).length, 1, 'declared, never called')
})

test('code review: a link inside an allowed folder that points elsewhere is refused, and the app\'s own batch folders stay allowed', () => {
  const { mkdtempSync, mkdirSync, symlinkSync, rmSync } = require('node:fs') as typeof import('node:fs')
  const { tmpdir } = require('node:os') as typeof import('node:os')
  forgetPicked()
  const root = mkdtempSync(join(tmpdir(), 'ff-paths-'))
  try {
    const dl = join(root, 'Pictures', 'FlickrFetch'), outside = join(root, 'Elsewhere')
    mkdirSync(dl, { recursive: true }); mkdirSync(outside)
    symlinkSync(outside, join(dl, 'sneaky'))
    assert.ok(!pathAllowed(join(dl, 'sneaky'), dl), 'the link itself')
    assert.ok(!pathAllowed(join(dl, 'sneaky', 'new folder'), dl), 'a folder that would be made through the link')
    assert.ok(pathAllowed(join(dl, 'Albums', 'Not made yet'), dl), 'a real folder Try again will make')
  } finally { rmSync(root, { recursive: true, force: true }); forgetPicked() }
  const index = read('src/main/index.ts')
  assert.match(index, /const albumFolder = notePicked\(join\(zipParentDir, safeAlbumTitle\)\)/)
  assert.match(index, /notePicked\(targetFolder\)   \/\/ the app's own folder/)
  assert.equal((index.match(/pauseFolder = notePicked\(targetFolder\)/g) ?? []).length, 2)
})
