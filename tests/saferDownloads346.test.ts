import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { downloadToFolder, moveIntoPlace } from '../src/main/downloader'
import { freeName, keepOlder, newBook, placeFor, stampOf, type WhoseFile } from '../src/main/savePlace'
import { endLog, endProgress, leftToTry, orStop, runPlan, ZIP_LOST, type Plan, type RunEnv, type RunPhoto } from '../src/main/downloadRun'
import { againLabel, photosFrom, retryOf, RetryShelf, type DownloadJob } from '../src/main/downloadRetry'
import { clearZipFolders, tempZipFolder, writeZip } from '../src/main/zipFile'
import { downloadProblem } from '../src/main/failures'
import { allQuitWords, downloadQuitWords } from '../src/shared/quitDownload'
import { endedSummary, lostZipWords } from '../src/shared/batchSummary'
import type { ConflictBehavior, PhotoInfo, PhotoSize } from '../src/shared/types'

// Safer Downloads (3.46): #350 Overwrite and failures, #769 quitting, #809 a ZIP that isn't saved. Vera's rules 1 to 13.

const dir = (): string => mkdtempSync(join(tmpdir(), 'flickrfetch-safer-'))
/** Stands in for the photo number inside a file and the download records: the files here are "<photo number>:<anything>". */
const whose = (records: Record<string, string> = {}): WhoseFile & { reads: number } => {
  const w = {
    reads: 0,
    inside: async (p: string): Promise<string | null> => { w.reads++; return /^(\d+):/.exec(readFileSync(p, 'latin1'))?.[1] ?? null },
    recorded: (p: string): string | null => records[basename(p)] ?? null,
    namesOf: (id: string): string[] => Object.entries(records).filter(([, v]) => v === id).map(([k]) => k),
  }
  return w
}
const at = (folder: string, photoId: string, behavior: ConflictBehavior, w: WhoseFile = whose(), book = newBook()): ReturnType<typeof placeFor> => placeFor({ folder, name: 'Old Mill', ext: 'jpg', photoId, behavior, book, whose: w })

test('rule 1: Overwrite gives a name up only to an older copy of the same photo', async () => {
  const d = dir()
  writeFileSync(join(d, 'Old Mill.jpg'), '111:one')
  assert.equal((await at(d, '111', 'overwrite'))!.path, join(d, 'Old Mill.jpg'))
  assert.ok((await at(d, '111', 'overwrite'))!.replaces)
  assert.deepEqual(await at(d, '222', 'overwrite'), { path: join(d, 'Old Mill_2.jpg'), replaces: null }, 'a different photo with the same title')
  writeFileSync(join(d, 'Old Mill.jpg'), 'no number inside')
  assert.equal((await at(d, '111', 'overwrite'))!.path, join(d, 'Old Mill_2.jpg'), 'nobody knows whose it is: it stays')
  assert.equal((await at(d, '111', 'overwrite', whose({ 'Old Mill.jpg': '111' })))!.path, join(d, 'Old Mill.jpg'), 'the download record says it is this photo')
  writeFileSync(join(d, 'Old Mill.jpg'), '222:other')
  assert.equal((await at(d, '111', 'overwrite', whose({ 'Old Mill.jpg': '111' })))!.path, join(d, 'Old Mill_2.jpg'), 'the number inside wins over an old record')
})

test('rule 3: downloading again finds the photo\'s own copy, numbered or not, and adds no file', async () => {
  const d = dir()
  writeFileSync(join(d, 'Old Mill.jpg'), '111:a'); writeFileSync(join(d, 'Old Mill_2.jpg'), '222:b'); writeFileSync(join(d, 'Old Mill_3.jpg'), '333:c')
  for (const [id, name] of [['111', 'Old Mill.jpg'], ['222', 'Old Mill_2.jpg'], ['333', 'Old Mill_3.jpg']]) {
    assert.equal(basename((await at(d, id, 'overwrite'))!.path), name)
    assert.equal(await at(d, id, 'skip'), null)
  }
  const gap = dir()   // its copy is number 3 and number 2 was deleted
  writeFileSync(join(gap, 'Old Mill.jpg'), '111:a'); writeFileSync(join(gap, 'Old Mill_3.jpg'), '333:c')
  assert.equal(basename((await at(gap, '333', 'overwrite', whose({ 'Old Mill_3.jpg': '333' })))!.path), 'Old Mill_3.jpg')
})

