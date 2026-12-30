import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { tagsOnPhotos } from '../src/main/tagEdit'
import { tagsToPick } from '../src/renderer/components/tagListShared'

// 3.42: a search and a sort in "Remove a tag from N photos" (#747)
const src = (rel: string): string => readFileSync(join(process.cwd(), 'src', rel), 'utf8')
const TAGS = [{ tag: 'Old Mill', photos: 3 }, { tag: 'Lakeport', photos: 9 }, { tag: 'Café Lune', photos: 3 }, { tag: 'mill pond', photos: 1 }]
const names = (text: string, sort: 'count' | 'alpha'): string[] => tagsToPick(TAGS, text, sort).map(t => t.tag)

test('the list is most photos first, then A to Z, or A to Z only (#747)', () => {
  assert.deepEqual(names('', 'count'), ['Lakeport', 'Café Lune', 'Old Mill', 'mill pond'])
  assert.deepEqual(names('', 'alpha'), ['Café Lune', 'Lakeport', 'mill pond', 'Old Mill'])
  assert.equal(TAGS[0].tag, 'Old Mill', 'the list it was given is left as it was')
})

test('the search matches like the Tags screen: capitals, spaces and accents ignored (#747)', () => {
  assert.deepEqual(names('MILL', 'count'), ['Old Mill', 'mill pond'])
  assert.deepEqual(names('oldmill', 'alpha'), ['Old Mill'])
  assert.deepEqual(names('cafe l', 'alpha'), ['Café Lune'])
  assert.deepEqual(names('harbor', 'count'), [])
})

test('every tag on the photos reaches the search, not only the first 200 (#747)', () => {
  openDatabase('picktag342@N00')
  const d = getDb()!
  d.exec(`CREATE TABLE IF NOT EXISTS tag_names (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, photo_count INTEGER NOT NULL DEFAULT 0, display TEXT);
    CREATE TABLE IF NOT EXISTS tag_photo (tag_id INTEGER NOT NULL, photo_id TEXT NOT NULL, PRIMARY KEY (tag_id, photo_id)) WITHOUT ROWID;`)
  for (let i = 1; i <= 350; i++) { d.prepare('INSERT INTO tag_names (id, name, photo_count) VALUES (?, ?, 1)').run(i, `tag${i}`); d.prepare('INSERT INTO tag_photo VALUES (?, ?)').run(i, '11') }
  assert.equal(tagsOnPhotos(['11']).length, 350)
})

test('⌘F goes to the search, Esc empties it before it closes the card, and a cut list says so (#747)', () => {
  const pick = src('renderer/components/PickTag.tsx')
  assert.match(pick, /useFindShortcut\(true, find\)/)
  assert.match(pick, /e\.key === 'Escape' && text\) \{ e\.stopPropagation\(\); setText\(''\) \}/)
  assert.match(pick, /Showing the first \$\{rows\.length\.toLocaleString\('en-US'\)\} of/)
  assert.match(src('renderer/components/EditTagCard.tsx'), /<PickTag tags=\{shared\}/)
})
