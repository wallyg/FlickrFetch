import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, writeBatchLog, getBatchLog } from '../src/main/database'

// #473: a canceled download looked finished in Download history, videos left out by the Videos choice weren't mentioned, and the same thing
// was "2 errors" on the pill but "2 failed" on the details.

test.before(() => { openDatabase('history473@N00') })

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')
const base = { createdAt: Date.now(), source: 'Test with videos', sourceType: 'album' as const, total: 5, downloaded: 2, skippedCollision: 0, failed: 0 }

test('a canceled entry keeps how many were not tried; a finished one has nothing there', () => {
  writeBatchLog({ ...base, status: 'cancelled', notTried: 3 })
  writeBatchLog({ ...base, createdAt: base.createdAt + 1, status: 'complete', downloaded: 5 })
  const [done, canceled] = getBatchLog()
  assert.equal(canceled.notTried, 3)
  assert.equal(done.notTried, undefined)
})

test('the videos left out, and why, come back with the entry', () => {
  writeBatchLog({ ...base, createdAt: base.createdAt + 2, status: 'complete', videosLeft: 2, videosHow: 'skipped' })
  writeBatchLog({ ...base, createdAt: base.createdAt + 3, status: 'complete', videosLeft: 1, videosHow: 'separately' })
  const [sep, skip] = getBatchLog()
  assert.deepEqual([skip.videosLeft, skip.videosHow], [2, 'skipped'])
  assert.deepEqual([sep.videosLeft, sep.videosHow], [1, 'separately'])
})

test('entries from before 3.28 read back with nothing new filled in', () => {
  writeBatchLog({ ...base, createdAt: base.createdAt + 4, status: 'complete' })
  const [old] = getBatchLog()
  assert.equal(old.videosLeft, undefined)
  assert.equal(old.videosHow, undefined)
  assert.equal(old.notTried, undefined)
})

// Guard (class of bug): every canceled entry records how many weren't tried, in every kind of download
test('every canceled history entry records notTried', () => {
  const main = src('src/main/index.ts')
  const canceled = main.split('\n').filter(l => l.includes('writeBatchLog(') && l.includes("status: 'cancelled'"))
  assert.ok(canceled.length >= 10)
  for (const l of canceled) assert.match(l, /status: 'cancelled', notTried: total - i/, l.trim().slice(0, 120))
})

test('album, photostream and selected downloads note the videos left out; the screen sends the Videos choice', () => {
  const main = src('src/main/index.ts')
  const entries = main.split('\n').filter(l => /writeBatchLog\(\{ .*sourceType: '(album|selected|photostream)'/.test(l))
  assert.equal(entries.length, 9)
  for (const l of entries) assert.match(l, /writeBatchLog\(\{ \.\.\.vidNote\(\), /)   // read when the download ends (3.28 fix pass)
  assert.match(main, /if \(how !== 'skipped' && how !== 'separately'\) return undefined/, 'what the window sends is checked')
  const page = src('src/renderer/pages/MainPage.tsx')
  assert.match(page, /smartMode, zipMode, videosNote\)/)
  assert.match(page, /videosApart \? \{ how: choices\.videos === 'skip' \? 'skipped' : 'separately' \} : undefined\)/)
  assert.match(page, /startSelectedBatch\(go, batchTitle\(go\.length\), track, zip, folderName, videosNote\)/)
})

test('the history row says canceled with the count, names the videos left out, and uses "failed"', () => {
  const panel = src('src/renderer/components/HistoryPanel.tsx')
  assert.match(panel, /entry\.notTried \? `— Canceled · \$\{entry\.notTried\} not tried` : '— Canceled'/)
  assert.match(panel, /\{videoParts\(entry\)\.map\(part => \(/)   // worded as on the bar (3.28 fix pass, #473)
  assert.match(panel, /tip=\{part\.endsWith\('skipped'\) \? 'You chose Skip for videos in Confirm download/, 'the pill says why on hover')
  assert.match(panel, /\{entry\.failed\} failed<\/>/)
  assert.ok(!/'errors'/.test(panel), 'no more "errors"')
})
