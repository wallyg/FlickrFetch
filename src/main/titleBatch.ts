import { ipcMain, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb, dbGeneration } from './database'
import { requireEditing } from './editing'
import { ownerNsid } from './owner'
import { requestLog } from './flickr'
import { flickrText, noteText, textLog, textSaves, ensureTextEditTable } from './textEdit'
import { healthIds, misspelledRows } from './photoHealth'
import { acceptTitleWord, isAccepted, lookAtWords, placeFixKey, spellingFine, spellingUsed, type WordFix } from './titleSpelling'
import { loadSettings } from './settings'
import { ruleState } from '../shared/cleanupRules'
import { changedWord, lettersApart, respell, saidAs, startPlace, titleWords, typedSpelling, wordKey, WORD_SKIP_WHY, type Misspelling } from '../shared/titleSpelling'
import { holdCounting } from './tagAudit'
import { updateAfterTitles } from './tagIndex'
import { kindsToFix, TIDY } from './titleTidy'
import { registerLongEdit } from './longEdit'
import { doneChanged, editEnded, joinLine, lineDb, lostInRow, lineWaiting, registerEngine, send as sendLine, sweepLine, undoEdit, whyNot, type LineRow } from './editLine'
import { TitleBatchRunner, CAN_UNDO, type TitleRow, type TitleRowState, type TitleStore } from './titleBatchRun'
import { tidyPlan, tidyMask, SKIP_WHY, TIDY_KINDS } from '../shared/titleTidy'
import { TITLE_BATCH_MAX, batchName, GOING, HELD, type TitleBatchLeft, type TitleBatchProgress, type TitleBatchReply, type TitleBatchState, type TitleLeft, type TitleLine, type TitlePreview, type TitlePreviewReply, type TitleWord, type TypedReply } from '../shared/titleBatch'
import type { TitlesInLine } from '../shared/editLine'
import type { TextLog } from './textEditRun'
import type { HealthExportQuery } from '../shared/types'
import { logError } from './logSafe'

// Fix many titles at once (#372, 3.42): the check before it, its own saved list, and what the window may ask for. The run itself is titleBatchRun.ts.
// The window never sends a title: the main process works out every line, keeps the check, and Start names it and the photos to leave out (Vera's rules in
// docs/reviews/security-3.42-start.md). No title, word or photo number goes in the log file.

export function ensureTitleBatchTables(d: Database.Database): void {
  ensureTextEditTable(d)
  d.exec(`
    CREATE TABLE IF NOT EXISTS title_batch (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created INTEGER NOT NULL,
      kind TEXT NOT NULL,             -- 'spacing', or 'word' or 'place': one misspelling in many titles (#594)
      state TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      seen INTEGER NOT NULL DEFAULT 0 -- 1 once its finish line was closed; Undo stays under Recent title fixes
    );
    CREATE TABLE IF NOT EXISTS title_batch_row (
      batch_id INTEGER NOT NULL,
      seq INTEGER NOT NULL,
      photo_id TEXT NOT NULL,
      before TEXT NOT NULL,           -- exactly as the library list had it, and as the check showed it
      after TEXT NOT NULL,            -- exactly what is sent
      kinds INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'todo',
      edit_id INTEGER,                -- its line in text_edit, which is what Undo works from
      tries INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (batch_id, seq)
    ) WITHOUT ROWID;
  `)
  // The title it was approved with is how a fix ahead of it would leave it, not how it was on Flickr then (3.44): if it's left alone, that may be why
  if (!(d.prepare('PRAGMA table_info(title_batch_row)').all() as { name: string }[]).some(c => c.name === 'ahead')) d.exec('ALTER TABLE title_batch_row ADD COLUMN ahead INTEGER NOT NULL DEFAULT 0')
}
function db(): Database.Database {
  const d = getDb()
  if (!d) throw new Error('Database is not open')
  ensureTitleBatchTables(d)
  return d
}

const COLUMNS = 'seq, photo_id AS photoId, before, after, state, edit_id AS editId, tries'
export function titleStore(d: Database.Database): TitleStore {
  return {
    next: id => (d.prepare(`SELECT ${COLUMNS} FROM title_batch_row WHERE batch_id = ? AND state IN ('sending', 'todo') ORDER BY state = 'todo', seq LIMIT 1`).get(id) as TitleRow | undefined) ?? null,
    undoRows: id => d.prepare(`SELECT ${COLUMNS} FROM title_batch_row WHERE batch_id = ? AND state IN (${CAN_UNDO.map(s => `'${s}'`).join(',')}) ORDER BY state = 'undofail', seq`).all(id) as TitleRow[],
    save: (id, r) => { d.prepare('UPDATE title_batch_row SET state = ?, edit_id = ?, tries = ? WHERE batch_id = ? AND seq = ?').run(r.state, r.editId, r.tries, id, r.seq) },
    setState: (id, state, message = '') => { d.prepare('UPDATE title_batch SET state = ?, message = ? WHERE id = ?').run(state, message, id) }
  }
}

export type BatchKind = 'spacing' | 'word' | 'place'
/** Saves the whole list in one step, before the first call to Flickr. */
export function createBatch(d: Database.Database, lines: readonly TitleLine[], kind: BatchKind = 'spacing'): number {
  return d.transaction(() => {
    const id = Number(d.prepare("INSERT INTO title_batch (created, kind, state) VALUES (?, ?, 'paused')").run(Date.now(), kind).lastInsertRowid)
    const put = d.prepare('INSERT INTO title_batch_row (batch_id, seq, photo_id, before, after, kinds, ahead) VALUES (?, ?, ?, ?, ?, ?, ?)')
    lines.forEach((l, i) => put.run(id, i, l.photoId, l.before, l.after, tidyMask(l.kinds), l.ahead ? 1 : 0))
    return id
  })()
}

