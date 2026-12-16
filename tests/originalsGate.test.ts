import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { photosMayHavePrivate, albumMayHavePrivate, libraryMayHavePrivate, scopeMayHavePrivate, WARNING } from '../src/main/originalsGate'

// #421: before a download of your own photos at Original size, a warning when signed out of flickr.com and the download could include
// a friends, family or private photo (those would come down at 1024 pixels)

function library(): Database.Database {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE photo_meta (photo_id TEXT PRIMARY KEY, privacy INTEGER NOT NULL DEFAULT 0); CREATE TABLE album_photo (album_id TEXT, photo_id TEXT); CREATE TABLE tag_index_meta (key TEXT PRIMARY KEY, value TEXT); INSERT INTO tag_index_meta VALUES (\'has_catalog_v2\', \'1\')')   // privacy saved (#433)
  const add = db.prepare('INSERT INTO photo_meta VALUES (?, ?)')
  add.run('1', 0); add.run('2', 0); add.run('3', 3); add.run('4', 4)
  const put = db.prepare('INSERT INTO album_photo VALUES (?, ?)')
  put.run('open', '1'); put.run('open', '2'); put.run('mixed', '1'); put.run('mixed', '4'); put.run('unlisted', '1'); put.run('unlisted', '99')
  return db
}

test('chosen photos: warn only when one is not public, or not in the library list', () => {
  const db = library()
  assert.equal(photosMayHavePrivate(db, ['1', '2']), false)
  assert.equal(photosMayHavePrivate(db, ['1', '3']), true, 'friends and family')
  assert.equal(photosMayHavePrivate(db, ['1', '99']), true, 'unknown privacy counts as maybe private')
  assert.equal(photosMayHavePrivate(db, []), false)
  assert.equal(photosMayHavePrivate(null, ['1']), true, 'no library list open: maybe private')
  assert.equal(photosMayHavePrivate(db, Array.from({ length: 1200 }, (_, i) => (i % 2 ? '1' : '2'))), false, 'long lists are asked in parts')
})

test('albums, collections and the photostream', () => {
  const db = library()
  assert.equal(albumMayHavePrivate(db, 'open'), false)
  assert.equal(albumMayHavePrivate(db, 'mixed'), true)
  assert.equal(albumMayHavePrivate(db, 'unlisted'), true, 'a photo not in the library list')
  assert.equal(albumMayHavePrivate(db, 'never-seen'), true, 'an album with no photos listed yet')
  assert.equal(scopeMayHavePrivate(db, { kind: 'albums', albumIds: ['open', 'mixed'] }), true)
  assert.equal(scopeMayHavePrivate(db, { kind: 'album', albumId: 'mixed', privacyFilter: 'public' }), false, 'Public only: no warning')
  assert.equal(scopeMayHavePrivate(db, { kind: 'album', albumId: 'open', privacyFilter: 'private' }), true)
  assert.equal(scopeMayHavePrivate(db, { kind: 'album', albumId: 'mixed', mediaType: 'video' }), false, 'videos are not affected')
  assert.equal(libraryMayHavePrivate(db), true)
  assert.equal(scopeMayHavePrivate(db, { kind: 'photostream', privacyFilter: 'public' }), false)
})

test('the box says what happens and offers Sign in…, Download anyway and Cancel', () => {
  assert.match(WARNING.message, /not signed in to flickr\.com/)
  assert.match(WARNING.detail, /1024 pixels/)
  assert.deepEqual(WARNING.buttons, ['Sign in…', 'Download anyway', 'Cancel'])
})

test('every download of your own photos asks first', () => {
  const s = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  for (const handler of ['photos:download', 'batch:startCollection', 'batch:startAlbum', 'batch:startSelected', 'batch:retrySelected', 'batch:startPhotostream']) {
    const at = s.indexOf(`ipcMain.handle('${handler}'`)
    assert.ok(at > 0, handler)
    const body = s.slice(at, s.indexOf('\n})', at))
    assert.match(body, /await okToDownloadOriginals\(/, `${handler} warns before downloading originals while signed out`)
    assert.ok(body.indexOf('okToDownloadOriginals') < Math.max(body.indexOf('enqueueBatch'), body.indexOf('downloadPhoto(')), `${handler} asks before it starts`)
  }
})

test('#433: a library list made before privacy was saved can\'t promise a download is public only, so the warning still shows', () => {
  const db = library()
  db.prepare("UPDATE tag_index_meta SET value = '0' WHERE key = 'has_catalog_v2'").run()
  assert.equal(scopeMayHavePrivate(db, { kind: 'photos', ids: ['1', '2'] }), true)
  assert.equal(scopeMayHavePrivate(db, { kind: 'album', albumId: 'open' }), true)
  assert.equal(scopeMayHavePrivate(db, { kind: 'photostream' }), true)
  assert.equal(scopeMayHavePrivate(db, { kind: 'known', mayHavePrivate: false }), false, 'a photo whose privacy was just asked of Flickr')
})
