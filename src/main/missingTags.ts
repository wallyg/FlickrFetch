import type Database from 'better-sqlite3'
import { countOf } from '../shared/counts'
import { loadSettings } from './settings'
import { allAtOnce, eachLink, type Steps } from './steps'
import { foldAccents } from '../shared/tags'
import { isWebAddressTag } from '../shared/cameraNames'
import { levelFromSettings, loadPhotoInfos, nearbyPhotos, titlePlace, titleRulesOn } from './albumFit'
import type { AuditClue, AuditConfidence, MissingTagSettings } from '../shared/types'

// Photos probably missing a tag (#184, #150). A tag is suggested for a photo when at least two of five independent clues agree:
//   a tag it carries nearly always comes with this one (brooklyn -> nyc),
//   an album it is in is nearly all tagged this way,
//   the place its title starts with is nearly all tagged this way,
//   every photo taken right beside it (same minutes, same spot) carries it,
//   its title contains the tag's name (two or more words, such as "eiffel tower").
// A tag habit that runs both ways (each tag on nearly all of the other's photos: NY and New York, NRHP and National Register of Historic Places)
// is a pair you add together on purpose, so it is enough on its own (#304). A broader place (Paris -> France) runs one way only, so it still needs a second clue.
// Suggestions only. Nothing here changes Flickr.

export const MISSING_DEFAULTS: MissingTagSettings = { agree: 2, implication: 98, albumShare: 95, titleShare: 95 }
const MIN_TAG_PHOTOS = 20      // a tag must be on this many photos to be guessed from or to be suggested by tag habits
const MIN_ALBUM = 30           // an album needs this many photos before its habits count
const MIN_TITLE_GROUP = 10     // a title place needs this many photos
const SIGNAL = { implication: 1, album: 2, title: 4, nearby: 8, titleName: 16 } as const
const CLUES = 5
const MIN_NAME_LETTERS = 5     // a tag name must be at least this long, and two or more words, to be looked for in titles

export function missingSettings(): MissingTagSettings & { key: string } {
  const set = loadSettings().missingTags ?? {}
  const num = (v: unknown, def: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def)
  const d = MISSING_DEFAULTS
  const out = { agree: Math.round(num(set.agree, d.agree, 1, CLUES)), implication: num(set.implication, d.implication, 80, 100), albumShare: num(set.albumShare, d.albumShare, 80, 100), titleShare: num(set.titleShare, d.titleShare, 80, 100) }
  return { ...out, key: JSON.stringify(out) }
}

export interface MissingDraft {
  category: 'missing'; tag: string; display: string; count: number; confidence: AuditConfidence
  replacement: string; evidence: string; spellings: string[]; clues: AuditClue[]
}
export interface MissingResult { drafts: MissingDraft[]; photoIds: Map<string, string[]>; suggestions: number }   // photoIds: clean tag name -> photos missing it

const n = (x: number): string => x.toLocaleString('en-US')