/** The word a batch was about, worked out from its titles: it isn't kept anywhere else. */
function wordOfBatch(d: Database.Database, id: number): { from: string; to: string } | null {
  const place = placeOfBatch(d, id)
  if (place) return saidAs({ ...place, place: true })
  return wordFrom(d.prepare('SELECT before, after FROM title_batch_row WHERE batch_id = ? ORDER BY seq LIMIT 20').all(id) as { before: string; after: string }[], false)
}
function wordFrom(rows: readonly { before: string; after: string }[], place: boolean): { from: string; to: string } | null {
  const a = place && rows[0] && startPlace(rows[0].before), b = place && rows[0] && startPlace(rows[0].after)
  if (a && b) return saidAs({ word: a.place, to: b.place, place: true })
  const found = rows.map(r => changedWord(r.before, r.after)).filter(w => w !== null)
  return found.find(w => w.from !== w.from.toUpperCase()) ?? found[0] ?? null   // one title all in capitals doesn't name it
}

export function batchProgress(d: Database.Database, id: number): TitleBatchProgress | null {
  const b = d.prepare('SELECT id, created, kind, state, message, seen FROM title_batch WHERE id = ?').get(id) as { id: number; created: number; kind: string; state: TitleBatchState; message: string; seen: number } | undefined
  if (!b) return null
  const word = b.kind !== 'spacing' ? wordOfBatch(d, id) : null
  const n: Partial<Record<TitleRowState, number>> = {}
  for (const r of d.prepare('SELECT state, COUNT(*) AS n FROM title_batch_row WHERE batch_id = ? GROUP BY state').all(id) as { state: TitleRowState; n: number }[]) n[r.state] = r.n
  const c = (...s: TitleRowState[]): number => s.reduce((t, k) => t + (n[k] ?? 0), 0)
  const fixing = b.state === 'running' || b.state === 'paused'
  return {
    batchId: b.id, state: b.state, message: b.message, created: b.created, seen: b.seen === 1, ...(word ? { word } : {}), ...(mayReturn.has(batchHere(id)) && b.state === 'done' && !n.undone && n.saved ? { mayReturn: true } : {}),
    total: Object.values(n).reduce((t, k) => t + k, 0), fixed: c('saved'), unsure: c('unsure') + (fixing ? 0 : c('sending')), left: c('changed', 'right', 'gone', 'failed'),
    toDo: fixing ? c('todo', 'sending') : 0, notReached: c('dropped') + (fixing ? 0 : c('todo')), undone: c('undone'), kept: c('kept'), undoFail: c('undofail'), canUndo: c(...CAN_UNDO)
  }
}

// ── What is going now ────────────────────────────────────────────────────────
let current: { runner: TitleBatchRunner; batchId: number; ended: Promise<void>; opened: number; leaving: boolean } | null = null   // leaving: paused by a sign-out or a quit
let waiting = false
let inHand = 0   // this batch's own photo in the save queue, which isn't a title saved by hand
export const titleBatchInHand = (): number => inHand
const stateOf = (id: number): TitleBatchState | undefined => (db().prepare('SELECT state FROM title_batch WHERE id = ?').get(id) as { state: TitleBatchState } | undefined)?.state
/** Many titles are being fixed or put back right now. */
export const titleBatchGoing = (): boolean => { try { return !!current && current.opened === dbGeneration() && GOING.includes(stateOf(current.batchId) as TitleBatchState) } catch { return false } }

/** For the quit check: how far it is, or null. */
export function titleBatchRunning(): TitleBatchProgress | null { try { return titleBatchGoing() && current ? batchProgress(db(), current.batchId) : null } catch { return null } }
/** The one going or paused, or else the newest one whose finish line is still open; and one that was going when the app closed is paused. */
export function titleBatchStatus(): TitleBatchProgress | null {
  const d = db()
  for (const r of d.prepare("SELECT id, state FROM title_batch WHERE state IN ('running', 'undoing')").all() as { id: number; state: TitleBatchState }[]) {
    if (current?.batchId === r.id && current.opened === dbGeneration()) continue
    titleStore(d).setState(r.id, r.state === 'running' ? 'paused' : 'undopaused')
  }
  const id = (d.prepare(`SELECT id FROM title_batch WHERE state NOT IN ('done', 'undone') OR seen = 0 ORDER BY state IN ('done', 'undone'), id DESC LIMIT 1`).get() as { id: number } | undefined)?.id
  const p = id === undefined ? null : batchProgress(d, id)
  return p && waiting && titleBatchGoing() ? { ...p, waiting } : p
}

/** Pauses for a sign-out or a quit: the photo in hand is finished first, for 15 seconds at most (rule 25). Nothing starts again by itself. */
export const QUIT_PAUSED = 'Paused when FlickrFetch quit. Press Resume to continue.'
export async function pauseTitleBatch(message = 'Paused when you signed out. Press Resume to continue.', max = 15_000): Promise<void> {
  const c = current
  if (!c || !titleBatchGoing()) return
  c.leaving = true
  c.runner.pause()
  await Promise.race([c.ended, new Promise(r => setTimeout(r, max))])
  try {
    const s = stateOf(c.batchId)
    if (s && s !== 'done' && s !== 'undone') titleStore(db()).setState(c.batchId, s === 'running' || s === 'paused' ? 'paused' : 'undopaused', message)
  } catch (err) { logError('Could not pause the title fixes', err) }
}

