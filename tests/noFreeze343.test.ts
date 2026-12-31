import { answers, asked, replies } from './pretendFlickr'
import test, { before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { openDatabase, closeDatabase, getDb } from '../src/main/database'
import { saveToken } from '../src/main/auth'
import { forgetOwnerNsid } from '../src/main/owner'
import { loadSecrets } from '../src/main/secretStore'
import { allAtOnce, eachLink, inSteps, pace, type Steps } from '../src/main/steps'
import { checksHeld, checkTime } from '../src/main/checkTime'
import { healthList, healthSet, settlePlan, titleSpellingReady } from '../src/main/photoHealth'
import { lookForFixes, lookSlowly } from '../src/main/healthPlan'
import { noteText } from '../src/main/textEdit'
import { freshChecks } from '../src/main/freshChecks'
import { getTagIndexStatus, onUpdateEnd, photosLeft, scanRunning, startTagScan, stopTagScan, updateAfterTitles } from '../src/main/tagIndex'
import { addTarget, auditList, auditPhotoIds, auditSet, auditSummary, overviewSlowly, tagChecksReady } from '../src/main/tagAudit'
import { setSpellRunner } from '../src/main/spellChecker'
import { registerLongEdit } from '../src/main/longEdit'
import { addAlbum, addPhotos, addTag, libraryTables } from './helpers'

// No freeze after a save (#746, 3.43): the lists are worked out again a little at a time after an update, and swapped in together. The five tests Vera asked
// for are here (docs/reviews/security-3.43-start.md). A real update runs each time, against a pretend Flickr. Everything is made up.

const db = (): NonNullable<ReturnType<typeof getDb>> => getDb()!
const meta = (key: string, value: string): void => { db().prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))
const until = async (what: string, ok: () => boolean): Promise<void> => { for (let i = 0; i < 1000; i++) { if (ok()) return; await sleep(2) } assert.fail(`never happened: ${what}; sent ${JSON.stringify(sent)}, errors ${JSON.stringify(errors)}, asked ${JSON.stringify(asked)}, due ${JSON.stringify(due)}`) }
type Photo = { id: string; title: string; tags: string }
let errors: unknown[] = [], changed: Photo[] = [], sent: string[] = [], due: boolean[] = [], hold = false, atDone: (() => void) | null = null
const win = (): never => ({ webContents: { send: (channel: string, p?: { phase?: string }) => {
  if (p?.phase === 'error') errors.push((p as { error?: string }).error)
  sent.push(p?.phase ? `${channel}:${p.phase}` : channel)
  if (p?.phase === 'done' && atDone) { const f = atDone; atDone = null; f() }
} } }) as never
const ready = (): boolean => sent.includes('checks:ready')
const asFlickr = (p: Photo): Record<string, unknown> => ({ id: p.id, title: p.title, tags: p.tags, lastupdate: '5', ispublic: 1, datetaken: `2012-01-01 00:00:00`, latitude: 0, longitude: 0, media: 'photo', dateupload: '1', description: { _content: '' } })
const typos = (): string[] => auditList({ category: 'typo', status: 'open', offset: 0, limit: 100 } as never).rows.map(r => r.tag).sort()
/** The list once the Mac's spell checker has answered about any new word. */
const settled = async (want: string[]): Promise<void> => { for (let i = 0; i < 100 && JSON.stringify(typos()) !== JSON.stringify(want); i++) await sleep(5); assert.deepEqual(typos(), want) }
const p = (n: number): string => String(1000 + n)
// 62 photos of a made-up town: one tag with two letters swapped, and one photo with NY but not New York
const TYPED: Record<string, string> = { lakeportharbor: 'Lakeport Harbor', ny: 'NY', newyork: 'New York', lakeportpier: 'Lakeport Pier', lakeportgate: 'Lakeport Gate', lakeportmill: 'Lakeport Mill', lakeportbay: 'Lakeport Bay', lakeportroad: 'Lakeport Road',
  oldharbor: 'Old Harbor', bigharbor: 'Big Harbor', eastharbor: 'East Harbor', westharbor: 'West Harbor', lakeprotharbor: 'Lakeprot Harbor', lakeporthabror: 'Lakeport Habror', zebra: 'Zebra' }
