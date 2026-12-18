import { foldAccents } from './tags'
import { titleProblem } from './garbled'

// Which words in photo titles look like typos (#347). No dictionary decides this on its own: a dictionary does not know places or names, and
// rejects thousands of good words. A word is suspected only when your own titles say so:
//   it is in one or two titles (or in a short numbered series, which counts as one), and is one letter off a word that is in at least 25 times as many.
// The Mac's spell checker then has the last word (src/main/spellChecker.ts): a suspected word it knows, in any of several languages, is let be.

export const COMMON_TITLES = 20   // a word others can be a typo of is in at least this many different titles
export const RARE_TITLES = 2      // a typo is in at most this many
export const SERIES_TITLES = 8    // or in a numbered series up to this long; a word in a longer one is a name you meant
export const TIMES_AS_COMMON = 25
const SHORTEST_TYPO = 5
const SHORTEST_COMMON = 4

// An accent can be saved as a mark of its own after the letter (some titles from phones are), so marks are part of a word: without them emlék reads as emle and k
const WORD = /\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*/gu
export const wordKey = (word: string): string => foldAccents(word.normalize('NFC')).toLowerCase().replace(/’/g, "'")

/** The words of a title. A garbled title has none here: Garbled title is its list. */
export function titleWords(title: string): string[] {
  return titleProblem(title) ? [] : title.match(WORD) ?? []
}

export interface Suspect {
  key: string          // the word, without capitals or accents
  word: string         // as it is usually typed
  suggestion: string   // the word it looks like, as it is usually typed
}

const deletes = (w: string): string[] => Array.from({ length: w.length }, (_, i) => w.slice(0, i) + w.slice(i + 1))

/** One letter changed, added, dropped, or two neighbors swapped. */
export function oneEdit(a: string, b: string): boolean {
  if (a === b) return false
  if (a.length === b.length) {
    const d: number[] = []
    for (let i = 0; i < a.length && d.length < 3; i++) if (a[i] !== b[i]) d.push(i)
    return d.length === 1 || (d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]])
  }
  if (Math.abs(a.length - b.length) !== 1) return false
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return deletes(long).includes(short)
}