function goOn(batchId: number, way: 'run' | 'undo', getWindow: () => BrowserWindow | null): void {
  const opened = dbGeneration()
  const d = db()
  const same = <A>(fn: () => A): A => { if (dbGeneration() !== opened) throw new Error('Signed out while fixing titles.'); return fn() }
  const store = titleStore(d), log = textLog(d)
  const guardedStore: TitleStore = { next: id => same(() => store.next(id)), undoRows: id => same(() => store.undoRows(id)), save: (id, r) => same(() => store.save(id, r)), setState: (id, s, m) => same(() => store.setState(id, s, m)) }
  const guardedLog: TextLog = { add: (...a) => same(() => log.add(...a)), get: id => same(() => log.get(id)), save: r => same(() => log.save(r)) }
  const send = (last?: TitleBatchProgress['last']): void => {
    if (dbGeneration() !== opened) return
    const p = batchProgress(d, batchId)
    if (p) getWindow()?.webContents.send('titleBatch:progress', { ...p, ...(waiting ? { waiting } : {}), ...(last ? { last } : {}) })
    sendLine()
  }
  const runner = new TitleBatchRunner(guardedStore, guardedLog, flickrText, {
    ownerNsid: ownerNsid() ?? '',
    line: async job => {
      while (textSaves.pending > 0) await textSaves.idle()   // a title you saved by hand goes first
      inHand = 1
      try { return await textSaves.run(job) } finally { inHand = 0 }
    },
    shouldWait: () => requestLog.backgroundShouldWait(), lost: lostInRow,
    noted: (photoId, text) => { if (dbGeneration() === opened) noteText(d, photoId, text) },
    onChange: now => { waiting = now.waiting; send(now.last) }
  })
  waiting = false
  // Changes made by a photo that was running when the state was written: 'running' is set before anything else asks whether one is going
  store.setState(batchId, way === 'run' ? 'running' : 'undoing')
  d.prepare('UPDATE title_batch SET seen = 0 WHERE id = ?').run(batchId)
  // Said before it starts: its first word to the window reads the queue, which takes one marked going that nobody says is going for one cut off by a quit
  const mine = { runner, batchId, ended: Promise.resolve(), opened, leaving: false }
  current = mine
  mine.ended = (way === 'run' ? runner.run(batchId) : runner.undo(batchId)).catch(err => {
    logError('Fixing titles stopped', err instanceof Error ? err.name : 'error')
    if (dbGeneration() === opened) store.setState(batchId, way === 'run' ? 'paused' : 'undopaused', 'It stopped partway. Press Resume to carry on.')
  }).catch(() => logError('Could not note that the title fixes stopped', 'error')).then(() => {
    if (current?.runner !== runner) return   // signed out and back in, and a new run has started since: this one's end is not its end (Vera, 3.42 check 2)
    const leaving = current.leaving
    waiting = false
    current = null
    if (dbGeneration() !== opened) return
    send()
    if (leaving) return   // nothing new may start while signing out or quitting: no library update, nothing in the queue (check 3)
    const over = !HELD.includes(stateOf(batchId) as TitleBatchState)
    editEnded({ kind: 'titles', ref: batchId, over, updating: over })   // before the update, which the next one waits for
    updateAfterTitles(getWindow)   // the one update that waited for it
  })
  sendLine()
}

// ── The check before it ──────────────────────────────────────────────────────
let checks = 0
type Asked = { photoId: string; title: string | undefined; ahead?: true; queued?: true }[]   // ahead: as a fix ahead will leave it. queued: a fix ahead takes care of it
/** ready: what's on screen can be started. false while no spelling is picked, or the one typed can't be used. word: the misspelling as it was offered, and the photos asked about, so a typed
 *  spelling is worked out from the main process's own word and list (#755) */
interface KeptWord { fix: WordFix; ask: Asked; every: boolean; to: string; typed: boolean; unknown: boolean }
let kept: { id: number; opened: number; owner: string; lines: TitleLine[]; ready: boolean; kind: BatchKind; word?: KeptWord } | null = null
const PHOTO_ID = /^\d{1,20}$/
const reasonOk = (r: string | undefined): boolean => !r || (TIDY_KINDS as readonly string[]).includes(r)   // one it doesn't know is refused, never read as no filter
const NOT_SURE = "Couldn't tell which titles to fix. Nothing was changed. Close this and try again."

/** A list of photo numbers, or nothing at all: a missing or odd one is never read as every photo. */
export const photoIds = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= 5000 && v.every(x => typeof x === 'string' && PHOTO_ID.test(x))

/** The titles that fixes in the queue will change, as they will leave them (rule 5 of Vera's 3.44 list): the one going or paused, then the ones that wait,
 *  in order. A title that no longer reads as a fix expects is left alone by it, so it isn't counted on. */
