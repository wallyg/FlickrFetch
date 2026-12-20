import { ipcMain, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { straightTag } from '../shared/straighten'
import { getDb, dbGeneration } from './database'
import { requireEditing } from './editing'
import { loadToken } from './auth'
import { ownerNsid } from './owner'
import { getTagsForEdit, setPhotoTags, ownPhotoIdsWithTag } from './flickr'
import { TagEditor, StopEdit, OTHERS_TAGS_NOTE, NOT_CARRIED_NOTE, type EditStore, type EditRow, type EditFlickr, type ClearRow } from './tagEditRun'
import { cleanTag, editNames, keepCaseForm, listNames } from '../shared/tags'
import { findLeftovers, canSearchFor, type Pick } from './leftoverTags'
import { previewReplace, previewTyped, needsListUpdate, listUpdateKey, leftAloneTags, respellNeeded, respellTooBig, NOT_COUNTED } from '../shared/tagEdit'
import { oddPhotoIds, oddSpellingsOf } from './tagAudit'
import { refreshAfterChange } from './tagIndex'
import type { AuditCategory, TagEditPreview, TagEditProgress, TagEditState, LeftAlone, Leftovers } from '../shared/types'
import { logError } from './logSafe'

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
  // When a run last changed state, so the corrections log can tell which run did something since it last looked (added after 3.17)
  if (!(d.prepare('PRAGMA table_info(tag_edit_run)').all() as { name: string }[]).some(c => c.name === 'touched')) d.exec('ALTER TABLE tag_edit_run ADD COLUMN touched INTEGER')
  // Whether a finished run's result has been seen (#349, added in 3.22). Runs finished before then are counted as seen.
  if (!(d.prepare('PRAGMA table_info(tag_edit_run)').all() as { name: string }[]).some(c => c.name === 'seen')) {
    d.exec("ALTER TABLE tag_edit_run ADD COLUMN seen INTEGER NOT NULL DEFAULT 0; UPDATE tag_edit_run SET seen = 1 WHERE state IN ('done', 'undone');")
  }
  // Clearing leftover tags (#390, added in 3.22): kept beside each photo's own result, so Undo of the delete is not disturbed by it
  if (!(d.prepare('PRAGMA table_info(tag_edit_row)').all() as { name: string }[]).some(c => c.name === 'clear_state')) {
    d.exec(`ALTER TABLE tag_edit_row ADD COLUMN clear_state TEXT NOT NULL DEFAULT '';
      ALTER TABLE tag_edit_row ADD COLUMN clear_add TEXT;
      ALTER TABLE tag_edit_row ADD COLUMN clear_before TEXT;
      ALTER TABLE tag_edit_row ADD COLUMN clear_note TEXT NOT NULL DEFAULT '';`)
  }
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
  undoRows(runId) {
    return (db().prepare("SELECT photo_id, status, before_json, after_json, note FROM tag_edit_row WHERE run_id = ? AND status IN ('changed', 'undofailed', 'unsure', 'writing') ORDER BY seq").all(runId) as Parameters<typeof rowOf>[0][]).map(rowOf)
  },
  counts(runId) {
    const rows = db().prepare('SELECT status, COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? GROUP BY status').all(runId) as { status: string; n: number }[]
    const n = (s: string): number => rows.find(r => r.status === s)?.n ?? 0
    const others = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note LIKE ?").get(runId, `${OTHERS_TAGS_NOTE}%`) as { n: number }).n
    const notCarried = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note = ?").get(runId, NOT_CARRIED_NOTE) as { n: number }).n
    const clears = db().prepare("SELECT clear_state AS s, COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND clear_state != '' GROUP BY clear_state").all(runId) as { s: string; n: number }[]
    const c = (s: string): number => clears.find(r => r.s === s)?.n ?? 0
    const blocked = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND clear_state = 'adding' AND clear_note != ''").get(runId) as { n: number }).n
    const stuckIds = (db().prepare("SELECT photo_id FROM tag_edit_row WHERE run_id = ? AND clear_state = 'stuck' ORDER BY seq").all(runId) as { photo_id: string }[]).map(r => r.photo_id)
    const clearing = clears.length ? { total: clears.reduce((a, r) => a + r.n, 0), cleared: c('cleared'), left: c('left'), failed: c('failed'), midway: c('adding'), dropped: c('dropped'),
      ...(blocked ? { blocked } : {}), ...(stuckIds.length ? { stuck: stuckIds.length, stuckIds } : {}) } : undefined
    return { total: rows.reduce((a, r) => a + r.n, 0), changed: n('changed') + n('undofailed'), skipped: n('skipped'), tooMany: n('toomany'), failed: n('failed'), undone: n('undone'),
      undoFailed: n('undofailed'), unsure: n('unsure'), cutOff: n('writing'), notReached: n('dropped'), othersTags: others, notCarried, clearing }
  },
  setState(runId, state, message) {
    db().prepare('UPDATE tag_edit_run SET state = ?, message = ?, touched = ? WHERE id = ?').run(state, message ?? '', Date.now(), runId)
    if (state === 'running' || state === 'undoing') db().prepare('UPDATE tag_edit_run SET seen = 0 WHERE id = ?').run(runId)   // going again, so its next result is new
  },
  nextClearRow(runId) {
    const r = db().prepare("SELECT photo_id, clear_state, clear_add, clear_before, clear_note FROM tag_edit_row WHERE run_id = ? AND clear_state IN ('adding', 'todo') ORDER BY clear_state = 'adding' DESC, seq LIMIT 1").get(runId) as { photo_id: string; clear_state: string; clear_add: string; clear_before: string | null; clear_note: string } | undefined
    return r ? { photoId: r.photo_id, state: r.clear_state as ClearRow['state'], add: JSON.parse(r.clear_add) as string[], before: r.clear_before ? JSON.parse(r.clear_before) as string[] : undefined, note: r.clear_note || undefined } : null
  },
  saveClearRow(runId, row) {
    db().prepare('UPDATE tag_edit_row SET clear_state = ?, clear_before = ?, clear_note = ? WHERE run_id = ? AND photo_id = ?')
      .run(row.state, row.before ? JSON.stringify(row.before) : null, row.note ?? '', runId, row.photoId)
  }
}

