import { another, FAILS, newRow, StopEdit, threeInRow, whyOf, type InRow } from './flickrSaid'
export { THREE_FAILED, THREE_NOT_BACK } from './flickrSaid'
import { saveText, undoText, NOT_YOURS, UNDOABLE, type TextFlickr, type TextLog, type Wait } from './textEditRun'
import { TITLE_PACE_MS, type TitleBatchState, type TitleDone } from '../shared/titleBatch'
import type { PhotoText } from '../shared/types'

// Runs a fix of many titles, one photo at a time (#372, 3.42), and puts one back. Its own small engine, apart from tag edits: each photo goes through the
// same save and Undo as a title you change by hand (textEditRun.ts). The list was worked out and saved before the first call, and only a photo that still
// has exactly the title that was shown in the check is changed (Vera, docs/reviews/security-3.42-start.md). Flickr, the log and the list are passed in,
// so this is tested without any of them.

// todo: not reached yet. sending: written down before the save, so a stop in the middle is known. right: Flickr already had the new title, so it isn't ours
// to undo. changed: another title since the check. undoing/undofail: an Undo that hasn't been seen to work; both can be tried again. kept: an Undo left it alone.
export type TitleRowState = 'todo' | 'sending' | 'saved' | 'unsure' | 'right' | 'changed' | 'gone' | 'failed' | 'dropped' | 'undone' | 'undofail' | 'kept'
export const CAN_UNDO: readonly TitleRowState[] = ['saved', 'unsure', 'sending', 'undofail', 'kept']   // kept too: once whatever changed it is put back, this Undo can reach it (Vera, 3.45 rule 30)
export interface TitleRow { seq: number; photoId: string; before: string; after: string; state: TitleRowState; editId: number | null; tries: number }

export interface TitleStore {
  next(batchId: number): TitleRow | null                      // one cut off in the middle first, then the next one to do
  undoRows(batchId: number): TitleRow[]                       // the ones Undo should look at; any it couldn't put back last time come last
  save(batchId: number, row: TitleRow): void
  setState(batchId: number, state: TitleBatchState, message?: string): void
}
export interface TitleRunOptions {
  ownerNsid: string
  line: <T>(job: () => Promise<T>) => Promise<T>    // runs one photo in the save queue, once nothing else is waiting there, so a title saved by hand goes first
  shouldWait?: () => boolean                        // Flickr's hour is nearly used
  noted?: (photoId: string, text: PhotoText) => void
  lost?: InRow                                      // how many failed one after another, carried on from the edit before (#774)
  onChange?: (now: { waiting: boolean; last?: TitleDone }) => void
  sleep?: Wait
  now?: () => number
}

const LIMIT_LOOK_MS = 15_000
export const descriptionMoved = (title: string): string => `The description of “${title}” has changed too, and FlickrFetch only changes titles, so it paused. Check that photo on Flickr, then press Resume.`

export class TitleBatchRunner {
  private flag: 'pause' | 'stop' | null = null
  private wake: (() => void) | null = null
  private done: TitleDone | undefined   // the photo just done
  private stopped = ''         // Flickr said stop: slow down, a sign-in taken back, no permission
  constructor(private store: TitleStore, private log: TextLog, private flickr: TextFlickr, private opts: TitleRunOptions) {}

  pause(): void { this.flag ??= 'pause'; this.wake?.() }
  stop(): void { this.flag = 'stop'; this.wake?.() }
  /** Which of the two was pressed, while the photo in hand is still being finished. */
  get ending(): 'pause' | 'stop' | null { return this.flag }

