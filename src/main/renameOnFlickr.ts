import { ipcMain, shell, clipboard } from 'electron'
import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb, onDatabaseChange } from './database'
import { loadToken } from './auth'
import { requestLog } from './flickr'
import { flickrCall, onScanFinished, lastScanStartedAt } from './tagIndex'
import { oddTable } from './oddCounts'
import { editNames, flickrForm, listNames } from '../shared/tags'
import { asTyped } from '../shared/brokenNames'
import { newNamesFor, sameTagName } from '../shared/renameNames'
import { isGoneFromFlickr } from '../shared/goneFromFlickr'
import { EDIT_HERE, FLICKR_MAX_PHOTOS } from '../shared/tagMenu'
import { isNsid } from '../shared/nsid'
import type { RenameOffer, RenameReply } from '../shared/types'

// Edit on Flickr (#660): Flickr's own page changes a tag on all your photos at once, where an edit here goes photo by photo. FlickrFetch opens that page
// in the person's own browser and copies the new name. It never fills in Flickr's form, and the address is built here from the account id and a tag in the
// library list, never from the window's text, and never written to a log (Vera W1).
//
// What came of it is settled by your library updates, with nothing to press (owner, 3.40 UAT). `how` says what an update looks at:
//   search    the tag goes away, so the library list shows it: done when no photo has the old tag. (Older rows can say sample; they're settled the same way.)
//   spelling  only the capitals or spacing change, so the tag stays and the list can't tell. Photos typed another way are found while the page is open, and
//             those same photos are read after each update. A photo that was already right proves nothing, so with none found the row stays (Clara M6)

export const SAMPLE = 20            // photos kept to look at after an update
export const LOOK_MAX = 60          // photos read, at most, to find ones typed another way
export const WAIT_DAYS = 3          // after this, an update that still finds the old tag stops the waiting: Flickr takes minutes, even for a big tag
export const ROUND_MAX = 500       // photos read, at most, after one update, however many tags are waiting (Vera N4). Settling a tag takes about 80, and several big ones can finish together
const AT_ONCE = 4

// A to Z, digits, and small Latin letters with an accent (owner's tests, 3.40 UAT: café and cafe stay apart both ways). Anything else is untried (#708)
const plainLetter = (ch: string): boolean => /^[a-z0-9]$/.test(ch) || (/^[a-z]\p{M}+$/u.test(ch.normalize('NFD')) && ch.normalize('NFD') !== ch)
export const canGoInAddress = (tag: string): boolean => tag.length > 0 && [...tag].every(plainLetter)

const readyDbs = new WeakSet<Database.Database>()
export function ensureRenameTable(db: Database.Database): void {
  if (readyDbs.has(db)) return
  db.exec(`CREATE TABLE IF NOT EXISTS tag_flickr_rename (
    id INTEGER PRIMARY KEY AUTOINCREMENT, opened INTEGER NOT NULL, tag TEXT NOT NULL, shown TEXT NOT NULL, to_json TEXT NOT NULL,
    photos INTEGER NOT NULL, state TEXT NOT NULL, left_on INTEGER, checked INTEGER,
    how TEXT NOT NULL DEFAULT 'search', sample_json TEXT, whole INTEGER NOT NULL DEFAULT 0, read_of INTEGER, raws_json TEXT, lost INTEGER)`)
  const have = new Set((db.prepare('PRAGMA table_info(tag_flickr_rename)').all() as { name: string }[]).map(c => c.name))
  for (const [c, type] of [['how', "TEXT NOT NULL DEFAULT 'search'"], ['sample_json', 'TEXT'], ['whole', 'INTEGER NOT NULL DEFAULT 0'], ['read_of', 'INTEGER'], ['raws_json', 'TEXT'], ['lost', 'INTEGER']]) {
    if (!have.has(c)) db.exec(`ALTER TABLE tag_flickr_rename ADD COLUMN ${c} ${type}`)
  }
  readyDbs.add(db)
}
const renameDb = (): Database.Database => { const d = getDb(); if (!d) throw new Error('Database is not open'); ensureRenameTable(d); return d }

