import type { CountScope } from '../shared/oddTags'
import type { OddCountStatus, OddProgress } from '../shared/types'

// Counting photos on the counted lists, in the background (#704, owner, 3.40: no button). After every library update each list that still has photos
// to read is counted by itself, the list with the fewest first, one after another. It reads photos slowly, steps aside while something else needs
// Flickr (a tag edit, a library update, a download), and a new update starts the round over with what is left, so a small list never waits behind a big one.

export type ListScope = Exclude<CountScope, 'counted'>
export const COUNTED_LISTS: readonly ListScope[] = ['possessive', 'twocaps', 'junk', 'lookalike']
export type HoldReason = '' | 'edit' | 'update' | 'download' | 'limit'

export interface AutoCountDeps {
  /** The photos this list still needs read. */
  work(scope: ListScope): string[]
  /** Reads these photos and keeps their spellings (oddCounts.ts). */
  read(ids: readonly string[], opts: { stopped: () => boolean; progress: (p: OddProgress) => void; hold: () => Promise<void>; onFail: (id: string) => void }): Promise<OddProgress>
  /** The list's rows before its count, handed back to `note` when it's done. */
  before(scope: ListScope): unknown
  note(scope: ListScope, before: unknown): string
  signedIn(): boolean
  holdReason(): HoldReason
  changed(): void
  failed(err: unknown): void
  sleep(ms: number): Promise<void>
}
const HOLD_CHECK_MS = 2000

export class AutoCounter {
  private round = 0                 // a new number stops whatever round is running
  private looping = false
  private again = false             // an update finished while counting: start over with what is left, smallest list first
  private stoppedHere = false       // Stop was pressed, or Flickr stopped answering: nothing more until the next update
  private problem = ''
  private held: HoldReason = ''
  private now: { scope: ListScope; done: number; total: number } | null = null
  private tried = new Set<string>()   // photos Flickr wouldn't give; asked for again after the next update
  private snapshots = new Map<ListScope, unknown>()
  private notes = new Map<ListScope, string>()
  constructor(private deps: AutoCountDeps) {}

  get running(): boolean { return this.now !== null }

  /** After a library update: every list's photos to read are counted. */
  afterUpdate(): void {
    this.stoppedHere = false; this.problem = ''; this.tried.clear()
    this.again = true
    void this.loop()
  }
  /** A counted list was opened: counting goes on if anything is left, unless it was stopped since the last update. */
  ensure(): void { if (!this.stoppedHere) void this.loop() }
  stop(): void { if (this.now) this.stoppedHere = true }
  /** Another account's library was opened, or the library closed. */
  reset(): void {
    this.round++
    this.looping = false; this.again = false; this.stoppedHere = false; this.problem = ''; this.held = ''; this.now = null
    this.tried.clear(); this.snapshots.clear(); this.notes.clear()
  }
  /** The person has seen what a finished count said. */
  seen(scope: CountScope): void { if (scope !== 'counted') this.notes.delete(scope) }

  private left(scope: ListScope): string[] { return this.deps.work(scope).filter(id => !this.tried.has(id)) }

  private async loop(): Promise<void> {
    if (this.looping || !this.deps.signedIn()) return
    this.looping = true
    const round = ++this.round
    const mine = (): boolean => round === this.round
    try {
      const finished = new Set<ListScope>()
      for (;;) {
        if (this.again) { this.again = false; finished.clear() }
        const next = COUNTED_LISTS.filter(s => !finished.has(s)).map(scope => ({ scope, ids: this.left(scope) })).filter(l => l.ids.length > 0).sort((a, b) => a.ids.length - b.ids.length)[0]
        if (!next) break
        const { scope, ids } = next
        if (!this.snapshots.has(scope)) this.snapshots.set(scope, this.deps.before(scope))
        this.notes.delete(scope)
        this.now = { scope, done: 0, total: ids.length }
        const over = (): boolean => !mine() || this.stoppedHere || this.again
        const end = await this.deps.read(ids, {
          stopped: over,
          progress: p => { if (mine() && p.running) { this.now = { scope, done: p.done, total: p.total }; this.deps.changed() } },
          onFail: id => { if (mine()) this.tried.add(id) },
          hold: async () => {
            for (;;) {
              const why = over() ? '' : this.deps.holdReason()
              if (!mine()) return
              if (why !== this.held) { this.held = why; this.deps.changed() }
              if (!why) return
              await this.deps.sleep(HOLD_CHECK_MS)
            }
          }
        })
        if (!mine()) return
        if (this.again && !this.stoppedHere) continue   // what was read is kept; the round starts over
        finished.add(scope)
        if (!this.stoppedHere && end.done >= end.total) {
          const note = this.deps.note(scope, this.snapshots.get(scope))
          this.snapshots.delete(scope)
          const said = [note, end.message].filter(Boolean).join(' ')
          if (said) this.notes.set(scope, said)
        } else if (!this.stoppedHere) { this.stoppedHere = true; this.problem = end.message }   // Flickr stopped answering
        if (this.stoppedHere) break
        this.now = null
        this.deps.changed()
      }
    } catch (err) {
      if (!mine()) return
      this.deps.failed(err)
      this.stoppedHere = true
      this.problem = "Counting stopped because something went wrong. What was read is kept. It starts again after the next library update."
    }
    if (!mine()) return
    this.looping = false; this.now = null; this.held = ''
    this.deps.changed()
    if (this.again && !this.stoppedHere) void this.loop()
  }

  /** What one list's bar shows. */
  status(scope: CountScope, work: { rows: number; toRead: number } | null): OddCountStatus {
    const now = this.now
    const own = !!now && (scope === 'counted' || now.scope === scope)
    // Photos read before this list's turn: the rest of the running list, and any list with fewer photos than this one
    const ahead = now && !own && work && work.toRead > 0
      ? now.total - now.done + COUNTED_LISTS.filter(s => s !== scope && s !== now.scope).map(s => this.left(s).length).filter(n => n > 0 && n < work.toRead).reduce((a, b) => a + b, 0) : 0
    return {
      running: own, done: own ? now.done : 0, total: own ? now.total : 0,
      message: scope !== 'counted' ? this.notes.get(scope) ?? '' : '',
      rows: work?.rows ?? 0, toRead: own ? now.total - now.done : work?.toRead ?? 0,
      ...(now && !own ? { behind: now.scope, ahead } : {}),
      ...(this.held ? { held: this.held } : {}),
      ...(this.stoppedHere ? { stopped: this.problem || 'you' } : {}),
      ...(!this.deps.signedIn() ? { signedOut: true } : {})
    }
  }
}
