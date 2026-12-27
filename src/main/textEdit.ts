import { ipcMain, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb, dbGeneration } from './database'
import { requireEditing } from './editing'
import { ownerNsid } from './owner'
import { getTextForEdit, setPhotoText } from './flickr'
import { StopEdit } from './tagEditRun'
import { saveText, undoText, UNDOABLE, NOT_YOURS, type TextFlickr, type TextLog, type TextRow, type TextStatus } from './textEditRun'
import { refreshAfterChange } from './tagIndex'
import { titleNoted } from './checkTime'
import { lookAtWords, spellingFix, wordsToFix } from './titleSpelling'
import { misspelledRows } from './photoHealth'
import { forgetTitleFar, hintFor } from './locationHints'
import { loadSettings } from './settings'
import { ruleState } from '../shared/cleanupRules'
import { titleProblem } from '../shared/garbled'
import { isCameraTitle } from '../shared/cameraNames'
import { fileNumber, tidyTitle, titleSlips } from '../shared/titleTidy'
import { kindsToFix } from './titleTidy'
import { descriptionFlags } from '../shared/descriptionFlags'
import { oneAtATime } from './saveQueue'
import type { PhotoText, TextChange, TextEditOpen, TextLastEdit, TextSaveResult, TextUndoResult, TitleChoice, TitleSuggestion } from '../shared/types'
import { logError } from './logSafe'
import { straightTitle } from '../shared/straighten'

// Editing one photo's title and description (#337): its own saved log (apart from the tag edit log, so a title save never replaces a tag edit's
// Undo all), the hookup to Flickr, the suggested title, and putting the new text into the local library list at once. The logic of a save and an
// Undo is in textEditRun.ts. Every Flickr call here starts with requireEditing().

function db(): Database.Database {
  const d = getDb()
  if (!d) throw new Error('Database is not open')
  ensureTextEditTable(d)
  return d
}

export function ensureTextEditTable(d: Database.Database): void {
  d.exec(`
    CREATE TABLE IF NOT EXISTS text_edit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created INTEGER NOT NULL,
      photo_id TEXT NOT NULL,
      before_json TEXT NOT NULL,      -- title and description as the photo had them
      sent_json TEXT NOT NULL,        -- only the fields that were sent
      after_json TEXT,                -- what Flickr had once saved; NULL when it could not be read
      status TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_text_edit_photo ON text_edit(photo_id, id);
  `)
}

type Stored = { id: number; photo_id: string; before_json: string; sent_json: string; after_json: string | null; status: string }

export function textLog(d: Database.Database): TextLog {
  return {
    add: (photoId, before, sent) => Number(d.prepare("INSERT INTO text_edit (created, photo_id, before_json, sent_json, status) VALUES (?, ?, ?, ?, 'sending')")
      .run(Date.now(), photoId, JSON.stringify(before), JSON.stringify(sent)).lastInsertRowid),
    get: id => {
      const r = d.prepare('SELECT id, photo_id, before_json, sent_json, after_json, status FROM text_edit WHERE id = ?').get(id) as Stored | undefined
      return r ? { id: r.id, photoId: r.photo_id, before: JSON.parse(r.before_json) as PhotoText, sent: JSON.parse(r.sent_json) as TextChange,
        ...(r.after_json ? { after: JSON.parse(r.after_json) as PhotoText } : {}), status: r.status as TextStatus } : null
    },
    save: (row: TextRow) => { d.prepare('UPDATE text_edit SET after_json = ?, status = ? WHERE id = ?').run(row.after ? JSON.stringify(row.after) : null, row.status, row.id) }
  }
}

/** The newest change to this photo that Undo can still be asked about. */
export function lastEdit(d: Database.Database, photoId: string): TextLastEdit | null {
  ensureTextEditTable(d)
  const r = d.prepare(`SELECT id, created, status FROM text_edit WHERE photo_id = ? AND status IN (${UNDOABLE.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 1`)
    .get(photoId, ...UNDOABLE) as { id: number; created: number; status: string } | undefined
  return r ? { editId: r.id, at: r.created, sure: r.status === 'saved' } : null
}

/** Puts a photo's new text into the local library list, so every list shows it at once; the update that follows reads it from Flickr. */
export function noteText(d: Database.Database, photoId: string, text: PhotoText): void {
  try {
    const tags = (d.prepare('SELECT n.name AS name FROM tag_photo tp JOIN tag_names n ON n.id = tp.tag_id WHERE tp.photo_id = ?').all(photoId) as { name: string }[]).map(r => r.name)
    d.prepare('UPDATE photo_meta SET title = ?, has_description = ?, desc_flags = ?, description = ? WHERE photo_id = ?')
      .run(text.title, text.description.trim() ? 1 : 0, descriptionFlags(text.description, text.title, tags), text.description, photoId)
    forgetTitleFar(photoId)
    titleNoted()
  } catch (err) { logError("Could not note the new text in the library list", err) }   // no library list yet: the next scan brings it
}