test('Skip leaves a photo out only when it may be there; a different photo gets a number', async () => {
  const d = dir()
  writeFileSync(join(d, 'Old Mill.jpg'), '111:a')
  assert.equal(await at(d, '111', 'skip'), null)
  assert.equal(basename((await at(d, '222', 'skip'))!.path), 'Old Mill_2.jpg')
  writeFileSync(join(d, 'Old Mill.jpg'), 'from before numbers were saved')
  assert.equal(await at(d, '222', 'skip'), null, 'as before when nobody knows')
  assert.equal(basename((await at(d, '111', 'rename'))!.path), 'Old Mill_2.jpg', 'Add a number never reuses a name')
})

test('each file in the folder is looked into once in a download', async () => {
  const d = dir(), w = whose(), book = newBook()
  for (let i = 1; i <= 30; i++) writeFileSync(join(d, i === 1 ? 'Old Mill.jpg' : `Old Mill_${i}.jpg`), `${i}:x`)
  for (let i = 100; i < 120; i++) await at(d, String(i), 'overwrite', w, book)
  assert.equal(w.reads, 30)
})

test('rule 2: a smaller copy never takes the place of a larger one', () => {
  const m = (width: number, height: number, bytes: number): { size: { width: number; height: number }; bytes: number } => ({ size: { width, height }, bytes })
  const keep = (older: ReturnType<typeof m>, newer: ReturnType<typeof m>, label = 'Large'): boolean => keepOlder({ media: 'photo', label, older, newer })
  assert.equal(keep(m(3000, 2000, 4e6), m(1024, 683, 3e5)), true)
  assert.equal(keep(m(1024, 683, 3e5), m(3000, 2000, 4e6)), false)
  assert.equal(keep(m(3000, 2000, 4e6), m(3000, 2000, 2e6), 'Original'), false, 'an original replaced on Flickr comes down again')
  assert.equal(keep(m(3000, 2000, 4e6), m(3000, 2000, 1e6), 'X-Large 3K'), true, 'the same size, made again by Flickr')
  assert.equal(keepOlder({ media: 'video', label: 'Flickr copy (1080p)', originalSaved: true, older: { size: null, bytes: 10 }, newer: { size: null, bytes: 999 } }), true)
  assert.equal(keepOlder({ media: 'video', label: 'Video Original', originalSaved: true, older: { size: null, bytes: 999 }, newer: { size: null, bytes: 10 } }), false)
})

test('rule 4: a file that turned up during the download is never replaced, in any setting', async () => {
  for (const behavior of ['overwrite', 'rename', 'skip'] as const) {
    const d = dir(), w = whose(), book = newBook(), part = join(d, 'x.part')
    const place = await at(d, '111', behavior, w, book)
    writeFileSync(part, '111:new'); writeFileSync(join(d, 'Old Mill.jpg'), '999:yours')
    const got = await moveIntoPlace({ part, place, again: () => at(d, '111', behavior, w, book), media: 'photo', label: 'Original', photoId: '111', book })
    assert.equal(got.path, join(d, 'Old Mill_2.jpg'))
    assert.equal(readFileSync(join(d, 'Old Mill.jpg'), 'utf8'), '999:yours')
  }
})

