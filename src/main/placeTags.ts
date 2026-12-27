import type Database from 'better-sqlite3'
import { makeLookup, type Lookup, type Topo } from './placeLookup'
import { loadSettings } from './settings'
import { allAtOnce, eachLink, type Steps } from './steps'
import { countOf } from '../shared/counts'
import { plain } from '../shared/titlePlace'
import countriesTopo from '../renderer/assets/countries-50m.json'
import statesTopo from '../renderer/assets/states-us.json'
import type { AuditConfidence, AuditPlace } from '../shared/types'

// No country or state tag (#303): photos pinned in a country or US state that don't carry the tag you usually give that place.
// The tag is learned from your own photos, never from a list: a tag counts as a place's tag when 95% or more of its located photos are in that
// place and it is on at least half of that place's photos (so "NY" and "New York" can both count). The one suggested is the one on the most photos,
// or the place's own name or postal code when it is nearly as common. You confirm the pairing once on the row before adding it.
// Countries outside the US, and US states (the US as a country is rarely tagged, so it never settles). Worked out on this Mac; nothing is sent to Flickr.

const MIN_PLACE_PHOTOS = 20   // a place needs this many located photos before its tag can be learned
const INSIDE = 0.95           // a place tag's located photos are nearly all inside the place
const COVERS = 0.5            // and it is on at least half of the place's photos
const NAME_NEAR = 0.05        // the place's own name wins when its share is within this of the top tag's
const POSTAL: Record<string, string> = { Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY', 'Puerto Rico': 'PR' }
const US = 'United States of America'
// A country's standard short form, which counts as its name (#303 fix pass); everything else that isn't the name is a part of it or another language
const COUNTRY_SHORT: Record<string, string[]> = { 'United Kingdom': ['uk'], 'United Arab Emirates': ['uae'], 'Czechia': ['czechrepublic'], 'Netherlands': ['holland', 'thenetherlands'] }
const SHORT: Record<string, string> = { [US]: 'United States' }

export type PlacePrivacy = 'public' | 'all'
export const placePrivacy = (): PlacePrivacy => (loadSettings().placeTagPrivacy === 'all' ? 'all' : 'public')

export interface PlaceDraft {
  category: 'placetag'; tag: string; display: string; count: number; confidence: AuditConfidence
  replacement: string; evidence: string; spellings: string[]; place: AuditPlace
}
export interface PlaceResult { drafts: PlaceDraft[]; photoIds: Map<string, string[]>; owned: Set<string> }   // owned: "photo|tag" this check suggests, so Photos missing a tag leaves them to it

let countries: Lookup | null = null, states: Lookup | null = null
/** The place key ("state:New York", "country:Japan") a point is in, or null at sea. */
function placeAt(lat: number, lon: number): string | null {
  countries ??= makeLookup(countriesTopo as unknown as Topo, 'countries')
  states ??= makeLookup(statesTopo as unknown as Topo, 'states')
  const c = countries.locate(lon, lat, 1)
  if (!c) return null
  if (c !== US) return `country:${c}`
  const s = states.locate(lon, lat, 0.25)
  return s ? `state:${s}` : null
}

const confirmKey = (place: string): string => `placetag:${place}`
/** The tag you confirmed for a place, if any. */
export function confirmedTag(db: Database.Database, place: string): string | null {
  return (db.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(confirmKey(place)) as { value: string } | undefined)?.value ?? null
}
/** Confirm (or, with null, forget) the tag for a place. The row asks again once forgotten. */
export function confirmPlaceTag(db: Database.Database, place: string, tag: string | null): void {
  if (tag === null) db.prepare('DELETE FROM tag_index_meta WHERE key = ?').run(confirmKey(place))
  else db.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(confirmKey(place), tag)
}
/** Every confirmed pairing, for Tune checks. */
export function confirmedPlaceTags(db: Database.Database): { place: string; name: string; tag: string }[] {
  return (db.prepare("SELECT key, value FROM tag_index_meta WHERE key LIKE 'placetag:%' ORDER BY key").all() as { key: string; value: string }[])
    .map(r => { const place = r.key.slice('placetag:'.length); return { place, name: SHORT[place.split(':')[1]] ?? place.split(':')[1], tag: r.value } })
}

export const detectPlaceTags = (db: Database.Database, privacy: PlacePrivacy = placePrivacy()): PlaceResult => allAtOnce(placeSteps(db, privacy))
export function* placeSteps(db: Database.Database, privacy: PlacePrivacy = placePrivacy()): Steps<PlaceResult> {
  let i = 0
  const photos = db.prepare('SELECT photo_id AS id, latitude AS lat, longitude AS lon, privacy FROM photo_meta WHERE has_location = 1 AND latitude IS NOT NULL AND longitude IS NOT NULL').all() as { id: string; lat: number; lon: number; privacy: number | null }[]
  // Each spot (about a kilometer) is looked up once
  const spotPlace = new Map<string, string | null>()
  const placeOf = new Map<string, string>()
  for (const p of photos) {
    if (++i % 500 === 0) yield
    const k = `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`
    let place = spotPlace.get(k)
    if (place === undefined) { place = placeAt(p.lat, p.lon); spotPlace.set(k, place) }
    if (place) placeOf.set(p.id, place)
  }
  const names = new Map<number, { name: string; display: string }>()
  for (const r of db.prepare('SELECT id, name, display FROM tag_names WHERE photo_count > 0').all() as { id: number; name: string; display: string | null }[]) if (!r.name.includes(':')) names.set(r.id, { name: r.name, display: r.display ?? r.name })
  const tagsOf = new Map<string, number[]>()
  yield
  yield* eachLink(db, (photo, tag) => {
    if (!placeOf.has(photo) || !names.has(tag)) return
    const a = tagsOf.get(photo); if (a) a.push(tag); else tagsOf.set(photo, [tag])
  })
  const located = new Map<number, number>()   // tag -> located photos carrying it
  const byPlace = new Map<string, string[]>()
  for (const [id, place] of placeOf) {
    if (++i % 2000 === 0) yield
    const l = byPlace.get(place); if (l) l.push(id); else byPlace.set(place, [id])
    for (const t of tagsOf.get(id) ?? []) located.set(t, (located.get(t) ?? 0) + 1)
  }
  // Learn each place's tags (3.35 UAT, Dana's fix-pass trial): only true names for the place count, so a region inside it never stands in for it
  // (San Francisco Bay Area on most of your California photos, New Orleans on most of your Louisiana ones).
  // - a US state: its own name, its postal code, and Washington DC for DC
  // - a country: its own name and its standard short form (UK). A part of it never counts (the owner, 3.35 UAT: "UK includes England. England doesn't
  //   include UK."), nor do other-language names: a Japan photo with Nippon but not Japan is listed, since you add them together
  // A name tag has to be mostly inside the place (95%), but needn't be on half its photos (CA is often on fewer than California).
  // A place with no name tag at all still gets a row, suggesting its most used tag, for you to confirm or replace (it shows unconfirmed until then).
  const clean = (x: string): string => plain(x).replace(/[^\p{L}\p{N}]/gu, '')
  const learned = new Map<string, { tags: number[]; chosen: number; share: number }>()
  for (const [place, ids] of byPlace) {
    if (ids.length < MIN_PLACE_PHOTOS) continue
    yield
    const inPlace = new Map<number, number>()
    for (const id of ids) for (const t of tagsOf.get(id) ?? []) inPlace.set(t, (inPlace.get(t) ?? 0) + 1)
    const inside = [...inPlace].filter(([t, n]) => n / (located.get(t) ?? Infinity) >= INSIDE).sort((a, b) => b[1] - a[1])
    const name = place.split(':')[1]
    const full = new Set([clean(SHORT[name] ?? name), clean(name), ...(name === 'District of Columbia' ? ['washingtondc'] : [])])
    const own = new Set([...full, ...(POSTAL[name] ? [POSTAL[name].toLowerCase()] : []), ...(COUNTRY_SHORT[name] ?? [])])
    const named = inside.filter(([t]) => own.has(clean(names.get(t)!.name)))   // Flickr's names keep accents (méxico); compare them without (code review)
    const common = inside.filter(([, n]) => n / ids.length >= COVERS)
    let tags: [number, number][]
    if (named.length) {
      tags = named
    } else {
      if (!common.length) continue
      tags = common.filter(([, n]) => n >= common[0][1] - NAME_NEAR * ids.length)   // no name: the most used tag (and any as common), to confirm
    }
    const chosen = named.find(([t]) => full.has(clean(names.get(t)!.name))) ?? tags[0]   // the full name first, then the postal code or the most used
    learned.set(place, { tags: tags.map(([t]) => t), chosen: chosen[0], share: chosen[1] / ids.length })
  }
  // A photo carrying another place's tag (a border, an outline that is off by a little) is left alone
  const otherPlace = new Map<number, string>()
  for (const [place, l] of learned) for (const t of l.tags) otherPlace.set(t, place)
  const want = (p: { privacy: number | null }): boolean => privacy === 'all' || p.privacy === 0
  const privacyOf = new Map(photos.map(p => [p.id, p]))
  const drafts: PlaceDraft[] = []
  const photoIds = new Map<string, string[]>()
  const owned = new Set<string>()
  const idsByName = new Map<string, number[]>()
  for (const [id, t] of names) { const k = clean(t.name); const a = idsByName.get(k); if (a) a.push(id); else idsByName.set(k, [id]) }   // by the accent-free name, as a typed tag is looked up (code review)
  for (const [place, l] of learned) {
    yield
    const confirmed = confirmedTag(db, place)
    const mine = new Set([...l.tags, ...(confirmed ? idsByName.get(clean(confirmed)) ?? [] : [])])   // a tag you typed for the place counts too
    const missing = byPlace.get(place)!.filter(id => {
      const ts = tagsOf.get(id) ?? []
      if (ts.some(t => mine.has(t))) return false
      if (ts.some(t => otherPlace.has(t) && otherPlace.get(t) !== place)) return false
      return want(privacyOf.get(id)!)
    })
    if (!missing.length) continue
    const name = place.split(':')[1]
    const shown = SHORT[name] ?? name
    const chosenName = names.get(l.chosen)!
    const chosen = confirmed ?? (clean(chosenName.name) === clean(shown) ? shown : chosenName.display)   // the place's own spelling for its name (Flickr may hold another, like Flo-Rida)
    const key = `place-${plain(place).replace(/[^\p{L}\p{N}]+/gu, '-')}`
    drafts.push({
      category: 'placetag', tag: key, display: chosen, count: missing.length, confidence: 'medium', replacement: chosen, spellings: [],
      evidence: `${countOf(missing.length, `${privacy === 'public' ? 'public ' : ''}photo`)} in ${shown} without ${l.tags.length > 1 ? 'any of your tags for it' : 'your tag for it'}`,
      place: { key: place, name: shown, level: place.startsWith('state:') ? 'state' : 'country', tags: l.tags.map(t => (clean(names.get(t)!.name) === clean(shown) ? shown : names.get(t)!.display)), share: Math.round(l.share * 100), confirmed: confirmed !== null, publicOnly: privacy === 'public' }
    })
    photoIds.set(key, missing)
    const tagNames = [...new Set([...mine].map(t => names.get(t)?.name).filter((n): n is string => !!n))]
    for (const pid of missing) for (const n of tagNames) owned.add(`${pid}|${n}`)
  }
  drafts.sort((a, b) => b.count - a.count)
  return { drafts, photoIds, owned }
}
