import { cleanTag } from './tags'
import { isGarbled, hasWebCode, hasLostHalf } from './garbled'
import { hasCurlyApostrophe, hasHidden, hasLongDash, hasSeparateAccent } from './straighten'
import type { AuditOdd, OddCountStatus } from './types'

// The tag check Odd characters, and the words for its counts (#338). Flickr ignores most keyboard punctuation, so "MoMA:" and "MoMA" are one tag to it
// and its photo count covers both. The library list knows which spellings you have used and which photos have the tag, but not which photo has which
// spelling, so the odd ones are counted by reading each photo (oddCounts.ts).

// A single quote after a word is an apostrophe when the word ends in s, x or z (Sailors' Memorial), in "in" (Rockin') or is one of these short forms (Man o' War,
// Marie de' Medici, Pok Ta' Pok, 6'). Anywhere else it is the end of a quoted name with its start gone: Tower', Main Street' Station (#709)
const SHORT_FORM = /^(?:o|ol|n|d|de|l|th|an|po|lil|mo|ye|ca|\d+)$/i
const MID_WORD_MIN = 3   // inside a tag only a longer word counts: names like Pok Ta' Pok keep theirs
/** Where a single quote with no partner sits in this spelling, or -1. */
export function strayQuoteAt(raw: string): number {
  const s = raw.trimEnd()
  const twice = s.indexOf("''")
  if (twice > 0) return twice
  for (let i = 1; i < s.length; i++) {
    if (s[i] !== "'" || (i + 1 < s.length && s[i + 1] !== ' ')) continue
    if (/(?:^|[\s(])'/.test(s.slice(0, i))) continue                       // it has an opening partner: 'Tim' Horton
    const word = s.slice(0, i).split(/\s+/).pop() ?? ''
    if (/[.?!,)]$/.test(word)) return i                                    // Trucking Co.' and Making?'
    if (/[sxz]$/i.test(word) || /in$/i.test(word) && word.length > 3 || SHORT_FORM.test(word)) continue
    if (i === s.length - 1 || word.length >= MID_WORD_MIN) return i
  }
  return -1
}
/** The spelling without its stray single quotes. When only words already in the name follow the quote (Main Street Station' Main), they go too. */
export function withoutStrayQuote(raw: string): string {
  let s = raw
  for (let at = strayQuoteAt(s); at >= 0; at = strayQuoteAt(s)) {
    const before = s.slice(0, at), after = s.slice(at + 1)
    const has = new Set(before.toLowerCase().split(/\s+/))
    const rest = after.trim().toLowerCase().split(/\s+/).filter(Boolean)
    s = after.startsWith(' ') && rest.length > 0 && rest.every(w => has.has(w)) ? before : before + after
  }
  return s
}

/** What is odd about one typed spelling, or null when nothing is. */
export function oddReason(raw: string): string | null {
  const s = raw.trim()
  if (isGarbled(raw) || hasLostHalf(raw)) return 'garbled characters'
  if (hasWebCode(raw)) return 'code in place of a character (like &amp;)'
  if (/["“”`]/.test(raw) || strayQuoteAt(raw) >= 0) return 'stray quote mark'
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

/** Counting reads about 20 photos a minute: at most 1,200 of the roughly 3,600 requests an hour that everyone using FlickrFetch shares (#721). It also waits
 *  when this computer has sent its part of them, or Flickr asks to slow down (requestLog.countingShouldWait, #704). */
export const COUNT_PACE_MS = 3000
export const readTime = (count: number): string => {
  const minutes = Math.round(count * COUNT_PACE_MS / 60_000)
  return minutes < 2 ? 'about a minute' : minutes < 120 ? `about ${n(minutes)} minutes` : `about ${n(Math.round(minutes / 60))} hours`
}

/** A word typed with two capitals at the start, like RIte or NEw (Two capitals at the start). All-capital words like A&A or NYC don't match. */
export const TWO_CAPS = /^[A-Z][A-Z][a-z]{2,}$/
/** A tag split so the slipped capitals can be marked (#661): odd entries are the two capitals, even entries the rest. */
export function twoCapsParts(text: string): string[] {
  const out: string[] = ['']
  for (const w of text.split(/(\s+)/)) {
    if (TWO_CAPS.test(w)) out.push(w.slice(0, 2), w.slice(2))
    else out[out.length - 1] += w
  }
  return out
}
/** The hidden words a screen reader hears after a marked Two capitals row's name (#661, Clara D10): "TR: two capitals at the start". */
export function twoCapsHint(text: string): string {
  return text.split(/\s+/).filter(w => TWO_CAPS.test(w)).map(w => `${w.slice(0, 2)}: two capitals at the start`).join('; ')
}

/** Which list a count is for; 'counted' is every counted list but Lookalike characters together (only for totals). */
export type CountScope = 'counted' | 'lookalike' | 'junk' | 'twocaps' | 'possessive'
const LIST_NAME: Record<CountScope, string> = { counted: 'the other tag lists', lookalike: 'Lookalike characters', junk: 'Odd characters', twocaps: 'Two capitals at the start', possessive: "One-word tags ending in 's" }

/** The one line above a counted list (#704): what counting is doing about this list, or '' when there is nothing to say. */
export function countLine(s: OddCountStatus): string {
  const HELD = { edit: 'a tag edit is running', update: 'your library updates', download: 'photos download', limit: 'FlickrFetch stays under Flickr\'s hourly limit' }
  const left = `${photos(s.toRead)} left to check`
  if (s.running) return s.held
    ? `Counting is waiting while ${HELD[s.held]} (${left}). It continues by itself.`
    : `FlickrFetch is checking photos on Flickr to correct the numbers here: ${n(s.done)} of ${n(s.total)} checked, ${readTime(s.toRead)} left. Until then, some numbers aren't final. You can keep working.`
  if (s.toRead === 0) return ''
  if (s.signedOut) return `Some numbers here aren't final. Sign in to Flickr so FlickrFetch can check ${photos(s.toRead)} and correct them.`
  if (s.stopped) return s.stopped === 'you' ? `Counting is stopped, with ${left}. It starts again after the next library update.` : s.stopped
  const AFTER = { edit: 'the tag edit finishes', update: 'your library update finishes', download: 'the download finishes', limit: 'Flickr\'s hourly limit allows it' }
  if (s.behind && s.held) return `Some numbers here aren't final until FlickrFetch checks ${s.toRead === 1 ? '1 more photo' : `${n(s.toRead)} more photos`}. It will do that by itself when ${AFTER[s.held]}.`   // no promised time while it's held (Clara S13)
  if (s.behind) return `Some numbers here aren't final until FlickrFetch checks this list's ${photos(s.toRead)}. That starts by itself after ${LIST_NAME[s.behind]}, in ${readTime(s.ahead ?? 0)}.`
  return `Some numbers here aren't final until FlickrFetch checks ${photos(s.toRead)} on Flickr. That happens by itself after the next library update.`
}
