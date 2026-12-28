import { answered, StopEdit } from './flickrSaid'
import { straightDescription, straightTitle } from '../shared/straighten'
import { CHANGED_SINCE_OPEN, UNDO_LEFT_ALONE, clearsDescription, hasChange } from '../shared/textEdit'
import { descriptionToPlainText } from '../shared/description'
import type { PhotoText, TextChange, TextField, TextSaveResult, TextUndoResult } from '../shared/types'

// One photo's title and description (#337). Saving: read the photo, log what it had, send only what changed, then read it back. Undo: read first, and
// put back only a field that still holds what the save left there, so anything changed since is left alone. Flickr and the log are passed in, so this
// logic is tested without either.

// 'sending' and 'undoing' are logged before the call, so a photo cut off in the middle (the app quit) can still be undone: Undo reads it and finds out.
// 'unsure': Flickr gave no answer and could not be asked what happened.
export type TextStatus = 'sending' | 'saved' | 'unsure' | 'failed' | 'undoing' | 'undone'
export const UNDOABLE: readonly TextStatus[] = ['sending', 'saved', 'unsure', 'undoing']

export interface TextRow {
  id: number
  photoId: string
  before: PhotoText            // what the photo had
  sent: TextChange             // only the fields that were sent
  after?: PhotoText            // what Flickr had once it was saved; missing when it could not be read
  status: TextStatus
}
export interface TextLog {
  add(photoId: string, before: PhotoText, sent: TextChange): number
  get(id: number): TextRow | null
  save(row: TextRow): void
}
export interface TextFlickr {
  read(photoId: string): Promise<PhotoText & { owner: string }>
  write(photoId: string, change: TextChange): Promise<void>
}

const NOT_READ = "Couldn't read this photo from Flickr, so nothing was changed."
export const MAYBE_SAVED = "Flickr didn't answer, so this may or may not have been saved. Undo looks at the photo before changing anything."
export const NOT_SHOWN = "Flickr accepted the change but still shows the old title or description. Check the photo on Flickr. It's safe to press Undo: it checks the photo first."
export const MAYBE_UNDONE = "Flickr didn't answer, so the old text may or may not be back. Try Undo again."
export const NOT_YOURS = "This isn't one of your photos, so nothing was changed."

const reason = (err: unknown, otherwise: string): string => (err instanceof Error && err.message ? err.message : otherwise)
const textOf = (t: PhotoText): PhotoText => ({ title: t.title, description: t.description })
const fieldsOf = (change: TextChange): TextField[] => (['title', 'description'] as const).filter(f => change[f] !== undefined)

async function look(flickr: TextFlickr, photoId: string): Promise<PhotoText | null> {
  try { return textOf(await flickr.read(photoId)) } catch { return null }
}
const SHOW_WAIT_MS = 2000   // Flickr can take a moment to show what it has just said OK to
export type Wait = (ms: number) => Promise<void>
const wait: Wait = ms => new Promise(r => setTimeout(r, ms))
/** The photo once it shows what was sent. Not there at the first look: a moment, then one more (Vera, 3.42 W2). shows: whether it did. */
async function lookFor(flickr: TextFlickr, photoId: string, there: (t: PhotoText) => boolean, pause: Wait): Promise<{ seen: PhotoText | null; shows: boolean }> {
  const first = await look(flickr, photoId)
  if (first && there(first)) return { seen: first, shows: true }
  await pause(SHOW_WAIT_MS)
  const second = await look(flickr, photoId)
  return second ? { seen: second, shows: there(second) } : { seen: first, shows: false }
}

