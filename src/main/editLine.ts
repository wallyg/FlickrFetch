import { ipcMain, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb, dbGeneration } from './database'
import { requireEditing } from './editing'
import { lastScanStartedAt, onScanFinished } from './tagIndex'
import { newRow } from './flickrSaid'
import { logError } from './logSafe'
import { REMOVED_MS, type EditLine, type LineDone, type LineItem, type LineKind, type LineNow, type LineReply } from '../shared/editLine'
import type { TagEditProgress } from '../shared/types'
import type { TitleBatchProgress } from '../shared/titleBatch'

// One line for every fix of titles and tags (#765, 3.44). Joining it is the approval; the main process starts each one when its turn comes, one at a time.
// The rules are Vera's (docs/reviews/security-3.44-start.md, 1 to 19). What a fix does, and how, stays in tagEdit.ts and titleBatch.ts: each says here how
// to begin, go on, pause and end one of its own, and tells this when one ends. Nothing here is written to the log file but fixed sentences.

const PACE_MS = 1000              // between two edits
const UPDATE_WAIT_MAX_MS = 90_000 // the next one starts once the library update after the one before is in, or after this long without one

export interface LineRow { id: number; created: number; kind: LineKind; back: number; state: string; place: number; ask_json: string; word_key: string; photos: number | null; may: number; ref: number | null; message: string; ended?: number }
/** What tagEdit.ts and titleBatch.ts each do for the line. ref is a tag edit's run or a title fix's batch. */
export interface LineEngine {
  working(): number | null                          // the one being worked on right now
  unfinished(): number[]                            // paused, stopped, or cut off by a quit or a crash (those are marked paused), newest first
  begin(row: LineRow): { ref: number } | { drop: string } | { over: true }   // called inside one transaction with the row's own mark, so it writes to the database only (rule 6)
  go(ref: number, back: boolean): void
  goesBack(ref: number): boolean                    // it was putting back when it paused
  turnBack(ref: number): void                       // Undo was pressed on a paused one: written down at once, so a crash before it starts doesn't forget it
  pause(): void
  stop(): void                                      // ends it after the photo in hand, keeping what's done
  ending?(): 'pause' | 'stop' | null                // which of those two was pressed, until that photo is done
  resumeWhy(ref: number): string                    // why it can't go on, or ''
  finish(ref: number): string                       // ends a paused one: '' when it did, or why not
  undoWhy(ref: number): string
  undoCount(ref: number): number
  progress(ref: number): { tags?: TagEditProgress; titles?: TitleBatchProgress }
  item(row: LineRow): Pick<LineItem, 'name'> & Partial<LineItem>
  unwanted?(row: LineRow): string                   // why one that waits shouldn't start any more, or ''
  needsUpdate?(row: LineRow): boolean               // it works out its photos from the library list when it starts, so it waits for the update after the edit before it
  updates?(ref: number): boolean                    // ending it here asked for a library update, which the next one waits for
  seen(ref: number): void
  elsewhere?(ref: number): boolean                  // the screen it was asked on has already said how it ended
  forget?(row: LineRow): void                       // started, dropped or removed: lets go of what was only needed while it waited
}
const engines = new Map<LineKind, LineEngine>()
export const registerEngine = (kind: LineKind, e: LineEngine): void => { engines.set(kind, e) }
const engine = (kind: LineKind): LineEngine => { const e = engines.get(kind); if (!e) throw new Error('No such edit'); return e }

