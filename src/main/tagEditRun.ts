import { replaceOnPhoto, applyPhotoEdit, MAX_TAGS_PER_PHOTO, QUOTE_NOTE, quotedTags } from '../shared/tagEdit'
import { undoPlan } from '../shared/tagUndo'
import { sameTag, cleanTag } from '../shared/tags'
import { perTagPlan, reached, hasOthersTags, idBelongsTo, type LiveTag } from '../shared/perTag'
import type { ClearCounts, TagEditKind, TagEditProgress, TagEditState } from '../shared/types'

// Runs a tag edit over many photos, one at a time (#311). For each photo: read its tags, work out the new list, save the old and new lists
// in the log, write the new list, mark it done. The log is what makes Undo exact, and what lets a run stop and pick up where it left off
// (after Pause, a slow-down from Flickr, or quitting the app). Flickr and the log are passed in, so this logic is tested without either.

export const OTHERS_TAGS_NOTE = 'Has tags added by someone else'   // why a photo is left alone: since 3.38 only when the edit would take off a tag someone else added (their tags follow). Also how the finished screen finds those photos
// 'unsure': Flickr gave no answer to the save and could not be asked what happened. 'undofailed': an Undo could not put it back, so it still carries the edit.
export type RowStatus = 'pending' | 'writing' | 'changed' | 'skipped' | 'toomany' | 'failed' | 'unsure' | 'undone' | 'undofailed' | 'dropped'   // 'dropped': never reached, given up on with Finish here
export interface EditRow { photoId: string; status: RowStatus; before?: string[]; after?: string[]; note?: string }
export interface EditableTag { raw: string; machine: boolean; author: string; id?: string; clean?: string }

// On a photo with someone else's tags, a change is made one tag at a time (3.38 fix pass, Vera's review). While its row says 'writing' with this note,
// Resume works out what's left from the photo itself, and Finish here waits for it (W2, W3).
export const PER_TAG_NOTE = 'Changing one tag at a time'
export const HALFWAY_MESSAGE = 'One photo is partway through its change. Press Resume to finish it.'   // a photo between taking off a spelling and adding the new one (Vera N2)
export const OTHERS_NEW_NOTE = 'Changed. The new tag on this photo is one someone else added.'   // H4: the new spelling was already on the photo, added by another member
export const NO_OWNER_NOTE = "Couldn't tell which Flickr account is signed in, so nothing was changed. Sign out and back in, then try again."
/** Flickr said the photo has 75 tags, the most it allows (addTags is all or nothing, so nothing changed). */
export class TagLimitError extends Error {}

export const NOT_CARRIED_NOTE = "Doesn't have this tag on Flickr."   // also how the finished screen finds those photos (#390)
// Clearing a leftover (#390): Flickr's search lists a photo under a tag the photo does not have. Putting the tag on and taking it off again makes the search
// correct itself. 'adding' is saved before the tag goes on, so a photo cut off in the middle is known to have it, and is finished first on Resume.
// An 'adding' photo with a note is one a Resume could not finish. Finish here may give up on it: it is then 'stuck', and named so the tag can be taken off by hand.
export type ClearState = 'todo' | 'adding' | 'cleared' | 'left' | 'failed' | 'dropped' | 'stuck'
export interface ClearRow { photoId: string; state: ClearState; add: string[]; before?: string[]; note?: string }
export const STUCK_MESSAGE = 'One photo may still have the added tag. Resume takes it off.'

/** Thrown by the Flickr side when the whole run should stop (sign-in taken back, no permission, Flickr asking us to slow down), not just this photo. */
export class StopEdit extends Error {}

