import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Found on the 8 Dec dev walk of 3.26.
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('Video originals: the rail shows "–" until the videos are read, and follows a read as it finishes', () => {
  const b = src('src/renderer/components/BackupPanel.tsx')
  assert.match(b, /label="Video originals" count=\{videosLeft\} pending=\{!videosRead\}/)
  assert.match(b, /onVideoProgress\(p => \{ if \(p\.phase === 'done'\) void window\.flickrAPI\.videoSummary\(\)\.then\(setVideoSummary\)/)
  assert.doesNotMatch(b, /Videos whose original to save/)
})

test('a count keeps HDR in capitals ("7 no HDR in download")', () => {
  const v = src('src/renderer/components/VideoOriginalsList.tsx')
  assert.match(v, /PILL_NAMES\[pill\]\.replace\(\/\^\\w\/, c => c\.toLowerCase\(\)\)/)
  assert.doesNotMatch(v, /PILL_NAMES\[pill\]\.toLowerCase\(\)/)
})

test('Download history says "1 failed", the same word as its details (was "1 error"/"2 errors", #473)', () => {
  assert.match(src('src/renderer/components/HistoryPanel.tsx'), /\{entry\.failed\} failed<\/>/)
})
