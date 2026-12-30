// A job that runs one at a time and must not miss a change made while it was running (#395). Asked for while one is running, it runs once more after that
// one ends, however many times it was asked. Only one waits, and the larger job is the one that stays: what you pressed also covers what an edit asked for.

export const AFTER_EDIT = 0, PRESSED = 1, REBUILD = 2   // the short update after an edit, an update you asked for, a Rebuild

export class FollowUp {
  private waiting: { job: () => void; size: number } | null = null
  private due: { job: () => void; size: number } | null = null   // its turn has come, and it starts in a moment

  constructor(private busy: () => boolean, private later: (job: () => void) => void) {}

  ask(job: () => void, size = AFTER_EDIT): void {
    if (this.busy()) { if (!this.waiting || size >= this.waiting.size) this.waiting = { job, size }; return }
    job()
  }

  /** What waits, or -1. */
  get size(): number { return Math.max(this.waiting?.size ?? -1, this.due?.size ?? -1) }

  /** Cancel takes the waiting one with it. One asked for after this still runs once the canceled one has stopped. Says what it dropped, or -1. */
  cancel(): number { const size = this.size; this.waiting = null; this.due = null; return size }

  /** The running one has ended. True when another follows. */
  ended(): boolean {
    const next = this.waiting
    this.waiting = null
    // One already due and at least as large covers this one too: it hasn't started yet (Vera, 3.47)
    if (next && next.size > (this.due?.size ?? -1)) { this.due = next; this.later(() => { if (this.due !== next) return; this.due = null; this.ask(next.job, next.size) }) }
    return this.due !== null
  }
}