// kind 'photo' (#559): from is the tags taken off one photo's list, to the tags put on; applied to the photo's tags as they are when it's written
export interface EditRunInfo { id: number; from: string[]; to: string[]; state: TagEditState; kind?: TagEditKind }
export interface EditStore {
  createRun(from: string[], to: string[], photoIds: string[], kind?: TagEditKind): number
  getRun(runId: number): EditRunInfo | null
  nextRow(runId: number): EditRow | null                      // the next photo still to do (pending, or left half-done in 'writing')
  saveRow(runId: number, row: EditRow): void
  undoRows(runId: number): EditRow[]                         // every photo that carries the edit, or may: changed, undofailed, unsure, or left in 'writing'
  counts(runId: number): { total: number; changed: number; skipped: number; tooMany: number; failed: number; undone: number; undoFailed?: number; unsure?: number; cutOff?: number; notReached?: number; othersTags?: number; notCarried?: number; clearing?: ClearCounts }   // othersTags: how many of the skipped carry tags added by someone else
  setState(runId: number, state: TagEditState, message?: string): void
  nextClearRow(runId: number): ClearRow | null                // a photo cut off in the middle ('adding') first, then the ones still to do
  saveClearRow(runId: number, row: ClearRow): void
}
export interface EditFlickr {
  getTags(photoId: string): Promise<EditableTag[]>
  setTags(photoId: string, tags: string[]): Promise<void>
  addTags(photoId: string, tags: string[]): Promise<void>        // throws TagLimitError at 75
  removeTag(photoId: string, tagId: string): Promise<void>
}
export interface EditorOptions {
  ownerNsid: string
  paceMs: number                                    // at least this long per photo (Flickr slows down under a burst)
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  onProgress?: (p: TagEditProgress) => void
}

const sameList = (a: readonly string[] | undefined, b: readonly string[]): boolean => !!a && a.length === b.length && a.every((t, i) => t === b[i])
const sameTags = (a: readonly string[], b: readonly string[]): boolean => sameList([...a].sort(), [...b].sort())

export class TagEditor {
  private flag: 'pause' | 'stop' | null = null
  private message = ''
  private writes = 0   // calls that change a photo, so the pace follows the calls made, not the photos (H1)
  constructor(private store: EditStore, private flickr: EditFlickr, private opts: EditorOptions) {}

  private sleep = (ms: number): Promise<void> => (this.opts.sleep ?? ((n: number) => new Promise<void>(r => setTimeout(r, n))))(ms)
  private now = (): number => (this.opts.now ?? Date.now)()

  progress(runId: number): TagEditProgress {
    const run = this.store.getRun(runId)
    const c = this.store.counts(runId)
    return { runId, state: run?.state ?? 'done', message: this.message, ...c, done: c.changed + c.skipped + c.tooMany + c.failed + (c.unsure ?? 0), removing: run ? run.to.length === 0 : false, from: run?.from, to: run?.to, ...(run?.kind ? { kind: run.kind } : {}) }
  }
  private emit(runId: number): void { this.opts.onProgress?.(this.progress(runId)) }

  pause(): void { this.flag = 'pause' }
  stop(): void { this.flag = 'stop' }

  /** Goes through the photos still to do, then any leftovers queued for clearing. Returns when they are all done, or the run was paused or stopped, or Flickr said to stop. */
  async run(runId: number): Promise<void> {
    this.flag = null; this.message = ''
    this.store.setState(runId, 'running')
    this.emit(runId)
    try {
      for (;;) {
        const row = this.store.nextRow(runId)
        const leftover = row ? null : this.store.nextClearRow(runId)
        if (!row && !leftover) { this.store.setState(runId, 'done'); break }   // nothing left: done, even if Pause was pressed during the last photo
        if (this.flag) { this.store.setState(runId, this.flag === 'pause' ? 'paused' : 'stopped'); break }
        const started = this.now(), w0 = this.writes
        if (row) await this.one(runId, row)
        else if (leftover) await this.clearOne(runId, leftover)
        this.emit(runId)
        // At least one pace per photo, and one more for each extra change sent (clearing sends two; one tag at a time can send three)
        const wait = this.opts.paceMs * Math.max(1, this.writes - w0) - (this.now() - started)
        if (wait > 0) await this.sleep(wait)
      }
    } catch (err) {
      if (!(err instanceof StopEdit)) throw err
      this.message = err.message
      this.store.setState(runId, 'paused', err.message)
    }
    this.emit(runId)
  }

