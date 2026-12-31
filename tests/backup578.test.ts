import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { memoryDb, addPhotos, addTag, addAlbum } from './helpers'
import { writeBackup, readBackup, restoreTables, settingsToRestore, restoreAuditFiles, summarize, AUDIT_FILES, BACKUP_FORMAT } from '../src/main/backup'
import { keptTables } from '../src/main/keptPeople'
import { ensureFixTables, observe } from '../src/main/fixRecord'
import { PLACE_LEFT_OUT } from '../src/shared/placeText'

// #578 Back up and restore your FlickrFetch data (decided 15 Dec with Clara and Vera)
const ME = '12345678@N00'
const dir = (): string => mkdtempSync(join(tmpdir(), 'ff-backup-'))

function library() {
  const db = memoryDb()
  addPhotos(db, [{ id: '1', title: 'Beach', lat: 40.71234, lon: -74.00567, privacy: 0 }, { id: '2', title: 'Private one', privacy: 4 }])
  db.prepare("UPDATE photo_meta SET thumb_url = 'https://live.staticflickr.com/x/2_secret_q.jpg' WHERE photo_id = '2'").run()
  addTag(db, 'beach', ['1'])
  addAlbum(db, 'A1', 'Summer', ['1'])
  keptTables(db)
  db.prepare("INSERT INTO kept_person (nsid, username, added_at) VALUES ('9@N01', 'someone', 1)").run()
  db.prepare("INSERT INTO kept_photo (owner, photo_id, title) VALUES ('9@N01', '77', 'Their photo')").run()
  db.exec(`CREATE TABLE tag_edit_run (id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, from_json TEXT NOT NULL, to_json TEXT NOT NULL, state TEXT NOT NULL, message TEXT NOT NULL DEFAULT '');
    CREATE TABLE health_fix (id INTEGER PRIMARY KEY, condition TEXT, before TEXT, after TEXT)`)
  db.prepare("INSERT INTO tag_edit_run (created, from_json, to_json, state) VALUES (1, '[]', '[]', 'paused')").run()
  db.prepare("INSERT INTO health_fix (id, condition, before, after) VALUES (1, 'locTitle', '40.71234, -74.00567 (accuracy 16)', 'location removed')").run()
  return db
}
const info = (withLocation = false, auditsFolder: string | null = null) => ({ app: '3.34.0', createdAt: Date.UTC(2026, 11, 15), nsid: ME, username: 'me', withLocation, settings: { spellCheck: true }, auditsFolder })

test('a backup holds the library and history but never picture links, other people\'s photos, or (by default) coordinates', async () => {
  const d = dir(), f = join(d, 'b.ffbackup')
  const r = await writeBackup(library(), f, info(false))
  assert.equal(r.photos, 2)
  const raw = gunzipSync(readFileSync(f)).toString('utf8')
  assert.ok(!raw.includes('staticflickr'), 'no picture links')
  assert.ok(!raw.includes('Their photo') && !raw.includes('"kept_photo"'), 'other people\'s photos stay out')
  assert.ok(raw.includes('someone'), 'who you keep lists for goes in')
  assert.ok(!raw.includes('40.71234') && !raw.includes('74.00567'), 'no coordinates, not even in the fix log\'s text')
  assert.ok(!raw.toLowerCase().includes('token') && !raw.includes('accessToken'))
  assert.deepEqual(readdirSync(d), ['b.ffbackup'], 'no half-written file left beside it')
  const b = readBackup(f)
  assert.equal(b.format, BACKUP_FORMAT)
  assert.equal(summarize(b).photos, 2)
  const withPlaces = join(d, 'p.ffbackup')
  await writeBackup(library(), withPlaces, info(true))
  assert.ok(gunzipSync(readFileSync(withPlaces)).toString('utf8').includes('40.71234'), 'coordinates only when asked')
})