export function ensureEditLine(d: Database.Database): void {
  d.exec(`
    CREATE TABLE IF NOT EXISTS edit_line (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created INTEGER NOT NULL,
      kind TEXT NOT NULL,                  -- 'titles' or 'tags'
      back INTEGER NOT NULL DEFAULT 0,     -- 1: puts back what an earlier one did
      state TEXT NOT NULL,                 -- waiting, started, dropped (couldn't start) or removed
      place INTEGER NOT NULL,              -- its turn: the lowest goes first
      ask_json TEXT NOT NULL DEFAULT '',   -- a tag edit: what was asked
      word_key TEXT NOT NULL DEFAULT '',   -- a title fix of one misspelling: which one
      photos INTEGER,                      -- how many when it was approved
      may INTEGER NOT NULL DEFAULT 0,      -- and how many more the fixes ahead may bring in
      ref INTEGER,                         -- the run or batch, once started; for an Undo, the one it puts back
      message TEXT NOT NULL DEFAULT '',
      seen INTEGER NOT NULL DEFAULT 0,
      ended INTEGER NOT NULL DEFAULT 0     -- when it ended, so a library update that began later is known to have read what it changed
    );
    CREATE INDEX IF NOT EXISTS idx_edit_line_state ON edit_line(state, place);
    -- A title fix that waits: its exact list, saved when it joined. ahead: the title as a fix ahead of it will leave it, not as it is on Flickr now
    CREATE TABLE IF NOT EXISTS edit_line_title (
      line_id INTEGER NOT NULL, seq INTEGER NOT NULL, photo_id TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL,
      kinds INTEGER NOT NULL DEFAULT 0, ahead INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (line_id, seq)
    ) WITHOUT ROWID;
  `)
  if (!(d.prepare('PRAGMA table_info(edit_line)').all() as { name: string }[]).some(c => c.name === 'ended')) d.exec('ALTER TABLE edit_line ADD COLUMN ended INTEGER NOT NULL DEFAULT 0')
}
let readyFor = -1
function db(): Database.Database {
  const d = getDb()
  if (!d) throw new Error('Database is not open')
  if (readyFor !== dbGeneration()) { ensureEditLine(d); moveOver(d); readyFor = dbGeneration() }
  return d
}
/** The open database, with the queue's tables made. */
export const lineDb = db
/** Tag edits left waiting by 3.43 or earlier come over once, and go from the old table (rule 19). Titles of ones that no longer wait are cleared. */
export function moveOver(d: Database.Database): void {
  d.transaction(() => {
    if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tag_edit_queue'").get()) {
      for (const r of d.prepare("SELECT created, ask_json, state, photos, message FROM tag_edit_queue WHERE state IN ('waiting', 'dropped') ORDER BY id").all() as { created: number; ask_json: string; state: string; photos: number | null; message: string }[]) {
        d.prepare("INSERT INTO edit_line (created, kind, state, place, ask_json, photos, message) VALUES (?, 'tags', ?, (SELECT MAX(COALESCE(MAX(place), 0), 0) + 1 FROM edit_line), ?, ?, ?)").run(r.created, r.state, r.ask_json, r.photos, r.message)
      }
      d.prepare("DELETE FROM tag_edit_queue WHERE state IN ('waiting', 'dropped')").run()
    }
    d.prepare("UPDATE edit_line SET ask_json = '' WHERE state = 'removed' AND ask_json != ''").run()   // nothing of a removed one is kept (Vera, 3.41 H2)
    d.prepare("DELETE FROM edit_line_title WHERE line_id NOT IN (SELECT id FROM edit_line WHERE state = 'waiting')").run()
    if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tag_edit_pair'").get()) d.prepare("DELETE FROM tag_edit_pair WHERE run_id IS NULL AND line_id NOT IN (SELECT id FROM edit_line WHERE state = 'waiting')").run()   // nor of a group of tags
  })()
}

// ── Moving, held, or leaving ─────────────────────────────────────────────────
// The line moves only while `moving` names the open database: after a quit, a crash, a sign-out or a restore nothing starts by itself (rule 14)
let moving = -1
let heldWhy: { opened: number; why: EditLine['why'] } | null = null
let leaving = -1
/** How many photos failed one after another, whichever edits they were in: small edits must not each use up a lost connection (#774). */
export const lostInRow = newRow()
let ready: { opened: number; go: () => void } | null = null   // what Resume or Undo asked for, once a one-photo save in hand is done
let update: { opened: number; since: number; timer: ReturnType<typeof setTimeout> } | null = null
const fresh = new Set<string>()   // one-photo changes asked for since the app opened: they never wait behind the line (rule 17)
const removedAt = new Map<string, number>()
const here = (id: number | string): string => `${dbGeneration()}|${id}`
let getWindow: () => BrowserWindow | null = () => null