export function titlesAhead(d: Database.Database): Map<string, string> {
  const out = new Map<string, string>(), title = d.prepare('SELECT title FROM photo_meta WHERE photo_id = ?')
  const step = (photoId: string, from: string, to: string): void => { if ((out.get(photoId) ?? (title.get(photoId) as { title: string } | undefined)?.title) === from) out.set(photoId, to) }
  type R = { photoId: string; before: string; after: string }
  const undoing = (id: number): void => { for (const r of d.prepare(`SELECT photo_id AS photoId, before, after FROM title_batch_row WHERE batch_id = ? AND state IN (${CAN_UNDO.map(s => `'${s}'`).join(',')})`).all(id) as R[]) step(r.photoId, r.after, r.before) }
  for (const b of d.prepare("SELECT id, state FROM title_batch WHERE state NOT IN ('done', 'undone') ORDER BY id").all() as { id: number; state: TitleBatchState }[]) {
    if (b.state === 'undoing' || b.state === 'undopaused') undoing(b.id)
    else for (const r of d.prepare("SELECT photo_id AS photoId, before, after FROM title_batch_row WHERE batch_id = ? AND state IN ('todo', 'sending') ORDER BY seq").all(b.id) as R[]) step(r.photoId, r.before, r.after)
  }
  for (const w of lineWaiting()) {
    if (w.kind !== 'titles') continue
    if (w.back) undoing(w.ref as number)
    else for (const r of d.prepare('SELECT photo_id AS photoId, before, after FROM edit_line_title WHERE line_id = ? ORDER BY seq').all(w.id) as R[]) step(r.photoId, r.before, r.after)
  }
  return out
}
const NONE_AHEAD: ReadonlyMap<string, string> = new Map()

/** Works out every line for these photos, in the list's order: only ones that are in the list now, whatever was asked. */
export function planLines(d: Database.Database, ids: readonly string[], ahead = NONE_AHEAD): { lines: TitleLine[]; left: TitleLeft[]; more: number; queued?: number } {
  const title = d.prepare('SELECT title FROM photo_meta WHERE photo_id = ?')
  const lines: TitleLine[] = [], left: TitleLeft[] = []
  let more = 0, queued = 0
  for (const photoId of ids) {
    if (lines.length >= TITLE_BATCH_MAX) { more++; continue }
    const now = (title.get(photoId) as { title: string } | undefined)?.title
    if (now === undefined) continue
    const before = ahead.get(photoId) ?? now, first = before !== now, kinds = kindsToFix(d, photoId)
    const plan = tidyPlan(before, kinds)
    if (!('skip' in plan)) lines.push({ photoId, before, after: plan.after, kinds: plan.kinds, ...(first ? { ahead: true as const } : {}) })
    else if (first && !('skip' in tidyPlan(now, kinds))) queued++   // a fix ahead takes care of it
    else left.push({ photoId, title: before, why: SKIP_WHY[plan.skip] })
  }
  return { lines, left, more, ...(queued ? { queued } : {}) }
}
const WORD_GONE = 'There’s no longer a group of titles to fix for this spelling. The titles may already be fixed, or you may have pressed This spelling is fine. Nothing was changed. Close this and look at the list again.'
const ALREADY = 'These titles are already in the queue, so there’s nothing more to do here.'
const NOT_THERE = 'This title is no longer on the Misspelled title list for this word'
/** The misspelling as it is offered now, with the photos it's asked for: every title on the list that has it, or only the ones ticked. Null unless the word is still flagged and the
 *  spelling is exactly the one offered (the first of them, when there are several). */
export function findWord(d: Database.Database, rows: readonly { photoId: string; title: string; ahead?: true; queued?: true }[], word: string, to: string, ticked: readonly string[] | undefined, place: boolean): { fix: WordFix; ask: Asked } | null {
  const fix = lookAtWords(d, rows).fixes.get(place ? placeFixKey(word) : wordKey(word))
  if (!fix || fix.to !== to) return null
  const listed = new Map(rows.map(r => [r.photoId, r]))
  return { fix, ask: ticked ? [...new Set(ticked)].map(photoId => ({ ...listed.get(photoId), photoId, title: listed.get(photoId)?.title })) : [...rows] }
}
/** Every line for one misspelling put right as m says: the spelling offered, or the one typed. A ticked photo is never left out without saying why. */
export function wordLines(d: Database.Database, fix: WordFix, ask: Asked, every: boolean, m: Misspelling): { lines: TitleLine[]; left: TitleLeft[]; more: number; word: TitleWord; queued?: number } {
  const title = d.prepare('SELECT title FROM photo_meta WHERE photo_id = ?')
  const lines: TitleLine[] = [], left: TitleLeft[] = []
  let more = 0, queued = 0
  for (const { photoId, title: before, ahead, queued: taken } of ask) {
    const plan = before === undefined ? null : respell(before, m)
    if (plan && 'after' in plan) { if (lines.length < TITLE_BATCH_MAX) lines.push({ photoId, before: before as string, after: plan.after, kinds: [], ...(ahead ? { ahead } : {}) }); else more++ }
    else if (plan) left.push({ photoId, title: before as string, why: WORD_SKIP_WHY[plan.skip] })
    else if (taken) queued++
    else if (!every) left.push({ photoId, title: before ?? (title.get(photoId) as { title: string } | undefined)?.title ?? '(no longer in your library list)', why: NOT_THERE })
  }
  const typed = m.to !== fix.to && !fix.options?.includes(m.to)
  return { lines, left, more, ...(queued ? { queued } : {}), word: { word: fix.word, to: m.to, unsure: fix.unsure && !typed, every, ...(fix.place ? { place: true } : {}), ...(fix.options ? { options: fix.options } : {}), ...(typed ? { typed: true } : {}), offered: saidAs(fix) } }
}
/** The list's titles as the fixes ahead will leave them, for one misspelling. queued: it had this misspelling, and a fix ahead puts it right. */
function asLeft(d: Database.Database, rows: { photoId: string; title: string }[], m: Misspelling): { photoId: string; title: string; ahead?: true; queued?: true }[] {
  const ahead = titlesAhead(d)
  if (!ahead.size) return rows
  return rows.map(r => {
    const title = ahead.get(r.photoId)
    return title === undefined || title === r.title ? r : { photoId: r.photoId, title, ahead: true, ...(respell(r.title, m) && !respell(title, m) ? { queued: true } : {}) }
  })
}
function checkWord(word: unknown, to: unknown, place: unknown, ticked?: readonly string[]): TitlePreviewReply {
  const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= (place ? 300 : 100)
  if (!text(word) || !text(to) || (place !== undefined && typeof place !== 'boolean')) return { ok: false, message: NOT_SURE }
  if (ruleState(loadSettings().cleanupRules, 'photos:titleSpelling') === 'off') return { ok: false, message: WORD_GONE }
  const d = db(), now = misspelledRows(), rows = asLeft(d, now, { word, to, ...(place ? { place: true } : {}) }), found = findWord(d, rows, word, to, ticked, place === true)
  if (!found) return { ok: false, message: rows.some(r => r.queued) ? ALREADY : WORD_GONE }
  const { fix, ask } = found, plan = wordLines(d, fix, ask, !ticked, fix), keptWord: KeptWord = { fix, ask, every: !ticked, to: fix.to, typed: false, unknown: false }
  if (!fix.options) return keep(plan, place ? 'place' : 'word', keptWord)
  // More than one likely spelling: the titles are shown as they are, and nothing can start until one is picked or typed
  return keep({ ...plan, lines: plan.lines.map(l => ({ ...l, after: l.before })), word: { ...plan.word, to: '' } }, 'word', { ...keptWord, to: '' })
}
/** The same check with a spelling you typed or picked (#755): the window names the check on screen and what was typed, and this works out every line again from the check's own word
 *  and photos. One that can't be used leaves nothing that can be started, so the titles on screen are never fixed with a spelling that isn't in the box. */