  private async one(runId: number, row: EditRow): Promise<void> {
    const run = this.store.getRun(runId)
    if (!run) return
    const save = (r: Partial<EditRow> & { status: RowStatus }): void => this.store.saveRow(runId, { photoId: row.photoId, before: row.before, after: row.after, ...r })
    let tags: EditableTag[]
    // A photo left half-done was logged and maybe saved: nothing found on picking it up may take it out of Undo's reach (#396)
    const halfDone = row.status === 'writing' && !!row.before && !!row.after
    try { tags = await this.flickr.getTags(row.photoId) } catch (err) {
      if (err instanceof StopEdit) throw err
      save({ status: halfDone ? 'unsure' : 'failed', note: err instanceof Error ? err.message : "Couldn't read this photo's tags." })
      return
    }
    const owner = this.opts.ownerNsid
    if (!owner) { save({ status: halfDone ? 'unsure' : 'failed', note: NO_OWNER_NOTE }); return }   // never written to when it can't be told whose it is (W5)
    if (run.kind === 'add') { await this.oneAdd(runId, row, run, this.live(tags)); return }
    // Saving the whole list would erase tags other people added (flickr-quirks, Editing 9), so those photos are changed one tag at a time
    if (hasOthersTags(tags, owner) || (row.status === 'writing' && row.note === PER_TAG_NOTE)) { await this.onePerTag(runId, row, run, this.live(tags)); return }
    const current = tags.map(t => t.raw)
    // Picking up a photo that was left half-done: the write may or may not have gone through
    if (row.status === 'writing' && row.after && sameList(row.after, current)) { save({ status: 'changed' }); return }
    const wholeList = run.kind === 'photo'
    const edit = wholeList ? applyPhotoEdit(current, run.from, run.to) : replaceOnPhoto(current, run.from, run.to)
    const carries = wholeList || current.some(t => run.from.some(f => sameTag(t, f)))
    const hasAllNew = run.to.length > 0 && run.to.every(t => current.some(c => sameTag(c, t)))
    if (edit.overLimit) { save({ status: 'toomany', before: current, after: undefined, note: 'Would pass 75 tags.' }); return }
    // A photo left half-done whose save did go through, with something else changed since: it carries the edit, so it keeps its log for Undo (#349)
    if (!edit.changed && row.status === 'writing' && row.before && row.after && undoPlan(current, row.before, row.after).kind !== 'nothing') { save({ status: 'changed' }); return }
    if (!edit.changed) { save({ status: 'skipped', before: row.before, after: row.after, note: !carries && !hasAllNew ? NOT_CARRIED_NOTE : 'Already has these tags.' }); return }
    const quoted = quotedTags(edit.next)
    if (quoted.length > 0) { save({ status: 'skipped', note: `${QUOTE_NOTE}: ${quoted.slice(0, 8).join(', ')}.` }); return }   // #394
    const before = row.status === 'writing' && row.before ? row.before : current   // the first log of a photo is kept: it is what Undo returns to
    save({ status: 'writing', before, after: edit.next })      // logged before the write, so a stop in the middle can be picked up or undone
    try { await this.setAll(row.photoId, edit.next) } catch (err) {
      if (err instanceof StopEdit) throw err
      // A save with no good answer may have gone through all the same, so the photo is read to find out (#349)
      const note = err instanceof Error ? err.message : "Couldn't save this photo's tags."
      let now: string[] | null = null
      try { now = (await this.flickr.getTags(row.photoId)).map(t => t.raw) } catch (again) { if (again instanceof StopEdit) throw again }
      const plan = now ? undoPlan(now, before, edit.next) : null
      if (plan?.kind === 'nothing') save({ status: 'failed', before: undefined, after: undefined, note })
      else if (now && sameTags(now, edit.next)) save({ status: 'changed', before, after: edit.next })
      else save({ status: 'unsure', before, after: edit.next, note })
      return
    }
    save({ status: 'changed', before, after: edit.next })
  }

