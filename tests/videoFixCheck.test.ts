import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { checkFlickrFix, fixState, fixProbe, ensureVideoTable, FIX_EVERY } from '../src/main/videoDetails'

// 3.26: once a day, ask where one video's app link goes; say so when Flickr sends originals to apps again.

function db(): Database.Database {
  const d = new Database(':memory:')
  ensureVideoTable(d)
  d.prepare("INSERT INTO video_detail (photo_id, title, original_secret, path_alias, landed, link_status, checked_at) VALUES ('1', 'Broken', 's1', 'me', '', 'broken', 1), ('2', 'Copy', 's2', 'me', '1080p', 'ok', 1)").run()
  return d
}

test('asks about a video whose link worked but gave a copy', () => {
  assert.deepEqual(fixProbe(db(), 'x@N00'), { id: '2', url: 'https://www.flickr.com/photos/me/2/play/orig/s2/' })
  assert.equal(fixProbe(new Database(':memory:'), 'x@N00'), null, 'nothing read yet')
})

test('once a day; "fixed" when the link lands on the original', async () => {
  const d = db()
  assert.equal(fixState(d), null)
  assert.equal(await checkFlickrFix(d, 'x', async () => ({ landed: '1080p', status: 'ok' }), 1000), 'not yet')
  assert.deepEqual(fixState(d), { checkedAt: 1000, fixed: false })
  assert.equal(await checkFlickrFix(d, 'x', async () => { throw new Error('not asked within a day') }, 1000 + FIX_EVERY - 1), 'skipped')
  assert.equal(await checkFlickrFix(d, 'x', async () => ({ landed: 'orig', status: 'ok' }), 1000 + FIX_EVERY), 'fixed')
  assert.deepEqual(fixState(d), { checkedAt: 1000 + FIX_EVERY, fixed: true })
})

test('Flickr unreachable: nothing recorded, so it asks again next time', async () => {
  const d = db()
  assert.equal(await checkFlickrFix(d, 'x', async () => ({ landed: '', status: 'unknown' }), 5), 'skipped')
  assert.equal(fixState(d), null)
})

test('Video originals says when Flickr fixed it, and when it last checked', () => {
  const v = readFileSync(join(process.cwd(), 'src/renderer/components/VideoOriginalsList.tsx'), 'utf8')
  assert.match(v, /summary\?\.fixCheck\?\.fixed && \(/)
  assert.match(v, /Press Check again to see which videos now come down in full\./)
  assert.match(v, /Checked daily for Flickr sending originals to apps again: not yet/)
})