const own = ['lakeportpier', 'lakeportgate', 'lakeportmill', 'lakeportbay', 'lakeportroad', 'oldharbor', 'bigharbor', 'eastharbor', 'westharbor'], usual = 'lakeportharbor ny newyork'
const SWAP = 'lakeprotharbor', NEW = 'lakeporthabror'
const start = (): Photo[] => Array.from({ length: 62 }, (_, i) => ({ id: p(i), title: `Street ${i}`, tags: i === 61 ? 'ny' : i === 20 ? `ny newyork ${SWAP}` : [usual, own[i]].filter(Boolean).join(' ') }))
let onFlickr = new Map<string, Photo>()
/** Changes these photos on Flickr. */
const change = (...l: Photo[]): void => { changed = l; for (const x of l) onFlickr.set(x.id, x) }

before(async () => {
  const flip = (t: string): string => t.split('').reverse().join('')
  Object.assign(safeStorage, { isEncryptionAvailable: () => true, encryptString: (t: string) => Buffer.from(flip(t), 'utf-8'), decryptString: (b: Buffer) => flip(b.toString('utf-8')) })
  await loadSecrets([]); setSpellRunner(async words => new Map(words.map(w => [w, !/lakeprot|habror/i.test(w)])))
  saveToken({ accessToken: 'a', accessTokenSecret: 'b', nsid: '1@N01', username: 'me', realname: 'Me', perms: 'read' }); forgetOwnerNsid()
  replies['flickr.photos.recentlyUpdated'] = () => ({ photos: { pages: 1, total: changed.length, photo: changed.map(asFlickr) } })
  replies['flickr.people.getPhotos'] = () => ({ photos: { pages: 1, total: 62, photo: [] } })
  replies['flickr.tags.getListUserRaw'] = () => ({ who: { tags: { tag: [...new Set([...onFlickr.values()].flatMap(x => x.tags.split(' ')))].map(clean => ({ clean, raw: [{ _content: TYPED[clean] ?? clean }] })) } } })
  onUpdateEnd({ starting: freshChecks.starting, due: (d, since, done, getWindow) => { due.push(since.onlyWords); if (!hold) freshChecks.due(d, since, done, getWindow) } })
})

let n = 0
beforeEach(async () => {
  openDatabase(`fresh${++n}@N00`); libraryTables(db())
  changed = []; sent = []; due = []; hold = false; atDone = null; pace.slice = 12; pace.rest = 4; answers.afterMs = 0
  const all = start()
  onFlickr = new Map(all.map(x => [x.id, x]))
  addPhotos(db(), all.map((x, i) => ({ id: x.id, title: x.title, taken: `20${10 + (i % 12)}-01-01` })))
  for (const [clean, typed] of Object.entries(TYPED)) { const on = all.filter(x => x.tags.split(' ').includes(clean)).map(x => x.id); if (on.length) addTag(db(), typed, on) }
  addAlbum(db(), 'A', 'Lakeport', all.map(x => x.id))
  getTagIndexStatus()
  const put = db().prepare('INSERT OR REPLACE INTO tag_indexed_photo (photo_id, last_update, scan_id) VALUES (?, 1, 1)'); for (const x of all) put.run(x.id)
  db().prepare('UPDATE photo_meta SET has_tags = 1, tags_verified = 1').run()
  for (const [k, v] of [['last_scan_start', '1'], ['scan_id', '1'], ['last_scan_at', '1000'], ['has_photo_meta', '1'], ['has_spellings', '1']]) meta(k, v)
  // Once through first, so the photos and the spellings are as an update leaves them, then the lists are opened, as on Health Check
  change(...all)
  await update(); changed = []; sent = []; due = []; auditSummary(); await settled([SWAP]); asked.length = 0
})
async function update(): Promise<void> { sent = []; startTagScan('refresh', win, true, true); await until('ready', ready) }

