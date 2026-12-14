import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// 3.31: the date a photo went onto Flickr is "Uploaded" everywhere people read it, as on Flickr's own photo pages ("Uploaded on …").
// "Posted" and "Uploaded" had drifted apart (Discover and the Map said Posted, the dashboard Uploaded). Code names like 'posted' stay.
const files = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [] })

test('no text people read calls the upload date "posted"', () => {
  const root = process.cwd()
  const bad: string[] = []
  for (const f of files(join(root, 'src/renderer')).filter(f => !f.endsWith('changelog.ts'))) {   // old What's New entries keep their words
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return
      // the word inside quotes or between tags, with a capital or after "Date", "Newest" or "Oldest"
      if (/['"`>]\s*(?:Posted\b|Date posted|Newest posted|Oldest posted)/.test(line)) bad.push(`${f.slice(root.length + 1)}:${i + 1}: ${line.trim().slice(0, 100)}`)
    })
  }
  assert.deepEqual(bad, [])
})

test('the switches say Taken / Uploaded, and the sort menus Date uploaded / Date taken', () => {
  const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
  for (const f of ['src/renderer/components/PhotoGrid.tsx', 'src/renderer/components/AlbumPhotoGrid.tsx', 'src/renderer/components/DiscoverGroups.tsx', 'src/renderer/components/DiscoverPeople.tsx']) {
    const s = read(f)
    assert.match(s, /'Taken' : 'Uploaded'/, f)
    assert.match(s, />Date uploaded \(newest\)<\/option>/, f)
  }
  assert.match(read('src/renderer/components/MapPanel.tsx'), /'Taken' : 'Uploaded'/)
  assert.match(read('src/renderer/components/PhotoDetail.tsx'), /Date uploaded: /)
})
