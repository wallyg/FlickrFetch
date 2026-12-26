import { ipcMain, type BrowserWindow } from 'electron'
import { longEditGoing, registerLongEdit } from './longEdit'
import type Database from 'better-sqlite3'
import { straightTag } from '../shared/straighten'
import { getDb, dbGeneration } from './database'
import { requireEditing } from './editing'
import { loadToken } from './auth'
import { ownerNsid } from './owner'
import { getTagsAndOwnerForEdit, setPhotoTags, addPhotoTags, removePhotoTag, TAG_LIMIT_MESSAGE, ownPhotoIdsWithTag } from './flickr'
import { rememberSpellings, savedAround } from './oddCounts'
import { TagEditor, StopEdit, TagLimitError, PER_TAG_NOTE, OTHERS_TAGS_NOTE, NOT_CARRIED_NOTE, type Lost, type EditStore, type EditRow, type EditFlickr, type ClearRow } from './tagEditRun'
import { cleanTag, editNames, keepCaseForm, listNames } from '../shared/tags'
import { isNsid } from '../shared/nsid'
import { findLeftovers, canSearchFor, type Pick } from './leftoverTags'
import { previewReplace, previewTyped, needsListUpdate, listUpdateKey, leftAloneTags, respellNeeded, respellTooBig, alsoAdds, NOT_COUNTED, applyPhotoEdit, editLabel, quotedTags, MAX_TAGS_PER_PHOTO, toPutBack, keepsAndAdds } from '../shared/tagEdit'
import { oddPhotoIds, oddSpellingsOf, countedCheck, addTarget, holdCounting } from './tagAudit'
import { namesTag, renamedSince, renamedDuring, undoOff, undoOffDuring, noUndoLater, ensureRenameTable } from './renameOnFlickr'
import { refreshAfterChange, onScanFinished, lastScanStartedAt } from './tagIndex'
import type { AuditCategory, TagEditPreview, TagEditProgress, TagEditState, LeftAlone, Leftovers, TagEditKind, QueuedEdit, TagEditQueue, TagEditWaiting, TagEditLast, TagEditStartReply, PhotoTagsForEdit, FlickrTokenData, NeighborTags } from '../shared/types'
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
    CREATE INDEX IF NOT EXISTS idx_tag_edit_row_photo ON tag_edit_row(photo_id);
    CREATE TABLE IF NOT EXISTS tag_edit_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created INTEGER NOT NULL,
      ask_json TEXT NOT NULL,
      state TEXT NOT NULL,
      photos INTEGER,
      run_id INTEGER,
      message TEXT NOT NULL DEFAULT ''
    );
    -- Tags someone else added that a run may take off, fixed when it was confirmed (#657). Its own table, so the run's from and to stay empty (an older
    -- FlickrFetch finds nothing to do) and it is never in a backup. The account is cleared once the run is finished: Undo needs only the words (Vera).
    CREATE TABLE IF NOT EXISTS tag_edit_theirs (
      run_id INTEGER NOT NULL,
      photo_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      author TEXT NOT NULL,
      PRIMARY KEY (run_id, photo_id, tag)
    ) WITHOUT ROWID;
  `)
  // Edits of a selection or of one photo's whole list (3.38)
  if (!(d.prepare('PRAGMA table_info(tag_edit_run)').all() as { name: string }[]).some(c => c.name === 'kind')) d.exec("ALTER TABLE tag_edit_run ADD COLUMN kind TEXT NOT NULL DEFAULT ''")
  // Whether a run goes only over the photos counted with an odd spelling (#740): kept with the run, so a Resume and an Undo know it too
  if (!(d.prepare('PRAGMA table_info(tag_edit_run)').all() as { name: string }[]).some(c => c.name === 'limited')) d.exec('ALTER TABLE tag_edit_run ADD COLUMN limited INTEGER NOT NULL DEFAULT 0')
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
  // The tags a photo is without in the middle of a change, kept apart from its status and note so nothing overwrites them (#730, Vera 3.41)
  if (!(d.prepare('PRAGMA table_info(tag_edit_row)').all() as { name: string }[]).some(c => c.name === 'missing')) d.exec("ALTER TABLE tag_edit_row ADD COLUMN missing TEXT NOT NULL DEFAULT ''")
  // Once for each database opened: a finished run's photos that were never reached are marked so (#518: Discard and Undo of a paused run left them "pending")
  if (repairedFor !== dbGeneration()) {
    repairedFor = dbGeneration()
    d.exec("UPDATE tag_edit_row SET status = 'dropped' WHERE status = 'pending' AND run_id IN (SELECT id FROM tag_edit_run WHERE state IN ('done', 'undone'))")
  }
  return d
}
let repairedFor = -1

const rowOf = (r: { photo_id: string; status: string; before_json: string | null; after_json: string | null; note: string }): EditRow => ({
  photoId: r.photo_id, status: r.status as EditRow['status'],
  before: r.before_json ? JSON.parse(r.before_json) as string[] : undefined,
  after: r.after_json ? JSON.parse(r.after_json) as string[] : undefined,
  note: r.note || undefined
})

export const dbStore: EditStore = {
  createRun(from, to, photoIds, kind = '', limited = false) {
    const d = db()
    const id = Number(d.prepare('INSERT INTO tag_edit_run (created, from_json, to_json, state, kind, limited) VALUES (?, ?, ?, ?, ?, ?)').run(Date.now(), JSON.stringify(from), JSON.stringify(to), 'paused', kind, limited ? 1 : 0).lastInsertRowid)
    const add = d.prepare("INSERT INTO tag_edit_row (run_id, photo_id, seq, status) VALUES (?, ?, ?, 'pending')")
    d.transaction(() => photoIds.forEach((p, i) => add.run(id, p, i)))()
    return id
  },
  getRun(runId) {
    const r = db().prepare('SELECT id, from_json, to_json, state, kind, limited FROM tag_edit_run WHERE id = ?').get(runId) as { id: number; from_json: string; to_json: string; state: string; kind: string; limited: number } | undefined
    return r ? { id: r.id, from: JSON.parse(r.from_json) as string[], to: JSON.parse(r.to_json) as string[], state: r.state as TagEditState, ...(r.kind ? { kind: r.kind as TagEditKind } : {}), ...(r.limited ? { limited: true } : {}) } : null
  },
  nextRow(runId) {
    const r = db().prepare("SELECT photo_id, status, before_json, after_json, note FROM tag_edit_row WHERE run_id = ? AND status IN ('pending', 'writing') ORDER BY seq LIMIT 1").get(runId) as Parameters<typeof rowOf>[0] | undefined
    return r ? rowOf(r) : null
  },
  saveRow(runId, row) {
    db().prepare('UPDATE tag_edit_row SET status = ?, before_json = ?, after_json = ?, note = ? WHERE run_id = ? AND photo_id = ?')
      .run(row.status, row.before ? JSON.stringify(row.before) : null, row.after ? JSON.stringify(row.after) : null, row.note ?? '', runId, row.photoId)
  },
  missing(runId, photoId) {
    const r = db().prepare('SELECT missing FROM tag_edit_row WHERE run_id = ? AND photo_id = ?').get(runId, photoId) as { missing: string } | undefined
    return r?.missing ? JSON.parse(r.missing) as Lost[] : []
  },
  setMissing(runId, photoId, list) {
    db().prepare('UPDATE tag_edit_row SET missing = ? WHERE run_id = ? AND photo_id = ?').run(list.length ? JSON.stringify(list) : '', runId, photoId)
  },
  undoRows(runId) {
    return (db().prepare("SELECT photo_id, status, before_json, after_json, note FROM tag_edit_row WHERE run_id = ? AND status IN ('changed', 'undofailed', 'unsure', 'writing') ORDER BY seq").all(runId) as Parameters<typeof rowOf>[0][]).map(rowOf)
  },
  counts(runId) {
    const rows = db().prepare('SELECT status, COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? GROUP BY status').all(runId) as { status: string; n: number }[]
    const n = (s: string): number => rows.find(r => r.status === s)?.n ?? 0
    const others = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note LIKE ?").get(runId, `${OTHERS_TAGS_NOTE}%`) as { n: number }).n
    const notCarried = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note = ?").get(runId, NOT_CARRIED_NOTE) as { n: number }).n
    // Photos left without a tag they had (#730): the tag is named wherever the edit is shown
    const lost = db().prepare("SELECT status, missing FROM tag_edit_row WHERE run_id = ? AND missing != ''").all(runId) as { status: string; missing: string }[]
    const clears = db().prepare("SELECT clear_state AS s, COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND clear_state != '' GROUP BY clear_state").all(runId) as { s: string; n: number }[]
    const c = (s: string): number => clears.find(r => r.s === s)?.n ?? 0
    const blocked = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND clear_state = 'adding' AND clear_note != ''").get(runId) as { n: number }).n
    const stuckIds = (db().prepare("SELECT photo_id FROM tag_edit_row WHERE run_id = ? AND clear_state = 'stuck' ORDER BY seq").all(runId) as { photo_id: string }[]).map(r => r.photo_id)
    const clearing = clears.length ? { total: clears.reduce((a, r) => a + r.n, 0), cleared: c('cleared'), left: c('left'), failed: c('failed'), midway: c('adding'), dropped: c('dropped'),
      ...(blocked ? { blocked } : {}), ...(stuckIds.length ? { stuck: stuckIds.length, stuckIds } : {}) } : undefined
    return { total: rows.reduce((a, r) => a + r.n, 0), changed: n('changed') + n('undofailed'), skipped: n('skipped'), tooMany: n('toomany'), failed: n('failed'), undone: n('undone'),
      undoFailed: n('undofailed'), unsure: n('unsure'), cutOff: n('writing'), notReached: n('dropped'), othersTags: others, notCarried, clearing, ...(lost.length ? { missing: lost.flatMap(r => (JSON.parse(r.missing) as Lost[]).map(l => l[0])), missingAs: { unsure: lost.filter(r => ['unsure', 'writing'].includes(r.status)).length, undoFailed: lost.filter(r => r.status === 'undofailed').length } } : {}) }
  },
  theirsOn(runId, photoId) {
    return db().prepare("SELECT tag, author FROM tag_edit_theirs WHERE run_id = ? AND photo_id = ? AND author != '' ORDER BY tag").all(runId, photoId) as { tag: string; author: string }[]
  },
  setState(runId, state, message) {
    db().prepare('UPDATE tag_edit_run SET state = ?, message = ?, touched = ? WHERE id = ?').run(state, message ?? '', Date.now(), runId)
    // A run that has finished (or been undone) never comes back to the photos it didn't reach, so they are not left "pending" (#518)
    if (state === 'done' || state === 'undone') {
      db().prepare("UPDATE tag_edit_row SET status = 'dropped' WHERE run_id = ? AND status = 'pending'").run(runId)
      db().prepare("UPDATE tag_edit_theirs SET author = '' WHERE run_id = ?").run(runId)
    }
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
/** The library-list names an edit of these tags looks under: their own forms, plus the tag Flickr actually filed each spelling under. Flickr often keeps a
 *  curly apostrophe or long dash inside the plain tag (Musee d’Orsay is a spelling of museedorsay: 62 such spellings in the owner's library), so the forms
 *  alone found no photos and Lookalike characters said "No photos need to change" (3.38 UAT). */
function libraryNames(tags: readonly string[]): string[] {
  const out = new Set(tags.flatMap(editNames))
  const q = db().prepare('SELECT DISTINCT n.name AS name FROM tag_raw r JOIN tag_names n ON n.id = r.tag_id WHERE r.raw = ?')
  for (const t of tags) for (const r of q.all(t) as { name: string }[]) out.add(r.name)
  return [...out]
}

function needsRespell(from: string[], to: string[]): boolean {
  // Only the same Flickr tag can be respelled. A lookalike character that made another tag moves the photos instead (3.36); one Flickr kept inside the
  // plain tag is a respelling of it, found from the tag the spelling is filed under (3.38 UAT)
  if (keepsAndAdds(from, to)) return false   // only adds: the tags it keeps stay as each photo has them (#698)
  const fromKey = new Set(from.map(keepCaseForm))
  const fromNames = new Set(libraryNames(from))
  const d = db()
  return to.some(t => {
    if (!fromKey.has(keepCaseForm(t)) && !libraryNames([t]).some(n => fromNames.has(n))) return false
    const names = listNames(t)
    const raws = (d.prepare(`SELECT r.raw AS raw FROM tag_raw r JOIN tag_names n ON n.id = r.tag_id WHERE n.name IN (${names.map(() => '?').join(',')})`).all(...names) as { raw: string }[]).map(r => r.raw)
    return respellNeeded(raws, t)
  })
}

/** The photos an edit of an oddly typed tag is limited to (#338): the ones counted with that spelling. Null when the row has not been counted, or is gone. */
function typedPhotos(oddTag: string | undefined, category?: AuditCategory): string[] | null { return oddTag ? oddPhotoIds(oddTag, category) : null }
// Only the checks that count spellings; anything else from the window is ignored (3.37 code review)
const oddCheck = countedCheck

/** The tags an edit puts on photos, as they're saved to Flickr (#485): straight marks, hyphens, one-piece accents, no hidden marks. */
export const straightTags = (to: readonly string[]): string[] => (Array.isArray(to) ? to : []).map(t => straightTag(String(t))).filter(t => t.trim() !== '')

/** The same, but a tag the edit keeps stays exactly as it's typed on the photos: straightening it would turn an add into a retyping (#698, Vera).
 *  Not in an edit limited to the oddly spelled photos, which is a retyping (#740). */
export const straightKept = (from: readonly string[], to: readonly string[], limited = false): string[] => (!limited && Array.isArray(from) && Array.isArray(to) && keepsAndAdds(from, to) ? to.flatMap(t => (from.includes(t) ? [t] : straightTags([t]))) : straightTags(to))

export function previewEdit(from: string[], to: string[], oddTag?: string, oddCategory?: AuditCategory): TagEditPreview {
  const typed = typedPhotos(oddTag, oddCategory)
  if (oddTag) return typed ? previewTyped(typed.length, oddSpellingsOf(oddTag, oddCategory), to) : { photos: 0, willChange: 0, alreadyHave: 0, needsCount: true }
  const names = libraryNames(from)
  const carrying = photosCarrying(names)
  return withOldForms(previewReplace(carrying.values(), from, to, needsRespell(from, to), names), carrying)
}

/** Only the photos picked in Select photos (#560): the ones among them the library list says carry the tag, and how many others with the tag keep it. */
export function previewOnPhotos(from: string[], photoIds: string[]): TagEditPreview {
  const names = libraryNames(from)
  const carrying = photosCarrying(names)
  const mine = new Map(photoIds.filter(id => carrying.has(id)).map(id => [id, carrying.get(id)!]))
  return { ...withOldForms(previewReplace(mine.values(), from, [], false, names), mine), selected: photoIds.length, others: carrying.size - mine.size }
}

// #616: when a photo's tags are written, Flickr remakes every tag's stored name in today's form. A tag that Flickr still keeps under an old name (an
// accented capital, or a Greek final ς, from before about 2008) and that is also on photos outside the edit then becomes two tags. Found from the
// library list, no Flickr calls; the preview names them so they can be changed on all their photos first. (None were left in the owner's library, 19 Dec.)
const OLD_FORM = /\p{Lu}|ς/u
/** Says beforehand that this edit can't be undone, while a change to one of its tags on Flickr may still be going on (Vera, 3.40 N1). */
export function withNoUndo(p: TagEditPreview, tags: readonly string[]): TagEditPreview {
  const shown = renamedDuring(db(), Date.now(), tags)
  return shown ? { ...p, noUndo: noUndoLater(shown) } : p
}
function withOldForms(p: TagEditPreview, photos: Map<string, string[]>): TagEditPreview {
  const onRun = new Map<string, number>()
  for (const names of photos.values()) for (const n of names) if (OLD_FORM.test(n)) onRun.set(n, (onRun.get(n) ?? 0) + 1)
  if (onRun.size === 0) return p
  const names = [...onRun.keys()]
  const rows = db().prepare(`SELECT name, COALESCE(display, name) AS display, photo_count FROM tag_names WHERE name IN (${names.map(() => '?').join(',')})`).all(...names) as { name: string; display: string; photo_count: number }[]
  const split = rows.filter(r => r.photo_count > (onRun.get(r.name) ?? 0)).map(r => r.display)
  return split.length ? { ...p, oldForms: split.slice(0, 8) } : p
}

// ── Photos picked in Select photos (#560) ──────────────────────────────────────
// The list comes from the window, so it is checked here: digits only, no repeats, not too long, and only your own photos (the library list). An
// empty or broken list is refused: it is never widened to every photo with the tag (Vera, 3.38).
export const MAX_SELECTED = 5000
export function cleanPhotoIds(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_SELECTED) return null
  if (!v.every(x => typeof x === 'string' && /^\d{1,20}$/.test(x))) return null
  return [...new Set(v as string[])]
}
function inLibrary(ids: string[]): string[] {
  const d = db()
  const out: string[] = []
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500)
    out.push(...(d.prepare(`SELECT photo_id FROM tag_indexed_photo WHERE photo_id IN (${part.map(() => '?').join(',')})`).all(...part) as { photo_id: string }[]).map(r => r.photo_id))
  }
  const have = new Set(out)
  return ids.filter(id => have.has(id))
}
/** The tags on the picked photos, most shared first, for "Remove a tag from N photos…" when the screen isn't filtered to one tag. */
/** The tags on the nearest photos taken just before and after this one, as a start for Add tags (#145, Clara F1b). Machine tags are left out. */
export function neighborTags(photoId: string): NeighborTags {
  const d = db()
  const me = d.prepare('SELECT date_taken AS t FROM photo_meta WHERE photo_id = ?').get(photoId) as { t: string | null } | undefined
  if (!me?.t) return { before: null, after: null }
  // Only photos that have tags count as neighbors: an untagged one next door is no help
  const pick = (op: '<' | '>'): string | null => (d.prepare(`SELECT pm.photo_id AS id FROM photo_meta pm WHERE pm.date_taken ${op} ? AND pm.photo_id <> ? AND pm.date_taken <> ''
    AND EXISTS (SELECT 1 FROM tag_photo tp WHERE tp.photo_id = pm.photo_id) ORDER BY pm.date_taken ${op === '<' ? 'DESC' : 'ASC'}, pm.photo_id LIMIT 1`).get(me.t, photoId) as { id: string } | undefined)?.id ?? null
  const side = (id: string | null): NeighborTags['before'] => {
    if (!id) return null
    const m = d.prepare('SELECT title, date_taken AS t FROM photo_meta WHERE photo_id = ?').get(id) as { title: string | null; t: string }
    const tags = (d.prepare('SELECT COALESCE(tn.display, tn.name) AS tag FROM tag_photo tp JOIN tag_names tn ON tn.id = tp.tag_id WHERE tp.photo_id = ? ORDER BY tn.photo_count DESC').all(id) as { tag: string }[])
      .map(r => r.tag).filter(t => !(t.includes(':') && t.includes('=')))
    return { photoId: id, title: m.title ?? '', taken: m.t, tags }
  }
  return { before: side(pick('<')), after: side(pick('>')) }
}

export function tagsOnPhotos(photoIds: string[]): { tag: string; photos: number }[] {
  const d = db()
  const counts = new Map<string, { tag: string; photos: number }>()
  for (let i = 0; i < photoIds.length; i += 500) {
    const part = photoIds.slice(i, i + 500)
    const rows = d.prepare(`SELECT tn.name AS name, COALESCE(tn.display, tn.name) AS display, COUNT(*) AS n FROM tag_photo tp JOIN tag_names tn ON tn.id = tp.tag_id
      WHERE tp.photo_id IN (${part.map(() => '?').join(',')}) GROUP BY tn.id`).all(...part) as { name: string; display: string; n: number }[]
    for (const r of rows) { const c = counts.get(r.name); if (c) c.photos += r.n; else counts.set(r.name, { tag: r.display, photos: r.n }) }
  }
  return [...counts.values()].sort((a, b) => b.photos - a.photos || a.tag.localeCompare(b.tag))   // every tag: the card's search has to be able to find them all (#747)
}

// ── What an edit is asked to do, worked out when its turn comes (#489) ─────────
export interface EditAsk { from: string[]; to: string[]; onlyPhotoId?: string; photoIds?: string[]; oddTag?: string; oddCategory?: AuditCategory; photo?: boolean; add?: boolean; theirs?: { by: string; items: [string, string][] } }   // add: put to[0] on photoIds (#412)
const kindOf = (a: EditAsk): TagEditKind => (a.theirs ? 'others' : a.add ? 'add' : a.photo ? 'photo' : a.photoIds ? 'selected' : '')
/** The photos an edit goes over, from the library list as it is now (a waiting edit sees what the edits before it changed). */
const NO_PHOTOS = 'No photos have that tag in your library list.'
export const ALL_HAVE = 'Every photo with this tag already has the new one, so there’s nothing to change.'
export function photosFor(a: EditAsk): { ids: string[] } | { message: string } {
  // Someone else's tags: only the photos on the fixed list that are still in your library list; never widened (Vera, 3.41 rules 3 and 4)
  if (a.theirs) { const ids = inLibrary([...new Set(a.theirs.items.map(i => i[0]))]); return ids.length ? { ids } : { message: 'None of these photos are in your library list now, so nothing was changed.' } }
  if (a.photo || a.onlyPhotoId) return a.onlyPhotoId ? { ids: [a.onlyPhotoId] } : { message: 'No photo was given. Nothing was changed.' }   // one photo: the run reads its real tags first
  // Add tag: the photos picked, still in your library list; never widened to anything else (Vera, 3.39 W1). Each one is read before the tag goes on.
  if (a.add) { const ids = a.photoIds ? inLibrary(a.photoIds) : []; return ids.length ? { ids } : { message: 'None of these photos are in your library list now, so nothing was changed.' } }
  if (a.photoIds) {
    const carrying = photosCarrying(libraryNames(a.from))
    const ids = a.photoIds.filter(id => carrying.has(id))
    return ids.length ? { ids } : { message: `None of the photos you picked have the tag ${a.from.join(', ')} in your library list, so nothing was changed.` }
  }
  const typed = typedPhotos(a.oddTag, a.oddCategory)
  if (a.oddTag && !typed) return { message: NOT_COUNTED }   // never widen a limited edit to the whole tag
  const carrying = typed ? null : photosCarrying(libraryNames(a.from))
  let ids = typed ?? [...carrying!.keys()]
  if (ids.length === 0) return { message: NO_PHOTOS }
  // An edit that only adds goes over the photos that lack one of its tags, not every photo with the kept one (#698)
  if (carrying && keepsAndAdds(a.from, a.to)) {
    const want = a.to.filter(t => !a.from.includes(t)).map(cleanTag)
    ids = ids.filter(id => { const has = new Set(carrying.get(id)); return !want.every(t => has.has(t)) || !a.from.every(f => editNames(f).some(n => has.has(n))) })
    if (ids.length === 0) return { message: ALL_HAVE }
  }
  const tooBig = typed ? null : respellTooBig(needsRespell(a.from, a.to), ids.length, alsoAdds(a.from, a.to))   // the card checks this too; the engine does not rely on it
  return tooBig ? { message: tooBig } : { ids }
}

/** Makes the run for an ask, with its fixed list when it takes off someone else's tags. */
export function makeRun(a: EditAsk, ids: string[]): number {
  const runId = dbStore.createRun(a.from, a.to, ids, kindOf(a), !!a.oddTag)
  if (a.theirs) {
    const by = a.theirs.by, items = a.theirs.items, mine = new Set(ids)
    const d = db(), add = d.prepare('INSERT OR IGNORE INTO tag_edit_theirs (run_id, photo_id, tag, author) VALUES (?, ?, ?, ?)')
    d.transaction(() => { for (const [photo, tag] of items) if (mine.has(photo)) add.run(runId, photo, tag, by) })()
  }
  return runId
}
/** The words a run of someone else's tags takes off, for its name. */
const theirWords = (runId: number): string[] => { try { return (db().prepare('SELECT tag, COUNT(*) AS n FROM tag_edit_theirs WHERE run_id = ? GROUP BY tag ORDER BY n DESC, tag').all(runId) as { tag: string }[]).map(r => r.tag) } catch { return [] } }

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
export async function pauseTagEditForSignOut(message = SIGNED_OUT_MESSAGE, waitMs = SIGN_OUT_WAIT_MS, undoMessage = message): Promise<void> {
  const going = current
  if (!going) return
  try {
    const was = dbStore.getRun(going.runId)?.state ?? ''
    if (!['running', 'undoing'].includes(was)) return
    going.editor.pause()
    await Promise.race([going.ended, new Promise<void>(r => setTimeout(r, waitMs))])
    const state = dbStore.getRun(going.runId)?.state
    const next = state === 'running' || state === 'paused' ? 'paused' : state === 'undoing' || state === 'stopped' ? 'stopped' : state ?? 'paused'
    dbStore.setState(going.runId, next, was === 'undoing' ? undoMessage : message)   // an Undo that stopped is carried on with Undo this edit, not Resume
  } catch (err) {
    logError('Could not pause the tag edit', err)
  } finally {
    current = null
  }
}

export const NOT_YOURS_NOTE = 'This photo belongs to someone else, so it was left alone.'
// The spellings a photo has after a change, kept for the counted lists (#704). Only a help for them: it never gets in an edit's way
function keepSpellings(photoId: string, raws: readonly string[], fits?: { from: number; to: number }): void {
  try { rememberSpellings(db(), photoId, raws, fits) } catch { /* the photo is read again by a count */ }
}
const flickrSide: EditFlickr = {
  async getTags(photoId) {
    let token
    try { token = requireEditing() } catch (err) { throw new StopEdit(err instanceof Error ? err.message : 'Editing is off.') }
    const { tags, owner, lastUpdate } = await getTagsAndOwnerForEdit(photoId, token)
    const me = ownerNsid()
    if (!owner || !me || owner !== me) throw new Error(NOT_YOURS_NOTE)   // never written to unless it is certainly yours (Vera, 3.38 W5); counted as couldn't be changed
    keepSpellings(photoId, tags.map(t => t.raw), lastUpdate ? { from: lastUpdate, to: lastUpdate } : undefined)
    return tags
  },
  async setTags(photoId, tags) {
    const started = Date.now()
    await setPhotoTags(photoId, tags, editToken())
    keepSpellings(photoId, tags, savedAround(started, Date.now()))
  },
  async addTags(photoId, tags) {
    try { await addPhotoTags(photoId, tags, editToken()) } catch (err) { throw err instanceof Error && err.message === TAG_LIMIT_MESSAGE ? new TagLimitError(err.message) : err }
  },
  async removeTag(_photoId, tagId) {
    return removePhotoTag(tagId, editToken())
  }
}
function editToken(): FlickrTokenData {
  try { return requireEditing() } catch (err) { throw new StopEdit(err instanceof Error ? err.message : 'Editing is off.') }
}

// When a run (or an Undo) finishes having changed photos, the library's tag list is updated from Flickr by itself, once for each set of changes, so Health Check and the Tags
// screen show the change without anyone pressing Update now. It reads only the photos changed since the last update (the ones just edited) and runs quietly.
// A moment first, because Flickr is slow to list a photo it has just changed (2 s; 5 s was slower than it needed to be). Albums are not read: an edit changes none. If an update is already running, another follows it; if none can be made, nothing happens.
const UPDATE_DELAY_MS = 2000
const updateAsked = new Set<string>()
function updateListAfter(p: TagEditProgress, getWindow: () => BrowserWindow | null): void {
  if (!needsListUpdate(p)) return
  updatingAfter.add(p.runId)
  const key = listUpdateKey(p)
  if (updateAsked.has(key)) return
  updateAsked.add(key)
  updateListSoon(getWindow)
}

// The next queued edit works out its photos from the library list, so after an edit that changed photos it waits for that update to finish: an edit
// that builds on the one before (Pairis → Paris, then Paris → Paris, France) then finds every photo (owner, 3.38 UAT). Each update reads only the photos
// just changed. If the update can't run or fails, the queue goes on after UPDATE_WAIT_MAX_MS anyway.
const UPDATE_WAIT_MAX_MS = 90_000
const updatingAfter = new Set<number>()   // runs that asked for an update
let waitingForUpdate: { since: number; timer: ReturnType<typeof setTimeout> } | null = null
function startNextAfter(runId: number, getWindow: () => BrowserWindow | null): void {
  const asked = updatingAfter.delete(runId)
  if (!asked || waitingCount() === 0) { setTimeout(() => startNext(getWindow), PACE_MS); return }
  if (waitingForUpdate) clearTimeout(waitingForUpdate.timer)
  waitingForUpdate = { since: Date.now(), timer: setTimeout(() => { waitingForUpdate = null; startNext(getWindow) }, UPDATE_WAIT_MAX_MS) }
}
function updateFinished(getWindow: () => BrowserWindow | null): void {
  if (!waitingForUpdate || lastScanStartedAt() < waitingForUpdate.since) return   // an update that began before the edit ended doesn't count
  clearTimeout(waitingForUpdate.timer)
  waitingForUpdate = null
  setTimeout(() => startNext(getWindow), PACE_MS)
}
function updateListSoon(getWindow: () => BrowserWindow | null): void {
  setTimeout(() => refreshAfterChange(getWindow), UPDATE_DELAY_MS)
}

/** The edit's name for its progress updates, worked out once per run (a photo run's title is read from the library list). */
// Keyed by the database too: each account's library numbers its runs from 1, so a run id alone could name another account's edit (3.38 code review)
const runLabels = new Map<string, string>()
export function runLabel(p: { runId: number; from?: string[]; to?: string[]; kind?: TagEditProgress['kind'] }): string {
  const key = `${dbGeneration()}:${p.runId}`
  const known = runLabels.get(key)
  if (known !== undefined) return known
  const label = editLabel({ from: p.from ?? [], to: p.to ?? [], kind: p.kind, title: p.kind === 'photo' ? runPhotoTitle(p.runId) : undefined, words: p.kind === 'others' ? theirWords(p.runId) : undefined })
  if (runLabels.size > 50) runLabels.clear()
  runLabels.set(key, label)
  return label
}

function editorFor(getWindow: () => BrowserWindow | null): TagEditor {
  return new TagEditor(storeForThisAccount(), flickrSide, {
    ownerNsid: ownerNsid() ?? '',
    paceMs: PACE_MS,
    onProgress: p => {
      // Each photo's update carries the edit's name too, so the pill and the progress screen say what is running (3.38 UAT)
      getWindow()?.webContents.send('tagEdit:progress', { ...p, waiting: waitingCount(), dropped: droppedCount(), label: runLabel(p) })
      updateListAfter(p, getWindow)
    }
  })
}

/** How the newest edit (or the one going now) stands; or, given its number, one edit. */
export function latestProgress(only?: number): TagEditProgress | null {
  const d = db()
  // The run going now, if there is one (an Undo of the last edit can be older than a later run that changed nothing, #500); otherwise the newest
  const going = current && ['running', 'undoing'].includes(dbStore.getRun(current.runId)?.state ?? '') ? current.runId : null
  const run = ((only ?? going) !== null ? d.prepare('SELECT id, message, seen FROM tag_edit_run WHERE id = ?').get(only ?? going) : d.prepare('SELECT id, message, seen FROM tag_edit_run ORDER BY id DESC LIMIT 1').get()) as { id: number; message: string; seen: number } | undefined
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
  return { runId: run.id, state: info.state, message: run.message, unseen, ...c, done: c.changed + c.skipped + c.tooMany + c.failed + (c.unsure ?? 0), removing: info.to.length === 0, from: info.from, to: info.to,
    ...(info.kind ? { kind: info.kind } : {}), waiting: waitingCount(), dropped: droppedCount(), ...(!isBusy() && waitingCount() > 0 && longEditGoing('titles') ? { titlesFirst: true } : {}), nextSoon: !!waitingForUpdate && waitingCount() > 0,
    label: editLabel({ from: info.from, to: info.to, kind: info.kind, title: info.kind === 'photo' ? runPhotoTitle(run.id) : undefined, words: info.kind === 'others' ? theirWords(run.id) : undefined }) }
}

type Reply = { ok: true; runId: number } | { ok: false; message: string }

/** Finish here (#389): keeps what a paused or stopped run has changed and gives up on the rest, so it no longer stands in the way of other edits.
 *  Not while a photo may have a tag added by clearing: that one is finished first, unless a Resume has already failed to take the tag off. */
export function finishRunHere(runId: number): { ok: true; runId: number } | { ok: false; message: string } {
  const info = dbStore.getRun(runId)
  if (!info || !['paused', 'stopped'].includes(info.state)) return { ok: false, message: 'This edit has already finished or is running again. Close this and open it again to see where it is.' }
  const c = dbStore.counts(runId)
  const blocked = c.clearing?.blocked ?? 0
  if ((c.clearing?.midway ?? 0) > blocked) return { ok: false, message: 'One photo may still have the added tag. Choose Resume to take it off first.' }
  const d = db()
  // A photo stopped partway through a one-tag-at-a-time change may have lost a tag for the moment: Resume finishes it first (Vera W3)
  const halfway = (d.prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND status = 'writing' AND note = ?").get(runId, PER_TAG_NOTE) as { n: number }).n
  if (halfway > 0) return { ok: false, message: 'One photo is partway through its change. Press Resume to finish it, then press Finish here.' }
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
  if (!run || run.kind === 'others' || run.to.length > 0 || run.state !== 'done') return { missing: 0, picks: [] }
  const missing = notCarriedIds(runId)
  if (missing.length === 0) return { missing: 0, picks: [] }
  const token = loadToken()
  if (!token) throw new Error('Not signed in.')
  const picks = await findLeftovers(run.from, missing, (tag, wanted) => ownPhotoIdsWithTag(tag, wanted, token))
  return { missing: missing.length, picks, cannotSearch: picks.length === 0 && !run.from.every(canSearchFor) }
}

/** Sets a run going in the background: forward (new, resumed, or clearing leftovers), or putting photos back. When it finishes, the next waiting edit starts. */
function goOn(runId: number, getWindow: () => BrowserWindow | null, way: 'run' | 'undo' = 'run'): void {
  const editor = editorFor(getWindow)
  const opened = dbGeneration()
  const ended = (way === 'run' ? editor.run(runId) : editor.undo(runId)).catch(err => {
    logError(way === 'run' ? 'Tag edit stopped' : 'Undo stopped', err)
    if (dbGeneration() === opened) dbStore.setState(runId, way === 'run' ? 'paused' : 'stopped', way === 'run' ? 'The edit stopped partway. Press Resume to carry on.' : 'Undo stopped partway. Press Undo this edit to finish putting photos back.')
  }).catch(err => logError('Could not note that the edit stopped', err))
  current = { editor, runId, ended }
  void ended.then(() => {
    if (dbGeneration() !== opened) return
    const run = dbStore.getRun(runId)
    if (run && shownInViewer(runId, run)) markSeen(runId)   // the viewer shows its own result, so the Edit tag card doesn't open on it
    if (run?.state === 'done' || run?.state === 'undone') startNextAfter(runId, getWindow)   // a Stop, a pause or a failure holds the line
  }).catch(err => logError('Could not start the next tag edit', err))
}

/** Whether the photo's page has already said how an edit ended: a saved tag list, or a removal (or its Put back) that worked. Undo of a saved list runs from
 *  the Edit tag card, which may be closed by then, so the top bar says that one (code review, 3.41). */
export const shownInViewer = (runId: number, run: { kind?: string; state: TagEditState }): boolean => (run.kind === 'photo' ? run.state === 'done' : run.kind === 'others' && ['done', 'undone'].includes(run.state) && othersWorked(runId, run.state))
/** Whether a removal (or its Put back) did what was asked. One that didn't isn't marked seen: the photo it was on may be closed by now, so the top bar says it (Clara, 3.41). */
export const othersWorked = (runId: number, state: TagEditState): boolean => { const c = dbStore.counts(runId); return (state === 'undone' ? c.undone : c.changed) === c.total }

// ── Waiting edits (#489) ───────────────────────────────────────────────────────
// Kept in the account's own database, so quitting keeps them and signing out can't run them against another library. Each is worked out when its
// turn comes. The main process starts each one, only when editing is on, nothing else is writing tags, and the edit before it finished: a Stop, a
// pause, a failure or a sign-out holds them (Vera, 3.38).
const waitingCount = (): number => { try { return (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_queue WHERE state = 'waiting'").get() as { n: number }).n } catch { return 0 } }
const droppedCount = (): number => { try { return (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_queue WHERE state = 'dropped'").get() as { n: number }).n } catch { return 0 } }
/** A photo's title from the library list, so a queued or last viewer save says which photo (Clara, 3.38 queue review). */
function photoTitle(id: string | undefined): string | undefined {
  if (!id) return undefined
  try { return (db().prepare('SELECT title FROM photo_meta WHERE photo_id = ?').get(id) as { title: string } | undefined)?.title ?? '' } catch { return undefined }
}
const runPhotoTitle = (runId: number): string | undefined => {
  try { return photoTitle((db().prepare('SELECT photo_id FROM tag_edit_row WHERE run_id = ? LIMIT 1').get(runId) as { photo_id: string } | undefined)?.photo_id) } catch { return undefined }
}
/** Two asks that would do the same thing: the same tags, the same photos (Clara, 3.38: a fix queued twice later looked like a failure). */
const sameAsk = (a: EditAsk, b: EditAsk): boolean => JSON.stringify([a.from, a.to, a.onlyPhotoId ?? '', a.photoIds ?? [], a.oddTag ?? '', a.photo ?? false, a.theirs ?? null]) === JSON.stringify([b.from, b.to, b.onlyPhotoId ?? '', b.photoIds ?? [], b.oddTag ?? '', b.photo ?? false, b.theirs ?? null])
/** What's running and queued, for the quit check (Clara, 3.38): null when no tag edit is running. undoing: an Undo is putting tags back. */
export function tagEditRunning(): { done: number; total: number; queued: number; undoing: boolean } | null {
  try {
    if (!isBusy() || !current) return null
    const c = dbStore.counts(current.runId)
    const undoing = dbStore.getRun(current.runId)?.state === 'undoing'
    return undoing
      ? { done: c.undone, total: c.undone + toPutBack({ ...c, runId: current.runId, state: 'undoing', message: '', done: 0 }), queued: waitingCount(), undoing }
      : { done: c.changed + c.skipped + c.tooMany + c.failed + (c.unsure ?? 0), total: c.total, queued: waitingCount(), undoing }
  } catch { return null }
}
/** Quitting: the photo in hand is finished, then the edit pauses, so no photo is left halfway (Vera, 3.38 release pass). Waits at most 15 seconds. */
export const QUIT_PAUSED_MESSAGE = 'Paused when FlickrFetch quit. Press Resume to continue.'
/** Quitting while an Undo puts tags back: there's no Resume for an Undo, so the way on is named (3.39 code review). */
export const QUIT_UNDO_MESSAGE = 'Undo stopped partway when FlickrFetch quit. Some photos have their old tags back and some don’t. Press Undo this edit to finish putting them back, or Finish here to leave them as they are now.'
export const pauseTagEditForQuit = (): Promise<void> => pauseTagEditForSignOut(QUIT_PAUSED_MESSAGE, 15_000, QUIT_UNDO_MESSAGE)
/** The latest run is paused or stopped, so nothing new starts until it is resumed, finished here or discarded. */
const held = (): boolean => ['paused', 'stopped'].includes(latestProgress()?.state ?? '')
function addToQueue(a: EditAsk, photos: number): number {
  return Number(db().prepare("INSERT INTO tag_edit_queue (created, ask_json, state, photos) VALUES (?, ?, 'waiting', ?)").run(Date.now(), JSON.stringify(a), photos).lastInsertRowid)
}
function startNext(getWindow: () => BrowserWindow | null): void {
  try {
    if (isBusy() || held() || waitingForUpdate) return   // waiting for the library update after the edit before it
    try { requireEditing() } catch { return }
    const titles = longEditGoing('titles')
    const d = db()
    for (;;) {
      const item = d.prepare("SELECT id, ask_json FROM tag_edit_queue WHERE state = 'waiting' ORDER BY id LIMIT 1").get() as { id: number; ask_json: string } | undefined
      if (!item) return
      const a = JSON.parse(item.ask_json) as EditAsk
      const found = photosFor(a)
      if ('message' in found) {
        // Nothing left to change because an earlier edit took care of it: that's done, not a failure, so it leaves the list quietly (Clara, 3.38)
        d.prepare("UPDATE tag_edit_queue SET state = ?, message = ? WHERE id = ?").run(found.message === NO_PHOTOS || found.message === ALL_HAVE ? 'removed' : 'dropped', found.message, item.id)
        if (a.theirs) forgetWho(item.id, a)
        continue
      }
      if (titles && found.ids.length > 1) return   // one long edit at a time: it starts when the titles are done or paused (Vera, 3.42)
      const runId = makeRun(a, found.ids)
      d.prepare("UPDATE tag_edit_queue SET state = 'started', run_id = ? WHERE id = ?").run(runId, item.id)
      if (a.theirs) forgetWho(item.id, a)
      goOn(runId, getWindow)
      return
    }
  } catch (err) {
    logError('Could not start the next tag edit', err)
  } finally {
    try { const p = latestProgress(); if (p) getWindow()?.webContents.send('tagEdit:progress', p) } catch { /* no database open */ }
  }
}
export function tagEditQueue(): TagEditQueue {
  const rows = db().prepare("SELECT id, ask_json, state, photos, message FROM tag_edit_queue WHERE state IN ('waiting', 'dropped') ORDER BY id").all() as { id: number; ask_json: string; state: string; photos: number | null; message: string }[]
  const item = (r: (typeof rows)[number]): TagEditWaiting => {
    const a = JSON.parse(r.ask_json) as EditAsk
    return { id: r.id, label: editLabel({ ...a, kind: kindOf(a), title: a.photo ? photoTitle(a.onlyPhotoId) : undefined, words: a.theirs ? [...new Set(a.theirs.items.map(i => i[1]))] : undefined }), from: a.from, to: a.to, kind: kindOf(a), photos: r.photos, ...(r.message ? { message: r.message } : {}), ...(a.oddTag ? { limited: true } : {}) }
  }
  return { waiting: rows.filter(r => r.state === 'waiting').map(item), dropped: rows.filter(r => r.state === 'dropped').map(item) }
}
/** What became of one queued edit, so the photo's page can show its result (Clara, 3.41). */
export function queuedEdit(id: number): QueuedEdit | null {
  const r = db().prepare('SELECT state, run_id, message FROM tag_edit_queue WHERE id = ?').get(id) as { state: QueuedEdit['state']; run_id: number | null; message: string | null } | undefined
  return r ? { state: r.state, message: r.message ?? '', progress: r.run_id ? latestProgress(r.run_id) : null } : null
}
/** Takes a waiting edit off the list (it changes nothing), or lets go of one that couldn't start. */
const unqueue = (id: number): void => {
  const r = db().prepare('SELECT ask_json FROM tag_edit_queue WHERE id = ?').get(id) as { ask_json: string } | undefined
  if (db().prepare("UPDATE tag_edit_queue SET state = 'removed' WHERE id = ? AND state IN ('waiting', 'dropped')").run(id).changes === 0 || !r) return
  const a = JSON.parse(r.ask_json) as EditAsk
  if (a.theirs) forgetWho(id, a)
}
/** A queue row is kept for good, so the other member's account comes out of it once it has started or been removed (Vera, 3.41 H2). */
function forgetWho(queueId: number, a: EditAsk): void {
  if (a.theirs) db().prepare('UPDATE tag_edit_queue SET ask_json = ? WHERE id = ?').run(JSON.stringify({ ...a, theirs: { ...a.theirs, by: '' } }), queueId)
}

// ── Undo of the last edit after the card is closed (#500) ──────────────────────
const CARRIES = "('changed', 'unsure', 'writing', 'undofailed')"
/** Whether an edit made after this one changed any of the same photos. Undo works tag by tag, so undoing an older edit under a newer one would leave
 *  a mix of both (Vera, 3.38): only an edit nothing later has touched can be undone. */
export function laterTouched(runId: number): boolean {
  if (dbStore.getRun(runId)?.kind === 'others') return false   // Put back as my tags only adds words the photo doesn't have, after reading it (Vera, 3.41)
  return !!db().prepare(`SELECT 1 FROM tag_edit_row a JOIN tag_edit_row b ON b.photo_id = a.photo_id AND b.run_id > a.run_id
    WHERE a.run_id = ? AND a.status IN ${CARRIES} AND b.status IN ('changed', 'unsure', 'writing', 'undofailed', 'undone') LIMIT 1`).get(runId)
}
export const LATER_TOUCHED = 'A later edit changed some of the same photos, so this one can’t be undone cleanly. Nothing was changed. Undo the later edit first, or change these tags with Edit in FlickrFetch….'
/** Why a finished edit can't be undone because of a rename on Flickr since it began (#660, Vera W2), or ''. A paused or half-undone one can still be
 *  finished: the rename isn't offered for a tag such an edit names. */
export function undoOffFor(runId: number): string {
  if (dbStore.getRun(runId)?.kind === 'others') return ''   // it only adds: nothing a rename did is undone (Vera, 3.41)
  const r = db().prepare('SELECT created, state, from_json, to_json FROM tag_edit_run WHERE id = ?').get(runId) as { created: number; state: string; from_json: string; to_json: string } | undefined
  if (!r) return ''
  const shown = ['done', 'undone'].includes(r.state) ? renamedSince(db(), r.created) : null
  if (shown) return undoOff(shown)
  const during = renamedDuring(db(), r.created, [...JSON.parse(r.from_json) as string[], ...JSON.parse(r.to_json) as string[]])
  return during ? undoOffDuring(during) : ''
}
/** Why a tag can't be renamed on Flickr right now: an edit that names it is running, paused or queued (Vera W2.1). '' when nothing is in the way. */
export function editInWay(name: string): string {
  const p = latestProgress()
  if (p && ['running', 'undoing', 'paused', 'stopped'].includes(p.state) && namesTag([...(p.from ?? []), ...(p.to ?? []), ...(p.kind === 'others' ? theirWords(p.runId) : [])], name)) {
    return p.state === 'running' || p.state === 'undoing' ? 'An edit with this tag is running. Wait for it to finish first.' : 'An edit with this tag is paused. Resume it and let it finish first.'
  }
  const queued = db().prepare("SELECT ask_json FROM tag_edit_queue WHERE state = 'waiting'").all() as { ask_json: string }[]
  return queued.some(q => { const a = JSON.parse(q.ask_json) as EditAsk; return namesTag([...a.from, ...a.to, ...(a.theirs?.items.map(i => i[1]) ?? [])], name) }) ? 'An edit with this tag is in the queue. Wait for it to finish first, or remove it from the queue.' : ''
}
/** The newest edit that changed photos, while it can still be undone: finished, not undone, and nothing after it touched the same photos. */
export function lastEdit(): TagEditLast | null {
  const r = db().prepare(`SELECT u.id AS id, u.state AS state, COALESCE(u.touched, u.created) AS at FROM tag_edit_run u
    WHERE EXISTS (SELECT 1 FROM tag_edit_row r WHERE r.run_id = u.id AND r.status IN ('changed', 'unsure', 'writing', 'undofailed', 'undone')) ORDER BY u.id DESC LIMIT 1`).get() as { id: number; state: string; at: number } | undefined
  if (!r || r.state !== 'done') return null
  const run = dbStore.getRun(r.id)
  const c = dbStore.counts(r.id)
  const n = toPutBack({ ...c, runId: r.id, state: 'done', message: '', done: 0 })
  if (!run || n === 0 || laterTouched(r.id)) return null
  const off = undoOffFor(r.id)
  return { runId: r.id, label: editLabel({ ...run, title: run.kind === 'photo' ? runPhotoTitle(r.id) : undefined, words: run.kind === 'others' ? theirWords(r.id) : undefined }), changed: n, at: r.at, kind: run.kind ?? '', ...(off ? { undoOff: off } : {}) }
}

// ── One photo's whole tag list, from the viewer (#559) ─────────────────────────
const PHOTO_ID = /^\d{1,20}$/
const stringList = (v: unknown, max = 200): string[] | null => (Array.isArray(v) && v.length <= max && v.every(x => typeof x === 'string' && x.length <= 300) ? v as string[] : null)
export const CHANGED_SINCE = 'This photo’s tags changed on Flickr since you opened it. Nothing was changed. Close this and open it again to see them as they are now.'
/** The photo's tags as Flickr has them now, read with the editing sign-in. */
async function photoTagsNow(photoId: string): Promise<PhotoTagsForEdit & { all?: string[] }> {
  if (!PHOTO_ID.test(photoId)) return { ok: false, message: "Couldn't read this photo. Close this and try again." }
  let token
  try { token = requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
  let got
  try { got = await getTagsAndOwnerForEdit(photoId, token) } catch (err) { return { ok: false, message: err instanceof StopEdit ? err.message : "Couldn't read this photo's tags from Flickr. Check your internet connection, then try again." } }
  const me = ownerNsid()
  if (!got.owner || !me || got.owner !== me) return { ok: false, message: 'This photo belongs to someone else, so its tags can’t be changed here.' }   // fail closed (Vera W5, W9)
  const others = got.tags.filter(t => !t.machine && t.author !== me).map(t => t.raw)
  return { ok: true, tags: got.tags.filter(t => !t.machine && !others.includes(t.raw)).map(t => t.raw), machine: got.tags.filter(t => t.machine).length, others, all: got.tags.map(t => t.raw) }
}
const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000')
/** Works out a viewer save: what was taken off and put on, checked against the photo as it is now. */
async function photoSave(photoId: string, shown: string[], wanted: string[]): Promise<{ ask: EditAsk } | { message: string }> {
  const now = await photoTagsNow(photoId)
  if (!now.ok) return { message: now.message }
  if (!sameSet(now.tags, shown)) return { message: CHANGED_SINCE }
  // Only the tags you typed are straightened: one already on the photo stays as Flickr has it, or a save would rewrite a long dash in a place's own name
  // and split its photos between two tags (smoke test 3.38)
  const want = (Array.isArray(wanted) ? wanted : []).map(t => String(t)).flatMap(t => (shown.includes(t) ? [t] : straightTags([t])))
  const remove = shown.filter(t => !want.includes(t))
  const add = want.filter(t => !shown.includes(t))
  if (remove.length === 0 && add.length === 0) return { message: 'No changes yet.' }
  const quoted = quotedTags(add)
  if (quoted.length) return { message: `Flickr can't take a tag with a straight double quote (") in it: ${quoted.join(', ')}. Remove the quote mark to save.` }
  const next = applyPhotoEdit(now.all ?? now.tags, remove, add)
  if (next.overLimit) { const over = next.next.length - MAX_TAGS_PER_PHOTO; return { message: `Flickr allows up to 75 tags on a photo. This list would have ${next.next.length}. Remove ${over} to save.` } }
  return { ask: { from: remove, to: add, onlyPhotoId: photoId, photo: true } }
}