/** The photos a finished delete found without the tag. */
const notCarriedIds = (runId: number): string[] =>
  (db().prepare("SELECT photo_id FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note = ? AND clear_state = '' ORDER BY seq").all(runId, NOT_CARRIED_NOTE) as { photo_id: string }[]).map(r => r.photo_id)

/** Queues those photos for clearing, each with the tags Flickr's search still lists it under. */
export function queueClearing(runId: number, picks: readonly Pick[]): void {
  const d = db()
  const set = d.prepare("UPDATE tag_edit_row SET clear_state = 'todo', clear_add = ? WHERE run_id = ? AND photo_id = ? AND clear_state = ''")
  d.transaction(() => picks.forEach(p => set.run(JSON.stringify(p.tags), runId, p.photoId)))()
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
  // Only the same Flickr tag can be respelled: a lookalike character makes another tag, so changing it moves the photos instead (3.36)
  const fromKey = new Set(from.map(keepCaseForm))
  const d = db()
  return to.some(t => {
    if (!fromKey.has(keepCaseForm(t))) return false
    const names = listNames(t)
    const raws = (d.prepare(`SELECT r.raw AS raw FROM tag_raw r JOIN tag_names n ON n.id = r.tag_id WHERE n.name IN (${names.map(() => '?').join(',')})`).all(...names) as { raw: string }[]).map(r => r.raw)
    return respellNeeded(raws, t)
  })
}

/** The photos an edit of an oddly typed tag is limited to (#338): the ones counted with that spelling. Null when the row has not been counted, or is gone. */
function typedPhotos(oddTag: string | undefined, category?: AuditCategory): string[] | null { return oddTag ? oddPhotoIds(oddTag, category) : null }
// Only the two checks that count spellings; anything else from the window is ignored (3.37 code review)
const oddCheck = (c: unknown): AuditCategory | undefined => (c === 'junk' || c === 'twocaps' ? c : undefined)

/** The tags an edit puts on photos, as they're saved to Flickr (#485): straight marks, hyphens, one-piece accents, no hidden marks. */
export const straightTags = (to: readonly string[]): string[] => (Array.isArray(to) ? to : []).map(t => straightTag(String(t))).filter(t => t.trim() !== '')

export function previewEdit(from: string[], to: string[], oddTag?: string, oddCategory?: AuditCategory): TagEditPreview {
  const typed = typedPhotos(oddTag, oddCategory)
  if (oddTag) return typed ? previewTyped(typed.length, oddSpellingsOf(oddTag, oddCategory), to) : { photos: 0, willChange: 0, alreadyHave: 0, needsCount: true }
  return previewReplace(photosCarrying(from.flatMap(editNames)).values(), from, to, needsRespell(from, to))
}

// ── The run in progress ──────────────────────────────────────────────────────

let current: { editor: TagEditor; runId: number; ended: Promise<void> } | null = null

