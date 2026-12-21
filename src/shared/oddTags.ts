import { cleanTag } from './tags'
import { isGarbled, hasWebCode } from './garbled'
import { hasCurlyApostrophe, hasHidden, hasLongDash, hasSeparateAccent } from './straighten'
import type { AuditOdd } from './types'

// The tag check Odd characters, and the words for its counts (#338). Flickr ignores most keyboard punctuation, so "MoMA:" and "MoMA" are one tag to it
// and its photo count covers both. The library list knows which spellings you have used and which photos have the tag, but not which photo has which
// spelling, so the odd ones are counted by reading each photo (oddCounts.ts).

/** What is odd about one typed spelling, or null when nothing is. */
export function oddReason(raw: string): string | null {
  const s = raw.trim()
  if (isGarbled(raw)) return 'garbled characters'
  if (hasWebCode(raw)) return 'code in place of a character (like &amp;)'
  if (/["“”`]/.test(raw)) return 'stray quote mark'
  // Lookalike characters (3.36, #484): to Flickr each makes a tag of its own, which people typing the usual spelling never find
  if (hasCurlyApostrophe(raw)) return 'curly apostrophe'
  if (hasLongDash(raw)) return 'long dash'
  if (hasSeparateAccent(raw)) return 'accent separate from its letter'
  if (hasHidden(raw)) return 'invisible character'
  if (s.startsWith('#') || s.endsWith('#')) return 'hashtag symbol'
  if (s && !/[\p{L}\p{N}\p{M}]/u.test(s[0]) && !'([¿¡'.includes(s[0])) return 'starts with punctuation'
  if (s && /[:;,\-–—/\\]$/.test(s)) return 'ends with punctuation'
  if (cleanTag(raw) === '') return 'no letters or digits'
  return null
}

/** Odd characters' reasons in the two kinds the owner thinks of them as (#455, 3.27): clearly broken, or tidiness. The Reason filter groups by these. */
export const REASON_GROUPS: { key: 'broken' | 'stray'; label: string; reasons: string[] }[] = [
  { key: 'broken', label: 'Broken characters', reasons: ['garbled characters', 'code in place of a character (like &amp;)', 'no letters or digits'] },
  { key: 'stray', label: 'Stray punctuation', reasons: ['stray quote mark', 'hashtag symbol', 'starts with punctuation', 'ends with punctuation'] },
]
/** Lookalike characters: a list of its own since 3.36 UAT (Flickr makes each a separate tag, where the other odd characters are only how a tag looks) */
export const LOOKALIKE_REASONS = ['curly apostrophe', 'long dash', 'accent separate from its letter', 'invisible character']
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

/** The Lookalike characters bar (owner, 3.38): rows whose photos haven't been read may be for spellings no photo has anymore. */
export function ghostLine(rows: number, photos: number): string {
  const one = rows === 1
  return `${rows.toLocaleString('en-US')} row${one ? '' : 's'} may be out of date. Flickr can keep listing a spelling after no photo uses it anymore. Press Check photos to look at the ${photos === 1 ? 'photo' : `${photos.toLocaleString('en-US')} photos`} ${one ? 'this row covers' : 'these rows cover'} (${readTime(photos)}). Nothing changes on Flickr. Rows with no photos left are removed from the list.`
}