const release = (): void => { moving = dbGeneration(); heldWhy = null }
const hold = (why: EditLine['why'] = ''): void => { moving = -1; heldWhy = { opened: dbGeneration(), why } }
const isLeaving = (): boolean => leaving === dbGeneration()
/** Signing out, quitting, restoring or removing data: nothing in the line starts from here on (rule 13). */
export const lineLeaving = (): void => { leaving = dbGeneration() }
/** It didn't happen after all. */
export const lineStays = (): void => { leaving = -1 }

const waiting = (): LineRow[] => db().prepare("SELECT * FROM edit_line WHERE state = 'waiting' ORDER BY place").all() as LineRow[]
const rowOf = (id: number): LineRow | undefined => db().prepare('SELECT * FROM edit_line WHERE id = ?').get(id) as LineRow | undefined
const isOne = (r: Pick<LineRow, 'kind' | 'photos' | 'may'>): boolean => r.kind === 'tags' && r.photos === 1 && r.may === 0
/** The line's own number for a run or a batch (rule 1). One begun by an earlier version is given one. */
function lineId(kind: LineKind, ref: number): number {
  const d = db()
  const r = d.prepare("SELECT id FROM edit_line WHERE kind = ? AND ref = ? AND state = 'started' ORDER BY id DESC LIMIT 1").get(kind, ref) as { id: number } | undefined
  return r?.id ?? Number(d.prepare("INSERT INTO edit_line (created, kind, back, state, place, ref) VALUES (?, ?, ?, 'started', (SELECT MAX(COALESCE(MAX(place), 0), 0) + 1 FROM edit_line), ?)").run(Date.now(), kind, engine(kind).goesBack(ref) ? 1 : 0, ref).lastInsertRowid)
}
interface Current { id: number; kind: LineKind; ref: number; going: boolean }
/** The one that is going, or paused and holding the rest. A one-photo save beside a title fix isn't it. */
function current(): Current | null {
  if (engines.size === 0) return null
  const t = engines.get('titles')?.working() ?? null, g = engines.get('tags')?.working() ?? null
  if (t !== null) return { id: lineId('titles', t), kind: 'titles', ref: t, going: true }
  const held = [...engines].flatMap(([kind, e]) => e.unfinished().map(ref => ({ id: lineId(kind, ref), kind, ref, going: false }))).filter(h => !(h.kind === 'tags' && h.ref === g)).sort((a, b) => b.id - a.id)[0]
  if (held) return held
  return g === null ? null : { id: lineId('tags', g), kind: 'tags', ref: g, going: true }
}

// ── Joining ──────────────────────────────────────────────────────────────────
export interface Joined { id: number; ahead: number; ref?: number; held: boolean }
/** Puts an approved edit in the line, and starts it if nothing is ahead. saved: writes whatever belongs to it, in the same step. */
export function joinLine(r: { kind: LineKind; ask?: string; wordKey?: string; photos: number; may?: number; back?: boolean; ref?: number }, saved?: (id: number) => void): Joined {
  const d = db(), now = current(), list = waiting(), ahead = list.length + (now ? 1 : 0)
  const one = isOne({ kind: r.kind, photos: r.photos, may: r.may ?? 0 }), first = !!r.back || one   // an Undo and a one-photo save go next (rules 17 and 18)
  // The ones that go next keep the order they were pressed in, at 0 and below, ahead of all the others (Vera, 3.45 rule 31)
  const place = first ? 0 : (d.prepare('SELECT MAX(COALESCE(MAX(place), 0), 0) + 1 AS n FROM edit_line').get() as { n: number }).n
  const id = d.transaction(() => {
    if (first) d.prepare("UPDATE edit_line SET place = place - 1 WHERE place <= 0 AND state IN ('waiting', 'removed')").run()
    const n = Number(d.prepare("INSERT INTO edit_line (created, kind, back, state, place, ask_json, word_key, photos, may, ref) VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?, ?, ?)")
      .run(Date.now(), r.kind, r.back ? 1 : 0, place, r.ask ?? '', r.wordKey ?? '', r.photos, r.may ?? 0, r.ref ?? null).lastInsertRowid)
    saved?.(n)
    return n
  })()
  if (one) fresh.add(here(id))
  if (ahead === 0) { release(); lostInRow.n = 0 }
  next()
  const row = rowOf(id)
  send()
  return { id, ahead: first ? (now ? 1 : 0) : ahead, held: moving !== dbGeneration(), ...(row?.state === 'started' && row.ref !== null ? { ref: row.ref } : {}) }
}

