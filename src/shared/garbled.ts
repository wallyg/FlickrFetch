// Text that went wrong on its way to Flickr (#325): a web code where a character should be (&#39; for an apostrophe), a run of question marks
// where letters were lost, and scrambled letters ("GeneviÃ¨ve" for Geneviève). The last happens when UTF-8 text is read as the older Windows
// character set, so it can usually be turned back. Used by the tag check Odd characters and the photo check Garbled title.

import { decodeEntities } from './description'

const REPLACEMENT = String.fromCharCode(0xfffd)   // the black diamond with a question mark: a character that could not be read

// The characters Windows-1252 puts on the bytes 0x80-0x9F, where plain Latin-1 has control codes. [byte, character code]
const WINDOWS: [number, number][] = [
  [0x80, 0x20ac], [0x82, 0x201a], [0x83, 0x192], [0x84, 0x201e], [0x85, 0x2026], [0x86, 0x2020], [0x87, 0x2021], [0x88, 0x2c6], [0x89, 0x2030],
  [0x8a, 0x160], [0x8b, 0x2039], [0x8c, 0x152], [0x8e, 0x17d], [0x91, 0x2018], [0x92, 0x2019], [0x93, 0x201c], [0x94, 0x201d], [0x95, 0x2022],
  [0x96, 0x2013], [0x97, 0x2014], [0x98, 0x2dc], [0x99, 0x2122], [0x9a, 0x161], [0x9b, 0x203a], [0x9c, 0x153], [0x9e, 0x17e], [0x9f, 0x178]
]
const BYTE_OF = new Map<number, number>(WINDOWS.map(([byte, code]) => [code, byte]))
const byteOf = (ch: string | undefined): number | undefined => {
  if (ch === undefined) return undefined
  const code = ch.codePointAt(0) as number
  return code >= 0x80 && code <= 0xff ? code : BYTE_OF.get(code)
}

// The first byte of a scrambled character, kept to the ones that scrambling produces in practice. Others (É, ß, Ö, à) are common in real words,
// so a real "„Gruß“" or "voilà »" is never read as scrambled.
const TWO = new Set([0xc2, 0xc3, 0xc4, 0xc5, 0xce, 0xcf, 0xd0, 0xd1])   // Â Ã Ä Å: accented Latin letters and signs; Î Ï Ð Ñ: Greek and Cyrillic
const length = (lead: number): number => (TWO.has(lead) ? 2 : lead >= 0xe2 && lead <= 0xed ? 3 : lead === 0xf0 ? 4 : 0)

const CLOSING = new Set([...'‘’“”«»‹›…–—'])
const NO_BREAK_SPACE = String.fromCharCode(0xa0)
const UPPER = /\p{Lu}/u
const decoder = new TextDecoder('utf-8', { fatal: true })

interface Run { start: number; length: number; fixed: string }

/** The stretches of a text that turn back into a real character when the scrambling is undone. Positions count characters, not code units. */
function scrambledRuns(chars: string[]): Run[] {
  const out: Run[] = []
  for (let i = 0; i < chars.length; i++) {
    const lead = byteOf(chars[i])
    if (lead === undefined) continue
    const n = length(lead)
    if (!n) continue
    const rest = chars.slice(i + 1, i + n)
    const bytes = rest.map(byteOf)
    if (rest.length !== n - 1 || bytes.some(b => b === undefined || b < 0x80 || b > 0xbf)) continue
    // A word in capitals before a closing mark ("BLÅ»", "PEÑ’S") is not scrambled
    if (n === 2 && CLOSING.has(rest[0]) && UPPER.test(chars[i - 1] ?? '') && UPPER.test(chars[i - 2] ?? '')) continue
    // Nor is an accented word before a spaced French quotation mark ("marché »"), or one followed by two quotation marks
    if (n === 3 && lead >= 0xe4 && (rest[0] === NO_BREAK_SPACE || rest.every(c => CLOSING.has(c)))) continue
    let fixed: string
    try { fixed = decoder.decode(Uint8Array.from([lead, ...(bytes as number[])])) } catch { continue }
    if (!/^[\p{L}\p{M}\p{P}\p{S}\p{Zs}]/u.test(fixed)) continue
    out.push({ start: i, length: n, fixed })
    i += n - 1
  }
  return out
}

