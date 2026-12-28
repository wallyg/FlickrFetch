import type Database from 'better-sqlite3'
import { ipcMain } from 'electron'
import { logError } from './logSafe'
import { describeEdit, lineDb, lineStatus, undoEdit } from './editLine'
import { inLibrary, leftPhotosOf, runNames } from './tagEdit'
import { leftOf } from './titleBatch'
import { ensureTextEditTable } from './textEdit'
import { UNDOABLE } from './textEditRun'
import { foldLatinAccents } from '../shared/tags'
import { undoable, type EditLine, type LineKind, type LineReply } from '../shared/editLine'
import { CHANGES_PAGE, isLineKind, type Change, type ChangesPage, type LeftPhoto, type LeftPhotos, type SingleChange } from '../shared/history'

// What History lists (#783, 3.45): tag edits, titles fixed together, and titles and descriptions saved one at a time, newest first. Everything comes from the
// account's own library; nothing here goes in a backup, the log or a notification (Vera, rule 32). Whether something can be undone is worked out only for the
// lines on the screen, because it has to look at every later edit of the same photos.

interface Light { kind: LineKind | 'text'; id: number; at: number; words?: string }
const DONE_TAGS = "('changed', 'unsure', 'writing', 'undofailed', 'undone')", DONE_TITLES = "('saved', 'unsure', 'undone', 'undofail', 'kept')"
const fold = (s: string): string => foldLatinAccents(s).toLowerCase()

/** Every change, light: what it is, when, and, when something is being looked for, the words it can be found by. */
function lightList(d: Database.Database, find: string): Light[] {
  const out: Light[] = []
  for (const r of d.prepare(`SELECT id, created AS at FROM tag_edit_run u WHERE EXISTS (SELECT 1 FROM tag_edit_row r WHERE r.run_id = u.id AND r.status IN ${DONE_TAGS})`).all() as { id: number; at: number }[]) out.push({ kind: 'tags', ...r, ...(find ? { words: runNames(r.id) } : {}) })
  const words = new Map<number, string>()
  if (find) for (const r of d.prepare('SELECT batch_id AS id, before, after FROM title_batch_row').iterate() as IterableIterator<{ id: number; before: string; after: string }>) words.set(r.id, `${words.get(r.id) ?? ''}\n${r.before}\n${r.after}`)
  for (const r of d.prepare(`SELECT id, created AS at FROM title_batch b WHERE EXISTS (SELECT 1 FROM title_batch_row r WHERE r.batch_id = b.id AND r.state IN ${DONE_TITLES})`).all() as { id: number; at: number }[]) out.push({ kind: 'titles', ...r, ...(find ? { words: words.get(r.id) ?? '' } : {}) })
  // A title that was one of many is in its group's line
  for (const r of d.prepare(`SELECT id, created AS at, before_json AS b, COALESCE(after_json, sent_json) AS a FROM text_edit WHERE status IN ('saved', 'unsure', 'undoing', 'undone') AND id NOT IN (SELECT edit_id FROM title_batch_row WHERE edit_id IS NOT NULL)`).all() as { id: number; at: number; b: string; a: string }[]) {
    out.push({ kind: 'text', id: r.id, at: r.at, ...(find ? { words: `${(JSON.parse(r.b) as { title?: string }).title ?? ''}\n${(JSON.parse(r.a) as { title?: string }).title ?? ''}` } : {}) })
  }
  return (find ? out.filter(l => fold(l.words ?? '').includes(find)) : out).sort((a, b) => b.at - a.at || b.id - a.id)
}
const dayOf = (at: number): string => new Date(at).toDateString()
/** Titles saved one after another on one day are one line (Dana: 1,100 of them in four weeks). */
function folded(list: Light[]): Light[][] {
  const out: Light[][] = []
  for (const l of list) { const last = out[out.length - 1]; if (l.kind === 'text' && last?.[0].kind === 'text' && dayOf(last[0].at) === dayOf(l.at)) last.push(l); else out.push([l]) }
  return out
}

