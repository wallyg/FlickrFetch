import { ipcMain, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb } from './database'
import { requireEditing } from './editing'
import { ownerNsid } from './owner'
import { getTagsForEdit, setPhotoTags } from './flickr'
import { TagEditor, StopEdit, type EditStore, type EditRow, type EditFlickr } from './tagEditRun'
import { cleanTag } from '../shared/tags'
import { previewReplace } from '../shared/tagEdit'
import type { TagEditPreview, TagEditProgress, TagEditState } from '../shared/types'

// Tag edits (#311): the saved log of each run (what every photo's tags were, and became), the preview from the local tag list, and the
// runner's hookup to Flickr and the window. The logic of a run itself is in tagEditRun.ts. Every Flickr call here starts with requireEditing().

const PACE_MS = 1000   // about one photo a second: Flickr slows down under a burst (spike #137)

function db(): Database.Database {
  const d = getDb()
  if (!d) throw new Error('Database is not open')
  d.exec(`
    CREATE TABLE IF NOT EXISTS tag_edit_run (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created INTEGER NOT NULL,
      from_json TEXT NOT NULL,
      to_json TEXT NOT NULL,
      state TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS tag_edit_row (
      run_id INTEGER NOT NULL,
      photo_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      status TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      note TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (run_id, photo_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_tag_edit_row_next ON tag_edit_row(run_id, status, seq);
  `)
  return d
}

const rowOf = (r: { photo_id: string; status: string; before_json: string | null; after_json: string | null; note: string }): EditRow => ({
  photoId: r.photo_id, status: r.status as EditRow['status'],
  before: r.before_json ? JSON.parse(r.before_json) as string[] : undefined,
  after: r.after_json ? JSON.parse(r.after_json) as string[] : undefined,
  note: r.note || undefined
})

export const dbStore: EditStore = {
  createRun(from, to, photoIds) {
    const d = db()
    const id = Number(d.prepare('INSERT INTO tag_edit_run (created, from_json, to_json, state) VALUES (?, ?, ?, ?)').run(Date.now(), JSON.stringify(from), JSON.stringify(to), 'paused').lastInsertRowid)
    const add = d.prepare("INSERT INTO tag_edit_row (run_id, photo_id, seq, status) VALUES (?, ?, ?, 'pending')")
    d.transaction(() => photoIds.forEach((p, i) => add.run(id, p, i)))()
    return id
  },
  getRun(runId) {
    const r = db().prepare('SELECT id, from_json, to_json, state FROM tag_edit_run WHERE id = ?').get(runId) as { id: number; from_json: string; to_json: string; state: string } | undefined
    return r ? { id: r.id, from: JSON.parse(r.from_json) as string[], to: JSON.parse(r.to_json) as string[], state: r.state as TagEditState } : null
  },
  nextRow(runId) {
    const r = db().prepare("SELECT photo_id, status, before_json, after_json, note FROM tag_edit_row WHERE run_id = ? AND status IN ('pending', 'writing') ORDER BY seq LIMIT 1").get(runId) as Parameters<typeof rowOf>[0] | undefined
    return r ? rowOf(r) : null
  },
  saveRow(runId, row) {
    db().prepare('UPDATE tag_edit_row SET status = ?, before_json = ?, after_json = ?, note = ? WHERE run_id = ? AND photo_id = ?')
      .run(row.status, row.before ? JSON.stringify(row.before) : null, row.after ? JSON.stringify(row.after) : null, row.note ?? '', runId, row.photoId)
  },
  changedRows(runId) {
    return (db().prepare("SELECT photo_id, status, before_json, after_json, note FROM tag_edit_row WHERE run_id = ? AND status = 'changed' ORDER BY seq").all(runId) as Parameters<typeof rowOf>[0][]).map(rowOf)
  },
  counts(runId) {
    const rows = db().prepare('SELECT status, COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? GROUP BY status').all(runId) as { status: string; n: number }[]
    const n = (s: string): number => rows.find(r => r.status === s)?.n ?? 0
    return { total: rows.reduce((a, r) => a + r.n, 0), changed: n('changed'), skipped: n('skipped'), tooMany: n('toomany'), failed: n('failed'), undone: n('undone') }
  },
  setState(runId, state, message) {
    db().prepare('UPDATE tag_edit_run SET state = ?, message = ? WHERE id = ?').run(state, message ?? '', runId)
  }
}

/** The photos (from the local tag list) that carry any of these tags, with each one's tags in clean form. */
function photosCarrying(fromClean: string[]): Map<string, string[]> {
  const d = db()
  const names = [...new Set(fromClean)]
  if (names.length === 0) return new Map()
  const marks = names.map(() => '?').join(',')
  const rows = d.prepare(`
    SELECT tp.photo_id AS photo_id, tn.name AS name FROM tag_photo tp JOIN tag_names tn ON tn.id = tp.tag_id
    WHERE tp.photo_id IN (SELECT photo_id FROM tag_photo WHERE tag_id IN (SELECT id FROM tag_names WHERE name IN (${marks})))
    ORDER BY tp.photo_id`).all(...names) as { photo_id: string; name: string }[]
  const out = new Map<string, string[]>()
  for (const r of rows) { const list = out.get(r.photo_id); if (list) list.push(r.name); else out.set(r.photo_id, [r.name]) }
  return out
}