/** Flickr's edit page for one tag of one account, or '' when either isn't exactly what it should be. An accented letter is written the way addresses need it. */
export function renamePageUrl(nsid: string | null | undefined, tag: string): string {
  if (!isNsid(nsid ?? '') || !canGoInAddress(tag)) return ''
  const path = `/photos/${nsid}/tags/${encodeURIComponent(tag)}/edit/`
  const u = new URL(`https://www.flickr.com${path}`)
  return u.protocol === 'https:' && u.host === 'www.flickr.com' && u.pathname === path && !u.search && !u.hash ? u.href : ''
}

// Small-letter names beside an old tag Flickr stored with a capital accent (l'École). Whether Flickr's page keeps those two apart is untried (Vera L3)
let twins: { db: Database.Database; stamp: string; names: Set<string> } | null = null
function capitalTwins(db: Database.Database): Set<string> {
  const stamp = String((db.prepare("SELECT value FROM tag_index_meta WHERE key = 'last_scan_at'").get() as { value: string } | undefined)?.value ?? '')
  if (twins?.db === db && twins.stamp === stamp) return twins.names
  const names = new Set<string>()
  for (const r of db.prepare("SELECT name FROM tag_names WHERE photo_count > 0 AND name GLOB '*[^ -~]*'").iterate() as IterableIterator<{ name: string }>) {
    if (r.name.toLowerCase() !== r.name) names.add(r.name.toLowerCase())
  }
  twins = { db, stamp, names }
  return names
}
onDatabaseChange(() => { twins = null })

interface FlickrTag { ok: true; id: number; name: string; shown: string; photos: number }
interface NotOnFlickr { ok: false; why: 'letters' | 'list' | 'spellings' | 'two' | 'big' }
export const WHY_NOT: Record<NotOnFlickr['why'], string> = {
  letters: `Flickr’s page can’t safely change a tag with symbols, unusual letters or another alphabet. Use ${EDIT_HERE} instead.`,
  list: 'This tag isn’t in your library list yet. Update your library list, then try again.',
  spellings: `FlickrFetch doesn’t know every spelling of this tag, so a change on Flickr could miss some photos. Use ${EDIT_HERE} instead.`,
  two: `Flickr keeps this as two tags, so a change there could miss some photos. Use ${EDIT_HERE} instead.`,
  big: `This tag is on more than ${FLICKR_MAX_PHOTOS.toLocaleString('en-US')} photos. If you edit it on Flickr’s page, some photos can lose the tag by mistake. Use ${EDIT_HERE} instead.`
}

/** The tag as one Flickr tag, or why changing it on Flickr could miss some of its photos or reach another tag's (Vera W1.3). Always one reason, shown under
 *  the turned-off choice (Clara M2). */
export function flickrTagOf(db: Database.Database, tag: string): FlickrTag | NotOnFlickr {
  const names = editNames(tag)
  const find = db.prepare('SELECT id, name, display, photo_count FROM tag_names WHERE name = ? AND photo_count > 0')
  let row: { id: number; name: string; display: string | null; photo_count: number } | undefined
  for (const n of names) { row = find.get(n) as typeof row; if (row) break }
  if (!canGoInAddress(row?.name ?? flickrForm(tag))) return { ok: false, why: 'letters' }
  if (!row) return { ok: false, why: 'list' }
  const name = row.name
  const spellings = (db.prepare('SELECT raw FROM tag_raw WHERE tag_id = ?').all(row.id) as { raw: string }[]).map(r => r.raw)
  if (spellings.length === 0) return { ok: false, why: 'spellings' }
  // "Church" and "Church”" are one tag here and two on Flickr: every spelling has to be the same Flickr tag
  if (spellings.some(s => flickrForm(s) !== name) || capitalTwins(db).has(name)) return { ok: false, why: 'two' }
  if (row.photo_count > FLICKR_MAX_PHOTOS) return { ok: false, why: 'big' }
  return { ok: true, id: row.id, name, shown: row.display ?? tag, photos: row.photo_count }
}
/** Whether a Health Check row or plan line can offer Edit on Flickr…, and why not. An edit in the way isn't looked at: the card says that when it opens. */
export function flickrAnswer(db: Database.Database, tag: string): { ok: boolean; message: string } {
  const t = flickrTagOf(db, tag)
  return t.ok ? { ok: true, message: '' } : { ok: false, message: WHY_NOT[t.why] }
}