export async function saveText(log: TextLog, flickr: TextFlickr, ownerNsid: string,
  req: { photoId: string; opened: PhotoText; change: TextChange; mayClear?: boolean; exact?: boolean }, pause: Wait = wait): Promise<TextSaveResult> {   // exact: one of many titles, sent as it was shown in the check, and saved only when Flickr shows exactly that (Vera, 3.42 W1, W2)
  let read: PhotoText & { owner: string }
  try { read = await flickr.read(req.photoId) } catch (err) { return { ok: false, why: 'failed', message: err instanceof StopEdit ? err.message : NOT_READ } }
  if (!ownerNsid || read.owner !== ownerNsid) return { ok: false, why: 'failed', message: NOT_YOURS }
  const live = textOf(read)
  const change: TextChange = {}
  // Saved with straight marks, one-piece accents and no hidden marks (#485, 3.36): the one place every title and description save goes through
  if (req.change.title !== undefined) change.title = req.exact ? req.change.title : straightTitle(req.change.title).trim()
  if (req.change.description !== undefined) change.description = straightDescription(req.change.description)
  // What was typed was typed over what the card showed: if Flickr has something else now, the person decides again
  if (fieldsOf(change).some(f => live[f] !== req.opened[f])) return { ok: false, why: 'changed', message: CHANGED_SINCE_OPEN, text: live }
  for (const f of fieldsOf(change)) if (change[f] === live[f]) delete change[f]
  if (!hasChange(change)) return { ok: true, editId: null, text: live }
  if (clearsDescription(live, change) && !req.mayClear) return { ok: false, why: 'failed', message: 'Removing a description has to be confirmed. Nothing was changed.' }
  const id = log.add(req.photoId, live, change)      // logged before anything is sent
  const row: TextRow = { id, photoId: req.photoId, before: live, sent: change, status: 'sending' }
  try { await flickr.write(req.photoId, change) } catch (err) {
    const message = reason(err, "Couldn't save this photo.")
    // Flickr turning the request away means nothing changed. Anything else may have gone through all the same, so the photo is read to find out.
    const now = err instanceof StopEdit ? live : await look(flickr, req.photoId)
    // One of many titles that Flickr turned away: nothing was changed, even when the photo can't be read after it (#795)
    if (req.exact && answered(err) && (!now || now.title === live.title)) { log.save({ ...row, status: 'failed' }); return { ok: false, why: 'failed', message: `${message.replace(/\.$/, '')}. Nothing was changed.`, ...(now ? { text: now } : {}) } }
    if (!now) { log.save({ ...row, status: 'unsure' }); return { ok: false, why: 'unsure', message: MAYBE_SAVED, editId: id } }
    // One of many titles: a save with no answer can still land late, so it stays in Undo's reach, and Undo reads the photo first
    if (req.exact && !(err instanceof StopEdit) && now.title === live.title) { log.save({ ...row, status: 'unsure' }); return { ok: false, why: 'unsure', message: MAYBE_SAVED, editId: id, text: now } }
    if (fieldsOf(change).every(f => now[f] === live[f])) { log.save({ ...row, status: 'failed' }); return { ok: false, why: 'failed', message: `${message.replace(/\.$/, '')}. Nothing was changed.`, text: now } }
    log.save({ ...row, status: 'saved', after: now })
    return { ok: true, editId: id, text: now }
  }
  // Read back, because Flickr stores a description its own way and Undo compares with what it stores; and because an OK alone doesn't mean it was saved
  // Flickr can drop spaces and blank lines at the ends, so a change of only those may never show: its OK and a read are enough then
  const onlyEnds = (f: TextField): boolean => change[f]?.trim() === live[f].trim()
  const { seen, shows } = await lookFor(flickr, req.photoId, t => (req.exact ? t.title === change.title : fieldsOf(change).every(f => t[f] !== live[f] || onlyEnds(f))), pause)
  const moved = !!seen && fieldsOf(change).some(f => seen[f] !== live[f])
  log.save({ ...row, status: shows ? 'saved' : 'unsure', ...(seen && moved ? { after: seen } : {}) })
  if (!shows || !seen) return { ok: false, why: 'unsure', message: seen ? NOT_SHOWN : MAYBE_SAVED, editId: id, ...(seen ? { text: seen } : {}) }
  return { ok: true, editId: id, text: seen }
}

// The words alone, for judging a field Flickr could not be asked about right after the save
const words = (field: TextField, value: string): string => (field === 'title' ? value.replace(/‍/g, '').trim() : descriptionToPlainText(value).replace(/\s+/g, ' ').replace(/ \(https?:\/\/[^)]*\)/g, '').trim())
const stillOurs = (row: TextRow, field: TextField, now: string): boolean =>
  row.after ? now === row.after[field] : words(field, now) === words(field, row.sent[field] as string)

export async function undoText(log: TextLog, flickr: TextFlickr, id: number, pause: Wait = wait): Promise<TextUndoResult> {
  const row = log.get(id)
  if (!row || !UNDOABLE.includes(row.status)) return { ok: false, why: 'failed', message: 'There is nothing left to undo here.' }
  let now: PhotoText
  try { now = textOf(await flickr.read(row.photoId)) } catch (err) { return { ok: false, why: 'failed', message: err instanceof StopEdit ? err.message : NOT_READ } }
  // A save nobody saw land may still be on its way: before calling it already back, a moment and one more look (Vera, 3.42 check 5)
  if ((row.status === 'unsure' || row.status === 'sending') && fieldsOf(row.sent).every(f => now[f] === row.before[f])) {
    await pause(SHOW_WAIT_MS)
    try { now = textOf(await flickr.read(row.photoId)) } catch (err) { return { ok: false, why: 'failed', message: err instanceof StopEdit ? err.message : NOT_READ } }
  }
  const back: TextChange = {}
  const left: TextField[] = []
  for (const f of fieldsOf(row.sent)) {
    if (now[f] === row.before[f]) continue                          // already as it was
    if (stillOurs(row, f, now[f])) back[f] = row.before[f]
    else left.push(f)                                               // changed since: not ours to overwrite
  }
  if (!hasChange(back)) {
    if (left.length) return { ok: false, why: 'changed', message: UNDO_LEFT_ALONE, text: now }
    log.save({ ...row, status: 'undone' })
    return { ok: true, text: now, left }
  }
  const was = row.status
  log.save({ ...row, status: 'undoing' })
  try { await flickr.write(row.photoId, back) } catch (err) {
    const message = reason(err, "Couldn't put the old text back.")
    const seen = err instanceof StopEdit ? now : await look(flickr, row.photoId)
    if (!seen) return { ok: false, why: 'unsure', message: MAYBE_UNDONE }
    if (fieldsOf(back).every(f => seen[f] === now[f])) { log.save({ ...row, status: was }); return { ok: false, why: 'failed', message: `${message.replace(/\.$/, '')}. Nothing was changed.`, text: seen } }
    log.save({ ...row, status: 'undone' })
    return { ok: true, text: seen, left }
  }
  // Undone only once the photo shows it (Vera, 3.42 W2). Until then it stays 'undoing', so Undo can be pressed again
  const { seen, shows } = await lookFor(flickr, row.photoId, t => fieldsOf(back).every(f => t[f] === back[f] || (t[f] !== now[f] && words(f, t[f]) === words(f, back[f] as string))), pause)
  if (!shows || !seen) return { ok: false, why: 'unsure', message: MAYBE_UNDONE, ...(seen ? { text: seen } : {}) }
  log.save({ ...row, status: 'undone' })
  return { ok: true, text: seen, left }
}
