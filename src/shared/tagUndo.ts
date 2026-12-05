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
