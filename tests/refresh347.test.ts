import { answers, asked, replies } from './pretendFlickr'
import test, { before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { openDatabase, getDb } from '../src/main/database'
import { saveToken } from '../src/main/auth'
import { forgetOwnerNsid } from '../src/main/owner'
import { loadSecrets } from '../src/main/secretStore'
import { keptAfter, oncePerPhoto } from '../src/renderer/components/PhotoGridShared'
import { cancelUpdate, followUpAfter, getTagIndexStatus, refreshAfterChange, scanRunning, startTagScan, updateAfterTitles, updateLibrary } from '../src/main/tagIndex'
import { startLeaving, stayHere } from '../src/main/leaving'
import { registerLongEdit } from '../src/main/longEdit'
import { afterProgress, type LibraryUpdate } from '../src/renderer/ui/libraryUpdate'
import { addPhotos, libraryTables } from './helpers'

// Refresh and ⌘R (#748, 3.47): Vera's must-haves, against a pretend Flickr. Everything is made up.

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')
const db = (): NonNullable<ReturnType<typeof getDb>> => getDb()!
const meta = (key: string, value: string): void => { db().prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))
const until = async (what: string, ok: () => boolean): Promise<void> => { for (let i = 0; i < 1000; i++) { if (ok()) return; await sleep(2) } assert.fail(`never happened: ${what}; sent ${JSON.stringify(sent)} asked ${JSON.stringify(asked)}`) }
let sent: string[] = []
const win = (): never => ({ webContents: { send: (c: string, p?: { phase?: string }) => { sent.push(p?.phase ? `${c}:${p.phase}` : c) } } }) as never
const reads = (): number => asked.filter(a => a === 'flickr.photos.recentlyUpdated').length

before(async () => {
  const flip = (t: string): string => t.split('').reverse().join('')
  Object.assign(safeStorage, { isEncryptionAvailable: () => true, encryptString: (t: string) => Buffer.from(flip(t), 'utf-8'), decryptString: (b: Buffer) => flip(b.toString('utf-8')) })
  await loadSecrets([])
  saveToken({ accessToken: 'a', accessTokenSecret: 'b', nsid: '1@N01', username: 'me', realname: 'Me', perms: 'read' }); forgetOwnerNsid()
  replies['flickr.photos.recentlyUpdated'] = () => ({ photos: { pages: 1, total: 0, photo: [] } })
  replies['flickr.people.getPhotos'] = () => ({ photos: { pages: 1, total: 2, photo: [] } })
  replies['flickr.photosets.getList'] = () => ({ photosets: { page: 1, pages: 1, total: 0, photoset: [] } })
  replies['flickr.collections.getTree'] = () => ({ collections: { collection: [] } })
  replies['flickr.tags.getListUserRaw'] = () => ({ who: { tags: { tag: [] } } })
})
let n = 0
beforeEach(() => {
  openDatabase(`refresh${++n}@N00`); libraryTables(db()); getTagIndexStatus()
  addPhotos(db(), [{ id: '1', title: 'Old Mill', taken: '2012-01-01' }, { id: '2', title: 'Pier', taken: '2012-01-02' }])
  db().prepare('UPDATE photo_meta SET has_tags = 1, tags_verified = 1').run()
  for (const [k, v] of [['last_scan_start', '1'], ['scan_id', '1'], ['last_scan_at', '1000'], ['last_full_scan_at', '1000'], ['has_photo_meta', '1'], ['last_sweep_day', new Date().toDateString()]]) meta(k, v)
  sent = []; asked.length = 0; answers.afterMs = 0; followUpAfter.ms = 30; stayHere()
})

test('⌘R held down starts one update, not many', async () => {
  answers.afterMs = 10
  for (let i = 0; i < 30; i++) assert.equal(updateLibrary(win), 'started')
  await until('the end', () => !scanRunning()); await sleep(40)
  assert.equal(reads(), 1); assert.equal(sent.filter(s => s === 'tags:scanProgress:done').length, 1)
})