const stem = (w: string): string => w.replace(/'?s+$/, '')

// "Phialdelphia 1", "Phialdelphia 2" ... are one title copied with its number changed, so one slip, not many uses of a word
const series = (title: string): string => title.toLowerCase().replace(/[^\p{L}\p{M}]+/gu, ' ').trim()

/** The suspected typos in a set of titles. Each title counts once, however many photos carry it. */
export function suspectWords(titles: Iterable<string>): Suspect[] {
  const seen = new Map<string, number>()
  const typed = new Map<string, Map<string, number>>()
  const apart = new Map<string, Set<string>>()   // by word: the series it is in
  for (const title of new Set(titles)) {
    const inTitle = new Map<string, string>()
    for (const w of titleWords(title)) inTitle.set(wordKey(w), w.normalize('NFC'))
    for (const [key, w] of inTitle) {
      seen.set(key, (seen.get(key) ?? 0) + 1)
      const own = apart.get(key) ?? new Set<string>()
      if (own.size <= RARE_TITLES) own.add(series(title))
      apart.set(key, own)
      const forms = typed.get(key) ?? new Map<string, number>()
      forms.set(w, (forms.get(w) ?? 0) + 1)
      typed.set(key, forms)
    }
  }
  const usual = (key: string): string => [...typed.get(key)!].sort((a, b) => b[1] - a[1])[0][0]
  // Every common word, filed under itself and under itself less each letter, so a near word is found without comparing everything with everything
  const near = new Map<string, string[]>()
  for (const [key, n] of seen) {
    if (n < COMMON_TITLES || key.length < SHORTEST_COMMON) continue
    for (const part of new Set([key, ...deletes(key)])) { const list = near.get(part); if (list) list.push(key); else near.set(part, [key]) }
  }
  const out: Suspect[] = []
  for (const [key, titlesWith] of seen) {
    // How many times you really wrote it: its titles, or for a short numbered series the series
    const n = titlesWith <= RARE_TITLES ? titlesWith : titlesWith <= SERIES_TITLES ? apart.get(key)!.size : titlesWith
    if (n > RARE_TITLES || key.length < SHORTEST_TYPO || !/^[a-z']+$/.test(key)) continue
    let best = ''
    for (const part of new Set([key, ...deletes(key)])) {
      for (const other of near.get(part) ?? []) {
        if ((seen.get(other) ?? 0) < TIMES_AS_COMMON * n || !oneEdit(key, other) || stem(key) === stem(other)) continue   // a plural or a possessive is not a typo
        const better = !best || seen.get(other)! > seen.get(best)! || (seen.get(other) === seen.get(best) && other < best)
        if (better) best = other
      }
    }
    if (best) out.push({ key, word: usual(key), suggestion: usual(best) })
  }
  return out
}

const inCaseOf = (original: string, suggestion: string): string => {
  if (original === original.toLowerCase()) return suggestion.toLowerCase()
  if (original.length > 1 && original === original.toUpperCase()) return suggestion.toUpperCase()
  return suggestion.charAt(0).toUpperCase() + suggestion.slice(1)
}

/** The title with each suspected word put as suggested, in the capitals you used. */
export function respelled(title: string, suggestions: Map<string, string>): string {
  return title.replace(WORD, w => { const s = suggestions.get(wordKey(w)); return s ? inCaseOf(w, s) : w })
}

// ── The place at the start of a title (#369) ─────────────────────────────────
// Many titles begin with a place and a colon ("Paris - Louvre: stairs"). A place used on a few photos that is a letter or two off one used on many
// is suspected, whether or not a dictionary knows the words: this catches typos that make a real word (Back Boy), ones repeated across a batch, a
// stray letter stuck to a short word, and two-letter slips. Places that differ only in spacing or punctuation are not typos and are left out.

export const PLACE_COMMON = 30      // a place others can be a typo of is on at least this many photos
export const PLACE_RARE = 8         // a typo is on at most this many: one title copied across a batch counts
export const PLACE_TWO_LETTERS = 12 // two letters off counts only in a place at least this long: short places that differ by two are usually other places

export interface PlaceSuspect {
  key: string          // the place, without capitals or accents
  place: string        // as it is usually typed
  suggestion: string   // the place it looks like, as it is usually typed
  used: number         // photos whose title starts with the suggested place
}

const PLACE = /^(\s*)([^:：|]+?)\s*[:：|]/
const placeKey = (place: string): string => wordKey(place.replace(/️/g, '').replace(/\s+/g, ' ').trim())
/** The place a title starts with, as typed (spaces collapsed), and its key; null when the title names none. */
export function startPlace(title: string): { place: string; key: string } | null {
  const m = titleProblem(title) ? null : PLACE.exec(title)
  if (!m) return null
  const place = m[2].replace(/\s+/g, ' ').trim()
  return place ? { place, key: placeKey(m[2]) } : null
}

/** The title with its place put as suggested; everything from the colon on stays as typed. */
export function withPlace(title: string, suggestion: string): string {
  const m = PLACE.exec(title)
  return m ? m[1] + suggestion + title.slice(m[1].length + m[2].length) : title
}

/** How many letters apart two places are (changed, added, dropped, or neighbors swapped), up to 2; 3 means further. */
export function lettersApart(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3
  let before: number[] = [], last: number[] = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2] + 1)
      row.push(d)
    }
    if (Math.min(...row) > 2) return 3
    before = last; last = row
  }
  return Math.min(last[b.length], 3)
}

