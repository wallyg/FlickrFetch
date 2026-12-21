import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb } from '../src/main/database'
import { healthList, photoFlagged, setPublicOk, setPublicOkAlbum } from '../src/main/photoHealth'
import { addAlbum, addPhotos, addTag, libraryTables } from './helpers'

// #373: May not be meant to be public learns the tags you keep off public photos, lists the public photos that have one, Very likely first
const ids = (p: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`)
before(() => {
  openDatabase('private373@N00')
  const db = getDb()!
  libraryTables(db)
  const meta = (k: string, v: string): void => { db.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(k, v) }
  meta('has_photo_meta', '1'); meta('has_catalog_v2', '1'); meta('last_scan_at', '1')
  addPhotos(db, [...ids('fam', 120).map(id => ({ id, privacy: 3, taken: '2020-01-01 10:00:00' })), ...['one', 'two', 'album', 'statue', 'open', 'scenery'].map(id => ({ id, taken: '2020-01-02 10:00:00' }))])
  addTag(db, 'Grandma', [...ids('fam', 110), 'one', 'two', 'album', 'statue'])   // 110 of 114 not public: 96%, not learned
  addTag(db, 'Kiddo', [...ids('fam', 120), 'two', 'album'])                       // 120 of 122: 98.4%, learned
  addTag(db, 'Recital', [...ids('fam', 120), 'two'])                              // learned
  addTag(db, 'Liberty', [...ids('fam', 118), 'statue', 'one'])                    // 118 of 120: 98.3%, learned
  addAlbum(db, '72157000000000001', 'Family', [...ids('fam', 60), 'album', 'scenery'])   // 60 of 62 not public: 97%
})

test('public photos with a learned tag are listed; two such tags, or a mostly-private album, make it Very likely and come first', () => {
  assert.deepEqual(photoFlagged('mayBePrivate').sort(), ['album', 'one', 'scenery', 'statue', 'two'])
  const rows = healthList({ condition: 'mayBePrivate', status: 'open', offset: 0, limit: 50 }).rows
  assert.deepEqual(rows.slice(0, 2).map(r => r.kind), ['Very likely', 'Very likely'])
  assert.deepEqual(new Set(rows.slice(0, 2).map(r => r.photoId)), new Set(['two', 'album']))
  assert.match(rows.find(r => r.photoId === 'album')!.hint ?? '', /It's also in the album "Family", where 60 of its 62 photos aren't public/)
  assert.match(rows.find(r => r.photoId === 'statue')!.hint ?? '', /Most of your photos tagged "Liberty" aren't public \(98%\)/)
  assert.deepEqual(rows.find(r => r.photoId === 'statue')!.publicTags, ['Liberty'])
})

test('a tag said to be fine to be public takes its photos off the list, and taking it back brings them back', () => {
  setPublicOk(getDb()!, 'liberty', true)
  assert.deepEqual(photoFlagged('mayBePrivate').sort(), ['album', 'scenery', 'two'], '"one" and "statue" were listed only for Liberty')
  setPublicOk(getDb()!, 'liberty', false)
  assert.equal(photoFlagged('mayBePrivate').length, 5)
})

test('#601: a public photo in a mostly private album is listed on its own, as Possible, and "Public photos in … are fine" clears the album', () => {
  const row = healthList({ condition: 'mayBePrivate', status: 'open', offset: 0, limit: 50 }).rows.find(r => r.photoId === 'scenery')!
  assert.equal(row.kind, 'Possible')
  assert.equal(row.hint, 'It\'s in the album "Family", where 60 of its 62 photos aren\'t public.')
  assert.deepEqual(row.publicAlbum, { id: '72157000000000001', title: 'Family' })
  assert.equal(row.publicTags, undefined)
  setPublicOkAlbum(getDb()!, '72157000000000001', true)
  assert.deepEqual(photoFlagged('mayBePrivate').sort(), ['album', 'one', 'statue', 'two'], 'only the photo listed just for the album leaves; "album" still has Kiddo')
  setPublicOkAlbum(getDb()!, '72157000000000001', false)
  assert.equal(photoFlagged('mayBePrivate').length, 5)
})
