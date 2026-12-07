import { replaceOnPhoto, MAX_TAGS_PER_PHOTO, QUOTE_NOTE, quotedTags } from '../shared/tagEdit'
import { undoPlan } from '../shared/tagUndo'
import { sameTag } from '../shared/tags'
import type { ClearCounts, TagEditProgress, TagEditState } from '../shared/types'

// Runs a tag edit over many photos, one at a time (#311). For each photo: read its tags, work out the new list, save the old and new lists
// in the log, write the new list, mark it done. The log is what makes Undo exact, and what lets a run stop and pick up where it left off
// (after Pause, a slow-down from Flickr, or quitting the app). Flickr and the log are passed in, so this logic is tested without either.

export const OTHERS_TAGS_NOTE = 'Has tags added by someone else'   // why a photo is left alone (the names of those tags follow it); also how the finished screen finds those photos
// 'unsure': Flickr gave no answer to the save and could not be asked what happened. 'undofailed': an Undo could not put it back, so it still carries the edit.
export type RowStatus = 'pending' | 'writing' | 'changed' | 'skipped' | 'toomany' | 'failed' | 'unsure' | 'undone' | 'undofailed' | 'dropped'   // 'dropped': never reached, given up on with Finish here
export interface EditRow { photoId: string; status: RowStatus; before?: string[]; after?: string[]; note?: string }
export interface EditableTag { raw: string; machine: boolean; author: string }

export const NOT_CARRIED_NOTE = "Doesn't have this tag on Flickr."   // also how the finished screen finds those photos (#390)
// Clearing a leftover (#390): Flickr's search lists a photo under a tag the photo does not have. Putting the tag on and taking it off again makes the search
// correct itself. 'adding' is saved before the tag goes on, so a photo cut off in the middle is known to have it, and is finished first on Resume.
// An 'adding' photo with a note is one a Resume could not finish. Finish here may give up on it: it is then 'stuck', and named so the tag can be taken off by hand.
export type ClearState = 'todo' | 'adding' | 'cleared' | 'left' | 'failed' | 'dropped' | 'stuck'
export interface ClearRow { photoId: string; state: ClearState; add: string[]; before?: string[]; note?: string }
export const STUCK_MESSAGE = 'One photo may still have the added tag. Resume takes it off.'

/** Thrown by the Flickr side when the whole run should stop (sign-in taken back, no permission, Flickr asking us to slow down), not just this photo. */
export class StopEdit extends Error {}

export interface EditRunInfo { id: number; from: string[]; to: string[]; state: TagEditState }
export interface EditStore {
  createRun(from: string[], to: string[], photoIds: string[]): number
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
  constructor(private store: EditStore, private flickr: EditFlickr, private opts: EditorOptions) {}

  private sleep = (ms: number): Promise<void> => (this.opts.sleep ?? ((n: number) => new Promise<void>(r => setTimeout(r, n))))(ms)
  private now = (): number => (this.opts.now ?? Date.now)()

