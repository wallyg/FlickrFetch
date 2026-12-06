// Title and description saves go to Flickr one after another, in the order they were made (#407). Save and next no longer waits for a save, so
// several can be on their way at once: this keeps them in line, paced like one person saving, and says how many are still to finish (asked at quit).

export interface OneAtATime {
  /** Runs the job after every job handed in before it has finished (well or badly). */
  run<T>(job: () => Promise<T>): Promise<T>
  /** Jobs waiting or running. */
  readonly pending: number
  /** Resolves once nothing is waiting or running. */
  idle(): Promise<void>
}

export function oneAtATime(): OneAtATime {
  let tail: Promise<unknown> = Promise.resolve()
  let waiting = 0
  const whenIdle = new Set<() => void>()
  return {
    run<T>(job: () => Promise<T>): Promise<T> {
      waiting++
      const p = tail.then(job)
      tail = p.catch(() => undefined)   // a job that fails does not stop the ones after it
      return p.finally(() => {
        waiting--
        if (waiting === 0) { const all = [...whenIdle]; whenIdle.clear(); all.forEach(done => done()) }
      })
    },
    get pending() { return waiting },
    idle(): Promise<void> { return waiting === 0 ? Promise.resolve() : new Promise(done => { whenIdle.add(done) }) }
  }
}
