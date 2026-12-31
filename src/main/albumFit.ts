import type Database from 'better-sqlite3'
import { albumsDb } from './albumDb'
import { onDatabaseChange } from './database'
import { clearFineReason, moveFineReason } from './fineReasons'
import { setPlanned, suggestedBefore } from './fixRecord'
import { ownerNsid } from './owner'
import { foldAccents } from '../shared/tags'
import { loadSettings } from './settings'
import { allAtOnce, eachLink, type Steps } from './steps'
import { checkTime } from './checkTime'
import { strayEdge } from '../shared/albumFar'
import { searchFold } from '../shared/straighten'
import { countOf } from '../shared/counts'
import { alreadyThere, dayText, fitJob, judgedText, milesText, named, shortDays, takenText, whyMissing, whyNotFit } from '../shared/albumFitWords'
import type { FitCsvRow, MisfitReason, AlbumExportQuery, AlbumFitPhoto, AlbumFitSettings, AlbumFitStats, AlbumItem, AlbumKind, AlbumKindLeft, AlbumKindRow, AlbumListPage, AlbumSetRequest, PlanStatus } from '../shared/types'

// Album fit (3.8): which photos may not belong in their album, and which albums may be missing photos. Worked out on this computer from the
// library list and the album list (dates, places, tags). Suggestions only: nothing here changes Flickr.
//
// Each album gets a profile from its own photos, and an "organised by" kind (guessed, or chosen by you): date (an event or an age
// album), place (a place album), tag (an album of one subject) or anything (left alone).

// The numbers behind the judging: defaults, and what Tune checks may change (anything missing or out of range uses its default)
export const FIT_DEFAULTS: AlbumFitSettings = { share: 95, gapDays: 45, isolated: 2, farTimes: 2.5, farKm: 0.5, titleShare: 75, titleMin: 5, nearShare: 80, nearMin: 3, nearMinutes: 30, nearMeters: 300, bothOnly: 0, titleMode: 1, titleAutoMin: 30, wrongOn: 1, doubleOn: 1, vouchShare: 50 }
export interface Level {
  share: number; gap: number; isolated: number; farTimes: number; farAdd: number
  titleShare: number; titleMin: number; nearShare: number; nearMin: number; nearSeconds: number; nearKm: number; bothOnly: boolean; titleMode: number; titleAuto: number; wrongOn: boolean; doubleOn: boolean; vouch: number
}
// The settings turned into working numbers: anything missing or out of range falls back to its default or the nearest allowed value
export function levelFrom(set: Partial<AlbumFitSettings>): Level {
  const num = (v: unknown, def: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def)
  const D = FIT_DEFAULTS
  return {
    share: num(set.share, D.share, 70, 100) / 100, gap: Math.round(num(set.gapDays, D.gapDays, 3, 365)),
    isolated: Math.round(num(set.isolated, D.isolated, 0, 20)), farTimes: num(set.farTimes, D.farTimes, 1, 10), farAdd: num(set.farKm, D.farKm, 0, 20),
    titleShare: num(set.titleShare, D.titleShare, 50, 100) / 100, titleMin: Math.round(num(set.titleMin, D.titleMin, 2, 50)),
    nearShare: num(set.nearShare, D.nearShare, 50, 100) / 100, nearMin: Math.round(num(set.nearMin, D.nearMin, 1, 20)),
    nearSeconds: Math.round(num(set.nearMinutes, D.nearMinutes, 1, 240)) * 60, nearKm: num(set.nearMeters, D.nearMeters, 20, 2000) / 1000,
    bothOnly: num(set.bothOnly, D.bothOnly, 0, 1) >= 1, titleMode: num(set.titleMode, D.titleMode, 0, 1) >= 1 ? 1 : 0, titleAuto: num(set.titleAutoMin, D.titleAutoMin, 0, 100) / 100, wrongOn: num(set.wrongOn, D.wrongOn, 0, 1) >= 1, doubleOn: num(set.doubleOn, D.doubleOn, 0, 1) >= 1, vouch: num(set.vouchShare, D.vouchShare, 0, 100) / 100
  }
}
export const levelFromSettings = (): Level => levelFrom(loadSettings().albumFit ?? {})

// Everything below is judged against the album's own cluster, never against fixed distances or dates alone:
//   dates: a few dense visits (runs of photos at most GAP_DAYS apart); an outlier is a photo on its own, away from every visit
//   place: the album's own spread (its 95th-percentile distance from the middle); an outlier is a clear multiple of that spread
//   tags: the album's distinctive tags (common in the album, rare elsewhere); an outlier carries none of them
const VISIT_MIN = 5             // a visit is a run of at least this many photos
const MAX_VISITS = 4            // a date album has at most this many visits
const VISIT_PAD_DAYS = 14       // a photo this close to a visit may belong to it
const FAMILY_SHARE = 0.1        // a tag belongs to an album's family when this share of its photos carry it...
const FAMILY_LIFT = 5           // ...and it is this many times more common there than in the whole library
const STRONG_SHARE = 0.5        // a clear subject tag: on at least half the album
const STRONG_LIFT = 8
const MIN_MEMBERS = 30          // an album needs this many photos before it is judged on a guess (10 when you chose its kind)
const MIN_CHOSEN = 10
const PLACE_SPREAD_KM = 25      // an album is a place album only if most of its photos sit within this distance of its middle
const DEFINING_SHARE = 0.9      // a tag is "defining" when this share of an album's photos carry it
// Words too common in album names to say anything about a photo
const NAME_STOPWORDS = new Set(['the', 'and', 'around', 'album', 'photos', 'trip', 'with', 'from', 'north', 'south', 'east', 'west', 'near'])
const AWAY_KM = 50              // an album centred this far from where most of the library was taken counts as away from home
const FAR_FACTOR = 3            // a photo is far from its album when it is this many album-radiuses from the centre
const TITLE_OFTEN_SHARE = 0.25  // a title place that goes with this album at least this often is never called a misfile
const OWN_PLACE_SHARE = 0.25    // a place this share of an album's own titles name is part of that album, not a different place (#595)
const SERIES_MIN = 3            // an album's kind is guessed from its series when at least this many others in it are judged...
const SERIES_SHARE = 0.6        // ...and this share of them go by the same kind (#494)
const VOUCH_FAR_KM = 25         // a photo this far (and 10 times the album's "far" distance) from its album is flagged even when nearby photos are in the album

export interface Info { date: string; ts: number | null; lat: number | null; lon: number | null; title: string; thumb: string }   // ts: seconds since 1970 (null without a date)
interface Loc { lat: number; lon: number; rad: number; far: number; p80: number }   // rad: the album's area; far: beyond this a photo is out of place
export interface Profile {
  id: string; title: string; thumb: string; created: number | null
  members: string[]; kind: AlbumKind; pick: AlbumKind; guessed: boolean; eligible: boolean   // pick: what the app would choose; kind: what is used (yours when you chose one)
  lo: string; hi: string; span: number; loc: Loc | null; defining: number[]
  visits: { from: string; to: string }[]; isolated: Set<string> | null   // isolated: dates of photos on their own (null: judge by the album's overall window)
  family: number[]; strong: number[]
  series?: { name: string; agree: number; of: number }   // the app's pick came from the other albums with the same start to their name
}
// Why a photo may not fit, as facts: photos of one album with the same types, better album and evidence are one row, so the words are made for the row (#491)
export interface Misfit {
  photoId: string; albumId: string; types: MisfitReason[]
  km?: number          // place: how far from the middle of the album
  noPlace?: true       // date: it has no location, so it can't be told from a later visit
  other?: string       // wrong, double: the album it fits better
  how?: 'title' | 'near'; start?: string   // what points there: its title (and how that starts), or the photos taken beside it
}
export interface Hint { title: boolean; near: boolean; named: boolean }   // what suggests a photo: its title, the photos beside it; named: a word of the album's name is in its title or tags
export interface Missing { albumId: string; photoIds: string[]; hints: Map<string, Hint>; tags: string[]; words: string[] }
export interface Fit { titledPercent: number; titlesOn: boolean; profiles: Map<string, Profile>; infos: Map<string, Info>; tagNames: Map<number, string>; nameOf: (ids: number[]) => string[]; misfits: Misfit[]; missing: Missing[] }

