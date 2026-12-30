import type { LeftPhoto } from '../shared/history'
import { ipcMain, type BrowserWindow } from 'electron'
import { registerLongEdit } from './longEdit'
import { editEnded, joinLine, lineDb, lineRow, lineWaiting, lostInRow, registerEngine, send as sendLine, sweepLine, undoEdit, whyNot, type LineRow } from './editLine'
import type Database from 'better-sqlite3'
import { straightTag } from '../shared/straighten'
import { getDb, dbGeneration } from './database'
import { requireEditing } from './editing'
import { loadToken } from './auth'
import { ownerNsid } from './owner'
import { requestLog, getTagsAndOwnerForEdit, setPhotoTags, addPhotoTags, removePhotoTag, TAG_LIMIT_MESSAGE, ownPhotoIdsWithTag } from './flickr'
import { rememberSpellings, savedAround } from './oddCounts'
import { dropPair, endPair, ensurePairs, forgetPairs, pairPhotos, pairTags, pairsBegan, pairsOn, savePairs, savedPairs, type TagPair } from './tagPairs'
import { addsOnly, TagEditor, StopEdit, LeaveAlone, TagLimitError, PER_TAG_NOTE, OTHERS_TAGS_NOTE, NOT_CARRIED_NOTE, LEFT_SINCE_NOTE, LEFT_HALFWAY_NOTE, leftSince as wasLeft, type Lost, type EditStore, type EditRow, type EditFlickr, type ClearRow } from './tagEditRun'
import { pausedOnThree } from './flickrSaid'
import { tagsTouched } from '../shared/tagUndo'
import { cleanTag, editNames, keepCaseForm, listNames } from '../shared/tags'
import { isNsid } from '../shared/nsid'
import { findLeftovers, canSearchFor, type Pick } from './leftoverTags'
import { previewReplace, previewTyped, needsListUpdate, listUpdateKey, leftAloneTags, respellNeeded, respellTooBig, alsoAdds, NOT_COUNTED, applyPhotoEdit, editLabel, photosWord, quotedTags, MAX_TAGS_PER_PHOTO, RESTORED, toPutBack, keepsAndAdds, onlyAccentsDiffer } from '../shared/tagEdit'
import { oddPhotoIds, oddSpellingsOf, countedCheck, addTarget, holdCounting, tagsFine, stillFine, type FineRow } from './tagAudit'
import { namesTag, renamedSince, renamedDuring, undoOff, undoOffDuring, noUndoLater, ensureRenameTable } from './renameOnFlickr'
import { refreshAfterChange } from './tagIndex'
import type { AuditCategory, TagEditPreview, TagEditProgress, TagEditState, Leftovers, TagEditKind, QueuedEdit, TagEditStartReply, PhotoTagsForEdit, FlickrTokenData, NeighborTags } from '../shared/types'
import type { LineItem } from '../shared/editLine'
import { logError } from './logSafe'
import { listedPhotos } from './pickList'
import { MAX_SELECTED, OVER_LIMIT } from '../shared/pick'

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
  // The Health Check row a run came from, and the mark that later said it was fine: a paused one doesn't go on then (#788, 3.45)
  if (!(d.prepare('PRAGMA table_info(tag_edit_run)').all() as { name: string }[]).some(c => c.name === 'row_tag')) d.exec("ALTER TABLE tag_edit_run ADD COLUMN row_tag TEXT NOT NULL DEFAULT ''; ALTER TABLE tag_edit_run ADD COLUMN fine_json TEXT NOT NULL DEFAULT '';")
  // The tags a photo is without in the middle of a change, kept apart from its status and note so nothing overwrites them (#730, Vera 3.41)
  if (!(d.prepare('PRAGMA table_info(tag_edit_row)').all() as { name: string }[]).some(c => c.name === 'missing')) d.exec("ALTER TABLE tag_edit_row ADD COLUMN missing TEXT NOT NULL DEFAULT ''")
  ensurePairs(d)   // a group of tags (#330)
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
    const named = r?.kind === 'group' ? groupTags(runId) : r && { from: JSON.parse(r.from_json) as string[], to: JSON.parse(r.to_json) as string[] }
    return r && named ? { id: r.id, ...named, state: r.state as TagEditState, ...(r.kind ? { kind: r.kind as TagEditKind } : {}), ...(r.limited ? { limited: true } : {}) } : null
  },
  nextRow(runId) {
    const r = db().prepare("SELECT photo_id, status, before_json, after_json, note FROM tag_edit_row WHERE run_id = ? AND status IN ('pending', 'writing') ORDER BY seq LIMIT 1").get(runId) as Parameters<typeof rowOf>[0] | undefined
    return r ? rowOf(r) : null
  },
  saveRow(runId, row) {
    db().prepare('UPDATE tag_edit_row SET status = ?, before_json = ?, after_json = ?, note = ? WHERE run_id = ? AND photo_id = ?')
      .run(row.status, row.before ? JSON.stringify(row.before) : null, row.after ? JSON.stringify(row.after) : null, row.note ?? '', runId, row.photoId)
  },
  statusOf(runId, photoId) {
    return (db().prepare('SELECT status FROM tag_edit_row WHERE run_id = ? AND photo_id = ?').get(runId, photoId) as { status: EditRow['status'] } | undefined)?.status ?? null
  },
  missing(runId, photoId) {
    const r = db().prepare('SELECT missing FROM tag_edit_row WHERE run_id = ? AND photo_id = ?').get(runId, photoId) as { missing: string } | undefined
    return r?.missing ? JSON.parse(r.missing) as Lost[] : []
  },
  setMissing(runId, photoId, list) {
    db().prepare('UPDATE tag_edit_row SET missing = ? WHERE run_id = ? AND photo_id = ?').run(list.length ? JSON.stringify(list) : '', runId, photoId)
  },
  undoRows(runId) {
    return (db().prepare("SELECT photo_id, status, before_json, after_json, note FROM tag_edit_row WHERE run_id = ? AND status IN ('changed', 'undofailed', 'unsure', 'writing') ORDER BY missing = '', status = 'undofailed' OR note IN (?, ?), seq").all(runId, LEFT_SINCE_NOTE, LEFT_HALFWAY_NOTE) as Parameters<typeof rowOf>[0][]).map(rowOf)
  },
  laterTouched: runId => laterTouched(runId),
  counts(runId) {
    const rows = db().prepare('SELECT status, COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? GROUP BY status').all(runId) as { status: string; n: number }[]
    const n = (s: string): number => rows.find(r => r.status === s)?.n ?? 0
    const others = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note LIKE ?").get(runId, `${OTHERS_TAGS_NOTE}%`) as { n: number }).n
    const notCarried = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note = ?").get(runId, NOT_CARRIED_NOTE) as { n: number }).n
    const leftSince = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND status = 'changed' AND note IN (?, ?)").get(runId, LEFT_SINCE_NOTE, LEFT_HALFWAY_NOTE) as { n: number }).n
    const othersAny = others > 0 && !(db().prepare("SELECT DISTINCT note FROM tag_edit_row WHERE run_id = ? AND status = 'skipped' AND note LIKE ?").pluck().all(runId, `${OTHERS_TAGS_NOTE}%`) as string[]).some(note => editsOwn(runId, note).length > 0)
    // Photos left without a tag they had (#730): the tag is named wherever the edit is shown
    const lost = db().prepare("SELECT status, missing FROM tag_edit_row WHERE run_id = ? AND missing != ''").all(runId) as { status: string; missing: string }[]
    const clears = db().prepare("SELECT clear_state AS s, COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND clear_state != '' GROUP BY clear_state").all(runId) as { s: string; n: number }[]
    const c = (s: string): number => clears.find(r => r.s === s)?.n ?? 0
    const blocked = (db().prepare("SELECT COUNT(*) AS n FROM tag_edit_row WHERE run_id = ? AND clear_state = 'adding' AND clear_note != ''").get(runId) as { n: number }).n
    const stuckIds = (db().prepare("SELECT photo_id FROM tag_edit_row WHERE run_id = ? AND clear_state = 'stuck' ORDER BY seq").all(runId) as { photo_id: string }[]).map(r => r.photo_id)
    const clearing = clears.length ? { total: clears.reduce((a, r) => a + r.n, 0), cleared: c('cleared'), left: c('left'), failed: c('failed'), midway: c('adding'), dropped: c('dropped'),
      ...(blocked ? { blocked } : {}), ...(stuckIds.length ? { stuck: stuckIds.length, stuckIds } : {}) } : undefined
    return { total: rows.reduce((a, r) => a + r.n, 0), changed: n('changed') + n('undofailed'), skipped: n('skipped'), tooMany: n('toomany'), failed: n('failed'), undone: n('undone'),
      undoFailed: n('undofailed'), unsure: n('unsure'), cutOff: n('writing'), notReached: n('dropped'), othersTags: others, ...(othersAny ? { othersAny } : {}), notCarried, clearing, ...(leftSince ? { leftSince } : {}), ...(lost.length ? { missing: lost.flatMap(r => (JSON.parse(r.missing) as Lost[]).map(l => l[0])), missingAs: { unsure: lost.filter(r => ['unsure', 'writing'].includes(r.status)).length, undoFailed: lost.filter(r => r.status === 'undofailed').length } } : {}) }
  },
  pairsOn: (runId, photoId) => pairsOn(db(), runId, photoId),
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
  endHere(runId) {
    const d = db(), c = dbStore.counts(runId)
    d.transaction(() => {
      d.prepare("UPDATE tag_edit_row SET status = 'dropped' WHERE run_id = ? AND status = 'pending'").run(runId)
      d.prepare("UPDATE tag_edit_row SET status = 'unsure' WHERE run_id = ? AND status = 'writing'").run(runId)   // it may have been saved: Undo looks
      // Leftovers not yet cleared: if none was started they go back to being offered, otherwise they are counted as not cleared
      const started = c.clearing && c.clearing.cleared + c.clearing.left + c.clearing.failed + (c.clearing.blocked ?? 0) > 0
      d.prepare("UPDATE tag_edit_row SET clear_state = 'stuck' WHERE run_id = ? AND clear_state = 'adding'").run(runId)
      d.prepare("UPDATE tag_edit_row SET clear_state = ? WHERE run_id = ? AND clear_state = 'todo'").run(started ? 'dropped' : '', runId)
      dbStore.setState(runId, 'done')
      d.prepare('UPDATE tag_edit_run SET seen = 0 WHERE id = ?').run(runId)
    })()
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

/** The tags of a group (#330), which its run keeps out of its own lists: the ones kept, and those with the ones added after them. A run brought back from a backup
 *  has no list any more, so they're told from what its photos had before and after. */
function groupTags(runId: number): { from: string[]; to: string[] } {
  const d = db(), pairs = pairTags(d, 'run_id', runId)
  if (pairs.length) return { from: pairs.map(p => p.keep), to: [...pairs.map(p => p.keep), ...pairs.map(p => p.add)] }
  const seen = new Map<string, string>()
  for (const r of d.prepare('SELECT before_json AS b, after_json AS a FROM tag_edit_row WHERE run_id = ? AND before_json IS NOT NULL AND after_json IS NOT NULL ORDER BY seq').all(runId) as { b: string; a: string }[]) {
    const before = JSON.parse(r.b) as string[]
    for (const t of (JSON.parse(r.a) as string[]).filter(t => !before.includes(t))) if (!seen.has(t)) seen.set(t, before.find(k => onlyAccentsDiffer(k, t)) ?? t)
  }
  return { from: [...seen.values()], to: [...seen.values(), ...seen.keys()] }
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
export { MAX_SELECTED }
export function cleanPhotoIds(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_SELECTED) return null
  if (!v.every(x => typeof x === 'string' && /^\d{1,20}$/.test(x))) return null
  return [...new Set(v as string[])]
}
/** The photos an edit of selected ones is about: numbers picked by hand, or a Select all list kept in the main process (#622). Over the limit it's refused
 *  whole, never cut to the first ones (Vera, 3.46 rule 15d). */
export function chosenPhotos(v: unknown): string[] | null {
  if (Array.isArray(v)) return cleanPhotoIds(v)
  const ids = listedPhotos(v)
  return ids && ids.length <= MAX_SELECTED ? ids : null
}
/** Why a selection can't be used: too many, or not known anymore. */
function badPick(v: unknown, what = "Couldn't tell which photos were selected."): string {
  const n = Array.isArray(v) ? v.length : listedPhotos(v)?.length ?? 0
  return n > MAX_SELECTED ? `${OVER_LIMIT} Nothing was changed.` : `${what} Nothing was changed. Close this and select them again.`
}
export function inLibrary(ids: string[]): string[] {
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
export interface EditAsk { from: string[]; to: string[]; onlyPhotoId?: string; photoIds?: string[]; oddTag?: string; oddCategory?: AuditCategory; photo?: boolean; add?: boolean; theirs?: { by: string; items: [string, string][] }; clears?: { runId: number; picks: Pick[] }; row?: string; group?: true }   // group: several tags of one list, whose list is in its own table (#330)
//    // row: the Health Check row an add came from, so marking that row fine takes it out of the queue.
// clears: leftover tags of an earlier run (#390). add: put to[0] on photoIds (#412)
const kindOf = (a: EditAsk): TagEditKind => (a.group ? 'group' : a.theirs ? 'others' : a.add ? 'add' : a.photo ? 'photo' : a.photoIds ? 'selected' : '')
/** The photos an edit goes over, from the library list as it is now (a waiting edit sees what the edits before it changed). */
const NO_PHOTOS = 'No photos have that tag in your library list.'
export const ALL_HAVE = 'Every photo with this tag already has the new one, so there’s nothing to change.'
export function photosFor(a: EditAsk): { ids: string[] } | { message: string } {
  // Someone else's tags: only the photos on the fixed list that are still in your library list; never widened (Vera, 3.41 rules 3 and 4)
  if (a.group) return { message: 'This edit’s list can no longer be found, so nothing was changed.' }   // never by its empty lists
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
  if (a.row) db().prepare('UPDATE tag_edit_run SET row_tag = ? WHERE id = ?').run(a.row, runId)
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

const SIGNED_OUT_MESSAGE = 'Paused when you signed out. Press Resume to continue.'
const SIGN_OUT_WAIT_MS = 15000
/** Signing out during an edit (#349): the run is asked to pause, given a moment to finish the photo in hand, and recorded as paused before the database closes. */
export async function pauseTagEditForSignOut(message = SIGNED_OUT_MESSAGE, waitMs = SIGN_OUT_WAIT_MS): Promise<void> {
  const going = current
  if (!going) return
  try {
    const was = dbStore.getRun(going.runId)?.state ?? ''
    if (!['running', 'undoing'].includes(was)) return
    going.editor.pause()
    await Promise.race([going.ended, new Promise<void>(r => setTimeout(r, waitMs))])
    const state = dbStore.getRun(going.runId)?.state
    const next = state === 'running' || state === 'paused' ? 'paused' : state === 'undoing' || state === 'stopped' ? 'stopped' : state ?? 'paused'
    if (next === 'paused' || next === 'stopped') dbStore.setState(going.runId, next, message)   // 'stopped': an Undo that paused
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
    if (!owner || !me || owner !== me) throw new LeaveAlone(NOT_YOURS_NOTE)   // never written to unless it is certainly yours (Vera, 3.38 W5); counted as couldn't be changed
    keepSpellings(photoId, tags.map(t => t.raw), lastUpdate ? { from: lastUpdate, to: lastUpdate } : undefined)
    return tags
  },
  async setTags(photoId, tags) {
    const started = Date.now()
    try { await setPhotoTags(photoId, tags, editToken()) } catch (err) { throw err instanceof Error && err.message === TAG_LIMIT_MESSAGE ? new TagLimitError(err.message) : err }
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
  const key = `${dbGeneration()}|${listUpdateKey(p)}`
  if (updateAsked.has(key)) return
  updateAsked.add(key)
  updatingAfter.add(p.runId)
  updateListSoon(getWindow)
}

// The next edit in the queue works out its photos from the library list, so after an edit that changed photos it waits for that update (editLine.ts): an
// edit that builds on the one before (Pairis → Paris, then Paris → Paris, France) then finds every photo (owner, 3.38 UAT)
const updatingAfter = new Set<number>()   // runs that asked for an update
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

let resting: number | null = null   // the run that waits for Flickr's hour, for the box and the button at the top
function editorFor(getWindow: () => BrowserWindow | null): TagEditor {
  return new TagEditor(storeForThisAccount(), flickrSide, {
    ownerNsid: ownerNsid() ?? '',
    paceMs: PACE_MS,
    shouldWait: () => requestLog.backgroundShouldWait(), lost: lostInRow,
    onProgress: p => {
      // Each photo's update carries the edit's name too, so the pill and the progress screen say what is running (3.38 UAT)
      getWindow()?.webContents.send('tagEdit:progress', { ...p, label: runLabel(p), ...(goesBack(p.runId) ? { back: true } : {}) })
      resting = p.resting ? p.runId : null
      updateListAfter(p, getWindow)
      sendLine()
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
  // Nor one that paused after three failures in a row: its last photos may not have been saved, and the edits behind it would go the same way (Vera, 3.44).
  if (info.state === 'paused' && !pausedOnThree(run.message) && !dbStore.nextRow(run.id) && !dbStore.nextClearRow(run.id) && dbStore.counts(run.id).total > 0) {
    dbStore.setState(run.id, 'done')
    info = dbStore.getRun(run.id)
    if (!info) return null
  }
  const c = dbStore.counts(run.id)
  const unseen = (info.state === 'done' || info.state === 'undone') && !run.seen
  return { runId: run.id, state: info.state, message: run.message, unseen, ...c, done: c.changed + c.skipped + c.tooMany + c.failed + (c.unsure ?? 0), removing: info.to.length === 0, from: info.from, to: info.to,
    ...(info.kind ? { kind: info.kind } : {}), ...(goesBack(run.id) ? { back: true } : {}), ...(resting === run.id && info.state === 'running' ? { resting: true } : {}),
    ...(addsOnly(info) ? { adds: true } : {}), ...(info.kind === 'group' && info.state === 'done' ? { savedTags: savedPairs(d, run.id) } : {}),
    label: editLabel({ from: info.from, to: info.to, kind: info.kind, title: info.kind === 'photo' ? runPhotoTitle(run.id) : undefined, words: info.kind === 'others' ? theirWords(run.id) : undefined }) }
}

type Reply = { ok: true; runId: number; waits?: true } | { ok: false; message: string }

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
  if (halfway > 0) return { ok: false, message: 'One photo is partway through its change. Press Resume to finish it, then press Stop.' }
  dbStore.endHere(runId)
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

/** Sets a run going in the background: forward (new, resumed, or clearing leftovers), or putting photos back. The queue is told when it ends (editLine.ts). */
function goOn(runId: number, getWindow: () => BrowserWindow | null, way: 'run' | 'undo' = 'run'): void {
  const editor = editorFor(getWindow)
  const opened = dbGeneration()
  // Said before it starts: its first word to the window reads the queue, which takes one marked going that nobody says is going for one cut off by a quit
  const mine = { editor, runId, ended: Promise.resolve() }
  current = mine
  const ended = mine.ended = (way === 'run' ? editor.run(runId) : editor.undo(runId)).catch(err => {
    logError(way === 'run' ? 'Tag edit stopped' : 'Undo stopped', err)
    if (dbGeneration() === opened) dbStore.setState(runId, way === 'run' ? 'paused' : 'stopped', way === 'run' ? 'The edit stopped partway. Press Resume to carry on.' : 'Undo stopped partway. Press Resume to finish putting photos back.')
  }).catch(err => logError('Could not note that the edit stopped', err))
  sendLine()
  void ended.then(() => {
    if (dbGeneration() !== opened) return
    const run = dbStore.getRun(runId)
    if (run && shownInViewer(runId, run)) markSeen(runId)   // the viewer shows its own result, so the Edit tag card doesn't open on it
    editEnded({ kind: 'tags', ref: runId, over: run?.state === 'done' || run?.state === 'undone', updating: updatingAfter.delete(runId) })   // a pause or a failure holds the line
  }).catch(err => logError('Could not start the next tag edit', err))
}

/** Whether the photo's page has already said how an edit ended: a saved tag list, or a removal (or its Put back) that worked. Undo of a saved list runs from
 *  the Edit tag card, which may be closed by then, so the top bar says that one (code review, 3.41). */
export const shownInViewer = (runId: number, run: { kind?: string; state: TagEditState }): boolean => (run.kind === 'photo' ? run.state === 'done' : run.kind === 'others' && ['done', 'undone'].includes(run.state) && othersWorked(runId, run.state))
/** Whether a removal (or its Put back) did what was asked. One that didn't isn't marked seen: the photo it was on may be closed by now, so the top bar says it (Clara, 3.41). */
export const othersWorked = (runId: number, state: TagEditState): boolean => { const c = dbStore.counts(runId); return (state === 'undone' ? c.undone : c.changed) === c.total }

// ── Its place in the one queue (#489, #765) ────────────────────────────────────
/** A photo's title from the library list, so a queued or last viewer save says which photo (Clara, 3.38 queue review). */
function photoTitle(id: string | undefined): string | undefined {
  if (!id) return undefined
  try { return (db().prepare('SELECT title FROM photo_meta WHERE photo_id = ?').get(id) as { title: string } | undefined)?.title ?? '' } catch { return undefined }
}
const runPhotoTitle = (runId: number): string | undefined => {
  try { return photoTitle((db().prepare('SELECT photo_id FROM tag_edit_row WHERE run_id = ? LIMIT 1').get(runId) as { photo_id: string } | undefined)?.photo_id) } catch { return undefined }
}
/** Two asks that would do the same thing: the same tags, the same photos (Clara, 3.38: a fix queued twice later looked like a failure). */
const sameAsk = (a: EditAsk, b: EditAsk): boolean => JSON.stringify([a.from, a.to, a.onlyPhotoId ?? '', a.photoIds ?? [], a.oddTag ?? '', a.photo ?? false, a.theirs ?? null, a.group ?? false]) === JSON.stringify([b.from, b.to, b.onlyPhotoId ?? '', b.photoIds ?? [], b.oddTag ?? '', b.photo ?? false, b.theirs ?? null, b.group ?? false])
/** Quitting: the photo in hand is finished, then the edit pauses, so no photo is left halfway (Vera, 3.38 release pass). Waits at most 15 seconds. */
export const QUIT_PAUSED_MESSAGE = 'Paused when FlickrFetch quit. Press Resume to continue.'
export const pauseTagEditForQuit = (): Promise<void> => pauseTagEditForSignOut(QUIT_PAUSED_MESSAGE, 15_000)

/** Whether a run is putting tags back, or paused while doing so: the newest thing the queue did with it was its Undo. */
function goesBack(runId: number): boolean {
  const state = dbStore.getRun(runId)?.state
  if (state === 'undoing') return true
  if (state !== 'stopped') return false
  const last = lineDb().prepare("SELECT back FROM edit_line WHERE kind = 'tags' AND ref = ? AND state = 'started' ORDER BY id DESC LIMIT 1").get(runId) as { back: number } | undefined
  if (last) return last.back === 1
  const c = dbStore.counts(runId)   // begun by an earlier version: only an Undo puts any back
  return c.undone + (c.undoFailed ?? 0) > 0
}
/** Every run that is paused, or was cut off by a quit or a crash, newest first: any of them holds the queue (Vera, 3.44 rule 9). */
function unfinishedRuns(): number[] {
  const ids = (db().prepare("SELECT id FROM tag_edit_run WHERE state IN ('running', 'undoing', 'paused', 'stopped') ORDER BY id DESC").all() as { id: number }[]).map(r => r.id)
  return ids.filter(id => !(isBusy() && current?.runId === id) && ['paused', 'stopped'].includes(latestProgress(id)?.state ?? ''))
}
const askOf = (r: LineRow): EditAsk => (r.ask_json ? JSON.parse(r.ask_json) as EditAsk : { from: [], to: [] })
/** The tags an edit takes off and puts on, whichever way it goes. */
function tagsMoved(r: { id?: number; back: number; ref: number | null; ask_json: string }): { off: string[]; on: string[] } {
  const ask = r.back ? dbStore.getRun(r.ref as number) : askOf(r as LineRow)
  if (!ask) return { off: [], on: [] }
  const a = 'group' in ask && ask.group && r.id !== undefined ? groupAsk(r.id) : ask
  const off = a.from.filter(t => !a.to.includes(t)), on = a.to.filter(t => !a.from.includes(t))
  return r.back ? { off: on, on: off } : { off, on }
}
/** How many more photos the edits ahead may bring under the tags of a whole-tag edit: its photos are worked out when its turn comes, and this is how far
 *  past what was approved they may go (Vera, 3.44 rule 7). An edit of picked photos never grows. */
function mayGrow(a: EditAsk): number {
  if (kindOf(a) !== '' || a.onlyPhotoId || a.oddTag || a.clears) return 0
  const mine = new Set(libraryNames(a.from))
  const brings = (tags: readonly string[]): boolean => tags.length > 0 && libraryNames(tags).some(n => mine.has(n))
  let n = 0
  for (const id of db().prepare("SELECT id FROM tag_edit_run WHERE state IN ('running', 'undoing', 'paused', 'stopped')").all() as { id: number }[]) {
    const c = dbStore.counts(id.id), back = goesBack(id.id)
    if (brings(tagsMoved({ back: back ? 1 : 0, ref: id.id, ask_json: JSON.stringify(dbStore.getRun(id.id)) }).on)) n += back ? c.undone + c.changed : c.total
  }
  for (const w of lineWaiting()) if (w.kind === 'tags' && brings(tagsMoved(w).on)) n += (w.photos ?? 0) + w.may
  return n
}
/** The tags of a group that waits. */
const groupAsk = (lineId: number): { from: string[]; to: string[] } => { const p = pairTags(db(), 'line_id', lineId); return { from: p.map(x => x.keep), to: [...p.map(x => x.keep), ...p.map(x => x.add)] } }
/** Starts one whose turn has come, with its photos as the library list has them now. */
function begin(r: LineRow): { ref: number } | { drop: string } | { over: true } {
  if (r.back) { const why = undoWhy(r.ref as number); return why ? { drop: why } : { ref: r.ref as number } }
  const a = askOf(r)
  if (a.clears) { queueClearing(a.clears.runId, a.clears.picks); return { ref: a.clears.runId } }
  if (a.group) {
    const ids = inLibrary(pairPhotos(db(), r.id))   // gone from your library since: not gone through
    if (!ids.length) return { drop: 'None of these photos are in your library list now, so nothing was changed.' }
    const runId = dbStore.createRun([], [], ids, 'group')
    pairsBegan(db(), r.id, runId)
    return { ref: runId }
  }
  const found = photosFor(a)
  // Nothing left to change because an earlier edit took care of it: that's done, not a failure, so it leaves the list quietly (Clara, 3.38)
  if ('message' in found) return found.message === NO_PHOTOS || found.message === ALL_HAVE ? { over: true } : { drop: found.message }
  const most = (r.photos ?? found.ids.length) + r.may
  if (found.ids.length > most) return { drop: `It was for ${photosWord(r.photos ?? 0)} when you queued it. Now it’s ${found.ids.length.toLocaleString('en-US')}. Find it in its list and start again.` }
  return { ref: makeRun(a, found.ids) }
}
const reach = (runId: number): number => toPutBack({ ...dbStore.counts(runId), runId, state: 'done', message: '', done: 0 })
/** The photos an Undo would look at: not the ones a later edit has changed. */
const undoCount = (runId: number): number => { const n = reach(runId); return n && n - laterTouched(runId).size }
/** Why an edit can't be undone, or ''. Checked when it's asked for and again when its turn comes. */
export function undoWhy(runId: number): string {
  if (!dbStore.getRun(runId)) return 'This edit can no longer be found. Nothing was changed.'
  const n = reach(runId)
  return n === 0 ? 'There is nothing left to undo here.' : laterTouched(runId).size >= n ? laterWhy(n) : undoOffFor(runId)
}
const names = new Map<string, { name: string; from: string[]; to: string[]; tagKind: TagEditKind; limited?: boolean }>()   // an edit in the queue is never changed, so its name is worked out once
function itemOf(r: LineRow): { name: string } & Partial<LineItem> {
  if (r.ref !== null) {
    const run = dbStore.getRun(r.ref)
    return { name: `${r.back ? 'Undo ' : ''}${run ? runLabel({ runId: r.ref, from: run.from, to: run.to, kind: run.kind }) : 'a tag edit'}`, ...(run ? { from: run.from, to: run.to, tagKind: run.kind ?? '' } : {}) }
  }
  const a = askOf(r)
  if (a.group) { const g = groupAsk(r.id); return { name: editLabel({ ...g, kind: 'group' }), ...g, tagKind: 'group' } }   // a tag marked as fine leaves it, so its name can change
  const key = `${dbGeneration()}|${r.id}`, known = names.get(key)
  if (known) return known
  const item = { name: a.clears ? `Clear leftover tags: ${[...new Set(a.clears.picks.flatMap(p => p.tags))].join(', ')}` : editLabel({ ...a, kind: kindOf(a), title: a.photo ? photoTitle(a.onlyPhotoId) : undefined, words: a.theirs ? [...new Set(a.theirs.items.map(i => i[1]))] : undefined }),
    from: a.from, to: a.to, tagKind: kindOf(a), ...(a.oddTag ? { limited: true } : {}) }
  if (names.size > 200) names.clear()
  names.set(key, item)
  return item
}
/** Rows marked as fine: a waiting edit that is that row's own fix leaves the queue and says why, as a fix of titles does (Clara, 3.44). Any other edit stays,
 *  even one with the same tag in it: a fix from another list, tags you merge, photos you picked, or a spelling you typed yourself (Vera, 3.44). */
export function markedFine(rows: readonly FineRow[]): void {
  sweepLine(r => {
    if (r.kind !== 'tags' || r.back) return ''
    const a = askOf(r)
    // Only that tag comes out of a group; the rest of it stays (Vera, 3.45 rule 23)
    if (a.group) {
      const out = rows.filter(f => f.name && f.mark && dropPair(db(), r.id, f.name, f.mark.category).had)
      if (!out.length) return ''
      const photos = pairPhotos(db(), r.id).length
      db().prepare('UPDATE edit_line SET photos = ? WHERE id = ?').run(photos, r.id)
      return photos ? '' : `You marked “${out[0].display}” as fine, so nothing was changed.`
    }
    const its = a.clears || a.onlyPhotoId ? undefined : rowsFix({ ...a, kind: kindOf(a) }, rows)
    return its ? `You marked “${its.display}” as fine, so nothing was changed.` : ''
  })
  // One that has started doesn't go on after a pause (#788). The mark is kept with it, and looked up again on Resume, in case you took it back
  try {
    for (const r of db().prepare("SELECT id, row_tag FROM tag_edit_run WHERE state IN ('running', 'paused')").all() as { id: number; row_tag: string }[]) {
      const run = dbStore.getRun(r.id)
      if (run?.kind === 'group') { for (const f of rows) if (f.name && f.mark) endPair(db(), r.id, f.name, f.mark.category); continue }
      const its = run && rowsFix({ from: run.from, to: run.to, kind: run.kind ?? '', row: r.row_tag }, rows)
      if (its?.mark) db().prepare('UPDATE tag_edit_run SET fine_json = ? WHERE id = ?').run(JSON.stringify([its.display, its.mark.tag, its.mark.category]), r.id)
    }
  } catch { /* no library yet */ }
}
/** The row, among these, that this edit is the fix of. */
function rowsFix(a: { from: string[]; to: string[]; kind: TagEditKind; row?: string }, rows: readonly FineRow[]): FineRow | undefined {
  if (a.kind !== '' && a.kind !== 'add') return undefined
  const same = (x: readonly string[], y: readonly string[]): boolean => { const n = (l: readonly string[]): string => [...new Set(straightTags([...l]))].sort().join('\n'); return n(x) === n(y) }
  return rows.find(f => (f.adds || a.kind === 'add' ? f.adds && a.kind === 'add' && a.row === f.display
    : (same(a.from, [f.display]) && same(a.to, f.to)) || (same(a.from, a.to) && same(a.to, [f.display, ...f.to]))))   // the second is Put both on every photo
}
/** Why a paused edit can't go on: its row was marked as fine since. '' when it can, and when that mark was taken back. */
export function fineSince(runId: number): string {
  const r = db().prepare('SELECT state, fine_json FROM tag_edit_run WHERE id = ?').get(runId) as { state: string; fine_json: string } | undefined
  if (!r || r.state !== 'paused' || !r.fine_json) return ''
  const [display, tag, category] = JSON.parse(r.fine_json) as [string, string, AuditCategory]
  return stillFine(tag, category) ? `You marked “${display}” as fine, so nothing more was changed. To keep the changes already made, press Stop. To undo them, press Undo.` : ''
}
/** Lets the one queue run tag edits. Apart from the window's calls, so tests can use it. */
export function registerTagEngine(getWindow: () => BrowserWindow | null): void {
  registerEngine('tags', {
    working: () => (isBusy() && current ? current.runId : null),
    unfinished: unfinishedRuns,
    begin, goesBack, undoWhy, undoCount,
    turnBack: runId => dbStore.setState(runId, 'stopped'),
    go: (runId, back) => goOn(runId, getWindow, back ? 'undo' : 'run'),
    pause: () => current?.editor.pause(), stop: () => current?.editor.stop(), ending: () => current?.editor.ending ?? null,
    resumeWhy: runId => (['paused', 'stopped'].includes(dbStore.getRun(runId)?.state ?? '') ? fineSince(runId) : 'This edit has already ended.'),
    finish: runId => { const r = finishRunHere(runId); if (!r.ok) return r.message; const p = latestProgress(runId); if (p) updateListAfter(p, getWindow); return '' },
    needsUpdate: r => { const a = askOf(r); return !r.back && !a.clears && kindOf(a) === '' && !a.onlyPhotoId },   // only a whole-tag edit works out its photos when it starts (#797)
    updates: runId => updatingAfter.delete(runId),
    progress: runId => { const p = latestProgress(runId); return p ? { tags: p } : {} },
    item: itemOf,
    seen: markSeen,
    elsewhere: runId => { const run = dbStore.getRun(runId); return !!run && shownInViewer(runId, run) },
    forget: forgetWho
  })
}
/** What became of one queued edit, so the photo's page can show its result (Clara, 3.41). */
export function queuedEdit(id: number): QueuedEdit | null {
  const r = lineRow(id)
  return r && r.kind === 'tags' ? { state: r.state as QueuedEdit['state'], message: r.message, progress: r.ref ? latestProgress(r.ref) : null } : null
}
/** A row of the queue is kept, so the other member's account comes out of it once it has started or been removed (Vera, 3.41 H2). */
function forgetWho(r: LineRow): void {
  if (!r.ask_json) return
  const a = askOf(r)
  if (a.group) forgetPairs(db(), r.id)
  if (a.theirs) db().prepare('UPDATE edit_line SET ask_json = ? WHERE id = ?').run(JSON.stringify({ ...a, theirs: { ...a.theirs, by: '' } }), r.id)
}

// ── Undo of the last edit after the card is closed (#500) ──────────────────────
const CARRIES = "('changed', 'unsure', 'writing', 'undofailed')"
/** The photos where a later edit changed one of the same tags and hasn't been undone: putting the older one back there would leave a mix of both. The rest of
 *  the photos can still be put back (Vera, 3.45 rule 27). */
export function laterTouched(runId: number): Set<string> {
  const out = new Set<string>()
  if (dbStore.getRun(runId)?.kind === 'others') return out   // Put back as my tags only adds words the photo doesn't have, after reading it (Vera, 3.41)
  const rows = db().prepare(`SELECT a.photo_id AS id, a.before_json AS ab, a.after_json AS aa, b.before_json AS bb, b.after_json AS ba FROM tag_edit_row a JOIN tag_edit_row b ON b.photo_id = a.photo_id AND b.run_id > a.run_id
    WHERE a.run_id = ? AND a.status IN ${CARRIES} AND b.status IN ${CARRIES}`).all(runId) as { id: string; ab: string | null; aa: string | null; bb: string | null; ba: string | null }[]
  const list = (s: string | null): string[] => (s ? JSON.parse(s) as string[] : []), moved = (b: string | null, a: string | null): string[] => tagsTouched(list(b), list(a)).map(cleanTag)
  for (const r of rows) {
    if (out.has(r.id)) continue
    const mine = new Set(moved(r.ab, r.aa))
    if (!r.bb || moved(r.bb, r.ba).some(t => mine.has(t))) out.add(r.id)
  }
  return out
}
export const laterWhy = (n: number): string => (n === 1 ? 'A later edit changed this photo’s tag too. Undo that one first.' : 'Later edits changed all of these photos.')
/** Why a finished edit can't be undone because of a rename on Flickr since it began (#660, Vera W2), or ''. A paused or half-undone one can still be
 *  finished: the rename isn't offered for a tag such an edit names. */
export function undoOffFor(runId: number): string {
  if (dbStore.getRun(runId)?.kind === 'others') return ''   // it only adds: nothing a rename did is undone (Vera, 3.41)
  const r = db().prepare('SELECT created, state, message FROM tag_edit_run WHERE id = ?').get(runId) as { created: number; state: string; message: string } | undefined
  if (!r) return ''
  if (r.message === RESTORED) return RESTORED
  const shown = ['done', 'undone'].includes(r.state) ? renamedSince(db(), r.created) : null
  if (shown) return undoOff(shown)
  const run = dbStore.getRun(runId), during = renamedDuring(db(), r.created, [...run?.from ?? [], ...run?.to ?? []])
  return during ? undoOffDuring(during) : ''
}
/** Why a tag can't be renamed on Flickr right now: an edit that names it is running, paused or queued (Vera W2.1). '' when nothing is in the way. */
export function editInWay(name: string): string {
  const named = (runId: number): boolean => { const r = dbStore.getRun(runId); return !!r && namesTag([...r.from, ...r.to, ...(r.kind === 'others' ? theirWords(runId) : [])], name) }
  if (isBusy() && current && named(current.runId)) return 'An edit with this tag is running. Wait for it to finish first.'
  if (unfinishedRuns().some(named)) return 'An edit with this tag is paused. Resume it and let it finish first.'
  return lineWaiting().some(w => { if (w.kind !== 'tags') return false; if (w.ref !== null) return named(w.ref); const ask = askOf(w), a: EditAsk = ask.group ? groupAsk(w.id) : ask; return namesTag([...a.from, ...a.to, ...(a.theirs?.items.map(i => i[1]) ?? [])], name) }) ? 'An edit with this tag is in the queue. Wait for it to finish first, or remove it from the queue.' : ''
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
const moreNow = (n: number): string => `Your library has updated, and this would now change ${photosWord(n)}. Nothing was changed. Look at it again, then press the button once more.`
/** Whether a run goes over the photos asked about. A whole-tag edit is the same edit whatever its photos are by now. */
function samePhotos(runId: number, a: EditAsk): boolean {
  if (kindOf(a) === '' && !a.onlyPhotoId) return true
  const found = photosFor(a)
  if ('message' in found) return false
  const mine = new Set(found.ids), its = db().prepare('SELECT photo_id FROM tag_edit_row WHERE run_id = ?').pluck().all(runId) as string[]
  return its.length === mine.size && its.every(id => mine.has(id))
}
const NOT_IN_LIST = 'This photo isn’t in your library list yet, so nothing was changed. Close this, press ⌘R to update your library, then try again.'
/** Puts an approved edit in the queue. It starts right away when nothing is ahead of it (#489, #765). */
export function startOrQueue(a: EditAsk, shown?: unknown): TagEditStartReply {   // shown: how many photos the check said will change; left out when the photos were fixed before it
  const why = whyNot()
  if (why) return { ok: false, message: why }
  // The same whole-tag edit that's running or paused right now isn't queued behind itself (#663)
  const sameList = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && x.every((t, i) => t === y[i])
  const now = [...(isBusy() && current ? [current.runId] : []), ...unfinishedRuns()].map(id => (goesBack(id) ? null : dbStore.getRun(id)))
  if (kindOf(a) !== 'others' && kindOf(a) !== 'group' && now.some(r => r && (r.kind ?? '') === kindOf(a) && !!r.limited === !!a.oddTag && sameList(r.from, a.from) && sameList(r.to, a.to) && samePhotos(r.id, a))) return { ok: false, message: RUNNING_SAME }
  const list = lineWaiting(), twin = list.find(r => r.kind === 'tags' && !r.back && r.ask_json && sameAsk(askOf(r), a))
  if (twin) return { ok: true, queued: twin.id, ahead: list.indexOf(twin), already: true }
  const found = photosFor(a)   // checked now too, so a mistake shows while the card is open; worked out again when its turn comes
  if ('message' in found) return { ok: false, message: found.message }
  // A library update can bring in more photos while the check is open: then nothing starts, and the check is shown again (#802, Vera 3.45 B4)
  if (shown !== undefined) {
    const n = kindOf(a) === 'selected' ? previewOnPhotos(a.from, a.photoIds ?? []).willChange : previewEdit(a.from, a.to, a.oddTag, a.oddCategory).willChange
    if (!Number.isInteger(shown) || (shown as number) < 1 || n > (shown as number)) return { ok: false, message: moreNow(n), grown: true }
  }
  const r = joinLine({ kind: 'tags', ask: JSON.stringify(a), photos: found.ids.length, may: mayGrow(a) })
  return r.ref !== undefined ? { ok: true, runId: r.ref } : { ok: true, queued: r.id, ahead: r.ahead }
}

/** Puts a checked group of tags in the queue (#330), with its list in the same step. */
export function startGroup(pairs: readonly TagPair[]): TagEditStartReply {
  const why = whyNot(), photos = new Set(pairs.flatMap(p => p.photoIds)).size
  if (why || !photos) return { ok: false, message: why || 'No photos were found for these tags. Nothing was changed.' }
  const d = db()

  const r = joinLine({ kind: 'tags', ask: JSON.stringify({ from: [], to: [], group: true } satisfies EditAsk), photos }, id => savePairs(d, id, pairs))
  return r.ref !== undefined ? { ok: true, runId: r.ref } : { ok: true, queued: r.id, ahead: r.ahead }
}
/** The tags an edit in the queue, going or paused already keeps and adds to, or takes off: a group leaves those rows out (rule 6). */
export function tagsBusy(): Set<string> {
  const out = new Set<string>(), put = (a: { from: string[]; to: string[]; kind?: string }): void => { if (!a.kind || a.kind === 'group') for (const t of a.from) out.add(cleanTag(t)) }
  for (const id of [...(isBusy() && current ? [current.runId] : []), ...unfinishedRuns()]) { const r = dbStore.getRun(id); if (r) put(r) }
  for (const w of lineWaiting()) if (w.kind === 'tags' && !w.back) { const a = askOf(w); put(a.group ? { ...groupAsk(w.id), kind: 'group' } : { ...a, kind: kindOf(a) }) }
  return out
}
/** The photos that carry any of these tags (Flickr's own form of each) in the library list, with each one's tags. */
export const photosWithTags = (names: readonly string[]): Map<string, string[]> => photosCarrying([...names])

/** Every word a past edit can be found by: its tags, and the title of the one photo it was about (#783). */
export function runNames(runId: number): string { const r = dbStore.getRun(runId); return r ? [...r.from, ...r.to, ...(r.kind === 'others' ? theirWords(runId) : []), r.kind === 'photo' ? runPhotoTitle(runId) ?? '' : ''].join('\n') : '' }
/** The tags this edit would have taken off, among those a photo's note names. Before 3.38 the note named every tag someone else had put on the photo. */
function editsOwn(runId: number, note: string): string[] {
  const own = dbStore.getRun(runId)?.from ?? [], from = new Set(own.map(cleanTag))
  const named = leftAloneTags([note]).filter(t => from.has(cleanTag(t)))
  if (named.length) return named
  // A tag with a comma in its own name is cut in pieces there, so it's looked for whole (Vera, 3.45). Commas stay, so a list of short tags isn't taken for it
  const flat = (s: string): string => s.split(',').map(cleanTag).join(','), list = `,${flat(note.slice(note.indexOf(': ') + 2).replace(/\.$/, ''))},`
  return own.filter(t => t.includes(',') && list.includes(`,${flat(t)},`))
}
/** The photos an edit left alone, or couldn't save; back: the ones its Undo did (#732). Ones that were right already aren't among them. */
export function leftPhotosOf(runId: number, back: boolean): LeftPhoto[] {
  const rows = (back
    ? db().prepare("SELECT photo_id AS id, status, note FROM tag_edit_row WHERE run_id = ? AND (note IN (?, ?) OR status IN ('undofailed', 'unsure', 'writing')) ORDER BY seq").all(runId, LEFT_SINCE_NOTE, LEFT_HALFWAY_NOTE)
    : db().prepare("SELECT photo_id AS id, status, note FROM tag_edit_row WHERE run_id = ? AND (status IN ('toomany', 'failed', 'unsure', 'writing') OR (status = 'skipped' AND note LIKE ?)) ORDER BY seq").all(runId, `${OTHERS_TAGS_NOTE}%`)) as { id: string; status: string; note: string }[]
  const why = (r: { status: string; note: string }): string => {
    if (r.status === 'skipped') { const tags = editsOwn(runId, r.note); return tags.length ? `Left alone: someone else added ${tags.map(t => `“${t}”`).join(', ')}` : 'Left alone: it has tags someone else added' }
    if (wasLeft(r.note)) return 'Left alone: its tags have changed since'
    return r.status === 'toomany' ? 'Left alone: Flickr’s limit is 75 tags' : r.status === 'failed' ? 'Couldn’t be saved' : r.status === 'undofailed' ? `Couldn’t be ${addsOnly(dbStore.getRun(runId) ?? { from: [], to: [] }) ? 'undone' : 'put back'}` : 'May not have saved: Flickr gave no answer'
  }
  return rows.map(r => ({ id: r.id, why: why(r) }))
}

export function registerTagEditIpc(getWindow: () => BrowserWindow | null): void {
  registerLongEdit('tags', () => isBusy())
  tagsFine.push(markedFine)
  registerTagEngine(getWindow)
  holdCounting(() => (isBusy() ? 'edit' : ''))   // both read from Flickr, and the edit goes first (#704)
  // What's put on Flickr is saved straight (#485, 3.36): the preview and the run both use the straightened tags, so what you see is what's saved
  ipcMain.handle('tagEdit:preview', (_e, from: string[], to: string[], oddTag?: string, oddCategory?: unknown): TagEditPreview => { const t = straightKept(from, to, !!oddTag); return withNoUndo(previewEdit(from, t, oddTag, oddCheck(oddCategory)), [...from, ...t]) })
  ipcMain.handle('tagEdit:status', (): TagEditProgress | null => {
    try { return latestProgress() } catch { return null }
  })
  ipcMain.handle('tagEdit:start', (_e, from: unknown, typedTo: unknown, onlyPhotoId?: unknown, oddTag?: unknown, oddCategory?: unknown, shown?: unknown): TagEditStartReply => {
    const f = stringList(from, 100), t = stringList(typedTo, 100)
    if (!f || !t || f.length === 0) return { ok: false, message: "Couldn't start the edit. Nothing was changed. Close this and try again." }
    if (onlyPhotoId !== undefined && onlyPhotoId !== null && onlyPhotoId !== '' && (typeof onlyPhotoId !== 'string' || !PHOTO_ID.test(onlyPhotoId))) return { ok: false, message: "Couldn't start the edit. Nothing was changed. Close this and try again." }
    if (typeof onlyPhotoId === 'string' && onlyPhotoId && inLibrary([onlyPhotoId]).length === 0) return { ok: false, message: NOT_IN_LIST }   // Vera W5
    const ask: EditAsk = { from: f, to: straightKept(f, t, typeof oddTag === 'string' && !!oddTag), ...(typeof onlyPhotoId === 'string' && onlyPhotoId ? { onlyPhotoId } : {}), ...(typeof oddTag === 'string' && oddTag ? { oddTag, oddCategory: oddCheck(oddCategory) } : {}) }
    return startOrQueue(ask, ask.onlyPhotoId ? undefined : shown ?? 0)
  })
  // Remove a tag from only the photos picked in Select photos (#560): its own call, so a missing or broken list can never become every photo with the tag
  ipcMain.handle('tagEdit:startOnPhotos', (_e, from: unknown, photoIds: unknown, shown?: unknown): TagEditStartReply => {
    const f = stringList(from, 20)
    const ids = chosenPhotos(photoIds)
    if (!f || f.length === 0 || !ids) return { ok: false, message: badPick(photoIds) }
    const mine = inLibrary(ids)
    if (mine.length === 0) return { ok: false, message: 'None of the selected photos are in your library list. Nothing was changed.' }
    return startOrQueue({ from: f, to: [], photoIds: mine }, shown ?? 0)
  })
  // Add tag from a Health Check row (#412): the tag and the allowed photos come from the finding itself; the window only says which of them are ticked.
  // Nothing ticked is nothing done, never "all" (Vera, 3.39 W1)
  ipcMain.handle('tagEdit:startAdd', (_e, findingTag: unknown, category: unknown, photoIds: unknown): TagEditStartReply => {
    const ids = cleanPhotoIds(photoIds)
    if (typeof findingTag !== 'string' || (category !== 'missing' && category !== 'placetag') || !ids) return { ok: false, message: "Couldn't tell which photos to add the tag to. Nothing was changed. Close this and try again." }
    const target = addTarget(findingTag, category)
    if (!target) return { ok: false, message: 'This suggestion has changed since the list was read. Nothing was changed. Close this and look again.' }
    const allowed = new Set(target.ids)
    const mine = inLibrary(ids.filter(id => allowed.has(id)))
    if (mine.length === 0) return { ok: false, message: 'None of the checked photos still need this tag. Nothing was changed.' }
    return startOrQueue({ from: [], to: straightTags([target.tag]), photoIds: mine, add: true, row: target.tag })
  })
  // Add a tag you type to the photos picked in Select photos (#684): only your own photos in the library list; nothing picked is nothing done
  // One tag on several photos (#684), or several tags on one photo (Add tags, #145)
  ipcMain.handle('tagEdit:startAddOnPhotos', (_e, typed: unknown, photoIds: unknown, shown?: unknown): TagEditStartReply => {   // shown: the number on the button (Vera, 3.46 rule 16)
    const ids = chosenPhotos(photoIds)
    if (!ids) return { ok: false, message: badPick(photoIds) }
    const list = typeof typed === 'string' ? (typed.length <= 200 ? [typed] : null) : stringList(typed, MAX_TAGS_PER_PHOTO)
    const tags = list ? [...new Set(straightTags(list).map(t => t.trim()).filter(Boolean))] : []
    if (tags.length === 0 || tags.some(t => t.length > 200) || (tags.length > 1 && ids.length > 1)) return { ok: false, message: "Couldn't tell which tag or photos. Nothing was changed. Close this and try again." }
    if (quotedTags(tags).length) return { ok: false, message: `Flickr can't take a tag with a straight double quote (") in it. Remove the quote mark, then try again.` }
    if (tags.some(t => t.includes(':') && t.includes('='))) return { ok: false, message: 'That looks like a machine tag, which FlickrFetch doesn’t add. Nothing was changed.' }
    const mine = inLibrary(ids)
    if (mine.length === 0) return { ok: false, message: ids.length === 1 ? NOT_IN_LIST : 'None of the selected photos are in your library list. Nothing was changed.' }
    if (mine.length !== shown) return { ok: false, message: `Your library has updated, and this would now add the tag to ${photosWord(mine.length)}, so no tags were added. Press Cancel, then select the photos again.`, grown: true }
    return startOrQueue({ from: [], to: tags, photoIds: mine, add: true })
  })
  // Take off one tag someone else added to one photo (#657): its own call and its own kind. Before the removal the run reads the photo again and checks that
  // it's yours and that the tag is still that person's (Vera, 3.41)
  ipcMain.handle('tagEdit:startRemoveTheirs', (_e, by: unknown, photoId: unknown, tag: unknown): TagEditStartReply => {
    const item = theirItem(photoId, tag)
    if (typeof by !== 'string' || !isNsid(by) || by === ownerNsid() || !ownerNsid() || !item) return { ok: false, message: "Couldn't tell which tag to remove. Nothing was changed. Close the photo, open it again and try once more." }
    if (inLibrary([item[0]]).length === 0) return { ok: false, message: NOT_IN_LIST }
    return startOrQueue({ from: [], to: [], theirs: { by, items: [item] } })
  })
  ipcMain.handle('tagEdit:previewOnPhotos', (_e, from: unknown, photoIds: unknown): TagEditPreview => {
    const f = stringList(from, 20), ids = chosenPhotos(photoIds)
    if (!f || !ids) return { photos: 0, willChange: 0, alreadyHave: 0, selected: 0, others: 0 }
    return withNoUndo(previewOnPhotos(f, inLibrary(ids)), f)
  })
  // The selected photos that aren't in the library list yet, so the card can leave them out of the number on its button (Clara C3)
  ipcMain.handle('tagEdit:notInLibrary', (_e, photoIds: unknown): string[] => { const ids = chosenPhotos(photoIds); if (!ids) return []; const have = new Set(inLibrary(ids)); return ids.filter(id => !have.has(id)) })
  ipcMain.handle('tagEdit:neighborTags', (_e, photoId: unknown): NeighborTags => { try { return typeof photoId === 'string' && PHOTO_ID.test(photoId) ? neighborTags(photoId) : { before: null, after: null } } catch { return { before: null, after: null } } })
  ipcMain.handle('tagEdit:tagsOnPhotos', (_e, photoIds: unknown) => { const ids = chosenPhotos(photoIds); try { return ids ? tagsOnPhotos(inLibrary(ids)) : [] } catch { return [] } })
  ipcMain.handle('tagEdit:queuedEdit', (_e, id: unknown): QueuedEdit | null => { try { return typeof id === 'number' ? queuedEdit(id) : null } catch { return null } })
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
    return startOrQueue(work.ask)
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
    const queue = (): boolean => isBusy() || unfinishedRuns().length > 0 || lineWaiting().length > 0
    if (queue()) return { ok: false, message: CLEAR_WAITS }
    let found
    try { found = await leftoversOf(runId) } catch { return { ok: false, message: "Couldn't ask Flickr's search. Nothing was changed. Try again." } }
    if (found.cannotSearch) return { ok: false, message: "FlickrFetch can't check Flickr's search for this tag. Nothing was changed." }
    if (found.picks.length === 0) return { ok: false, message: "Flickr's search no longer lists these photos, so there is nothing to clear." }
    if (queue()) return { ok: false, message: CLEAR_WAITS }   // asked again: another may have started while Flickr was answering
    joinLine({ kind: 'tags', ask: JSON.stringify({ from: [], to: [], clears: { runId, picks: found.picks } } satisfies EditAsk), photos: found.picks.length })
    return { ok: true, runId }
  })
  ipcMain.handle('tagEdit:seen', (_e, runId: number) => { try { markSeen(runId) } catch { /* no database open: nothing to note */ } })
  // From the last edit, or a photo's page, by the run's own number. Pause, Resume, Stop and Finish here belong to the queue (editLine.ts)
  ipcMain.handle('tagEdit:undo', (_e, runId: unknown): Reply => {
    if (typeof runId !== 'number' || !dbStore.getRun(runId)) return { ok: false, message: 'This edit can no longer be found. Nothing was changed.' }
    const r = undoEdit('tags', runId)
    return r.ok ? { ok: true, runId, ...(r.started ? {} : { waits: true }) } : r
  })
}
const CLEAR_WAITS = 'Other edits are going or waiting, so nothing was changed. When they finish, try again.'

/** Makes sure the tag edit tables exist (a restore from a backup, #578, writes into them). */
export function ensureTagEditTables(): void { ensureRenameTable(db()) }
