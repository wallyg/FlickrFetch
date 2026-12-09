import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, getDb, writePhotoRecord } from '../src/main/database'
import { readVideoDetails, videoPill, copyLongSide, listVideos, videoSummary, videoAlbums, appLink, ensureVideoTable } from '../src/main/videoDetails'

// #424: every video gets a tag saying what the regular download loses, worst first: no copy at all, fewer pixels, no HDR, more compressed.
// The six videos tested by hand on 8 Dec are the examples.

test('the six hand-tested videos get the tags they earned', () => {
  const v = (width: number, height: number, originalFormat: string, dateTaken: string, landed: string, linkStatus = 'ok') => videoPill({ width, height, originalFormat, dateTaken, landed, linkStatus })
  assert.equal(v(1080, 1920, 'mov', '2018-07-04', '700', 'broken'), 'broken', '2018 iPhone 7: the app link ends in "not found"')
  assert.equal(v(1080, 1920, 'mov', '2026-11-20', '1080p'), 'resolution', '2026 upright iPhone 15 Pro: apps get 608 × 1080')
  assert.equal(v(1920, 1080, 'mov', '2026-04-10', '1080p'), 'hdr', '2026 sideways iPhone: same size, no HDR')
  assert.equal(v(1920, 1080, 'mp4', '2017-11-12', '1080p'), 'compressed', '2017 Canon: same size, much smaller file')
  assert.equal(v(640, 480, 'avi', '2010-05-01', '700'), 'compressed', '2010 AVI: the 700 copy is no smaller, just squeezed')
  assert.equal(v(1920, 1080, 'mov', '2026-04-10', 'orig'), 'original', 'Flickr\'s app link sends the original again')
})

test('Flickr\'s "1080p" is 1080 high: an upright copy is 608 × 1080, a sideways one 1920 × 1080', () => {
  assert.equal(copyLongSide('1080p', 1080, 1920), 1080)
  assert.equal(copyLongSide('1080p', 1920, 1080), 1920)
  assert.equal(copyLongSide('720p', 3840, 2160), 1280)
  assert.equal(copyLongSide('700', 640, 480), 700)
  assert.equal(copyLongSide('', 640, 480), null)
})

test('one read lists every video, checks where each app link goes, and orders them worst first', async () => {
  openDatabase('videos@N00')
  const db = getDb()!
  db.exec("CREATE TABLE IF NOT EXISTS album (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', photo_count INTEGER NOT NULL DEFAULT 0, date_create INTEGER, date_update INTEGER, in_collection INTEGER NOT NULL DEFAULT 0, thumb_url TEXT NOT NULL DEFAULT '')")
  db.exec('CREATE TABLE IF NOT EXISTS album_photo (album_id TEXT NOT NULL, photo_id TEXT NOT NULL, PRIMARY KEY (album_id, photo_id))')
  db.exec("INSERT INTO album (id, title) VALUES ('a1', 'NYC: MSG'), ('a2', 'Budapest')")
  db.exec("INSERT INTO album_photo VALUES ('a1', 'v1'), ('a1', 'v2'), ('a2', 'v3')")
  const listed = [
    { id: 'v1', title: 'Knicks intros', o_width: '1080', o_height: '1920', originalformat: 'mov', originalsecret: 's1', pathalias: 'me', datetaken: '2026-11-20 20:00:00', owner: '1@N00' },
    { id: 'v2', title: 'Warm-ups', o_width: '1920', o_height: '1080', originalformat: 'mov', originalsecret: 's2', pathalias: 'me', datetaken: '2026-11-21 20:00:00', owner: '1@N00' },
    { id: 'v3', title: 'Szimpla', o_width: '1920', o_height: '1080', originalformat: 'mov', originalsecret: 's3', pathalias: 'me', datetaken: '2026-04-10 21:00:00', owner: '1@N00' },
    { id: 'v4', title: 'Old', o_width: '1080', o_height: '1920', originalformat: 'mov', originalsecret: 's4', pathalias: 'me', datetaken: '2018-07-04 12:00:00', owner: '1@N00' },
  ]
  const asked: string[] = []
  const call = async (_t: unknown, method: string, params: Record<string, string | number>) => { asked.push(`${method} ${params.media} ${params.extras}`); return { photos: { pages: 1, photo: listed } } }
  const lands: Record<string, { landed: string; status: 'ok' | 'broken' | 'unknown' }> = { s1: { landed: '1080p', status: 'ok' }, s2: { landed: '1080p', status: 'ok' }, s3: { landed: '1080p', status: 'ok' }, s4: { landed: '700', status: 'broken' } }
  const n = await readVideoDetails(db, { accessToken: 'a', accessTokenSecret: 'b', userNsid: '1@N00', username: 'me' } as never, call, () => {}, async url => lands[url.split('/').filter(Boolean).pop()!])
  assert.equal(n, 4)
  assert.deepEqual(asked, ['flickr.people.getPhotos videos o_dims,original_format,path_alias,date_taken,url_q'], 'the whole list in one request')
  assert.deepEqual(listVideos(db).map(v => `${v.photoId}:${v.pill}`), ['v4:broken', 'v1:resolution', 'v2:hdr', 'v3:hdr'])
  assert.deepEqual(listVideos(db, 'a1').map(v => v.photoId), ['v1', 'v2'])

  assert.deepEqual(videoAlbums(db).map(a => a.title), ['NYC: MSG', 'Budapest'], 'the album with the worst-off videos first')
  writePhotoRecord('v1', 0, 'Knicks intros', '', { label: 'Video Original', width: 1080, height: 1920, limited: false })
  const sum = videoSummary(db)
  assert.equal(sum.total, 4)
  assert.equal(sum.saved, 1)
  assert.deepEqual(sum.byPill, { broken: 1, resolution: 0, hdr: 2, compressed: 0, original: 0 }, 'a saved original no longer counts as at risk')
  assert.deepEqual(videoAlbums(db).map(a => `${a.title} ${a.videos}/${a.saved}`), ['Budapest 1/0', 'NYC: MSG 2/1'], 'once one is saved, each has one at risk: A to Z')
})

test('the app link is the one Flickr\'s sizes list gives', () => {
  assert.equal(appLink('55273763343', 'wallyg', '1@N00', '674ba0a008'), 'https://www.flickr.com/photos/wallyg/55273763343/play/orig/674ba0a008/')
  assert.equal(appLink('1', '', '1@N00', 's'), 'https://www.flickr.com/photos/1@N00/1/play/orig/s/')
  ensureVideoTable(getDb()!)
})