test('the same answer all at once and in steps; stopping gives nothing at all', async () => {
  pace.slice = 0; pace.rest = 0
  function* count(): Steps<number> { let t = 0; for (let i = 0; i < 500; i++) { t += i; yield } return t }
  assert.equal(allAtOnce(count()), 124750); assert.deepEqual(await inSteps(count(), () => false), { value: 124750 })
  let looks = 0; assert.equal(await inSteps(count(), () => ++looks > 1), null)
  const links: string[] = []; allAtOnce(eachLink(db(), (photo, tag) => { links.push(`${photo}|${tag}`) }))
  assert.deepEqual([...links].sort(), (db().prepare('SELECT photo_id, tag_id FROM tag_photo').all() as { photo_id: string; tag_id: number }[]).map(r => `${r.photo_id}|${r.tag_id}`).sort())
})

test('a title saved here: only titles changed, so the tag checks are kept, and the lists catch up once', async () => {
  const was = JSON.stringify(auditList({ category: 'typo', status: 'open', offset: 0, limit: 100 } as never).rows)
  change({ id: p(5), title: 'A new title', tags: `${usual} ${own[5]}` })
  await update()
  assert.deepEqual(due, [true]); assert.equal(sent.filter(s => s === 'checks:ready').length, 1); assert.equal(checksHeld(db()), false)
  assert.equal(JSON.stringify(auditList({ category: 'typo', status: 'open', offset: 0, limit: 100 } as never).rows), was)
  assert.equal(getTagIndexStatus().checksAt, getTagIndexStatus().lastScanAt)
})

test('Vera 1: a tag changed on Flickr during a title edit still reaches the tag checks', async () => {
  assert.deepEqual(typos(), [SWAP])
  change({ id: p(5), title: 'A new title', tags: `${usual} ${own[5]}` }, { id: p(30), title: 'Street 30', tags: `ny newyork ${NEW}` })
  hold = true; sent = []; startTagScan('refresh', win, true, true); await until('due', () => due.length === 1)
  assert.deepEqual(due, [false])
  assert.equal(checksHeld(db()), true); assert.deepEqual(typos(), [SWAP], 'the old list stays until the new one is ready')
  assert.notEqual(getTagIndexStatus().checksAt, getTagIndexStatus().lastScanAt, 'Health Check is told which update its lists are for')
  hold = false; changed = []; await update()
  assert.deepEqual(due, [false, false], 'what the update before found is still owed'); await settled([NEW, SWAP])
})

test('a photo given a tag you already use is a tag change too, though no spelling is new', async () => {
  change({ id: p(61), title: 'Street 61', tags: 'ny newyork' })
  await update()
  assert.deepEqual(due, [false]); assert.equal(addTarget('newyork', 'missing'), null)
})

test('Vera 2: while the lists catch up, a photo that changed gets nothing from an old one', async () => {
  assert.deepEqual(addTarget('newyork', 'missing')?.ids, [p(61)])
  change({ id: p(61), title: 'Street 61', tags: 'ny newyork' })
  hold = true; startTagScan('refresh', win, true, true); await until('due', () => due.length === 1)
  assert.deepEqual(auditPhotoIds('newyork', 'missing'), [p(61)], 'still on the old list'); assert.deepEqual(addTarget('newyork', 'missing')?.ids, [])
  change({ id: p(5), title: 'Another photo', tags: `${usual} ${own[5]}` }); startTagScan('refresh', win, true, true); await until('due', () => due.length === 2)
  assert.deepEqual(addTarget('newyork', 'missing')?.ids, [], 'nor after a second update, while the lists still wait')
  hold = false; changed = []; await update()
  assert.equal(addTarget('newyork', 'missing'), null)
})