/** Starts whatever may start now. Called whenever something could have changed: it looks at everything itself. */
export function next(): void {
  try {
    if (isLeaving() || !getDb() || engines.size === 0) return
    const tags = engines.get('tags'), titles = engines.get('titles')
    if (tags && tags.working() !== null) return
    const list = waiting()
    // A change to one photo doesn't wait for titles, or behind a pause; only for a tag edit that isn't finished (rule 17)
    const one = list.find(r => isOne(r) && fresh.has(here(r.id)))
    if (one && tags && tags.unfinished().length === 0 && editingOn()) { if (start(one)) return }
    if (titles && titles.working() !== null) return
    if (ready) { const r = ready; ready = null; if (r.opened === dbGeneration()) { r.go(); return } }
    if (moving !== dbGeneration()) return
    if ([...engines.values()].some(e => e.unfinished().length > 0)) { hold(); return }   // any of them, not only the newest (rule 9)
    if (!waiting().length) return
    if (!editingOn()) { hold('off'); return }
    const reading = update?.opened === dbGeneration()
    for (const row of waiting()) { if (reading && engine(row.kind).needsUpdate?.(row)) return; if (start(row)) return }   // only an edit of a whole tag needs that update (#797)
  } catch (err) {
    logError('Could not start the next edit', err instanceof Error ? err.name : 'error')
    hold()
  }
}
let allowed: () => unknown = requireEditing
/** For tests, which have no sign-in: what says whether editing is on. */
export const editingCheck = (check: () => unknown): void => { allowed = check }
const editingOn = (): boolean => { try { allowed(); return true } catch { return false } }
/** Starts one that waits. Saving its run and taking it off the line are one step, so a crash never runs it twice or loses it (rule 6). False when it can't. */
function start(row: LineRow): boolean {
  const d = db(), e = engine(row.kind)
  let got: ReturnType<LineEngine['begin']>
  try {
    got = d.transaction(() => {
      const r = e.begin(row)
      if ('ref' in r) d.prepare("UPDATE edit_line SET state = 'started', ref = ?, seen = 0 WHERE id = ?").run(r.ref, row.id)
      else setAside(row, 'over' in r ? 'removed' : 'dropped', 'drop' in r ? r.drop : '')   // it doesn't hold up the others
      return r
    })()
  } catch (err) {
    logError('An edit in the queue could not start', err instanceof Error ? err.name : 'error')
    setAside(row, 'dropped', 'Something went wrong, so nothing was changed. Start it again from its list.')
    e.forget?.(row)
    return false
  }
  e.forget?.(row)
  if (!('ref' in got)) return false
  e.go(got.ref, row.back === 1)
  return true
}
function setAside(row: LineRow, state: 'dropped' | 'removed', message = ''): void {
  db().prepare('UPDATE edit_line SET state = ?, message = ? WHERE id = ?').run(state, message, row.id)
  db().prepare('DELETE FROM edit_line_title WHERE line_id = ?').run(row.id)
}