let cache: { key: string; fit: Fit } | null = null
onDatabaseChange(() => { cache = null })
let kindVersion = 0

const km = (aLat: number, aLon: number, bLat: number, bLon: number): number => {
  const r = Math.PI / 180
  const dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
const days = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
const addDays = (iso: string, n: number): string => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10)
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const pct = <T,>(sorted: T[], p: number): T => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]

// The distinctive words of an album's name (accents and case ignored): "Wimbledon" and "london" in "London: Wimbledon and Around"
const nameWords = (title: string): string[] =>
  foldAccents(title.toLowerCase()).split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !NAME_STOPWORDS.has(w) && !/^\d+$/.test(w))

// The place a title starts with: "City - Neighbourhood: Subject" gives [city, neighbourhood]; "City: Subject" gives [city]. Accents and case ignored.
import { titlePlace, plain } from '../shared/titlePlace'
export { titlePlace, plain }
// Photos taken close together in time and place ("nearby"), found day by day. Only geotagged photos with a time can have neighbours.
export function nearbyPhotos(infos: Map<string, Info>, seconds: number, maxKm: number): Map<string, string[]> {
  const byDay = new Map<string, { ts: number; id: string }[]>()
  for (const [id, i] of infos) {
    if (i.ts === null || i.lat === null || i.lon === null || !i.date) continue
    const day = byDay.get(i.date); if (day) day.push({ ts: i.ts, id }); else byDay.set(i.date, [{ ts: i.ts, id }])
  }
  const out = new Map<string, string[]>()
  const add = (a: string, b: string): void => { const l = out.get(a); if (l) l.push(b); else out.set(a, [b]) }
  for (const list of byDay.values()) {
    list.sort((a, b) => a.ts - b.ts)
    let from = 0
    for (let i = 0; i < list.length; i++) {
      while (list[from].ts < list[i].ts - seconds) from++
      const a = infos.get(list[i].id)!
      for (let k = from; k < i; k++) {
        const b = infos.get(list[k].id)!
        if (km(a.lat as number, a.lon as number, b.lat as number, b.lon as number) <= maxKm) { add(list[i].id, list[k].id); add(list[k].id, list[i].id) }
      }
    }
  }
  return out
}

// "Nested": one album's area lies inside the other's (a museum inside a district). "Apart": the two areas do not touch.
const nestedAreas = (a: Profile, b: Profile): boolean => {
  if (!a.loc || !b.loc) return false
  const d = km(a.loc.lat, a.loc.lon, b.loc.lat, b.loc.lon)
  return d + Math.min(a.loc.rad, b.loc.rad) <= Math.max(a.loc.rad, b.loc.rad) * 1.1
}
const apartAreas = (a: Profile, b: Profile): boolean => !!a.loc && !!b.loc && km(a.loc.lat, a.loc.lon, b.loc.lat, b.loc.lon) > a.loc.rad + b.loc.rad
// Two albums named "City: Part", with different parts that are not a longer form of each other ("La Boca" and "La Boca - Bombonera" are one inside the other)
function siblingNames(a: string, b: string): boolean {
  const ta = plain(a), tb = plain(b)
  if (!ta.includes(':') || !tb.includes(':')) return false
  const [pa, ra] = [ta.slice(0, ta.indexOf(':')).trim(), ta.slice(ta.indexOf(':') + 1).trim()]
  const [pb, rb] = [tb.slice(0, tb.indexOf(':')).trim(), tb.slice(tb.indexOf(':') + 1).trim()]
  return pa === pb && !(ra.startsWith(rb) || rb.startsWith(ra))
}

// What the other albums of the same series go by: the series is the album's name before its colon
function seriesPicks(profiles: Map<string, Profile>): Map<string, { kind: AlbumKind; name: string; agree: number; of: number }> {
  const bySeries = new Map<string, Profile[]>()
  for (const p of profiles.values()) {
    const t = plain(p.title), at = t.indexOf(':')
    const name = at > 0 ? t.slice(0, at).trim() : ''
    if (name) bySeries.set(name, [...(bySeries.get(name) ?? []), p])
  }
  const out = new Map<string, { kind: AlbumKind; name: string; agree: number; of: number }>()
  for (const all of bySeries.values()) {
    if (all.length <= SERIES_MIN) continue
    const votes = new Map<AlbumKind, number>()
    for (const p of all) if (p.eligible && p.kind !== 'anything') votes.set(p.kind, (votes.get(p.kind) ?? 0) + 1)
    for (const p of all) {
      const mine = p.eligible && p.kind !== 'anything' ? p.kind : null
      let kind: AlbumKind | null = null, agree = 0, of = 0
      for (const [k, v] of votes) { const c = v - (k === mine ? 1 : 0); of += c; if (c > agree) { kind = k; agree = c } }
      if (kind && of >= SERIES_MIN && agree / of >= SERIES_SHARE) out.set(p.id, { kind, name: p.title.split(/[:\uFF1A]/)[0].trim(), agree, of })
    }
  }
  return out
}

// Whether the title rules are in use: not switched off, and enough titles start with a place
export function titleRulesOn(infos: Map<string, Info>, level: Level): boolean {
  if (level.titleMode === 0) return false
  let titled = 0
  for (const i of infos.values()) if (titlePlace(i.title)) titled++
  return infos.size > 0 && titled / infos.size >= level.titleAuto
}

