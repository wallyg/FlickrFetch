import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, writeBatchLog, getBatchLog } from '../src/main/database'

// 3.26: a photo that fails in a download says why, and Download history offers Open in FlickrFetch and Open on Flickr, so it can be looked into.

test.before(() => { openDatabase('failed@N00') })

test('the reason a photo failed is kept with it in Download history', () => {
  writeBatchLog({ createdAt: Date.now(), source: 'Wedding Website', sourceType: 'album', total: 2, downloaded: 1, skippedCollision: 0, failed: 1, status: 'partial',
    failedPhotos: [{ id: '4660975042', title: 'Charlie Brown Christmas', reason: 'Flickr didn\'t send the video (it may have sent an error page). Try again later.' }] })
  writeBatchLog({ createdAt: Date.now() + 1, source: 'Older', sourceType: 'album', total: 1, downloaded: 0, skippedCollision: 0, failed: 1, status: 'partial',
    failedPhotos: [{ id: '1', title: 'No reason recorded' }] })
  const log = getBatchLog()
  const wedding = log.find(e => e.source === 'Wedding Website')
  assert.deepEqual(wedding?.failedPhotos, [{ id: '4660975042', title: 'Charlie Brown Christmas', reason: 'Flickr didn\'t send the video (it may have sent an error page). Try again later.' }])
  assert.deepEqual(log.find(e => e.source === 'Older')?.failedPhotos, [{ id: '1', title: 'No reason recorded', reason: undefined }], 'a failure from before 3.26 has no reason')
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('every download records why each photo failed', () => {
  const i = src('src/main/index.ts')
  assert.match(src('src/main/downloadRun.ts'), /else end\.failed\.push\(\{ \.\.\.photo, seq: photo\.seq \?\? end\.at \+ 1, reason: why\?\.photo\.reason \?\? env\.problem\(err\) \}\)/)
  assert.match(i, /return \{ gone: false, photo: \{ id: photo\.id, title: photo\.title, reason: downloadProblem\(err\), \.\.\.\(photo\.seq \? \{ seq: photo\.seq \} : \{\}\) \} \}/)
  assert.doesNotMatch(i, /failedPhotos\.push\(\{ id: photo\.id, title: photo\.title \}\)/)
})

test('each failed photo in Download history can be opened here or on Flickr', () => {
  const h = src('src/renderer/components/HistoryPanel.tsx')
  assert.match(h, /entry\.failedPhotos\.map\(p => <FailedItem key=\{p\.id\} photo=\{p\} onOpen=\{setPeek\} \/>\)/)
  assert.match(h, />Open in FlickrFetch</)
  assert.match(h, />Open on Flickr <Icon name="external" \/></)
  assert.match(h, /\{photo\.reason && <span style=\{styles\.failedReason\}>\{photo\.reason\}<\/span>\}/)
})
