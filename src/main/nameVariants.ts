import type Database from 'better-sqlite3'
import type { AuditConfidence } from '../shared/types'

// Names you usually write another way (#691, 3.39, from the owner's audits page): a tag that writes a name the way you seldom do, when another
// tag writes the same name your usual way. To Flickr they are two separate tags, so a search for your usual way misses these photos.
// A pair is two tags whose names differ by one of the known changes below (St. and Saint, & and "and", Theatre and Theater, Historical and
// Historic). It is listed when all of these hold (Dana, 21 Dec: general for any library; a library in another language finds nothing):
//   the usual form is on at least USUAL_MIN photos, and on at least 4 times as many as the rare one,
//   most photos don't carry both (fewer than half of the photos with either have both),
//   some photos have the rare form alone: those are the row's photos.
// A leading "The" is not counted: "The Kiss" is usually an artwork's name, not another way to write "kiss" (Dana: 107 rows, nearly all on purpose).

export const USUAL_MIN = 10        // the usual form is on at least this many photos
export const RARE_SHARE = 0.25     // ...and the rare form on at most this share of them
export const BOTH_SHARE = 0.5      // pairs typed together this often are both meant

/** The changes that turn one way of writing a name into another, applied to the lower-case name. Each gives the other form, or the same text. */
export const NAME_CHANGES: readonly ((s: string) => string)[] = [
  s => s.replace(/\bst\.?\s/g, 'saint '),
  s => s.replace(/\s*&\s*/g, ' and '),
  s => s.replace(/\bmt\.?\s/g, 'mount '),
  s => s.replace(/\bft\.?\s/g, 'fort '),
  s => s.replace(/centre/g, 'center').replace(/theatre/g, 'theater'),
  s => s.replace(/historical/g, 'historic')
]

/** The name with case, spaces and punctuation left out, the way Flickr matches tags. */
export const nameKey = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const isMachine = (display: string): boolean => /^[\w-]+:[\w-]+=/.test(display)

export interface VariantDraft {
  category: 'variant'; tag: string; display: string; count: number; confidence: AuditConfidence
  replacement: string; evidence: string; spellings: string[]
}

/** Pairs of tag names that are two ways of writing one name: [one, other]. Found from the tag names alone. */
export function namePairs(tags: ReadonlyMap<string, { display: string }>): [string, string][] {
  const byKey = new Map<string, string[]>()
  for (const [name, t] of tags) { const k = nameKey(t.display); const l = byKey.get(k); if (l) l.push(name); else byKey.set(k, [name]) }
  const out: [string, string][] = []
  const seen = new Set<string>()
  for (const [name, t] of tags) {
    const low = t.display.toLowerCase()
    for (const change of NAME_CHANGES) {
      const other = change(low)
      if (other === low) continue
      for (const u of byKey.get(nameKey(other)) ?? []) {
        if (u === name) continue
        const k = [name, u].sort().join('|')
        if (seen.has(k)) continue
        seen.add(k)
        out.push([name, u])
      }
    }
  }
  return out
}

export function detectNameVariants(db: Database.Database): { drafts: VariantDraft[]; photoIds: Map<string, string[]> } {
  const tags = new Map<string, { id: number; display: string; count: number }>()
  for (const r of db.prepare('SELECT id, name, display, photo_count FROM tag_names WHERE photo_count > 0').all() as { id: number; name: string; display: string | null; photo_count: number }[]) {
    const display = r.display ?? r.name
    if (!isMachine(display)) tags.set(r.name, { id: r.id, display, count: r.photo_count })
  }
  const drafts: VariantDraft[] = []
  const photoIds = new Map<string, string[]>()
  const found = namePairs(tags)
  if (found.length === 0) return { drafts, photoIds }
  // Only the tags in a pair are read photo by photo (a handful of tags, by the index on tag_id)
  const photosOf = new Map<number, Set<string>>()
  const q = db.prepare('SELECT photo_id FROM tag_photo WHERE tag_id = ?')
  for (const id of new Set(found.flatMap(p => p.map(n => tags.get(n)!.id)))) photosOf.set(id, new Set((q.all(id) as { photo_id: string }[]).map(r => r.photo_id)))
  const setOf = (name: string): Set<string> => photosOf.get(tags.get(name)!.id) ?? new Set<string>()
  for (const [a, b] of found) {
    const [rare, usual] = setOf(a).size < setOf(b).size ? [a, b] : [b, a]   // the rare form is the one on fewer photos
    const r = tags.get(rare)!, u = tags.get(usual)!
    const R = setOf(rare), U = setOf(usual)
    if (U.size < USUAL_MIN || R.size > RARE_SHARE * U.size) continue
    let both = 0
    for (const p of R) if (U.has(p)) both++
    const either = R.size + U.size - both
    if (either === 0 || both / either >= BOTH_SHARE) continue                  // usually typed together: both are meant
    const alone = [...R].filter(p => !U.has(p)).sort((a, b) => (b.length - a.length) || (b < a ? -1 : b > a ? 1 : 0))
    if (alone.length === 0) continue
    photoIds.set(rare, alone)
    drafts.push({
      category: 'variant', tag: rare, display: r.display, count: alone.length, confidence: 'medium',
      replacement: u.display,
      evidence: `your usual way, on ${U.size.toLocaleString('en-US')} photo${U.size === 1 ? '' : 's'}`,
      spellings: []
    })
  }
  drafts.sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
  return { drafts, photoIds }
}