/** The title the card can start from, worked out from the title Flickr has now: every fix the title checks know, together, so one save does them all, with
 *  why a spelling was changed (#499). Nothing is suggested for a check that is off, or that you marked fine for this photo. */
export function titleSuggestion(d: Database.Database, photoId: string, title: string): TitleSuggestion | undefined {
  // Whatever is suggested is saved straight (#485, 3.36); with nothing else to suggest, the straightened title itself is, so Save is the fix (#606)
  const found = checkSuggestion(d, photoId, title)
  if (found) return found.kind === 'fix' ? { ...found, title: straightTitle(found.title), ...(found.guess ? { guess: straightTitle(found.guess) } : {}) } : found
  const straight = straightTitle(title)
  return straight !== title ? { title: straight, kind: 'fix' } : undefined
}
/** How many photos have each misspelling now, as the list counts them (#594). */
function liveWords(d: Database.Database): Map<string, number> | undefined { try { return lookAtWords(d, misspelledRows()).live } catch { return undefined } }
function checkSuggestion(d: Database.Database, photoId: string, title: string): TitleSuggestion | undefined {
  try {
    const rules = loadSettings().cleanupRules
    const offered = (condition: string): boolean => ruleState(rules, `photos:${condition}`) !== 'off'
      && !d.prepare("SELECT 1 FROM photo_health_state WHERE photo_id = ? AND condition = ? AND status = 'fine'").get(photoId, condition)
    if (offered('title') && (title.trim() === '' || isCameraTitle(title))) {
      const taken = (d.prepare('SELECT date_taken FROM photo_meta WHERE photo_id = ?').get(photoId) as { date_taken: string } | undefined)?.date_taken ?? ''
      const start = hintFor(d, 'title', photoId, taken)?.titleStart
      return start ? { title: `${start}: `, kind: 'start' } : undefined
    }
    let t = title
    let guess: string | undefined, choices: TitleChoice[] = [], said: Pick<TitleSuggestion, 'why' | 'guessWhy' | 'tagsToo'> = {}
    if (offered('titleGarbled')) { const fixed = titleProblem(t)?.shouldRead; if (fixed) t = fixed }
    if (offered('titleSpelling') && !titleProblem(t)) {
      const s = spellingFix(d, t, true, wordsToFix(d, t).length ? liveWords(d) : undefined)
      if (s) { t = s.filled; guess = s.guess; choices = s.choices; said = s.card }
    }
    // The number and the spacing, put right in what is filled in and in the guess alike
    const tidied = (from: string): string => {
      let now = from
      if (offered('titleNumber')) { const n = fileNumber(now); if (n) now = n.after }
      if (offered('titleSpacing') && !titleProblem(now)) {
        const slips = titleSlips(now), fix = kindsToFix(d, photoId).filter(k => slips.includes(k))
        const tidy = tidyTitle(now, fix)
        if (fix.length && tidy) now = tidy
      }
      return now
    }
    t = tidied(t)
    if (guess) guess = tidied(guess)
    if (t !== title || choices.length || guess) return { title: t, kind: 'fix', ...said, ...(guess && guess !== t ? { guess } : {}), ...(choices.length ? { choices } : {}) }
  } catch { /* no library list, or its marks not made yet: no suggestion */ }
  return undefined
}

const signedIn = (): ReturnType<typeof requireEditing> => {
  try { return requireEditing() } catch (err) { throw new StopEdit(err instanceof Error ? err.message : 'Editing is off.') }
}
/** Flickr as a save and an Undo use it: always with the editing sign-in. A fix of many titles uses the same (3.42). */
export const flickrText: TextFlickr = {
  async read(photoId) { return getTextForEdit(photoId, signedIn()) },
  async write(photoId, change) { return setPhotoText(photoId, change, signedIn()) }
}

// The library list is updated from Flickr by itself a little after the last change, once, so saving down a list does not start an update for every photo
const UPDATE_DELAY_MS = 5000
let updateTimer: ReturnType<typeof setTimeout> | undefined
function updateListSoon(getWindow: () => BrowserWindow | null): void {
  clearTimeout(updateTimer)
  updateTimer = setTimeout(() => refreshAfterChange(getWindow), UPDATE_DELAY_MS)
}

/** Saves go to Flickr one after another, in the order they were made, because Save and next no longer waits for one (#407). Asked at quit. */
export const textSaves = oneAtATime()

