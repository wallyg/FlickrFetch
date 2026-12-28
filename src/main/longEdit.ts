// Whether a tag edit or a fix of titles is going: each says so here, and library updates ask, since they wait for a title fix to end or pause (Vera, 3.42).
// Which edit starts when belongs to the one queue (editLine.ts).

export type LongEdit = 'tags' | 'titles'
const going = new Map<LongEdit, () => boolean>()

/** Says how to tell whether this kind is going. */
export function registerLongEdit(kind: LongEdit, isGoing: () => boolean): void { going.set(kind, isGoing) }
export const longEditGoing = (kind: LongEdit): boolean => { try { return going.get(kind)?.() ?? false } catch { return false } }