test('signing out, quitting or restoring: no update starts, by Refresh, by itself or after an edit', async () => {
  startLeaving()
  assert.equal(updateLibrary(win), 'none')
  assert.deepEqual(startTagScan('refresh', win, true), { started: false }); assert.deepEqual(startTagScan('full', win), { started: false })
  await sleep(20); assert.equal(scanRunning(), false); assert.deepEqual(asked, []); assert.deepEqual(sent, [])
  stayHere(); assert.equal(updateLibrary(win), 'started', 'and it works again when nothing came of it'); await until('the end', () => !scanRunning())
  const main = src('src/main/index.ts')
  assert.match(main, /async function leaveAccount\(\): Promise<void> \{\n  lineLeaving\(\)/, 'the first thing a sign-out does')
  assert.match(main, /const quitAfterPause = async \(\): Promise<void> => \{\n  lineLeaving\(\)/)
  assert.match(main, /hold: on => \{ if \(on\) lineLeaving\(\); else lineStays\(\) \}/)
})

test('no library list yet: Refresh starts nothing and shows no error', () => {
  db().prepare("DELETE FROM tag_index_meta WHERE key = 'last_full_scan_at'").run()
  assert.equal(updateLibrary(win), 'none'); assert.equal(scanRunning(), false)
})

test('while titles are being fixed the update waits, says so, and can be canceled; the waiting one is for this account only', async () => {
  let fixing = true; registerLongEdit('titles', () => fixing)
  try {
    assert.equal(updateLibrary(win), 'waiting'); assert.equal(updateLibrary(win), 'waiting'); assert.equal(getTagIndexStatus().updateWaits, true)
    cancelUpdate(); assert.equal(getTagIndexStatus().updateWaits, false)
    assert.equal(updateLibrary(win), 'waiting')
    fixing = false; updateAfterTitles(win); await until('the update', () => reads() === 1 && !scanRunning())
    assert.equal(getTagIndexStatus().updateWaits, false)
    fixing = true; assert.equal(updateLibrary(win), 'waiting'); openDatabase('another@N00'); libraryTables(db())
    assert.equal(getTagIndexStatus().updateWaits, false)
  } finally { registerLongEdit('titles', () => false) }
})

test('Refresh pressed again just after Cancel starts an update once the canceled one has stopped, and an edit doesn’t take its place (code review)', async () => {
  answers.afterMs = 30
  assert.equal(updateLibrary(win), 'started'); cancelUpdate(win); assert.equal(updateLibrary(win), 'started')
  refreshAfterChange(win)
  await until('the canceled one', () => !scanRunning()); assert.ok(!sent.includes('tags:scanProgress:cancelled'), 'the sign goes on')
  answers.afterMs = 0; await sleep(60); await until('the second one', () => sent.includes('tags:scanProgress:done') && !scanRunning())
  assert.ok(Number((db().prepare("SELECT value FROM tag_index_meta WHERE key = 'last_whole_at'").get() as { value: string }).value) > 1000, 'the whole one')
})

test('the same during the quiet check for deleted photos: the sign never stays on Updating for nothing (code review)', async () => {
  meta('last_sweep_day', 'yesterday'); answers.afterMs = 40; updateLibrary(win); await until('the check', () => sent.includes('tags:scanProgress:done') && scanRunning() && !getTagIndexStatus().scanning)
  const before = reads()
  assert.equal(updateLibrary(win), 'started'); cancelUpdate(win); assert.equal(updateLibrary(win), 'started')
  answers.afterMs = 0; await until('the check has stopped', () => !scanRunning()); await sleep(60); await until('the update', () => reads() > before && !scanRunning())
})

test('Rebuild pressed during an update starts when that has ended, and Cancel before then takes it off the screen (code review)', async () => {
  answers.afterMs = 30; updateLibrary(win); assert.deepEqual(startTagScan('full', win), { started: true })
  cancelUpdate(win); assert.ok(sent.includes('tags:scanProgress:cancelled')); answers.afterMs = 0; await until('the end', () => !scanRunning())
  asked.length = 0; await sleep(60); assert.equal(asked.length, 0, 'a canceled Rebuild never starts')
  answers.afterMs = 30; updateLibrary(win); assert.deepEqual(startTagScan('full', win), { started: true })
  await until('the update', () => !scanRunning()); await sleep(60); await until('the Rebuild', () => !!getTagIndexStatus().rebuilding || sent.filter(x => x === 'tags:scanProgress:done').length > 1 || asked.includes('flickr.people.getPhotos'))
  cancelUpdate(win); await until('its end', () => !scanRunning()); await sleep(60)
})

test('a Refresh with more photos than it reads again loses none where the two lists meet (code review)', () => {
  const p = (from: number, to: number): { id: string }[] => Array.from({ length: to - from }, (_, i) => ({ id: String(from + i) }))
  const all = (again: { id: string }[], place: number, before = p(0, 25)): string[] => oncePerPhoto(again, keptAfter(before, again, place)).map(x => x.id)
  assert.deepEqual(all([...p(100, 103), ...p(0, 17)], 20), [...p(100, 103), ...p(0, 25)].map(x => x.id), 'three new uploads')
  assert.deepEqual(all(p(0, 20), 20), p(0, 25).map(x => x.id), 'nothing new')
  assert.deepEqual(all(p(100, 120), 20), [...p(100, 120), ...p(0, 25)].map(x => x.id), 'all of them new')
  assert.deepEqual(keptAfter([], p(0, 5), 20), [])
  assert.match(src('src/renderer/components/PhotoGrid.tsx'), /keptAfter\(before, \[first, \.\.\.rest\]/)
})

test('Esc and ⌘A belong to a photo open over the ones selected, such as one found by its ID (code review)', () => {
  assert.match(src('src/renderer/pages/MainPage.tsx'), /if \(e\.defaultPrevented \|\| document\.querySelector\('\[data-dialog\]'\) \|\| viewerOnScreen\(\)\) return/)
})

test('the sign starts empty for the next person, a Rebuild that waits for titles says so, and a restore waits for an update about to start (Vera, 3.47)', () => {
  assert.match(src('src/renderer/App.tsx'), /forgetLibraryUpdate\(\)\n    forgetOverview\(\)/)
  assert.match(src('src/renderer/ui/libraryUpdate.ts'), /p\.mode === 'full' && p\.phase === 'done'\) void [^\n]*s\.updateWaits\) set\(\{ \.\.\.NONE, state: 'waiting' \}\)/)
  assert.match(src('src/main/index.ts'), /if \(scanAhead\(\)\) return 'Your library list is being updated/)
})

test('the daily update counts from the last whole one, not from the short ones after each edit', async () => {
  startTagScan('refresh', win, true, true); await until('the short one', () => !scanRunning())
  const at = (k: string): number => Number((db().prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? 0)
  assert.ok(at('last_scan_at') > 1000); assert.equal(at('last_whole_at'), 0)
  updateLibrary(win); await until('the whole one', () => !scanRunning()); assert.ok(at('last_whole_at') > 1000)
  assert.match(src('src/main/tagIndex.ts'), /const last = metaNumber\(db, 'last_whole_at'\)/)
})

test('the sign: only an update that was asked for shows, a quiet one ends without a word, and a failure stays', () => {
  const p = (phase: string, mode = 'refresh', error?: string): never => ({ mode, phase, page: 1, pages: 2, photos: 0, total: 0, error }) as never
  const none: LibraryUpdate = { state: 'none', progress: null, error: '', status: null }
  assert.equal(afterProgress(none, p('done')).state, 'none')
  const going = afterProgress(none, p('scanning')); assert.equal(going.state, 'updating')
  assert.equal(afterProgress(going, p('done')).state, 'done'); assert.equal(afterProgress(going, p('cancelled')).state, 'none')
  assert.equal(afterProgress(going, p('error', 'refresh', 'x')).state, 'failed')
  assert.equal(afterProgress({ ...none, state: 'waiting' }, p('done')).state, 'waiting', 'the quiet one after an edit is not the one that waits')
  assert.equal(afterProgress(going, p('scanning', 'full')).state, 'none', 'a Rebuild has its own card')
})

test('the View menu: ⌘R is Refresh in the main window only, Reload Window has no shortcut, and no developer tools in the released app', () => {
  const main = src('src/main/index.ts')
  assert.doesNotMatch(main, /role: '(?:viewMenu|reload|forceReload)'/)
  assert.match(main, /label: 'Refresh', accelerator: 'CmdOrCtrl\+R', click: \(_item, win\) => \{ if \(mainWindow && win === mainWindow && !isLeaving\(\)\)/)
  assert.match(main, /\{ label: 'Reload Window', click:/); assert.match(main, /app\.isPackaged \? \[\] : \[\{ role: 'toggleDevTools'/)
})

test('⌘R leaves the screen alone while a box is open or photos are selected, and the photos load again in place', () => {
  const page = src('src/renderer/pages/MainPage.tsx'), grid = src('src/renderer/components/PhotoGrid.tsx')
  assert.match(page, /void updateLibrary\(\)\n    if \(document\.querySelector\('\[data-dialog\]'\)\) return/)
  assert.match(page, /holdRefresh=\{appMode !== 'you' \|\| view !== 'photostream' \|\| photostreamSel\.ids\.size > 0\}/)
  assert.doesNotMatch(page, /<PhotoGrid\s+key=/, 'the grid is never made anew: that lost the search, the filters and the place')
  assert.match(grid, /if \(!stale\.current \|\| holdRefresh \|\| loading \|\| refreshing\) return/)
  assert.match(page, /getPhotos\(photostreamPageInfo\.page \+ 1, photostreamSort, photostreamSearch\)/, 'the photo page goes on through the same search')
})