const CHANGED_SINCE = 'Can’t be undone: it was edited again later.'
function single(d: Database.Database, id: number, at: number): SingleChange {
  const r = d.prepare('SELECT photo_id, before_json, sent_json, after_json, status FROM text_edit WHERE id = ?').get(id) as { photo_id: string; before_json: string; sent_json: string; after_json: string | null; status: string }
  const before = JSON.parse(r.before_json) as { title: string }, sent = JSON.parse(r.sent_json) as { title?: string; description?: string }, after = r.after_json ? JSON.parse(r.after_json) as { title: string } : null
  const what = sent.title !== undefined && sent.description !== undefined ? 'Title and description edited' : sent.title !== undefined ? 'Title edited' : 'Description edited'
  const undone = r.status === 'undone', later = !undone && (d.prepare("SELECT sent_json FROM text_edit WHERE photo_id = ? AND id > ? AND status IN ('sending', 'saved', 'unsure', 'undoing')").all(r.photo_id, id) as { sent_json: string }[])
    .some(l => { const s = JSON.parse(l.sent_json) as { title?: string; description?: string }; return (sent.title !== undefined && s.title !== undefined) || (sent.description !== undefined && s.description !== undefined) })
  return { editId: id, photoId: r.photo_id, at, title: (undone ? before.title : after?.title ?? sent.title ?? before.title) || 'Untitled', what, ...(undone ? { undone: true } : later || !UNDOABLE.includes(r.status as never) ? { no: CHANGED_SINCE } : {}) }
}
function change(d: Database.Database, group: Light[], line: EditLine): Change | null {
  const l = group[0]
  if (l.kind === 'text') return { how: 'singles', key: `text-${l.id}`, at: l.at, items: group.map(g => single(d, g.id, g.at)) }
  const kind = l.kind, now = line.now?.kind === kind && line.now.ref === l.id, waits = line.waiting.some(w => w.back && w.kind === kind && w.ref === l.id && !w.removed)
  const done = describeEdit(kind, l.id)
  if (!done) return null
  // It has been put back, all but the photos an Undo left alone. Those are offered again by themselves: what was in the way may be gone (Vera, rule 30)
  const back = (done.tags ? done.tags.undone : done.titles?.undone ?? 0) > 0 && undoable({ ...done, back: true }) <= 0
  const rest = back && !now && !waits && !done.undoOff ? undoable({ ...done, back: false }) : 0
  const ended = back ? d.prepare("SELECT MAX(ended) FROM edit_line WHERE kind = ? AND ref = ? AND back = 1 AND state = 'started'").pluck().get(kind, l.id) as number | null : null
  const touched = back && !ended && kind === 'tags' ? d.prepare('SELECT touched FROM tag_edit_run WHERE id = ?').pluck().get(l.id) as number | null : null
  return { how: 'group', key: `${kind}-${l.id}`, at: l.at, done: { ...done, back }, ...(now ? { inQueue: line.now?.back ? 'undoing' as const : 'edit' as const } : waits ? { inQueue: 'queued' as const } : {}), ...(back ? { undoneAt: ended || touched || 0 } : {}), ...(rest > 0 ? { rest } : {}) }
}

/** count lines from line number from on: Show more reads only the next ones. */
export function changesPage(count: unknown, find: unknown, from: unknown = 0): ChangesPage {
  const whole = (v: unknown, least: number, other: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= least ? v : other)
  const d = lineDb(), start = whole(from, 0, 0), end = start + whole(count, 1, CHANGES_PAGE)
  ensureTextEditTable(d)
  const list = folded(lightList(d, typeof find === 'string' ? fold(find.trim().slice(0, 200)) : '')), line = lineStatus()
  const restored = Number((d.prepare("SELECT value FROM tag_index_meta WHERE key = 'backup_restored_at'").pluck().get() as string | undefined) ?? 0)
  return { rows: list.slice(start, end).map(g => change(d, g, line)).filter((c): c is Change => !!c), more: list.length > end, ...(restored ? { restoredAt: restored } : {}) }
}
export const anyChanges = (d: Database.Database): boolean => { ensureTextEditTable(d); return !!d.prepare(`SELECT EXISTS (SELECT 1 FROM tag_edit_row WHERE status IN ${DONE_TAGS}) OR EXISTS (SELECT 1 FROM title_batch_row WHERE state IN ${DONE_TITLES}) OR EXISTS (SELECT 1 FROM text_edit WHERE status IN ('saved', 'undone'))`).pluck().get() }

const MOVED: LineReply = { ok: false, message: 'This has changed since the list was read. Nothing was changed. Close this and look at it again.' }
/** Undo from the list: the window says which edit and how many photos or titles its question named, and the rest is looked up here (rule 24). */
export function undoChange(kind: unknown, ref: unknown, count: unknown): LineReply {
  if (!isLineKind(kind) || typeof ref !== 'number' || !Number.isInteger(ref)) return MOVED
  const d = describeEdit(kind, ref)
  if (!d || undoable(d) !== count) return MOVED
  return undoEdit(kind, ref)
}
/** The photos an edit or its Undo left alone or couldn't save, for looking at them (#732, rule 38). */
export function leftPhotos(kind: unknown, ref: unknown, back: unknown): LeftPhotos {
  if (!isLineKind(kind) || typeof ref !== 'number' || !Number.isInteger(ref)) return { photos: [], gone: 0 }
  const all: LeftPhoto[] = kind === 'tags' ? leftPhotosOf(ref, back === true) : leftOf(lineDb(), ref).map(r => ({ id: r.photoId, why: r.why })), have = new Set(inLibrary(all.map(p => p.id)))
  return { photos: all.filter(p => have.has(p.id)), gone: all.filter(p => !have.has(p.id)).length }
}

export function registerChangesIpc(): void {
  const sorry = (err: unknown): void => logError('Could not read the list of changes', err instanceof Error ? err.name : 'error')
  ipcMain.handle('history:page', (_e, count: unknown, find: unknown, from: unknown): ChangesPage | null => { try { return changesPage(count, find, from) } catch (err) { sorry(err); return null } })
  ipcMain.handle('history:any', (): boolean => { try { return anyChanges(lineDb()) } catch { return false } })
  ipcMain.handle('history:undo', (_e, kind: unknown, ref: unknown, count: unknown): LineReply => { try { return undoChange(kind, ref, count) } catch (err) { sorry(err); return { ok: false, message: 'Something went wrong. Nothing was changed. Try again.' } } })
  ipcMain.handle('history:left', (_e, kind: unknown, ref: unknown, back: unknown): LeftPhotos => { try { return leftPhotos(kind, ref, back) } catch (err) { sorry(err); return { photos: [], gone: 0 } } })
}