  private now = (): number => (this.opts.now ?? Date.now)()
  private wait: Wait = ms => (this.opts.sleep ?? ((n: number) => new Promise<void>(r => setTimeout(r, n))))(ms)
  /** Waits, unless Pause or Stop is pressed meanwhile. */
  private rest(ms: number): Promise<void> {
    if (ms <= 0 || this.flag) return Promise.resolve()
    return Promise.race([this.wait(ms), new Promise<void>(r => { this.wake = r })]).finally(() => { this.wake = null })
  }
  // Every call to Flickr notes a stop, because a save keeps going after one to find out what happened
  private side: TextFlickr = {
    read: async id => { try { return await this.flickr.read(id) } catch (err) { this.noteStop(err); throw err } },
    write: async (id, change) => { try { await this.flickr.write(id, change) } catch (err) { this.noteStop(err); throw err } }
  }
  private noteStop(err: unknown): void { this.lastErr = err; if (err instanceof StopEdit) this.stopped = err.message }
  private lastErr: unknown = null   // the last thing that went wrong with the photo in hand, or null when Flickr said OK each time
  private failed: TitleRow[] = []   // the ones that couldn't be saved, one after another
  private own = (): boolean => this.lastErr !== null && whyOf(this.lastErr) === 'own'   // the photo's own reason (it's deleted, say): not one of three in a row

  /** Both ways: one photo after another until the list ends, or a pause. work says whether the photo went well, badly, or doesn't count. */
  private async go(batchId: number, way: 'run' | 'undo', nextRow: () => TitleRow | null, work: (row: TitleRow) => Promise<'ok' | 'bad' | 'aside' | { pause: string }>): Promise<boolean> {
    const held = way === 'run' ? 'paused' : 'undopaused'
    this.store.setState(batchId, way === 'run' ? 'running' : 'undoing')
    this.opts.onChange?.({ waiting: false })
    const bad = this.opts.lost ?? newRow()
    for (;;) {
      if (!nextRow()) return true   // the end of the list, even when Pause was pressed on the last photo
      if (this.flag) { this.store.setState(batchId, this.flag === 'stop' ? 'done' : held); return false }
      if (this.opts.shouldWait?.()) {
        this.opts.onChange?.({ waiting: true })
        while (!this.flag && this.opts.shouldWait()) await this.rest(LIMIT_LOOK_MS)
        this.opts.onChange?.({ waiting: false })
        continue
      }
      const started = this.now()
      this.done = undefined; this.lastErr = null
      const outcome = await this.opts.line(async () => {
        const row = nextRow()   // read again when its turn comes
        if (!row) return 'aside' as const
        return work(row)
      })
      this.opts.onChange?.({ waiting: false, last: this.done })
      if (outcome === 'ok') { bad.n = 0; this.failed = [] }
      let why = typeof outcome === 'object' ? outcome.pause : this.stopped
      if (outcome === 'bad' && !why && another(bad, this.lastErr)) {
        // The ones nothing was changed on are done again after Resume, once each, as for tags (titleBatch.ts, go)
        why = threeInRow(bad, { kind: 'titles', back: way === 'undo', again: this.failed.some(r => r.tries < 2) })
        this.failed = []
      }
      if (why) { bad.n = 0; this.store.setState(batchId, held, why); return false }
      if (nextRow()) await this.rest(started + TITLE_PACE_MS - this.now())
    }
  }

  async run(batchId: number): Promise<void> {
    if (await this.go(batchId, 'run', () => this.store.next(batchId), row => this.fix(batchId, row))) this.store.setState(batchId, 'done')
  }

  async undo(batchId: number): Promise<void> {
    const rows = this.store.undoRows(batchId)
    let at = 0
    if (await this.go(batchId, 'undo', () => rows[at] ?? null, row => { at++; return this.putBack(batchId, row) })) this.store.setState(batchId, 'undone')
  }