// ── What tagEdit.ts and titleBatch.ts tell the line ──────────────────────────
/** One has ended (over), or has paused and holds the rest. updating: a library update follows it, which the next one waits for. */
export function editEnded(o: { kind: LineKind; ref: number; over: boolean; updating: boolean }): void {
  known.clear()
  try { if (o.over) db().prepare("UPDATE edit_line SET ended = ? WHERE kind = ? AND ref = ? AND state = 'started'").run(Date.now(), o.kind, o.ref) } catch { /* no database open */ }
  if (isLeaving()) return   // nothing new may start while signing out or quitting (rule 13)
  try { if (o.over && engine(o.kind).elsewhere?.(o.ref)) { engine(o.kind).seen(o.ref); db().prepare('UPDATE edit_line SET seen = 1 WHERE kind = ? AND ref = ?').run(o.kind, o.ref) } } catch { /* no database open */ }
  if (!o.over) hold()
  else if (o.updating) {
    if (update) clearTimeout(update.timer)
    const opened = dbGeneration()
    update = { opened, since: Date.now(), timer: setTimeout(() => { update = null; if (opened === dbGeneration()) { next(); send() } }, UPDATE_WAIT_MAX_MS) }
    update.timer.unref?.()
  }
  const opened = dbGeneration()
  setTimeout(() => { if (opened === dbGeneration() && getDb()) { next(); send() } }, PACE_MS)
  send()
}
/** A library update has finished: the next edit needn't wait any longer. */
export function updateFinished(startedAt = lastScanStartedAt()): void {
  if (!update || startedAt < update.since) return   // one that began before the edit ended doesn't count
  clearTimeout(update.timer)
  update = null
  setTimeout(() => { if (getDb()) { next(); send() } }, PACE_MS)
}
/** A misspelling was marked as right, or something else changed what's wanted: its fix leaves the line with the reason (rule 4). */
export function sweepLine(unwanted?: (row: LineRow) => string): void {
  try {
    let any = false
    // One taken off a moment ago can still be put back, so it's looked at too. It was taken off anyway, so it goes without a word (Vera, 3.45)
    const off = (db().prepare("SELECT * FROM edit_line WHERE state = 'removed'").all() as LineRow[]).filter(r => removedAt.has(here(r.id)))
    for (const row of [...waiting(), ...off]) {
      const why = unwanted ? unwanted(row) : engine(row.kind).unwanted?.(row)
      if (!why) continue
      const gone = removedAt.delete(here(row.id))
      setAside(row, gone ? 'removed' : 'dropped', gone ? '' : why); engine(row.kind).forget?.(row); any = true
    }
    if (any) { next(); send() }
  } catch { /* no library yet */ }
}
/** What waits, in order, for a check that has to know what the fixes ahead will do. */
export const lineWaiting = waiting
export const lineRow = (id: number): LineRow | undefined => { const r = rowOf(id); return r && r.state === 'removed' && removedAt.has(here(id)) ? { ...r, state: 'waiting' } : r }   // one that can still be taken back isn't gone yet

// ── What the window may ask ──────────────────────────────────────────────────
const CHANGED: LineReply = { ok: false, message: 'The queue has moved on since. Nothing was changed. Look at it again, then press the button once more.' }
/** Why nothing can join or start now, or ''. */
export const whyNot = (): string => { if (isLeaving()) return 'FlickrFetch is closing or signing out, so nothing was started.'; try { allowed(); return '' } catch (err) { return err instanceof Error ? err.message : 'Editing is off.' } }

