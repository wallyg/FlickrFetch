import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryDb, addPhotos, addTag, addAlbum } from './helpers'
import { HistoryRun, recordGone, historySummary, clearHistory, mergeDay, localDay, forgetGone } from '../src/main/libraryHistory'

// #579 Library history: what changed elsewhere, one entry per day, FlickrFetch's own edits left out, never coordinates
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
const DAY = new Date(2027, 0, 4, 10, 0).getTime()
const info = { appVersion: '3.34.0', flickrTotal: 3, settings: { spellCheck: true } }

function library() {
  const db = memoryDb()
  db.exec('CREATE TABLE tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  addPhotos(db, [{ id: '1', title: 'Beach day', lat: 40.70001, lon: -74.00001 }, { id: '2', title: 'Old', privacy: 0 }, { id: '3', title: 'Stays' }])
  for (const id of ['1', '2', '3']) db.prepare('INSERT INTO tag_indexed_photo VALUES (?, 100, 1)').run(id)
  addTag(db, 'habor', ['1'])
  addAlbum(db, 'A1', 'Summer', ['1'])
  return db
}
// What an Update does to a photo row: the app's own writer is tested elsewhere; here only the fields history compares
function overwrite(db: ReturnType<typeof library>, id: string, f: { title?: string; privacy?: number; lat?: number | null; tags?: string[]; lastupdate?: number }): void {
  if (f.title !== undefined) db.prepare('UPDATE photo_meta SET title = ? WHERE photo_id = ?').run(f.title, id)
  if (f.privacy !== undefined) db.prepare('UPDATE photo_meta SET privacy = ? WHERE photo_id = ?').run(f.privacy, id)
  if (f.lat !== undefined) db.prepare('UPDATE photo_meta SET latitude = ?, has_location = ? WHERE photo_id = ?').run(f.lat, f.lat === null ? 0 : 1, id)
  if (f.tags) {
    db.prepare('DELETE FROM tag_photo WHERE photo_id = ?').run(id)
    for (const t of f.tags) {
      let row = db.prepare('SELECT id FROM tag_names WHERE name = ?').get(t) as { id: number } | undefined
      if (!row) row = { id: Number(db.prepare('INSERT INTO tag_names (name, photo_count) VALUES (?, 0)').run(t).lastInsertRowid) }
      db.prepare('INSERT OR IGNORE INTO tag_photo VALUES (?, ?)').run(id, row.id)
    }
  }
  if (f.lastupdate !== undefined) db.prepare('UPDATE tag_indexed_photo SET last_update = ? WHERE photo_id = ?').run(f.lastupdate, id)
}
const rows = (db: ReturnType<typeof library>) => db.prepare('SELECT day, photo_id, before_json, after_json FROM history_change ORDER BY photo_id').all() as { day: string; photo_id: string; before_json: string; after_json: string }[]

test('a change made elsewhere is recorded with only the fields that changed, and never coordinates', () => {
  const db = library()
  const run = new HistoryRun(db, 0, true)
  run.note([{ id: '1', lastupdate: 200 }, { id: '3', lastupdate: 100 }])   // 3 is unchanged on Flickr
  overwrite(db, '1', { title: 'Harbor day', tags: ['harbor'], lat: 40.8, lastupdate: 200 })
  assert.equal(run.finish(info, DAY), 1)
  const r = rows(db)
  assert.equal(r.length, 1)
  const before = JSON.parse(r[0].before_json), after = JSON.parse(r[0].after_json)
  assert.deepEqual(before.title, 'Beach day'); assert.deepEqual(after.title, 'Harbor day')
  assert.deepEqual(before.tags, ['habor']); assert.deepEqual(after.tags, ['harbor'])
  assert.ok(before.place && after.place && before.place !== after.place, 'moved')
  assert.ok(!/40\.7|74\.0|40\.8/.test(r[0].before_json + r[0].after_json), 'no coordinates')
  assert.equal(r[0].day, localDay(DAY))
})

test('FlickrFetch\'s own tag and title edits are left out; only the part changed elsewhere is kept', () => {
  const db = library()
  db.exec(`CREATE TABLE tag_edit_run (id INTEGER PRIMARY KEY, created INTEGER NOT NULL, from_json TEXT, to_json TEXT, state TEXT, message TEXT, touched INTEGER);
    CREATE TABLE tag_edit_row (run_id INTEGER, photo_id TEXT, seq INTEGER, status TEXT, before_json TEXT, after_json TEXT, note TEXT DEFAULT '', PRIMARY KEY (run_id, photo_id));
    CREATE TABLE text_edit (id INTEGER PRIMARY KEY, created INTEGER, photo_id TEXT, before_json TEXT, sent_json TEXT, after_json TEXT, status TEXT)`)
  db.prepare("INSERT INTO tag_edit_run VALUES (1, 500, '[]', '[]', 'done', '', 500)").run()
  db.prepare("INSERT INTO tag_edit_row VALUES (1, '1', 1, 'changed', '[\"habor\"]', '[\"harbor\"]', '')").run()
  db.prepare("INSERT INTO text_edit VALUES (1, 500, '1', '{}', '{\"title\":\"Harbor day\"}', '{}', 'saved')").run()
  const run = new HistoryRun(db, 400, true)
  run.note([{ id: '1', lastupdate: 200 }])
  overwrite(db, '1', { title: 'Harbor day', tags: ['harbor'], lastupdate: 200 })
  assert.equal(run.finish(info, DAY), 0, 'all of it was FlickrFetch\'s own edit')
  assert.equal(rows(db).length, 0)
  const run2 = new HistoryRun(db, 400, true)
  run2.note([{ id: '1', lastupdate: 300 }])
  overwrite(db, '1', { tags: ['harbor', 'nyc'], lastupdate: 300 })   // someone added a tag on Flickr too
  run2.finish(info, DAY)
  const r = rows(db)
  assert.equal(r.length, 1)
  assert.deepEqual(JSON.parse(r[0].before_json), { tags: ['harbor'] })
  assert.deepEqual(JSON.parse(r[0].after_json), { tags: ['harbor', 'nyc'] })
})

test('one entry per day: later Updates merge in, and a change that goes back drops out', () => {
  assert.deepEqual(mergeDay(null, { before: { title: 'A' }, after: { title: 'B' } }), { before: { title: 'A' }, after: { title: 'B' } })
  assert.deepEqual(mergeDay({ before: { title: 'A' }, after: { title: 'B' } }, { before: { title: 'B' }, after: { title: 'C' } }), { before: { title: 'A' }, after: { title: 'C' } })
  assert.equal(mergeDay({ before: { title: 'A' }, after: { title: 'B' } }, { before: { title: 'B' }, after: { title: 'A' } }), null)
  const db = library()
  const r1 = new HistoryRun(db, 0, true); r1.note([{ id: '2', lastupdate: 200 }]); overwrite(db, '2', { privacy: 4, lastupdate: 200 }); r1.finish(info, DAY)
  const r2 = new HistoryRun(db, 0, true); r2.note([{ id: '2', lastupdate: 300 }]); overwrite(db, '2', { privacy: 0, lastupdate: 300 }); r2.finish(info, DAY + 3600000)
  assert.equal(rows(db).length, 0, 'made private and back the same day: nothing left')
  const day = db.prepare('SELECT updates FROM history_day WHERE day = ?').get(localDay(DAY)) as { updates: number }
  assert.equal(day.updates, 2)
})

test('nothing changed, nothing written; a new app version or new settings write a day', () => {
  const db = library()
  new HistoryRun(db, 0, true).finish(info, DAY)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM history_day').get() as { n: number }).n, 1, 'the first day records the version and settings')
  new HistoryRun(db, 0, true).finish(info, DAY + 86400000)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM history_day').get() as { n: number }).n, 1, 'a quiet day writes nothing')
  new HistoryRun(db, 0, true).finish({ ...info, settings: { spellCheck: false } }, DAY + 2 * 86400000)
  const days = db.prepare('SELECT settings_json FROM history_day ORDER BY day').all() as { settings_json: string | null }[]
  assert.equal(days.length, 2)
  assert.match(days[1].settings_json ?? '', /"spellCheck":false/, 'the check settings in full on the day they changed')
})

test('albums: a photo moved between albums is seen even when Flickr didn\'t mark it changed, and created or renamed albums are noted', () => {
  const db = library()
  const run = new HistoryRun(db, 0, true)
  db.prepare("INSERT INTO album_photo VALUES ('A1', '3')").run()
  db.prepare("UPDATE album SET title = 'Summer 2026' WHERE id = 'A1'").run()
  db.prepare("INSERT INTO album (id, title, photo_count) VALUES ('A2', 'Lake trip', 0)").run()
  run.finish(info, DAY)
  const r = rows(db)
  assert.equal(r.length, 1)
  assert.deepEqual(JSON.parse(r[0].after_json), { albums: ['A1'] })
  const albums = db.prepare('SELECT album_id, before_json, after_json FROM history_album ORDER BY album_id').all() as { album_id: string; before_json: string; after_json: string }[]
  assert.deepEqual(albums.map(a => a.album_id), ['A1', 'A2'])
  assert.match(albums[0].after_json, /Summer 2026/)
})

test('a photo that leaves gets a full record without coordinates or picture links, and can be forgotten; Clear empties everything', () => {
  const db = library()
  recordGone(db, ['1'], 'rebuild', DAY)
  const g = db.prepare('SELECT how, record_json FROM history_gone WHERE photo_id = ?').get('1') as { how: string; record_json: string }
  assert.equal(g.how, 'rebuild')
  const rec = JSON.parse(g.record_json)
  assert.equal(rec.title, 'Beach day'); assert.deepEqual(rec.tags, ['habor']); assert.equal(rec.hadPlace, true)
  assert.deepEqual(rec.albums, [{ id: 'A1', title: 'Summer' }])
  assert.ok(!/40\.7|74\.0|staticflickr|thumb/i.test(g.record_json))
  const s = historySummary(db, DAY)
  assert.equal(s.gone, 1); assert.equal(s.today.gone, 1)
  forgetGone(db, '1')
  assert.equal(historySummary(db, DAY).gone, 0)
  recordGone(db, ['2'], 'sweep', DAY)
  new HistoryRun(db, 0, true).finish(info, DAY)
  clearHistory(db)
  const after = historySummary(db, DAY)
  assert.deepEqual([after.days, after.changes, after.gone], [0, 0, 0])
})

test('Update and Rebuild record history, a Rebuild keeps what it removes, and history can never stop a scan', () => {
  const t = read('src/main/tagIndex.ts')
  assert.match(t, /if \(history\) \{ try \{ history\.note\(photos\) \} catch/)
  assert.equal((t.match(/indexPhotos\(db, parsed\.photos, scanId, tagIds, history(?:, true)?\)/g) ?? []).length, 2)
  assert.match(t, /try \{ recordGone\(db, \(db\.prepare\('SELECT photo_id FROM tag_indexed_photo WHERE scan_id != \?'\)[\s\S]{0,120}'rebuild'\) \} catch[\s\S]{0,200}DELETE FROM tag_photo WHERE photo_id IN/)
  assert.equal((t.match(/finishHistory\(db, history, /g) ?? []).length, 2)
  assert.match(t, /if \(!\/folder\|path\|window\|token\|key\|secret\/i\.test\(k\)\) out\[k\] = v/, 'nothing that names a folder goes in the record')
})

test('#417: the deleted-photo sweep runs when the list is larger than Flickr\'s total or once a day, confirms each photo, and records it', async () => {
  const { sweepDue, SWEEP_CONFIRM_MAX } = await import('../src/main/tagIndex')
  assert.equal(sweepDue(100, 100, 'Mon Jan 04 2027', 'Mon Jan 04 2027'), false, 'already swept today, counts agree')
  assert.equal(sweepDue(101, 100, 'Mon Jan 04 2027', 'Mon Jan 04 2027'), true, 'the list holds more than Flickr says')
  assert.equal(sweepDue(100, 104, 'Sun Jan 03 2027', 'Mon Jan 04 2027'), true, 'first Update of the day')
  assert.equal(SWEEP_CONFIRM_MAX, 200)
  const t = read('src/main/tagIndex.ts')
  assert.match(t, /catch \(err\) \{ if \(isGoneFromFlickr\(err\)\) gone\.push\(id\) \}   \/\/ anything else: not gone/)
  assert.match(t, /if \(missing\.length > SWEEP_CONFIRM_MAX\) return \{ checked: true, removed: 0, tooMany: true \}/)
  assert.match(t, /forgetGonePhotos\(gone, 'sweep'\)/)
  assert.match(t, /if \(!skipAlbums\) \{\n    const localCount[\s\S]{0,200}sweepPending = true/, 'not after a tag edit\'s quick Update, and not inside the Update itself')
  assert.match(t, /else if \(sweepPending && !more\) setTimeout\(\(\) => startQuietSweep\(getWindow\), 0\)/, 'runs quietly once the Update is done')
  assert.match(t, /scanning = true; quiet = true; runningMode = 'sweep'/)
  assert.match(t, /\.finally\(\(\) => \{ scanning = false; quiet = false; followUp\.ended\(\) \}\)   \/\/ an edit's quick Update/)
  assert.match(read('src/main/database.ts'), /try \{ recordGone\(d, mine, how\) \} catch[\s\S]{0,200}d\.transaction\(\(\) => \{\n    for \(const id of mine\) for \(const t of tables\)/, 'downloads that find a deleted photo record it too, before it goes')
})

test('#450 and #579 on screen: the notice offers Rebuild, the panel (layout C) shows today, Last rebuilt and the Rebuild question carries the details', () => {
  const p = read('src/renderer/components/TagScanParts.tsx')
  assert.match(p, /Click Rebuild… to read every photo again so the two match\. It takes three to five minutes\.<\/span>\n          <button style=\{styles\.secondaryBtn\} onClick=\{onRebuild\}>Rebuild…<\/button>/)
  assert.match(p, /`Rebuilt \$\{new Date\(status\.lastFullScanAt\)/)
  assert.match(p, /Try this if the photo count above doesn’t match the count on Flickr\./)
  assert.match(p, /Photos deleted on Flickr leave your list at the first update each day\./)
  assert.match(p, /<div style=\{\{ fontSize: 12, fontWeight: 700, color: 'var\(--ff-navy\)' \}\}>Changes found today<\/div>/)
  assert.match(p, /\{!updatedToday \? <span>Not checked yet today\.<\/span>/)
  assert.match(p, /<span>Nothing changed today\.<\/span>/)
  assert.doesNotMatch(p, /Tags are read from your photos once/, 'the old notes are gone')
  assert.match(read('src/renderer/hooks/useTagScan.ts'), /It takes 3 to 5 minutes, and you can use the rest of FlickrFetch while it runs\.\\n\\nYour Health Check marks, library history and download record stay\. Nothing changes on Flickr\./)
  assert.match(read('src/renderer/index.html'), /\[data-ff-panel\]:focus, \[data-ff-panel\]:focus-visible \{ outline: none !important; \}/)
  const st = read('src/renderer/components/SettingsModal.tsx')
  assert.match(st, /<HistoryRow \/>/)
  assert.match(st, /'Clear your library history\?'/)
})

test('3.34 UAT: a photo new today counts only as new, and a first build records no "new" photos', () => {
  const db = library()
  const r1 = new HistoryRun(db, 0, true)
  r1.note([{ id: '9', lastupdate: 100 }])   // first seen today
  addPhotos(db, [{ id: '9', title: 'Just uploaded' }]); db.prepare("INSERT INTO tag_indexed_photo VALUES ('9', 100, 1)").run()
  r1.finish(info, DAY)
  const r2 = new HistoryRun(db, 0, true)
  r2.note([{ id: '9', lastupdate: 200 }])
  overwrite(db, '9', { title: 'Lake at dawn', lastupdate: 200 })   // titled after uploading
  r2.finish(info, DAY + 600000)
  assert.equal(rows(db).length, 0, 'not also counted as changed')
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM history_new').get() as { n: number }).n, 1)
  const empty = memoryDb()
  empty.exec('CREATE TABLE tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL)')
  const first = new HistoryRun(empty, 0, true)
  first.note([{ id: '1', lastupdate: 1 }, { id: '2', lastupdate: 1 }])
  first.finish(info, DAY)
  assert.equal((empty.prepare('SELECT COUNT(*) AS n FROM history_new').get() as { n: number }).n, 0, 'the whole library is not "new" on a first build')
})

test('3.34 UAT fix pass: the Updated button reads as a menu, Esc in its panel never clears ticked rows, focus and times are right', () => {
  const p = read('src/renderer/components/TagScanParts.tsx')
  const chip = p.slice(p.indexOf('export function LibraryDataChip'), p.indexOf('export function todayNews'))
  assert.doesNotMatch(chip, /<Icon name="refresh" size=\{15\} \/>/, 'no refresh icon on the button')
  assert.match(chip, /`Library · \$\{formatWhen\(status\.lastScanAt, true\)\}`/)
  assert.match(chip, /aria-label=\{`Library, last updated \$\{formatWhen\(status\.lastScanAt\)\}\$\{old && status\.lastScanAt \? ', out of date' : ''\}\. Opens a menu: What changed today, Update now and Rebuild from scratch\.`\}/, 'its spoken name starts with what it shows')
  assert.match(chip, /e\.preventDefault\(\); e\.stopPropagation\(\); setOpen\(false\); button\.current\?\.focus\(\)/)
  assert.match(chip, /document\.addEventListener\('keydown', esc, true\)/, 'heard first, like the Plan box')
  assert.match(read('src/renderer/components/SelectBar.tsx'), /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented/, 'the select bar leaves a handled Esc alone')
  assert.match(chip, /panel\.current\?\.focus\(\)/)
  assert.match(chip, /setInterval\(\(\) => setTick\(n => n \+ 1\), 60000\)/)
  assert.match(chip, /void window\.flickrAPI\.getTagIndexStatus\(\)\.then\(setFresh\)/, 'Today is read again when the panel opens')
  assert.match(chip, /data-ff-panel=""/)
})

test('the panel counts whole calendar days since the last Rebuild', async () => {
  const { calendarDaysAgo } = await import('../src/renderer/components/TagScanParts')
  const now = new Date(2026, 11, 16, 0, 30).getTime()
  assert.equal(calendarDaysAgo(new Date(2026, 11, 13, 23, 0).getTime(), now), 3)
  assert.equal(calendarDaysAgo(new Date(2026, 11, 15, 23, 59).getTime(), now), 1)
  assert.equal(calendarDaysAgo(new Date(2026, 11, 16, 0, 1).getTime(), now), 0)
})

test('no escape codes show as text in the panel (a \\u2019 in screen text is a bug)', () => {
  const p = read('src/renderer/components/TagScanParts.tsx')
  const jsxText = p.split('\n').filter(l => />[^<{]*\\u20/.test(l))
  assert.deepEqual(jsxText, [])
})

test('code review: an Undo made in FlickrFetch is FlickrFetch\'s own change, not an edit on Flickr; status reads only today\'s counts; a requested Update waits for the sweep', () => {
  const db = library()
  db.exec(`CREATE TABLE tag_edit_run (id INTEGER PRIMARY KEY, created INTEGER NOT NULL, from_json TEXT, to_json TEXT, state TEXT, message TEXT, touched INTEGER);
    CREATE TABLE tag_edit_row (run_id INTEGER, photo_id TEXT, seq INTEGER, status TEXT, before_json TEXT, after_json TEXT, note TEXT DEFAULT '', PRIMARY KEY (run_id, photo_id));
    CREATE TABLE text_edit (id INTEGER PRIMARY KEY, created INTEGER, photo_id TEXT, before_json TEXT, sent_json TEXT, after_json TEXT, status TEXT)`)
  overwrite(db, '1', { tags: ['harbor'], title: 'Harbor day', lastupdate: 150 })   // the edit happened in an earlier window
  db.prepare("INSERT INTO tag_edit_run VALUES (1, 100, '[]', '[]', 'undone', '', 500)").run()
  db.prepare("INSERT INTO tag_edit_row VALUES (1, '1', 1, 'undone', '[\"habor\"]', '[\"harbor\"]', '')").run()
  db.prepare("INSERT INTO text_edit VALUES (1, 500, '1', '{\"title\":\"Beach day\"}', '{\"title\":\"Harbor day\"}', '{}', 'undone')").run()
  const run = new HistoryRun(db, 400, true)
  run.note([{ id: '1', lastupdate: 300 }])
  overwrite(db, '1', { tags: ['habor'], title: 'Beach day', lastupdate: 300 })   // the Undo put them back
  assert.equal(run.finish(info, DAY), 0)
  assert.equal(rows(db).length, 0)
  const t = read('src/main/tagIndex.ts')
  assert.match(t, /historyToday: \(\(\) => \{ try \{ return historyToday\(db\) \} catch/)
  assert.match(t, /if \(runningMode === 'sweep'\) \{ next\(\); return \{ started: true \} \}/)
})
