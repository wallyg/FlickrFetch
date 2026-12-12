import { cleanTag } from './tags'
import { isGarbled, hasWebCode } from './garbled'
import type { AuditOdd } from './types'

// The tag check Odd characters, and the words for its counts (#338). Flickr ignores most keyboard punctuation, so "MoMA:" and "MoMA" are one tag to it
// and its photo count covers both. The library list knows which spellings you have used and which photos have the tag, but not which photo has which
// spelling, so the odd ones are counted by reading each photo (oddCounts.ts).

/** What is odd about one typed spelling, or null when nothing is. */
export function oddReason(raw: string): string | null {
  const s = raw.trim()
  if (isGarbled(raw)) return 'garbled characters'
  if (hasWebCode(raw)) return 'web code (HTML) instead of a character'
  if (/["“”`]/.test(raw)) return 'stray quote mark'
  if (s.startsWith('#') || s.endsWith('#')) return 'hashtag symbol'
  if (s && !/[\p{L}\p{N}\p{M}]/u.test(s[0]) && !'([¿¡'.includes(s[0])) return 'starts with punctuation'
  if (s && /[:;,\-–—/\\]$/.test(s)) return 'ends with punctuation'
  if (cleanTag(raw) === '') return 'no letters or digits'
  return null
}

/** Odd characters' reasons in the two kinds the owner thinks of them as (#455, 3.27): clearly broken, or tidiness. The Reason filter groups by these. */
export const REASON_GROUPS: { key: 'broken' | 'stray'; label: string; reasons: string[] }[] = [
  { key: 'broken', label: 'Broken characters', reasons: ['garbled characters', 'web code (HTML) instead of a character', 'no letters or digits'] },
  { key: 'stray', label: 'Stray punctuation', reasons: ['stray quote mark', 'hashtag symbol', 'starts with punctuation', 'ends with punctuation'] },
]
/** Whether a row's reason fits the filter: one reason, or a whole group ("group:broken") */
export function reasonMatches(evidence: string, filter: string): boolean {
  if (!filter) return true
  if (filter.startsWith('group:')) return REASON_GROUPS.find(g => `group:${g.key}` === filter)?.reasons.includes(evidence) ?? false
  return evidence === filter
}

/** A tag's spellings, split into the odd ones and the normal ones. With no normal one, every photo on the tag has an odd spelling, so the tag's count is right as it is. */
export function splitSpellings(raws: readonly string[]): { odd: string[]; normal: string[] } {
  const odd: string[] = [], normal: string[] = []
  for (const r of raws) (oddReason(r) === null ? normal : odd).push(r)
  return { odd, normal }
}

const n = (count: number): string => count.toLocaleString('en-US')
const photos = (count: number): string => `${n(count)} photo${count === 1 ? '' : 's'}`
/** The odd spellings as words: "MoMA: or #MoMA". */
export function oddSpelled(o: Pick<AuditOdd, 'spellings'>): string {
  const t = o.spellings.map(s => s.trim())
  if (t.length > 3) return `${t.slice(0, 3).join(', ')} or ${n(t.length - 3)} more`
  return t.length > 1 ? `${t.slice(0, -1).join(', ')} or ${t[t.length - 1]}` : t[0] ?? ''
}

/** The count on an Odd characters row whose tag is also typed normally: the photos to fix, and the ones that are fine. */
export function oddCountLabel(o: AuditOdd): string {
  const spelled = oddSpelled(o)
  if (o.unread === 0) {
    if (o.found === 0) return `No photos spelled ${spelled}`
    const normal = o.tagCount - o.found
    return `${photos(o.found)} spelled ${spelled}${normal > 0 ? ` · ${n(normal)} spelled normally` : ''}`
  }
  const rest = o.unread < o.tagCount ? 'not all counted yet' : 'not counted yet'
  return o.found > 0 ? `At least ${photos(o.found)} spelled ${spelled} · ${rest}` : `Up to ${photos(o.unread)} · ${rest}`
}

/** How long reading this many photos takes, at about one a second. */
export const readTime = (count: number): string => count < 90 ? 'about a minute' : `about ${n(Math.round(count / 60))} minutes`

/** #456: this many photos or fewer to read are counted by themselves after an update; more wait for Count odd spellings */
export const AUTO_ODD_MAX = 50