export function pauseLine(): void {
  const c = current()
  ready = null   // a Resume or Undo still waiting for a one-photo save is called off too
  hold()   // first: a pause on the last photo, between two edits or during a library update still holds the next one (rule 8)
  if (c?.going) engine(c.kind).pause()
  send()
}
/** One press carries on: the paused edit, or the next one when nothing is halfway. id: the edit the button was about, or null. */
export function resumeLine(id: number | null): LineReply {
  const why = whyNot()
  if (why) return { ok: false, message: why }
  const c = current()
  if ((c?.id ?? null) !== id && !(id === null && c?.going)) return CHANGED
  if (c && !c.going) {
    const e = engine(c.kind), off = e.resumeWhy(c.ref)
    if (off) return { ok: false, message: off }
    // Asked again when it really starts: its spelling may be marked as right while a one-photo save finishes (Vera, 3.44)
    ready = { opened: dbGeneration(), go: () => { if (e.resumeWhy(c.ref)) { hold(); send() } else e.go(c.ref, e.goesBack(c.ref)) } }
  }
  lostInRow.n = 0   // starts counting again
  release()
  next()
  send()
  return { ok: true }
}
/** Stop this edit: it ends after the photo in hand, what's done stays, and the next one starts. */
export function stopEdit(id: number): LineReply {
  const c = current()
  if (!c || c.id !== id || !c.going) return CHANGED
  engine(c.kind).stop()
  send()   // Stopping… shows at once
  return { ok: true }
}
/** Finish here: the paused one ends as it is, and the rest goes on. */
export function finishEdit(id: number): LineReply {
  const c = current()
  if (!c || c.id !== id || c.going) return CHANGED
  const why = engine(c.kind).finish(c.ref)
  if (why) return { ok: false, message: why }
  ready = null   // a Resume pressed just before must not go on with it after all
  release()
  editEnded({ kind: c.kind, ref: c.ref, over: true, updating: engine(c.kind).updates?.(c.ref) ?? false })
  return { ok: true }
}
/** Puts back what one did. It goes next: after the edit that's going, before the ones that wait (rule 18). The one that's paused goes back right away. */
export function undoEdit(kind: LineKind, ref: number): LineReply & { started?: boolean } {
  const why = whyNot()
  if (why) return { ok: false, message: why }
  const e = engine(kind)
  if (e.working() === ref) return { ok: false, message: 'This edit is still going. Press Pause first, then Undo.' }
  const off = e.undoWhy(ref)
  if (off) return { ok: false, message: off }
  if (waiting().some(r => r.kind === kind && r.back === 1 && r.ref === ref)) return { ok: true }
  known.clear()
  const c = current()
  if (c && !c.going && c.kind === kind && c.ref === ref) {
    const id = Number(db().prepare("INSERT INTO edit_line (created, kind, back, state, place, photos, ref) VALUES (?, ?, 1, 'started', (SELECT MAX(COALESCE(MAX(place), 0), 0) + 1 FROM edit_line), ?, ?)").run(Date.now(), kind, e.undoCount(ref), ref).lastInsertRowid)
    e.turnBack(ref)
    ready = { opened: dbGeneration(), go: () => e.go(ref, true) }
    release()
    next()
    send()
    return { ok: true, started: rowOf(id)?.state === 'started' }
  }
  return { ok: true, started: joinLine({ kind, back: true, ref, photos: e.undoCount(ref) }).ref !== undefined }
}
/** Takes one off the line. It changes nothing on Flickr, and it can be taken back for a few seconds (#678). */
export function removeEdit(id: number): LineReply {
  const row = rowOf(id)
  if (!row || !['waiting', 'dropped'].includes(row.state)) return CHANGED
  if (row.state === 'dropped') { setAside(row, 'removed'); engine(row.kind).forget?.(row); send(); return { ok: true } }
  db().prepare("UPDATE edit_line SET state = 'removed' WHERE id = ?").run(id)
  const key = here(id), opened = dbGeneration()
  removedAt.set(key, Date.now())
  setTimeout(() => {
    if (!removedAt.delete(key) || opened !== dbGeneration() || !getDb()) return
    try { const r = rowOf(id); if (r) { setAside(r, 'removed'); engine(r.kind).forget?.(r) } } catch { /* signed out */ }
    send()
  }, REMOVED_MS).unref?.()
  known.clear()
  send()
  return { ok: true }
}
export function takeBackEdit(id: number): LineReply {
  const key = here(id)
  if (!removedAt.has(key) || rowOf(id)?.state !== 'removed') return { ok: false, message: 'It’s too late to put it back in the queue. Start it again from its list.' }
  removedAt.delete(key)
  db().prepare("UPDATE edit_line SET state = 'waiting' WHERE id = ?").run(id)
  known.clear()
  next()
  send()
  return { ok: true }
}
/** The box was closed with nothing going or waiting: what it showed has been seen. */
export function seenLine(): void {
  try {
    if (current() || waiting().length) return
    for (const r of db().prepare("SELECT DISTINCT kind, ref FROM edit_line WHERE state = 'started' AND seen = 0").all() as { kind: LineKind; ref: number }[]) engine(r.kind).seen(r.ref)
    db().prepare("UPDATE edit_line SET seen = 1 WHERE state = 'started'").run()
    send()
  } catch { /* no library yet */ }
}