function profileOf(id: string, title: string, thumb: string, created: number | null, members: string[], infos: Map<string, Info>, tags: Map<string, number[]>, libCount: Map<number, number>, total: number, level: Level, chosen: AlbumKind | undefined): Profile {
  const base: Profile = { id, title, thumb, created, members, kind: chosen ?? 'anything', pick: 'anything', guessed: !chosen, eligible: false, lo: '', hi: '', span: 0, loc: null, defining: [], visits: [], isolated: null, family: [], strong: [] }
  const known = members.filter(p => infos.has(p))
  const dates = known.map(p => infos.get(p)!.date).filter(d => d).sort()
  if (known.length < (chosen ? MIN_CHOSEN : MIN_MEMBERS) || dates.length === 0) return base
  const lo = dates[Math.floor(dates.length * 0.05)], hi = pct(dates, 0.95)
  const span = days(lo, hi)

  // Dates: runs of photos at most GAP_DAYS apart. A date album has a few big runs (visits) holding nearly everything.
  const runs: { from: string; to: string; size: number }[] = [{ from: dates[0], to: dates[0], size: 1 }]
  for (const d of dates.slice(1)) {
    const last = runs[runs.length - 1]
    if (days(last.to, d) <= level.gap) { last.to = d; last.size++ } else runs.push({ from: d, to: d, size: 1 })
  }
  const big = runs.filter(r => r.size >= VISIT_MIN)
  const clustered = big.length >= 1 && big.length <= MAX_VISITS && big.reduce((n, r) => n + r.size, 0) >= level.share * dates.length
  const isolated = clustered ? new Set<string>() : null
  if (isolated) for (const r of runs) if (r.size <= level.isolated) { isolated.add(r.from); isolated.add(r.to) }
  const visits = clustered ? big.map(r => ({ from: r.from, to: r.to })) : [{ from: lo, to: hi }]

  // Place: the album's own spread
  const located = known.map(p => infos.get(p)!).filter(i => i.lat !== null && i.lon !== null)
  let loc: Loc | null = null
  if (located.length >= 0.8 * known.length) {
    const cLat = median(located.map(i => i.lat as number)), cLon = median(located.map(i => i.lon as number))
    const d = located.map(i => km(cLat, cLon, i.lat as number, i.lon as number)).sort((a, b) => a - b)
    const place = chosen ? chosen === 'place' : pct(d, 0.8) <= PLACE_SPREAD_KM
    // A place album's strays are set aside before it is measured, or enough of them stretch it until they look at home (#506)
    const edge = place ? strayEdge(d) : Infinity
    const p95 = pct(d.filter(x => x <= edge), 0.95)
    loc = { lat: cLat, lon: cLon, rad: Math.max(p95 * 1.5, 0.3), far: Math.max(p95 * level.farTimes, p95 + level.farAdd, 0.3), p80: pct(d, 0.8) }
  }

  // Tags: shared by nearly all of the album (defining), and the album's family of distinctive tags
  const counts = new Map<number, number>()
  for (const p of known) for (const t of tags.get(p) ?? []) counts.set(t, (counts.get(t) ?? 0) + 1)
  const lift = (t: number, c: number): number => (c / known.length) / ((libCount.get(t) ?? 1) / total)
  const defining = [...counts.entries()].filter(([, c]) => c >= DEFINING_SHARE * known.length).map(([t]) => t)
  const family = [...counts.entries()].filter(([t, c]) => c >= FAMILY_SHARE * known.length && lift(t, c) >= FAMILY_LIFT).map(([t]) => t)
  const strong = [...counts.entries()].filter(([t, c]) => c >= STRONG_SHARE * known.length && lift(t, c) >= STRONG_LIFT).map(([t]) => t)

  // An album that fits both place and date is judged by place: most of the owner's albums are about where, and the flags barely change (measured on the real library)
  const guess: AlbumKind = loc && loc.p80 <= PLACE_SPREAD_KM ? 'place' : clustered ? 'date' : strong.length > 0 ? 'tag' : 'anything'
  return { ...base, kind: chosen ?? guess, pick: guess, eligible: true, lo, hi, span, loc, defining, visits, isolated, family, strong }
}

export function loadPhotoInfos(db: Database.Database): Map<string, Info> {
  const infos = new Map<string, Info>()
  for (const r of db.prepare('SELECT photo_id, title, thumb_url, date_taken, latitude, longitude FROM photo_meta').iterate() as IterableIterator<{ photo_id: string; title: string; thumb_url: string; date_taken: string; latitude: number | null; longitude: number | null }>) {
    const date = r.date_taken.slice(0, 10)
    const ok = date >= '1990-01-01' && date.length === 10
    // A date taken at exactly midnight has no real time (scans, date-only photos), so it is never "taken minutes apart" from anything
    const realTime = r.date_taken.length >= 19 && r.date_taken.slice(11, 19) !== '00:00:00'
    const ts = ok && realTime ? Date.parse(`${date}T${r.date_taken.length >= 19 ? r.date_taken.slice(11, 19) : '00:00:00'}Z`) / 1000 : NaN
    infos.set(r.photo_id, { date: ok ? date : '', ts: Number.isFinite(ts) ? ts : null, lat: r.latitude, lon: r.longitude, title: r.title, thumb: r.thumb_url })
  }
  return infos
}

