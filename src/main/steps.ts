import type Database from 'better-sqlite3'

// Long work on the library done a little at a time (#746, 3.43), so the window stays quick while Health Check's lists are worked out again after a save.
// A step function is the ordinary function with `yield` in its long loops: the answer is the same whichever way it is done.

export type Steps<T> = Generator<void, T, void>

/** All in one go: tests, and an answer someone is waiting for. */
export function allAtOnce<T>(work: Steps<T>): T {
  for (;;) { const s = work.next(); if (s.done) return s.value }
}

/** How long each part takes and the rest after it, in ms. Long enough that the work gets done, short enough that a press is answered at once. */
export const pace = { slice: 12, rest: 4 }

/** A few milliseconds at a time, with a rest between. Null when it was told to stop: a half-done answer is never used. */
export async function inSteps<T>(work: Steps<T>, stopped: () => boolean): Promise<{ value: T } | null> {
  for (;;) {
    if (stopped()) return null
    const until = Date.now() + pace.slice
    do { const s = work.next(); if (s.done) return { value: s.value } } while (Date.now() < until)
    await new Promise(r => setTimeout(r, pace.rest))
  }
}

const LINKS = 4000
/** Every photo and tag pair, by tag. Read in short parts, because nothing can be saved while one long read is open. */
export function* eachLink(db: Database.Database, use: (photoId: string, tagId: number) => void): Steps<void> {
  const next = db.prepare('SELECT photo_id, tag_id FROM tag_photo WHERE (tag_id, photo_id) > (?, ?) ORDER BY tag_id, photo_id LIMIT ?').raw()
  let photo = '', tag = -1
  for (;;) {
    const rows = next.all(tag, photo, LINKS) as [string, number][]
    for (const [p, t] of rows) use(p, t)
    if (rows.length < LINKS) return
    ;[photo, tag] = rows[rows.length - 1]
    yield
  }
}
