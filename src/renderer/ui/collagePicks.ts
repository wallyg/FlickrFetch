import type { DayPhoto } from '../../shared/types'
import { anyOrder, canShuffle, oldestFirst, shufflePicks, type ShuffleMode } from './shuffle'

// The collage's own list of photos (3.29). Once you change anything (How many, Replace, Remove, Keep, a swap, Shuffle) the list is the only record:
//   - More photos keep the ones there and add new ones; with "One photo from each year" the new ones come from years not in the picture, spread out (#459);
//     with "Any photos from this day" the next one in the day's mixed order (#308).
//   - Fewer photos drop the one added most recently first, so 4 → 6 → 4 gives back the same 4; after that, never a photo you keep, and the one
//     that leaves the rest most evenly spread. A style or shape that fits fewer hides photos the same way, and they come back when there is room.
//   - Shuffle changes every photo except the ones you keep (📌), which stay in their places (#462).
//   - Ticking Public photos only swaps out only the photos that aren't public.

const yearOf = (p: DayPhoto): string => p.dateTaken.slice(0, 4)
const timeOf = (p: DayPhoto): number => Date.parse(p.dateTaken.replace(' ', 'T')) || 0
/** Where a photo sits on the line the spread is measured along: its year for "One photo from each year", its time otherwise. */
const placeOf = (mode: ShuffleMode): ((p: DayPhoto) => number) => (mode === 'years' ? p => Number(yearOf(p)) : timeOf)

export const isOldestFirst = (l: DayPhoto[]): boolean => l.every((p, i) => i === 0 || l[i - 1].dateTaken <= p.dateTaken)

/** How unevenly a set is spread: a repeated year counts most (for one photo per year), then a narrower range, then uneven gaps. Lower is better. */
function unevenness(mode: ShuffleMode, list: DayPhoto[]): number {
  const places = list.map(placeOf(mode)).sort((a, b) => a - b)
  const repeats = mode === 'years' ? list.length - new Set(list.map(yearOf)).size : 0
  if (places.length < 2) return repeats * 1e15
  const range = places[places.length - 1] - places[0]
  const gaps = places.slice(1).map((v, i) => v - places[i])
  const mean = range / gaps.length
  const uneven = range > 0 ? gaps.reduce((s, g) => s + (g - mean) ** 2, 0) / gaps.length / range ** 2 : 0   // 0 when evenly spaced, under 1 otherwise
  return repeats * 1e15 - range * 10 + uneven
}

/** The list cut down to `n` photos, in the same order: the most recently added go first, then the one whose leaving keeps the rest most evenly spread. Kept photos stay. */
export function shrinkTo(mode: ShuffleMode, list: DayPhoto[], n: number, kept: ReadonlySet<string>, added: readonly string[]): DayPhoto[] {
  const out = list.slice()
  for (let i = added.length - 1; i >= 0 && out.length > n; i--) {
    const at = out.findIndex(p => p.id === added[i])
    if (at >= 0 && !kept.has(added[i])) out.splice(at, 1)
  }
  while (out.length > Math.max(n, 0)) {
    let best = -1, bestScore = Infinity
    out.forEach((p, i) => {
      if (kept.has(p.id)) return
      const score = unevenness(mode, out.filter((_, j) => j !== i))
      if (score <= bestScore) { best = i; bestScore = score }   // a tie drops the later photo
    })
    out.splice(best >= 0 ? best : out.length - 1, 1)   // every photo kept: the last one goes
  }
  return out
}

/** The candidate farthest from every photo already in, along the spread's line (a tie takes the older). */
function farthest(mode: ShuffleMode, cands: DayPhoto[], have: DayPhoto[]): DayPhoto {
  const at = placeOf(mode)
  const sorted = oldestFirst(cands)
  if (have.length === 0) return sorted[sorted.length - 1]
  let best = sorted[0], bestGap = -1
  for (const c of sorted) {
    const gap = Math.min(...have.map(h => Math.abs(at(c) - at(h))))
    if (gap > bestGap) { best = c; bestGap = gap }
  }
  return best
}