export function typeSpelling(checkId: unknown, typed: unknown): TypedReply {
  const w = kept?.word
  if (!kept || !w || kept.id !== checkId || typeof typed !== 'string' || kept.opened !== dbGeneration() || kept.owner !== ownerNsid()) return { ok: false, message: OUT_OF_DATE, retype: false }
  kept.ready = false
  const d = db(), m = typedSpelling(typed, w.fix)
  if ('why' in m) return { ok: false, message: m.why, retype: true }
  const plan = wordLines(d, w.fix, w.ask, w.every, { word: w.fix.word, to: m.to, ...(w.fix.place ? { place: true } : {}) })
  const r = keep(plan, kept.kind, { ...w, to: m.to, typed: !!plan.word.typed, unknown: false })
  return r.ok ? r : { ...r, retype: false }
}
/** Whether the spelling on screen is one you use or the Mac knows. true when it can't be told, so nobody is warned for nothing. */
async function knownSpelling(checkId: unknown): Promise<boolean> {
  const k = kept, w = k?.word
  if (!k || !w || k.id !== checkId || !w.typed) return true
  const known = await spellingUsed(db(), saidAs({ word: w.fix.word, to: w.to, ...(w.fix.place ? { place: true } : {}) }).to)
  w.unknown = known === false
  return known !== false
}
// A spelling you typed that nothing knows can look like a misspelling itself at the next library update: the box that says what was done offers This spelling is fine. Not saved anywhere
const mayReturn = new Map<string, string>()   // by batch: what names the new spelling
const batchHere = (id: number): string => `${dbGeneration()}|${id}`
const OUT_OF_DATE = 'This check is out of date. Nothing was changed. Close it and press the button in the list again.'
/** The place a batch put right, worked out from its first title. */
function placeOfBatch(d: Database.Database, id: number): { word: string; to: string } | null {
  const r = d.prepare("SELECT r.before, r.after FROM title_batch_row r JOIN title_batch b ON b.id = r.batch_id WHERE r.batch_id = ? AND b.kind = 'place' ORDER BY r.seq LIMIT 1").get(id) as { before: string; after: string } | undefined
  const was = r && startPlace(r.before), now = r && startPlace(r.after)
  return was && now ? { word: was.place, to: now.place } : null
}
/** Why a paused word or place fix can't go on: you have said the misspelling is right since. '' when it can. */
export function acceptedSince(d: Database.Database, id: number): string {
  const place = placeOfBatch(d, id), word = place ? null : batchProgress(d, id)?.word
  const from = place && isAccepted(d, place.word, true) ? saidAs({ ...place, place: true }).from : word && isAccepted(d, word.from) ? word.from : ''
  return from ? `You marked “${from}” as a correct spelling, so nothing more was changed. To keep the titles already fixed, press Stop. To put them back, press Undo….` : ''
}
const check = (ids: readonly string[]): TitlePreviewReply => { const d = db(), plan = planLines(d, ids, titlesAhead(d)); return plan.queued && !plan.lines.length && !plan.left.length ? { ok: false, message: ALREADY } : keep(plan, 'spacing') }
function keep(plan: Omit<TitlePreview, 'id'>, kind: BatchKind, word?: KeptWord): TitlePreviewReply {
  const owner = ownerNsid()
  if (!owner) return { ok: false, message: "Couldn't tell which Flickr account is signed in, so nothing was changed. Sign out and back in, then try again." }
  kept = { id: ++checks, opened: dbGeneration(), owner, lines: plan.lines, ready: !word || word.to !== '', kind, ...(word ? { word } : {}) }   // a newer check throws the last one away
  return { ok: true, preview: { id: kept.id, ...plan } satisfies TitlePreview }
}

