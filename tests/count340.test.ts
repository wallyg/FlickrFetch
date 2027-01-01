import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { AutoCounter, type AutoCountDeps, type HoldReason, type ListScope } from '../src/main/autoCount'
import { oddPhotos, oddTable, readSpellings, rememberSpellings, savedAround } from '../src/main/oddCounts'
import { countLine, readTime } from '../src/shared/oddTags'

// #704 (owner, 3.40): counting runs by itself after every library update, the smallest list first, and your own edits don't send photos back to be counted.

const settle = async (): Promise<void> => { for (let i = 0; i < 200; i++) await new Promise(r => setImmediate(r)) }
function setup(lists: Partial<Record<ListScope, string[]>>, extra: Partial<AutoCountDeps> = {}) {
  const left = new Map(Object.entries(lists).map(([k, v]) => [k as ListScope, new Set(v)])), read: string[] = [], bad = new Set<string>()
  const o = { hold: '' as HoldReason, signedIn: true, onRead: (_id: string): void => undefined }
  const db = new Database(':memory:')
  db.exec('CREATE TABLE tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER)')
  const c = new AutoCounter({
    work: s => [...(left.get(s) ?? [])],
    read: (ids, opts) => readSpellings(db, ids, { ...opts, paceMs: 0, sleep: async () => undefined, read: async id => {
      o.onRead(id)
      if (bad.has(id)) throw new Error('gone')
      read.push(id); for (const s of left.values()) s.delete(id)
      return []
    } }),
    before: () => null, note: s => `done ${s}`, signedIn: () => o.signedIn, holdReason: () => o.hold, changed: () => undefined, failed: e => { throw e },
    sleep: () => new Promise(r => setImmediate(r)), ...extra
  })
  return { c, left, read, bad, o }
}

test('after an update every list is counted, the one with the fewest photos first', async () => {
  const { c, read } = setup({ junk: ['a', 'b', 'c'], twocaps: ['d'], lookalike: ['e', 'f'] })
  c.afterUpdate(); await settle()
  assert.deepEqual(read, ['d', 'e', 'f', 'a', 'b', 'c'])
  assert.equal(c.running, false)
  assert.equal(c.status('junk', { rows: 0, toRead: 0 }).message, 'done junk')
  c.seen('junk')
  assert.equal(c.status('junk', { rows: 0, toRead: 0 }).message, '')
})

test('an update during a count starts over with what is left, so a new small list does not wait for a big one', async () => {
  const s = setup({ junk: ['a', 'b', 'c', 'd'] })
  s.o.onRead = id => { if (id === 'b') { s.left.set('twocaps', new Set(['x'])); s.o.onRead = () => undefined; s.c.afterUpdate() } }
  s.c.afterUpdate(); await settle()
  assert.equal(s.read.filter(i => i === 'x').length, 1)
  assert.ok(s.read.indexOf('x') < s.read.indexOf('c'), s.read.join())
  assert.equal([...s.left.values()].every(v => v.size === 0), true)
})

test('counting waits while an edit runs, says so, and goes on by itself', async () => {
  const s = setup({ junk: ['a', 'b'] }); s.o.hold = 'edit'
  s.c.afterUpdate(); await settle()
  assert.deepEqual(s.read, [])
  const st = s.c.status('junk', null)
  assert.equal(st.held, 'edit')
  assert.equal(countLine(st), 'Counting is waiting while a tag edit is running (2 photos left to check). It continues by itself.')
  s.o.hold = ''; await settle()
  assert.deepEqual(s.read, ['a', 'b'])
})

test('Stop holds until the next update; opening a list does not start it again', async () => {
  const s = setup({ junk: ['a', 'b', 'c'] })
  s.o.onRead = id => { if (id === 'a') s.c.stop() }
  s.c.afterUpdate(); await settle()
  assert.equal(s.read.length, 1)
  s.c.ensure(); await settle()
  assert.equal(s.read.length, 1)
  assert.equal(countLine(s.c.status('junk', { rows: 1, toRead: 2 })), 'Counting is stopped, with 2 photos left to check. It starts again after the next library update.')
  s.o.onRead = () => undefined
  s.c.afterUpdate(); await settle()
  assert.equal(s.left.get('junk')!.size, 0)
})

test("a photo Flickr won't give is asked for once per update, never in a circle", async () => {
  const s = setup({ junk: ['a', 'b'] }); s.bad.add('a')
  let asked = 0; s.o.onRead = id => { if (id === 'a') asked++ }
  s.c.afterUpdate(); await settle(); s.c.ensure(); await settle()
  assert.equal(asked, 1)
  s.c.afterUpdate(); await settle()
  assert.equal(asked, 2)
})

test('when Flickr stops answering, counting stops and says why, and starts again after the next update', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'], s = setup({ junk: ids }); ids.forEach(i => s.bad.add(i))
  s.c.afterUpdate(); await settle()
  assert.equal(s.c.running, false)
  assert.match(countLine(s.c.status('junk', { rows: 1, toRead: 7 })), /^Counting stopped because Flickr isn't answering\./)
  s.bad.clear(); s.c.afterUpdate(); await settle()
  assert.equal(s.left.get('junk')!.size, 0)
})

