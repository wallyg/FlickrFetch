import { replaceOnPhoto } from '../shared/tagEdit'
import type { TagEditProgress, TagEditState } from '../shared/types'

// Runs a tag edit over many photos, one at a time (#311). For each photo: read its tags, work out the new list, save the old and new lists
// in the log, write the new list, mark it done. The log is what makes Undo exact, and what lets a run stop and pick up where it left off
// (after Pause, a slow-down from Flickr, or quitting the app). Flickr and the log are passed in, so this logic is tested without either.

export const OTHERS_TAGS_NOTE = 'Has tags added by someone else'   // why a photo is left alone (the names of those tags follow it); also how the finished screen finds those photos
export type RowStatus = 'pending' | 'writing' | 'changed' | 'skipped' | 'toomany' | 'failed' | 'undone'
export interface EditRow { photoId: string; status: RowStatus; before?: string[]; after?: string[]; note?: string }
export interface EditableTag { raw: string; machine: boolean; author: string }

/** Thrown by the Flickr side when the whole run should stop (sign-in taken back, no permission, Flickr asking us to slow down), not just this photo. */
export class StopEdit extends Error {}

export interface EditRunInfo { id: number; from: string[]; to: string[]; state: TagEditState }
export interface EditStore {
  createRun(from: string[], to: string[], photoIds: string[]): number
  getRun(runId: number): EditRunInfo | null
  nextRow(runId: number): EditRow | null                      // the next photo still to do (pending, or left half-done in 'writing')
  saveRow(runId: number, row: EditRow): void
  changedRows(runId: number): EditRow[]
  counts(runId: number): { total: number; changed: number; skipped: number; tooMany: number; failed: number; undone: number; othersTags?: number }   // othersTags: how many of the skipped carry tags added by someone else
  setState(runId: number, state: TagEditState, message?: string): void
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

export class TagEditor {
  private flag: 'pause' | 'stop' | null = null
  private message = ''
  constructor(private store: EditStore, private flickr: EditFlickr, private opts: EditorOptions) {}

  private sleep = (ms: number): Promise<void> => (this.opts.sleep ?? ((n: number) => new Promise<void>(r => setTimeout(r, n))))(ms)
  private now = (): number => (this.opts.now ?? Date.now)()

  progress(runId: number): TagEditProgress {
    const run = this.store.getRun(runId)
    const c = this.store.counts(runId)
    return { runId, state: run?.state ?? 'done', message: this.message, ...c, done: c.changed + c.skipped + c.tooMany + c.failed, removing: run ? run.to.length === 0 : false }
  }
  private emit(runId: number): void { this.opts.onProgress?.(this.progress(runId)) }

  pause(): void { this.flag = 'pause' }
  stop(): void { this.flag = 'stop' }

  /** Goes through the photos still to do. Returns when they are all done, or the run was paused or stopped, or Flickr said to stop. */
  async run(runId: number): Promise<void> {
    this.flag = null; this.message = ''
    this.store.setState(runId, 'running')
    this.emit(runId)
    try {
      for (;;) {
        const row = this.store.nextRow(runId)
        if (!row) { this.store.setState(runId, 'done'); break }   // nothing left: done, even if Pause was pressed during the last photo
        if (this.flag) { this.store.setState(runId, this.flag === 'pause' ? 'paused' : 'stopped'); break }
        const started = this.now()
        await this.one(runId, row)
        this.emit(runId)
        const wait = this.opts.paceMs - (this.now() - started)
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
    try { tags = await this.flickr.getTags(row.photoId) } catch (err) {
      if (err instanceof StopEdit) throw err
      save({ status: 'failed', note: err instanceof Error ? err.message : "Couldn't read this photo's tags." })
      return
    }
    // Tags put on a photo by other people are not ours to rewrite
    const others = tags.filter(t => !t.machine && t.author && t.author !== this.opts.ownerNsid)
    if (others.length > 0) { save({ status: 'skipped', note: `${OTHERS_TAGS_NOTE}: ${others.map(t => t.raw).slice(0, 8).join(', ')}.` }); return }
    const current = tags.map(t => t.raw)
    // Picking up a photo that was left half-done: the write may or may not have gone through
    if (row.status === 'writing' && row.after && sameList(row.after, current)) { save({ status: 'changed' }); return }
    const edit = replaceOnPhoto(current, run.from, run.to)
    if (edit.overLimit) { save({ status: 'toomany', before: current, after: undefined, note: 'Would pass 75 tags.' }); return }
    if (!edit.changed) { save({ status: 'skipped', before: row.before, after: row.after, note: 'Already has these tags.' }); return }
    const before = row.status === 'writing' && row.before ? row.before : current   // the first log of a photo is kept: it is what Undo returns to
    save({ status: 'writing', before, after: edit.next })      // logged before the write, so a stop in the middle can be picked up or undone
    try { await this.flickr.setTags(row.photoId, edit.next) } catch (err) {
      if (err instanceof StopEdit) throw err
      save({ status: 'failed', before, after: edit.next, note: err instanceof Error ? err.message : "Couldn't save this photo's tags." })
      return
    }
    save({ status: 'changed', before, after: edit.next })
  }

  /** Puts every changed photo's tags back as they were before the run. */
  async undo(runId: number): Promise<void> {
    this.flag = null; this.message = ''
    this.store.setState(runId, 'undoing')
    this.emit(runId)
    try {
      for (const row of this.store.changedRows(runId)) {
        if (this.flag) { this.store.setState(runId, 'stopped'); this.emit(runId); return }
        const started = this.now()
        if (row.before) {
          try { await this.flickr.setTags(row.photoId, row.before) } catch (err) {
            if (err instanceof StopEdit) throw err
            this.store.saveRow(runId, { ...row, status: 'failed', note: err instanceof Error ? err.message : "Couldn't put this photo's tags back." })
            continue
          }
        }
        this.store.saveRow(runId, { ...row, status: 'undone' })
        this.emit(runId)
        const wait = this.opts.paceMs - (this.now() - started)
        if (wait > 0) await this.sleep(wait)
      }
      this.store.setState(runId, 'undone')
    } catch (err) {
      if (!(err instanceof StopEdit)) throw err
      this.message = err.message
      this.store.setState(runId, 'stopped', err.message)
    }
    this.emit(runId)
  }
}
