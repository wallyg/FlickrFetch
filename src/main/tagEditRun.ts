import { replaceOnPhoto, applyPhotoEdit, keepsAndAdds, addPace, MAX_TAGS_PER_PHOTO, QUOTE_NOTE, quotedTags, onlyAccentsDiffer } from '../shared/tagEdit'
import { changedSince, keptGone, looksHalfway, undoPlan } from '../shared/tagUndo'
import { sameTag, cleanTag } from '../shared/tags'
import { straightTag } from '../shared/straighten'
import { answered, another, newRow, StopEdit, TagLimitError, threeInRow, whyOf, type InRow } from './flickrSaid'
export { LeaveAlone, SaidNo, StopEdit, TagLimitError, THREE_LOST } from './flickrSaid'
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
/** A photo between taking off a spelling and adding the new one (Vera N2). It names the tag that isn't on the photo right now (#730). */
export const halfwayMessage = (tag: string, press = 'Resume'): string => `An edit stopped partway, so one photo is missing the tag \u201c${tag}\u201d. Press ${press} to finish it.`
/** A Resume couldn't finish this photo: Finish here may now give up on it (Vera, 3.41). */
export const TRIED_NOTE = 'Changing one tag at a time: Resume could not finish it'
/** A tag taken off so its new spelling can go on, and that spelling. Written down before the tag comes off and cleared only once the photo is seen with one of
 *  the two again, so whatever happens in between, an edit that ends can name a tag a photo is without (Vera, 3.41). */
export type Lost = [tag: string, as: string]
const SHOW_WAIT_MS = 2000   // Flickr can take a moment to show a tag it has just said OK to
// Removing a tag someone else added (#657, 3.41): its own kind of edit, never part of another one
export const THEIRS_GONE_NOTE = 'No longer has this tag from that person, so nothing was changed.'
export const THEIRS_STAYS_NOTE = 'Flickr still shows the tag on this photo.'
/** An edit that takes nothing off: an Add, one that keeps its tags and adds others, or a photo's own list saved with only new tags (#698). One limited to
 *  the oddly spelled photos never is: "Brooklyn" there stands for the photos typed "BRooklyn", so their spelling is fixed too (#740). */
export const addsOnly = (run: { from: string[]; to: string[]; kind?: string; limited?: boolean }): boolean => run.kind === 'add' || run.kind === 'group' || (!run.kind && !run.limited && keepsAndAdds(run.from, run.to)) || (run.kind === 'photo' && run.from.length === 0 && run.to.length > 0)
/** A spelling fix that also adds a tag, on the oddly spelled photos (#740): each photo is changed one tag at a time, and never by its whole list, which could split
 *  an older tag in two (#698). A photo whose spelling was right already (a "Joe's" row) only gets the new tag. */
const respellsAndAdds = (run: { from: string[]; to: string[]; kind?: string; limited?: boolean }): boolean => {
  if (run.kind || !run.limited) return false
  // Compared as they are saved: a name with a curly mark or a long dash is straightened first, and is still the same name (#743)
  const isOld = (t: string): boolean => run.from.some(f => sameTag(straightTag(t), straightTag(f)))
  return run.to.some(isOld) && run.to.some(t => !isOld(t))
}
/** What a half-done photo had before the edit: its first log, and any tag on it now that is in neither logged list. That one was added by hand while the
 *  edit was stopped, so it isn't the edit's own and Undo leaves it on (#742). */
const hadBefore = (current: readonly string[], before: readonly string[], after: readonly string[]): string[] =>
  [...before, ...current.filter(t => ![...before, ...after].some(x => x === t || sameTag(x, t)))]
/** Which of these words the photo has in no spelling. */
const missingFrom = (tags: readonly LiveTag[], words: readonly string[]): string[] => words.filter(w => !tags.some(t => t.raw === w || sameTag(t.raw, w) || (!!t.clean && t.clean === cleanTag(w))))
const KINDS: readonly string[] = ['', 'selected', 'photo', 'add', 'others', 'group']
/** An Undo left this photo alone because it changed since. It keeps its log, so Undo can still reach it (Vera, 3.45 rules 27 to 30). */
export const LEFT_SINCE_NOTE = 'Changed since, so it was left alone.'
/** The same, for one that had been cut off partway: the next Undo has to know that, or it could never finish it (code review, 3.45). */
export const LEFT_HALFWAY_NOTE = `${LEFT_SINCE_NOTE} It was partway through.`
export const leftSince = (note: string | undefined): boolean => note === LEFT_SINCE_NOTE || note === LEFT_HALFWAY_NOTE
export const OTHERS_NEW_NOTE = 'Changed. The new tag on this photo is one someone else added.'   // H4: the new spelling was already on the photo, added by another member
export const NO_OWNER_NOTE = "Couldn't tell which Flickr account is signed in, so nothing was changed. Sign out and back in, then try again."

export const NOT_CARRIED_NOTE = "Doesn't have this tag on Flickr."   // also how the finished screen finds those photos (#390)
// Clearing a leftover (#390): Flickr's search lists a photo under a tag the photo does not have. Putting the tag on and taking it off again makes the search
// correct itself. 'adding' is saved before the tag goes on, so a photo cut off in the middle is known to have it, and is finished first on Resume.
// An 'adding' photo with a note is one a Resume could not finish. Finish here may give up on it: it is then 'stuck', and named so the tag can be taken off by hand.
export type ClearState = 'todo' | 'adding' | 'cleared' | 'left' | 'failed' | 'dropped' | 'stuck'
export interface ClearRow { photoId: string; state: ClearState; add: string[]; before?: string[]; note?: string }
export const STUCK_MESSAGE = 'One photo may still have the added tag. Resume takes it off.'