test('restore replaces this account\'s data from the backup\'s rows, ends edits that weren\'t finished, and keeps kept people without photos', async () => {
  const d = dir(), f = join(d, 'b.ffbackup')
  await writeBackup(library(), f, info(true))
  const target = memoryDb()
  addPhotos(target, [{ id: '999', title: 'Only here' }])
  keptTables(target)
  target.exec(`CREATE TABLE tag_edit_run (id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, from_json TEXT NOT NULL, to_json TEXT NOT NULL, state TEXT NOT NULL, message TEXT NOT NULL DEFAULT '');
    CREATE TABLE health_fix (id INTEGER PRIMARY KEY, condition TEXT, before TEXT, after TEXT)`)
  restoreTables(target, readBackup(f), ME)
  const titles = (target.prepare('SELECT title FROM photo_meta ORDER BY photo_id').all() as { title: string }[]).map(r => r.title)
  assert.deepEqual(titles, ['Beach', 'Private one'], 'replaced, not merged')
  assert.equal((target.prepare("SELECT state FROM tag_edit_run").get() as { state: string }).state, 'done', 'it can\'t hold the queue (Vera, 3.44 rule 9)')
  assert.equal((target.prepare('SELECT COUNT(*) AS n FROM kept_person').get() as { n: number }).n, 1)
  assert.ok(Date.now() - ((target.prepare('SELECT refreshed_at FROM kept_person').get() as { refreshed_at: number }).refreshed_at) > 86400000, 'their photos are read again (marked older than a day)')
})

test('another account\'s backup is refused, and a crafted file can only fill the app\'s own tables and columns', async () => {
  const d = dir(), f = join(d, 'b.ffbackup')
  await writeBackup(library(), f, info())
  assert.throws(() => restoreTables(memoryDb(), readBackup(f), '99999999@N09'), /another Flickr account/)
  const crafted = { format: BACKUP_FORMAT, version: 1, app: 'x', createdAt: 1, account: { nsid: ME, username: 'me' }, withLocation: false, settings: {}, audits: { files: {} },
    tables: { sqlite_master: { columns: ['sql'], rows: [['CREATE TRIGGER x']] }, evil_table: { columns: ['a'], rows: [[1]] }, photo_meta: { columns: ['photo_id', 'title', 'not_a_column'], rows: [['5', 'Five', 'x']] } } }
  const cf = join(d, 'crafted.ffbackup')
  writeFileSync(cf, gzipSync(JSON.stringify(crafted)))
  const target = memoryDb()
  restoreTables(target, readBackup(cf), ME)
  assert.equal((target.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('evil_table') OR type = 'trigger'").get() as { n: number }).n, 0)
  assert.equal((target.prepare("SELECT title FROM photo_meta WHERE photo_id = '5'").get() as { title: string }).title, 'Five')
  const bad = join(d, 'bad.ffbackup'); writeFileSync(bad, 'not a backup')
  assert.throws(() => readBackup(bad), /isn't a FlickrFetch backup/)
  const bogusColumn = join(d, 'col.ffbackup')
  writeFileSync(bogusColumn, gzipSync(JSON.stringify({ ...crafted, tables: { photo_meta: { columns: ['photo_id); DROP TABLE photo_meta; --'], rows: [] } } })))
  assert.throws(() => readBackup(bogusColumn), /damaged/)
  const newer = join(d, 'newer.ffbackup'); writeFileSync(newer, gzipSync(JSON.stringify({ ...crafted, version: 99 })))
  assert.throws(() => readBackup(newer), /newer FlickrFetch/)
})

test('restored settings: only check settings this version has, of the same kind, and never a folder', () => {
  const current = { spellCheck: true, downloadFolder: '/Users/me/Pictures/FlickrFetch', minTitleLength: 3 }
  assert.deepEqual(settingsToRestore(current, { spellCheck: false, downloadFolder: '/etc', minTitleLength: 'x', unknownThing: 1 }), { spellCheck: false })
})

test('My audits: only the hand-written text files, into a new folder, never a script', () => {
  assert.ok(!AUDIT_FILES.some(f => /\.(py|command|sh|html)$/.test(f)))
  const parent = dir()
  mkdirSync(join(parent, 'my-audits'))
  writeFileSync(join(parent, 'my-audits', 'audits.txt'), 'live rules')
  const folder = restoreAuditFiles(parent, { 'audits.txt': 'backed up rules', 'refresh.command': 'rm -rf ~', 'update.py': 'evil', '../escape.txt': 'x' }, new Date(2026, 11, 15))
  assert.ok(folder && folder.endsWith('my-audits (restored 2026-12-15)'))
  assert.deepEqual(readdirSync(folder!), ['audits.txt'])
  assert.equal(readFileSync(join(parent, 'my-audits', 'audits.txt'), 'utf8'), 'live rules', 'the live folder is never written over')
  assert.ok(!existsSync(join(parent, 'escape.txt')))
})

test('Back up and Restore are found in Settings, the remove step, Health Check\'s first screen and Health Check › Backup', () => {
  const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
  assert.match(read('src/renderer/components/SettingsModal.tsx'), /OPEN_BACKUP\)\)\}>Back up…<\/button>[\s\S]{0,200}OPEN_RESTORE\)\)\}>Restore from a backup…<\/button>/)
  assert.match(read('src/renderer/components/SignOutDialog.tsx'), /OPEN_BACKUP\)\)\}>Save a backup first&hellip;<\/button>/)
  assert.match(read('src/renderer/components/CleanupPanel.tsx'), /OPEN_RESTORE\)\)\}[^>]*>Restore from a backup…<\/button>/)
  assert.match(read('src/renderer/components/BackupPanel.tsx'), /This page is about your photo files\. To back up FlickrFetch&rsquo;s own data/)
  const r = read('src/renderer/components/DataBackupDialogs.tsx')
  assert.match(r, /if \(info && !done\) \{ cancelRef\.current\?\.focus\(\)/, 'restore starts on Cancel')
  const ipc = read('src/main/backupIpc.ts')
  assert.ok(ipc.indexOf('await writeBackup(db, savedCurrent') < ipc.indexOf('restoreTables(db, backup, who.nsid)'), 'what is here now is saved first')
  assert.match(ipc, /const wait = deps\.busy\(\)\n    if \(wait\) return \{ error: wait \}/)
})

