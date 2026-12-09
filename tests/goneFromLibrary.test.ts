import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb, forgetGonePhotos, getPhotoRecord, writePhotoRecord } from '../src/main/database'
import { confirmGone, GONE_REMOVED } from '../src/main/failures'

// Agreed 8 Dec (#425): a photo Flickr says is gone is asked about once more, a different way. Only two "not found" answers count, and one of
// your own photos is then taken off the library list so it's never tried again. A Rebuild would bring back one taken off wrongly.

const notFound = new Error('Flickr returned an error: Photo not found')

test('gone only when Flickr says "not found" twice', async () => {
  assert.equal(await confirmGone(notFound, async () => { throw notFound }), true)
  assert.equal(await confirmGone(notFound, async () => ({ id: '1' })), false, 'found the second time: a one-off wrong answer')
  assert.equal(await confirmGone(notFound, async () => { throw new Error('Flickr is busy (429)') }), false, 'any other second answer: not gone')
  let asked = false
  assert.equal(await confirmGone(new Error('Flickr sent an empty file.'), async () => { asked = true }), false)
  assert.equal(asked, false, 'an ordinary failure isn\'t asked about again')
})

test('your own photo is taken off the library list; its download record stays; tag counts follow', () => {
  openDatabase('gone@N00')
  const db = getDb()!
  db.exec(`CREATE TABLE IF NOT EXISTS photo_meta (photo_id TEXT PRIMARY KEY, title TEXT);
    CREATE TABLE IF NOT EXISTS tag_names (id INTEGER PRIMARY KEY, name TEXT, photo_count INTEGER);
    CREATE TABLE IF NOT EXISTS tag_photo (photo_id TEXT, tag_id INTEGER);
    CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER, scan_id INTEGER);
    CREATE TABLE IF NOT EXISTS album_photo (album_id TEXT, photo_id TEXT);`)
  db.exec(`INSERT INTO photo_meta VALUES ('mine', 'Deleted one'), ('kept', 'Still here');
    INSERT INTO tag_names VALUES (1, 'paris', 2), (2, 'onlygone', 1);
    INSERT INTO tag_photo VALUES ('mine', 1), ('kept', 1), ('mine', 2);
    INSERT INTO tag_indexed_photo VALUES ('mine', 1, 1), ('kept', 1, 1);
    INSERT INTO album_photo VALUES ('a', 'mine'), ('a', 'kept');`)
  writePhotoRecord('mine', 1, 'Deleted one')
  assert.deepEqual(forgetGonePhotos(['mine', 'someone-elses']), ['mine'], 'another person\'s photo isn\'t on your list')
  for (const t of ['photo_meta', 'tag_photo', 'tag_indexed_photo', 'album_photo']) {
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE photo_id = 'mine'`).get() as { n: number }).n, 0, t)
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE photo_id = 'kept'`).get() as { n: number }).n > 0, true, `${t} keeps the others`)
  }
  assert.deepEqual(db.prepare('SELECT name, photo_count FROM tag_names ORDER BY id').all(), [{ name: 'paris', photo_count: 1 }], 'a tag only it had goes')
  assert.ok(getPhotoRecord('mine'), 'the history of what you saved stays')
  assert.deepEqual(forgetGonePhotos(['mine']), [], 'already off the list')
})

test('every download sorts a failure through the double-check, and says when a photo was taken off the list', () => {
  const i = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.match(i, /confirmGone\(err, \(\) => withTimeout\(getPhotoInfo\(photo\.id, tokenData\), 30000\)\)/)
  assert.match(i, /reason: removed \? GONE_REMOVED : GONE_REASON/)
  assert.equal(GONE_REMOVED, 'Deleted from Flickr. Taken off your library list, so it won\u2019t be tried again.')
})