// Three photos in a row that couldn't be saved pause the edit, as they pause a fix of titles (#774, #795; flickrSaid.ts): a lost connection must not use up the
// whole line. The photos nothing was changed on are done again after Resume, once: AGAIN_NOTE is on the ones that have had their second try coming.
const LIMIT_LOOK_MS = 15_000
export const AGAIN_NOTE = 'Tried again after a pause.'
class HalfwayStop extends StopEdit { constructor(readonly tag: string) { super(halfwayMessage(tag)) } }

// kind 'photo' (#559): from is the tags taken off one photo's list, to the tags put on; applied to the photo's tags as they are when it's written
// limited: goes only over the photos counted with an odd spelling, from a Health Check row (#740)
export interface EditRunInfo { id: number; from: string[]; to: string[]; state: TagEditState; kind?: TagEditKind; limited?: boolean }
export interface EditStore {
  createRun(from: string[], to: string[], photoIds: string[], kind?: TagEditKind, limited?: boolean): number
  getRun(runId: number): EditRunInfo | null
  nextRow(runId: number): EditRow | null                      // the next photo still to do (pending, or left half-done in 'writing')
  saveRow(runId: number, row: EditRow): void                 // never touches what missing() keeps
  statusOf(runId: number, photoId: string): RowStatus | null
  missing(runId: number, photoId: string): Lost[]
  setMissing(runId: number, photoId: string, list: Lost[]): void
  laterTouched?(runId: number): ReadonlySet<string>           // photos where a later edit changed one of the same tags and hasn't been undone
  undoRows(runId: number): EditRow[]                         // every photo that carries the edit, or may: changed, undofailed, unsure, or left in 'writing'
  counts(runId: number): { total: number; changed: number; skipped: number; tooMany: number; failed: number; undone: number; undoFailed?: number; leftSince?: number; unsure?: number; cutOff?: number; notReached?: number; missing?: string[]; missingAs?: { unsure: number; undoFailed: number }; othersTags?: number; notCarried?: number; clearing?: ClearCounts }   // othersTags: how many of the skipped carry tags added by someone else
  setState(runId: number, state: TagEditState, message?: string): void
  endHere(runId: number): void                                // done, keeping what's changed: the photos not reached are given up on
  nextClearRow(runId: number): ClearRow | null                // a photo cut off in the middle ('adding') first, then the ones still to do
  saveClearRow(runId: number, row: ClearRow): void
  pairsOn?(runId: number, photoId: string): { keep: string; add: string }[]      // a group (#330): the tags this photo should have, and what goes on beside each
  theirsOn?(runId: number, photoId: string): { tag: string; author: string }[]   // the tags a run may take off this photo, and who added each: fixed when it was confirmed (kind 'others')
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
  lost?: InRow                                      // how many failed one after another, carried on from the edit before (#774)
  shouldWait?: () => boolean                        // Flickr's hour is nearly used: an edit of several photos rests until it isn't (Vera, 3.44 rule 12)
}

const sameList = (a: readonly string[] | undefined, b: readonly string[]): boolean => !!a && a.length === b.length && a.every((t, i) => t === b[i])
const sameTags = (a: readonly string[], b: readonly string[]): boolean => sameList([...a].sort(), [...b].sort())

export class TagEditor {
  private flag: 'pause' | 'stop' | null = null
  private message = ''
  private resting = false
  private wake: (() => void) | null = null
  private outcome: 'ok' | 'bad' | 'aside' = 'aside'   // how the photo just done went, for the three in a row
  private writes = 0   // calls that change a photo, so the pace follows the calls made, not the photos (H1)
  private lastErr: unknown = null   // the last thing that went wrong with the photo in hand, or null when Flickr said OK each time
  private flickr: EditFlickr
  constructor(private store: EditStore, side: EditFlickr, private opts: EditorOptions) {
    const noted = async <T>(call: Promise<T>): Promise<T> => { try { return await call } catch (err) { this.lastErr = err; throw err } }
    this.flickr = { getTags: id => noted(side.getTags(id)), setTags: (id, tags) => noted(side.setTags(id, tags)), addTags: (id, tags) => noted(side.addTags(id, tags)), removeTag: (id, tag) => noted(side.removeTag(id, tag)) }
  }

  private sleep = (ms: number): Promise<void> => (this.opts.sleep ?? ((n: number) => new Promise<void>(r => setTimeout(r, n))))(ms)
  private now = (): number => (this.opts.now ?? Date.now)()

  progress(runId: number): TagEditProgress {
    const run = this.store.getRun(runId)
    const c = this.store.counts(runId)
    return { runId, state: run?.state ?? 'done', message: this.message, ...c, done: c.changed + c.skipped + c.tooMany + c.failed + (c.unsure ?? 0), removing: run ? run.to.length === 0 : false, from: run?.from, to: run?.to, ...(run?.kind ? { kind: run.kind } : {}), ...(this.resting ? { resting: true } : {}) }
  }
  private emit(runId: number): void { this.opts.onProgress?.(this.progress(runId)) }

  pause(): void { this.flag ??= 'pause'; this.wake?.() }
  stop(): void { this.flag = 'stop'; this.wake?.() }
  /** Which of the two was pressed, while the photo in hand is still being finished. */
  get ending(): 'pause' | 'stop' | null { return this.flag }