/** True when a to tag is also a from tag but typed in a spelling the library has not seen for it. */
function needsRespell(from: string[], to: string[]): boolean {
  const fromClean = new Set(from.map(cleanTag))
  const d = db()
  return to.some(t => {
    const c = cleanTag(t)
    if (!fromClean.has(c)) return false
    const row = d.prepare('SELECT 1 AS x FROM tag_raw r JOIN tag_names n ON n.id = r.tag_id WHERE n.name = ? AND r.raw = ?').get(c, t)
    return !row
  })
}

export function previewEdit(from: string[], to: string[]): TagEditPreview {
  const fromClean = from.map(cleanTag).filter(Boolean)
  return previewReplace(photosCarrying(fromClean).values(), from, to, needsRespell(from, to))
}

// ── The run in progress ──────────────────────────────────────────────────────

let current: { editor: TagEditor; runId: number } | null = null

const flickrSide: EditFlickr = {
  async getTags(photoId) {
    let token
    try { token = requireEditing() } catch (err) { throw new StopEdit(err instanceof Error ? err.message : 'Editing is off.') }
    return getTagsForEdit(photoId, token)
  },
  async setTags(photoId, tags) {
    let token
    try { token = requireEditing() } catch (err) { throw new StopEdit(err instanceof Error ? err.message : 'Editing is off.') }
    return setPhotoTags(photoId, tags, token)
  }
}

function editorFor(getWindow: () => BrowserWindow | null): TagEditor {
  return new TagEditor(dbStore, flickrSide, {
    ownerNsid: ownerNsid() ?? '',
    paceMs: PACE_MS,
    onProgress: p => getWindow()?.webContents.send('tagEdit:progress', p)
  })
}

export function latestProgress(): TagEditProgress | null {
  const d = db()
  const run = d.prepare('SELECT id, message FROM tag_edit_run ORDER BY id DESC LIMIT 1').get() as { id: number; message: string } | undefined
  if (!run) return null
  let info = dbStore.getRun(run.id)
  if (!info) return null
  // A run marked going with nothing running it was left when the app closed: it is paused (or an undo stopped), ready to pick up
  if ((info.state === 'running' || info.state === 'undoing') && current?.runId !== run.id) {
    dbStore.setState(run.id, info.state === 'running' ? 'paused' : 'stopped')
    info = dbStore.getRun(run.id)
    if (!info) return null
  }
  // A run paused with no photo left to do was really finished: Pause landed on the last photo. Mark it done, so it is not shown as paused for ever.
  // (Only 'paused': a stopped undo also has no pending photos, but it still has photos to put back.)
  if (info.state === 'paused' && !dbStore.nextRow(run.id) && dbStore.counts(run.id).total > 0) {
    dbStore.setState(run.id, 'done')
    info = dbStore.getRun(run.id)
    if (!info) return null
  }
  const c = dbStore.counts(run.id)
  return { runId: run.id, state: info.state, message: run.message, ...c, done: c.changed + c.skipped + c.tooMany + c.failed }
}

type Reply = { ok: true; runId: number } | { ok: false; message: string }

export function registerTagEditIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('tagEdit:preview', (_e, from: string[], to: string[]): TagEditPreview => previewEdit(from, to))
  ipcMain.handle('tagEdit:status', (): TagEditProgress | null => { try { return latestProgress() } catch { return null } })
  ipcMain.handle('tagEdit:start', (_e, from: string[], to: string[]): Reply => {
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (current && ['running', 'undoing'].includes(dbStore.getRun(current.runId)?.state ?? '')) return { ok: false, message: 'Another edit is still running.' }
    const ids = [...photosCarrying(from.map(cleanTag).filter(Boolean)).keys()]
    if (ids.length === 0) return { ok: false, message: 'No photos have that tag in your library list.' }
    const runId = dbStore.createRun(from, to, ids)
    current = { editor: editorFor(getWindow), runId }
    void current.editor.run(runId).catch(err => { console.error('Tag edit stopped:', err); dbStore.setState(runId, 'paused', "Something went wrong. Pick up where it left off.") })
    return { ok: true, runId }
  })
  // A paused run that has changed no photo can be let go; one that has changed photos keeps Undo, so it cannot be
  ipcMain.handle('tagEdit:discard', (_e, runId: number): Reply => {
    const info = dbStore.getRun(runId)
    if (!info || !['paused', 'stopped'].includes(info.state)) return { ok: false, message: 'This edit is not paused.' }
    if (dbStore.counts(runId).changed > 0) return { ok: false, message: 'Some photos were already changed. Undo them first.' }
    dbStore.setState(runId, 'done')
    return { ok: true, runId }
  })
  ipcMain.handle('tagEdit:pause', () => { current?.editor.pause() })
  ipcMain.handle('tagEdit:stop', () => { current?.editor.stop() })
  ipcMain.handle('tagEdit:resume', (_e, runId: number): Reply => {
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (current && ['running', 'undoing'].includes(dbStore.getRun(current.runId)?.state ?? '')) return { ok: false, message: 'Another edit is still running.' }
    current = { editor: editorFor(getWindow), runId }
    void current.editor.run(runId).catch(err => { console.error('Tag edit stopped:', err); dbStore.setState(runId, 'paused', "Something went wrong. Pick up where it left off.") })
    return { ok: true, runId }
  })
  ipcMain.handle('tagEdit:undo', (_e, runId: number): Reply => {
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (current && ['running', 'undoing'].includes(dbStore.getRun(current.runId)?.state ?? '')) return { ok: false, message: 'Another edit is still running.' }
    current = { editor: editorFor(getWindow), runId }
    void current.editor.undo(runId).catch(err => { console.error('Undo stopped:', err); dbStore.setState(runId, 'stopped', "Something went wrong. Try Undo again.") })
    return { ok: true, runId }
  })
}