/** What names a typed spelling that can be listed as a misspelling itself, or '': one word nothing knows, or a place a letter or two off the one suggested. */
function returnsAs(w: KeptWord): string {
  if (!w.typed) return ''
  if (w.fix.place) { const a = startPlace(`${w.to}: x`)?.key, b = startPlace(`${w.fix.to}: x`)?.key; return a && b && lettersApart(a, b) <= 2 ? placeFixKey(w.to) : '' }
  return w.unknown && titleWords(w.to).length === 1 ? wordKey(w.to) : ''
}

/** What Start may do with what the window sent: the lines to fix, or why nothing starts. The window names photos to leave out, and how many its button said. */
export function linesToStart(lines: readonly TitleLine[], leaveOut: unknown, count: unknown): TitleLine[] | null {
  if (!Array.isArray(leaveOut) || leaveOut.length > lines.length || !leaveOut.every(x => typeof x === 'string')) return null   // never "none left out"
  const known = new Set(lines.map(l => l.photoId)), out = new Set(leaveOut as string[])
  if (out.size !== leaveOut.length || [...out].some(id => !known.has(id))) return null
  const go = lines.filter(l => !out.has(l.photoId))
  return go.length > 0 && go.length === count ? go : null
}

// ── Its place in the one queue (#765, 3.44) ──────────────────────────────────
const wordOf = (r: LineRow): { word: string; place: boolean } | null => { const m = /^(word|place):([\s\S]*)$/.exec(r.word_key); return m ? { word: m[2], place: m[1] === 'place' } : null }
const lineTitles = (d: Database.Database, id: number): TitleLine[] => (d.prepare('SELECT photo_id AS photoId, before, after, kinds, ahead FROM edit_line_title WHERE line_id = ? ORDER BY seq').all(id) as { photoId: string; before: string; after: string; kinds: number; ahead: number }[])
  .map(r => ({ photoId: r.photoId, before: r.before, after: r.after, kinds: TIDY_KINDS.filter(k => (tidyMask([k]) & r.kinds) !== 0), ...(r.ahead ? { ahead: true as const } : {}) }))
/** Joining is the approval: the exact list is saved with its place in the line, and nothing is ever added to it (rules 2 and 3). */
export function joinTitles(lines: readonly TitleLine[], wordKey: string, typed = ''): { id: number; ref?: number } {
  const d = (db(), lineDb()), put = d.prepare('INSERT INTO edit_line_title (line_id, seq, photo_id, before, after, kinds, ahead) VALUES (?, ?, ?, ?, ?, ?, ?)')
  return joinLine({ kind: 'titles', wordKey, photos: lines.length }, id => {
    lines.forEach((l, i) => put.run(id, i, l.photoId, l.before, l.after, tidyMask(l.kinds), l.ahead ? 1 : 0))
    if (typed) typedInLine.set(batchHere(id), typed)
  })
}
const typedInLine = new Map<string, string>()   // by its place in the line: what names a typed spelling that may be listed itself. It moves to mayReturn once it starts
/** Why a waiting fix shouldn't start: you have said since that the misspelling is right. */
const unwanted = (r: LineRow): string => { const w = r.back ? null : wordOf(r); return w && isAccepted(db(), w.word, w.place) ? `You marked “${w.word}” as a correct spelling, so nothing was changed.` : '' }
/** Starts one whose turn has come. The list can only get shorter: a title whose spacing you marked as fine since is taken out (rule 4). */
function begin(r: LineRow): { ref: number } | { drop: string } | { over: true } {
  const d = db()
  if (r.back) { const why = undoWhy(r.ref as number); return why ? { drop: why } : { ref: r.ref as number } }
  const why = unwanted(r)
  if (why) return { drop: why }
  const w = wordOf(r), lines = lineTitles(d, r.id).filter(l => { if (w) return true; const p = tidyPlan(l.before, kindsToFix(d, l.photoId)); return 'after' in p && p.after === l.after })
  if (!lines.length) return { over: true }
  const batchId = createBatch(d, lines, w ? (w.place ? 'place' : 'word') : 'spacing'), typed = typedInLine.get(batchHere(r.id))
  if (typed) mayReturn.set(batchHere(batchId), typed)
  return { ref: batchId }
}
const undoWhy = (id: number): string => (batchProgress(db(), id)?.canUndo ? '' : 'There is nothing left to undo here.')
const nameNow = (d: Database.Database, r: LineRow): string => {
  if (r.ref !== null) { const p = batchProgress(d, r.ref); return p ? batchName(p) : 'Titles' }
  if (!wordOf(r)) return 'Spacing and punctuation'
  const rows = d.prepare('SELECT before, after FROM edit_line_title WHERE line_id = ? ORDER BY seq LIMIT 20').all(r.id) as { before: string; after: string }[], w = wordFrom(rows, wordOf(r)?.place === true)
  return w ? `${w.from} → ${w.to}` : wordOf(r)?.word ?? ''
}
function finishTitles(id: number): string {
  if (!HELD.includes(stateOf(id) as TitleBatchState)) return 'These title fixes have already ended or are going again.'
  titleStore(db()).setState(id, 'done')
  return ''
}
function resumeWhy(id: number): string {
  if (!HELD.includes(stateOf(id) as TitleBatchState)) return 'These title fixes have already ended.'
  return stateOf(id) === 'paused' ? acceptedSince(db(), id) : ''   // you said the misspelling is right while this was paused: don't go on changing it (Vera, 3.42)
}
/** The photos whose title is being fixed or waits to be, and for what: 'spacing', or the misspelling. */
export function titlesInLine(): TitlesInLine {
  const d = (db(), lineDb()), out: TitlesInLine = {}
  const add = (ids: { p: string }[], key: string): void => { for (const { p } of ids) (out[p] ??= []).push(key) }
  for (const b of d.prepare("SELECT id FROM title_batch WHERE state IN ('running', 'paused') ORDER BY id").all() as { id: number }[]) {
    const r = d.prepare("SELECT word_key FROM edit_line WHERE kind = 'titles' AND ref = ? AND back = 0 ORDER BY id DESC LIMIT 1").get(b.id) as { word_key: string } | undefined
    if (r) add(d.prepare("SELECT photo_id AS p FROM title_batch_row WHERE batch_id = ? AND state IN ('todo', 'sending')").all(b.id) as { p: string }[], r.word_key)
  }
  for (const w of lineWaiting()) if (w.kind === 'titles' && !w.back) add(d.prepare('SELECT photo_id AS p FROM edit_line_title WHERE line_id = ?').all(w.id) as { p: string }[], w.word_key)
  return out
}
/** Lets the one queue run title fixes. Apart from the window's calls, so tests can use it. */
export function registerTitleEngine(getWindow: () => BrowserWindow | null): void {
  registerEngine('titles', {
    working: () => (titleBatchGoing() && current ? current.batchId : null),
    unfinished: () => { titleBatchStatus(); return (db().prepare("SELECT id FROM title_batch WHERE state IN ('paused', 'undopaused') ORDER BY id DESC").all() as { id: number }[]).map(r => r.id) },
    begin,
    go: (id, back) => {
      // Titles that couldn't be read or saved before the pause get one more try
      if (!back) db().prepare("UPDATE title_batch_row SET state = 'todo' WHERE batch_id = ? AND state = 'failed' AND tries < 2").run(id)
      goOn(id, back ? 'undo' : 'run', getWindow)
    },
    goesBack: id => ['undoing', 'undopaused'].includes(stateOf(id) ?? ''),
    turnBack: id => titleStore(db()).setState(id, 'undopaused'),
    pause: () => current?.runner.pause(), stop: () => current?.runner.stop(), ending: () => current?.runner.ending ?? null,
    resumeWhy, finish: finishTitles, undoWhy, undoCount: id => batchProgress(db(), id)?.canUndo ?? 0,
    progress: id => { const p = batchProgress(db(), id); return p ? { titles: { ...p, ...(waiting && current?.batchId === id ? { waiting } : {}) } } : {} },
    item: r => ({ name: `${r.back ? 'Undo ' : ''}${nameNow(db(), r)}` }),
    unwanted,
    seen: id => { db().prepare("UPDATE title_batch SET seen = 1 WHERE id = ? AND state IN ('done', 'undone')").run(id) },
    forget: r => { typedInLine.delete(batchHere(r.id)) }
  })
}

