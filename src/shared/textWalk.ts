// Going down a title or description list (#337). A photo saved here stays where it is, with its Undo, until you leave the list, even once the list
// as read again no longer has it: nothing jumps under your pointer. Save and next goes to the next photo you have not saved.

export interface Held<T> { row: T; at: number }   // a saved row as it was, and where it stood

/** The rows to draw: the list as last read, with each saved photo it no longer has put back where it stood. */
export function withSaved<T extends { photoId: string }>(rows: T[], saved: ReadonlyMap<string, Held<T>>): T[] {
  const have = new Set(rows.map(r => r.photoId))
  const gone = [...saved.values()].filter(h => !have.has(h.row.photoId)).sort((a, b) => a.at - b.at)
  if (!gone.length) return rows
  const out = rows.slice()
  for (const h of gone) out.splice(Math.min(h.at, out.length), 0, h.row)
  return out
}

/** The next photo after this one that has not been saved here, or null when the rows loaded have none. `from` is where to look from when the photo
 *  has left the list (marked fine): whatever followed it now stands there. */
export function nextUnsaved<T extends { photoId: string }>(shown: T[], after: string, from: number, saved: ReadonlySet<string>): T | null {
  const at = shown.findIndex(r => r.photoId === after)
  for (let i = at >= 0 ? at + 1 : from; i < shown.length; i++) if (!saved.has(shown[i].photoId)) return shown[i]
  return null
}

/** One row up or down, saved rows included (#744), or null past either end of what is loaded. `from` as above. */
export function oneStep<T extends { photoId: string }>(shown: T[], here: string, from: number, by: 1 | -1): T | null {
  const at = shown.findIndex(r => r.photoId === here)
  return shown[at >= 0 ? at + by : by > 0 ? from : from - 1] ?? null
}

/** More of the list added to what is loaded. A photo already there is not added twice. */
export function appended<T extends { photoId: string }>(rows: T[], more: T[]): T[] {
  const have = new Set(rows.map(r => r.photoId))
  return [...rows, ...more.filter(r => !have.has(r.photoId))]
}

/** The saved rows left after a library update (#741): the ones that were on screen when it finished go, as on every other Health Check list, except those
 *  `stays` keeps. A row saved after the update waits for the next one. The same map when nothing goes. */
export function afterUpdate<T>(kept: Map<string, Held<T>>, due: ReadonlySet<string>, stays: (id: string) => boolean): Map<string, Held<T>> {
  const left = [...kept].filter(([id]) => !due.has(id) || stays(id))
  return left.length === kept.size ? kept : new Map(left)
}