/** The list grown to `n` photos from the pool. A list still oldest first stays that way; one you reordered keeps your order and the new ones go at the end. */
export function growTo(mode: ShuffleMode, pool: DayPhoto[], list: DayPhoto[], n: number): { list: DayPhoto[]; added: string[] } {
  const out = list.slice()
  const added: string[] = []
  const mixed = mode === 'any' ? anyOrder(pool) : []   // "Any photos": the next one along in the day's mixed order, not the most spread out
  while (out.length < n) {
    const used = new Set(out.map(p => p.id))
    const free = pool.filter(p => !used.has(p.id))
    if (free.length === 0) break
    let pick: DayPhoto
    if (mode === 'years') {
      const have = new Set(out.map(yearOf))
      const newYears = free.filter(p => !have.has(yearOf(p)))
      if (newYears.length > 0) pick = farthest(mode, newYears, out)
      else {   // every year is in: a second photo from the year with the most left, the one farthest in time from that year's photos
        const left = new Map<string, number>()
        for (const p of free) left.set(yearOf(p), (left.get(yearOf(p)) ?? 0) + 1)
        const busiest = [...left.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0][0]
        pick = farthest('year', free.filter(p => yearOf(p) === busiest), out.filter(p => yearOf(p) === busiest))
      }
    } else if (mode === 'any') pick = mixed.find(p => !used.has(p.id)) ?? free[0]
    else pick = farthest(mode, free, out)
    out.push(pick); added.push(pick.id)
  }
  return { list: isOldestFirst(list) ? oldestFirst(out) : out, added }
}

/** The pool Shuffle draws the other photos from: not the kept ones, and for one photo per year not their years either when there are enough years without them. */
function restPool(mode: ShuffleMode, pool: DayPhoto[], keep: DayPhoto[], free: number): DayPhoto[] {
  const keptIds = new Set(keep.map(p => p.id)), keptYears = new Set(keep.map(yearOf))
  const rest = pool.filter(p => !keptIds.has(p.id))
  if (mode !== 'years') return rest
  const other = rest.filter(p => !keptYears.has(yearOf(p)))
  return new Set(other.map(yearOf)).size >= free ? other : rest
}

/** Shuffle: a fresh set the same size. Kept photos stay in their places; the new ones fill the other places, oldest first. */
export function shuffleKeeping(mode: ShuffleMode, pool: DayPhoto[], list: DayPhoto[], kept: ReadonlySet<string>, rand: () => number = Math.random): DayPhoto[] {
  const keep = list.filter(p => kept.has(p.id))
  if (keep.length === 0) return shufflePicks(mode, pool, list, list.length, rand)
  const free = list.length - keep.length
  if (free <= 0) return list.slice()
  const fresh = shufflePicks(mode, restPool(mode, pool, keep, free), list.filter(p => !kept.has(p.id)), free, rand)
  const out: DayPhoto[] = []
  let k = 0
  for (const p of list) {
    if (kept.has(p.id)) out.push(p)
    else if (k < fresh.length) out.push(fresh[k++])
  }
  return out
}

/** Is there anything for Shuffle to change? Not when every photo is kept. */
export function canShuffleKeeping(mode: ShuffleMode, pool: DayPhoto[], list: DayPhoto[], kept: ReadonlySet<string>): boolean {
  const keep = list.filter(p => kept.has(p.id))
  if (keep.length === 0) return canShuffle(mode, pool, list.length)
  const free = list.length - keep.length
  return free > 0 && canShuffle(mode, restPool(mode, pool, keep, free), free)
}

/** Public photos only: each photo that isn't public is swapped for a public one, from the same year when there is one; with none left it goes. */
export function publicSwap(mode: ShuffleMode, pool: DayPhoto[], list: DayPhoto[]): DayPhoto[] {
  const used = new Set(list.filter(p => p.privacy === 0).map(p => p.id))
  const out: DayPhoto[] = []
  list.forEach((p, i) => {
    if (p.privacy === 0) { out.push(p); return }
    const free = pool.filter(q => q.privacy === 0 && !used.has(q.id))
    if (free.length === 0) return
    const same = free.filter(q => yearOf(q) === yearOf(p))
    const have = [...out, ...list.slice(i + 1).filter(q => q.privacy === 0)]   // spread out from every photo staying, the new ones included
    const pick = same.length > 0 ? farthest('year', same, []) : farthest(mode, free, have)
    out.push(pick); used.add(pick.id)
  })
  return out
}

/** The Replace box's photos for some years (#458): each year's whole list once it is loaded (until then, the photos the page has), public ones only when asked,
 *  without the photos already in the picture, earliest first by time taken. The menu counts a year with exactly this, so the count matches the list. */
export function replaceChoices(o: { years: readonly string[]; loaded: Readonly<Record<string, DayPhoto[]>>; fallback: readonly DayPhoto[]; inPicture: ReadonlySet<string>; publicOnly: boolean }): DayPhoto[] {
  return o.years.flatMap(y => (o.loaded[y] ?? o.fallback.filter(p => yearOf(p) === y)).filter(p => (!o.publicOnly || p.privacy === 0) && !o.inPicture.has(p.id)))
    .sort((a, b) => timeOf(a) - timeOf(b))
}