  private async setAll(photoId: string, tags: string[]): Promise<void> { this.writes++; await this.flickr.setTags(photoId, tags) }
  private live = (tags: readonly EditableTag[]): LiveTag[] => tags.map(t => ({ id: t.id ?? '', raw: t.raw, clean: t.clean ?? '', author: t.author, machine: t.machine }))
  private read = async (photoId: string): Promise<LiveTag[]> => this.live(await this.flickr.getTags(photoId))

  /** Takes one of the owner's own tags off a photo, by an id read from that photo just now. Never someone else's (W1), never an id from another photo (H2). */
  private async removeOne(photoId: string, t: LiveTag): Promise<void> {
    if (!this.opts.ownerNsid || t.author !== this.opts.ownerNsid || !idBelongsTo(t.id, photoId)) throw new Error("Couldn't change this photo's tags without risking its other tags, so it wasn't changed.")
    this.writes++
    await this.flickr.removeTag(photoId, t.id)
  }

  /** Brings one photo's tags to `target`, one tag at a time, reading the photo again after each step. Adds go first; a spelling Flickr ignores
   *  because the photo has that tag in another spelling has that spelling taken off first (W4). Done only when a read shows the target (W2). */
  private async perTag(photoId: string, target: string[], justRead?: LiveTag[]): Promise<{ ok: true; tags: LiveTag[] } | { ok: false; limit?: true; note: string }> {
    const owner = this.opts.ownerNsid
    // The read made a moment ago for this same photo is used for the first plan, instead of asking Flickr twice in a row (#667, Vera N7)
    let tags = justRead ?? await this.read(photoId)
    const adds = perTagPlan(tags, target, owner).adds
    if (adds.length > 0) {
      this.writes++
      try { await this.flickr.addTags(photoId, adds) } catch (err) { if (err instanceof TagLimitError) return { ok: false, limit: true, note: 'Would pass 75 tags.' }; throw err }
      tags = await this.read(photoId)
      for (const m of perTagPlan(tags, target, owner).adds) {
        const twin = tags.find(t => !t.machine && !target.includes(t.raw) && (sameTag(t.raw, m) || (!!t.clean && t.clean === cleanTag(m))))
        if (!twin) return { ok: false, note: `Flickr wouldn't save the spelling “${m}”, so this photo wasn't changed.` }
        if (twin.author !== owner) return { ok: false, note: `Someone else added this tag to this photo as “${twin.raw}”, so it wasn't changed.` }
        await this.removeOne(photoId, twin)
        // Between taking off the old spelling and adding the new one the photo is without the tag: the add is tried twice, and if it won't go on,
        // the old spelling goes back. If even that fails, the run pauses with the photo marked, and Resume finishes it (Vera N2)
        if (!(await this.addSafely(photoId, [m]))) {
          if (!(await this.addSafely(photoId, [twin.raw]))) throw new StopEdit(HALFWAY_MESSAGE)
          return { ok: false, note: `Flickr wouldn't save the spelling “${m}”, so this photo wasn't changed.` }
        }
        tags = await this.read(photoId)
        if (!tags.some(t => t.raw === m)) {   // the add was ignored, so the tag taken off wasn't Flickr's twin: put it back and stop (Vera N1)
          if (!tags.some(t => t.raw === twin.raw) && !(await this.addSafely(photoId, [twin.raw]))) throw new StopEdit(HALFWAY_MESSAGE)
          return { ok: false, note: `Flickr wouldn't save the spelling “${m}”, so this photo wasn't changed.` }
        }
      }
      // Nothing comes off until every new spelling is on the photo (Vera N1)
      if (perTagPlan(tags, target, owner).adds.length > 0) return { ok: false, note: `Flickr wouldn't save the new spelling, so this photo wasn't changed.` }
    }
    const removes = perTagPlan(tags, target, owner).removes
    for (const t of removes) await this.removeOne(photoId, t)
    if (removes.length > 0) tags = await this.read(photoId)
    return reached(tags, target, owner) ? { ok: true, tags } : { ok: false, note: "This photo's tags didn't come out as planned. Press Undo this edit to put them back." }
  }