// The marks the tag check has always taken as scrambled, even when the character can no longer be recovered (part of it was lost)
const ALWAYS = new RegExp(`[${String.fromCharCode(0xc3, 0xc2, 0xe3, 0xe2)}][${String.fromCharCode(0x80)}-${String.fromCharCode(0xbf)}]|â€|${REPLACEMENT}`)

// Every scrambled run starts with one of these characters, so most text (71,000 titles in a large library) is passed over at once
const MAY_START = new RegExp(`[${String.fromCharCode(0xc2)}-${String.fromCharCode(0xf0)}]`)

/** Whether a text has scrambled letters, or a character that could not be read. */
export function isGarbled(s: string): boolean {
  return ALWAYS.test(s) || (MAY_START.test(s) && scrambledRuns([...s]).length > 0)
}

/** The text with the scrambled characters that can be recovered put right. Scrambled twice is undone twice. */
export function repairGarbled(s: string): string {
  let text = s
  for (let pass = 0; pass < 3; pass++) {
    const chars = [...text]
    const runs = scrambledRuns(chars)
    if (!runs.length) break
    for (const r of runs.reverse()) chars.splice(r.start, r.length, r.fixed)
    text = chars.join('')
  }
  return text
}

// What is left of a scrambled character that lost its last part: its first byte and the next one
const LEFTOVER = new RegExp(`[${String.fromCharCode(0xe2)}-${String.fromCharCode(0xed)}][${String.fromCharCode(0x80)}-${String.fromCharCode(0xbf)}]`)

/** The text with its scrambling undone, or null when only part of it comes back: a half-repaired suggestion is worse than none. */
export function repairWhole(s: string): string | null {
  const fixed = repairGarbled(s)
  return isGarbled(fixed) || (fixed !== s && LEFTOVER.test(fixed)) ? null : fixed
}

// A scrambled letter that lost its second half on the way to Flickr: "Ãle-de-France" for Île-de-France (Î is Ã plus a byte that was dropped). Ã at
// the start of a word, before a lower-case letter, is never a real spelling (SÃO in capitals is), so it counts as garbled (3.39, owner)
const LOST_HALF = /(^|[^\p{L}])\u00c3\p{Ll}/u
export const hasLostHalf = (s: string): boolean => LOST_HALF.test(s)

/** Every spelling a lost-half letter could have been: each accented letter tried in place of the Ã. Only the lead is left, so the letter can't be
 *  worked out alone; the tag check keeps a guess only when it is one of your tags (Ãle-de-France → your Île-de-France). */
export function lostHalfGuesses(s: string): string[] {
  const chars = [...s]
  const out: string[] = []
  chars.forEach((ch, i) => {
    if (ch !== '\u00c3' || /\p{L}/u.test(chars[i - 1] ?? '') || !/\p{Ll}/u.test(chars[i + 1] ?? '')) return
    for (let c = 0xc0; c <= 0xff; c++) {
      if (c === 0xd7 || c === 0xf7 || c === 0xc3) continue   // × and ÷ aren't letters
      const t = chars.slice(); t[i] = String.fromCharCode(c); out.push(t.join(''))
    }
  })
  return out
}

const WEB_CODE = /&(?:#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp|ndash|mdash|hellip|lsquo|rsquo|ldquo|rdquo|copy|[a-z](?:acute|grave|circ|uml|tilde|cedil|ring));/i
export const hasWebCode = (s: string): boolean => WEB_CODE.test(s)

export type TitleProblemKind = 'Web code' | 'Scrambled letters' | 'Question marks'
export interface TitleProblem { kind: TitleProblemKind; shouldRead?: string }   // shouldRead only when the whole title can be put right

/** What is garbled about a title, or null when nothing is. */
export function titleProblem(title: string): TitleProblem | null {
  const web = hasWebCode(title)
  const scrambled = isGarbled(title)
  if (!web && !scrambled) return /\?{3,}/.test(title) ? { kind: 'Question marks' } : null
  let decoded = title
  for (let pass = 0; pass < 3; pass++) decoded = decodeEntities(decoded)
  const fixed = repairWhole(decoded)
  const whole = fixed !== null && fixed !== title && !hasWebCode(fixed)
  return { kind: web ? 'Web code' : 'Scrambled letters', ...(whole ? { shouldRead: fixed } : {}) }
}