test("another account's library ends the count at once, and nothing of it is said", async () => {
  const s = setup({ junk: ['a', 'b', 'c'] })
  s.o.onRead = id => { if (id === 'a') s.c.reset() }
  s.c.afterUpdate(); await settle()
  assert.equal(s.read.length, 1)
  assert.equal(s.c.running, false)
  assert.equal(s.c.status('junk', { rows: 0, toRead: 0 }).message, '')
})

test('signed out, nothing is read, and the line says to sign in', async () => {
  const s = setup({ junk: ['a'] }); s.o.signedIn = false
  s.c.afterUpdate(); await settle()
  assert.deepEqual(s.read, [])
  assert.match(countLine(s.c.status('junk', { rows: 1, toRead: 1 })), /Sign in to Flickr so FlickrFetch can check 1 photo and correct them\.$/)
})

test('a list waiting behind another says which and how long, and a list with nothing to read says nothing', () => {
  assert.equal(countLine({ running: false, done: 0, total: 0, message: '', rows: 2, toRead: 40, behind: 'junk', ahead: 240 }), "Some numbers here aren't final until FlickrFetch checks this list's 40 photos. That starts by itself after Odd characters, in about 12 minutes.")
  assert.equal(countLine({ running: false, done: 0, total: 0, message: '', rows: 0, toRead: 0, behind: 'junk', ahead: 240 }), '')
  assert.equal(readTime(5), 'about a minute'); assert.equal(readTime(400), 'about 20 minutes'); assert.equal(readTime(7000), 'about 6 hours')
})

test('what an edit wrote stays good after the update that brings its change time; a change made elsewhere is read again', () => {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER); CREATE TABLE tag_photo (photo_id TEXT, tag_id INTEGER)')
  db.exec("CREATE TABLE photo_raw (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, raws_json TEXT NOT NULL) WITHOUT ROWID")   // as 3.39 made it
  db.exec("INSERT INTO photo_raw VALUES ('0', 100, '[\"A:\"]'); INSERT INTO tag_indexed_photo VALUES ('0', 100), ('1', 100); INSERT INTO tag_photo VALUES ('0', 7), ('1', 7)")
  oddTable(db)
  assert.deepEqual(oddPhotos(db, 7, ['A:']), { ids: ['0'], unread: ['1'] }, "an older library's readings are kept")
  rememberSpellings(db, '1', ['A:'], { from: 100, to: 100 })
  rememberSpellings(db, '1', ['A'], savedAround(500_000, 501_200))
  assert.deepEqual(oddPhotos(db, 7, ['A:']), { ids: ['0'], unread: [] }, 'before the update')
  const at = (t: number): string[] => { db.prepare("UPDATE tag_indexed_photo SET last_update = ? WHERE photo_id = '1'").run(t); return oddPhotos(db, 7, ['A:']).unread }
  assert.deepEqual(at(501), [], 'after the update')
  assert.deepEqual(at(900), ['1'], 'changed somewhere else')
})

test('nothing in the app names a count button that is gone', () => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : [])
  for (const f of walk(join(process.cwd(), 'src'))) {
    if (f.endsWith('changelog.ts')) continue
    assert.doesNotMatch(readFileSync(f, 'utf8'), /Count odd spellings|Check photos|Count now/, f)
  }
})

test('counting waits near Flickr’s hourly limit until there is real room, and for 15 minutes after a slow down (Vera, 3.40 W1)', async () => {
  const { RequestLog, COUNTING, SLOW_DOWN_REST_MS } = await import('../src/main/requestLog')
  const HOUR = 3_600_000, log = new RequestLog(), t = 10 * HOUR
  for (let i = 0; i < COUNTING.stop - 1; i++) log.record('x', 'shared', t + i)
  assert.equal(log.countingShouldWait(t + 5000), false)
  log.record('x', 'shared', t + 5000)
  assert.equal(log.countingShouldWait(t + 5001), true)
  assert.equal(log.countingShouldWait(t + HOUR + 100), true, 'a little room is not enough')
  assert.equal(log.countingShouldWait(t + HOUR + (COUNTING.stop - COUNTING.resume) + 10), false)
  log.recordSlowDown(t + 3 * HOUR)
  assert.equal(log.countingShouldWait(t + 3 * HOUR + SLOW_DOWN_REST_MS - 1), true)
  assert.equal(log.countingShouldWait(t + 3 * HOUR + SLOW_DOWN_REST_MS + 1), false)
  const audit = readFileSync(join(process.cwd(), 'src/main/tagAudit.ts'), 'utf8')
  assert.match(audit, /=== 'off' \? \[\] : workOf\(scope\)\.ids/)
  assert.match(readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8'), /stopAllKept\(\)[^\n]*\n  clearEarlyMorning\(\)\n  stopCounting\(\)/)
})

test('a list waiting its turn promises no time while counting is on hold (Clara, 3.40 S13)', () => {
  const line = countLine({ running: false, done: 0, total: 0, message: '', rows: 2, toRead: 40, behind: 'junk', ahead: 240, held: 'edit' })
  assert.match(line, /checks 40 more photos\. It will do that by itself when the tag edit finishes\.$/); assert.doesNotMatch(line, /minutes/)
})