/** The log, for as long as the same account's database is open. A run left behind by a sign-out must not write into the next account's (#349). */
function storeForThisAccount(): EditStore {
  const opened = dbGeneration()
  return new Proxy(dbStore, {
    get(target, name: keyof EditStore) {
      return (...args: unknown[]): unknown => {
        if (dbGeneration() !== opened) throw new Error('Signed out while editing.')
        return (target[name] as (...a: unknown[]) => unknown)(...args)
      }
    }
  })
}

const SIGNED_OUT_MESSAGE = 'Paused when you signed out.'
const SIGN_OUT_WAIT_MS = 15000
/** Signing out during an edit (#349): the run is asked to pause, given a moment to finish the photo in hand, and recorded as paused before the database closes. */
export async function pauseTagEditForSignOut(): Promise<void> {
  const going = current
  if (!going) return
  try {
    if (!['running', 'undoing'].includes(dbStore.getRun(going.runId)?.state ?? '')) return
    going.editor.pause()
    await Promise.race([going.ended, new Promise<void>(r => setTimeout(r, SIGN_OUT_WAIT_MS))])
    const state = dbStore.getRun(going.runId)?.state
    dbStore.setState(going.runId, state === 'running' || state === 'paused' ? 'paused' : state === 'undoing' || state === 'stopped' ? 'stopped' : state ?? 'paused', SIGNED_OUT_MESSAGE)
  } catch (err) {
    logError('Could not pause the tag edit', err)
  } finally {
    current = null
  }
}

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

// When a run (or an Undo) finishes having changed photos, the library's tag list is updated from Flickr by itself, once for each set of changes, so Health Check and the Tags
// screen show the change without anyone pressing Update now. It reads only the photos changed since the last update (the ones just edited) and runs quietly.
// A moment first, because Flickr is slow to list a photo it has just changed (2 s; 5 s was slower than it needed to be). Albums are not read: an edit changes none. If an update is already running, another follows it; if none can be made, nothing happens.
const UPDATE_DELAY_MS = 2000
const updateAsked = new Set<string>()
function updateListAfter(p: TagEditProgress, getWindow: () => BrowserWindow | null): void {
  if (!needsListUpdate(p)) return
  const key = listUpdateKey(p)
  if (updateAsked.has(key)) return
  updateAsked.add(key)
  updateListSoon(getWindow)
}
function updateListSoon(getWindow: () => BrowserWindow | null): void {
  setTimeout(() => refreshAfterChange(getWindow), UPDATE_DELAY_MS)
}

function editorFor(getWindow: () => BrowserWindow | null): TagEditor {
  return new TagEditor(storeForThisAccount(), flickrSide, {
    ownerNsid: ownerNsid() ?? '',
    paceMs: PACE_MS,
    onProgress: p => {
      getWindow()?.webContents.send('tagEdit:progress', p)
      updateListAfter(p, getWindow)
    }
  })
}

export function latestProgress(): TagEditProgress | null {
  const d = db()
  const run = d.prepare('SELECT id, message, seen FROM tag_edit_run ORDER BY id DESC LIMIT 1').get() as { id: number; message: string; seen: number } | undefined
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
  if (info.state === 'paused' && !dbStore.nextRow(run.id) && !dbStore.nextClearRow(run.id) && dbStore.counts(run.id).total > 0) {
    dbStore.setState(run.id, 'done')
    info = dbStore.getRun(run.id)
    if (!info) return null
  }
  const c = dbStore.counts(run.id)
  const unseen = (info.state === 'done' || info.state === 'undone') && !run.seen
  return { runId: run.id, state: info.state, message: run.message, unseen, ...c, done: c.changed + c.skipped + c.tooMany + c.failed + (c.unsure ?? 0), removing: info.to.length === 0, from: info.from }
}

type Reply = { ok: true; runId: number } | { ok: false; message: string }

/** Finish here (#389): keeps what a paused or stopped run has changed and gives up on the rest, so it no longer stands in the way of other edits.
 *  Not while a photo may have a tag added by clearing: that one is finished first, unless a Resume has already failed to take the tag off. */
