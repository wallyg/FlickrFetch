// A job that runs one at a time and must not miss a change made while it was running (#395). Asked for while one is running, it runs once more after that
// one ends, however many times it was asked. A run that was cancelled takes the waiting one with it.
export class FollowUp {
  private waiting: (() => void) | null = null

  constructor(private busy: () => boolean, private later: (job: () => void) => void) {}

  ask(job: () => void): void {
    if (this.busy()) { this.waiting = job; return }
    job()
  }

  ended(cancelled: boolean): void {
    const job = this.waiting
    this.waiting = null
    if (job && !cancelled) this.later(() => this.ask(job))
  }
}