export const compute = (db: Database.Database, level: Level): Fit => allAtOnce(fitSteps(db, level))
export function* fitSteps(db: Database.Database, level: Level): Steps<Fit> {
  let i = 0   // counts work, so a rest comes every so often
  const infos = loadPhotoInfos(db)
  yield
  const tags = new Map<string, number[]>()
  yield* eachLink(db, (photo, tag) => { const a = tags.get(photo); if (a) a.push(tag); else tags.set(photo, [tag]) })
  const memberOf = new Map<string, string[]>()
  for (const r of db.prepare('SELECT album_id, photo_id FROM album_photo').iterate() as IterableIterator<{ album_id: string; photo_id: string }>) {
    const a = memberOf.get(r.album_id); if (a) a.push(r.photo_id); else memberOf.set(r.album_id, [r.photo_id])
  }
  yield
  const libCount = new Map((db.prepare('SELECT tag_id, COUNT(*) AS n FROM tag_photo GROUP BY tag_id').all() as { tag_id: number; n: number }[]).map(r => [r.tag_id, r.n]))
  const chosen = new Map((db.prepare('SELECT album_id, kind FROM album_kind').all() as { album_id: string; kind: AlbumKind }[]).map(r => [r.album_id, r.kind]))
  const profiles = new Map<string, Profile>()
  for (const a of db.prepare('SELECT id, title, thumb_url, date_create FROM album').all() as { id: string; title: string; thumb_url: string; date_create: number | null }[]) {
    yield
    profiles.set(a.id, profileOf(a.id, a.title, a.thumb_url, a.date_create, memberOf.get(a.id) ?? [], infos, tags, libCount, infos.size, level, chosen.get(a.id)))
  }

  // An album in a series ("Lakeport: Harbor", "Lakeport: Old Mill") goes by what the others in it go by, when enough of them agree (#494).
  // Your own choice for an album always stays; it also counts as a vote for the others
  const picks = seriesPicks(profiles)
  for (const [id, s] of picks) {
    const p = profiles.get(id)!
    yield
    const again = chosen.has(id) || (p.eligible && p.pick === s.kind) ? p : profileOf(id, p.title, p.thumb, p.created, p.members, infos, tags, libCount, infos.size, level, s.kind)
    if (again.eligible) profiles.set(id, { ...again, pick: s.kind, guessed: p.guessed, ...(again.pick === s.kind && again === p ? {} : { series: { name: s.name, agree: s.agree, of: s.of } }) })
  }

  // Where most of the library was taken (the middle of all geotagged photos): an album centred far from it is an "away" album
  const located = [...infos.values()].filter(i => i.lat !== null && i.lon !== null)
  const home = located.length ? { lat: median(located.map(i => i.lat as number)), lon: median(located.map(i => i.lon as number)) } : null

  // Which albums each photo is in, the photos taken right beside each photo, and the place each title starts with
  const photoAlbums = new Map<string, string[]>()
  for (const [albumId, ids] of memberOf) for (const id of ids) { const l = photoAlbums.get(id); if (l) l.push(albumId); else photoAlbums.set(id, [albumId]) }
  yield
  const nearby = nearbyPhotos(infos, level.nearSeconds, level.nearKm)
  const placeCache = new Map<string, string[] | null>()
  // How many titles start with a place. When too few do (someone who names photos another way), the title rules switch themselves off
  let titled = 0
  for (const info of infos.values()) { if (++i % 2000 === 0) yield; if (titlePlace(info.title)) titled++ }
  const titledShare = infos.size ? titled / infos.size : 0
  const titlesOn = level.titleMode !== 0 && titledShare >= level.titleAuto
  const placeOf = (id: string): string[] | null => {
    if (!titlesOn) return null
    let p = placeCache.get(id)
    if (p === undefined) { p = titlePlace(infos.get(id)?.title ?? ''); placeCache.set(id, p) }
    return p
  }
  // A place album: at least half its photos start their title with a place, and those mostly name one city. Trip, family and theme albums are not place albums.
  const placeAlbums = new Set<string>()
  for (const [albumId, ids] of memberOf) {
    if (ids.length < 10) continue
    yield
    const places = ids.map(placeOf).filter((p): p is string[] => !!p)
    if (places.length < ids.length * 0.5) continue
    const cities = new Map<string, number>()
    for (const p of places) cities.set(p[0], (cities.get(p[0]) ?? 0) + 1)
    if (Math.max(...cities.values()) >= 0.8 * places.length) placeAlbums.add(albumId)
  }

  const tagNames = new Map<number, string>()
  let tagFold: Map<number, string> | null = null   // every tag with accents removed, read only when an album's name needs matching
  const foldedTag = (id: number): string => {
    if (!tagFold) { tagFold = new Map(); for (const r of db.prepare('SELECT id, name FROM tag_names').iterate() as IterableIterator<{ id: number; name: string }>) tagFold.set(r.id, foldAccents(r.name)) }
    return tagFold.get(id) ?? ''
  }
  const nameOf = (ids: number[]): string[] => {
    const need = ids.filter(i => !tagNames.has(i))
    if (need.length) for (const r of db.prepare(`SELECT id, name FROM tag_names WHERE id IN (${need.map(() => '?').join(',')})`).all(...need) as { id: number; name: string }[]) tagNames.set(r.id, r.name)
    return ids.map(i => tagNames.get(i) ?? '').filter(Boolean)
  }

  const misfits: Misfit[] = []
  const missing: Missing[] = []
  const isIn = (pid: string, albumId: string): boolean => (photoAlbums.get(pid) ?? []).includes(albumId)

  // Photos grouped by the place their title starts with, which albums hold each group, and the one album that holds most of a group
  const groups = new Map<string, string[]>()
  for (const id of infos.keys()) {
    if (++i % 2000 === 0) yield
    const p = placeOf(id); if (!p) continue
    const k = p.join('|'); const g = groups.get(k); if (g) g.push(id); else groups.set(k, [id])
  }
  const titleVotes = new Map<string, Map<string, number>>()
  const titleHome = new Map<string, string>()
  for (const [k, ids] of groups) {
    const votes = new Map<string, number>()
    for (const id of ids) for (const a of photoAlbums.get(id) ?? []) votes.set(a, (votes.get(a) ?? 0) + 1)
    titleVotes.set(k, votes)
    if (ids.length < level.titleMin) continue
    let best = '', c = 0
    for (const [a, v] of votes) if (v > c) { best = a; c = v }
    if (best && c / ids.length >= level.titleShare) titleHome.set(k, best)
  }
  // How often an album's own "City - Neighborhood" titles name one place
  const ownPlaces = new Map<string, Map<string, number>>()
  const ownShare = (prof: Profile, key: string): number => {
    let m = ownPlaces.get(prof.id)
    if (!m) {
      m = new Map([['', 0]]); ownPlaces.set(prof.id, m)
      for (const id of prof.members) { const p = placeOf(id); if (p?.length === 2) { const k = p.join('|'); m.set(k, (m.get(k) ?? 0) + 1); m.set('', m.get('')! + 1) } }
    }
    return (m.get(key) ?? 0) / (m.get('') || 1)
  }
  const inArea = (p: Profile, i: Info): boolean => !!p.loc && i.lat !== null && i.lon !== null && km(p.loc.lat, p.loc.lon, i.lat, i.lon) <= p.loc.rad
  // A photo filed in the wrong place's album (#180), or in two albums for different places (#181). Only between place albums whose areas
  // do not overlap (or that are sibling districts by name), never when one lies inside the other, and the title wins: if it supports this
  // album, nothing overrules it. Only a neighbourhood-level title ("City - Neighbourhood") is specific enough to call a misfile.
  const judgeWrong = (prof: Profile, pid: string, info: Info): { type: 'wrong' | 'double'; other: string; how: 'title' | 'near'; start?: string } | null => {
    if (!(level.wrongOn || level.doubleOn) || !placeAlbums.has(prof.id)) return null
    const place = placeOf(pid)
    const key = place ? place.join('|') : ''
    const detailed = !!place && place.length === 2
    if (detailed && titleHome.get(key) === prof.id) return null
    if (detailed && (titleVotes.get(key)?.get(prof.id) ?? 0) / (groups.get(key)?.length ?? 1) >= TITLE_OFTEN_SHARE) return null   // this title often goes with this album
    let other = detailed ? titleHome.get(key) : undefined
    const byTitle = !!other
    if (!other) {
      const ns = nearby.get(pid) ?? []
      if (ns.length >= level.nearMin && ns.filter(n => isIn(n, prof.id)).length / ns.length <= 0.1) {
        const votes = new Map<string, number>()
        for (const n of ns) for (const a of photoAlbums.get(n) ?? []) if (a !== prof.id) votes.set(a, (votes.get(a) ?? 0) + 1)
        let best = '', c = 0
        for (const [a, v] of votes) if (v > c) { best = a; c = v }
        if (best && c / ns.length >= 0.9) other = best
      }
    }
    if (!other || !placeAlbums.has(other)) return null
    const b = profiles.get(other)
    if (!b || nestedAreas(prof, b) || !(apartAreas(prof, b) || siblingNames(prof.title, b.title))) return null
    const both = isIn(pid, other)
    // Areas that touch or overlap (neighborhoods, a landmark inside a district) prove nothing by themselves (#595). The photo's own title has to point to the
    // other album, that place can't be one this album's own titles often name, and a photo inside both areas may well belong in both
    if (!apartAreas(prof, b) && (!byTitle || ownShare(prof, key) >= OWN_PLACE_SHARE || (both && inArea(prof, info) && inArea(b, info)))) return null
    if (!(both ? level.doubleOn : level.wrongOn)) return null
    return { type: both ? 'double' : 'wrong', other, how: byTitle ? 'title' : 'near', ...(byTitle ? { start: info.title.split(/[:\uFF1A|]/)[0].trim() } : {}) }
  }

  for (const prof of profiles.values()) {
    if (!prof.eligible || prof.kind === 'anything') continue
    yield
    const memberSet = new Set(prof.members)
    // An album that is not made of a few visits is judged on its overall window instead (only when you chose Date for it)
    const margin = Math.max(60, Math.round(prof.span * 0.5))
    const [fromD, toD] = [addDays(prof.lo, -margin), addDays(prof.hi, margin)]
    const awayAlbum = !!(prof.loc && home && km(home.lat, home.lon, prof.loc.lat, prof.loc.lon) > AWAY_KM)
    const tagSet = prof.family.length ? prof.family : prof.defining
    const lacking = new Set(prof.kind === 'tag' && tagSet.length ? prof.members.filter(pid => !tagSet.some(t => (tags.get(pid) ?? []).includes(t))) : [])
    const tagJudged = lacking.size > 0 && lacking.size <= (1 - level.share) * prof.members.length   // only when nearly the whole album shares the tags

    // Members that may not belong
    for (const pid of prof.members) {
      const info = infos.get(pid)
      if (!info) continue
      const types: Misfit['types'] = []
      let noPlace = false, away: number | undefined
      // A later visit to a place that is away from home, taken inside the album's own area, is just the album growing
      const returnVisit = !!(awayAlbum && inArea(prof, info))
      const stray = !!info.date && (prof.isolated ? prof.isolated.has(info.date) : info.date < fromD || info.date > toD)
      if (prof.kind === 'date' && stray && !returnVisit) {
        types.push('date')
        // A photo with no location can't be shown to be a later visit to the same place, so it is flagged and the row says why
        noPlace = awayAlbum && (info.lat === null || info.lon === null)
      }
      if ((prof.kind === 'date' || prof.kind === 'place') && prof.loc && info.lat !== null && info.lon !== null) {
        const d = km(prof.loc.lat, prof.loc.lon, info.lat, info.lon)
        if (d > prof.loc.far) { types.push('place'); away = d }
      }
      if (tagJudged && lacking.has(pid)) types.push('tag')
      // Photos taken right beside this one are mostly in this album: they vouch for it. Unless it is far outside the album's area,
      // which would let a whole outing filed in the wrong album clear itself.
      if (types.length && level.vouch > 0) {
        const ns = nearby.get(pid)
        if (ns && ns.length >= level.nearMin && ns.filter(n => memberSet.has(n)).length / ns.length >= level.vouch) {
          const far = !!prof.loc && info.lat !== null && info.lon !== null && km(prof.loc.lat, prof.loc.lon, info.lat, info.lon) > Math.max(10 * prof.loc.far, VOUCH_FAR_KM)
          if (!far) { types.length = 0; noPlace = false; away = undefined }
        }
      }
      const wrong = judgeWrong(prof, pid, info)
      if (wrong) types.push(wrong.type)
      if (types.length) misfits.push({ photoId: pid, albumId: prof.id, types, ...(away === undefined ? {} : { km: away }), ...(noPlace ? { noPlace: true as const } : {}), ...(wrong ? { other: wrong.other, how: wrong.how, ...(wrong.start ? { start: wrong.start } : {}) } : {}) })
    }
  }

  // Photos that may belong: a photo is suggested for an album when the place its title starts with, or the photos taken right beside it,
  // are mostly in that album. Guards keep the suggestions to real gaps: not a photo that already sits in a separate place album, a date
  // album only for photos taken during its visits, and the photo must carry the tags nearly every photo in the album has.
  interface Hit { title: boolean; near: boolean }
  const candidates = new Map<string, Map<string, Hit>>()   // album -> photo -> which signals suggest it
  const suggest = (albumId: string, pid: string, signal: 'title' | 'near'): void => {
    let m = candidates.get(albumId); if (!m) { m = new Map(); candidates.set(albumId, m) }
    const h = m.get(pid) ?? { title: false, near: false }
    h[signal] = true
    m.set(pid, h)
  }
  for (const [k, ids] of groups) {
    if (ids.length < level.titleMin) continue
    for (const [a, c] of titleVotes.get(k) ?? []) if (c / ids.length >= level.titleShare) for (const id of ids) if (!isIn(id, a)) suggest(a, id, 'title')
  }
  yield
  for (const [id, ns] of nearby) {
    if (++i % 200 === 0) yield
    if (ns.length < level.nearMin) continue
    const votes = new Map<string, number>()
    for (const n of ns) for (const a of photoAlbums.get(n) ?? []) votes.set(a, (votes.get(a) ?? 0) + 1)
    for (const [a, c] of votes) if (c / ns.length >= level.nearShare && !isIn(id, a)) suggest(a, id, 'near')
  }

  for (const [albumId, hits] of candidates) {
    const prof = profiles.get(albumId)
    if (!prof || !prof.eligible || prof.kind === 'anything') continue
    yield
    const usual = prof.kind === 'tag' ? (prof.family.length ? prof.family : prof.defining) : prof.defining
    const pad = prof.isolated ? VISIT_PAD_DAYS : 0
    // A word from the album's name in a photo's tag or title makes a suggestion more likely to be right. It is only a hint, never a requirement:
    // names are free text and often several words ("Gold Coast"), so a miss proves nothing.
    const words = prof.kind === 'tag' ? [] : nameWords(prof.title)
    const mentions = (pid: string, info: Info): boolean => {
      const title = foldAccents(info.title.toLowerCase())
      return words.some(w => title.includes(w) || (tags.get(pid) ?? []).some(t => foldedTag(t).includes(w)))
    }
    const found = new Map<string, Hint>()
    for (const [pid, h] of hits) {
      if (level.bothOnly && !(h.title && h.near)) continue
      const info = infos.get(pid)
      if (!info) continue
      // 1. Already in a separate place album (areas apart, or sibling districts by name): that is a wrong-album question, not a missing one
      const inOtherPlace = placeAlbums.has(albumId) && (photoAlbums.get(pid) ?? []).some(a => {
        if (a === albumId || !placeAlbums.has(a)) return false
        const pa = profiles.get(a)
        return !(pa && nestedAreas(pa, prof)) && ((!!pa && apartAreas(pa, prof)) || siblingNames(profiles.get(a)?.title ?? '', prof.title))
      })
      if (inOtherPlace) continue
      // 2. A date album only for photos taken during one of its visits
      if (prof.kind === 'date' && !(info.date && prof.visits.some(v => info.date >= addDays(v.from, -pad) && info.date <= addDays(v.to, pad)))) continue
      // 3. The tags nearly every photo in the album has (for a subject album, any one of its subject tags)
      const mine = tags.get(pid) ?? []
      if (usual.length && !(prof.kind === 'tag' ? usual.some(t => mine.includes(t)) : usual.every(t => mine.includes(t)))) continue
      found.set(pid, { ...h, named: words.length > 0 && mentions(pid, info) })
    }
    if (found.size) missing.push({ albumId, photoIds: [...found.keys()], hints: found, tags: nameOf(usual.slice(0, 3)), words: words.slice(0, 3) })
  }
  return { titledPercent: Math.round(titledShare * 100), titlesOn, profiles, infos, tagNames, nameOf, misfits, missing }
}

