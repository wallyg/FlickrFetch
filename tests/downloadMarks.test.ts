import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, writePhotoRecord, deletePhotoRecord, deletePhotoRecords, clearPhotoRecords, getPhotoRecordsBatch, onRecordsChanged } from '../src/main/database'

// #474: clearing download records left the downloaded marks on screen until the album was reopened. The records now say when they change, and
// every grid that shows marks looks again. #471: the mark is a status dot, filled for a full download and hollow for a smaller copy.

test.before(() => { openDatabase('marks@N00') })
test.after(() => { onRecordsChanged(null) })

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('every change to the download records is announced: a download, a reset, a clear of some, a clear of all', () => {
  let told = 0
  onRecordsChanged(() => { told++ })
  writePhotoRecord('7001', 0, 'A')
  assert.equal(told, 1, 'a download')
  deletePhotoRecord('7001')
  assert.equal(told, 2, "the photo page's Clear download record")
  writePhotoRecord('7002', 0, 'B'); writePhotoRecord('7003', 0, 'C')
  deletePhotoRecords(['7002', '7003'])
  assert.equal(told, 5, "an album's Clear download records")
  clearPhotoRecords()
  assert.equal(told, 6, "History's Clear download records")
  onRecordsChanged(null)
})

test('a listener that throws never breaks the write', () => {
  onRecordsChanged(() => { throw new Error('screen gone') })
  writePhotoRecord('7010', 0, 'Still saved')
  assert.ok(getPhotoRecordsBatch(['7010']).has('7010'))
  onRecordsChanged(null)
})

test("a video's saved original clears the smaller-copy mark left by Flickr's copy, so the dot fills in", () => {
  writePhotoRecord('7020', 0, 'Clip', '', { label: 'Flickr copy (1080p)', width: 1920, height: 1080, limited: true })
  assert.equal(getPhotoRecordsBatch(['7020']).get('7020')?.sizeLimited, true, "Flickr's copy: partly saved")
  writePhotoRecord('7020', 0, 'Clip', '', { label: 'Video Original', width: 3840, height: 2160, limited: false })
  assert.equal(getPhotoRecordsBatch(['7020']).get('7020')?.sizeLimited, false, 'the original saved: in full')
})

test('a smaller photo download after the original still leaves it marked smaller (unchanged)', () => {
  writePhotoRecord('7030', 0, 'Photo', '', { label: 'Large', width: 1024, height: 768, limited: true })
  writePhotoRecord('7030', 0, 'Photo', '', { label: 'Medium', width: 640, height: 480, limited: false })
  assert.equal(getPhotoRecordsBatch(['7030']).get('7030')?.sizeLimited, true)
})

test('the window passes the news on, gathered into one message rather than one per photo', () => {
  const main = src('src/main/index.ts')
  assert.match(main, /onRecordsChanged\(\(\) => \{\s*if \(recordsTimer\) return/)
  assert.match(main, /webContents\.send\('records:changed'\)/)
  assert.match(src('src/preload/index.ts'), /onRecordsChanged: \(cb: \(\) => void\)/)
})

// Guard (class of bug): a screen that reads download records for marks must use the shared hook, which looks again when records change
test('only the shared marks hook reads download records for grids', () => {
  const dir = join(process.cwd(), 'src/renderer/components')
  const offenders = readdirSync(dir).filter(f => f.endsWith('.tsx') && src(`src/renderer/components/${f}`).includes('getPhotoRecordsBatch'))
  assert.deepEqual(offenders, [], 'use useDownloadMarks instead: it refreshes when records change (#474)')
  const hook = src('src/renderer/hooks/useDownloadMarks.ts')
  assert.match(hook, /onRecordsChanged/)
  assert.match(hook, /\[photos, version\]/)
})

test('the grids show the dot, not the green check, and keep it while selecting', () => {
  for (const f of ['PhotoGrid.tsx', 'AlbumPhotoGrid.tsx']) {
    const s = src(`src/renderer/components/${f}`)
    assert.ok(!s.includes('downloadBadge'), `${f}: the old green check`)
    assert.ok(!/!selectMode && downloadRecords\[/.test(s), `${f}: the mark must stay while selecting`)
    assert.equal((s.match(/<DownloadDot mark=\{downloadRecords\[photo\.id\]\} \/>/g) ?? []).length, 2, `${f}: both tile layouts`)
    assert.equal((s.match(/\{photo\.title\}\{downloadRecords\[photo\.id\] && <DotRoom \/>\}/g) ?? []).length, 2, `${f}: last-word room on both hover titles`)
    assert.match(s, /useDownloadMarks\(photos\)/)
  }
  assert.match(src('src/renderer/components/PhotoGridShared.tsx'), /<DownloadDot mark=\{isDownloaded === 'part' \? 'part' : 'full'\} onTile=\{false\} \/>/)
})

test('filled for a full download, hollow for a smaller copy; partly saved comes from the smaller-copy mark', () => {
  const dot = src('src/renderer/ui/DownloadDot.tsx')
  assert.match(dot, /mark === 'full'\s*\? \{ background: 'var\(--ff-success\)' \}\s*: \{ background: 'var\(--ff-white\)', border: '3px solid var\(--ff-success\)' \}/)
  assert.match(src('src/renderer/hooks/useDownloadMarks.ts'), /rec\.sizeLimited \? 'part' : 'full'/)
})
