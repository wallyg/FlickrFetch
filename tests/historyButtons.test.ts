import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// What each History button clears, and that the batch details are kept.
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

test('"Clear the download list" clears only the batch list, not the record of downloaded photos', () => {
  assert.ok(/clearBatchHistory\(\)/.test(read('src/renderer/components/HistoryPanel.tsx')))
  assert.ok(/ipcMain\.handle\('db:clearBatchLog', \(\) => clearBatchLog\(\)\)/.test(read('src/main/index.ts')))
  assert.ok(!/db:clearHistory/.test(read('src/main/index.ts')), 'nothing wipes every record from a button any more')
})

test('every batch log entry carries the photos that failed', () => {
  const log = read('src/main/downloadRun.ts'), at = log.indexOf('export function endLog(')
  assert.match(log.slice(at, log.indexOf('\n}', at)), /failedPhotos: end\.failed\.map\(failedNote\), gonePhotos: end\.gone,/)
  // the other lines are for downloads that never got to a photo
  for (const l of read('src/main/index.ts').split('\n').filter(l => l.includes('writeBatchLog('))) assert.ok(/endLog\(plan, end\)|queuedLog\(job\)|writeBatchLog\(entry\)/.test(l), l.trim().slice(0, 120))
})

test('every download counts "size not available" apart from name clashes and from larger copies that stayed', () => {
  assert.match(read('src/main/downloadRun.ts'), /if \(out\.reason === 'size-unavailable'\) end\.unavailable\+\+; else if \(out\.reason === 'larger-kept'\) end\.kept\+\+; else end\.skipped\+\+/)
})