/** The tag edits in the way: `inWay` gives the reason when an edit of this tag is running, paused or queued. */
export function renameOffer(db: Database.Database, tag: unknown, inWay: (name: string) => string): RenameOffer {
  const t = typeof tag === 'string' && tag.length <= 300 ? flickrTagOf(db, tag) : { ok: false as const, why: 'letters' as const }
  // Said even when Flickr's page is off for the tag now: opening it turned Undo off, and the menu's line about FlickrFetch's own edit needs to know (Tess, 3.40)
  const opened = typeof tag === 'string' && renamedDuring(db, Date.now(), [tag]) ? { opened: true } : {}
  if (!t.ok) return { ok: false, kind: 'no', message: WHY_NOT[t.why], ...opened }
  // The window sends the name on the screen. When another tag of yours is typed exactly like that too ("Café" kept under cafe, beside café), it could open the
  // wrong tag's page, and that change can't be undone (Vera M5)
  if (db.prepare('SELECT 1 FROM tag_raw r JOIN tag_names n ON n.id = r.tag_id WHERE r.raw = ? AND n.id <> ? AND n.photo_count > 0 LIMIT 1').get(tag, t.id)) return { ok: false, kind: 'no', message: WHY_NOT.two, ...opened }
  const wait = inWay(t.name)
  if (wait) return { ok: false, kind: 'wait', message: wait, ...opened }
  const token = loadToken()
  return { ok: true, tag: t.name, shown: t.shown, photos: t.photos, account: token?.username ?? '', ...opened }
}

interface Row { id: number; opened: number; tag: string; shown: string; to_json: string; photos: number; state: string; left_on: number | null; how: string; sample_json: string | null; whole: number; checked: number | null }
/** Tags whose page on Flickr was opened, until an update settles them. */
export function openRenames(db: Database.Database): Row[] {
  ensureRenameTable(db)
  return db.prepare("SELECT * FROM tag_flickr_rename WHERE state IN ('waiting', 'renamed') ORDER BY id").all() as Row[]   // renamed: from before 3.40 dropped the Check step
}

/** Notes that Flickr's page was opened for a tag. From here on Undo of earlier edits is off, whatever happens on the page (Vera W2.2). */
export function noteRename(db: Database.Database, t: { name: string; shown: string; photos: number }, to: string[], now = Date.now()): number {
  ensureRenameTable(db)
  const how = sameTagName(to, t.name) ? 'spelling' : 'search', names = JSON.stringify(to)
  const again = db.prepare("SELECT id, to_json FROM tag_flickr_rename WHERE tag = ? AND state IN ('waiting', 'renamed') ORDER BY id DESC LIMIT 1").get(t.name) as { id: number; to_json: string } | undefined
  if (again) {
    // Opened again for the same name: the photos found before stay, because Save may have been pressed since and none would be found now
    const keep = again.to_json === names
    db.prepare(`UPDATE tag_flickr_rename SET opened = ?, to_json = ?, photos = ?, left_on = NULL, read_of = NULL, lost = NULL, checked = NULL, state = 'waiting', how = ?, sample_json = ${keep ? "NULLIF(sample_json, '[]')" : 'NULL'}${keep ? '' : ', whole = 0'} WHERE id = ?`).run(now, names, t.photos, how, again.id)
    return again.id
  }
  return Number(db.prepare("INSERT INTO tag_flickr_rename (opened, tag, shown, to_json, photos, state, how) VALUES (?, ?, ?, ?, ?, 'waiting', ?)").run(now, t.name, t.shown, names, t.photos, how).lastInsertRowid)
}