const fitKey = (scanned: string, albums: string): string => `${scanned}|${albums}|${kindVersion}|${JSON.stringify(levelFromSettings())}`
function fit(): Fit {
  const db = albumsDb(), key = fitKey(checkTime(db, 'last_scan_at'), checkTime(db, 'albums_scanned_at'))
  if (!cache || cache.key !== key) cache = { key, fit: compute(db, levelFromSettings()) }
  return cache.fit
}
/** After an update (#746): the same, a little at a time. Null when nothing has asked for it yet. */
export function* freshFit(db: Database.Database, times: { last_scan_at: string; albums_scanned_at: string }): Steps<(() => void) | null> {
  if (!cache) return null
  const next = { key: fitKey(times.last_scan_at, times.albums_scanned_at), fit: yield* fitSteps(db, levelFromSettings()) }
  return () => { cache = next }
}

/** The kind an album is judged as (yours when you chose one, otherwise the app's guess), for the Map's Far from the rest list (3.31). */
export function albumKindFor(albumId: string): AlbumKind {
  try {
    // Your choice first, then the last analysis even if an Update has made it old: a fresh one runs over the whole library and would hold up
    // the Map (code review, 3.31). Only with no analysis yet is one worked out
    const chosen = (albumsDb().prepare('SELECT kind FROM album_kind WHERE album_id = ?').get(albumId) as { kind: AlbumKind } | undefined)?.kind
    if (chosen) return chosen
    return (cache?.fit ?? fit()).profiles.get(albumId)?.kind ?? 'anything'
  } catch { return 'anything' }
}