  /** Adds tags, trying once more after a plain failure. False when they didn't go on (a StopEdit from Flickr still stops the run). */
  private async addSafely(photoId: string, tags: string[]): Promise<boolean> {
    for (let tries = 0; tries < 2; tries++) {
      this.writes++
      try { await this.flickr.addTags(photoId, tags); return true } catch (err) {
        if (err instanceof StopEdit) throw err
        try { if ((await this.read(photoId)).some(t => tags.includes(t.raw))) return true } catch (again) { if (again instanceof StopEdit) throw again }   // it may have gone through
      }
    }
    return false
  }

  /** Add tag (#412) and Add tags (#145): tags put on one photo with addTags, so nothing else on the photo is ever sent (Vera, 3.39 W2). Done only when
   *  a read shows them, and the log keeps only the tags that really went on, so Undo never takes off one the photo had before. */
  private async oneAdd(runId: number, row: EditRow, run: EditRunInfo, live: LiveTag[]): Promise<void> {
    const save = (r: Partial<EditRow> & { status: RowStatus }): void => this.store.saveRow(runId, { photoId: row.photoId, before: row.before, after: row.after, ...r })
    const owner = this.opts.ownerNsid
    const wanted = run.to.filter(t => t.trim())
    const current = live.map(t => t.raw)
    const has = (tags: LiveTag[], tag: string): LiveTag | undefined => tags.find(t => t.raw === tag || sameTag(t.raw, tag) || (!!t.clean && t.clean === cleanTag(tag)))
    const resumed = row.status === 'writing'
    if (wanted.length === 0) { save({ status: 'failed', note: "No tag was given, so nothing was changed." }); return }
    const before = resumed && row.before ? row.before : current
    const missing = wanted.filter(t => !has(live, t))
    if (missing.length === 0) { save(resumed ? { status: 'changed' } : { status: 'skipped', note: 'Already has these tags.' }); return }
    const quoted = quotedTags(missing)
    if (quoted.length > 0) { save({ status: 'skipped', note: `${QUOTE_NOTE}: ${quoted.join(', ')}.` }); return }   // #394
    if (live.length + missing.length > MAX_TAGS_PER_PHOTO) { save({ status: 'toomany', note: 'Would pass 75 tags.' }); return }
    save({ status: 'writing', before, after: [...before, ...missing.filter(t => !before.includes(t))], note: PER_TAG_NOTE })
    const landed = (now: LiveTag[]): string[] => missing.filter(t => has(now, t))
    const done = (now: LiveTag[], got: string[]): void => {
      const theirs = got.some(t => has(now, t)!.author !== owner)
      // Every wanted tag the photo has now and didn't have before: a resumed add also logs the ones that went on before it stopped, so Undo takes
      // them off too (3.39 code review)
      const on = wanted.filter(t => has(now, t) && !before.some(b => b === t || sameTag(b, t)))
      save({ status: 'changed', before, after: [...before, ...on], note: got.length < missing.length ? `Only ${got.join(', ')} went on.` : theirs ? OTHERS_NEW_NOTE : undefined })
    }
    if (!(await this.addSafely(row.photoId, missing))) {
      let now: LiveTag[] | null = null
      try { now = await this.read(row.photoId) } catch (again) { if (again instanceof StopEdit) throw again }
      if (now && landed(now).length) { done(now, landed(now)); return }
      save(now ? { status: 'failed', before: undefined, after: undefined, note: `Flickr wouldn't add ${missing.length === 1 ? 'the tag' : 'the tags'} to this photo.` } : { status: 'unsure', note: `Flickr gave no answer, so it isn't known whether ${missing.length === 1 ? 'the tag' : 'the tags'} went on.` })
      return
    }
    const now = await this.read(row.photoId)
    const got = landed(now)
    if (got.length === 0) { save({ status: 'unsure', note: `${missing.length === 1 ? "The tag didn't" : "The tags didn't"} show up on the photo after saving. Press Undo this edit to take off any that went on.` }); return }
    done(now, got)
  }