const photosWith = (db: Database.Database, name: string): string[] => (db.prepare('SELECT tp.photo_id AS id FROM tag_photo tp JOIN tag_names n ON n.id = tp.tag_id WHERE n.name = ?').all(name) as { id: string }[]).map(r => r.id)
/** Some of a list, chosen at random. */
function pick(ids: readonly string[], n: number): string[] {
  const a = [...ids]
  for (let i = 0; i < Math.min(n, a.length); i++) { const j = i + Math.floor(Math.random() * (a.length - i)); [a[i], a[j]] = [a[j], a[i]] }
  return a.slice(0, n)
}

export type ReadTyped = (photoId: string) => Promise<string[]>   // the photo's tags as typed
const GIVE_UP = 3   // reads failing in a row: offline, or Flickr is asking to slow down, and each one is already tried again several times (Vera M3)
/** Reads photos a few at a time. `each` returns true when enough have been read. A photo deleted on Flickr is passed over; any other failure is counted, and
 *  a few in a row stop the reading. */
async function readSome(ids: readonly string[], read: ReadTyped, each: (id: string, raws: string[]) => boolean): Promise<number> {
  let next = 0, failed = 0, inARow = 0, enough = false
  const worker = async (): Promise<void> => {
    while (!enough && next < ids.length) {
      const id = ids[next++]
      try { const raws = await read(id); inARow = 0; if (each(id, raws)) enough = true }
      catch (err) { if (!isGoneFromFlickr(err)) { failed++; if (++inARow >= GIVE_UP) enough = true } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, ids.length) }, worker))
  return failed
}
/** Whether the photos to check have been chosen. Not yet when the look for ones typed another way never finished. */
export const hasSample = (db: Database.Database, id: number): boolean => (db.prepare('SELECT sample_json AS s FROM tag_flickr_rename WHERE id = ?').get(id) as { s: string | null } | undefined)?.s != null
const typedOther = (raws: readonly string[], name: string, target: string): boolean => raws.some(r => flickrForm(r) === name && r !== target)

/** For a change of capitals or spacing only: finds photos where the tag is typed another way now, before Save is pressed. Each is read from Flickr, even
 *  one a count already read, because an old reading could be out of date and pass for a change that worked. A look that couldn't be finished and found
 *  nothing isn't saved, so the next update looks again and never calls it "none found" (Vera M2). */
export async function lookForOthers(db: Database.Database, id: number, read: ReadTyped): Promise<void> {
  const r = db.prepare("SELECT * FROM tag_flickr_rename WHERE id = ? AND how = 'spelling'").get(id) as Row | undefined
  const look = r && await lookNow(db, r, read)
  if (r && look && (look.finished || look.found.length > 0)) keepLook(db, r, look)
}
interface Look { found: string[]; finished: boolean; whole: boolean }   // finished: no photo failed; whole: it covered every photo with the tag and found's all of them
/** Saved only while this is still the change being waited for. */
const keepLook = (db: Database.Database, r: Row, l: Look): void => { db.prepare("UPDATE tag_flickr_rename SET sample_json = ?, whole = ? WHERE id = ? AND state IN ('waiting', 'renamed') AND opened = ?").run(JSON.stringify(l.found), l.whole ? 1 : 0, r.id, r.opened) }
async function lookNow(db: Database.Database, r: Row, read: ReadTyped): Promise<Look | null> {
  oddTable(db)
  const target = sameTagName(JSON.parse(r.to_json) as string[], r.tag)
  if (!target) return null
  const known = new Map((db.prepare('SELECT tp.photo_id AS id, pr.raws_json AS raws FROM tag_photo tp JOIN tag_names n ON n.id = tp.tag_id JOIN photo_raw pr ON pr.photo_id = tp.photo_id WHERE n.name = ?').all(r.tag) as { id: string; raws: string }[])
    .map(p => [p.id, typedOther(JSON.parse(p.raws) as string[], r.tag, target)] as const))
  const all = photosWith(db, r.tag)
  // Likeliest first: read before and typed another way, then not read yet, then read and right
  const order = [all.filter(p => known.get(p) === true), all.filter(p => !known.has(p)), all.filter(p => known.get(p) === false)].flatMap(g => pick(g, g.length))
  const ids = order.slice(0, LOOK_MAX), found: string[] = []
  let differ = 0   // can pass SAMPLE, as four are read at once: then the ones kept aren't all of them (Vera L1)
  const failed = await readSome(ids, read, (photo, raws) => { if (typedOther(raws, r.tag, target)) { differ++; if (found.length < SAMPLE) found.push(photo) } return differ >= SAMPLE })
  return { found, finished: failed === 0, whole: failed === 0 && ids.length === all.length && differ < SAMPLE }
}