const markedKeys = (db: Database.Database, condition: FitCheck, status: 'fine' | 'plan'): Set<string> => {
  if (condition === 'missing') splitOldMarks(db)
  return new Set((db.prepare('SELECT key FROM album_fit_state WHERE condition = ? AND status = ?').all(condition, status) as { key: string }[]).map(r => r.key).filter(k => k.includes('|')))   // an album's old mark, still waiting to be split, is no photo's
}
type FitCheck = 'misfit' | 'missing'
/** A mark is about one photo in one album. */
const keyOf = (photoId: string, albumId: string): string => `${photoId}|${albumId}`
const photoOf = (key: string): string => key.slice(0, key.indexOf('|'))
const albumOf = (key: string): string => key.slice(key.indexOf('|') + 1)

// Until 3.48 a mark on May be missing was for the whole album, so a photo suggested later never showed (#589). Each old mark becomes one for each photo
// suggested now (for a planned album with none left, the photos it was planned with), so new photos can be suggested. A backup from before may bring some back
function splitOldMarks(db: Database.Database): void {
  const old = db.prepare("SELECT key, status, updated_at AS at FROM album_fit_state WHERE condition = 'missing' AND instr(key, '|') = 0").all() as { key: string; status: string; at: number }[]
  if (!old.length) return
  const f = fit()
  if (!f.profiles.size) return   // no albums read yet: wait for them
  // Restored from a backup without places: nothing can be suggested by place until Rebuild from scratch, so the marks wait for it (Vera, 3.48)
  if (db.prepare('SELECT 1 FROM photo_meta WHERE has_location = 1 AND latitude IS NULL LIMIT 1').get()) return
  const now = new Map(f.missing.map(m => [m.albumId, m.photoIds]))
  const add = db.prepare("INSERT OR IGNORE INTO album_fit_state (key, condition, status, updated_at) VALUES (?, 'missing', ?, ?)")
  const drop = db.prepare("DELETE FROM album_fit_state WHERE key = ? AND condition = 'missing'")
  db.transaction(() => {
    for (const o of old) {
      const keys = (now.get(o.key) ?? (o.status === 'plan' ? suggestedBefore(db, o.key) : [])).map(id => keyOf(id, o.key))
      for (const key of keys) add.run(key, o.status, o.at)
      if (o.status === 'fine') moveFineReason('albums:missing', o.key, keys)
      drop.run(o.key)
    }
  })()
}

/** What the two fit checks find, less those marked fine: what the fix record watches (#344). One key for each photo in each album. */
export function fitFlagged(): Record<FitCheck, string[]> {
  const db = albumsDb()
  const f = fit()
  const mf = markedKeys(db, 'misfit', 'fine'), ms = markedKeys(db, 'missing', 'fine')
  return {
    misfit: f.misfits.map(m => keyOf(m.photoId, m.albumId)).filter(k => !mf.has(k)),
    missing: f.missing.flatMap(m => m.photoIds.map(p => keyOf(p, m.albumId))).filter(k => !ms.has(k))
  }
}

// What the current numbers find, so they can be calibrated
export function fitStats(): AlbumFitStats {
  const f = fit()
  const db = albumsDb()
  const mfMarked = markedKeys(db, 'misfit', 'fine'), msMarked = markedKeys(db, 'missing', 'fine')
  const judged = [...f.profiles.values()].filter(p => p.eligible)
  const byKind: Record<AlbumKind, number> = { date: 0, place: 0, tag: 0, anything: 0 }
  for (const p of judged) byKind[p.kind]++
  const byReason = { date: 0, place: 0, tag: 0, wrong: 0, double: 0 }
  // Each photo once for a reason, in however many albums it has it: the Reason menu's numbers (#490)
  for (const t of Object.keys(byReason) as (keyof typeof byReason)[]) byReason[t] = new Set(f.misfits.filter(m => m.types.includes(t)).map(m => m.photoId)).size
  let both = 0
  for (const m of f.missing) for (const h of m.hints.values()) if (h.title && h.near) both++
  return {
    judged: judged.length, byKind,
    misfitPhotos: new Set(f.misfits.map(m => m.photoId)).size, misfitAlbums: new Set(f.misfits.map(m => m.albumId)).size, byReason,
    missingAlbums: f.missing.length, missingPhotos: new Set(f.missing.flatMap(m => m.photoIds)).size, missingBoth: both,
    misfitMarked: mfMarked.size, misfitMarkedStill: f.misfits.filter(m => mfMarked.has(keyOf(m.photoId, m.albumId))).length,
    missingMarked: msMarked.size, missingMarkedStill: f.missing.reduce((n, m) => n + m.photoIds.filter(p => msMarked.has(keyOf(p, m.albumId))).length, 0),
    titledPercent: f.titledPercent, titlesOn: f.titlesOn
  }
}

// What is still to fix in the two fit checks, planned or not: the distinct photos, and for each album how many are waiting on the open list
export function fitOpen(): { misfitPhotos: Set<string>; missingPhotos: Set<string>; byAlbum: { condition: FitCheck; albumId: string; title: string; photos: number }[] } {
  const db = albumsDb()
  const f = fit()
  const flagged = fitFlagged()
  const byAlbum = (['misfit', 'missing'] as const).flatMap(condition => {
    const planned = markedKeys(db, condition, 'plan'), per = new Map<string, number>()
    for (const k of flagged[condition]) if (!planned.has(k)) per.set(albumOf(k), (per.get(albumOf(k)) ?? 0) + 1)
    return [...per].map(([albumId, photos]) => ({ condition, albumId, title: f.profiles.get(albumId)?.title ?? '', photos }))
  })
  return { misfitPhotos: new Set(flagged.misfit.map(photoOf)), missingPhotos: new Set(flagged.missing.map(photoOf)), byAlbum }
}

export interface FitCount { open: number; fine: number; plan: number; allPhotos: number; allAlbums: number }
// Photos everywhere, each counted once (#490). allPhotos and allAlbums include the plan, since it is still to fix
export function fitCounts(): Record<FitCheck, FitCount> {
  const db = albumsDb()
  const f = fit()
  const flagged = fitFlagged()
  const photos = (keys: string[]): number => new Set(keys.map(photoOf)).size
  const count = (condition: FitCheck, all: string[]): FitCount => {
    const fine = markedKeys(db, condition, 'fine'), planned = markedKeys(db, condition, 'plan')
    return {
      open: photos(flagged[condition].filter(k => !planned.has(k))), fine: photos(all.filter(k => fine.has(k))),
      // Your plan counts what you parked, found or not, as long as the photo and album are still there
      plan: photos([...planned].filter(k => f.infos.has(photoOf(k)) && f.profiles.has(albumOf(k)))),
      allPhotos: photos(flagged[condition]), allAlbums: new Set(flagged[condition].map(albumOf)).size
    }
  }
  return { misfit: count('misfit', f.misfits.map(m => keyOf(m.photoId, m.albumId))), missing: count('missing', f.missing.flatMap(m => m.photoIds.map(p => keyOf(p, m.albumId)))) }
}

const albumUrl = (owner: string | null, id: string): string => `https://www.flickr.com/photos/${owner ?? 'me'}/albums/${id}`
const photoUrl = (owner: string | null, id: string): string => (owner ? `https://www.flickr.com/photos/${owner}/${id}` : `https://www.flickr.com/photo.gne?id=${id}`)

