import { hasCurlyApostrophe, hasCurlyQuote, hasHidden, hasSeparateAccent } from './straighten'
import { isCameraTitle } from './cameraNames'
import { titleProblem } from './garbled'

// Titles whose words are right but whose characters aren't (#372, 3.42): the check Spacing and punctuation in title, and the fix many titles can get at
// once. And the file number a camera leaves at the end of a title (#540). Rules from Dana's trial of 25 Dec 2026: no word is ever changed here.

export type TidyKind = 'space' | 'comma' | 'curly' | 'hidden' | 'accent'
/** In the order they are listed. Accents stored in two pieces look the same either way, so that kind is off until it is turned on in Tune checks. */
export const TIDY_KINDS: readonly TidyKind[] = ['space', 'comma', 'curly', 'hidden', 'accent']
export const TIDY_DEFAULT: readonly TidyKind[] = ['space', 'comma', 'curly', 'hidden']
export const TIDY_LABEL: Record<TidyKind, string> = { space: 'Extra spaces', comma: 'Empty part between commas', curly: 'Curly quotes and apostrophes', hidden: 'Invisible characters', accent: 'Accents in two pieces' }
/** The one fix that can't be shown, because the letters look the same before and after. */
export const ACCENTS_JOINED = 'Accents tidied. The title looks the same.'
/** Kinds as one number, for the library list's questions. */
export const tidyBit = (k: TidyKind): number => 1 << TIDY_KINDS.indexOf(k)
export const tidyMask = (kinds: Iterable<TidyKind>): number => [...kinds].reduce((n, k) => n | tidyBit(k), 0)
export const tidyFrom = (mask: number): TidyKind[] => TIDY_KINDS.filter(k => (mask & tidyBit(k)) !== 0)

/** The kinds to look for, from what is saved in settings. */
export const tidyKindsOn = (saved: unknown): TidyKind[] => (Array.isArray(saved) ? TIDY_KINDS.filter(k => saved.includes(k)) : [...TIDY_DEFAULT])

const RUN_OF_SPACES = /[ \t\u00A0]{2,}/
// Nothing but spaces between two commas, or a comma with nothing before or after it that it could belong to
const EMPTY_COMMA = /,\s*,|,\s*:|^\s*,|,\s*$/
// Hebrew, Arabic and the like: there an invisible mark can set the reading order, so it is never called a slip (Vera, 3.42)
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
const JOINER = /\u200D/
const PLAIN = /^[\x20-\x7e]*$/

const has: Record<TidyKind, (t: string) => boolean> = {
  space: t => RUN_OF_SPACES.test(t.trim()),
  comma: t => EMPTY_COMMA.test(t),
  curly: t => hasCurlyApostrophe(t) || hasCurlyQuote(t),
  hidden: t => hasHidden(t) && !RIGHT_TO_LEFT.test(t),
  accent: t => hasSeparateAccent(t)
}

/** The slips a title has, whichever kinds are switched on. */
export function titleSlips(title: string): TidyKind[] {
  if (PLAIN.test(title)) return (['space', 'comma'] as const).filter(k => has[k](title))
  return TIDY_KINDS.filter(k => has[k](title))
}

const HIDDEN = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/g
const STRAY_MARKER = /(?:^|(?<=[\p{L}\p{N}])(?<!\p{Emoji}))\uFE0F(?!\u20E3)/gu
const mend: Record<TidyKind, (t: string) => string> = {
  hidden: t => (RIGHT_TO_LEFT.test(t) ? t : t.replace(HIDDEN, '').replace(STRAY_MARKER, '')),
  comma: t => t.replace(/,(?:\s*,)+/g, ',').replace(/\s*,\s*:/g, ':').replace(/^\s*,\s*/, '').replace(/\s*,\s*$/, ''),
  curly: t => t.replace(/[\u2018\u2019\u201A\u201B]/g, "'").replace(/[\u201C\u201D\u201E\u201F]/g, '"'),
  space: t => t.replace(/[ \t\u00A0]{2,}/g, ' '),
  accent: t => t.normalize('NFC')
}
// Taking one thing out can leave two spaces side by side, so spaces go last
const ORDER: readonly TidyKind[] = ['hidden', 'comma', 'curly', 'accent', 'space']

/** The title with these kinds of slip put right, and nothing else changed. */
export function tidyTitle(title: string, kinds: Iterable<TidyKind>): string {
  const want = new Set(kinds)
  let t = title
  for (const k of ORDER) if (want.has(k)) t = mend[k](t)
  return t.trim()
}

export type TidySkip = 'joiner' | 'empty' | 'garbled' | 'direction' | 'same' | 'unstable'
/** Why one title is left out of a fix of many, in the words the screen uses. */
export const SKIP_WHY: Record<TidySkip, string> = {
  joiner: 'It has an emoji made of several joined together. Saving the title would break it apart on Flickr',
  empty: 'The fix would leave the title empty',
  garbled: 'Its letters are garbled. Press Edit title… to fix it yourself',
  direction: 'It has Hebrew, Arabic or similar text, and may need its invisible character',
  same: 'It\'s already right',
  unstable: 'FlickrFetch isn\'t sure how to fix it. Press Edit title… to fix it yourself'
}
/** The fix for one of many titles: exactly what would be sent, or why this one is left out. Accents are joined whenever a title changes, as every save
 *  does, and that is named like the rest. */