test('Vera 3: a tag that went and a new one given its number never swap photos', async () => {
  const id = (name: string): number | undefined => (db().prepare('SELECT id FROM tag_names WHERE name = ?').get(name) as { id: number } | undefined)?.id
  const old = id(SWAP)
  hold = true
  change({ id: p(20), title: 'Street 20', tags: usual }); startTagScan('refresh', win, true, true); await until('due', () => due.length === 1)
  change({ id: p(40), title: 'Street 40', tags: `${usual} zebra` }); startTagScan('refresh', win, true, true); await until('due', () => due.length === 2)
  assert.equal(id('zebra'), old, 'the number was used again'); assert.deepEqual(typos(), [SWAP])
  assert.deepEqual(auditPhotoIds(SWAP, 'typo'), [])
  for (const f of ['src/main/tagAudit.ts']) assert.doesNotMatch(readFileSync(join(process.cwd(), f), 'utf-8'), /cache\??\.ids/, 'a kept tag number is never used')
})

test('Vera 4: signing out, or another account, in the middle leaves nothing behind', async () => {
  pace.slice = 0; pace.rest = 2
  change({ id: p(30), title: 'Street 30', tags: `ny newyork ${NEW}` })
  startTagScan('refresh', win, true, true); await until('due', () => due.length === 1)
  assert.equal(checksHeld(db()), true); sent = []
  closeDatabase(); openDatabase(`other${n}@N00`); libraryTables(db()); meta('last_scan_at', '7')
  await sleep(60)
  assert.deepEqual(sent, []); assert.equal(checksHeld(db()), false); assert.equal(checkTime(db(), 'last_scan_at'), '7'); assert.deepEqual(typos(), [])
})

test('Vera 5: the lists worked out in steps are the lists worked out at once', async () => {
  change(...Array.from({ length: 12 }, (_, i) => ({ id: p(i), title: `Lakeport - Pier ${i}`, tags: i % 2 ? `ny lakeportpier ${i === 1 ? NEW : ''}`.trim() : `${usual} bigharbor lakeportharbors` })))
  await update()
  const all = (): string => JSON.stringify(['typo', 'plural', 'missing', 'spelling', 'junk', 'variant', 'possessive', 'placetag', 'several'].map(category => auditList({ category, status: 'open', offset: 0, limit: 500 } as never).rows))
  await settled([NEW, SWAP]); const steps = all(); meta('last_scan_at', String(Date.now() + 5000)); assert.equal(all(), steps); assert.ok(steps.length > 200)
})

test('an update in the middle of catching up stops it, and what it was working on isn\'t forgotten', async () => {
  pace.slice = 0; pace.rest = 2
  change({ id: p(30), title: 'Street 30', tags: `ny newyork ${NEW}` })
  startTagScan('refresh', win, true, true); await until('due', () => due.length === 1)
  sent = []; answers.afterMs = 200; change({ id: p(31), title: 'Only a title', tags: usual }); startTagScan('refresh', win, true, true); await until('due', () => due.length === 2)
  assert.equal(ready(), false, 'nothing swapped in while the library was being read'); await until('ready', ready)
  assert.deepEqual(due, [false, false]); await settled([NEW, SWAP]); assert.equal(sent.filter(s => s === 'checks:ready').length, 1)
})

test('titles being fixed stop it, and the update when they end brings the lists up to date', async () => {
  pace.slice = 0; pace.rest = 2
  let fixing = true
  registerLongEdit('titles', () => fixing)
  try {
    fixing = false; change({ id: p(30), title: 'Street 30', tags: `ny newyork ${NEW}` })
    atDone = () => { setTimeout(() => { fixing = true }, 6) }
    startTagScan('refresh', win, true, true); await until('due', () => due.length === 1); await sleep(600)
    assert.equal(ready(), false); assert.equal(checksHeld(db()), true); assert.deepEqual(typos(), [SWAP])
    fixing = false; changed = []; await update(); await settled([NEW, SWAP])
  } finally { registerLongEdit('titles', () => false) }
})