export function registerTitleBatchIpc(getWindow: () => BrowserWindow | null): void {
  registerLongEdit('titles', titleBatchGoing)
  registerTitleEngine(getWindow)
  spellingFine.push(sweepLine)
  holdCounting(() => (titleBatchGoing() ? 'edit' : ''))
  const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0
  const failed = (err: unknown): { ok: false; message: string } => { logError('A title fix could not go on', err instanceof Error ? err.name : 'error'); return { ok: false, message: 'Something went wrong. Nothing was changed. Try again.' } }

  // Two calls, so a missing list can never turn into every title (rule 2)
  ipcMain.handle('titleBatch:checkAll', (_e, asked: unknown): TitlePreviewReply => {
    try {
      const q = (asked ?? null) as Partial<HealthExportQuery> | null
      if (!q || typeof q !== 'object' || q.condition !== TIDY || q.status !== 'open') return { ok: false, message: NOT_SURE }
      const text = (v: unknown, max: number): boolean => v === undefined || (typeof v === 'string' && v.length <= max)
      if (!text(q.search, 300) || !text(q.year, 4) || !text(q.reason, 20) || !reasonOk(q.reason)) return { ok: false, message: NOT_SURE }
      return check(healthIds({ condition: TIDY, status: 'open', sort: ['newest', 'oldest', 'title', 'titleDesc'].includes(q.sort ?? '') ? q.sort : 'newest', search: q.search, year: q.year, reason: q.reason }))
    } catch (err) { return failed(err) }
  })
  ipcMain.handle('titleBatch:checkSome', (_e, ids: unknown): TitlePreviewReply => {
    try {
      if (!photoIds(ids)) return { ok: false, message: NOT_SURE }
      const want = new Set(ids)
      return check(healthIds({ condition: TIDY, status: 'open' }).filter(id => want.has(id)))
    } catch (err) { return failed(err) }
  })
  // One misspelling, in every title that has it or only in the ones ticked: two calls again, for the same reason. The window names the word and the spelling offered
  ipcMain.handle('titleBatch:checkWord', (_e, word: unknown, to: unknown, place?: unknown): TitlePreviewReply => { try { return checkWord(word, to, place) } catch (err) { return failed(err) } })
  ipcMain.handle('titleBatch:checkWordSome', (_e, word: unknown, to: unknown, ids: unknown, place?: unknown): TitlePreviewReply => {
    try { return photoIds(ids) ? checkWord(word, to, place, ids) : { ok: false, message: NOT_SURE } } catch (err) { return failed(err) }
  })
  ipcMain.handle('titleBatch:type', (_e, checkId: unknown, typed: unknown): TypedReply => { try { return typeSpelling(checkId, typed) } catch (err) { return { ...failed(err), retype: false } } })
  ipcMain.handle('titleBatch:known', async (_e, checkId: unknown): Promise<boolean> => { try { return await knownSpelling(checkId) } catch { return true } })
  // This spelling is fine, from the check: the misspelling it was opened for and nothing else in those titles
  ipcMain.handle('titleBatch:fine', (_e, checkId: unknown): string => {
    try { if (!kept?.word || kept.id !== checkId) return ''; const key = kept.word.fix.key; acceptTitleWord(db(), key); kept = null; return key } catch (err) { failed(err); return '' }
  })
  // ...and from the box at the end: the spelling you typed
  ipcMain.handle('titleBatch:newFine', (_e, id: unknown): boolean => {
    try { const key = isId(id) ? mayReturn.get(batchHere(id)) : undefined; if (!key) return false; acceptTitleWord(db(), key); mayReturn.delete(batchHere(id as number)); doneChanged(); return true } catch (err) { failed(err); return false }
  })
  // Start names the spelling in the heading too, for one misspelling: it has to be the one these lines were worked out with
  ipcMain.handle('titleBatch:start', (_e, checkId: unknown, leaveOut: unknown, count: unknown, to?: unknown): TitleBatchReply => {
    try {
      const why = whyNot()
      if (why) return { ok: false, message: why }
      if (!kept || kept.id !== checkId || !kept.ready || kept.opened !== dbGeneration() || kept.owner !== ownerNsid() || (kept.word ? kept.word.to : undefined) !== to) return { ok: false, message: OUT_OF_DATE }
      const lines = linesToStart(kept.lines, leaveOut, count)
      if (!lines) return { ok: false, message: NOT_SURE }
      kept.ready = false
      const w = kept.word, joined = joinTitles(lines, w ? `${w.fix.place ? 'place' : 'word'}:${w.fix.word}` : 'spacing', w && returnsAs(w))
      kept = null
      return { ok: true, ...(joined.ref !== undefined ? { batchId: joined.ref } : {}) }
    } catch (err) { return failed(err) }
  })
  ipcMain.handle('titleBatch:status', (): TitleBatchProgress | null => { try { return titleBatchStatus() } catch { return null } })
  ipcMain.handle('titleBatch:inLine', (): TitlesInLine => { try { return titlesInLine() } catch { return {} } })
  // From Recent title fixes…, by the batch's own number. Pause, Resume, Stop and Finish here belong to the queue (editLine.ts)
  ipcMain.handle('titleBatch:undo', (_e, id: unknown): TitleBatchReply => { try { return isId(id) ? undoEdit('titles', id) : { ok: false, message: NOT_SURE } } catch (err) { return failed(err) } })
  ipcMain.handle('titleBatch:left', (_e, id: unknown): TitleBatchLeft[] => { try { return isId(id) ? leftOf(db(), id) : [] } catch { return [] } })
  ipcMain.handle('titleBatch:close', (_e, id: unknown) => { try { if (isId(id)) db().prepare("UPDATE title_batch SET seen = 1 WHERE id <= ? AND state IN ('done', 'undone')").run(id) } catch { /* no database open */ } })
  // Every batch keeps its Undo, not only the newest (rule 20)
  ipcMain.handle('titleBatch:earlier', (): TitleBatchProgress[] => { try { return earlierBatches(db()) } catch { return [] } })
}