/** Reads the chosen photos again, and stops at the first one still typed the old way: only every photo being right counts, so a tag that hasn't changed
 *  costs a few reads. right: how many now have the new typing. lost: photos where the tag isn't there in any typing, as when a name with a space was pasted
 *  without its quotation marks (Vera M4). */
export async function readAgain(db: Database.Database, id: number, read: ReadTyped): Promise<{ left: number; right: number; failed: number; lost: number }> {
  const r = db.prepare('SELECT * FROM tag_flickr_rename WHERE id = ?').get(id) as Row
  const target = sameTagName(JSON.parse(r.to_json) as string[], r.tag) ?? ''
  let left = 0, right = 0, lost = 0
  const failed = await readSome(JSON.parse(r.sample_json ?? '[]') as string[], read, (_p, raws) => {
    if (typedOther(raws, r.tag, target)) left++
    else if (raws.includes(target)) right++
    else lost++
    return left > 0
  })
  return { left, right, failed, lost }
}
/** Whether what was read shows the change worked: every photo could be read (Vera M1), none has the old typing, and more have the new one than lost the tag. */
export const worked = (c: { left: number; right: number; failed: number; lost: number }): boolean => c.left === 0 && c.failed === 0 && c.right > 0 && c.right > c.lost

/** The latest tag whose page on Flickr was opened after this time: an edit begun before it can't be undone cleanly. */
export function renamedSince(db: Database.Database, at: number): string | null {
  ensureRenameTable(db)
  return (db.prepare('SELECT shown FROM tag_flickr_rename WHERE opened > ? ORDER BY opened DESC LIMIT 1').get(at) as { shown: string } | undefined)?.shown ?? null
}
export const undoOff = (shown: string): string => `Can’t be undone: you opened Flickr’s page for ${shown} after this edit, and may have changed tags there.`

/** After a library update: settles each tag whose page was opened before the update began. Returns how many were put right by typing alone, whose rows leave
 *  Typed more than one way. The rest wait for the next update, up to WAIT_DAYS after the page was opened. A row that leaves doesn't come back by itself, so
 *  before one does, up to LOOK_MAX photos are read afresh and none may be typed another way (Vera N2).
 *  gone: another account, or none, so nothing more is read or saved. busy: no more reads this time; changes of name need none. ready: a look still going on. */
