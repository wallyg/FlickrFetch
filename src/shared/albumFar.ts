// Photos placed far from the rest of their album (#446). The owner's library trials chose the rule (13 Dec 2026): the first trial's option 4
// for place albums, and after UAT found a two-city trip album listing every photo of its second city, option F for the rest (Dana's re-trial,
// docs/reviews/data-albumfar-rule-3.31.md: 292 photos in 73 albums instead of 3,534, the same 50 real slips, a Paris and London trip listing only
// its airports and home).
//   - Needs at least 5 photos with a location.
//   - The album's middle is the median latitude and the median longitude, so a few strays cannot drag it.
//   - "Far" is 10 times the album's usual (median) distance from its middle, and never less than 10 km.
//   - A photo beyond that is listed when fewer than 3 other photos of the album are within that distance of it (it is alone there).
//   - Its group is the photo and the album's photos within "far" of it. In a place album (one spot: a neighborhood, a park) it is also listed
//     when it is more than 300 km off and its group is under 10% of the album. In any other album (a trip, a subject, people) it is also listed
//     when its group is under 2% of the album, so a second city stays quiet and a handful at an airport does not.
//   - In a place album a batch of strays is listed too, however many are together, as long as all the strays make up 10% of the album or less (#506).

export const FAR_MIN_PHOTOS = 5
export const FAR_TIMES = 10
export const FAR_MIN_KM = 10
export const FAR_ALONE_BELOW = 3
export const FAR_ALWAYS_KM = 300
export const PLACE_GROUP_UNDER = 0.10
export const OTHER_GROUP_UNDER = 0.02

// Strays in a place album: this many times the usual distance from its middle and at least this far out, when they are only this share of the album. The map lists
// them, and May not fit its album sets them aside before it measures the album, so they can't stretch it and hide themselves (#506). A neighborhood
// album's usual distance is small and a whole state's is big, so what counts as a stray follows the album (Dana's trials, 3.48).
export const STRAY_KM = 25
export const STRAY_SHARE = 0.10
/** How far out the strays of a place album begin. Infinity when it has none, or too many to be strays. `sorted`: every photo's distance from the middle, nearest first. */
export function strayEdge(sorted: number[]): number {
  if (!sorted.length) return Infinity
  const edge = Math.max(FAR_TIMES * sorted[Math.floor(sorted.length / 2)], STRAY_KM)
  const out = sorted.filter(d => d > edge).length
  return out > 0 && out <= STRAY_SHARE * sorted.length ? edge : Infinity
}

export interface Spot { id: string; lat: number; lon: number }
export interface FarResult { far: { id: string; km: number }[]; farKm: number; middle: { lat: number; lon: number } | null }

/** The distance between two places in kilometers, along the Earth's surface. */
export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** The photos far from the rest, farthest first. */
export function farFromRest(located: Spot[], kind: 'date' | 'place' | 'tag' | 'anything' = 'place'): FarResult {
  if (located.length < FAR_MIN_PHOTOS) return { far: [], farKm: 0, middle: null }
  const middle = { lat: median(located.map(s => s.lat)), lon: median(located.map(s => s.lon)) }
  const dist = located.map(s => km(middle, s))
  const farKm = Math.max(FAR_TIMES * median(dist), FAR_MIN_KM)
  const far: { id: string; km: number }[] = []
  const stray = kind === 'place' ? strayEdge([...dist].sort((a, b) => a - b)) : Infinity
  located.forEach((s, i) => {
    const d = dist[i]
    if (d <= farKm) return
    if (d > stray) { far.push({ id: s.id, km: d }); return }
    // Count neighbors only as far as the answer needs: 3 for "alone", or the group share that decides (code review, 3.31: counting them all
    // stalled big albums). A place-album photo within 300 km is decided by the alone test alone
    const groupUnder = kind === 'place' ? (d > FAR_ALWAYS_KM ? PLACE_GROUP_UNDER : 0) : OTHER_GROUP_UNDER
    const enough = Math.max(FAR_ALONE_BELOW, Math.ceil(groupUnder * located.length))   // near + 1 reaching this many means it isn't listed
    let near = 0
    for (let j = 0; j < located.length && near < enough; j++) if (j !== i && km(s, located[j]) <= farKm) near++
    const listed = near < FAR_ALONE_BELOW || (groupUnder > 0 && (near + 1) / located.length < groupUnder)
    if (listed) far.push({ id: s.id, km: d })
  })
  far.sort((a, b) => b.km - a.km)
  return { far, farKm, middle }
}

/** "1,900 km", "130 km", "12 km": how far, in plain words. */
export const kmLabel = (d: number): string => `${Math.round(d).toLocaleString('en-US')} km`
/** The same in miles, which the app's American English shows (Paige's fresh-eyes read, 3.31): "1,182 miles", "1 mile". */
export const milesLabel = (d: number): string => { const m = Math.max(1, Math.round(d * 0.621371)); return `${m.toLocaleString('en-US')} ${m === 1 ? 'mile' : 'miles'}` }