// ── How it stands ────────────────────────────────────────────────────────────
const known = new Map<string, LineDone>()   // the finished ones don't change until something else ends, so each is counted once
/** Something a finished one says has changed without another edit ending: it's worked out again and the window is told. */
export function doneChanged(): void { known.clear(); send() }
/** The library has been updated since it ended, by an update that began after it: a row that's still listed needs its button again (3.44). Kept in the
 *  library, so it's still known after a restart. ended is 0 for an edit from before it was kept: when it was asked for is the nearest there is. */
function listsReadSince(r: LineRow): boolean {
  try {
    const began = db().prepare("SELECT value FROM tag_index_meta WHERE key = 'last_scan_start'").get() as { value: string } | undefined
    return Number(began?.value ?? 0) >= (r.ended || r.created)
  } catch { return false }   // no library list yet
}
function finished(now: Current | null): LineDone[] {
  const out: LineDone[] = [], had = new Set<string>()
  for (const r of db().prepare("SELECT * FROM edit_line WHERE state = 'started' AND seen = 0 AND ref IS NOT NULL ORDER BY id DESC").all() as LineRow[]) {
    const key = `${r.kind}|${r.ref}`
    if (had.has(key)) continue   // an Undo takes the place of what it put back
    had.add(key)
    if (now && now.kind === r.kind && now.ref === r.ref && !(r.back === 1)) continue
    if (now && now.kind === r.kind && now.ref === r.ref) { const was = db().prepare("SELECT * FROM edit_line WHERE kind = ? AND ref = ? AND back = 0 AND state = 'started' AND id < ? ORDER BY id DESC LIMIT 1").get(r.kind, r.ref, r.id) as (LineRow & { seen: number }) | undefined; if (!was || was.seen) continue; const d = describe(was); if (d) out.push({ ...d, undoing: 'going' }); continue }
    if (engine(r.kind).unfinished().includes(r.ref as number) || engine(r.kind).working() === r.ref) continue
    const d = known.get(here(r.id)) ?? describe(r)
    if (!d) continue
    known.set(here(r.id), d)
    out.push(r.kind === 'tags' && listsReadSince(r) ? { ...d, listed: true } : d)
  }
  return out
}
/** One edit that has ended, looked up by its own number: History lists ones the queue no longer shows (#783). id is 0, as it isn't a row of the queue. */
export const describeEdit = (kind: LineKind, ref: number): LineDone | null => describe({ id: 0, created: 0, kind, back: 0, state: 'started', place: 0, ask_json: '', word_key: '', photos: null, may: 0, ref, message: '' })
function describe(r: LineRow): LineDone | null {
  const e = engine(r.kind), ref = r.ref as number, p = e.progress(ref)
  if (!p.tags && !p.titles) return null
  const off = r.back ? '' : e.undoWhy(ref)
  return { id: r.id, kind: r.kind, ref, back: r.back === 1, name: e.item({ ...r, back: 0 }).name, ...(off ? { undoOff: off } : {}), ...p }
}
export function lineStatus(): EditLine {
  const c = current(), list = db().prepare("SELECT * FROM edit_line WHERE state = 'waiting' OR (state = 'removed' AND created > ?) ORDER BY place").all(Date.now() - 30 * 86_400_000) as LineRow[]
  const rows = list.filter(r => r.state === 'waiting' || removedAt.has(here(r.id)))
  const item = (r: LineRow): LineItem => ({ id: r.id, kind: r.kind, back: r.back === 1, photos: r.photos ?? 0, ...(r.may ? { upTo: (r.photos ?? 0) + r.may } : {}), ...(r.ref !== null ? { ref: r.ref } : {}), ...(r.state === 'removed' ? { removed: true } : {}), ...(r.message ? { message: r.message } : {}), ...engine(r.kind).item(r) })
  let now: LineNow | null = null
  if (c) { const back = engine(c.kind).goesBack(c.ref), r = rowOf(c.id) as LineRow, end = engine(c.kind).ending?.() ?? null; now = { ...c, back, name: engine(c.kind).item({ ...r, back: 0 }).name, ...(c.going && end ? { ending: end } : {}), ...engine(c.kind).progress(c.ref) } }
  const some = rows.some(r => r.state === 'waiting'), held = c ? !c.going : some && moving !== dbGeneration()
  const undo = new Set(rows.filter(r => r.back === 1 && r.state === 'waiting').map(r => `${r.kind}|${r.ref}`))
  return {
    now, waiting: rows.map(item), dropped: (db().prepare("SELECT * FROM edit_line WHERE state = 'dropped' ORDER BY id").all() as LineRow[]).map(item),
    finished: finished(c).map(d => (undo.has(`${d.kind}|${d.ref}`) ? { ...d, undoing: 'queued' as const } : d)),
    held, why: !held ? '' : heldWhy?.opened !== dbGeneration() ? 'closed' : heldWhy.why === 'off' && editingOn() ? '' : heldWhy.why, ...beside(c), soon: !c && some && !held
  }
}
/** Another edit that isn't the one the box is about: a change to one photo that goes beside a fix of titles, or one that paused there. */
function beside(c: Current | null): Pick<EditLine, 'beside'> {
  if (!c) return {}
  const name = (kind: LineKind, ref: number): string => engine(kind).item({ ...(rowOf(lineId(kind, ref)) as LineRow), back: 0 }).name
  const g = engines.get('tags')?.working() ?? null
  if (g !== null && !(c.kind === 'tags' && c.ref === g)) return { beside: { name: name('tags', g), going: true } }
  for (const [kind, e] of engines) for (const ref of e.unfinished()) if (!(c.kind === kind && c.ref === ref)) return { beside: { name: name(kind, ref), going: false } }
  return {}
}
/** The same, or null while no library is open. */
export const lineNow = (): EditLine | null => { try { return getDb() ? lineStatus() : null } catch { return null } }
export function send(): void {
  const w = getWindow()
  if (!w || !getDb()) return
  try { w.webContents.send('line:changed', lineStatus()) } catch { /* no library yet, or the window has gone */ }
}

