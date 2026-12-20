import { ipcMain, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb, dbGeneration } from './database'
import { requireEditing } from './editing'
import { ownerNsid } from './owner'
import { getTextForEdit, setPhotoText } from './flickr'
import { StopEdit } from './tagEditRun'
import { saveText, undoText, UNDOABLE, NOT_YOURS, type TextFlickr, type TextLog, type TextRow, type TextStatus } from './textEditRun'
import { refreshAfterChange } from './tagIndex'
import { spellingFix } from './titleSpelling'
import { hintFor } from './locationHints'
import { loadSettings } from './settings'
import { ruleState } from '../shared/cleanupRules'
import { titleProblem } from '../shared/garbled'
import { isCameraTitle } from '../shared/cameraNames'
import { descriptionFlags } from '../shared/descriptionFlags'
import { oneAtATime } from './saveQueue'
import type { PhotoText, TextChange, TextEditOpen, TextLastEdit, TextSaveResult, TextUndoResult, TitleSuggestion } from '../shared/types'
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
  } catch (err) { logError("Could not note the new text in the library list", err) }   // no library list yet: the next scan brings it
}

/** The title the card can start from, worked out from the title Flickr has now. Nothing is suggested for a check that is off, or that you marked fine for this photo. */
export function titleSuggestion(d: Database.Database, photoId: string, title: string): TitleSuggestion | undefined {
  // Whatever is suggested is saved straight (#485, 3.36); with nothing else to suggest, the straightened title itself is, so Save is the fix (#606)
  const found = checkSuggestion(d, photoId, title)
  if (found) return found.kind === 'fix' ? { ...found, title: straightTitle(found.title) } : found
  const straight = straightTitle(title)
  return straight !== title ? { title: straight, kind: 'fix' } : undefined
}
function checkSuggestion(d: Database.Database, photoId: string, title: string): TitleSuggestion | undefined {
  try {
    const rules = loadSettings().cleanupRules
    const offered = (condition: string): boolean => ruleState(rules, `photos:${condition}`) !== 'off'
      && !d.prepare("SELECT 1 FROM photo_health_state WHERE photo_id = ? AND condition = ? AND status = 'fine'").get(photoId, condition)
    if (offered('titleGarbled')) { const fixed = titleProblem(title)?.shouldRead; if (fixed) return { title: fixed, kind: 'fix' } }
    if (offered('titleSpelling')) { const fixed = spellingFix(d, title)?.shouldRead; if (fixed && fixed !== title) return { title: fixed, kind: 'fix' } }
    if (offered('title') && (title.trim() === '' || isCameraTitle(title))) {
      const taken = (d.prepare('SELECT date_taken FROM photo_meta WHERE photo_id = ?').get(photoId) as { date_taken: string } | undefined)?.date_taken ?? ''
      const start = hintFor(d, 'title', photoId, taken)?.titleStart
      if (start) return { title: `${start}: `, kind: 'start' }
    }
  } catch { /* no library list, or its marks not made yet: no suggestion */ }
  return undefined
}

const signedIn = (): ReturnType<typeof requireEditing> => {
  try { return requireEditing() } catch (err) { throw new StopEdit(err instanceof Error ? err.message : 'Editing is off.') }
}
const flickrSide: TextFlickr = {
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
    const live = await flickrSide.read(photoId)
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

export function registerTextEditIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('textEdit:open', (_e, photoId: string): Promise<TextEditOpen> => open(String(photoId)))
  ipcMain.handle('textEdit:save', (_e, photoId: string, opened: PhotoText, change: TextChange, mayClear?: boolean) =>
    textSaves.run(() => onPhoto(String(photoId), getWindow, log => saveText(log, flickrSide, ownerNsid() ?? '', { photoId: String(photoId), opened, change, mayClear: !!mayClear }))))
  ipcMain.handle('textEdit:undo', (_e, editId: number) => {
    let photoId: string | undefined
    try { photoId = textLog(db()).get(editId)?.photoId } catch { /* no database open */ }
    if (!photoId) return { ok: false, why: 'failed', message: 'There is nothing left to undo here.' }
    return onPhoto(photoId, getWindow, log => undoText(log, flickrSide, editId))
  })
  ipcMain.handle('textEdit:last', (_e, photoId: string): TextLastEdit | null => { try { return lastEdit(db(), String(photoId)) } catch { return null } })
}