test('the checks kept after a title change never read a title, a description or an album', () => {
  for (const f of ['pluralTags', 'possessiveTags', 'nameVariants', 'placeTags']) assert.doesNotMatch(readFileSync(join(process.cwd(), `src/main/${f}.ts`), 'utf-8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''), /\b(title|description|album|album_photo)\b/, f)
  const t = readFileSync(join(process.cwd(), 'src/main/tagAudit.ts'), 'utf-8'), base = t.slice(t.indexOf('function* baseSteps('), t.indexOf('const runonsAnswered'))
  assert.doesNotMatch(base, /title|album/i)
})

// The three tests Vera asked for on the finished code (docs/reviews/security-3.43-built.md)
const planned = (): string[] => (db().prepare("SELECT photo_id AS id FROM photo_health_state WHERE condition = 'titleSpelling' AND status = 'plan'").all() as { id: string }[]).map(r => r.id)
const fixes = (): number => (db().prepare("SELECT COUNT(*) AS n FROM health_fix WHERE check_id = 'photos:titleSpelling'").get() as { n: number }).n
/** Photo 10 has two misspelled words in its title, is on the plan, and the look has seen it. */
const planTwoWords = async (): Promise<void> => {
  change({ id: p(10), title: 'Lakeprot Habror', tags: usual }, ...Array.from({ length: 45 }, (_, i) => ({ id: p(12 + i), title: `Lakeport Harbor view ${i}`, tags: i === 8 ? `ny newyork ${SWAP}` : usual }))); await update(); await titleSpellingReady()
  assert.deepEqual(healthList({ condition: 'titleSpelling', status: 'open', offset: 0, limit: 10 } as never).rows.map(r => r.photoId), [p(10)])
  healthSet({ condition: 'titleSpelling', photoId: p(10), status: 'plan' } as never); lookForFixes(); sent = []; due = []; changed = []
  assert.deepEqual(planned(), [p(10)])
}

test('Vera, built 1: a planned title that is still misspelled stays on the plan while the lists catch up', async () => {
  await planTwoWords()
  change({ id: p(10), title: 'Lakeport Habror', tags: usual })
  hold = true; startTagScan('refresh', win, true, true); await until('due', () => due.length === 1)
  settlePlan('titleSpelling'); assert.equal(lookForFixes(), 0); assert.deepEqual(planned(), [p(10)]); assert.equal(fixes(), 0)
  hold = false; changed = []; await update(); await titleSpellingReady(); settlePlan('titleSpelling'); lookForFixes()
  assert.deepEqual(planned(), [p(10)]); assert.equal(fixes(), 0)
})

test('Vera, built 2: an Add leaves out the photos an update has read, while it is still going and when it never finished', async () => {
  assert.deepEqual(addTarget('newyork', 'missing')?.ids, [p(61)])
  change({ id: p(61), title: 'Street 61', tags: 'zebra' })
  // Stopped after the first of two pages: that page's photos are saved, but the update never finishes
  const page = replies['flickr.photos.recentlyUpdated'], raw = replies['flickr.tags.getListUserRaw']
  replies['flickr.photos.recentlyUpdated'] = () => { stopTagScan(); return { photos: { pages: 2, total: 2, photo: changed.map(asFlickr) } } }
  try { startTagScan('refresh', win, true, true); await until('over', () => !scanRunning()) } finally { replies['flickr.photos.recentlyUpdated'] = page }
  assert.deepEqual(due, []); assert.deepEqual(auditPhotoIds('newyork', 'missing'), [p(61)], 'the list is still the old one')
  assert.deepEqual(addTarget('newyork', 'missing')?.ids, [], 'never finished')
  // The photos are saved first, then Flickr is asked about spellings
  await update(); change({ id: p(61), title: 'Street 61', tags: 'ny' }); await update(); assert.deepEqual(addTarget('newyork', 'missing')?.ids, [p(61)])
  change({ id: p(61), title: 'Street 61', tags: 'zebra' })
  const during: (string[] | undefined)[] = []
  replies['flickr.tags.getListUserRaw'] = q => { during.push(addTarget('newyork', 'missing')?.ids); return raw(q) }
  try { await update() } finally { replies['flickr.tags.getListUserRaw'] = raw }
  assert.deepEqual(during[0], [], 'still going'); assert.equal(addTarget('newyork', 'missing'), null)
})

test('Vera, built 3: a title saved during the look is still noted as fixed, and the look waits while titles are being fixed', async () => {
  await planTwoWords()
  db().prepare("DELETE FROM health_fix_state WHERE key = 'stamp'").run()
  pace.slice = 0; pace.rest = 1
  const look = lookSlowly(() => false); await sleep(12)
  noteText(db(), p(10), { title: 'Lakeport Harbor', description: '' }); await look
  assert.equal(fixes(), 1); assert.deepEqual(planned(), [])
  db().prepare("DELETE FROM health_fix_state WHERE key = 'stamp'").run()
  registerLongEdit('titles', () => true)
  try { lookForFixes(); await lookSlowly(() => false); assert.equal(db().prepare("SELECT 1 FROM health_fix_state WHERE key = 'stamp'").get(), undefined) } finally { registerLongEdit('titles', () => false) }
})

test('a photo deleted on Flickr leaves the tag checks after a Rebuild, though nothing else changed; so does one a download finds gone', async () => {
  assert.deepEqual(addTarget('newyork', 'missing')?.ids, [p(61)])
  const was = replies['flickr.people.getPhotos'], left = [...onFlickr.values()].filter(x => x.id !== p(61))
  replies['flickr.people.getPhotos'] = () => ({ photos: { pages: 1, total: left.length, photo: left.map(asFlickr) } })
  replies['flickr.photosets.getList'] = () => ({ photosets: { pages: 1, photoset: [] } }); replies['flickr.collections.getTree'] = () => ({ collections: { collection: [] } })
  sent = []; startTagScan('full', win, true, true); await until('ready', () => ready() && !scanRunning()); replies['flickr.people.getPhotos'] = was
  assert.deepEqual(errors, []); assert.deepEqual(due, [false]); assert.equal(addTarget('newyork', 'missing'), null)
  due = []; photosLeft(); await update(); assert.deepEqual(due, [false])
  assert.match(readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf-8'), /if \(removed\) \{ photosLeft\(\)/)
})

test('the overview asked for after a mark is counted after it, not shared with a count that began before', async () => {
  pace.slice = 0
  const before = overviewSlowly(); await sleep(6)
  auditSet({ tag: SWAP, category: 'typo', status: 'fine' } as never)
  const [a, b, c] = await Promise.all([before, overviewSlowly(), overviewSlowly()]), typo = (o: typeof a): number | undefined => o.byType.find(r => r.category === 'typo')?.open
  assert.notEqual(a, b, 'a count of its own'); assert.equal(b, c, 'those who ask while waiting share the next one'); assert.equal(typo(b), 0); assert.equal(b.fine, 1)
  assert.match(readFileSync(join(process.cwd(), 'src/renderer/components/LibraryOverview.tsx'), 'utf-8'), /if \(asked === forgotten\) lastOverview =/, 'numbers asked for before a mark are not remembered')
})

test('Update pressed while the short update after a save is going: a whole one follows at once, shown as one, with albums read too', async () => {
  replies['flickr.photosets.getList'] = () => ({ photosets: { pages: 1, photoset: [] } }); replies['flickr.collections.getTree'] = () => ({ collections: { collection: [] } })
  meta('has_albums_37', '1'); meta('last_sweep_day', new Date().toDateString())   // no look for deleted photos today
  change({ id: p(5), title: 'A new title', tags: `${usual} ${own[5]}` })
  answers.afterMs = 20; sent = []; startTagScan('refresh', win, true, true); await sleep(5)
  assert.ok(!asked.includes('flickr.photosets.getList'))
  assert.deepEqual(startTagScan('refresh', win), { started: true }); assert.equal(getTagIndexStatus().scanning, true)
  await until('ready', () => ready() && !scanRunning())
  assert.equal(asked.filter(a => a === 'flickr.photos.recentlyUpdated').length, 2); assert.ok(asked.includes('flickr.photosets.getList'), 'the albums were read')
  assert.equal(sent.filter(x => x === 'tags:scanProgress:done').length, 1, 'one update on screen'); assert.deepEqual(errors, [])
  answers.afterMs = 0; asked.length = 0; await update(); assert.equal(asked.filter(a => a === 'flickr.photos.recentlyUpdated').length, 1, 'only that once')
})

test('Update pressed during the short update never starts the whole one while titles are being fixed: it waits for them, whichever came first', async () => {
  let fixing = false; registerLongEdit('titles', () => fixing)
  meta('has_albums_37', '1'); meta('last_sweep_day', new Date().toDateString())   // no look for deleted photos today
  const reads = (): number => asked.filter(a => a === 'flickr.photos.recentlyUpdated').length
  try {
    for (const first of ['Update', 'titles'] as const) {
      change({ id: p(5), title: `Another title, ${first} first`, tags: `${usual} ${own[5]}` })
      answers.afterMs = 20; sent = []; asked.length = 0; startTagScan('refresh', win, true, true); await sleep(5)
      if (first === 'Update') { startTagScan('refresh', win); fixing = true } else { fixing = true; assert.throws(() => startTagScan('refresh', win), /the library update will wait/) }
      await until('the short one to end', () => !scanRunning()); await sleep(30)
      assert.equal(reads(), 1, `${first} first: only the short one read anything`); assert.ok(!asked.includes('flickr.photosets.getList'))
      assert.equal(sent.filter(x => x === 'tags:scanProgress:done').length, 1, 'the screen is told that one ended')
      fixing = false; updateAfterTitles(win)
      await until('the whole one', () => reads() === 2 && ready() && !scanRunning())
      assert.ok(asked.includes('flickr.photosets.getList'), 'the whole one ran when the titles were done')
    }
  } finally { answers.afterMs = 0; registerLongEdit('titles', () => false) }
})

// 3.49: the first look at Health Check after opening FlickrFetch held everything else up for several seconds
test('the first time the tag lists are asked for they are worked out a little at a time too, with the same answer, and once however many ask', async () => {
  const same = (): string => JSON.stringify([auditSummary().byType, typos()])
  const want = same()
  closeDatabase(); openDatabase(`fresh${n}@N00`); pace.slice = 0; pace.rest = 1
  let others = 0; const beat = setInterval(() => { others++ }, 1)
  const asks = [tagChecksReady(), tagChecksReady()]
  assert.equal(asks[0], asks[1], 'one piece of work for everyone waiting')
  await Promise.all(asks); clearInterval(beat)
  assert.ok(others > 3, `other answers got through while it worked: ${others}`)
  assert.equal(same(), want)
  // Another account opened meanwhile: nothing worked out for this one is kept
  closeDatabase(); openDatabase(`fresh${n}@N00`)
  const old = tagChecksReady(); await sleep(3); openDatabase('someone-else@N00'); libraryTables(db()); await old
  assert.deepEqual(typos(), [])
  const main = readFileSync(join(process.cwd(), 'src/main/tagAudit.ts'), 'utf-8')
  for (const c of ['summary', 'overview', 'list', 'plan']) assert.match(main, new RegExp(`handle\\('audit:${c}', async \\([^)]*\\) => \\{ await tagChecksReady\\(\\)`), c)
})