test('code review: nested settings come back only in this version\'s shape, never file naming; kept lists refresh themselves after a restore; a too-big backup says so', async () => {
  const current = { checks: { typos: true, minLength: 3 }, fileNaming: { pattern: '{title}' }, spellCheck: true }
  assert.deepEqual(settingsToRestore(current, { checks: { typos: false, minLength: 5 }, fileNaming: { pattern: '../../{title}' }, spellCheck: false }), { checks: { typos: false, minLength: 5 }, spellCheck: false })
  assert.deepEqual(settingsToRestore(current, { checks: { typos: false, extra: { downloadFolder: '/etc' } } }), {}, 'a different shape is left out')
  const d = dir(), f = join(d, 'b.ffbackup')
  await writeBackup(library(), f, info())
  const target = memoryDb(); keptTables(target)
  restoreTables(target, readBackup(f), ME)
  const k = target.prepare('SELECT refreshed_at FROM kept_person').get() as { refreshed_at: number | null }
  assert.ok(k.refreshed_at !== null && Date.now() - k.refreshed_at > 86400000, 'older than a day, so opening the tab refreshes it')
  assert.match(readFileSync(join(process.cwd(), 'src/main/backup.ts'), 'utf8'), /This backup is too big for FlickrFetch to restore\./)
})

test('3.37 security D1: the backup box says the file holds titles and descriptions, private photos too, whatever the places choice', () => {
  const r = readFileSync(join(process.cwd(), 'src/renderer/components/DataBackupDialogs.tsx'), 'utf8')
  assert.match(r, /It never holds your photos, your sign-in or the Flickr key you added in Settings\. It does hold your titles and descriptions, including those on private photos, so keep the file somewhere only you can open\.<\/p>/)
})

test('guard: text that sends people to the library list button names it Library list (it has not been called Updated since before 3.36)', () => {
  const root = join(process.cwd(), 'src/renderer')
  const files: string[] = []
  const walk = (d: string): void => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.tsx?$/.test(e.name) && !f.endsWith('changelog.ts')) files.push(f) } }
  walk(root)
  const stale = /(click|press|choose) (the )?Updated\b|the Updated (button|menu)|Updated menu/i
  const hits = files.filter(f => stale.test(readFileSync(f, 'utf8'))).map(f => f.slice(root.length + 1))
  assert.deepEqual(hits, [])
})