  private async fix(batchId: number, given: TitleRow): Promise<'ok' | 'bad' | 'aside' | { pause: string }> {
    let row = given
    const save = (state: TitleRowState, editId = row.editId): void => { row = { ...row, state, editId }; this.store.save(batchId, row) }
    // Cut off in the middle (a quit, a crash): the photo says whether it was saved
    if (row.state === 'sending' && row.editId !== null) {
      let seen: PhotoText & { owner: string }
      const logged = this.log.get(row.editId)
      if (logged?.status === 'undone') { save('changed', null); return 'aside' }   // put back by hand since: left that way (Vera, 3.42 check 4)
      try { seen = await this.side.read(row.photoId) } catch {
        if (this.stopped) return 'bad'
        row = { ...row, tries: row.tries + 1 }
        const givenUp = row.tries >= FAILS   // a photo that's gone must not hold up the rest (check 1); it stays in Undo's reach
        save(givenUp ? 'unsure' : 'sending')
        return givenUp ? 'aside' : 'bad'
      }
      const text = { title: seen.title, description: seen.description }
      if (seen.title === row.after) { if (logged) this.log.save({ ...logged, status: 'saved', after: text }); save('saved'); this.opts.noted?.(row.photoId, text); this.done = { photoId: row.photoId, text, editId: row.editId, state: 'saved' }; return logged && seen.description !== logged.before.description ? { pause: descriptionMoved(row.after) } : 'ok' }
      if (logged?.status === 'undoing' && seen.title === row.before) { this.log.save({ ...logged, status: 'undone' }); save('changed', null); return 'aside' }
      if (logged && UNDOABLE.includes(logged.status)) this.log.save({ ...logged, status: 'failed' })
      if (seen.title !== row.before) { save('changed', null); return 'aside' }
      save('todo', null)
    }
    // The log line and this list's own are written before anything is sent, so the two always agree about a photo
    const log: TextLog = { ...this.log, get: id => this.log.get(id), save: r => this.log.save(r), add: (id, before, sent) => { const n = this.log.add(id, before, sent); save('sending', n); return n } }
    const r = await saveText(log, this.side, this.opts.ownerNsid, { photoId: row.photoId, opened: { title: row.before, description: '' }, change: { title: row.after }, exact: true }, this.wait)
    if (r.text) this.opts.noted?.(row.photoId, r.text)
    const was = row.editId === null ? undefined : this.log.get(row.editId)?.before
    const moved = !!r.text && !!was && r.text.description !== was.description
    let out: 'ok' | 'bad' | 'aside' = 'bad'
    if (r.ok) { const right = r.editId === null; save(right ? 'right' : r.text.title === row.after ? 'saved' : 'unsure'); out = right ? 'aside' : r.text.title === row.after ? 'ok' : 'bad' }
    else if (r.why === 'changed') { const right = r.text?.title === row.after; save(right ? 'right' : 'changed', null); out = 'aside' }
    else if (r.why === 'unsure') save('unsure')
    else if (r.message === NOT_YOURS) { save('gone', null); out = 'aside' }
    else if (this.stopped) save('todo', null)       // nothing was sent, or Flickr turned it away: it's done first after Resume
    else if (this.own()) { save('gone', null); out = 'aside' }
    else { row = { ...row, tries: row.tries + 1 }; save('failed', null); this.failed.push(row) }
    if (out === 'ok' && r.text) this.done = { photoId: row.photoId, text: r.text, editId: row.editId, state: 'saved' }
    return moved ? { pause: descriptionMoved(row.after) } : out
  }

  private async putBack(batchId: number, row: TitleRow): Promise<'ok' | 'bad' | 'aside' | { pause: string }> {
    const save = (state: TitleRowState): void => this.store.save(batchId, { ...row, state })
    const logged = row.editId === null ? null : this.log.get(row.editId)
    if (!logged || !UNDOABLE.includes(logged.status)) { save(logged?.status === 'undone' ? 'undone' : 'failed'); return 'aside' }   // put back by hand already, or never saved
    let first: PhotoText | undefined   // the photo just before, to see that only its title moves (check 6)
    const side: TextFlickr = { read: async id => { const t = await this.side.read(id); first ??= t; return t }, write: this.side.write }
    const r = await undoText(this.log, side, logged.id, this.wait)
    const moved = !!r.text && !!first && r.text.description !== first.description
    if (r.text) this.opts.noted?.(row.photoId, r.text)
    if (r.ok) { save('undone'); this.done = { photoId: row.photoId, text: r.text, editId: null, state: 'undone' }; return moved ? { pause: descriptionMoved(row.before) } : 'ok' }
    if (r.why === 'changed') { save('kept'); return 'aside' }
    if (!this.stopped || r.why === 'unsure') save('undofail')
    return moved ? { pause: descriptionMoved(row.before) } : this.own() ? 'aside' : 'bad'
  }
}