const AHEAD_WHY = 'The edit ahead of it didn’t change this title the way your check showed, so it was left alone'
const WHY: Partial<Record<TitleRowState, string>> = {
  changed: 'The title changed after you checked it, so it was left alone', right: 'Flickr already had the new title', gone: 'It isn’t one of your photos', failed: 'Flickr didn’t let it be read or saved',
  unsure: 'Sent, but Flickr didn’t show it. Look at it on Flickr', sending: 'Sent, but Flickr didn’t show it. Look at it on Flickr',
  kept: 'It changed after it was fixed, so it wasn’t put back', undofail: 'It couldn’t be put back. Undo tries it again'
}
export function leftOf(d: Database.Database, id: number): TitleBatchLeft[] {
  const rows = d.prepare('SELECT r.photo_id AS photoId, r.after, r.state, r.ahead, p.title AS now FROM title_batch_row r LEFT JOIN photo_meta p ON p.photo_id = r.photo_id WHERE r.batch_id = ? ORDER BY r.seq').all(id) as { photoId: string; after: string; state: TitleRowState; ahead: number; now: string | null }[]
  return rows.filter(r => WHY[r.state]).map(r => ({ photoId: r.photoId, title: r.now ?? r.after, why: r.ahead && r.state === 'changed' ? AHEAD_WHY : WHY[r.state] as string }))
}
/** Batches that have ended and can still be undone, newest first. */
export function earlierBatches(d: Database.Database): TitleBatchProgress[] {
  const ids = d.prepare("SELECT id FROM title_batch WHERE state IN ('done', 'undone') ORDER BY id DESC LIMIT 100").all() as { id: number }[]
  return ids.map(r => batchProgress(d, r.id)).filter((p): p is TitleBatchProgress => !!p && p.canUndo > 0)
}
