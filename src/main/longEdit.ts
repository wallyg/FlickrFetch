// One long edit at a time (Vera, 3.42 rule 22): a tag edit over many photos and a fix of many titles each say here whether they are going, and ask here
// before they start. Kept apart from both, so neither has to know the other. Library updates ask too, and wait for a title fix to end or pause.

export type LongEdit = 'tags' | 'titles'
const going = new Map<LongEdit, () => boolean>()
const ended = new Map<LongEdit, () => void>()

/** Says how to tell whether this kind is going, and what to do when the other kind has ended or paused. */
export function registerLongEdit(kind: LongEdit, isGoing: () => boolean, otherEnded?: () => void): void {
  going.set(kind, isGoing)
  if (otherEnded) ended.set(kind, otherEnded)
}
export const longEditGoing = (kind: LongEdit): boolean => { try { return going.get(kind)?.() ?? false } catch { return false } }
/** A long edit ended or paused: whatever waited for it may go on. */
export function longEditEnded(kind: LongEdit): void { for (const [k, run] of ended) if (k !== kind) run() }
