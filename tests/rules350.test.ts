import './helpers'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseSizes } from '../src/main/flickr'
import { webAgent } from '../src/main/flickrWeb'
import { endLog, endProgress, leftToTry, runPlan, type Plan, type RunEnv, type RunPhoto } from '../src/main/downloadRun'
import { endedNote, endedSummary } from '../src/shared/batchSummary'
import { apiSizes, downloadsOff, FLICKR_NOTICE, FOLLOWERS_ON, largestPhoto, noDownloadLine } from '../src/shared/flickrRules'
import { describeSize, pickSize } from '../src/main/downloader'
import { originalDownloadUrl } from '../src/main/originals'
import { scopeMayHavePrivate } from '../src/main/originalsGate'
import { memoryDb } from './helpers'
import type { PhotoInfo, PhotoSize } from '../src/shared/types'
import { othersOnly } from '../src/main/downloadRetry'

// 3.50: the clear gaps in following Flickr's rules (#632).
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
const files = (dir: string): string[] => readdirSync(join(process.cwd(), dir)).flatMap(n => { const f = `${dir}/${n}`; return statSync(join(process.cwd(), f)).isDirectory() ? files(f) : /\.tsx?$/.test(n) ? [f] : [] })

const size = { label: 'Large', width: '1024', height: '683', source: 'https://live.staticflickr.com/1_b.jpg', media: 'photo' }
const flickrSays = (candownload?: unknown): ReturnType<typeof parseSizes> => parseSizes({ sizes: { size: [size], ...(candownload === undefined ? {} : { candownload }) } })

test('only a plain 0 from Flickr turns a download off, and never for your own photo', () => {
  for (const no of [0, '0']) assert.equal(downloadsOff(flickrSays(no), 'them', 'me'), true)
  for (const yes of [1, '1', undefined, null, '', 'no']) assert.equal(downloadsOff(flickrSays(yes), 'them', 'me'), false, String(yes))
  assert.equal(downloadsOff(flickrSays(0), 'me', 'me'), false, 'your own')
  assert.equal(downloadsOff(flickrSays(0), undefined, 'me'), true, 'whose it is isn’t known: not taken for yours')
  assert.equal(downloadsOff([], 'them', 'me'), false)
  assert.deepEqual(flickrSays(1)[0], { label: 'Large', width: 1024, height: 683, source: size.source, media: 'photo' }, 'nothing extra on an ordinary photo')
})

const photo = (id: string): RunPhoto => ({ id, title: `Photo ${id}` })
const plan: Plan = { label: 'Harbor', source: 'Harbor', sourceType: 'discover', folder: '/f', photos: ['1', '2', '3', '4'].map(photo), listed: 4, others: true, track: true, size: 'original' }
const env = (off: string[], mine: string[] = []): RunEnv & { saved: string[] } => {
  const saved: string[] = []
  return {
    saved, signal: new AbortController().signal, me: 'me', wait: async () => {}, answered: () => {}, again: () => false,
    why: async (_e, p) => ({ gone: false, photo: { id: p.id, title: p.title } }),
    look: async id => [flickrSays(off.includes(id) ? 0 : 1), { id, ownerNsid: mine.includes(id) ? 'me' : 'them' } as PhotoInfo],
    name: p => p.title, save: async (_s, name, folder) => { saved.push(name); return { status: 'downloaded', filePath: `${folder}/${name}.jpg`, size: { label: 'Original', width: 1, height: 1, limited: false } } },
    recordMine: () => {}, recordTheirs: () => {}, together: work => work(), send: () => {}, tempFolder: () => '/t', dropTemp: () => {},
    askZipPlace: async s => s, askLostZip: async () => 'discard', writeZip: async () => {}, problem: () => 'x',
  }
}

