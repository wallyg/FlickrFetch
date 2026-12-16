import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdtempSync, statSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { isNsid, isFlickrPicture } from '../src/shared/nsid'

// #556: care of kept lists of other people's photos
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

test('one account-ID check, used everywhere a page sends an account ID', () => {
  assert.ok(isNsid('12345678@N02'))
  assert.ok(isNsid('a-b_c@N00'))
  assert.ok(!isNsid("1@N01' OR 1=1 --"))
  assert.ok(!isNsid('1@N01\nx'))
  assert.ok(!isNsid(12))
  assert.ok(!isNsid('x'.repeat(50) + '@N01'))
  const copies = readdirSync(join(process.cwd(), 'src/main')).filter(f => f.endsWith('.ts') && /\/\^\[\\w-\]\+@N\\d\+\$\//.test(read(`src/main/${f}`)))
  assert.deepEqual(copies, [], 'use isNsid from src/shared/nsid.ts')
})

test('the Map reads a kept person with the account ID as a bound value, never in the query text', () => {
  const m = read('src/main/mapPoints.ts')
  assert.match(m, /FROM kept_photo WHERE owner = \?\)`/)
  assert.doesNotMatch(m, /owner = '\$\{/)
  assert.match(m, /loadPoints\(db, KEPT_POINTS, \[f\.owner\]\)/)
  assert.match(read('src/main/dateViews.ts'), /if \(!isNsid\(owner\)\) throw new Error\('Not a Flickr account'\)/, 'the one view that must hold the ID checks it again first')
})

test('a kept person\'s picture address is kept only when it is Flickr\'s', async () => {
  assert.ok(isFlickrPicture('https://live.staticflickr.com/5/buddyicons/1@N01.jpg'))
  assert.ok(isFlickrPicture('https://farm5.staticflickr.com/x.jpg'))
  assert.ok(!isFlickrPicture('https://example.com/x.jpg'))
  assert.ok(!isFlickrPicture('https://staticflickr.com.example.net/x.jpg'))
  assert.ok(!isFlickrPicture('http://live.staticflickr.com/x.jpg'))
  const Database = (await import('better-sqlite3')).default
  const { keptTables, addKept, listKept } = await import('../src/main/keptPeople')
  const db = new Database(':memory:')
  keptTables(db)
  addKept(db, { nsid: '1@N01', username: 'a', avatarUrl: 'https://example.com/track.gif' }, 1)
  addKept(db, { nsid: '2@N01', username: 'b', avatarUrl: 'https://live.staticflickr.com/1/buddyicons/2@N01.jpg' }, 1)
  const by = Object.fromEntries(listKept(db).map(p => [p.nsid, p.avatarUrl]))
  assert.equal(by['1@N01'], '')
  assert.equal(by['2@N01'], 'https://live.staticflickr.com/1/buddyicons/2@N01.jpg')
})

test('removing a list empties the database\'s side journal, so removed rows don\'t linger there', async () => {
  const Database = (await import('better-sqlite3')).default
  const { keptTables, keptRowFrom, addKept, replaceKept, forgetKept } = await import('../src/main/keptPeople')
  const dir = mkdtempSync(join(tmpdir(), 'ff-kept-'))
  try {
    const file = join(dir, 'test.db')
    const db = new Database(file)
    db.pragma('journal_mode = WAL')
    keptTables(db)
    addKept(db, { nsid: '1@N01', username: 'someone' }, 1)
    const rows = Array.from({ length: 300 }, (_, i) => keptRowFrom({ id: String(1000 + i), title: `Photo ${i}`, url_q: 'https://live.staticflickr.com/x_q.jpg' })!)
    replaceKept(db, '1@N01', rows, 100)
    forgetKept(db, '1@N01')
    const wal = `${file}-wal`
    assert.ok(!existsSync(wal) || statSync(wal).size === 0, `the journal still holds ${existsSync(wal) ? statSync(wal).size : 0} bytes`)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('Find by photo ID counts a photo as yours only when FlickrFetch is sure', () => {
  assert.match(read('src/renderer/components/PhotoGrid.tsx'), /setIdPeekNotMine\(!\(info\.ownerNsid && me && info\.ownerNsid === me\)\)/)
})

test('a list more than a day old refreshes when its tab opens, once a run, and a month-old list says so; Remove list mentions Time Machine', () => {
  const k = read('src/renderer/components/KeptTabs.tsx')
  assert.match(k, /if \(!active \|\| !kept \|\| kept\.refreshedAt === null \|\| kept\.reading \|\| busy \|\| openedRefresh\.has\(kept\.nsid\)\) return/)
  assert.match(k, /if \(Date\.now\(\) - kept\.refreshedAt < DAY_MS\) return/)
  assert.match(k, /export const STALE_AFTER_MS = 30 \* DAY_MS/)
  assert.match(k, /\. Some may have changed or been made private since\./)
  assert.match(k, /On This Day and Timeline tabs will be empty until you click their Show button again\. Nothing changes on Flickr\. Time Machine backups of this Mac may still have an older copy\./)
  assert.doesNotMatch(read('src/main/keptPeople.ts'), /DELETE FROM kept_photo WHERE refreshed_at|stale.*DELETE/i, 'never dropped silently')
})