export async function settleRenames(db: Database.Database, scanStartedAt: number, read: ReadTyped, o: { now?: () => number; gone?: () => boolean; busy?: () => boolean; ready?: (id: number) => Promise<unknown> | undefined } = {}): Promise<number> {
  const now = o.now ?? Date.now, gone = o.gone ?? (() => false), busy = o.busy ?? (() => false)
  let fixed = 0
  for (const r of openRenames(db).sort((a, b) => (a.checked ?? 0) - (b.checked ?? 0))) {   // looked at longest ago first, so the most tags get a turn
    if (gone()) return fixed
    if (r.opened > scanStartedAt) continue
    // Only while it's still the same visit to Flickr's page: it may be opened again while photos are read
    const end = (state: 'done' | 'closed'): boolean => db.prepare("UPDATE tag_flickr_rename SET state = ?, checked = ? WHERE id = ? AND opened = ? AND state IN ('waiting', 'renamed')").run(state, now(), r.id, r.opened).changes > 0
    const still = (db.prepare('SELECT photo_count AS n FROM tag_names WHERE name = ?').get(r.tag) as { n: number } | undefined)?.n ?? 0
    if (still === 0) { end(r.how === 'spelling' ? 'closed' : 'done'); continue }   // a typing change that lost the tag didn't work, and there's no row left to settle
    if (r.how === 'spelling') {
      if (busy()) continue
      await o.ready?.(r.id)
      if (gone()) return fixed
      if (!hasSample(db, r.id)) await lookForOthers(db, r.id, read)   // never finished: the app was closed, or offline
      if (gone()) return fixed
      const at = db.prepare('SELECT sample_json AS s, whole FROM tag_flickr_rename WHERE id = ?').get(r.id) as { s: string | null; whole: number }
      if (at.s === null) continue   // Flickr couldn't be read
      const c = at.s === '[]' ? null : await readAgain(db, r.id, read)
      if (gone()) return fixed
      if (c && c.left + c.right + c.lost === 0 && c.failed > 0) continue   // nothing could be read: not a look, so it doesn't end the waiting
      if (c ? worked(c) : at.whole === 1) {
        const look = await lookNow(db, r, read)
        if (gone()) return fixed
        if (!look?.finished && !look?.found.length) continue
        // None was typed another way before the page opened: only every photo being read can settle that
        if (look.found.length === 0 && (c || look.whole)) { if (end('done')) { keepSpellings(db, r.id); fixed++ } continue }
        if (look.found.length > 0) keepLook(db, r, look)   // these are the ones to look at next time
      }
      db.prepare("UPDATE tag_flickr_rename SET checked = ? WHERE id = ? AND opened = ? AND state IN ('waiting', 'renamed')").run(now(), r.id, r.opened)
    }
    if (now() - r.opened > WAIT_DAYS * 24 * 60 * 60 * 1000) end('closed')
  }
  return fixed
}
/** The spellings Flickr lists now are kept, so the row this fixed can leave although Flickr goes on listing them (flickr-quirks 11b). */
const keepSpellings = (db: Database.Database, id: number): void => { db.prepare("UPDATE tag_flickr_rename SET raws_json = (SELECT json_group_array(w.raw) FROM tag_raw w JOIN tag_names n ON n.id = w.tag_id WHERE n.name = tag_flickr_rename.tag) WHERE id = ? AND how = 'spelling'").run(id) }

/** Tags whose typing was put right on Flickr, with the spellings listed then: a row about only those has nothing left to fix. */
export function settledSpellings(db: Database.Database): Map<string, Set<string>> {
  ensureRenameTable(db)
  const out = new Map<string, Set<string>>()
  for (const r of db.prepare('SELECT tag, to_json, raws_json FROM tag_flickr_rename WHERE raws_json IS NOT NULL ORDER BY id').all() as { tag: string; to_json: string; raws_json: string }[]) {
    out.set(r.tag, new Set([...JSON.parse(r.raws_json) as string[], ...JSON.parse(r.to_json) as string[]]))
  }
  return out
}
/** The tag a rename was under way for while this edit ran: begun before an update settled the rename, or while it's still waiting. The rename happens when
 *  you press Save on Flickr, some time after the page opens, so an edit made in between can't be undone cleanly either (Vera, 3.40 W2). An edit of the new
 *  name counts too: undoing Oslo → Paris could take Paris off a photo that Pairis → Paris had put it on (Vera N3). */
export function renamedDuring(db: Database.Database, began: number, tags: readonly string[]): string | null {
  ensureRenameTable(db)
  const rows = db.prepare("SELECT tag, shown, to_json FROM tag_flickr_rename WHERE state IN ('waiting', 'renamed') OR checked > ?").all(began) as { tag: string; shown: string; to_json: string }[]
  return rows.find(r => [r.tag, ...(JSON.parse(r.to_json) as string[]).map(flickrForm)].some(n => namesTag(tags, n)))?.shown ?? null
}
export const undoOffDuring = (shown: string): string => `You can’t undo this edit. You opened Flickr’s page for “${shown}” before making it, so its photos may have changed on Flickr too.`
/** Said before the edit starts, so nobody counts on an Undo that won't be there (Vera N1). */
export const noUndoLater = (shown: string): string => `You won’t be able to undo this edit. You recently opened Flickr’s page for “${shown}”, so its photos may have changed there too.`