  /** One photo that carries someone else's tags: the same edit, sent one tag at a time. Their tags are never taken off (W1). */
  private async onePerTag(runId: number, row: EditRow, run: EditRunInfo, live: LiveTag[]): Promise<void> {
    const save = (r: Partial<EditRow> & { status: RowStatus }): void => this.store.saveRow(runId, { photoId: row.photoId, before: row.before, after: row.after, ...r })
    const owner = this.opts.ownerNsid
    const current = live.map(t => t.raw)
    let before: string[], target: string[]
    if (row.status === 'writing' && row.before && row.after) {
      // Picked up after a stop: the logged change is applied to the photo as it is now, so a tag added on Flickr since stays (W2, Vera N3)
      before = row.before
      target = applyPhotoEdit(current, row.before.filter(t => !row.after!.includes(t)), row.after.filter(t => !row.before!.includes(t))).next
    }
    else {
      const edit = run.kind === 'photo' ? applyPhotoEdit(current, run.from, run.to) : replaceOnPhoto(current, run.from, run.to)
      if (edit.overLimit) { save({ status: 'toomany', before: current, after: undefined, note: 'Would pass 75 tags.' }); return }
      if (!edit.changed) {
        const carries = run.kind === 'photo' || current.some(t => run.from.some(f => sameTag(t, f)))
        const hasAllNew = run.to.length > 0 && run.to.every(t => current.some(c => sameTag(c, t)))
        save({ status: 'skipped', note: !carries && !hasAllNew ? NOT_CARRIED_NOTE : 'Already has these tags.' }); return
      }
      const quoted = quotedTags(edit.next.filter(t => !current.includes(t)))   // only a new tag needs typing out; one taken off goes by its id
      if (quoted.length > 0) { save({ status: 'skipped', note: `${QUOTE_NOTE}: ${quoted.slice(0, 8).join(', ')}.` }); return }   // #394
      target = edit.next
      const theirs = live.filter(t => t.author !== owner && !target.includes(t.raw))
      if (theirs.length > 0) {
        // The edit would take off a tag someone else added. From one photo's own list that tag simply stays (W9); anywhere else the photo is left as it is.
        if (run.kind !== 'photo') { save({ status: 'skipped', note: `${OTHERS_TAGS_NOTE}: ${theirs.map(t => t.raw).slice(0, 8).join(', ')}.` }); return }
        target = [...target, ...theirs.map(t => t.raw)]
      }
      before = current
    }
    const resumed = row.status === 'writing'
    save({ status: 'writing', before, after: target, note: PER_TAG_NOTE })   // logged before the first change, so a stop in the middle is picked up from the photo itself
    const w0 = this.writes
    try {
      const r = await this.perTag(row.photoId, target, resumed ? undefined : live)
      if (r.ok) {
        const viaOthers = target.some(t => !before.includes(t) && r.tags.some(x => x.raw === t && x.author !== owner))
        save({ status: 'changed', before, after: target, note: viaOthers ? OTHERS_NEW_NOTE : undefined })
        return
      }
      let wrote = resumed || this.writes > w0 + (r.limit ? 1 : 0)
      if (wrote && !resumed) { try { if (reached(await this.read(row.photoId), before, owner)) wrote = false } catch (again) { if (again instanceof StopEdit) throw again } }   // put back as it was
      if (!wrote) save({ status: r.limit ? 'toomany' : 'failed', before: undefined, after: undefined, note: r.note })
      else save({ status: 'unsure', before, after: target, note: r.note })
    } catch (err) {
      if (err instanceof StopEdit) throw err   // stays 'writing': Resume works out what's left
      const note = err instanceof Error ? err.message : "Couldn't save this photo's tags."
      let now: LiveTag[] | null = null
      try { now = await this.read(row.photoId) } catch (again) { if (again instanceof StopEdit) throw again }
      if (now && reached(now, target, owner)) save({ status: 'changed', before, after: target, note: undefined })
      else if (now && !resumed && reached(now, before, owner)) save({ status: 'failed', before: undefined, after: undefined, note })
      else save({ status: 'unsure', before, after: target, note })
    }
  }