test('a photo Flickr doesn’t allow downloading is left out, counted apart, and is not a failure', async () => {
  const e = env(['2', '4'], ['4']), end = await runPlan(plan, e)
  assert.deepEqual(e.saved, ['Photo 1', 'Photo 3', 'Photo 4'], 'your own (4) still downloads')
  assert.deepEqual([end.how, end.at, end.saved, end.off, end.failed.length], ['done', 4, 3, 1, 0])
  assert.deepEqual(leftToTry(end), [])
  assert.equal(endedSummary(endProgress(plan, end)), '3 saved · 1 left out: Flickr doesn’t allow downloading it')
  assert.equal(endedNote(plan, end), 'Harbor: 3 photos saved, 1 not allowed by Flickr')
  const line = endLog(plan, end)
  assert.deepEqual([line.status, line.downloaded, line.unavailable, line.failed], ['partial', 3, 1, 0], 'the history adds up')
  const none = await runPlan(plan, env(['1', '2', '3', '4']))
  assert.equal(endedSummary(endProgress(plan, none)), '0 saved · 4 left out: Flickr doesn’t allow downloading them')
})

test('the photo’s page says why instead of offering a download that can’t work, and copying follows it', () => {
  assert.equal(noDownloadLine('video'), 'Flickr doesn’t allow downloading this video. Its owner may have turned downloads off.')
  const p = read('src/renderer/components/PhotoDetail.tsx')
  assert.match(p, /downloadState === 'idle' && !noDownload && \(\s*<button style=\{styles\.downloadBtn\}/)
  assert.match(p, /photo\.media !== 'video' && !noDownload \? \[/)
  assert.match(p, /if \(off\) noteDownload\(true\)/)   // pressed before the details arrived
  const main = read('src/main/index.ts')
  assert.equal((main.match(/if \(downloadsOff\([^\n]*return \{ filePath: null, noDownload: true \}/g) ?? []).length, 2, 'both single downloads ask')
  assert.match(read('src/main/share.ts'), /downloadsOff\(sizes/)
})

test('Flickr’s notice is on About, the sign-in page and Discover, from one place', () => {
  assert.equal(FLICKR_NOTICE, 'This product uses the Flickr API but is not endorsed or certified by SmugMug, Inc.')
  for (const f of ['components/AboutModal.tsx', 'pages/LoginPage.tsx', 'pages/DiscoverPage.tsx']) assert.match(read(`src/renderer/${f}`), /\{FLICKR_NOTICE\}/, f)
  for (const f of files('src').filter(f => !f.endsWith('flickrRules.ts') && !f.endsWith('changelog.ts'))) assert.ok(!read(f).includes('not endorsed'), `${f} has its own copy`)
})

test('while followers are off, the main process never reads the page and no screen mentions it', () => {
  assert.equal(FOLLOWERS_ON, false)
  const main = read('src/main/index.ts')
  for (const call of ['discover:followers', 'discover:followersMutual']) assert.match(main, new RegExp(`handle\\('${call}'[^\\n]*\\n  if \\(!FOLLOWERS_ON\\) return \\{ ok: false, reason: 'off' \\}`))
  const people = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(people, /if \(!FOLLOWERS_ON\) return\n    window\.flickrAPI\.discoverFollowersMutual/)
  assert.match(people, /useState<[^\n]*>\(FOLLOWERS_ON \? null : \{ ok: false, reason: 'off' \}\)/, 'or “Counting…” would never end')
  assert.match(people, /onFlickrWebSignedOut\(\(\) => \{\n    if \(!FOLLOWERS_ON\) return/)
  assert.match(people, /mutual\?\.ok === false && mutual\.reason !== 'off'/)
  const settings = read('src/renderer/components/FlickrAccessSettings.tsx')
  for (const l of settings.split('\n').filter(l => /who follows you/.test(l))) assert.match(l, /FOLLOWERS_ON &&/)
})

test('Flickr’s two dots aren’t used as decoration, and the sign-in window says it is FlickrFetch', () => {
  for (const f of files('src/renderer')) assert.ok(!/●<\/span><span[^>]*>●|dotPink/.test(read(f)), f)
  const agent = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) flickr-fetch/3.49.0 Chrome/140.0.0.0 Electron/45.8.3 Safari/537.36'
  assert.equal(webAgent(agent, '3.50.0'), 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 FlickrFetch/3.50.0')
})

test('every place that says who the app talks to names OpenStreetMap, and says how close the map can look', () => {
  assert.match(read('src/renderer/components/AboutModal.tsx'), /if you turn on the street map, to OpenStreetMap for map images/)
  for (const f of ['src/renderer/components/MapPanel.tsx', 'src/renderer/components/SettingsModal.tsx', 'README.md']) assert.match(read(f), /sometimes to within a block/, f)
})

test('hover and spoken text never shows a character code: JSX attributes don’t read \\u2019', () => {
  for (const f of files('src/renderer')) assert.doesNotMatch(read(f), /\s(?:title|aria-label|placeholder|alt|label)="[^"]*\\u[0-9a-fA-F]{4}/, f)
})

test('red means something failed: photos left out are amber, and the sentence keeps the keyboard’s place', () => {
  const bar = read('src/renderer/components/DownloadQueueBar.tsx')
  assert.match(bar, /bFailed > 0 && bDownloaded === 0 \? styles\.dotFailed/)
  assert.match(bar, /isDone && failed > 0 && downloaded === 0\) \? styles\.dotFailed/)
  const photo = read('src/renderer/components/PhotoDetail.tsx')
  assert.match(photo, /role="status">\{noDownload \? noDownloadLine\(photo\.media\) : ''\}/, 'the status line is always there')
  assert.match(photo, /downloadAreaRef\.current\?\.contains\(document\.activeElement\)/)
})

test('the sign-in page scrolls in a small window', () => {
  const page = read('src/renderer/pages/LoginPage.tsx')
  assert.match(page, /height: '100vh',\s+overflowY: 'auto'/)
  assert.match(page, /margin: 'auto'/)
})

const listed = (label: string, width: number, height: number, tail: string): PhotoSize => ({ label, width, height, source: `https://live.staticflickr.com/65535/5550001111_ff00ff00ff${tail}`, media: 'photo' })
const offered = [listed('Large', 1024, 683, '_b.jpg'), listed('Large 2048', 2048, 1365, '_k.jpg'), listed('X-Large 6K', 6144, 4096, '_6k.jpg')]
const plain = listed('Original', 6240, 4160, '_o.jpg'), keyed = listed('Original', 6240, 4160, '_o.jpg?s=abc')

test('someone else’s photo is saved at the largest size the API gives, never through the link on flickr.com', () => {
  const theirs = apiSizes([...offered, plain], 'them', 'me')
  assert.equal(pickSize(theirs, 'original')?.label, 'X-Large 6K')
  assert.equal(pickSize(apiSizes([...offered, plain], undefined, 'me'), 'original')?.label, 'X-Large 6K', 'whose it is isn’t known: not taken for yours')
  for (const size of ['original', 'xlarge', 'large', 'medium', 'small', 'square'] as const) assert.equal(originalDownloadUrl(pickSize(theirs, size)!), null, size)
  assert.equal(pickSize(apiSizes([...offered, keyed], 'them', 'me'), 'original')?.label, 'Original', 'a real original from the API is used, whoever’s photo it is')
  assert.equal(pickSize(apiSizes([...offered, plain], 'me', 'me'), 'original')?.label, 'Original', 'your own is untouched')
  assert.equal(pickSize(apiSizes([plain], 'them', 'me'), 'original'), undefined, 'nothing else on offer: left out, not asked for')
})

test('with no original on offer, the largest size is saved, not the 2048 one', () => {
  assert.deepEqual(describeSize(offered, 'original'), { label: 'X-Large 6K', width: 6144, height: 4096, limited: true })
  assert.equal(largestPhoto([offered[2], offered[0]])?.label, 'X-Large 6K', 'whatever order Flickr lists them in')
  assert.equal(pickSize(offered, 'xlarge')?.label, 'Large 2048', 'a chosen size stays that size')
})

test('a Discover download hands the saver only sizes the API gives', async () => {
  const e = env([], ['4']), seen: string[][] = []
  e.look = async id => [[...offered, plain], { id, ownerNsid: id === '4' ? 'me' : 'them' } as PhotoInfo]
  const save = e.save
  e.save = async (sizes, ...rest) => { seen.push(sizes.map(s => s.label)); return save(sizes, ...rest) }
  await runPlan(plan, e)
  assert.deepEqual(seen.map(l => l.includes('Original')), [false, false, false, true])
})

test('every way to save or copy asks for the API’s sizes first', () => {
  const main = read('src/main/index.ts')
  assert.match(main, /downloadPhoto\(apiSizes\(sizes, photoInfo\.ownerNsid/)
  assert.match(main, /const sizes = apiSizes\(listed, photoInfo\.ownerNsid/)
  assert.match(main, /isMine\(info\.ownerNsid, tokenData\.nsid\)\) noteSize/, 'other people’s photos don’t count toward your Saved smaller list')
  assert.match(read('src/main/share.ts'), /pickCopySize\(usable, which\)/)
  assert.match(read('src/main/downloadRun.ts'), /env\.save\(apiSizes\(/)
})

test('the warning about originals leaves out other people’s photos', () => {
  const db = memoryDb(); db.exec('CREATE TABLE IF NOT EXISTS photo_meta (photo_id TEXT PRIMARY KEY, privacy INTEGER NOT NULL DEFAULT 0)')
  db.prepare('INSERT INTO photo_meta (photo_id, privacy) VALUES (?, ?)').run('1', 0); db.prepare('INSERT INTO photo_meta (photo_id, privacy) VALUES (?, ?)').run('2', 4)
  assert.equal(scopeMayHavePrivate(db, { kind: 'discover', ids: ['1', '98', '99'] }), false)
  assert.equal(scopeMayHavePrivate(db, { kind: 'discover', ids: ['2', '99'] }), true, 'your own private photo, picked in Discover')
})

test('Try again on other people’s photos never warns about your own private ones; your own still can', () => {
  assert.equal(othersOnly({ type: 'discover-user', discoverNsid: '2@N02' }, '1@N01'), true)
  assert.equal(othersOnly({ type: 'discover-group' }, '1@N01'), true)
  assert.equal(othersOnly({ type: 'discover-user', discoverNsid: '1@N01' }, '1@N01'), false, 'your own page')
  assert.equal(othersOnly({ type: 'discover-selected' }, '1@N01'), false)
  assert.equal(othersOnly({ type: 'album' }, '1@N01'), false)
  const i = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  const part = (name: string): string => { const at = i.indexOf(`ipcMain.handle('${name}'`); assert.ok(at > 0, name); return i.slice(at, i.indexOf('\n})', at)) }
  assert.match(part('batch:tryAgain'), /othersOnly\(job, loadToken\(\)\?\.nsid\)/)
  assert.match(part('photos:download'), /isMine\(photoInfo\.ownerNsid, tokenData\.nsid\) && !\(await okToDownloadOriginals\(/)
})
test('the Discover note and What’s New say which Download size the largest size goes with', () => {
  for (const f of ['src/renderer/components/DiscoverExplore.tsx', 'src/renderer/data/changelog.ts']) {
    const lines = readFileSync(join(process.cwd(), f), 'utf8').split('\n').filter(l => /largest size Flickr allows/.test(l))
    assert.ok(lines.length > 0, f)
    for (const l of lines) assert.match(l, /Download size (set to|in Settings\. If you choose) Original/, f)
  }
})