  progress(runId: number): TagEditProgress {
    const run = this.store.getRun(runId)
    const c = this.store.counts(runId)
    return { runId, state: run?.state ?? 'done', message: this.message, ...c, done: c.changed + c.skipped + c.tooMany + c.failed + (c.unsure ?? 0), removing: run ? run.to.length === 0 : false, from: run?.from }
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
        const started = this.now()
        if (row) await this.one(runId, row)
        else if (leftover) await this.clearOne(runId, leftover)
        this.emit(runId)
        // Clearing makes twice the requests an edit does for each photo, so it takes twice as long over each
        const wait = this.opts.paceMs * (row ? 1 : 2) - (this.now() - started)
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
    // Tags put on a photo by other people are not ours to rewrite
    const others = tags.filter(t => !t.machine && t.author && t.author !== this.opts.ownerNsid)
    const current = tags.map(t => t.raw)
    if (others.length > 0) {
      if (halfDone && undoPlan(current, row.before!, row.after!).kind !== 'nothing') { save({ status: 'changed' }); return }   // the save did go through
      save({ status: 'skipped', note: `${OTHERS_TAGS_NOTE}: ${others.map(t => t.raw).slice(0, 8).join(', ')}.` }); return
    }
    // Picking up a photo that was left half-done: the write may or may not have gone through
    if (row.status === 'writing' && row.after && sameList(row.after, current)) { save({ status: 'changed' }); return }
    const edit = replaceOnPhoto(current, run.from, run.to)
    const carries = current.some(t => run.from.some(f => sameTag(t, f)))
    const hasAllNew = run.to.length > 0 && run.to.every(t => current.some(c => sameTag(c, t)))
    if (edit.overLimit) { save({ status: 'toomany', before: current, after: undefined, note: 'Would pass 75 tags.' }); return }
    // A photo left half-done whose save did go through, with something else changed since: it carries the edit, so it keeps its log for Undo (#349)
    if (!edit.changed && row.status === 'writing' && row.before && row.after && undoPlan(current, row.before, row.after).kind !== 'nothing') { save({ status: 'changed' }); return }
    if (!edit.changed) { save({ status: 'skipped', before: row.before, after: row.after, note: !carries && !hasAllNew ? NOT_CARRIED_NOTE : 'Already has these tags.' }); return }
    const quoted = quotedTags(edit.next)
    if (quoted.length > 0) { save({ status: 'skipped', note: `${QUOTE_NOTE}: ${quoted.slice(0, 8).join(', ')}.` }); return }   // #394
    const before = row.status === 'writing' && row.before ? row.before : current   // the first log of a photo is kept: it is what Undo returns to
    save({ status: 'writing', before, after: edit.next })      // logged before the write, so a stop in the middle can be picked up or undone
    try { await this.flickr.setTags(row.photoId, edit.next) } catch (err) {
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
      if (quotedTags(current).length > 0) { save({ state: 'left', note: `${QUOTE_NOTE}.` }); return }   // #394
      try { await this.flickr.setTags(row.photoId, current.filter(t => !isOurs(t))) } catch (err) { blocked(err) }
      save({ state: 'cleared', note: undefined })
      return
    }
    if (tags.some(t => !t.machine && t.author && t.author !== this.opts.ownerNsid)) { save({ state: 'left', note: `${OTHERS_TAGS_NOTE}.` }); return }
    if (current.some(isOurs)) { save({ state: 'left', note: 'It has the tag now, so it was left alone.' }); return }
    if (quotedTags(current).length > 0) { save({ state: 'left', note: `${QUOTE_NOTE}.` }); return }   // #394
    const withTag = [...current, ...row.add]
    if (withTag.length > MAX_TAGS_PER_PHOTO) { save({ state: 'left', note: 'Would pass 75 tags.' }); return }
    save({ state: 'adding', before: current })
    row = { ...row, state: 'adding', before: current }
    let addFailed: unknown = null
    try { await this.flickr.setTags(row.photoId, withTag) } catch (err) {
      if (err instanceof StopEdit) throw err
      addFailed = err   // it may have gone through all the same, so the tag is taken off either way
    }
    await this.sleep(this.opts.paceMs)
    try {
      // Read again, so a tag added in the moment between is kept
      const now = (await this.flickr.getTags(row.photoId)).map(t => t.raw)
      await this.flickr.setTags(row.photoId, now.filter(t => !isOurs(t)))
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
        const started = this.now()
        await this.putBack(runId, row)
        this.emit(runId)
        const wait = this.opts.paceMs - (this.now() - started)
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
    if (tags.some(t => !t.machine && t.author && t.author !== this.opts.ownerNsid)) { cannot(`${OTHERS_TAGS_NOTE}.`); return }
    if (quotedTags(plan.next).length > 0) { cannot(`${QUOTE_NOTE}.`); return }   // #394
    try { await this.flickr.setTags(row.photoId, plan.next) } catch (err) {
      if (err instanceof StopEdit) throw err
      cannot(err instanceof Error ? err.message : "Couldn't put this photo's tags back.")
      return
    }
    save({ status: 'undone' })
  }
}