  /** One leftover (#390): the tag goes on and comes off again, so the photo ends with the tags it had. The tag is never taken off a photo that had it before. */
  private async clearOne(runId: number, row: ClearRow): Promise<void> {
    const save = (r: Partial<ClearRow>): void => this.store.saveClearRow(runId, { ...row, ...r })
    const midway = row.state === 'adding'
    const isOurs = (t: string): boolean => row.add.some(a => sameTag(t, a))
    const reason = (err: unknown): string => err instanceof Error ? err.message : "Couldn't reach this photo."
    // Anything that goes wrong while the added tag may be on the photo pauses the run: the photo stays marked, and Resume comes back to it first
    const stuck = (err: unknown): never => { throw err instanceof StopEdit ? err : new StopEdit(STUCK_MESSAGE) }
    // When it is this photo that a Resume cannot finish (not Flickr stopping the whole run), that is noted, so it can be given up on
    const blocked = (err: unknown): never => { if (!(err instanceof StopEdit)) save({ note: reason(err) }); return stuck(err) }
    let tags: EditableTag[]
    try { tags = await this.flickr.getTags(row.photoId) } catch (err) {
      if (err instanceof StopEdit) throw err
      const gone = /not found/i.test(reason(err))   // a photo deleted since has nothing left to take off
      if (midway && !gone) blocked(err)
      save({ state: 'failed', note: reason(err) })
      return
    }
    const current = tags.map(t => t.raw)
    if (midway) {
      // Not on the photo: either it never went on, or it came off and the run was cut off before saying so. Do this photo again from the start.
      if (!current.some(isOurs)) { save({ state: 'todo', before: undefined, note: undefined }); return }
      // Only our own copy comes off; if someone else has since added the tag, theirs stays (W8)
      const own = this.live(tags).filter(t => isOurs(t.raw) && t.author === this.opts.ownerNsid)
      if (own.length === 0) { save({ state: 'left', note: 'Someone else added this tag to this photo, so it stays.' }); return }
      try { for (const t of own) await this.removeOne(row.photoId, t) } catch (err) { blocked(err) }
      save({ state: 'cleared', note: undefined })
      return
    }
    if (!this.opts.ownerNsid) { save({ state: 'left', note: NO_OWNER_NOTE }); return }
    if (current.some(isOurs)) { save({ state: 'left', note: 'It has the tag now, so it was left alone.' }); return }
    if (current.length + row.add.length > MAX_TAGS_PER_PHOTO) { save({ state: 'left', note: 'Would pass 75 tags.' }); return }
    // The tag goes on and comes off by itself (addTags, then removeTag of our own copy): the photo's other tags, anyone's, are never sent (W8)
    save({ state: 'adding', before: current })
    row = { ...row, state: 'adding', before: current }
    let addFailed: unknown = null
    this.writes++
    try { await this.flickr.addTags(row.photoId, row.add) } catch (err) {
      if (err instanceof StopEdit) throw err
      addFailed = err   // it may have gone through all the same, so the tag is taken off either way
    }
    await this.sleep(this.opts.paceMs)
    try {
      const now = await this.read(row.photoId)
      for (const t of now.filter(t => isOurs(t.raw) && t.author === this.opts.ownerNsid)) await this.removeOne(row.photoId, t)
    } catch (err) { stuck(err) }
    save(addFailed ? { state: 'failed', note: reason(addFailed) } : { state: 'cleared' })
  }

