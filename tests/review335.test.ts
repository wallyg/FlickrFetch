import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { whatChanged } from '../src/main/fixRecord'
import { detectPlaceTags, confirmPlaceTag } from '../src/main/placeTags'
import { addPhotos, memoryDb } from './helpers'
import { cleanTag } from '../src/shared/tags'

// Tags named the way Flickr names them, accents kept (the shared helper keeps plain letters only)
let nextId = 9000
function addTag(db: ReturnType<typeof memoryDb>, display: string, photos: string[]): void {
  const id = nextId++
  db.prepare('INSERT INTO tag_names (id, name, display, photo_count) VALUES (?, ?, ?, ?)').run(id, cleanTag(display), display, photos.length)
  for (const p of photos) db.prepare('INSERT OR IGNORE INTO tag_photo (photo_id, tag_id) VALUES (?, ?)').run(p, id)
}

// Fixes from the 3.35 code review

test('May not be meant to be public: making the photo private is the fix, recorded like any other', () => {
  const facts = { t: 'x', d: 0, f: 0, n: 1, loc: '', taken: '2020-01-01 10:00:00', u: 0, priv: 0 }
  assert.deepEqual(whatChanged('photos:mayBePrivate', facts, { ...facts, priv: 3 }), { before: 'public', after: 'not public' })
  assert.equal(whatChanged('photos:mayBePrivate', facts, { ...facts }), null, 'still public: nothing changed')
  const old = { t: 'x', d: 0, f: 0, n: 1, loc: '', taken: '2020-01-01 10:00:00', u: 0 }   // seen before privacy was recorded
  // UAT 3.36: the check only ever lists public photos, so a planned one that is no longer public was made private, whatever was noted before
  assert.deepEqual(whatChanged('photos:mayBePrivate', old, { ...old, priv: 3 }), { before: 'public', after: 'not public' }, 'planned before privacy was noted: still the fix')
  assert.deepEqual(whatChanged('photos:mayBePrivate', { ...facts, priv: 3 }, { ...facts, priv: 3 }), { before: 'public', after: 'not public' }, 'its note was re-saved while stuck: still the fix')
})

test('No country or state tag: an accented tag you confirmed counts, so its photos are not listed', () => {
  const db = memoryDb()
  const MX = { lat: 19.43, lon: -99.13 }
  const mx = Array.from({ length: 30 }, (_, i) => `mx${i}`)
  addPhotos(db, [...mx.map(id => ({ id, ...MX })), { id: 'mjA', ...MX }, { id: 'mjB', ...MX }, { id: 'gap', ...MX }])
  addTag(db, 'Mexico', mx)
  addTag(db, 'Méjico', ['mjA', 'mjB'])
  confirmPlaceTag(db, 'country:Mexico', 'Méjico')
  const r = detectPlaceTags(db, 'public')
  const row = r.drafts.find(d => d.place.name === 'Mexico')!
  assert.deepEqual(r.photoIds.get(row.tag), ['gap'])
  assert.ok(r.owned.has('gap|méjico'), 'Photos missing a tag leaves the confirmed tag to this check')
})

test('No country or state tag: an accented name tag counts as the place\'s own name', () => {
  const db = memoryDb()
  const MX = { lat: 19.43, lon: -99.13 }
  const mx = Array.from({ length: 30 }, (_, i) => `mx${i}`)
  addPhotos(db, [...mx.map(id => ({ id, ...MX })), { id: 'gap', ...MX }])
  addTag(db, 'México', mx.slice(0, 10))   // on a third of the photos: counts only as the place's name, not as its most used tag
  addTag(db, 'tacos', mx)
  const row = detectPlaceTags(db, 'public').drafts.find(d => d.place.name === 'Mexico')!
  assert.deepEqual(row.place.tags, ['Mexico'])
})

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('a place row\'s photo strip is read again after its tag is confirmed, so Add never sends photos that already have it', () => {
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /useEffect\(\(\) => \{ setPhotos\(null\); setTicked\(new Set\(\)\) \}, \[f\.display, f\.count\]\)/)
})

test('"N photos left this list" counts with the same year and reason filters as the list', () => {
  assert.match(src('src/renderer/components/HealthPanel.tsx'), /listHealthPhotos\(\{ condition, status, search: typed, sort, year: year \|\| undefined, album: album\?\.id, reason: REASON_MENU\[condition\] && reason \? reason : undefined, offset: 0, limit: 1 \}\)/)
})

test('opening a new check\'s list takes its New label away even before the saved labels have loaded', () => {
  assert.match(src('src/renderer/ui/newChecks.tsx'), /export function openedCheck\(id: string\): void \{\n  void load\(\)\.then\(/)
})
