import type { PhotoPick } from './types'

// A selection made with Select all, as the window keeps it (#622, 3.47): the number of the list in the main process, and the photos that were in it.
export interface FrozenList { list: number; ids: ReadonlySet<string> }

/** The most photos one tag can be added to or taken off at once. Downloads have no limit. */
export const MAX_SELECTED = 5000
export const OVER_LIMIT = `To add or remove a tag, select ${MAX_SELECTED.toLocaleString('en-US')} photos or fewer.`

/** What to send to act on these photos: their numbers, or the list's number with what was unticked and added since. */
export function askFor(ids: ReadonlySet<string>, frozen?: FrozenList | null): PhotoPick {
  if (!frozen) return [...ids]
  return { list: frozen.list, without: [...frozen.ids].filter(id => !ids.has(id)), also: [...ids].filter(id => !frozen.ids.has(id)), count: ids.size }
}

const CARDS = 400, SPREAD = 10
/** The photos to show for a long selection: the first ones, and a few from all the way through the rest, so a wrong match far down can be seen (Vera H4). */
export function sampleOf(ids: readonly string[]): string[] {
  if (ids.length <= CARDS) return [...ids]
  const first = CARDS - SPREAD, rest = ids.length - first
  return [...ids.slice(0, first), ...Array.from({ length: SPREAD }, (_, i) => ids[first + Math.floor((i + 1) * rest / SPREAD) - 1])]
}
