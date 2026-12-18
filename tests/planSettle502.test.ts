import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { healthList, healthSet } from '../src/main/photoHealth'
import { fixCount } from '../src/main/fixRecord'
import { addPhotos, addTag, libraryTables } from './helpers'

// #502: a planned photo you fixed leaves the plan when its In plan list opens, without waiting for an Update; one that wasn't changed stays
before(() => {
  openDatabase('settle502@N00')
  const db = getDb()!
  libraryTables(db)
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('has_photo_meta', '1'), ('last_scan_at', '1')").run()
  addPhotos(db, [{ id: 'fixed', title: 'Party', taken: '2019-01-27 11:35:00' }, { id: 'kept', title: 'Dance', taken: '2019-01-27 11:40:00' }])
  healthSet({ photoId: 'fixed', condition: 'tags', status: 'plan' })
  healthSet({ photoId: 'kept', condition: 'tagsMany', status: 'plan' })
})

test('a planned photo that got tags leaves the plan and is recorded as a fix', () => {
  addTag(getDb()!, 'Party', ['fixed']); getDb()!.prepare("UPDATE photo_meta SET has_tags = 1 WHERE photo_id = 'fixed'").run()   // FlickrFetch's list already has the edit; no Update has run
  const rows = healthList({ condition: 'tags', status: 'plan', offset: 0, limit: 50 }).rows
  assert.deepEqual(rows, [])
  assert.equal(fixCount(getDb()!), 1)
})

test('a planned photo the check stopped flagging without changing stays, labeled No longer flagged', () => {
  const rows = healthList({ condition: 'tagsMany', status: 'plan', offset: 0, limit: 50 }).rows
  assert.equal(rows.length, 1)
  assert.equal(rows[0].unflagged, true)
})

test('3.35 review: Taken after it was uploaded allows 14 hours for time zones', async () => {
  const { photoFlagged } = await import('../src/main/photoHealth')
  const up = Date.UTC(2020, 5, 1, 23, 0, 0) / 1000
  addPhotos(getDb()!, [{ id: 'tz', taken: '2020-06-02 02:00:00', uploaded: up }, { id: 'late', taken: '2020-06-03 10:00:00', uploaded: up }])
  const got = photoFlagged('dateAfterUpload')
  assert.ok(got.includes('late'))
  assert.ok(!got.includes('tz'), 'just after midnight, 3 hours after the upload: a time zone, not a slip')
})