/** A photo's tags as typed, or an error when it can't be read. */
const readFromFlickr: ReadTyped = async photoId => {
  const token = loadToken()
  if (!token) throw new Error('Signed out')
  const data = await flickrCall(token, 'flickr.photos.getInfo', { photo_id: photoId })
  return ((data.photo as { tags?: { tag?: { raw?: string }[] } } | undefined)?.tags?.tag ?? []).map(t => String(t.raw ?? '')).filter(Boolean)
}

export function registerRenameIpc(getWindow: () => BrowserWindow | null, inWay: (name: string) => string): void {
  const looking = new Map<number, Promise<void>>()   // finding photos typed another way, while the page is open
  // Signed out or switched accounts partway: the rest isn't read with another account's sign-in (Vera L4)
  const reader = (db: Database.Database): ReadTyped => async id => { if (getDb() !== db) throw new Error('Signed out'); return readFromFlickr(id) }
  ipcMain.handle('rename:offer', (_e, tag: unknown): RenameOffer => { try { return renameOffer(renameDb(), tag, inWay) } catch { return { ok: false, kind: 'no', message: '' } } })
  ipcMain.handle('rename:open', async (_e, tag: unknown, to: unknown): Promise<RenameReply> => {
    const db = renameDb()
    const offer = renameOffer(db, tag, inWay)
    if (!offer.ok) return { ok: false, message: offer.message }
    const names = newNamesFor(to)
    if ('message' in names) return { ok: false, message: names.message }
    for (const n of names.names) { const wait = inWay(flickrForm(n)); if (wait) return { ok: false, message: wait.replace('this tag', n) } }   // an edit of the new name comes first too (Vera N3)
    const url = renamePageUrl(loadToken()?.nsid, offer.tag)
    if (!url) return { ok: false, message: 'You’re signed out in FlickrFetch, so it can’t tell which account’s page to open. Sign in here in FlickrFetch, not in your browser, then try again.' }
    // Noted before the page opens, so Undo can't be left on by a note that failed to save; taken back if the browser doesn't open (Vera, 3.40 H2)
    const before = openRenames(db).find(r => r.tag === offer.tag)
    const id = noteRename(db, { name: offer.tag, shown: offer.shown, photos: offer.photos }, names.names)
    if (!hasSample(db, id) && !requestLog.backgroundShouldWait()) {   // not while Flickr asks to slow down: the next update looks then
      const look = lookForOthers(db, id, reader(db)).catch(() => undefined).finally(() => { if (looking.get(id) === look) looking.delete(id) })
      looking.set(id, look)
    }
    clipboard.writeText(asTyped(names.names))
    // An earlier visit to the same page stays noted: only this one is taken back
    try { await shell.openExternal(url) } catch { if (getDb() === db && !before) db.prepare('DELETE FROM tag_flickr_rename WHERE id = ?').run(id); return { ok: false, message: 'Couldn’t open your browser. Nothing was changed. Try again.' } }   // the address stays out of the log
    return { ok: true }
  })
  // After every library update, one round at a time. An update that ends during a round starts one more
  let settling = false, again = false
  const settle = async (): Promise<void> => {
    if (settling) { again = true; return }
    settling = true
    do {
      again = false
      try {
        const db = renameDb()
        let reads = 0
        const busy = (): boolean => reads >= ROUND_MAX || requestLog.backgroundShouldWait()
        const read: ReadTyped = async id => { if (busy()) throw new Error('Later'); reads++; return reader(db)(id) }   // a few of these in a row end the look
        const fixed = await settleRenames(db, lastScanStartedAt(), read, { gone: () => getDb() !== db, busy, ready: id => looking.get(id) })
        if (fixed > 0 && getDb() === db) getWindow()?.webContents.send('audit:spelling')   // the open Health Check lists are read again
      } catch { /* no database open, or another account's */ }
    } while (again)
    settling = false
  }
  onScanFinished(() => { void settle() })
}

/** Whether an edit names this Flickr tag, in what it takes off or puts on. */
export const namesTag = (tags: readonly string[], name: string): boolean => tags.some(t => listNames(t).includes(name))