/** The one photo and word of a removal, checked: a real photo number, a whole word, no machine tag, and none with a straight double quote, since that
 *  couldn't be put back. One tag on one photo is all the screen ever asks for, so that is all this takes (Vera, 3.41 rules 2, 3 and 8). */
export function theirItem(photoId: unknown, tag: unknown): [string, string] | null {
  if (typeof photoId !== 'string' || !PHOTO_ID.test(photoId) || typeof tag !== 'string' || !tag.trim() || tag.length > 300) return null
  return tag.includes('"') || (tag.includes(':') && tag.includes('=')) ? null : [photoId, tag]
}

export const RUNNING_SAME = 'This edit is running now. There’s nothing more to do here.'
const NOT_IN_LIST = 'This photo isn’t in your library list yet, so nothing was changed. On the Tags screen, press the Library button and choose Update now, then try again.'
const PAUSED_MESSAGE = 'An earlier tag edit is paused. Nothing was changed. To resume or undo it, press Tag edit paused at the top of the main window.'
/** Starts an edit now, or, asked to, puts it on the waiting list when another edit is running, paused or already waiting (#489). */
function startOrQueue(a: EditAsk, queue: boolean, getWindow: () => BrowserWindow | null): TagEditStartReply {
  try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
  const waiting = waitingCount()
  const busy = isBusy(), paused = held()
  const behind = paused ? { heldBy: 'paused' as const } : !busy && longEditGoing('titles') ? { heldBy: 'titles' as const } : {}
  if (busy || paused || waiting > 0) {
    if (!queue) return { ok: false, message: busy || waiting > 0 ? BUSY_MESSAGE : PAUSED_MESSAGE }
    // The same whole-tag edit that's running or paused right now isn't queued behind itself (#663)
    const now = current ? dbStore.getRun(current.runId) : null
    const sameList = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && x.every((t, i) => t === y[i])
    if (now && (busy || paused) && !now.kind && kindOf(a) === '' && !a.onlyPhotoId && !a.oddTag && sameList(now.from, a.from) && sameList(now.to, a.to)) return { ok: false, message: RUNNING_SAME }
    const twin = (db().prepare("SELECT id, ask_json FROM tag_edit_queue WHERE state = 'waiting' ORDER BY id").all() as { id: number; ask_json: string }[]).find(r => sameAsk(JSON.parse(r.ask_json) as EditAsk, a))
    if (twin) return { ok: true, queued: twin.id, ahead: waiting, already: true, ...behind }
    const found = photosFor(a)   // checked now too, so a mistake shows while the card is open; worked out again when its turn comes
    if ('message' in found) return { ok: false, message: found.message }
    const id = addToQueue(a, found.ids.length)
    try { const p = latestProgress(); if (p) getWindow()?.webContents.send('tagEdit:progress', p) } catch { /* no database open */ }
    return { ok: true, queued: id, ahead: waiting + (busy || paused ? 1 : 0), ...behind }
  }
  const found = photosFor(a)
  if ('message' in found) return { ok: false, message: found.message }
  // Many titles are being fixed: an edit of one photo goes ahead, a longer one waits its turn (Vera, 3.42 rule 22)
  if (found.ids.length > 1 && longEditGoing('titles')) {
    if (!queue) return { ok: false, message: TITLES_BUSY }
    const id = addToQueue(a, found.ids.length)
    try { const p = latestProgress(); if (p) getWindow()?.webContents.send('tagEdit:progress', p) } catch { /* no database open */ }
    return { ok: true, queued: id, ahead: 0, heldBy: 'titles' }
  }
  const runId = makeRun(a, found.ids)
  goOn(runId, getWindow)
  return { ok: true, runId }
}
export const TITLES_BUSY = 'Your tags weren\'t changed, because titles are being fixed. Wait for that to finish, or pause it, then try again.'
/** Whether a paused or finished run would go over more than one photo, which waits while many titles are being fixed. */
const titlesFirst = (runId: number): boolean => longEditGoing('titles') && dbStore.counts(runId).total > 1

