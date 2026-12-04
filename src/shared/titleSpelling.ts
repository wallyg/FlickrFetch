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