export function finishRunHere(runId: number): { ok: true; runId: number } | { ok: false; message: string } {
  const info = dbStore.getRun(runId)
  if (!info || !['paused', 'stopped'].includes(info.state)) return { ok: false, message: 'This edit has already finished or is running again. Close this and open Edit tag to see where it is.' }
  const c = dbStore.counts(runId)
  const blocked = c.clearing?.blocked ?? 0
  if ((c.clearing?.midway ?? 0) > blocked) return { ok: false, message: 'One photo may still have the added tag. Choose Resume to take it off first.' }
  const d = db()
  d.transaction(() => {
    d.prepare("UPDATE tag_edit_row SET status = 'dropped' WHERE run_id = ? AND status = 'pending'").run(runId)
    d.prepare("UPDATE tag_edit_row SET status = 'unsure' WHERE run_id = ? AND status = 'writing'").run(runId)   // it may have been saved: Undo looks
    // Leftovers not yet cleared: if none was started they go back to being offered, otherwise they are counted as not cleared
    const started = c.clearing && c.clearing.cleared + c.clearing.left + c.clearing.failed + blocked > 0
    d.prepare("UPDATE tag_edit_row SET clear_state = 'stuck' WHERE run_id = ? AND clear_state = 'adding'").run(runId)
    d.prepare("UPDATE tag_edit_row SET clear_state = ? WHERE run_id = ? AND clear_state = 'todo'").run(started ? 'dropped' : '', runId)
    dbStore.setState(runId, 'done')
    d.prepare('UPDATE tag_edit_run SET seen = 0 WHERE id = ?').run(runId)
  })()
  return { ok: true, runId }
}

/** The finished screen was closed, so the card no longer opens on it. */
const markSeen = (runId: number): void => { db().prepare("UPDATE tag_edit_run SET seen = 1 WHERE id = ? AND state IN ('done', 'undone')").run(runId) }

const isBusy = (): boolean => !!current && ['running', 'undoing'].includes(dbStore.getRun(current.runId)?.state ?? '')

/** The leftovers among the photos a finished delete found without the tag: the ones Flickr's search still lists under it. Throws when the search cannot be asked.
 *  cannotSearch: nothing was found, but one of the tags is one the search cannot be asked about, so that says nothing. */
async function leftoversOf(runId: number): Promise<{ missing: number; picks: Pick[]; cannotSearch?: boolean }> {
  const run = dbStore.getRun(runId)
  if (!run || run.to.length > 0 || run.state !== 'done') return { missing: 0, picks: [] }
  const missing = notCarriedIds(runId)
  if (missing.length === 0) return { missing: 0, picks: [] }
  const token = loadToken()
  if (!token) throw new Error('Not signed in.')
  const picks = await findLeftovers(run.from, missing, (tag, wanted) => ownPhotoIdsWithTag(tag, wanted, token))
  return { missing: missing.length, picks, cannotSearch: picks.length === 0 && !run.from.every(canSearchFor) }
}

/** Sets a run going in the background: forward (new, resumed, or clearing leftovers), or putting photos back. */
function goOn(runId: number, getWindow: () => BrowserWindow | null, way: 'run' | 'undo' = 'run'): void {
  const editor = editorFor(getWindow)
  const opened = dbGeneration()
  const ended = (way === 'run' ? editor.run(runId) : editor.undo(runId)).catch(err => {
    logError(way === 'run' ? 'Tag edit stopped' : 'Undo stopped', err)
    if (dbGeneration() === opened) dbStore.setState(runId, way === 'run' ? 'paused' : 'stopped', way === 'run' ? 'The edit stopped partway. Press Resume to carry on.' : 'Undo stopped partway. Press Undo all to finish putting photos back.')
  }).catch(err => logError('Could not note that the edit stopped', err))
  current = { editor, runId, ended }
}

// Said when a start, Resume or Undo meets another edit that is running (3.30 copy review)
export const BUSY_MESSAGE = 'Another tag edit is still running. Nothing was changed. Wait for it to finish, then try again.'