// One save or Undo at a time for each photo
const busy = new Set<string>()
const STILL_GOING = 'This photo is still being saved. Wait a moment.'

/** Runs one save or Undo on one photo, with the log and list of the account that was signed in when it began: nothing is written into another's. */
async function onPhoto<T extends TextSaveResult | TextUndoResult>(photoId: string, getWindow: () => BrowserWindow | null, job: (log: TextLog) => Promise<T>): Promise<T | { ok: false; why: 'failed'; message: string }> {
  if (busy.has(photoId)) return { ok: false, why: 'failed', message: STILL_GOING }
  busy.add(photoId)
  try {
    const opened = dbGeneration()
    const real = textLog(db())
    const same = <A>(fn: () => A): A => { if (dbGeneration() !== opened) throw new Error('Signed out while editing.'); return fn() }
    const result = await job({ add: (...a) => same(() => real.add(...a)), get: id => same(() => real.get(id)), save: row => same(() => real.save(row)) })
    if (result.text && dbGeneration() === opened) noteText(db(), photoId, result.text)
    if (result.ok || result.why === 'unsure') updateListSoon(getWindow)
    return result
  } catch (err) {
    logError('Editing a title or description failed', err)
    return { ok: false, why: 'failed', message: "Couldn't tell if it saved. Open the photo on Flickr to see what it has now." }
  } finally {
    busy.delete(photoId)
  }
}

/** What the card opens with: the text as Flickr has it now, and a suggested title where there is one. */
async function open(photoId: string): Promise<TextEditOpen> {
  try {
    const live = await flickrText.read(photoId)
    const owner = ownerNsid()
    if (!owner || (live as PhotoText & { owner: string }).owner !== owner) return { ok: false, message: NOT_YOURS }
    const d = db()
    const known = d.prepare('SELECT date_taken, thumb_url FROM photo_meta WHERE photo_id = ?').get(photoId) as { date_taken: string; thumb_url: string } | undefined
    const text = { title: live.title, description: live.description }
    const suggestion = titleSuggestion(d, photoId, text.title)
    return { ok: true, text, dateTaken: known?.date_taken ?? '', thumbUrl: known?.thumb_url ?? '', ...(suggestion ? { suggestion } : {}) }
  } catch (err) {
    return { ok: false, message: err instanceof StopEdit ? err.message : "Couldn't read this photo from Flickr. Try again." }
  }
}

/** A title, a description or both, as text of a sensible length; null for anything else. both: neither may be missing. */
export function textShape(v: unknown, both: boolean): TextChange | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const t = v as Record<string, unknown>
  const ok = (x: unknown): boolean => (x === undefined ? !both : typeof x === 'string' && x.length <= 100_000)
  if (!ok(t.title) || !ok(t.description)) return null
  return { ...(t.title === undefined ? {} : { title: t.title as string }), ...(t.description === undefined ? {} : { description: t.description as string }) }
}

export function registerTextEditIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('textEdit:open', (_e, photoId: string): Promise<TextEditOpen> => open(String(photoId)))
  // What the window sends is checked for its shape first (Vera, 3.42 H2)
  ipcMain.handle('textEdit:save', (_e, photoId: unknown, given: unknown, changed: unknown, mayClear?: unknown): Promise<TextSaveResult> | TextSaveResult => {
    const opened = textShape(given, true) as PhotoText | null, change = textShape(changed, false)
    if (typeof photoId !== 'string' || !/^\d{1,20}$/.test(photoId) || !opened || !change) return { ok: false, why: 'failed', message: "Couldn't save. Nothing was changed. Close this and try again." }
    return textSaves.run(() => onPhoto(photoId, getWindow, log => saveText(log, flickrText, ownerNsid() ?? '', { photoId, opened, change, mayClear: mayClear === true })))
  })
  // In the save queue like a save, so it never runs beside one, or beside a fix of many titles (H1)
  ipcMain.handle('textEdit:undo', (_e, editId: unknown): Promise<TextUndoResult> | TextUndoResult => {
    let photoId: string | undefined
    try { photoId = typeof editId === 'number' && Number.isInteger(editId) ? textLog(db()).get(editId)?.photoId : undefined } catch { /* no database open */ }
    if (!photoId) return { ok: false, why: 'failed', message: 'There is nothing left to undo here.' }
    const id = photoId, opened = dbGeneration()
    return textSaves.run(async () => dbGeneration() !== opened ? { ok: false, why: 'failed', message: 'There is nothing left to undo here.' } : onPhoto(id, getWindow, log => undoText(log, flickrText, editId as number)))
  })
  ipcMain.handle('textEdit:last', (_e, photoId: string): TextLastEdit | null => { try { return lastEdit(db(), String(photoId)) } catch { return null } })
}
