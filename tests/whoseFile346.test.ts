import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { embedMetadata, endExifTool, photoNumberIn } from '../src/main/exiftool'
import { newestRecordAt, namesSavedAs, openDatabase, writePhotoRecord } from '../src/main/database'
import type { MetadataSettings, PhotoInfo } from '../src/shared/types'

// Whose file it is (#350), with the real reader of photo details and a real library file: what Overwrite relies on.
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')

test('the photo number written into a file is read back; a file without one, or with something else there, has none', async () => {
  const d = mkdtempSync(join(tmpdir(), 'flickrfetch-whose-')), one = join(d, 'one.jpg'), none = join(d, 'none.jpg')
  writeFileSync(one, JPEG); writeFileSync(none, JPEG)
  try {
    assert.equal(await photoNumberIn(none), null)
    await embedMetadata(one, { id: '52123456789', title: 'Old Mill', tags: [] } as unknown as PhotoInfo, { embedPhotoId: true } as MetadataSettings)
    assert.equal(await photoNumberIn(one), '52123456789')
  } finally { await endExifTool() }
})

test('the newest download record for a folder and name says whose it was, whatever its capitals', () => {
  openDatabase('whose346@N00')
  const size = { label: 'Original', width: 1, height: 1, limited: false }
  writePhotoRecord('111', 0, 'Old Mill', undefined, size, '/pics/Old Mill.jpg')
  assert.equal(newestRecordAt('/pics', 'old mill.JPG'), '111')
  assert.equal(newestRecordAt('/other', 'Old Mill.jpg'), null)
  assert.deepEqual(namesSavedAs('111', '/pics'), ['Old Mill.jpg'])
})