// Real downloads from a stand-in Flickr on this computer
function jpeg(width: number, height: number, id: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3]), Buffer.alloc(9), Buffer.from(`#${id}#`), Buffer.alloc(2000, 7), Buffer.from([0xff, 0xd9])])
}
let server: Server, base = ''
test.before(async () => {
  server = createServer((req, res) => {
    const m = /\/(\d+)_(\d+)x(\d+)/.exec(req.url ?? '')!
    const body = jpeg(Number(m[2]), Number(m[3]), m[1])
    res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(body.length) }); res.end(body)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.after(() => { server.close() })
const inJpeg: WhoseFile = { inside: async p => /#(\d+)#/.exec(readFileSync(p, 'latin1'))?.[1] ?? null, recorded: () => null, namesOf: () => [] }
const get = (id: string, folder: string, behavior: ConflictBehavior, book = newBook(), w = 3000, h = 2000): ReturnType<typeof downloadToFolder> => {
  const sizes: PhotoSize[] = [{ label: 'Large', width: w, height: h, source: `${base}/${id}_${w}x${h}_b.jpg`, media: 'photo' }]
  return downloadToFolder(sizes, 'Harbor', folder, undefined, { id } as PhotoInfo, behavior, 'large', undefined, book, { whose: inJpeg })
}

test('two photos with one title, downloaded twice with Overwrite: two files, each its own photo', async () => {
  const d = dir()
  for (let round = 0; round < 2; round++) { const book = newBook(); await get('111', d, 'overwrite', book); await get('222', d, 'overwrite', book) }
  assert.deepEqual(readdirSync(d).sort(), ['Harbor.jpg', 'Harbor_2.jpg'])
  assert.equal(await inJpeg.inside(join(d, 'Harbor.jpg')), '111'); assert.equal(await inJpeg.inside(join(d, 'Harbor_2.jpg')), '222')
})

test('a smaller download leaves the larger file as it was, and says so', async () => {
  const d = dir()
  await get('111', d, 'overwrite')
  const was = stampOf(join(d, 'Harbor.jpg'))
  assert.deepEqual(await get('111', d, 'overwrite', newBook(), 1024, 683), { status: 'skipped', reason: 'larger-kept' })
  assert.equal(stampOf(join(d, 'Harbor.jpg')), was)
  assert.deepEqual(readdirSync(d), ['Harbor.jpg'], 'no half file left')
})

// The loop itself, with everything around it standing in
const photo = (id: string): RunPhoto => ({ id, title: `Photo ${id}`, seq: Number(id) })
const planFor = (more: Partial<Plan> = {}): Plan => ({ label: 'Harbor Walk', source: 'Harbor Walk', sourceType: 'album', folder: '/f', photos: ['1', '2', '3', '4'].map(photo), listed: 4, others: false, track: true, size: 'original', ...more })
function envFor(more: Partial<RunEnv> = {}): RunEnv & { mine: string[]; theirs: string[]; dropped: number; controller: AbortController } {
  const controller = new AbortController()
  const e = {
    controller, signal: controller.signal, me: 'me', mine: [] as string[], theirs: [] as string[], dropped: 0,
    wait: async () => {}, answered: () => {}, again: () => false,
    why: async (_e: unknown, p: RunPhoto) => ({ gone: false, photo: { id: p.id, title: p.title, reason: 'Flickr is busy.' } }),
    look: async (id: string) => [[], { id, ownerNsid: 'me' } as PhotoInfo] as [PhotoSize[], PhotoInfo],
    name: (p: RunPhoto) => p.title,
    save: async (_s: PhotoSize[], name: string, folder: string) => ({ status: 'downloaded' as const, filePath: `${folder}/${name}.jpg`, size: { label: 'Original', width: 1, height: 1, limited: false } }),
    recordMine: (p: RunPhoto) => { e.mine.push(p.id) }, recordTheirs: (p: RunPhoto) => { e.theirs.push(p.id) }, together: (work: () => void) => work(),
    send: () => {}, tempFolder: () => '/temp', dropTemp: () => { e.dropped++ },
    askZipPlace: async (s: string) => s as string | null, askLostZip: async () => 'discard' as 'place' | 'discard', writeZip: async () => {}, problem: downloadProblem,
    ...more,
  }
  return e
}

test('rule 6: someone else\'s photo never joins your own downloads', async () => {
  const env = envFor({ look: async id => [[], { id, ownerNsid: id === '2' ? 'them' : 'me' } as PhotoInfo] })
  await runPlan(planFor(), env)
  assert.deepEqual([env.mine, env.theirs], [['1', '3', '4'], ['2']])
  const others = envFor()
  await runPlan(planFor({ others: true }), others)
  assert.deepEqual([others.mine, others.theirs.length], [[], 4])
})

test('rule 8: a ZIP\'s photos count as downloaded only once the ZIP is saved', async () => {
  const order: string[] = []
  const saved = envFor({ writeZip: async () => { order.push('zip') }, recordMine: p => { order.push(p.id) } })
  const end = await runPlan(planFor({ zipName: 'Harbor Walk' }), saved)
  assert.deepEqual(order, ['zip', '1', '2', '3', '4'])
  assert.equal(end.zip, '/f/Harbor Walk.zip'); assert.equal(saved.dropped, 1)

  const lost = envFor({ askZipPlace: async () => null })
  const plan = planFor({ zipName: 'Harbor Walk' }), gone = await runPlan(plan, lost)
  assert.deepEqual([gone.how, gone.saved, lost.mine], ['zip-lost', 0, []])
  assert.equal(endedSummary(endProgress(plan, gone)), 'ZIP not saved · No photos were kept')
  const line = endLog(plan, gone)
  assert.deepEqual([line.status, line.downloaded, line.problem], ['cancelled', 0, ZIP_LOST])
  assert.deepEqual(leftToTry(gone), [])
})

test('rule 8: canceling the save box can be taken back, and a failed save offers another place', async () => {
  const asked: (string | undefined)[] = []; let boxes = 0, writes = 0
  const env = envFor({
    askZipPlace: async s => (++boxes === 1 ? null : s), askLostZip: async (_n, why) => { asked.push(why); return 'place' },
    writeZip: async () => { if (++writes === 1) throw Object.assign(new Error('ENOSPC: no space, write /Users/x'), { code: 'ENOSPC' }) },
  })
  const end = await runPlan(planFor({ zipName: 'Harbor Walk' }), env)
  assert.equal(end.how, 'done'); assert.equal(env.mine.length, 4)
  assert.deepEqual(asked, [undefined, 'The disk is full. Free up space, or use another disk.'])
})

test('a canceled download says how far it got, and has nothing to try again', async () => {
  const env = envFor(); let n = 0
  env.answered = () => { if (++n === 2) env.controller.abort() }
  const end = await runPlan(planFor(), env)
  assert.deepEqual([end.how, end.at, end.saved, endLog(planFor(), end).notTried], ['canceled', 2, 2, 2])
  assert.deepEqual(leftToTry(end), [])
  const zip = envFor(); zip.answered = () => zip.controller.abort()
  const z = await runPlan(planFor({ zipName: 'Z' }), zip)
  assert.deepEqual([z.saved, zip.mine, zip.dropped], [0, [], 1])
})

test('rule 5: Try again is the first download again, with only the photos that failed', async () => {
  const env = envFor({ look: async id => { if (id === '2' || id === '4') throw new Error('busy'); return [[], { id, ownerNsid: 'me' } as PhotoInfo] } })
  const job: DownloadJob = { id: '7', type: 'album', albumId: '9', albumTitle: 'Harbor Walk', track: false }
  const plan = planFor({ track: false, size: 'large' }), again = retryOf(job, plan, await runPlan(plan, env))!
  assert.deepEqual(again, { type: 'selected', photos: [photo('2'), photo('4')], albumTitle: 'Try again: Harbor Walk', track: false, downloadSize: 'large', targetFolder: '/f' })
  const zipPlan = planFor({ zipName: 'Harbor Walk' }), zip = retryOf(job, zipPlan, await runPlan(zipPlan, env))!
  assert.deepEqual([zip.zipMode, zip.zipName, zip.targetFolder], [true, 'Harbor Walk (2 more)', '/f'])
  const theirs = planFor({ others: true, peopleSource: 'Someone' }), other = retryOf(job, theirs, await runPlan(theirs, env))!
  assert.deepEqual([other.type, other.discoverFolder, other.peopleSource], ['discover-selected', '/f', 'Someone'])
  assert.equal(retryOf(job, plan, await runPlan(plan, envFor())), null, 'nothing failed')
  assert.deepEqual(retryOf(job, null, null), { type: 'album', albumId: '9', albumTitle: 'Harbor Walk', track: false }, 'never started: the same one')
  assert.equal(againLabel(againLabel('X')), 'Try again: X')
})

test('rule 5: one press uses it up, and what the window sends is checked', () => {
  const shelf = new RetryShelf(2), job = { type: 'album' as const, albumTitle: 'A' }
  shelf.put('1', job); shelf.put('2', job); shelf.put('3', job)
  assert.equal(shelf.look('1'), null, 'only the newest are kept')
  assert.equal(shelf.take('3'), job); assert.equal(shelf.take('3'), null)
  assert.equal(shelf.take({ toString: () => '2' }), null)
  assert.deepEqual(photosFrom([{ id: '12', title: 'A', seq: 3 }, { id: '../x', title: 'B' }, null, { id: 5 }, { id: '6', seq: -1 }]), [{ id: '12', title: 'A', seq: 3 }, { id: '6', title: '' }])
  assert.deepEqual(photosFrom('no'), [])
})

test('rule 7: a ZIP takes its name only when every file is in it, and a problem leaves the old one alone', async () => {
  const d = dir(), from = join(d, 'from'), to = join(d, 'Harbor.zip')
  mkdirSync(from); writeFileSync(join(from, 'a.jpg'), 'a'); writeFileSync(join(from, 'b.jpg'), 'b')
  writeFileSync(to, 'the old one')
  const stopped = new AbortController(); stopped.abort()
  await assert.rejects(writeZip(from, to, {}, stopped.signal))
  assert.equal(readFileSync(to, 'utf8'), 'the old one'); assert.equal(existsSync(`${to}.flickrfetch-part`), false)
  assert.equal(freeName(to), join(d, 'Harbor_2.zip'))
  await writeZip(from, to, { source: 'x' })
  const z = readFileSync(to)
  assert.equal(z.subarray(0, 2).toString(), 'PK'); for (const n of ['a.jpg', 'b.jpg', 'manifest.json']) assert.ok(z.includes(n))
  assert.equal(existsSync(`${to}.flickrfetch-part`), false)
})

test('rule 13: folders left by a ZIP are cleared, but not another running app\'s', () => {
  const d = dir(), mine = tempZipFolder(d)
  for (const n of ['ff-zip-123456', 'ff-zip-999999-5', `ff-zip-${process.ppid}-5`, 'ff-zip-notes', 'other']) mkdirSync(join(d, n))
  assert.equal(clearZipFolders(false, d), 0)
  assert.deepEqual(readdirSync(d).sort(), [basename(mine), `ff-zip-${process.ppid}-5`, 'ff-zip-notes', 'other'].sort())
  clearZipFolders(true, d)
  assert.equal(existsSync(mine), false)
})

test('rule 9: why it failed, with no address, sign-in or home folder in it', () => {
  assert.equal(downloadProblem({ response: { status: 429 } }), 'Flickr is busy. Wait a few minutes, then try again.')
  assert.equal(downloadProblem(Object.assign(new Error('getaddrinfo ENOTFOUND api.flickr.com'), { code: 'ENOTFOUND' })), 'Couldn’t reach Flickr. Check your internet connection, then try again.')
  assert.equal(downloadProblem(new Error('Flickr returned an error: Photoset not found')), 'Flickr can’t find this album. It may have been deleted.')
  const t = downloadProblem(new Error('Bad reply from https://api.flickr.com/x?oauth_token=abc123&y=1'))
  assert.ok(!/https?:|abc123/.test(t), t)
})

test('rules 10 and 11: the quit question says what is true', () => {
  const d = { going: true, done: 340, total: 1200, zip: false, records: true, waiting: 0, paused: false }
  assert.equal(downloadQuitWords(d)!.detail, '340 of 1,200 photos are done. Quitting stops the other 860. Photos already saved stay in the folder. To get the rest later, start the download again. When it asks about photos downloaded before, choose Skip those.')
  assert.ok(!/Skip those/.test(downloadQuitWords({ ...d, records: false })!.detail))
  assert.ok(/no photos from this download are kept/.test(downloadQuitWords({ ...d, zip: true })!.detail))
  assert.ok(/2 more downloads are waiting and won’t start/.test(downloadQuitWords({ ...d, waiting: 2 })!.detail))
  assert.equal(downloadQuitWords({ ...d, going: false, waiting: 1 })!.message, 'A download is waiting')
  for (const x of [d, { ...d, paused: true }, { ...d, zip: true, waiting: 1 }, { ...d, total: 0 }]) assert.ok(!/the rest waits/i.test(downloadQuitWords(x)!.detail))
  assert.equal(downloadQuitWords(null), null)
  assert.equal(allQuitWords([null, null]), null)
  assert.ok(allQuitWords([{ message: 'A', detail: 'a.' }, { message: 'B', detail: 'b.' }])!.detail.includes('A. a.\n\nB. b.'))
  assert.ok(lostZipWords(1).detail.includes('The photo is ready, but it isn’t saved until'))
})

// ---- Vera's review of the finished code, 28 Dec ----

test('a note that can\'t be written never makes the list skip a photo, and it is said', async () => {
  const looked: string[] = []
  const env = envFor({ look: async id => { looked.push(id); return [[], { id, ownerNsid: 'me' } as PhotoInfo] } })
  const write = env.recordMine
  env.recordMine = (p, ...rest) => { if (p.id === '2') throw new Error('disk full'); write(p, ...rest) }
  const plan = planFor(), end = await runPlan(plan, env)
  assert.deepEqual([looked, end.saved, end.failed.length, end.unrecorded], [['1', '2', '3', '4'], 4, 0, 1])
  assert.match(endedSummary(endProgress(plan, end)), /4 saved · 1 not marked as downloaded/)
  assert.equal(endLog(plan, end).problem, '1 photo was saved, but FlickrFetch couldn’t mark it as downloaded.')
})

test('a file whose number and record disagree, or that can\'t be read, is never replaced; Skip goes by the record', async () => {
  const d = dir()
  writeFileSync(join(d, 'Old Mill.jpg'), '111:really photo 222')
  const w = whose({ 'Old Mill.jpg': '222' })
  for (const id of ['111', '222']) assert.equal(basename((await at(d, id, 'overwrite', w))!.path), 'Old Mill_2.jpg')
  assert.equal(basename((await at(d, '111', 'skip', w))!.path), 'Old Mill_2.jpg', '111 is saved')
  assert.equal(await at(d, '222', 'skip', w), null)
  const unread = { ...whose({ 'Old Mill.jpg': '111' }), inside: async () => { throw new Error('unreadable') } }
  assert.equal(basename((await at(d, '111', 'overwrite', unread))!.path), 'Old Mill_2.jpg')
})

test('a file changed after it was looked at is looked at again, not replaced on the old answer', async () => {
  const d = dir(), w = whose(), book = newBook(), file = join(d, 'Old Mill.jpg')
  writeFileSync(file, '111:a')
  await at(d, '222', 'overwrite', w, book)
  writeFileSync(file, 'a picture of your own, saved meanwhile')
  assert.equal(basename((await at(d, '111', 'overwrite', w, book))!.path), 'Old Mill_2.jpg')
})

test('Cancel during a ZIP\'s last photo opens no save box', async () => {
  let boxes = 0, n = 0
  const env = envFor({ askZipPlace: async s => { boxes++; return s } })
  env.answered = () => { if (++n === 4) env.controller.abort() }
  const end = await runPlan(planFor({ zipName: 'Z' }), env)
  assert.deepEqual([end.how, end.saved, boxes], ['canceled', 0, 0])
})

test('stopping doesn\'t wait for a slow answer from Flickr, or for an open save box', async () => {
  const never = new Promise<never>(() => {})
  const slow = envFor({ look: () => never })
  setTimeout(() => slow.controller.abort(), 20)
  assert.equal((await runPlan(planFor(), slow)).how, 'canceled')
  const box = envFor({ askZipPlace: () => never })
  setTimeout(() => box.controller.abort(), 20)
  const end = await runPlan(planFor({ zipName: 'Z' }), box)
  assert.deepEqual([end.how, end.saved, box.mine, box.dropped], ['canceled', 0, [], 1])
  assert.equal(await orStop(Promise.resolve(5), new AbortController().signal), 5)
})

test('a drive unplugged partway is said in plain words', () => {
  assert.equal(downloadProblem(Object.assign(new Error("ENOENT: no such file or directory, open '/Volumes/X/a.part'"), { code: 'ENOENT' })), 'The download folder can’t be reached. If it’s on another drive, connect it, then try again.')
})

test('in the bar\'s list, every failed download gives its reason on a line of its own', () => {
  const bar = readFileSync('src/renderer/components/DownloadQueueBar.tsx', 'utf8')
  assert.equal(bar.match(/rror && <span style=\{styles\.batchMeta\}>\{batchErrorText\(/g)?.length, 2, 'the newest and the older ones')
  assert.doesNotMatch(bar, /` · \$\{batchErrorText/)
})

test('Try again: the bar goes by the download that was pressed, never by its name, and stops saying so when the next one starts or ends', () => {
  const page = readFileSync('src/renderer/pages/MainPage.tsx', 'utf8'), bar = readFileSync('src/renderer/components/DownloadQueueBar.tsx', 'utf8')
  assert.match(page, /const sameAgain = [^\n]*triedRef\.current\.has\(prev\.tryAgainId\)/)
  assert.doesNotMatch(page, /prev\.albumTitle === p\.albumTitle/, 'two albums can have the same name')
  assert.match(bar, /const tryingAgain = !!failedOne\?\.tryAgainId && trying === failedOne\.tryAgainId/)
  assert.match(bar, /setTrying\(null\) \}, \[progress\?\.status, progress\?\.completedAt\]\)/)
})

test('a change to the queue shows while the next download is still reading its list', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  for (const where of ['function enqueueBatch', "ipcMain.handle('batch:removeFromQueue'"]) {
    const at = main.indexOf(where)
    assert.match(main.slice(at, main.indexOf('\n}', at)), /else (if \(activeBatchController !== null\) )?tellQueue\(\)/, where)
  }
  assert.match(readFileSync('src/renderer/pages/MainPage.tsx', 'utf8'), /onBatchQueue\(q => setBatchProgress\(prev => \(prev \? \{ \.\.\.prev, \.\.\.q \} : prev\)\)\)/)
})
