import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { noteSpeed, estimateSeconds } from '../src/main/downloadSpeed'
import { noteSize, resetSizeTally, smallerSoFar } from '../src/main/sizeTally'
import { fitOf } from '../src/shared/downloadPlaces'

// The five defects found running the 3.26 UAT in the installed build (8 Dec).
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('1. a small first download is timed: 5 photos in 3 seconds counts', () => {
  const db = new Database(':memory:')
  noteSpeed(db, { files: 5, bytes: 14 * 1024 ** 2, seconds: 3 })
  assert.notEqual(estimateSeconds(db, 10, 28 * 1024 ** 2), null)
})

test('2. with Skip those, Size, Time and the disk warning cover only what will download', () => {
  const m = src('src/renderer/components/DownloadConfirmModal.tsx')
  assert.match(m, /aboutSize\(estimate\.bytes \* share\)/)
  assert.match(m, /durationText\(estimate\.seconds \* share\)/)
  assert.match(m, /spaceWarning\(fitOf\(willBytes, estimate\.free\), willBytes, estimate\.free\)/)
  assert.equal(fitOf(0, 19 * 1024 ** 3), 'yes', 'nothing to download fits')
})

test('3. skipping everything says so instead of closing silently', () => {
  const m = src('src/renderer/components/DownloadConfirmModal.tsx')
  assert.match(m, /disabled=\{nothingNew\}/)
  assert.match(m, /nothingNew \? 'Nothing new to download'/)
})

test('4. the bar says why files were skipped: they were already in the folder', () => {
  const b = src('src/renderer/components/DownloadQueueBar.tsx')
  assert.doesNotMatch(b, /\} skipped`/)
  assert.match(src('src/shared/batchSummary.ts'), /\} already in the folder`/)   // 3.28 (#479): one summary for the whole bar
  assert.doesNotMatch(src('src/shared/batchSummary.ts'), /skippedCount!\)\} skipped`/, 'files already there are not just "skipped" (videos left out can be)')
  assert.match(src('src/renderer/components/DownloadConfirmModal.tsx'), /title="Saves them again where this download saves\. Files already there follow your “If file already exists” setting/)
})

test('5. a video saved as Flickr\'s copy is not counted as "saved smaller than the original"', () => {
  resetSizeTally()
  noteSize({ label: 'Flickr copy (1080p)', width: 1920, height: 1080, limited: true })
  noteSize({ label: 'Large 1024', width: 1024, height: 683, limited: true })
  assert.equal(smallerSoFar(), 1, 'only the photo')
})