const lettersOnly = (s: string): string => s.replace(/[^\p{L}\p{N}]/gu, '')
const wordsIn = (s: string): string[] => s.match(/[\p{L}\p{M}\p{N}'’]+/gu) ?? []
const DIRECTIONS = new Set(['east', 'west', 'north', 'south', 'upper', 'lower'])
const SHORT_CODE = /^\p{Lu}{2,4}$/u

/** True when two places a letter or two apart are better read as two places than as one with a typo. */
function otherPlace(rare: string, common: string): boolean {
  const a = placeKey(rare), b = placeKey(common)
  if (lettersOnly(a) === lettersOnly(b)) return true                                   // only spacing or punctuation
  if (a.replace(/\p{N}+/gu, '') === b.replace(/\p{N}+/gu, '')) return true              // only a number
  const x = wordsIn(rare), y = wordsIn(common)
  if (x.length !== y.length) return false
  return x.some((w, i) => {
    const v = y[i], p = wordKey(w), q = wordKey(v)
    if (p === q) return false
    if (SHORT_CODE.test(w) || SHORT_CODE.test(v)) return true                           // NY and NYC, one museum's initials and another's
    if (DIRECTIONS.has(p) && DIRECTIONS.has(q)) return true
    return p.length === q.length && p.length <= 5 && p[0] !== q[0] && p.slice(1) === q.slice(1)   // NoHo and SoHo
  })
}

/** The places that look like typos of one used much more, from every title and how many photos carry it. */
export function suspectPlaces(titles: Iterable<{ title: string; n: number }>): PlaceSuspect[] {
  const used = new Map<string, number>()
  const typed = new Map<string, Map<string, number>>()
  for (const { title, n } of titles) {
    const at = startPlace(title)
    if (!at) continue
    used.set(at.key, (used.get(at.key) ?? 0) + n)
    const forms = typed.get(at.key) ?? new Map<string, number>()
    forms.set(at.place, (forms.get(at.place) ?? 0) + n)
    typed.set(at.key, forms)
  }
  const usual = (key: string): string => [...typed.get(key)!].sort((a, b) => b[1] - a[1])[0][0]
  const common = [...used].filter(([, n]) => n >= PLACE_COMMON).map(([key]) => key)
  const out: PlaceSuspect[] = []
  for (const [key, n] of used) {
    if (n > PLACE_RARE || key.length < SHORTEST_TYPO) continue
    let best: { key: string; apart: number } | null = null
    for (const other of common) {
      const apart = lettersApart(key, other)
      if (apart < 1 || apart > 2 || (apart === 2 && key.length < PLACE_TWO_LETTERS) || otherPlace(usual(key), usual(other))) continue
      if (!best || apart < best.apart || (apart === best.apart && used.get(other)! > used.get(best.key)!)) best = { key: other, apart }
    }
    if (best) out.push({ key, place: usual(key), suggestion: usual(best.key), used: used.get(best.key)! })
  }
  return out
}

// A word typed twice in a row (#596, 3.36): "Palm Palm Beach". Only words of 4 or more letters, never a number or a word joined by a hyphen (Miami
// Miami-Dade), and never a known name that repeats a word on purpose.
const DOUBLED_NAMES = new Set(['sing sing', 'bora bora', 'baden baden', 'walla walla', 'pago pago', 'wagga wagga', 'mahi mahi', 'baba', 'mau mau', 'tom tom', 'chop chop', 'night night', 'bye bye', 'sirhan sirhan', 'kuku', 'cous cous', 'lulu', 'dum dum', 'mai mai', 'can can'])
const NO_NAMES: ReadonlySet<string> = new Set()
/** The repeated word and where its second copy starts (a word index), or null. names: repeated words (lower case) that are part of a name, such as
 *  the ones your own tags repeat (Luna Luna, UAT 3.36). */
export function doubledWord(text: string, names: ReadonlySet<string> = NO_NAMES): { word: string; at: number } | null {
  const ws = text.split(/\s+/).filter(Boolean)
  const key = (x: string | undefined): string => (x ?? '').replace(/[:,;.!?]+$/, '').toLowerCase()
  // Only the repeated word (Mirror Mirror, kava kava, Lisa Lisa Lisa) is nearly always a name, so it is left alone (UAT 3.36)
  if (ws.length > 1 && ws.every(x => key(x) === key(ws[0]))) return null
  for (let i = 1; i < ws.length; i++) {
    const w = ws[i].replace(/[:,;.!?]+$/, '')
    if (!/^\p{L}{4,}$/u.test(w) || w.toLowerCase() !== ws[i - 1].toLowerCase()) continue
    // A word typed three or more times in a row is meant (Poke Poke Poke)
    if (key(ws[i + 1]) === w.toLowerCase() || key(ws[i - 2]) === w.toLowerCase()) continue
    if (!DOUBLED_NAMES.has(`${w} ${w}`.toLowerCase()) && !names.has(w.toLowerCase())) return { word: ws[i - 1], at: i }
  }
  return null
}
/** The words your tags repeat (Luna Luna, Guilo Guilo, Bison bison), in lower case: in a title they are part of a name, not a slip. */
export function repeatedInTags(tags: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const t of tags) {
    const ws = t.split(/\s+/).map(x => x.replace(/[:,;.!?]+$/, '').toLowerCase())
    for (let i = 1; i < ws.length; i++) if (ws[i] === ws[i - 1] && /^\p{L}{4,}$/u.test(ws[i])) out.add(ws[i])
  }
  return out
}
/** The text without the second copy of a repeated word, keeping any punctuation that followed it. */
export function withoutRepeat(text: string, names: ReadonlySet<string> = NO_NAMES): string {
  const d = doubledWord(text, names)
  if (!d) return text
  const parts = text.split(/(\s+)/)
  let seen = -1
  for (let i = 0; i < parts.length; i++) {
    if (/^\s*$/.test(parts[i])) continue
    if (++seen === d.at) { const tail = parts[i].slice(d.word.length); parts[i - 2] += tail; parts.splice(i - 1, 2); break }
  }
  return parts.join('')
}