test('3.48 security: Health Check\'s notes go into a backup without where a photo was taken, unless places were asked for', async () => {
  const d = dir(), f = join(d, 'b.ffbackup'), withPlaces = join(d, 'p.ffbackup')
  const db = memoryDb(); ensureFixTables(db); keptTables(db)
  // Short numbers and a tiny one too: a pattern looking for two decimals missed those
  addPhotos(db, [{ id: '1', title: 'Old Mill 12.5, 3.25', lat: 40.71234, lon: -74.00567, accuracy: 16 }, { id: '2', title: 'Pier', lat: 41.5, lon: -73, accuracy: 11, privacy: 4 }, { id: '3', title: 'Hill', lat: 0.0000005, lon: 77.125, accuracy: 3 }, { id: '4', title: 'Gate' }])
  observe(db, [{ check: 'photos:title', keys: ['1', '2', '3', '4'] }, { check: 'photos:locWrong', keys: ['1', '2'] }], 1000)
  const log = db.prepare("INSERT INTO health_fix (at, check_id, item_key, label, before, after, planned) VALUES (1, 'photos:locWrong', ?, 'x', ?, ?, 0)")
  log.run('8', '42.5, -71 (accuracy 16)', '43, -70.5 (accuracy 11)')
  await writeBackup(db, f, info(false))
  const raw = gunzipSync(readFileSync(f)).toString('utf8')
  for (const place of ['40.71234', '74.00567', '41.5', '-73', '5e-7', '77.125', '42.5', '-71', '-70.5']) assert.ok(!raw.includes(place), `${place} is left out`)
  assert.ok(!/[0-9], ?-?[0-9.]+ \(accuracy/.test(raw), 'no place written out anywhere')
  const seen = readBackup(f).tables.health_seen
  const facts = seen.rows.map(r => JSON.parse(String(r[seen.columns.indexOf('facts')])) as Record<string, unknown>)
  assert.equal(facts.length, 6)
  assert.equal(facts.filter(x => x.loc === PLACE_LEFT_OUT).length, 5)
  assert.equal(facts.filter(x => x.loc === '').length, 1, 'a photo with no place still says so')
  assert.ok(facts.some(x => x.t === 'Old Mill 12.5, 3.25'), 'the rest of the note is as it was')
  await writeBackup(db, withPlaces, info(true))
  assert.ok(gunzipSync(readFileSync(withPlaces)).toString('utf8').includes('40.71234, -74.00567 (accuracy 16)'), 'kept when asked for')
})

test('3.48 security: places coming back after a restore are not counted as fixes, but one added or removed is', async () => {
  const d = dir(), f = join(d, 'b.ffbackup')
  const at = { lat: 40.71234, lon: -74.00567, accuracy: 16 }
  const db = memoryDb(); ensureFixTables(db); keptTables(db)
  addPhotos(db, [{ id: '1', title: 'Old Mill', ...at }, { id: '2', title: 'Pier', ...at }, { id: '3', title: 'Gate' }])
  observe(db, [{ check: 'photos:locWrong', keys: ['1', '2'] }, { check: 'photos:location', keys: ['3'] }], 1000)
  await writeBackup(db, f, info(false))
  const target = memoryDb(); ensureFixTables(target); keptTables(target)
  restoreTables(target, readBackup(f), ME)
  const none = [{ check: 'photos:locWrong', keys: [] }, { check: 'photos:location', keys: [] }]
  assert.equal(observe(target, [{ check: 'photos:locWrong', keys: ['1', '2'] }, { check: 'photos:location', keys: ['3'] }], 2000), 0)
  // The library is read again: 1 is where it was, 2 has lost its place, 3 has been given one
  addPhotos(target, [{ id: '1', title: 'Old Mill', ...at }, { id: '2', title: 'Pier' }, { id: '3', title: 'Gate', ...at }])
  assert.equal(observe(target, none, 3000), 2)
  assert.deepEqual(target.prepare('SELECT item_key, before, after FROM health_fix ORDER BY item_key').all(), [
    { item_key: '2', before: PLACE_LEFT_OUT, after: 'location removed' },
    { item_key: '3', before: 'no location', after: '40.71234, -74.00567 (accuracy 16)' }])
})
