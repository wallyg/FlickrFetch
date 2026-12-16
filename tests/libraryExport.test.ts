import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryDb, addPhotos, addAlbum, addTag } from './helpers'
import { writeLibraryExport, ABOUT_FILE } from '../src/main/libraryExport'

// Library spreadsheets (#354): five linked files, made from the local list, location only when asked

const lines = (folder: string, f: string): string[] => readFileSync(join(folder, f), 'utf8').replace(/^﻿/, '').trim().split('\n')
const when = new Date(2026, 11, 6, 12, 0)

function library() {
  const db = memoryDb()
  addPhotos(db, [
    { id: '101', title: 'Philadelphia - Old City: Elfreth\'s Alley', taken: '2019-11-30 04:43:22', lat: 39.95, lon: -75.14, privacy: 0, uploaded: 1575100000 },
    { id: '102', title: '=SUM(A1)', taken: '2020-01-01 10:00:00', privacy: 2 }
  ])
  addAlbum(db, '9001', 'Philadelphia', ['101', '102'])
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('has_catalog_v2', '1')").run()   // privacy saved (#433)
  const id = addTag(db, 'Old City', ['101'])
  db.prepare('INSERT INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, ?, ?), (?, ?, ?)').run(id, 'Old City', 'old city', id, 'oldcity', 'oldcity')
  return db
}

test('writes five linked files and a note into a new dated folder, without locations by default', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'ff-export-'))
  const r = await writeLibraryExport(library(), parent, { nsid: '12345678@N00', withLocation: false }, when)
  assert.equal(r.files, 5); assert.equal(r.photos, 2)
  assert.match(r.folder, /FlickrFetch library 2026-12-06$/)
  assert.deepEqual(readdirSync(r.folder).sort(), [ABOUT_FILE, 'album_photos.csv', 'albums.csv', 'photo_tags.csv', 'photos.csv', 'tags.csv'].sort())
  const photos = lines(r.folder, 'photos.csv')
  assert.equal(photos[0], 'photo_id,title,date_taken,date_uploaded,media,who_can_see,flickr_url')
  assert.match(photos[1], /^101,"Philadelphia - Old City: Elfreth's Alley",2019-11-30 04:43:22,.*,photo,Public,https:\/\/www\.flickr\.com\/photos\/12345678@N00\/101$/)
  assert.match(photos[2], /^102,"'=SUM\(A1\)",.*,Family,/, 'a title that looks like a formula is kept as text')
  assert.equal(lines(r.folder, 'albums.csv')[0].split(',')[0], 'album_id', 'albums start with album_id, so they can be read back (#416)')
  assert.deepEqual(lines(r.folder, 'album_photos.csv'), ['album_id,photo_id', '9001,101', '9001,102'])
  assert.match(lines(r.folder, 'tags.csv')[1], /^"oldcity","Old City","Old City \| oldcity",1$/)
  assert.deepEqual(lines(r.folder, 'photo_tags.csv'), ['photo_id,tag', '101,"oldcity"'])
  assert.match(readFileSync(join(r.folder, ABOUT_FILE), 'utf8'), /Photo locations are left out/)
})

test('locations only when asked for, and a second export the same day gets its own folder', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'ff-export-'))
  const db = library()
  await writeLibraryExport(db, parent, { nsid: 'x', withLocation: false }, when)
  const r = await writeLibraryExport(db, parent, { nsid: 'x', withLocation: true }, when)
  assert.match(r.folder, /FlickrFetch library 2026-12-06 \(2\)$/)
  const photos = lines(r.folder, 'photos.csv')
  assert.match(photos[0], /,latitude,longitude$/)
  assert.match(photos[1], /,39\.95,-75\.14$/)
  assert.match(photos[2], /,,$/, 'a photo with no location has empty cells')
})

test('the dashboard has one Export menu with the PDF and the spreadsheets', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/components/LibraryOverview.tsx'), 'utf8')
  assert.match(src, /<MoreMenu label="Export"/)
  assert.match(src, /label: 'Dashboard as PDF…'/)
  assert.match(src, /label: 'Library spreadsheets \(CSV\)…'/)
  assert.match(src, /Include photo locations/)
})

test('#433: a list made before privacy was saved says Unknown, never Public, and the note says to Rebuild', async () => {
  const db = memoryDb()
  addPhotos(db, [{ id: '201', title: 'Old', taken: '2010-01-01 10:00:00', privacy: 0 }])
  const parent = mkdtempSync(join(tmpdir(), 'ff-export-'))
  const r = await writeLibraryExport(db, parent, { nsid: 'x', withLocation: false }, when)
  assert.match(lines(r.folder, 'photos.csv')[1], /,Unknown \(run a Rebuild\),/)
  assert.match(readFileSync(join(r.folder, ABOUT_FILE), 'utf8'), /says Unknown: this library list was made before FlickrFetch saved who can see each photo\. Run a Rebuild/)
})

test('#427: a save that fails partway leaves no folder behind; #426: the save lets the app carry on between chunks', async () => {
  const db = library()
  const parent = mkdtempSync(join(tmpdir(), 'ff-export-'))
  db.close()   // every read now fails, after the hidden folder exists
  await assert.rejects(() => writeLibraryExport(db, parent, { nsid: 'x', withLocation: false }, when))
  assert.deepEqual(readdirSync(parent), [], 'no half-written folder, hidden or not')
  const src = readFileSync(join(process.cwd(), 'src/main/libraryExport.ts'), 'utf8')
  assert.match(src, /if \(chunk\.length >= 5000\) \{ writeSync\(fd, chunk\.join\('\\n'\) \+ '\\n'\); chunk = \[\]; await breathe\(\) \}/)
  assert.match(src, /renameSync\(partial, folder\)/)
})