  /** Rests while Flickr's hour is nearly used. False once Pause or Stop is pressed meanwhile. */
  private async rested(runId: number, photos: number): Promise<boolean> {
    if (photos < 2 || !this.opts.shouldWait?.()) return true
    this.resting = true; this.emit(runId)
    while (!this.flag && this.opts.shouldWait()) await Promise.race([this.sleep(LIMIT_LOOK_MS), new Promise<void>(r => { this.wake = r })]).finally(() => { this.wake = null })
    this.resting = false; this.emit(runId)
    return !this.flag
  }
  /** The failures in a row. A photo's own page says how its save went, so those aren't counted with the queue's. */
  private inRow(kind?: TagEditKind): InRow { return (kind === 'photo' || kind === 'others' ? undefined : this.opts.lost) ?? newRow() }
  private noAnswer = false   // the last add got no answer from Flickr at least once
  private saidOwn = false    // Flickr turned the last add away for a reason of this photo's own
  private how(): 'ok' | 'bad' | 'aside' { return this.outcome === 'bad' && this.lastErr !== null && whyOf(this.lastErr) === 'own' ? 'aside' : this.outcome }   // the photo's own reason isn't one of three in a row
  private said(status: string): void { this.outcome = ['changed', 'undone', 'cleared'].includes(status) ? 'ok' : ['failed', 'unsure', 'undofailed'].includes(status) ? 'bad' : 'aside' }