  /** Puts back every photo that carries the edit, or may. Each is read first, so only what the edit did is reversed (#349). */
  async undo(runId: number): Promise<void> {
    this.flag = null; this.message = ''
    this.store.setState(runId, 'undoing')
    this.emit(runId)
    try {
      for (const row of this.store.undoRows(runId)) {
        if (this.flag) { this.store.setState(runId, 'stopped'); this.emit(runId); return }
        const started = this.now(), w0 = this.writes
        await this.putBack(runId, row)
        this.emit(runId)
        const wait = this.opts.paceMs * Math.max(1, this.writes - w0) - (this.now() - started)
        if (wait > 0) await this.sleep(wait)
      }
      this.store.setState(runId, 'undone')   // a photo that could not be put back stays marked, and Undo can be tried again for it
    } catch (err) {
      if (!(err instanceof StopEdit)) throw err
      this.message = err.message
      this.store.setState(runId, 'stopped', err.message)
    }
    this.emit(runId)
  }

  private async putBack(runId: number, row: EditRow): Promise<void> {
    const save = (r: Partial<EditRow> & { status: RowStatus }): void => this.store.saveRow(runId, { ...row, note: undefined, ...r })
    const mayNotHave = row.status === 'writing' || row.status === 'unsure'
    // One that cannot be put back keeps its log. If it was never certain the edit reached it, it stays that way.
    const cannot = (note: string): void => save({ status: mayNotHave ? 'unsure' : 'undofailed', note })
    if (!row.before || !row.after) { save({ status: 'undone' }); return }
    let tags: EditableTag[]
    try { tags = await this.flickr.getTags(row.photoId) } catch (err) {
      if (err instanceof StopEdit) throw err
      cannot(err instanceof Error ? err.message : "Couldn't read this photo's tags.")
      return
    }
    const plan = undoPlan(tags.map(t => t.raw), row.before, row.after)
    if (plan.kind === 'nothing') { save(mayNotHave ? { status: 'failed', before: undefined, after: undefined, note: 'Was not saved.' } : { status: 'undone' }); return }
    if (plan.kind === 'toomany') { cannot('Would pass 75 tags.'); return }
    const owner = this.opts.ownerNsid
    if (!owner) { cannot(NO_OWNER_NOTE); return }
    if (hasOthersTags(tags, owner) || this.store.getRun(runId)?.kind === 'add') {
      // Put back one tag at a time, so other people's tags stay; one of theirs is never taken off (W6). An Add is always undone this way: only the tag
      // it put on comes off, by its id, and only if it's yours (Vera, 3.39 W2)
      const live = this.live(tags), current = live.map(t => t.raw)
      const theirs = live.filter(t => t.author !== owner && !plan.next.includes(t.raw))
      if (theirs.length > 0) { cannot(`Someone else added ${theirs.map(t => `“${t.raw}”`).slice(0, 3).join(', ')} to this photo after the edit, so it wasn't put back.`); return }
      if (quotedTags(plan.next.filter(t => !current.includes(t))).length > 0) { cannot(`${QUOTE_NOTE}.`); return }   // #394
      try {
        const r = await this.perTag(row.photoId, plan.next, live)
        if (r.ok) save({ status: 'undone' }); else cannot(r.note)
      } catch (err) {
        if (err instanceof StopEdit) throw err
        cannot(err instanceof Error ? err.message : "Couldn't put this photo's tags back.")
      }
      return
    }
    if (quotedTags(plan.next).length > 0) { cannot(`${QUOTE_NOTE}.`); return }   // #394
    try { await this.setAll(row.photoId, plan.next) } catch (err) {
      if (err instanceof StopEdit) throw err
      cannot(err instanceof Error ? err.message : "Couldn't put this photo's tags back.")
      return
    }
    save({ status: 'undone' })
  }
}