export function tidyPlan(title: string, kinds: Iterable<TidyKind>): { after: string; kinds: TidyKind[] } | { skip: TidySkip } {
  const on = new Set(kinds)
  if (JOINER.test(title)) return { skip: 'joiner' }
  if (titleProblem(title)) return { skip: 'garbled' }
  if (RIGHT_TO_LEFT.test(title) && hasHidden(title)) return { skip: 'direction' }
  const found = titleSlips(title).filter(k => on.has(k))
  if (!found.length) return { skip: 'same' }
  const doing = [...new Set<TidyKind>([...found, ...(has.accent(title) ? ['accent' as const] : [])])]
  const after = tidyTitle(title, doing)
  if (!after) return { skip: 'empty' }
  if (after === title) return { skip: 'same' }
  if (tidyTitle(after, doing) !== after || titleSlips(after).some(k => doing.includes(k))) return { skip: 'unstable' }
  return { after, kinds: TIDY_KINDS.filter(k => doing.includes(k)) }
}

export interface Seg { text: string; kind?: TidyKind; said?: string }   // kind: this bit is a slip. said: what a screen reader says for it
const MARKS = /([ \t\u00A0]{2,})|(,\s*(?=,|:|$)|^\s*,)|([\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F])|([\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]|(?:^|(?<=[\p{L}\p{N}])(?<!\p{Emoji}))\uFE0F(?!\u20E3))/gu   // the last part: an emoji's marker with no emoji before it, as STRAY_MARKER
const SAID: Record<TidyKind, string> = { space: 'two spaces', comma: 'empty part', curly: 'curly mark', hidden: 'invisible character', accent: 'accent in two pieces' }
/** A title in pieces, with the slips of these kinds marked, so a change that can hardly be seen can be pointed at. */
export function markSlips(title: string, kinds: Iterable<TidyKind>): Seg[] {
  const on = new Set(kinds)
  const out: Seg[] = []
  const plain = (text: string): void => { if (!text) return; const last = out[out.length - 1]; if (last && !last.kind) last.text += text; else out.push({ text }) }
  let at = 0
  const t = title
  const rtl = RIGHT_TO_LEFT.test(t)
  for (const m of t.matchAll(MARKS)) {
    const kind: TidyKind = m[1] !== undefined ? 'space' : m[2] !== undefined ? 'comma' : m[3] !== undefined ? 'curly' : 'hidden'
    if (!on.has(kind) || (kind === 'hidden' && rtl)) continue
    plain(t.slice(at, m.index))
    out.push({ text: m[0], kind, said: SAID[kind] })
    at = m.index + m[0].length
  }
  plain(t.slice(at))
  return out
}

/** The fixed title in pieces, with what changed marked: the one space left, the straight mark. Nothing is marked when the pieces wouldn't add up to it. */
export function markFixed(before: string, after: string, kinds: Iterable<TidyKind>): Seg[] {
  const out: Seg[] = [], on = [...kinds], joined = on.includes('accent')   // a two-piece accent is joined in the words between the marks
  for (const s of markSlips(before, on)) {
    if (!s.kind) out.push(joined ? { ...s, text: s.text.normalize('NFC') } : s)
    else if (s.kind === 'space') out.push({ text: ' ', kind: 'space', said: 'one space' })
    else if (s.kind === 'curly') out.push({ text: mend.curly(s.text), kind: 'curly', said: 'straight mark' })
  }
  return out.map(s => s.text).join('') === after ? out : [{ text: after }]
}

// ── A camera's file number at the end of a title (#540) ─────────────────────
// "Old Mill: Water Wheel_8020". A year isn't one, and neither is a number after a short code in capitals (street art is often named that way), unless
// the code is a Roman numeral (Mural XV_7880). A title that is nothing but a camera's name belongs to "No title, or a camera-file title".
const ROMAN = /^(?=[MDCLXVI])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/
const CAMERA_END = /^(.*\S)[\s_-]+((?:img|imag|dsc|dscn|dscf|dsci|pict|mvi|mov|vid|gopr|gp|pxl|sam|cimg|dcp)[_-]?\d{3,}(?:-\d+)?)$/i
const NUMBER_END = /^(.*?)\s*(_\d{3,5})$/
const isYear = (digits: string): boolean => digits.length === 4 && Number(digits) >= 1900 && Number(digits) <= 2099

/** The number and the title without it, or null when the title doesn't end in one. tail: everything that goes, with the dash before the number. */
export function fileNumber(title: string): { number: string; after: string; tail: string } | null {
  const t = title.trim()
  if (!/\d$/.test(t) || isCameraTitle(t) || titleProblem(t)) return null
  const clean = (s: string): string => s.replace(/[\s_:-]+$/, '')   // when only a place is left, its colon goes too
  const cam = CAMERA_END.exec(t)
  if (cam) { const after = clean(cam[1]); return after ? { number: cam[2], after, tail: t.slice(after.length).trimStart() } : null }
  const m = NUMBER_END.exec(t)
  if (!m || isYear(m[2].slice(1))) return null
  const code = /(?:^|[\s:])(\p{Lu}{1,5})$/u.exec(m[1])
  if (code && !ROMAN.test(code[1])) return null
  const after = clean(m[1])
  return after ? { number: m[2], after, tail: t.slice(after.length).trimStart() } : null
}