  /** Goes through the photos still to do, then any leftovers queued for clearing. Returns when they are all done, or the run was paused or stopped, or Flickr said to stop. */
  async run(runId: number): Promise<void> {
    this.flag = null; this.message = ''
    this.store.setState(runId, 'running')
    this.emit(runId)
    // Someone else's tags take a read on each side of every removal, and an add takes three calls a photo, so a long one goes slower (Vera, 3.41)
    const info = this.store.getRun(runId)
    const photos = this.store.counts(runId).total
    const pace = info?.kind === 'others' ? 2 : info && addsOnly(info) ? addPace(photos) : 1
    let lost: EditRow[] = []   // the photos that failed one after another
    const bad = this.inRow(info?.kind)
    try {
      for (;;) {
        const row = this.store.nextRow(runId)
        const leftover = row ? null : this.store.nextClearRow(runId)
        if (!row && !leftover) { this.store.setState(runId, 'done'); break }   // nothing left: done, even if Pause was pressed during the last photo
        if (this.flag === 'pause') { this.store.setState(runId, 'paused'); break }
        // Stop ends it here and keeps what's done, but a photo left partway through its change is finished first
        if (this.flag === 'stop' && row?.status !== 'writing' && leftover?.state !== 'adding') { this.store.endHere(runId); break }
        if (!this.flag && !(await this.rested(runId, photos))) continue
        const started = this.now(), w0 = this.writes
        this.outcome = 'aside'; this.lastErr = null
        if (row) await this.one(runId, row)
        else if (leftover) await this.clearOne(runId, leftover)
        const how = this.how()
        if (how === 'ok') { bad.n = 0; lost = [] }
        if (how === 'bad') {
          if (row) lost.push(row)
          if (another(bad, this.lastErr)) {
            // Only ones nothing was sent for or Flickr said no to (one that may still land is 'unsure', which Undo looks at), and only once each, so photos that can never be read don't hold up the rest for ever
            const again = lost.filter(r => r.status === 'pending' && r.note !== AGAIN_NOTE && this.store.statusOf(runId, r.photoId) === 'failed')
            for (const r of again) this.store.saveRow(runId, { photoId: r.photoId, status: 'pending', note: AGAIN_NOTE })
            throw new StopEdit(threeInRow(bad, { kind: 'tags', again: again.length > 0 }))
          }
        }
        this.emit(runId)
        // At least one pace per photo, and one more for each extra change sent (clearing sends two; one tag at a time can send three)
        const wait = this.opts.paceMs * pace * Math.max(1, this.writes - w0) - (this.now() - started)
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
    this.at(runId, row.photoId)
    await this.oneRow(runId, row)
    await this.settle()
  }
  private async oneRow(runId: number, row: EditRow): Promise<void> {
    const run = this.store.getRun(runId)
    if (!run) return
    const save = (r: Partial<EditRow> & { status: RowStatus }): void => { this.said(r.status); this.store.saveRow(runId, { photoId: row.photoId, before: row.before, after: row.after, ...r }) }
    let tags: EditableTag[]
    // A photo left half-done was logged and maybe saved: nothing found on picking it up may take it out of Undo's reach (#396)
    const halfDone = row.status === 'writing' && !!row.before && !!row.after
    try { tags = await this.flickr.getTags(row.photoId) } catch (err) {
      if (err instanceof StopEdit) throw err
      if (halfDone && this.here.lost.length > 0) { save({ status: 'writing', note: TRIED_NOTE }); throw new HalfwayStop(this.here.lost[0][0]) }   // without its tag: never "done"
      save({ status: halfDone ? 'unsure' : 'failed', note: err instanceof Error ? err.message : "Couldn't read this photo's tags." })
      return
    }
    const owner = this.opts.ownerNsid
    if (!owner) { save({ status: halfDone ? 'unsure' : 'failed', note: NO_OWNER_NOTE }); return }   // never written to when it can't be told whose it is (W5)
    // A kind this version doesn't know is never run as an ordinary edit (Vera, 3.41 W2)
    if (!KINDS.includes(run.kind ?? '')) { save({ status: 'failed', note: "This version of FlickrFetch doesn't know this kind of edit, so nothing was changed." }); return }
    if (run.kind === 'others') { await this.oneOthers(runId, row, this.live(tags)); return }
    if (run.kind === 'group') { await this.oneGroup(runId, row, run, this.live(tags)); return }
    // An edit that keeps its tags and only adds others is an add: the photo's other tags are never sent, so Flickr can't split one of them in two (#698)
    if (addsOnly(run)) { await this.oneAdd(runId, row, run, this.live(tags)); return }
    // Saving the whole list would erase tags other people added (flickr-quirks, Editing 9), so those photos are changed one tag at a time
    if (hasOthersTags(tags, owner) || respellsAndAdds(run) || (row.status === 'writing' && (row.note === PER_TAG_NOTE || row.note === TRIED_NOTE))) { await this.onePerTag(runId, row, run, this.live(tags)); return }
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
    const before = row.status === 'writing' && row.before ? hadBefore(current, row.before, row.after ?? []) : current   // the first log of a photo is kept: it is what Undo returns to
    save({ status: 'writing', before, after: edit.next })      // logged before the write, so a stop in the middle can be picked up or undone
    try { await this.setAll(row.photoId, edit.next) } catch (err) {
      if (err instanceof StopEdit) throw err
      // A save with no good answer may have gone through all the same, so the photo is read to find out (#349)
      const note = err instanceof Error ? err.message : "Couldn't save this photo's tags."
      let now: string[] | null = null
      try { now = (await this.flickr.getTags(row.photoId)).map(t => t.raw) } catch (again) { if (again instanceof StopEdit) throw again }
      const plan = now ? undoPlan(now, before, edit.next) : null
      // Deleted, or refused, and it can't be read either: Flickr's no still means nothing was changed
      if ((plan?.kind === 'nothing' || !now) && answered(err)) save({ status: err instanceof TagLimitError ? 'toomany' : 'failed', before: undefined, after: undefined, note })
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
  private async perTag(photoId: string, target: string[], justRead?: LiveTag[]): Promise<{ ok: true; tags: LiveTag[] } | { ok: false; limit?: true; own?: true; note: string }> {
    const owner = this.opts.ownerNsid
    // The read made a moment ago for this same photo is used for the first plan, instead of asking Flickr twice in a row (#667, Vera N7)
    let tags = justRead ?? await this.read(photoId)
    const adds = perTagPlan(tags, target, owner).adds
    if (adds.length > 0) {
      this.writes++
      try { await this.flickr.addTags(photoId, adds) } catch (err) { if (err instanceof TagLimitError) return { ok: false, limit: true, note: 'Would pass 75 tags.' }; if (this.here.lost.length === 0 || err instanceof StopEdit) throw err }
      tags = await this.read(photoId)
      for (const m of perTagPlan(tags, target, owner).adds) {
        const twin = tags.find(t => !t.machine && !target.includes(t.raw) && (sameTag(t.raw, m) || (!!t.clean && t.clean === cleanTag(m))))
        if (!twin) {
          // Not on the photo in any spelling: Flickr may only be slow to show it, so it is waited for and tried once more. On a photo picked up after a
          // stop that is already without the old spelling, that one goes back if this one won't, and if neither shows the run pauses again (Vera, 3.41)
          const now = await this.addAndSee(photoId, [m])
          if (now) { tags = now; continue }
          for (const [old, as] of [...this.here.lost]) if (as === m && !(await this.addAndSee(photoId, [old]))) throw new HalfwayStop(old)
          return { ok: false, note: `Flickr wouldn't save the spelling “${m}”, so this photo wasn't changed.` }
        }
        if (twin.author !== owner) return { ok: false, own: true, note: `Someone else added this tag to this photo as “${twin.raw}”, so it wasn't changed.` }
        this.mark([twin.raw, m])   // written down first
        await this.removeOne(photoId, twin)
        // Between taking off the old spelling and adding the new one the photo is without the tag: the add is tried twice, and if it doesn't show up on
        // the photo, the old spelling goes back. If even that doesn't show, the run pauses with the photo marked, and Resume finishes it (Vera N1, N2, #730)
        const now = await this.addAndSee(photoId, [m])
        if (!now) {
          if (!(await this.addAndSee(photoId, [twin.raw]))) throw new HalfwayStop(twin.raw)
          return { ok: false, note: `Flickr wouldn't save the spelling “${m}”, so this photo wasn't changed.` }
        }
        tags = now
      }
      // Nothing comes off until every new spelling is on the photo (Vera N1)
      if (perTagPlan(tags, target, owner).adds.length > 0) return { ok: false, note: `Flickr wouldn't save the new spelling, so this photo wasn't changed.` }
    }
    const removes = perTagPlan(tags, target, owner).removes
    for (const t of removes) await this.removeOne(photoId, t)
    if (removes.length > 0) tags = await this.read(photoId)
    return reached(tags, target, owner) ? { ok: true, tags } : { ok: false, note: "This photo's tags didn't come out as planned. Press Undo to put them back." }
  }

  // ── The tags this photo is without right now (#730) ──
  private here: { runId: number; photoId: string; lost: Lost[] } = { runId: 0, photoId: '', lost: [] }
  private at(runId: number, photoId: string): void { this.here = { runId, photoId, lost: this.store.missing(runId, photoId) } }
  private keepLost(lost: Lost[]): void { this.here.lost = lost; this.store.setMissing(this.here.runId, this.here.photoId, lost) }
  private mark(l: Lost): void { if (!this.here.lost.some(x => x[0] === l[0])) this.keepLost([...this.here.lost, l]) }
  /** These tags were added and are seen on the photo: the ones they stand for are no longer missing. */
  private clearSeen(added: readonly string[]): void {
    const left = this.here.lost.filter(([tag, as]) => !added.some(t => t === tag || t === as))
    if (left.length !== this.here.lost.length) this.keepLost(left)
  }
  /** Looks for the missing tags. Two reads a moment apart must both show one before it counts as there, since Flickr can still show a tag just taken off. */
  private async settle(): Promise<void> {
    for (let look = 0; look < 2 && this.here.lost.length > 0; look++) {
      if (look) await this.sleep(SHOW_WAIT_MS)
      let now: LiveTag[]
      try { now = await this.read(this.here.photoId) } catch { return }   // not known: it stays written down
      const there = (l: Lost): boolean => missingFrom(now, l).length < 2
      if (!this.here.lost.some(there)) return
      if (look) this.keepLost(this.here.lost.filter(l => !there(l)))
    }
  }

  /** Adds tags and looks: done only when a read shows every one under the owner's own account, since Flickr can say OK to a tag that never appears
   *  (flickr-quirks, Editing 12) and someone else's copy isn't ours (#730). Looks twice, then tries once more. Null when they didn't go on. */
  private async addAndSee(photoId: string, tags: string[], anySpelling = false): Promise<LiveTag[] | null> {
    for (let tries = 0; tries < 2; tries++) {
      this.writes++
      try { await this.flickr.addTags(photoId, tags) } catch (err) { if (err instanceof StopEdit) throw err }   // it may have gone through all the same: look
      for (let look = 0; look < 2; look++) {
        if (look) await this.sleep(SHOW_WAIT_MS)
        let now: LiveTag[]
        try { now = await this.read(photoId) } catch (err) { if (err instanceof StopEdit) throw err; continue }
        if (tags.every(t => now.some(x => x.author === this.opts.ownerNsid && (x.raw === t || (anySpelling && !!x.clean && x.clean === cleanTag(t)))))) { this.clearSeen(tags); return now }
      }
    }
    return null
  }

  /** Takes off one tag another member added. Only an edit of kind 'others' comes here, for a tag on its fixed list, by the id read from this photo just now
   *  (Vera, 3.41 rules 1 and 5). */
  private async removeTheirs(photoId: string, t: LiveTag, author: string): Promise<void> {
    if (!this.opts.ownerNsid || !author || t.author !== author || author === this.opts.ownerNsid || t.machine || !idBelongsTo(t.id, photoId)) throw new Error("Couldn't be sure whose tag this is, so nothing was changed.")
    this.writes++
    await this.flickr.removeTag(photoId, t.id)
  }

  /** One photo of a run that takes off tags someone else added. Each one is read again just before and just after, and only a tag seen to be gone counts.
   *  The log's "before" is the words this run took off, which is what Put back as my tags adds. */
  private async oneOthers(runId: number, row: EditRow, live: LiveTag[]): Promise<void> {
    const list = this.store.theirsOn?.(runId, row.photoId) ?? []
    const save = (status: RowStatus, words: string[], note?: string): void => { this.said(status); this.store.saveRow(runId, { photoId: row.photoId, status, ...(words.length ? { before: words, after: [] } : {}), note }) }
    const on = (tags: LiveTag[], w: { tag: string; author: string }): LiveTag | undefined => tags.find(t => t.raw === w.tag && t.author === w.author && !t.machine)
    // Picked up after a stop: a word written down before its removal and now gone was taken off by this run
    const off = (row.status === 'writing' ? row.before ?? [] : []).filter(w => !live.some(t => t.raw === w))
    let note = '', stays = 0, now = live, fresh = true
    for (const w of list) {
      if (off.includes(w.tag)) continue
      if (!fresh) now = await this.read(row.photoId)
      const t = on(now, w)
      if (!t) { note ||= THEIRS_GONE_NOTE; continue }
      save('writing', [...off, w.tag])   // written down before it comes off, so a stop in the middle is known
      fresh = false
      try {
        await this.removeTheirs(row.photoId, t, w.author)
      } catch (err) {
        if (err instanceof StopEdit) throw err
        note = err instanceof Error ? err.message : "Couldn't take this tag off."   // it may have gone through all the same: look
      }
      let gone = false
      for (let look = 0; look < 2 && !gone; look++) {
        if (look) await this.sleep(SHOW_WAIT_MS)
        try { now = await this.read(row.photoId) } catch (err) {
          if (err instanceof StopEdit) throw err
          if (look) { save('unsure', [...off, w.tag], "Flickr gave no answer, so it isn't known whether the tag came off."); return }
          continue
        }
        gone = !on(now, w)
        fresh = true
      }
      if (gone) off.push(w.tag); else { stays++; note ||= THEIRS_STAYS_NOTE }
      save('writing', off)
    }
    if (off.length > 0) save('changed', off, stays ? note || THEIRS_STAYS_NOTE : undefined)
    else save(stays ? 'failed' : 'skipped', [], note || THEIRS_GONE_NOTE)
  }

  /** Put back as my tags: adds the words a run took off, under the owner's own name. It only ever adds, and leaves out a word that is on the photo again. */
  private async putBackAsMine(row: EditRow, save: (r: Partial<EditRow> & { status: RowStatus }) => void, cannot: (note: string) => void, live: LiveTag[]): Promise<void> {
    const same = (t: LiveTag, w: string): boolean => t.raw === w || sameTag(t.raw, w) || (!!t.clean && t.clean === cleanTag(w))
    const words = (row.before ?? []).filter(w => !live.some(t => same(t, w)))
    if (words.length === 0) {
      // All there already. Only when they're yours is that "put back"; if one is someone else's, say so, or that it never came off (Vera)
      if ((row.before ?? []).every(w => live.some(t => same(t, w) && t.author === this.opts.ownerNsid))) save({ status: 'undone' })
      else if (row.status === 'writing' || row.status === 'unsure') save({ status: 'failed', before: undefined, after: undefined, note: THEIRS_STAYS_NOTE })
      else cannot('Someone else added this tag to the photo again, so it wasn’t added as yours.')
      return
    }
    if (quotedTags(words).length > 0) { cannot(`${QUOTE_NOTE}.`); return }
    if (live.length + words.length > MAX_TAGS_PER_PHOTO) { cannot('Would pass 75 tags.'); return }
    if (await this.addAndSee(row.photoId, words, true)) save({ status: 'undone' })
    else cannot(`Flickr wouldn't put ${words.length === 1 ? 'the tag' : 'the tags'} back on this photo.`)
  }

  /** Adds tags, trying once more after a plain failure. False when they didn't go on (a StopEdit from Flickr still stops the run). */
  private async addSafely(photoId: string, tags: string[]): Promise<boolean> {
    this.noAnswer = false; this.saidOwn = false
    for (let tries = 0; tries < 2; tries++) {
      this.writes++
      try { await this.flickr.addTags(photoId, tags); return true } catch (err) {
        if (err instanceof StopEdit) throw err
        if (!answered(err)) this.noAnswer = true; else if (whyOf(err) === 'own') this.saidOwn = true   // the photo is gone, say: it can't be read after either
        try { if ((await this.read(photoId)).some(t => tags.includes(t.raw))) return true } catch (again) { if (again instanceof StopEdit) throw again }   // it may have gone through
      }
    }
    return false
  }

  /** Add tag (#412) and Add tags (#145): tags put on one photo with addTags, so nothing else on the photo is ever sent (Vera, 3.39 W2). Done only when
   *  a read shows them, and the log keeps only the tags that really went on, so Undo never takes off one the photo had before. */
  private async oneAdd(runId: number, row: EditRow, run: EditRunInfo, live: LiveTag[]): Promise<void> {
    const save = (r: Partial<EditRow> & { status: RowStatus }): void => { this.said(r.status); this.store.saveRow(runId, { photoId: row.photoId, before: row.before, after: row.after, ...r }) }
    const owner = this.opts.ownerNsid
    const wanted = run.to.filter(t => t.trim())
    const current = live.map(t => t.raw)
    // An edit that keeps a tag and adds another reaches only photos that still have the tag (#698)
    if (row.status !== 'writing' && run.from.length > 0 && !current.some(t => run.from.some(f => sameTag(t, f)))) { save({ status: 'skipped', note: NOT_CARRIED_NOTE }); return }
    const has = (tags: LiveTag[], tag: string): LiveTag | undefined => tags.find(t => t.raw === tag || sameTag(t.raw, tag) || (!!t.clean && t.clean === cleanTag(tag)))
    const resumed = row.status === 'writing'
    if (wanted.length === 0) { save({ status: 'failed', note: "No tag was given, so nothing was changed." }); return }
    const before = resumed && row.before ? row.before : current
    const missing = wanted.filter(t => !has(live, t))
    if (missing.length === 0) { save(resumed ? { status: 'changed' } : { status: 'skipped', note: 'Already has these tags.' }); return }
    const quoted = quotedTags(missing)
    if (quoted.length > 0) { save({ status: 'skipped', note: `${QUOTE_NOTE}: ${quoted.join(', ')}.` }); return }   // #394
    if (live.length + missing.length > MAX_TAGS_PER_PHOTO) { save({ status: 'toomany', note: 'Would pass 75 tags.' }); return }
    // Kept with every 'unsure' below, or Undo would have nothing to go by; on a Resume it also names the tags that went on before the stop (Vera, 3.41)
    const log = { before, after: [...before, ...wanted.filter(t => !before.some(b => b === t || sameTag(b, t)))] }
    save({ status: 'writing', ...log, note: PER_TAG_NOTE })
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
      save(!this.noAnswer && (now || this.saidOwn) ? { status: 'failed', before: undefined, after: undefined, note: `Flickr wouldn't add ${missing.length === 1 ? 'the tag' : 'the tags'} to this photo.` } : { status: 'unsure', ...log, note: `${PER_TAG_NOTE}: Flickr gave no answer, so it isn't known whether ${missing.length === 1 ? 'the tag' : 'the tags'} went on.` })
      return
    }
    // One failed look must not stop the whole run (code review, 3.41): this photo is marked as not known, and Undo checks it
    let now: LiveTag[]
    try { now = await this.read(row.photoId) } catch (err) {
      if (err instanceof StopEdit) throw err
      save({ status: 'unsure', ...log, note: `${PER_TAG_NOTE}: Flickr gave no answer, so it isn't known whether ${missing.length === 1 ? 'the tag' : 'the tags'} went on. Press Undo to take off any that did.` })
      return
    }
    const got = landed(now)
    if (got.length === 0) { save({ status: 'unsure', ...log, note: `${PER_TAG_NOTE}: ${missing.length === 1 ? "The tag didn't" : "The tags didn't"} show up on the photo after saving. Press Undo to take off any that went on.` }); return }
    done(now, got)
  }

  /** One photo of a group (#330): the plain spelling of each of its tags goes on beside it, all in one call. Only for the tags it still has, and never its whole
   *  tag list (Vera, rules 25 to 27). */
  private async oneGroup(runId: number, row: EditRow, run: EditRunInfo, live: LiveTag[]): Promise<void> {
    const on = (t: string): boolean => live.some(l => sameTag(l.raw, t)), pairs = this.store.pairsOn?.(runId, row.photoId) ?? []
    // Picked up after a stop: one that went on already still belongs to the edit, so Undo can take it off
    const to = pairs.filter(p => on(p.keep) || (row.status === 'writing' && on(p.add))).map(p => p.add).filter((t, i, all) => all.findIndex(x => cleanTag(x) === cleanTag(t)) === i)   // two of its tags may want the same one
    if (to.length === 0) {
      this.said('skipped')
      this.store.saveRow(runId, { ...row, status: row.status === 'writing' && row.before && row.after ? 'unsure' : 'skipped', note: NOT_CARRIED_NOTE })
      return
    }
    await this.oneAdd(runId, row, { ...run, from: [], to }, live)
  }

  /** One photo that carries someone else's tags: the same edit, sent one tag at a time. Their tags are never taken off (W1). */
  private async onePerTag(runId: number, row: EditRow, run: EditRunInfo, live: LiveTag[]): Promise<void> {
    const save = (r: Partial<EditRow> & { status: RowStatus }): void => { this.said(r.status); this.store.saveRow(runId, { photoId: row.photoId, before: row.before, after: row.after, ...r }) }
    const owner = this.opts.ownerNsid
    const current = live.map(t => t.raw)
    let before: string[], target: string[]
    if (row.status === 'writing' && row.before && row.after) {
      // Picked up after a stop: the logged change is applied to the photo as it is now, so a tag added on Flickr since stays (W2, Vera N3)
      before = hadBefore(current, row.before, row.after)
      target = applyPhotoEdit(current, row.before.filter(t => !row.after!.includes(t)), row.after.filter(t => !row.before!.includes(t))).next
      // Stopped by an older FlickrFetch, which wrote nothing down: an old spelling is off and its new one isn't on
      const adds = perTagPlan(live, target, owner).adds
      for (const old of missingFrom(live, before.filter(t => !target.includes(t)))) { const as = adds.find(a => sameTag(a, old)); if (as) this.mark([old, as]) }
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
    const w0 = this.writes, hadLost = this.here.lost.length > 0
    try {
      const r = await this.perTag(row.photoId, target, resumed ? undefined : live)
      if (r.ok) {
        this.clearSeen(target)
        const viaOthers = target.some(t => !before.includes(t) && r.tags.some(x => x.raw === t && x.author !== owner))
        save({ status: 'changed', before, after: target, note: viaOthers ? OTHERS_NEW_NOTE : undefined })
        return
      }
      const wasLost = this.here.lost.length > 0
      await this.settle()
      if (this.here.lost.length > 0) throw new HalfwayStop(this.here.lost[0][0])   // left without a tag: never "done", so the run pauses and names it
      let wrote = resumed || this.writes > w0 + (r.limit ? 1 : 0)
      if (wrote && (!resumed || wasLost || hadLost)) { try { if (reached(await this.read(row.photoId), before, owner)) wrote = false } catch (again) { if (again instanceof StopEdit) throw again } }   // put back as it was
      if (!wrote) save({ status: r.limit ? 'toomany' : 'failed', before: undefined, after: undefined, note: r.note })
      else save({ status: 'unsure', before, after: target, note: `${PER_TAG_NOTE}: ${r.note}` })
      if (r.own) this.outcome = 'aside'
    } catch (err) {
      if (err instanceof HalfwayStop && resumed) save({ status: 'writing', before, after: target, note: TRIED_NOTE })   // Resume couldn't finish it: Finish here may give up
      if (err instanceof StopEdit) throw err   // stays 'writing': Resume works out what's left
      const note = err instanceof Error ? err.message : "Couldn't save this photo's tags."
      let now: LiveTag[] | null = null
      try { now = await this.read(row.photoId) } catch (again) { if (again instanceof StopEdit) throw again }
      if (now && reached(now, target, owner)) { this.clearSeen(target); save({ status: 'changed', before, after: target, note: undefined }); return }
      await this.settle()
      if (this.here.lost.length > 0) {
        if (resumed) save({ status: 'writing', before, after: target, note: TRIED_NOTE })
        throw new HalfwayStop(this.here.lost[0][0])
      }
      if (now && !resumed && reached(now, before, owner) && (this.writes === w0 || answered(err))) save({ status: 'failed', before: undefined, after: undefined, note })
      else save({ status: 'unsure', before, after: target, note: `${PER_TAG_NOTE}: ${note}` })
    }
  }

  /** One leftover (#390): the tag goes on and comes off again, so the photo ends with the tags it had. The tag is never taken off a photo that had it before. */
  private async clearOne(runId: number, row: ClearRow): Promise<void> {
    const save = (r: Partial<ClearRow>): void => { if (r.state) this.said(r.state); this.store.saveClearRow(runId, { ...row, ...r }) }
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
    const goesOn = this.store.getRun(runId)?.state === 'stopped'   // an Undo that paused: the photos it has left alone are done with
    const rows = this.store.undoRows(runId).filter(r => !(goesOn && leftSince(r.note)))
    for (const r of rows) if (leftSince(r.note)) { r.note = r.note === LEFT_HALFWAY_NOTE ? PER_TAG_NOTE : undefined; this.store.saveRow(runId, r) }   // looked at again: whatever changed it may be undone by now
    this.store.setState(runId, 'undoing')
    this.emit(runId)
    const later = this.store.laterTouched?.(runId)
    const bad = this.inRow(this.store.getRun(runId)?.kind)
    try {
      for (const row of rows) {
        if (!this.flag) await this.rested(runId, rows.length)
        const flag = this.flag as 'pause' | 'stop' | null
        if (flag === 'pause') { this.store.setState(runId, 'stopped'); this.emit(runId); return }   // Resume goes on putting them back
        if (flag === 'stop' && this.store.missing(runId, row.photoId).length === 0) { this.store.endHere(runId); this.emit(runId); return }
        if (later?.has(row.photoId)) { this.leave(runId, row); this.emit(runId); continue }   // known without asking Flickr
        const started = this.now(), w0 = this.writes
        this.outcome = 'aside'; this.lastErr = null
        await this.putBack(runId, row)
        const how = this.how()
        if (how === 'ok') bad.n = 0; else if (how === 'bad' && another(bad, this.lastErr)) throw new StopEdit(threeInRow(bad, { kind: 'tags', back: true }))
        this.emit(runId)
        const wait = this.opts.paceMs * Math.max(1, this.writes - w0) - (this.now() - started)
        if (wait > 0) await this.sleep(wait)
      }
      this.store.setState(runId, 'undone')   // a photo that could not be put back stays marked, and Undo can be tried again for it
    } catch (err) {
      if (!(err instanceof StopEdit)) throw err
      this.message = err instanceof HalfwayStop ? halfwayMessage(err.tag) : err.message
      this.store.setState(runId, 'stopped', this.message)
    }
    this.emit(runId)
  }

  private leave(runId: number, row: EditRow): void { this.store.saveRow(runId, { ...row, status: 'changed', note: row.status === 'writing' || row.note?.startsWith(PER_TAG_NOTE) ? LEFT_HALFWAY_NOTE : LEFT_SINCE_NOTE }); this.outcome = 'aside' }
  private async putBack(runId: number, row: EditRow): Promise<void> {
    this.at(runId, row.photoId)
    await this.putBackRow(runId, row)
    await this.settle()   // what it is still without stays written down, whatever the photo is marked as
  }
  private async putBackRow(runId: number, row: EditRow): Promise<void> {
    const save = (r: Partial<EditRow> & { status: RowStatus }): void => { this.said(r.status); this.store.saveRow(runId, { ...row, note: undefined, ...r }) }
    const mayNotHave = row.status === 'writing' || row.status === 'unsure'
    // One that cannot be put back keeps its log. If it was never certain the edit reached it, it stays that way.
    const cannot = (note: string, aside = true): void => { save({ status: mayNotHave ? 'unsure' : 'undofailed', note }); if (aside) this.outcome = 'aside' }   // aside: a reason of this photo's own, so it isn't one of three in a row
    if (!row.before || !row.after) { save({ status: 'undone' }); return }
    let tags: EditableTag[]
    try { tags = await this.flickr.getTags(row.photoId) } catch (err) {
      if (err instanceof StopEdit) throw err
      cannot(err instanceof Error ? err.message : "Couldn't read this photo's tags.", whyOf(err) === 'own')
      return
    }
    const run = this.store.getRun(runId)
    if (!KINDS.includes(run?.kind ?? '')) { cannot("This version of FlickrFetch doesn't know this kind of edit, so nothing was changed."); return }
    if (run?.kind === 'others') {
      if (!this.opts.ownerNsid) { cannot(NO_OWNER_NOTE); return }
      await this.putBackAsMine(row, save, cannot, this.live(tags))
      return
    }
    const plan = undoPlan(tags.map(t => t.raw), row.before, row.after)
    if (plan.kind === 'nothing' && this.here.lost.length > 0) { await this.settle(); if (this.here.lost.length > 0) { cannot("Couldn't put this photo's tags back."); return } }
    if (plan.kind === 'nothing') { save(mayNotHave ? { status: 'failed', before: undefined, after: undefined, note: 'Was not saved.' } : { status: 'undone' }); this.outcome = 'ok'; return }   // it was read, and it's already right
    // One cut off partway through this edit or its Undo is finished; any other has to be as the edit left it (Vera, 3.45 rule 28)
    // For a group, the tag each new one was put beside is told from the photo's own before and after, so it works after a restore too (rule 32)
    const kept = run?.kind === 'group' ? row.before.filter(b => row.after!.some(a => !row.before!.includes(a) && onlyAccentsDiffer(a, b))) : run && !run.kind && addsOnly(run) ? run.from : []
    const has = tags.map(t => t.raw)
    // The note of a photo done one tag at a time can stay on it for months, so the photo itself has to look halfway too
    const partway = this.here.lost.length > 0 || ((row.status === 'writing' || !!row.note?.startsWith(PER_TAG_NOTE)) && looksHalfway(has, row.before, row.after))
    if (partway ? keptGone(has, row.before, kept) : changedSince(has, row.before, row.after, kept)) { this.leave(runId, row); return }
    if (plan.kind === 'toomany') { cannot('Would pass 75 tags.'); return }
    const owner = this.opts.ownerNsid
    if (!owner) { cannot(NO_OWNER_NOTE); return }
    if (hasOthersTags(tags, owner) || (!!run && (addsOnly(run) || respellsAndAdds(run)))) {
      // Put back one tag at a time, so other people's tags stay; one of theirs is never taken off (W6). An Add is always undone this way: only the tag
      // it put on comes off, by its id, and only if it's yours (Vera, 3.39 W2)
      const live = this.live(tags), current = live.map(t => t.raw)
      const theirs = live.filter(t => t.author !== owner && !plan.next.includes(t.raw))
      if (theirs.length > 0) { cannot(`Someone else added ${theirs.map(t => `“${t.raw}”`).slice(0, 3).join(', ')} to this photo after the edit, so it wasn't put back.`); return }
      if (quotedTags(plan.next.filter(t => !current.includes(t))).length > 0) { cannot(`${QUOTE_NOTE}.`); return }   // #394
      this.store.saveRow(runId, { ...row, note: PER_TAG_NOTE })   // so one cut off with some of its tags back is finished next time, not taken for one that changed since
      const w0 = this.writes, half = (note: string): string => (this.writes > w0 ? `${PER_TAG_NOTE}: ${note}` : note)
      try {
        const r = await this.perTag(row.photoId, plan.next, live)
        if (r.ok) { this.clearSeen(plan.next); save({ status: 'undone' }) } else cannot(half(r.note))
      } catch (err) {
        if (err instanceof StopEdit) throw err
        cannot(half(err instanceof Error ? err.message : "Couldn't put this photo's tags back."), false)
      }
      return
    }
    if (quotedTags(plan.next).length > 0) { cannot(`${QUOTE_NOTE}.`); return }   // #394
    try { await this.setAll(row.photoId, plan.next) } catch (err) {
      if (err instanceof StopEdit) throw err
      cannot(err instanceof Error ? err.message : "Couldn't put this photo's tags back.", false)
      return
    }
    save({ status: 'undone' })
  }
}
