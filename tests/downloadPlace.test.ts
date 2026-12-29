import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, writePhotoRecord, alreadyDownloaded } from '../src/main/database'
import { placesLine, shownFolder } from '../src/shared/downloadPlaces'

// #437: FlickrFetch remembers where each download was saved, so the confirmation can say "48 of these were downloaded before: 40 in
// Paris – Eiffel Tower" and offer Skip those or Download here too.

test.before(() => { openDatabase('place@N00') })

const root = '/Users/me/Pictures/FlickrFetch'

test('a download records the folder and file it was saved to; the same photo saved in two folders counts in both', () => {
  writePhotoRecord('9001', 0, 'Tower', '', undefined, `${root}/Paris - Eiffel Tower/tower.jpg`)
  writePhotoRecord('9002', 0, 'Seine', '', undefined, `${root}/Paris - Eiffel Tower/seine.jpg`)
  writePhotoRecord('9002', 0, 'Seine', '', undefined, `${root}/Spring Break 2025/seine.jpg`)
  writePhotoRecord('9003', 0, 'Old', '')                                   // downloaded before 3.26: no folder
  const found = alreadyDownloaded(['9001', '9002', '9003', '9004', '9001'])
  assert.equal(found.downloaded, 3, 'each photo counted once, and 9004 was never downloaded')
  assert.deepEqual([...found.ids].sort(), ['9001', '9002', '9003'])
  assert.deepEqual(found.places, [{ folder: `${root}/Paris - Eiffel Tower`, count: 2 }, { folder: `${root}/Spring Break 2025`, count: 1 }])
  assert.equal(found.noPlace, 1)
})

test('saving to the same place again does not add a second row', () => {
  writePhotoRecord('9005', 0, 'Again', '', undefined, `${root}/Again/a.jpg`)
  writePhotoRecord('9005', 0, 'Again', '', undefined, `${root}/Again/a.jpg`)
  assert.deepEqual(alreadyDownloaded(['9005']).places, [{ folder: `${root}/Again`, count: 1 }])
})

test('nothing downloaded: nothing to say', () => {
  assert.deepEqual(alreadyDownloaded(['8001', '8002']), { downloaded: 0, ids: [], places: [], noPlace: 0, of: 2, videoIds: [], originalIds: [] })
  assert.deepEqual(alreadyDownloaded([]), { downloaded: 0, ids: [], places: [], noPlace: 0, of: 0, videoIds: [], originalIds: [] })
})

test('folders are named below the download folder, and the line stays short', () => {
  assert.equal(shownFolder(`${root}/Paris - Eiffel Tower`, root), 'Paris - Eiffel Tower')
  assert.equal(shownFolder(`${root}/Trips/Paris`, `${root}/`), 'Trips/Paris')
  assert.equal(shownFolder(root, root), 'the download folder')
  assert.equal(shownFolder('/Users/me/Desktop/Elsewhere', root), '~/Desktop/Elsewhere')
  const found = { downloaded: 48, ids: [], noPlace: 2, places: [
    { folder: `${root}/A`, count: 40 }, { folder: `${root}/B`, count: 4 }, { folder: `${root}/C`, count: 1 }, { folder: `${root}/D`, count: 1 }] }
  assert.equal(placesLine(found, root), '40 in A, 4 in B, 1 in C, more in 1 other folder and 2 earlier, before FlickrFetch noted folders')
  assert.equal(placesLine({ downloaded: 3, ids: [], places: [], noPlace: 3 }, root), '3 earlier, before FlickrFetch noted folders')
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('every download of your own photos records where it went (a ZIP does not: its files are packed away)', () => {
  const i = src('src/main/index.ts')
  assert.equal((i.match(/writePhotoRecord\(/g) ?? []).length, 2)
  assert.match(i, /recordMine: \(photo, kept, path\) => sameLibrary\(\) && writePhotoRecord\(photo\.id, photo\.lastUpdate \?\? 0, photo\.title, photo\.thumbnailUrl, kept, path\)/)
  const run = src('src/main/downloadRun.ts')
  assert.match(run, /record\(photo, isTheirs\(info\), out\.size, out\.filePath\)/)
  assert.match(run, /for \(const p of packed\) record\(p\.photo, p\.theirs, p\.size\) /, 'a ZIP: no place')
  assert.match(i, /writePhotoRecord\(photoId, lastUpdate, photoTitle, thumbnailUrl, saved\.size, saved\.filePath\)/)
})

test('every download confirmation of your own photos asks what was downloaded before', () => {
  const m = src('src/renderer/pages/MainPage.tsx')
  assert.equal((m.match(/setPendingDownload\(\{/g) ?? []).length, (m.match(/\n\s+scope: /g) ?? []).length, 'each confirmation passes a scope')
  assert.equal((m.match(/const go = notSkipped\(photos, choices\)/g) ?? []).length, 2, 'lists of photos leave out the ones downloaded before (On This Day, and startListDownload for the rest)')
  assert.equal((m.match(/choices\.skipDownloaded \? 'never-downloaded'/g) ?? []).length, 2, 'album and photostream runs use Smart Download')
})