// Photos of one album with the same problem and the same better album are one row (#491)
const groupKey = (m: Misfit): string => [m.albumId, [...m.types].sort().join('+'), m.noPlace ? 'noplace' : '', m.other ?? '', m.how ?? '', m.start ? plain(m.start) : ''].join('|')

/** The rows of one of the two lists, before a filter or a sort. A photo in your plan that the check no longer finds is on a row of its own (`unflagged`). */
function fitRows(condition: FitCheck, status: PlanStatus, single = false): (AlbumItem & { from: string; to: string; made: number; types: MisfitReason[] })[] {
  const db = albumsDb()
  const f = fit()
  const owner = ownerNsid()
  const level = levelFromSettings()
  const fine = markedKeys(db, condition, 'fine'), planned = markedKeys(db, condition, 'plan')
  const statusOf = (key: string): PlanStatus => (fine.has(key) ? 'fine' : planned.has(key) ? 'plan' : 'open')
  const albums = new Map((db.prepare('SELECT id, description, photo_count FROM album').all() as { id: string; description: string; photo_count: number }[]).map(r => [r.id, r]))
  type Row = ReturnType<typeof fitRows>[number]
  const rows: Row[] = []
  const add = (id: string, albumId: string, photoIds: string[], more: Partial<Row> & { whys: string[]; also?: number }): void => {
    const prof = f.profiles.get(albumId)!, one = photoIds.length === 1, missing = condition === 'missing'
    // The order of the photos in an open row: by date taken, those without a date last
    const ids = [...photoIds].sort((a, b) => { const x = f.infos.get(a)!.date || '9', y = f.infos.get(b)!.date || '9'; return x < y ? -1 : x > y ? 1 : 0 })
    const first = f.infos.get(ids[0])!, dates = ids.map(i => f.infos.get(i)!.date).filter(Boolean)
    const { whys, also = 0, ...rest } = more
    const asPhoto = single || (one && !missing)
    const waits = also ? `${also.toLocaleString('en-US')}${missing ? '' : ' more'} in your plan` : ''
    const said = missing && !single ? (rest.unflagged ? countOf(ids.length, 'photo') : status === 'fine' ? `${countOf(ids.length, 'photo')} you said ${one ? 'doesn\'t' : 'don\'t'} belong here` : `${countOf(ids.length, 'photo')} may belong here`) : takenText(dates)
    rows.push({
      id, title: asPhoto ? first.title : missing ? prof.title : `${countOf(ids.length, 'photo')} in ${named(prof.title)}`, thumbUrl: missing && !single ? prof.thumb : first.thumb,
      isPhoto: !missing, status, detail: [said, waits].filter(Boolean).join(' · '), why: whys.join('\n'), flickrUrl: asPhoto ? photoUrl(owner, ids[0]) : albumUrl(owner, albumId),
      albumId, albumUrl: albumUrl(owner, albumId), album: { id: albumId, title: prof.title, photos: albums.get(albumId)?.photo_count ?? 0 },
      kind: prof.kind, kindGuessed: prof.guessed, judged: judgedText(prof.title, { kind: prof.kind, guessed: prof.guessed, visits: prof.visits.length, series: prof.series }),
      ...(missing ? { description: albums.get(albumId)?.description.trim() ?? '' } : {}),
      count: ids.length, keys: ids.map(p => keyOf(p, albumId)), from: dates[0] ?? '', to: dates[dates.length - 1] ?? '', made: prof.created ?? 0, types: [], ...rest
    })
  }
  const found = new Set<string>()
  if (condition === 'misfit') {
    const groups = new Map<string, Misfit[]>(), also = new Map<string, number>()
    for (const m of f.misfits) {
      const key = keyOf(m.photoId, m.albumId), s = statusOf(key), g = single ? key : groupKey(m)
      found.add(key)
      if (s === status) { const l = groups.get(g); if (l) l.push(m); else groups.set(g, [m]) }
      else if (s === 'plan' && status === 'open') also.set(g, (also.get(g) ?? 0) + 1)
    }
    for (const [g, list] of groups) {
      const m = list[0], prof = f.profiles.get(m.albumId)!, other = m.other ? f.profiles.get(m.other) : undefined
      const already = m.types.includes('double')
      add(g, m.albumId, list.map(x => x.photoId), {
        types: m.types, also: also.get(g),
        whys: whyNotFit({ count: list.length, types: m.types, visits: prof.visits, noPlace: !!m.noPlace, km: list.flatMap(x => (x.km === undefined ? [] : [x.km])), within: (prof.loc?.rad ?? 0) / 1.5,
          tags: f.nameOf((prof.family.length ? prof.family : prof.defining).slice(0, 3)), how: m.how, start: m.start, other: other?.title }),
        ...(other ? { better: { title: other.title, already, note: already ? alreadyThere(list.length, prof.title) : '' } } : {})
      })
    }
  } else {
    for (const m of f.missing) {
      const all = m.photoIds.map(p => keyOf(p, m.albumId))
      for (const k of all) found.add(k)
      const mine = m.photoIds.filter((_, i) => statusOf(all[i]) === status)
      const also = status === 'open' ? all.filter(k => statusOf(k) === 'plan').length : 0
      for (const ids of single ? mine.map(p => [p]) : mine.length ? [mine] : []) {
        const h = ids.map(p => m.hints.get(p)!), n = (is: (x: Hint) => boolean): number => h.filter(is).length
        add(single ? keyOf(ids[0], m.albumId) : m.albumId, m.albumId, ids, { also: single ? 0 : also, whys: whyMissing({ count: ids.length, title: n(x => x.title), near: n(x => x.near), both: n(x => x.title && x.near),
          subject: f.profiles.get(m.albumId)!.kind === 'tag', tags: m.tags, words: m.words, named: n(x => x.named), minutes: Math.round(level.nearSeconds / 60) }) })
      }
    }
  }
  // In plan lists what you parked, whether or not the check still finds it
  if (status === 'plan') {
    const loose = new Map<string, string[]>()
    for (const k of planned) if (!fine.has(k) && !found.has(k) && f.infos.has(photoOf(k)) && f.profiles.has(albumOf(k))) { const g = single ? k : albumOf(k); loose.set(g, [...(loose.get(g) ?? []), photoOf(k)]) }
    for (const [g, ids] of loose) add(`${g}|loose`, single ? albumOf(g) : g, ids, { whys: [], unflagged: true })
  }
  return rows
}