// Said when a start, Resume or Undo meets another edit that is running (3.30 copy review)
export const BUSY_MESSAGE = 'Another tag edit is still running. Nothing was changed. Wait for it to finish, then try again.'

export function registerTagEditIpc(getWindow: () => BrowserWindow | null): void {
  onScanFinished(() => updateFinished(getWindow))
  registerLongEdit('tags', () => isBusy(), () => setTimeout(() => startNext(getWindow), PACE_MS))   // a queued edit that waited for titles goes on
  holdCounting(() => (isBusy() ? 'edit' : ''))   // both read from Flickr, and the edit goes first (#704)
  // What's put on Flickr is saved straight (#485, 3.36): the preview and the run both use the straightened tags, so what you see is what's saved
  ipcMain.handle('tagEdit:preview', (_e, from: string[], to: string[], oddTag?: string, oddCategory?: unknown): TagEditPreview => { const t = straightKept(from, to, !!oddTag); return withNoUndo(previewEdit(from, t, oddTag, oddCheck(oddCategory)), [...from, ...t]) })
  ipcMain.handle('tagEdit:status', (): TagEditProgress | null => {
    try {
      if (!isBusy() && waitingCount() > 0) startNext(getWindow)   // edits left waiting when the app last closed carry on once the one before them is finished
      return latestProgress()
    } catch { return null }
  })
  ipcMain.handle('tagEdit:start', (_e, from: unknown, typedTo: unknown, onlyPhotoId?: unknown, oddTag?: unknown, oddCategory?: unknown, queue?: unknown): TagEditStartReply => {
    const f = stringList(from, 100), t = stringList(typedTo, 100)
    if (!f || !t || f.length === 0) return { ok: false, message: "Couldn't start the edit. Nothing was changed. Close this and try again." }
    if (onlyPhotoId !== undefined && onlyPhotoId !== null && onlyPhotoId !== '' && (typeof onlyPhotoId !== 'string' || !PHOTO_ID.test(onlyPhotoId))) return { ok: false, message: "Couldn't start the edit. Nothing was changed. Close this and try again." }
    if (typeof onlyPhotoId === 'string' && onlyPhotoId && inLibrary([onlyPhotoId]).length === 0) return { ok: false, message: NOT_IN_LIST }   // Vera W5
    const ask: EditAsk = { from: f, to: straightKept(f, t, typeof oddTag === 'string' && !!oddTag), ...(typeof onlyPhotoId === 'string' && onlyPhotoId ? { onlyPhotoId } : {}), ...(typeof oddTag === 'string' && oddTag ? { oddTag, oddCategory: oddCheck(oddCategory) } : {}) }
    return startOrQueue(ask, queue === true, getWindow)
  })
  // Remove a tag from only the photos picked in Select photos (#560): its own call, so a missing or broken list can never become every photo with the tag
  ipcMain.handle('tagEdit:startOnPhotos', (_e, from: unknown, photoIds: unknown, queue?: unknown): TagEditStartReply => {
    const f = stringList(from, 20)
    const ids = cleanPhotoIds(photoIds)
    if (!f || f.length === 0 || !ids) return { ok: false, message: "Couldn't tell which photos were selected. Nothing was changed. Close this and select them again." }
    const mine = inLibrary(ids)
    if (mine.length === 0) return { ok: false, message: 'None of the selected photos are in your library list. Nothing was changed.' }
    return startOrQueue({ from: f, to: [], photoIds: mine }, queue === true, getWindow)
  })
  // Add tag from a Health Check row (#412): the tag and the allowed photos come from the finding itself; the window only says which of them are ticked.
  // Nothing ticked is nothing done, never "all" (Vera, 3.39 W1)
  ipcMain.handle('tagEdit:startAdd', (_e, findingTag: unknown, category: unknown, photoIds: unknown, queue?: unknown): TagEditStartReply => {
    const ids = cleanPhotoIds(photoIds)
    if (typeof findingTag !== 'string' || (category !== 'missing' && category !== 'placetag') || !ids) return { ok: false, message: "Couldn't tell which photos to add the tag to. Nothing was changed. Close this and try again." }
    const target = addTarget(findingTag, category)
    if (!target) return { ok: false, message: 'This suggestion has changed since the list was read. Nothing was changed. Close this and look again.' }
    const allowed = new Set(target.ids)
    const mine = inLibrary(ids.filter(id => allowed.has(id)))
    if (mine.length === 0) return { ok: false, message: 'None of the checked photos still need this tag. Nothing was changed.' }
    return startOrQueue({ from: [], to: straightTags([target.tag]), photoIds: mine, add: true }, queue === true, getWindow)
  })
  // Add a tag you type to the photos picked in Select photos (#684): only your own photos in the library list; nothing picked is nothing done
  // One tag on several photos (#684), or several tags on one photo (Add tags, #145)
  ipcMain.handle('tagEdit:startAddOnPhotos', (_e, typed: unknown, photoIds: unknown, queue?: unknown): TagEditStartReply => {
    const ids = cleanPhotoIds(photoIds)
    const list = typeof typed === 'string' ? (typed.length <= 200 ? [typed] : null) : stringList(typed, MAX_TAGS_PER_PHOTO)
    const tags = list ? [...new Set(straightTags(list).map(t => t.trim()).filter(Boolean))] : []
    if (!ids || tags.length === 0 || tags.some(t => t.length > 200) || (tags.length > 1 && ids.length > 1)) return { ok: false, message: "Couldn't tell which tag or photos. Nothing was changed. Close this and try again." }
    if (quotedTags(tags).length) return { ok: false, message: `Flickr can't take a tag with a straight double quote (") in it. Remove the quote mark, then try again.` }
    if (tags.some(t => t.includes(':') && t.includes('='))) return { ok: false, message: 'That looks like a machine tag, which FlickrFetch doesn’t add. Nothing was changed.' }
    const mine = inLibrary(ids)
    if (mine.length === 0) return { ok: false, message: ids.length === 1 ? NOT_IN_LIST : 'None of the selected photos are in your library list. Nothing was changed.' }
    return startOrQueue({ from: [], to: tags, photoIds: mine, add: true }, queue === true, getWindow)
  })
  // Take off one tag someone else added to one photo (#657): its own call and its own kind. Before the removal the run reads the photo again and checks that
  // it's yours and that the tag is still that person's (Vera, 3.41)
  ipcMain.handle('tagEdit:startRemoveTheirs', (_e, by: unknown, photoId: unknown, tag: unknown, queue?: unknown): TagEditStartReply => {
    const item = theirItem(photoId, tag)
    if (typeof by !== 'string' || !isNsid(by) || by === ownerNsid() || !ownerNsid() || !item) return { ok: false, message: "Couldn't tell which tag to remove. Nothing was changed. Close the photo, open it again and try once more." }
    if (inLibrary([item[0]]).length === 0) return { ok: false, message: NOT_IN_LIST }
    return startOrQueue({ from: [], to: [], theirs: { by, items: [item] } }, queue === true, getWindow)
  })
  ipcMain.handle('tagEdit:previewOnPhotos', (_e, from: unknown, photoIds: unknown): TagEditPreview => {
    const f = stringList(from, 20), ids = cleanPhotoIds(photoIds)
    if (!f || !ids) return { photos: 0, willChange: 0, alreadyHave: 0, selected: 0, others: 0 }
    return withNoUndo(previewOnPhotos(f, inLibrary(ids)), f)
  })
  ipcMain.handle('tagEdit:countInLibrary', (_e, photoIds: unknown): number => { const ids = cleanPhotoIds(photoIds); try { return ids ? inLibrary(ids).length : 0 } catch { return 0 } })
  ipcMain.handle('tagEdit:neighborTags', (_e, photoId: unknown): NeighborTags => { try { return typeof photoId === 'string' && PHOTO_ID.test(photoId) ? neighborTags(photoId) : { before: null, after: null } } catch { return { before: null, after: null } } })
  ipcMain.handle('tagEdit:tagsOnPhotos', (_e, photoIds: unknown) => { const ids = cleanPhotoIds(photoIds); try { return ids ? tagsOnPhotos(inLibrary(ids)) : [] } catch { return [] } })
  ipcMain.handle('tagEdit:queue', (): TagEditQueue => { try { return tagEditQueue() } catch { return { waiting: [], dropped: [] } } })
  ipcMain.handle('tagEdit:queuedEdit', (_e, id: unknown): QueuedEdit | null => { try { return typeof id === 'number' ? queuedEdit(id) : null } catch { return null } })
  ipcMain.handle('tagEdit:unqueue', (_e, id: unknown) => {
    if (typeof id === 'number') { try { unqueue(id) } catch (err) { logError('Could not take the edit off the list', err) } }
    try { const p = latestProgress(); if (p) getWindow()?.webContents.send('tagEdit:progress', p) } catch { /* no database open */ }
  })
  ipcMain.handle('tagEdit:last', (): TagEditLast | null => { try { return isBusy() ? null : lastEdit() } catch { return null } })
  ipcMain.handle('tagEdit:photoTags', async (_e, photoId: unknown): Promise<PhotoTagsForEdit> => {
    const r = await photoTagsNow(String(photoId ?? ''))
    return r.ok ? { ok: true, tags: r.tags, machine: r.machine, others: r.others } : r
  })
  ipcMain.handle('tagEdit:savePhoto', async (_e, photoId: unknown, shown: unknown, wanted: unknown): Promise<TagEditStartReply> => {
    const s1 = stringList(shown), w = stringList(wanted)
    if (typeof photoId !== 'string' || !PHOTO_ID.test(photoId) || !s1 || !w) return { ok: false, message: "Couldn't save. Nothing was changed. Close this and try again." }
    if (inLibrary([photoId]).length === 0) return { ok: false, message: NOT_IN_LIST }   // Vera W5
    const work = await photoSave(photoId, s1, w)
    if ('message' in work) return { ok: false, message: work.message }
    return startOrQueue(work.ask, true, getWindow)   // one photo waits its turn behind a running edit rather than being refused
  })
  // A paused run that has changed no photo can be let go; one that has changed photos keeps Undo, so it cannot be
  ipcMain.handle('tagEdit:discard', (_e, runId: number): Reply => {
    const info = dbStore.getRun(runId)
    if (!info || !['paused', 'stopped'].includes(info.state)) return { ok: false, message: 'This edit has already finished or is running again. Close this and open it again to see where it is.' }
    const c = dbStore.counts(runId)
    if (c.changed + (c.unsure ?? 0) + (c.cutOff ?? 0) > 0) return { ok: false, message: 'Some photos have changed, or may have, so this edit can’t be discarded. Press Undo this edit to put them back first.' }
    dbStore.setState(runId, 'done')
    markSeen(runId)
    startNext(getWindow)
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
    if (longEditGoing('titles')) return { ok: false, message: TITLES_BUSY }
    if (found.picks.length === 0) return { ok: false, message: "Flickr's search no longer lists these photos, so there is nothing to clear." }
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }   // asked again: another may have started while Flickr was answering
    queueClearing(runId, found.picks)
    goOn(runId, getWindow)
    return { ok: true, runId }
  })
  ipcMain.handle('tagEdit:finishHere', (_e, runId: number): Reply => {
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }
    const r = finishRunHere(runId)
    if (r.ok) { const p = latestProgress(); if (p) updateListAfter(p, getWindow); startNext(getWindow) }
    return r
  })
  ipcMain.handle('tagEdit:seen', (_e, runId: number) => { try { markSeen(runId) } catch { /* no database open: nothing to note */ } })
  ipcMain.handle('tagEdit:pause', () => { current?.editor.pause() })
  ipcMain.handle('tagEdit:stop', () => { current?.editor.stop() })
  ipcMain.handle('tagEdit:resume', (_e, runId: number): Reply => {
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }
    if (titlesFirst(runId)) return { ok: false, message: TITLES_BUSY }
    goOn(runId, getWindow)
    return { ok: true, runId }
  })
  ipcMain.handle('tagEdit:undo', (_e, runId: number): Reply => {
    try { requireEditing() } catch (err) { return { ok: false, message: err instanceof Error ? err.message : 'Editing is off.' } }
    if (isBusy()) return { ok: false, message: BUSY_MESSAGE }
    if (typeof runId !== 'number' || !dbStore.getRun(runId)) return { ok: false, message: 'This edit can no longer be found. Nothing was changed.' }
    if (titlesFirst(runId)) return { ok: false, message: TITLES_BUSY }
    if (laterTouched(runId)) return { ok: false, message: LATER_TOUCHED }
    const off = undoOffFor(runId)
    if (off) return { ok: false, message: off }
    goOn(runId, getWindow, 'undo')
    return { ok: true, runId }
  })
}

/** Makes sure the tag edit tables exist (a restore from a backup, #578, writes into them). */
export function ensureTagEditTables(): void { ensureRenameTable(db()) }
