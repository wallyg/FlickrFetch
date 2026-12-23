import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { openDatabase, writePhotoRecord, alreadyDownloaded, deletePhotoRecord } from '../src/main/database'
import { readVideoDetails, ensureVideoTable, listVideos } from '../src/main/videoDetails'
import { isGoneFromFlickr } from '../src/shared/goneFromFlickr'

// The seven findings of the 3.26 code review (8 Dec).
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('1. Cancel or Skip during a disk-space pause ends the wait instead of pausing again', () => {
  const i = src('src/main/index.ts')
  const wait = i.slice(i.indexOf('async function waitIfPaused'), i.indexOf('let pausedMs'))
  assert.ok(wait.indexOf('if (activeBatchController?.signal.aborted) return') < wait.indexOf('diskNearlyFull'), 'checked before the disk')
})

test('2. "downloaded before" says how many it looked at; only an exact list can have nothing new', () => {
  openDatabase('review326@N00')
  writePhotoRecord('a', 0, 'A')
  const found = alreadyDownloaded(['a', 'b', 'c', 'a'])
  assert.equal(found.downloaded, 1)
  assert.equal(found.of, 3)
  const m = src('src/renderer/components/DownloadConfirmModal.tsx')
  assert.match(m, /const lookedAt = found\?\.of \?\? pending\.photoCount \+ pending\.videoCount/)
  assert.match(m, /const allSkipped = videosApart \? skipping >= photosLooked && videosToSave === 0 : lookedAt > 0 && skipping >= lookedAt/)
  assert.match(m, /const nothingNew = allSkipped && !!pending\.scope && 'photoIds' in pending\.scope/)
  assert.match(m, /allSkipped \? 'Nothing new, as far as your library list knows'/)
})

test('3. Download history blames deletion only when Flickr says not found', () => {
  assert.equal(isGoneFromFlickr(new Error("Error invoking remote method 'photos:getDetail': Error: Flickr returned an error: Photo not found")), true)
  assert.equal(isGoneFromFlickr(new Error("Error invoking remote method 'photos:getDetail': Error: timeout of 30000ms exceeded")), false)
  const h = src('src/renderer/components/HistoryPanel.tsx')
  assert.match(h, /isGoneFromFlickr\(err\) \? 'Flickr couldn\\u2019t find this photo\./)
  assert.match(h, /'Couldn\\u2019t open it right now\. Check your connection, then try again\.'/)
})

test('4. a short or empty video listing keeps the videos already read', async () => {
  const db = new Database(':memory:')
  ensureVideoTable(db)
  db.exec('CREATE TABLE photo_download_record (photo_id TEXT PRIMARY KEY, size_label TEXT)')
  const listing = (ids: string[], total: number) => async () => ({ photos: { pages: 1, total, photo: ids.map(id => ({ id, title: id, originalsecret: '', pathalias: 'me' })) } })
  const token = { accessToken: 'a', accessTokenSecret: 'b', nsid: '1@N00', username: 'me', realname: '' }
  await readVideoDetails(db, token, listing(['v1', 'v2', 'v3'], 3))
  assert.equal(listVideos(db).length, 3)
  await readVideoDetails(db, token, listing([], 0))
  assert.equal(listVideos(db).length, 3, 'empty answer: nothing removed')
  await readVideoDetails(db, token, listing(['v1'], 3))
  assert.equal(listVideos(db).length, 3, 'short answer: nothing removed')
  const noTotal = async () => ({ photos: { pages: 1, photo: [{ id: 'v1', title: 'v1', originalsecret: '', pathalias: 'me' }] } })
  await readVideoDetails(db, token, noTotal)
  assert.equal(listVideos(db).length, 3, 'no total and a short answer: nothing removed')
  await readVideoDetails(db, token, listing(['v1', 'v2'], 2))
  assert.deepEqual(listVideos(db).map(v => v.photoId).sort(), ['v1', 'v2'], 'a full answer drops a deleted video')
})

test('5. the disk pause watches the disk each download really saves to', () => {
  const i = src('src/main/index.ts')
  assert.equal((i.match(/pauseFolder = downloadDir/g) ?? []).length, 3, 'album, selected, photostream (ZIP: the temp folder)')
  assert.equal((i.match(/pauseFolder = (notePicked\()?targetFolder/g) ?? []).length, 2, 'both Discover runs')
  assert.match(i, /diskNearlyFull\(pauseFolder \?\? batchSettings\(\)\.downloadFolder\)/)
})

test('6. a cleared download record forgets where it was saved', () => {
  openDatabase('review326b@N00')
  writePhotoRecord('p', 0, 'P', '', undefined, '/Users/x/Pictures/FlickrFetch/A/p.jpg')
  deletePhotoRecord('p')
  writePhotoRecord('p', 0, 'P', '', undefined, '/Users/x/Pictures/FlickrFetch/B/p.jpg')
  assert.deepEqual(alreadyDownloaded(['p']).places.map(x => x.folder), ['/Users/x/Pictures/FlickrFetch/B'])
})

test('7. Download history uses the bar\'s words for files already there', () => {
  assert.match(src('src/renderer/components/HistoryPanel.tsx'), /\$\{entry\.skippedCollision\} already in the folder`/)
  assert.doesNotMatch(src('src/renderer/components/HistoryPanel.tsx'), /skipped — files already in folder/)
})

test('focused review: "All N downloaded before" counts the whole download; the hover names the real setting; the note never fails a count', () => {
  const m = src('src/renderer/components/DownloadConfirmModal.tsx')
  assert.match(m, /downloadedIds\.length === \(found\.of \?\? totalCount\) \? `All/)
  assert.match(m, /follow your “If file already exists” setting in Settings/)
  assert.match(src('src/main/tagAudit.ts'), /try \{\n\s*if \(scope === 'lookalike'\)[\s\S]{0,700}return nothingLeftNote\([\s\S]{0,120}catch \(err\) \{ logError\('Odd spellings note', err\); return '' \}/)
})
