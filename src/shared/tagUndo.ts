import { sameTag } from './tags'
import { MAX_TAGS_PER_PHOTO } from './tagEdit'

// What putting one photo back means (#349). Undo looks at the photo first: tags added since the edit stay, and only what the edit itself did is reversed.

export type UndoPlan =
  | { kind: 'write'; next: string[] }
  | { kind: 'nothing' }        // the photo shows nothing of the edit: it was never saved, or has been put back already
  | { kind: 'toomany' }

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000')

/** `current` is what the photo has now; `before` and `after` what the edit logged. */
export function undoPlan(current: readonly string[], before: readonly string[], after: readonly string[]): UndoPlan {
  if (sameList(current, before)) return { kind: 'nothing' }
  if (sameList(current, after)) return { kind: 'write', next: before.slice() }   // untouched since: exactly as it was, order and all
  const putOn = after.filter(t => !before.includes(t))
  const takenOff = before.filter(t => !after.includes(t))
  const next = current.filter(t => before.includes(t) || !putOn.some(p => sameTag(t, p)))
  for (const t of takenOff) if (!next.some(n => sameTag(n, t))) next.push(t)
  if (sameList(current, next)) return { kind: 'nothing' }
  return next.length > MAX_TAGS_PER_PHOTO ? { kind: 'toomany' } : { kind: 'write', next }
}

// Flickr keeps a tag as it was typed; only spaces and how an accent is written can come back another way
const asKept = (t: string): string => t.normalize('NFC').replace(/\s+/g, ' ').trim()
/** Whether a photo has changed since the edit, so its Undo leaves it alone (Vera, 3.45 rule 28). It has to have every tag the edit put on, as the edit left it,
 *  and none it took off. kept: tags the edit kept while it added another beside them. One of those that's gone would leave the photo with neither (#775). */
export function changedSince(current: readonly string[], before: readonly string[], after: readonly string[], kept: readonly string[] = []): boolean {
  const now = new Set(current.map(asKept)), on = after.filter(t => !before.includes(t)), onKeys = new Set(on.map(asKept))
  if (on.some(t => !now.has(asKept(t)))) return true
  const rest = current.filter(t => !onKeys.has(asKept(t)))
  if (before.some(t => !after.includes(t) && rest.some(r => sameTag(r, t)))) return true
  return keptGone(current, before, kept)
}
/** A tag the edit kept, and added another beside, is no longer on the photo. */
export const keptGone = (current: readonly string[], before: readonly string[], kept: readonly string[]): boolean => kept.some(k => before.some(b => sameTag(b, k)) && !current.some(c => sameTag(c, k)))
/** Whether a photo that was cut off partway still looks the way the edit or its Undo left it, so it can be finished. New tags go on together before any old one
 *  comes off, and a tag typed another way is swapped on its own, so it has all the new tags or all the old ones, and one typing of each that was swapped.
 *  Anything else was changed since (Vera, 3.45 built review M1). */
export function looksHalfway(current: readonly string[], before: readonly string[], after: readonly string[]): boolean {
  const now = new Set(current.map(asKept)), has = (t: string): boolean => now.has(asKept(t))
  const off = before.filter(t => !after.includes(t)), on = after.filter(t => !before.includes(t)), swapped = on.filter(t => off.some(o => sameTag(o, t)))
  const restOn = on.filter(t => !swapped.includes(t)), restOff = off.filter(o => !swapped.some(t => sameTag(o, t)))
  return swapped.every(t => has(t) || off.some(o => sameTag(o, t) && has(o))) && (restOn.every(has) || restOff.every(has))
}
/** The tags an edit took off a photo or put on it. */
export const tagsTouched = (before: readonly string[], after: readonly string[]): string[] => [...before.filter(t => !after.includes(t)), ...after.filter(t => !before.includes(t))]