export function fitQuery(q: AlbumExportQuery, limit: number, offset: number): AlbumListPage {
  const check = q.condition as FitCheck
  let rows = fitRows(check, q.status)
  if (q.albumId) rows = rows.filter(r => r.albumId === q.albumId)
  const photos = (list: typeof rows): number => new Set(list.flatMap(r => (r.keys ?? []).map(photoOf))).size
  const reasons = check === 'misfit' ? { all: photos(rows), ...Object.fromEntries((['date', 'place', 'tag', 'wrong', 'double'] as const).map(t => [t, photos(rows.filter(r => r.types.includes(t)))])) } as Record<'all' | MisfitReason, number> : undefined
  if (q.reason && check === 'misfit') rows = rows.filter(r => r.types.includes(q.reason!))
  const search = searchFold((q.search ?? '').trim())
  if (search) { const f = fit(); rows = rows.filter(r => searchFold(r.album?.title ?? '').includes(search) || (r.keys ?? []).some(k => searchFold(f.infos.get(photoOf(k))?.title ?? '').includes(search))) }
  const sort = q.sort ?? 'newest'
  const name = new Map(rows.map(r => [r, searchFold(check === 'missing' || (r.count ?? 1) > 1 ? r.album?.title ?? '' : r.title)]))
  const when = (r: typeof rows[number], newest: boolean): string => (check === 'missing' ? String(r.made).padStart(12, '0') : newest ? r.to : r.from || '9')   // photos without a date go last
  const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
  if (sort === 'title') rows.sort((a, b) => order(name.get(a)!, name.get(b)!))
  else if (sort === 'titleDesc') rows.sort((a, b) => order(name.get(b)!, name.get(a)!))
  else rows.sort((a, b) => (sort === 'oldest' ? order(when(a, false), when(b, false)) : order(when(b, true), when(a, true))))
  return { total: rows.length, photos: photos(rows), rows: rows.slice(offset, offset + limit).map(({ from: _f, to: _t, made: _m, types: _y, ...r }) => r), ...(reasons ? { reasons } : {}) }
}

/** The same list for a spreadsheet: a line for each photo, with its reason and better album. */
export function fitCsv(q: AlbumExportQuery): FitCsvRow[] {
  const all = new Set(fitQuery(q, 1_000_000, 0).rows.flatMap(r => r.keys ?? []))
  const byKey = new Map(fitRows(q.condition as FitCheck, q.status, true).map(r => [r.keys![0], r]))
  return [...all].flatMap(k => { const r = byKey.get(k); return r ? [{ title: r.title, album: r.album?.title ?? '', detail: r.detail, why: r.why.split('\n').join(' '), better: r.better?.title ?? '', url: r.flickrUrl }] : [] })
}

/** One line for each photo of a planned row, for the checklist and the spreadsheet; and the row's own line. */
export function fitPlanLines(condition: FitCheck, r: AlbumItem): { job: string; photos: { title: string; job: string; url: string }[] } {
  const f = fit(), owner = ownerNsid(), album = r.album?.title ?? ''
  const photos = (r.keys ?? []).map(k => { const title = named(f.infos.get(photoOf(k))?.title ?? ''); return { title, job: fitJob(condition, 1, title, album, r.better), url: photoUrl(owner, photoOf(k)) } })
  return { job: fitJob(condition, photos.length, photos[0]?.title ?? '', album, r.better), photos }
}

/** The photos of a row, for its strip and the viewer: `note` is what the row is about, how far off or when it was taken. Keys that aren't in the library are left out. */
export function fitPhotos(keys: string[]): AlbumFitPhoto[] {
  const f = fit()
  const owner = ownerNsid()
  const far = new Map(f.misfits.flatMap(m => (m.km === undefined ? [] : [[keyOf(m.photoId, m.albumId), m.km] as const])))
  // May not fit: the row already gives its dates, so they're kept short under each photo. May be missing doesn't, so there they're whole
  const flagged = new Set(f.misfits.map(m => keyOf(m.photoId, m.albumId)))
  const dayNote = keys.every(k => flagged.has(k)) ? shortDays(keys.map(k => f.infos.get(photoOf(k))?.date ?? '')) : dayText
  // One distance for all of them is already in the row's Why line
  const miles = keys.map(k => far.get(k)), oneFar = keys.length > 1 && miles.every(d => d !== undefined) && new Set(miles.map(d => milesText(d!))).size === 1
  return keys.flatMap(k => {
    const info = f.infos.get(photoOf(k)), d = far.get(k)
    return info ? [{ photoId: photoOf(k), title: info.title, thumbUrl: info.thumb, flickrUrl: photoUrl(owner, photoOf(k)), note: oneFar ? undefined : d !== undefined ? milesText(d) : info.date ? dayNote(info.date) : 'No date' }] : []
  })
}

// Every album with the kind the app picked and the kind in use, for the album settings list
export function fitKinds(): AlbumKindRow[] {
  const f = fit()
  const word: Record<AlbumKind, string> = { date: 'date', place: 'place', tag: 'subject', anything: '' }
  const why = (p: Profile): string => {
    if (p.series) return p.series.agree === p.series.of ? `The ${p.series.of} other ${p.series.name} albums it checks all go by ${word[p.pick]}.` : `${p.series.agree} of the ${p.series.of} other ${p.series.name} albums it checks go by ${word[p.pick]}.`
    if (p.pick === 'date') return p.visits.length === 1 ? 'Its photos were taken in one visit, a run of days close together.' : `Its photos were taken in ${p.visits.length} visits, each a run of days close together.`
    if (p.pick === 'place') return `Most photos are within ${milesText(p.loc?.p80 ?? 1)} of its middle.`
    if (p.pick === 'tag') { const t = f.nameOf(p.strong.slice(0, 1))[0]; return `At least half its photos have the tag ${t ?? ''}.` }   // reads the names it has not met yet
    if (p.eligible) return 'Its photos don\'t share a date, a place or a subject.'
    return p.members.length < MIN_MEMBERS ? `It has fewer than ${MIN_MEMBERS} photos.` : 'Its photos have no dates.'
  }
  return [...f.profiles.values()]
    .map(p => ({ albumId: p.id, title: p.title, photos: p.members.length, kind: p.kind, pick: p.pick, overridden: !p.guessed, why: why(p) }))
    .sort((a, b) => a.title.toLowerCase() < b.title.toLowerCase() ? -1 : 1)
}

export function fitSet(req: AlbumSetRequest): void {
  const db = albumsDb()
  const keys = (req.ids ?? [req.id]).filter(k => typeof k === 'string' && /^[^|]+\|[^|]+$/.test(k))
  const drop = db.prepare('DELETE FROM album_fit_state WHERE key = ? AND condition = ?')
  const put = db.prepare(`INSERT INTO album_fit_state (key, condition, status, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(key, condition) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`)
  db.transaction(() => {
    for (const key of keys) {
      if (req.status !== 'fine') clearFineReason(`albums:${req.condition}`, key)   // a reason is only about a fine mark: it goes with it, to Open or back to your plan
      if (req.status === 'open') drop.run(key, req.condition)
      else put.run(key, req.condition, req.status, Date.now())
    }
    setPlanned(`albums:${req.condition}`, keys, req.status === 'plan')
  })()
}

/** 'auto' goes back to the guess. Says how many photos of this album left each open list (fewer than none: joined it). */
export function fitSetKind(albumId: string, kind: AlbumKind | 'auto'): AlbumKindLeft {
  const db = albumsDb()
  const open = (): Record<FitCheck, number> => { const o = fitOpen().byAlbum.filter(b => b.albumId === albumId), n = (c: FitCheck): number => o.find(b => b.condition === c)?.photos ?? 0; return { misfit: n('misfit'), missing: n('missing') } }
  const was = open()
  if (kind === 'auto') db.prepare('DELETE FROM album_kind WHERE album_id = ?').run(albumId)
  else db.prepare('INSERT INTO album_kind (album_id, kind) VALUES (?, ?) ON CONFLICT(album_id) DO UPDATE SET kind = excluded.kind').run(albumId, kind)
  kindVersion++
  cache = null
  const now = open()
  return { kind: fit().profiles.get(albumId)?.kind ?? (kind === 'auto' ? 'anything' : kind), left: { misfit: was.misfit - now.misfit, missing: was.missing - now.missing } }
}