export function registerTagEditIpc(getWindow: () => BrowserWindow | null): void {
  // What's put on Flickr is saved straight (#485, 3.36): the preview and the run both use the straightened tags, so what you see is what's saved
  ipcMain.handle('tagEdit:preview', (_e, from: string[], to: string[], oddTag?: string, oddCategory?: unknown): TagEditPreview => previewEdit(from, straightTags(to), oddTag, oddCheck(oddCategory)))
  ipcMain.handle('tagEdit:status', (): TagEditProgress | null => { try { return latestProgress() } catch { return null } })
  ipcMain.handle('tagEdit:start', (_e, from: string[], typedTo: string[], onlyPhotoId?: string, oddTag?: string, oddCategory?: unknown): Reply => {
    const to = straightTags(typedTo)
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }
    // A paused or stopped run is the only place its Resume and Undo are offered, so a new edit never goes on top of it (#349)
    if (['paused', 'stopped'].includes(latestProgress()?.state ?? '')) return { ok: false, message: 'An earlier tag edit is paused. Nothing was changed. Close this and open Edit tag again to resume or undo it first.' }
    // One photo (the viewer's "on this photo"): just that photo, whether or not the local list has it yet; the run reads its real tags first
    const typed = onlyPhotoId ? null : typedPhotos(oddTag, oddCheck(oddCategory))
    if (!onlyPhotoId && oddTag && !typed) return { ok: false, message: NOT_COUNTED }   // never widen a limited edit to the whole tag
    const ids = onlyPhotoId ? [onlyPhotoId] : typed ?? [...photosCarrying(from.flatMap(editNames)).keys()]
    if (ids.length === 0) return { ok: false, message: 'No photos have that tag in your library list.' }
    const tooBig = onlyPhotoId || typed ? null : respellTooBig(needsRespell(from, to), ids.length)   // the card checks this too; the engine does not rely on it
    if (tooBig) return { ok: false, message: tooBig }
    const runId = dbStore.createRun(from, to, ids)
    goOn(runId, getWindow)
    return { ok: true, runId }
  })
  // A paused run that has changed no photo can be let go; one that has changed photos keeps Undo, so it cannot be
  ipcMain.handle('tagEdit:discard', (_e, runId: number): Reply => {
    const info = dbStore.getRun(runId)
    if (!info || !['paused', 'stopped'].includes(info.state)) return { ok: false, message: 'This edit has already finished or is running again. Close this and open Edit tag to see where it is.' }
    const c = dbStore.counts(runId)
    if (c.changed + (c.unsure ?? 0) + (c.cutOff ?? 0) > 0) return { ok: false, message: 'Some photos have changed, or may have, so this edit can’t be discarded. Press Undo all to put them back first.' }
    dbStore.setState(runId, 'done')
    markSeen(runId)
    return { ok: true, runId }
  })
  // The photos a run left alone because they carry someone else's tags, so the finished screen can open them in Flickr's organizer to be changed there
  ipcMain.handle('tagEdit:leftAlone', (_e, runId: number): LeftAlone => {
    try {
      const rows = db().prepare("SELECT photo_id, note FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note LIKE ? ORDER BY seq").all(runId, `${OTHERS_TAGS_NOTE}%`) as { photo_id: string; note: string }[]
      return { ids: rows.map(r => r.photo_id), tags: leftAloneTags(rows.map(r => r.note)) }
    } catch { return { ids: [], tags: [] } }
  })
  // Leftover tags (#390): asked when a delete's finished screen shows photos without the tag. Nothing is claimed about Flickr's search without asking it.
  ipcMain.handle('tagEdit:leftovers', async (_e, runId: number): Promise<Leftovers> => {
    try {
      const found = await leftoversOf(runId)
      if (found.cannotSearch) return { missing: found.missing, listed: null, cannotSearch: true }
      if (found.missing > 0 && found.picks.length === 0) updateListSoon(getWindow)   // the search no longer lists them: the list here was just behind
      return { missing: found.missing, listed: found.picks.length }
    } catch { return { missing: notCarriedIds(runId).length, listed: null } }
  })
  ipcMain.handle('tagEdit:clearLeftovers', async (_e, runId: number): Promise<Reply> => {
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }
    let found
    try { found = await leftoversOf(runId) } catch { return { ok: false, message: "Couldn't ask Flickr's search. Nothing was changed. Try again." } }
    if (found.cannotSearch) return { ok: false, message: "FlickrFetch can't check Flickr's search for this tag. Nothing was changed." }
    if (found.picks.length === 0) return { ok: false, message: "Flickr's search no longer lists these photos, so there is nothing to clear." }
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }   // asked again: another may have started while Flickr was answering
    queueClearing(runId, found.picks)
    goOn(runId, getWindow)
    return { ok: true, runId }
  })
  ipcMain.handle('tagEdit:finishHere', (_e, runId: number): Reply => {
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }
    const r = finishRunHere(runId)
    if (r.ok) { const p = latestProgress(); if (p) updateListAfter(p, getWindow) }
    return r
  })
  ipcMain.handle('tagEdit:seen', (_e, runId: number) => { try { markSeen(runId) } catch { /* no database open: nothing to note */ } })
  ipcMain.handle('tagEdit:pause', () => { current?.editor.pause() })
  ipcMain.handle('tagEdit:stop', () => { current?.editor.stop() })
  ipcMain.handle('tagEdit:resume', (_e, runId: number): Reply => {
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }
    goOn(runId, getWindow)
    return { ok: true, runId }
  })
  ipcMain.handle('tagEdit:undo', (_e, runId: number): Reply => {
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }
    goOn(runId, getWindow, 'undo')
    return { ok: true, runId }
  })
}

/** Makes sure the tag edit tables exist (a restore from a backup, #578, writes into them). */
export function ensureTagEditTables(): void { db() }
