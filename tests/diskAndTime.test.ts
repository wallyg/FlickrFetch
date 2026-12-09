import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { fitOf, diskNearlyFull, estimateDownload } from '../src/main/downloadEstimate'
import { noteSpeed, estimateSeconds, speedFrom } from '../src/main/downloadSpeed'
import { spaceWarning, durationText } from '../src/shared/downloadPlaces'
import type { PhotoSize } from '../src/shared/types'

// 3.26, agreed 8 Dec: a smarter disk warning (never a lock), a pause while downloading when under 5 GB is free, and an estimated time.

const GB = 1024 ** 3
const MB = 1024 ** 2

test('300 MB with 19 GB free is fine; a big share of little room is tight; under 5 GB left is nearly full; too big won\'t fit', () => {
  assert.equal(fitOf(300 * MB, 19 * GB), 'yes', 'the case from UAT: a small download when space is under 20 GB')
  assert.equal(fitOf(10 * GB, 19 * GB), 'tight', 'more than a quarter of the free space, leaving under 20 GB')
  assert.equal(fitOf(4 * GB, 19 * GB), 'yes', 'leaves 15 GB, but takes under a quarter')
  assert.equal(fitOf(16 * GB, 20 * GB), 'low', 'would leave 4 GB: the download would pause before the end')
  assert.equal(fitOf(25 * GB, 19 * GB), 'no')
  assert.equal(fitOf(100 * GB, 400 * GB), 'yes', 'plenty left')
  assert.equal(fitOf(null, 19 * GB), 'unknown')
})

test('the warnings say what will happen and never stop the download', () => {
  assert.equal(spaceWarning('yes', 300 * MB, 19 * GB), '')
  assert.equal(spaceWarning('tight', 10 * GB, 19 * GB), 'After this download, about 9 GB would be left free on this disk.')
  assert.equal(spaceWarning('no', 25 * GB, 19 * GB), 'This won\'t fit: about 25 GB to save and 19 GB free on this disk. Free up space, or choose another download folder in Settings. If you go ahead anyway, the download pauses when less than 5 GB is left, so you can free up space and Resume.')
  assert.match(spaceWarning('low', 16 * GB, 20 * GB), /^This would leave the disk nearly full: about 16 GB to save and 20 GB free\. If you go ahead anyway/)
  const modal = readFileSync(join(process.cwd(), 'src/renderer/components/DownloadConfirmModal.tsx'), 'utf8')
  assert.doesNotMatch(modal, /disabled=\{[^}]*fit/, 'Download is never turned off by the estimate')
})

test('a running download pauses before the next photo when under 5 GB is free, and checks again after Resume', () => {
  assert.equal(diskNearlyFull('/x', () => 4.9 * GB), true)
  assert.equal(diskNearlyFull('/x', () => 5.1 * GB), false)
  assert.equal(diskNearlyFull('/x', () => null), false, 'free space unreadable: carry on')
  const main = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  const wait = main.slice(main.indexOf('async function waitIfPaused'), main.indexOf('let pausedMs'))
  assert.match(wait, /for \(;;\)/, 'loops, so Resume with the disk still full pauses again')
  assert.match(wait, /diskNearlyFull\(pauseFolder \?\? batchSettings\(\)\.downloadFolder\)/)
  assert.match(wait, /pausedReason = 'disk'/)
  const bar = readFileSync(join(process.cwd(), 'src/renderer/components/DownloadQueueBar.tsx'), 'utf8')
  assert.match(bar, /pausedReason === 'disk'[\s\S]{0,200}Paused: less than 5 GB is free on this disk\. Free up space, then Resume/)
})

test('no time until a download has been timed; then from recent ones', () => {
  const db = new Database(':memory:')
  assert.equal(estimateSeconds(db, 100, 500 * MB), null)
  noteSpeed(db, { files: 2, bytes: 10 * MB, seconds: 30 })
  assert.equal(estimateSeconds(db, 100, 500 * MB), null, 'too short to count')
  noteSpeed(db, { files: 100, bytes: 500 * MB, seconds: 600 })
  assert.equal(Math.round(estimateSeconds(db, 200, 1000 * MB)!), 1200, 'one download: twice as big takes twice as long')
  assert.equal(Math.round(estimateSeconds(db, 50, null)!), 300, 'size unknown: by files')
})

test('time per file and per megabyte are told apart, so small photos and big videos are both estimated fairly', () => {
  // 2 s per file plus 0.5 s per MB
  const rows = [{ files: 100, mb: 300 }, { files: 20, mb: 2000 }, { files: 300, mb: 900 }].map(r => ({ files: r.files, bytes: r.mb * MB, seconds: r.files * 2 + r.mb * 0.5 }))
  const sp = speedFrom(rows)!
  assert.ok(Math.abs(sp.perFile - 2) < 1e-6 && Math.abs(sp.perMB - 0.5) < 1e-6)
  const db = new Database(':memory:')
  rows.forEach((r, k) => noteSpeed(db, r, k))
  assert.equal(Math.round(estimateSeconds(db, 10, 1100 * MB)!), 570, 'ten videos')
})

test('the estimate carries the time; Confirm download labels it as estimated', async () => {
  const size: PhotoSize = { label: 'Large', width: 10, height: 10, source: 'x', media: 'photo' }
  const out = await estimateDownload(['1'], 0, '/', 'large', async () => [size], s => s[0], false, async () => 1000, (files, bytes) => files * 10 + (bytes ?? 0))
  assert.equal(out.seconds, 1010)
  const modal = readFileSync(join(process.cwd(), 'src/renderer/components/DownloadConfirmModal.tsx'), 'utf8')
  assert.match(modal, /`Estimated: \$\{durationText\(estimate\.seconds \* share\)\}`/)
  assert.match(modal, /'Estimated after your first download'/)
})

test('times read plainly', () => {
  assert.equal(durationText(20), 'under a minute')
  assert.equal(durationText(60 * 40), 'about 40 minutes')
  assert.equal(durationText(60), 'about 1 minute')
  assert.equal(durationText(3600 * 2.2), 'about 2 hours')
  assert.equal(durationText(3600 * 2.3), 'about 2.5 hours')
  assert.equal(durationText(3600 * 20), 'about 20 hours')
  assert.equal(durationText(3600 * 72), 'about 3 days')
})

test('an empty Backup list is said as good news in a box of its own, not as more description', () => {
  const s = readFileSync(join(process.cwd(), 'src/renderer/components/BackupPanel.tsx'), 'utf8')
  assert.doesNotMatch(s, /Nothing in this list/)
  assert.match(s, /<div style=\{styles\.empty\} role="status">/)
  assert.match(s, /empty: \{[^}]*background: 'var\(--ff-success-bg\)'/)
  assert.match(s, /smaller: 'Every downloaded photo came down at full size\.'/)
})