export function registerEditLineIpc(windowOf: () => BrowserWindow | null): void {
  getWindow = windowOf
  onScanFinished(() => updateFinished())
  const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0
  const safely = (fn: () => LineReply): LineReply => { try { return fn() } catch (err) { logError('The edit queue could not do that', err instanceof Error ? err.name : 'error'); return { ok: false, message: 'Something went wrong. Nothing was changed. Try again.' } } }
  ipcMain.handle('line:status', (): EditLine | null => lineNow())
  ipcMain.handle('line:pause', () => { try { pauseLine() } catch { /* no library open */ } })
  ipcMain.handle('line:resume', (_e, id: unknown): LineReply => safely(() => (id === null || isId(id) ? resumeLine(id) : CHANGED)))
  ipcMain.handle('line:stop', (_e, id: unknown): LineReply => safely(() => (isId(id) ? stopEdit(id) : CHANGED)))
  ipcMain.handle('line:finishHere', (_e, id: unknown): LineReply => safely(() => (isId(id) ? finishEdit(id) : CHANGED)))
  ipcMain.handle('line:undo', (_e, id: unknown): LineReply => safely(() => { const r = isId(id) ? rowOf(id) : undefined; return r && r.state === 'started' && r.ref !== null ? undoEdit(r.kind, r.ref) : CHANGED }))
  ipcMain.handle('line:remove', (_e, id: unknown): LineReply => safely(() => (isId(id) ? removeEdit(id) : CHANGED)))
  ipcMain.handle('line:takeBack', (_e, id: unknown): LineReply => safely(() => (isId(id) ? takeBackEdit(id) : CHANGED)))
  ipcMain.handle('line:seen', () => seenLine())
}