// A tag whose photos sit in one small area (90% within 20 km: a city, a landmark) is never suggested for a photo pinned well outside it: more than 3 times
// the area's spread and at least 2 km (3.35 review of every check: a Buenos Aires tag on London photos, a Tokyo tag at Narita)
const AREA_KM = 20, AREA_MIN_PINS = 10, AREA_TIMES = 3, AREA_MIN_KM = 2
const kmBetween = (aLat: number, aLon: number, bLat: number, bLon: number): number => {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
const pinned = (i: { lat: number | null; lon: number | null } | undefined): i is { lat: number; lon: number } => !!i && i.lat !== null && i.lon !== null && !(i.lat === 0 && i.lon === 0)

/** skip: suggestions another check makes instead, as "photo|tag" (No country or state tag owns country and state tags, #303). */
export const detectMissingTags = (db: Database.Database, skip: Set<string> = new Set()): MissingResult => allAtOnce(missingSteps(db, skip))
export function* missingSteps(db: Database.Database, skip: Set<string> = new Set()): Steps<MissingResult> {
  let i = 0   // counts work, so a rest comes every so often
  const set = missingSettings()
  const level = levelFromSettings()
  const names = new Map<number, { name: string; display: string; count: number }>()
  for (const r of db.prepare('SELECT id, name, display, photo_count FROM tag_names WHERE photo_count > 0').all() as { id: number; name: string; display: string | null; photo_count: number }[]) {
    if (!r.name.includes(':')) names.set(r.id, { name: r.name, display: r.display ?? r.name, count: r.photo_count })   // machine tags are not suggested
  }
  const tagsOf = new Map<string, number[]>()
  yield
  yield* eachLink(db, (photo, tag) => {
    if (!names.has(tag)) return
    const a = tagsOf.get(photo); if (a) a.push(tag); else tagsOf.set(photo, [tag])
  })
  const has = (pid: string, t: number): boolean => (tagsOf.get(pid) ?? []).includes(t)
  const hints = new Map<string, Map<number, number>>()     // photo -> tag -> which clues agree (bit flags)
  const because = new Map<number, Map<number, number>>()   // tag -> the tag it usually comes with -> photos (for the evidence line)
  const paired = new Map<string, Set<number>>()             // photo -> tags it misses from a pair used together both ways (#304)
  const partner = new Map<number, Map<number, number>>()    // tag -> its pair partner -> photos (for the evidence line)
  const areaHit = new Map<string, Set<number>>()             // photo -> tags its title's area names, used on most of that place's photos (#370)
  const mark = (pid: string, t: number, bit: number): void => {
    let m = hints.get(pid); if (!m) { m = new Map(); hints.set(pid, m) }
    m.set(t, (m.get(t) ?? 0) | bit)
  }

  // 1. Tag habits: photos with tag A carry tag B nearly always
  const photosWith = new Map<number, string[]>()
  for (const [pid, ts] of tagsOf) { if (++i % 1000 === 0) yield; for (const t of ts) if ((names.get(t)?.count ?? 0) >= MIN_TAG_PHOTOS) { const l = photosWith.get(t); if (l) l.push(pid); else photosWith.set(t, [pid]) } }
  for (const [a, pids] of photosWith) {
    yield
    const together = new Map<number, number>()
    for (const pid of pids) for (const b of tagsOf.get(pid) ?? []) if (b !== a && (names.get(b)?.count ?? 0) >= MIN_TAG_PHOTOS) together.set(b, (together.get(b) ?? 0) + 1)
    for (const [b, c] of together) {
      if (c / pids.length < set.implication / 100) continue
      const both = c / (photosWith.get(b)?.length ?? Infinity) >= set.implication / 100   // and b's photos nearly all have a: a pair
      for (const pid of pids) if (!has(pid, b)) {
        mark(pid, b, SIGNAL.implication)
        if (both) {
          let s = paired.get(pid); if (!s) { s = new Set(); paired.set(pid, s) } s.add(b)
          let m = partner.get(b); if (!m) { m = new Map(); partner.set(b, m) } m.set(a, (m.get(a) ?? 0) + 1)
        }
        let m = because.get(b); if (!m) { m = new Map(); because.set(b, m) }
        m.set(a, (m.get(a) ?? 0) + 1)
      }
    }
  }

  // 2. Albums: a tag on nearly every photo of an album
  const albumPhotos = new Map<string, string[]>()
  // The album tables only exist once albums have been read; without them this clue is simply skipped
  try {
    for (const r of db.prepare('SELECT album_id, photo_id FROM album_photo').iterate() as IterableIterator<{ album_id: string; photo_id: string }>) {
      const l = albumPhotos.get(r.album_id); if (l) l.push(r.photo_id); else albumPhotos.set(r.album_id, [r.photo_id])
    }
  } catch { /* no album list yet */ }
  const byShare = (pids: string[], share: number): number[] => {
    const c = new Map<number, number>()
    for (const pid of pids) for (const t of tagsOf.get(pid) ?? []) c.set(t, (c.get(t) ?? 0) + 1)
    return [...c].filter(([, k]) => k >= share * pids.length).map(([t]) => t)
  }
  for (const pids of albumPhotos.values()) {
    if (pids.length < MIN_ALBUM) continue
    yield
    for (const t of byShare(pids, set.albumShare / 100)) for (const pid of pids) if (!has(pid, t)) mark(pid, t, SIGNAL.album)
  }

  // 3. Title place, and 4. photos taken right beside it
  yield
  const infos = loadPhotoInfos(db)
  yield
  if (titleRulesOn(infos, level)) {
    const groups = new Map<string, string[]>()
    yield
    for (const [pid, info] of infos) {
      if (++i % 2000 === 0) yield
      const p = titlePlace(info.title); if (!p) continue
      const k = p.join('|'); const g = groups.get(k); if (g) g.push(pid); else groups.set(k, [pid])
    }
    for (const pids of groups.values()) {
      if (pids.length < MIN_TITLE_GROUP) continue
      yield
      for (const t of byShare(pids, set.titleShare / 100)) for (const pid of pids) if (!has(pid, t)) mark(pid, t, SIGNAL.title)
    }
  }
  yield
  for (const [pid, ns] of nearbyPhotos(infos, level.nearSeconds, level.nearKm)) {
    if (ns.length < level.nearMin) continue
    if (++i % 200 === 0) yield
    for (const t of byShare(ns, 1)) if (!has(pid, t)) mark(pid, t, SIGNAL.nearby)
  }

  // 3b. A title's place parts that are your tags (#603, #370). Matched ignoring case, accents and punctuation ("Hell's Kitchen" and hellskitchen); where
  // your library spells a tag two ways (Lipótváros, Lipotvaros) both are offered. Dana's 3.39 trial: the area clue is nearly always right on its own.
  const fold = (x: string): string => foldAccents(x.toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, '')
  const byFold = new Map<string, number[]>()
  for (const [id, t] of names) { if (++i % 2000 === 0) yield; if (t.count < 2) continue; const k = fold(t.name); if (k.length < 3) continue; const l = byFold.get(k); if (l) l.push(id); else byFold.set(k, [id]) }
  const areaGroups = new Map<string, { pids: string[]; area: number[] }>()   // the whole place -> its photos, and the tags its area names
  for (const [pid, info] of infos) {
    if (++i % 500 === 0) yield
    const parts = titlePlace(info.title); if (!parts) continue
    const segs = parts.flatMap(p => p.split(/\s+[-\u2013\u2014]\s+/)).map(s => s.trim()).filter(Boolean)
    for (const sg of segs) for (const t of byFold.get(fold(sg)) ?? []) if (!has(pid, t)) mark(pid, t, SIGNAL.title)   // #603: a clue, so it still needs a second one
    if (parts.length < 2) continue
    const key = segs.join('|')
    let g = areaGroups.get(key); if (!g) { g = { pids: [], area: byFold.get(fold(segs[segs.length - 1])) ?? [] }; areaGroups.set(key, g) }
    g.pids.push(pid)
  }
  yield
  for (const g of areaGroups.values()) for (const t of g.area) {
    const have = g.pids.filter(pid => has(pid, t)).length
    if (have * 2 < g.pids.length) continue   // the area must be on at least half of that place's photos (#370, Dana)
    for (const pid of g.pids) if (!has(pid, t)) { let s = areaHit.get(pid); if (!s) { s = new Set(); areaHit.set(pid, s) } s.add(t) }
  }

  // 5. A title that contains the name of a tag (two or more words): "Eiffel Tower at night" and the tag "Eiffel Tower"
  const norm = (x: string): string => foldAccents(x.toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim()
  const phrases = new Map<string, number[]>()
  for (const [id, t] of names) {
    if (t.count < MIN_TAG_PHOTOS) continue
    const ph = norm(t.display)
    if (ph.length >= MIN_NAME_LETTERS && ph.includes(' ')) { const l = phrases.get(ph); if (l) l.push(id); else phrases.set(ph, [id]) }
  }
  yield
  for (const [pid, info] of infos) {
    if (++i % 500 === 0) yield
    const words = norm(info.title).split(' ').filter(Boolean)
    for (let len = 2; len <= 5; len++) for (let k = 0; k + len <= words.length; k++) {
      const ids = phrases.get(words.slice(k, k + len).join(' '))
      if (ids) for (const t of ids) if (!has(pid, t)) mark(pid, t, SIGNAL.titleName)
    }
  }

  // Where each one-area tag's photos are (worked out only for tags about to be suggested)
  const areas = new Map<number, { lat: number; lon: number; spread: number } | null>()
  const areaOf = (t: number): { lat: number; lon: number; spread: number } | null => {
    if (areas.has(t)) return areas.get(t)!
    const pts = (photosWith.get(t) ?? []).flatMap(pid => { const i = infos.get(pid); return pinned(i) ? [{ lat: i.lat, lon: i.lon }] : [] })
    let area: { lat: number; lon: number; spread: number } | null = null
    if (pts.length >= AREA_MIN_PINS) {
      const mid = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
      const lat = mid(pts.map(p => p.lat)), lon = mid(pts.map(p => p.lon))
      const d = pts.map(p => kmBetween(lat, lon, p.lat, p.lon)).sort((a, b) => a - b)
      const spread = d[Math.min(d.length - 1, Math.floor(d.length * 0.9))]
      if (spread <= AREA_KM) area = { lat, lon, spread }
    }
    areas.set(t, area)
    return area
  }
  const outside = (pid: string, t: number): boolean => {
    const i = infos.get(pid)
    if (!pinned(i)) return false
    const a = areaOf(t)
    return !!a && kmBetween(a.lat, a.lon, i.lat, i.lon) > Math.max(AREA_TIMES * a.spread, AREA_MIN_KM)
  }

  // Keep the pairs where enough clues agree, and group them by tag
  const bits = (x: number): number => { let c = 0; for (let b = 0; b < CLUES; b++) c += (x >> b) & 1; return c }
  const byTag = new Map<number, { pids: string[]; clues: number[]; strong: number; pairs: number; areas: number }>()
  for (const [pid, s] of areaHit) for (const t of s) mark(pid, t, 0)   // an area find counts even with no other clue
  for (const [pid, m] of hints) for (const [t, flags] of m) {
    if (++i % 200 === 0) yield
    const k = bits(flags)
    const pair = paired.get(pid)?.has(t) ?? false
    const area = areaHit.get(pid)?.has(t) ?? false
    if (k < set.agree && !pair && !area) continue
    if (skip.has(`${pid}|${names.get(t)!.name}`) || outside(pid, t) || isWebAddressTag(names.get(t)!.display)) continue   // a web address is never suggested (#597)
    let g = byTag.get(t); if (!g) { g = { pids: [], clues: [0, 0, 0, 0, 0], strong: 0, pairs: 0, areas: 0 }; byTag.set(t, g) }
    g.pids.push(pid)
    if (pair) g.pairs++
    if (area) { g.areas++; if (k < 3) g.strong++ }   // nearly always right on its own (Dana): counts as a strong find
    for (let b = 0; b < CLUES; b++) if ((flags >> b) & 1) g.clues[b]++
    if (k >= 3) g.strong++
  }
  const drafts: MissingDraft[] = []
  const photoIds = new Map<string, string[]>()
  let suggestions = 0
  for (const [t, g] of byTag) {
    const info = names.get(t)!
    suggestions += g.pids.length
    const why = [
      g.pairs ? `used together ${n(g.pairs)}${topBecause(partner.get(t), names)}` : '',
      g.areas ? `title names the area ${n(g.areas)}` : '',
      g.clues[0] ? `tag habit ${n(g.clues[0])}${topBecause(because.get(t), names)}` : '',
      g.clues[1] ? `album ${n(g.clues[1])}` : '',
      g.clues[2] ? `title place ${n(g.clues[2])}` : '',
      g.clues[3] ? `nearby photos ${n(g.clues[3])}` : '',
      g.clues[4] ? `title names it ${n(g.clues[4])}` : ''
    ].filter(Boolean)
    drafts.push({
      category: 'missing', tag: info.name, display: info.display, count: g.pids.length,
      confidence: g.strong >= g.pids.length / 2 ? 'high' : 'medium',
      replacement: '', evidence: `On ${countOf(info.count, 'photo')}. Clues: ${why.join(' · ')}`, spellings: [],
      clues: ([['titleArea', g.areas], ['pair', g.pairs], ['habit', g.clues[0]], ['album', g.clues[1]], ['titlePlace', g.clues[2]], ['near', g.clues[3]], ['titleName', g.clues[4]]] as const)
        .filter(([, c]) => c).map(([key, c]) => ({ key, n: c, ...(key === 'habit' ? { top: topName(because.get(t), names) } : key === 'pair' ? { top: topName(partner.get(t), names) } : {}) }))
    })
    photoIds.set(info.name, g.pids)
  }
  drafts.sort((a, b) => (a.confidence === b.confidence ? b.count - a.count : a.confidence === 'high' ? -1 : 1))
  return { drafts, photoIds, suggestions }
}

// ", most often with "brooklyn"" for the tag that most often predicts this one
function topName(m: Map<number, number> | undefined, names: Map<number, { display: string }>): string {
  if (!m) return ''
  let best = -1, count = 0
  for (const [a, c] of m) if (c > count) { best = a; count = c }
  return best >= 0 ? names.get(best)?.display ?? '' : ''
}
function topBecause(m: Map<number, number> | undefined, names: Map<number, { display: string }>): string {
  const top = topName(m, names)
  return top ? ` (${top})` : ''
}
