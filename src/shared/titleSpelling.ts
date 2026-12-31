import { foldAccents } from './tags'
import { titleProblem } from './garbled'
import { straightTitle } from './straighten'

// Which words in photo titles look like typos (#347). No dictionary decides this on its own: a dictionary does not know places or names, and
// rejects thousands of good words. A word is suspected only when your own titles say so:
//   it is in one or two titles (or in a short numbered series, which counts as one), and is one letter off a word that is in at least 25 times as many;
//   or it is in 3 to 40 titles, a slip typed once and pasted down a whole outing, and the word it's one letter off is in at least 8 times as many (#594).
// The Mac's spell checker then has the last word (src/main/spellChecker.ts): a suspected word it knows, in any of several languages, is let be.

export const COMMON_TITLES = 20   // a word others can be a typo of is in at least this many different titles
export const RARE_TITLES = 2      // a typo is in at most this many
export const SERIES_TITLES = 8    // or in a numbered series up to this long; a word in a longer one is a name you meant
export const TIMES_AS_COMMON = 25
export const REPEAT_TITLES = 40   // a slip repeated across titles is in at most this many
export const REPEAT_TIMES = 8     // ...and the right word is in at least this many times as many (Dana, 3.42: 22 real slips of 34)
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
  longer?: string      // a common word that starts with it: likelier when it ends the title, where a long title gets cut off (Hollyw)
  repeat?: boolean     // in 3 or more titles, so the same slip many times over
  used?: number        // only when a few words were asked about: how many titles have the suggestion, and the longer word
  longerUsed?: number
}

/** One letter typed for another (Kinkaku, Ginkaku): often two real names, so a suggestion like that is less certain. */
export const letterChanged = (a: string, b: string): boolean => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length === 1

export const deletes = (w: string): string[] => Array.from({ length: w.length }, (_, i) => w.slice(0, i) + w.slice(i + 1))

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
export function suspectWords(titles: Iterable<string>): Suspect[] { const work = suspectWordSteps(titles); for (;;) { const s = work.next(); if (s.done) return s.value } }
/** The same, a little at a time (#746). only: just these words, by key, though every title is still counted (#492). */
export function* suspectWordSteps(titles: Iterable<string>, only?: ReadonlySet<string>): Generator<void, Suspect[], void> {
  let done = 0
  const seen = new Map<string, number>()
  const typed = new Map<string, Map<string, number>>()
  const apart = new Map<string, Set<string>>()   // by word: the series it is in
  for (const title of new Set(titles)) {
    if (++done % 1000 === 0) yield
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
    if (++done % 500 === 0) yield
    for (const part of new Set([key, ...deletes(key)])) { const list = near.get(part); if (list) list.push(key); else near.set(part, [key]) }
  }
  const common = [...seen].filter(([, n]) => n >= COMMON_TITLES)
  const out: Suspect[] = []
  for (const [key, titlesWith] of seen) {
    if (++done % 1000 === 0) yield
    if (only && !only.has(key)) continue
    // How many times you really wrote it: its titles, or for a short numbered series the series
    const n = titlesWith <= RARE_TITLES ? titlesWith : titlesWith <= SERIES_TITLES ? apart.get(key)!.size : titlesWith
    const repeat = n > RARE_TITLES, need = repeat ? REPEAT_TIMES * titlesWith : TIMES_AS_COMMON * n   // how many titles the right word has to be in
    if (n > REPEAT_TITLES || key.length < SHORTEST_TYPO || !/^[a-z']+$/.test(key)) continue
    let best = ''
    for (const part of new Set([key, ...deletes(key)])) {
      for (const other of near.get(part) ?? []) {
        if ((seen.get(other) ?? 0) < need || !oneEdit(key, other) || stem(key) === stem(other)) continue   // a plural or a possessive is not a typo
        const better = !best || seen.get(other)! > seen.get(best)! || (seen.get(other) === seen.get(best) && other < best)
        if (better) best = other
      }
    }
    if (!best) continue
    let longer = ''
    for (const [other, m] of common) if (m >= need && other.length > key.length && other.startsWith(key) && stem(other) !== stem(key) && (!longer || m > seen.get(longer)!)) longer = other
    out.push({ key, word: usual(key), suggestion: usual(best), ...(longer && longer !== best ? { longer: usual(longer) } : {}), ...(repeat ? { repeat: true } : {}), ...(only ? { used: seen.get(best), longerUsed: seen.get(longer) } : {}) })
  }
  return out
}

const inCaseOf = (original: string, suggestion: string): string => {
  if (original === original.toLowerCase()) return suggestion.toLowerCase()
  if (original.length > 1 && original === original.toUpperCase()) return suggestion.toUpperCase()
  // Capitals in the middle (d'Orsay, iPhone) are the word's own, so then the spelling is used as your titles have it (Tess, 3.42)
  // A capital at the start stays, unless the spelling brings capitals of its own (HarBro: Harbor, but D'Orrsay: d'Orsay)
  if (original.slice(1) !== original.slice(1).toLowerCase() && suggestion !== suggestion.toLowerCase()) return suggestion
  if (original.charAt(0) === original.charAt(0).toLowerCase()) return suggestion
  return suggestion.charAt(0).toUpperCase() + suggestion.slice(1)
}

/** The title with each suspected word put as suggested, in the capitals you used. */
export function respelled(title: string, suggestions: Map<string, string>): string {
  return title.replace(WORD, w => { const s = suggestions.get(wordKey(w)); return s ? inCaseOf(w, s) : w })
}

// ── One misspelling put right in many titles (#594, 3.42) ────────────────────
// Only that word changes: spaces, quotes, accents and other slips in the title stay exactly as they are, so what was approved is all that is sent. A title
// where the word is joined to something else, or where a save would change more than the word, is left out and says why (Vera, docs/reviews/security-3.42-word-fix.md).

export type WordSkip = 'garbled' | 'joiner' | 'ends' | 'twice' | 'joined' | 'accent' | 'place'
export const WORD_SKIP_WHY: Record<WordSkip, string> = {
  garbled: 'Some letters in this title are garbled. Press Edit title… on its row to fix it yourself',
  joiner: 'This title has an emoji made of several joined together. Saving the title would break it apart on Flickr',
  ends: 'This title starts or ends with a space. Press Edit title… on its row to fix it yourself',
  twice: 'The same word would be there twice in a row. Press Edit title… on its row to fix it yourself',
  joined: 'The misspelled word is part of a web address, a username, a hashtag or a file name. Press Edit title… on its row to fix it yourself',
  accent: 'The misspelled word has an accent in this title. Press Edit title… on its row to fix it yourself',
  place: 'The place has different capitals, accents or spaces in this title. Press Edit title… on its row to fix it yourself'
}
const UNSEEN = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFE0F\uFEFF]/
const ADDRESS = /:\/\/|[\p{L}\p{N}]\.[\p{L}\p{N}]|^[^\p{L}\p{N}]*[@#]/u   // a web address, a file name, or a username or hashtag (@old-harbro)
export const plainWord = (w: string): string => w.normalize('NFC').toLowerCase().replace(/’/g, "'")

/** Every place a title has this word, as a whole word. */
export function wordPlaces(title: string, word: string): { at: number; end: number }[] {
  const key = wordKey(word)
  return [...title.matchAll(WORD)].filter(m => wordKey(m[0]) === key).map(m => ({ at: m.index, end: m.index + m[0].length }))
}
/** The same places in the title once the word is changed there, so the new word can be marked. */
export function placesAfter(before: string, after: string, word: string): { at: number; end: number }[] {
  const places = wordPlaces(before, word), longer = places.length ? (after.length - before.length) / places.length : 0
  return places.map(({ at, end }, i) => ({ at: at + i * longer, end: end + (i + 1) * longer }))
}

/** The title with this one word put right wherever it is, or why this title is left out; null when it doesn't have the word. */
export function respellOne(title: string, word: string, spelling: string): { after: string } | { skip: WordSkip } | null {
  const places = wordPlaces(title, word)
  if (!places.length) return null
  if (titleProblem(title)) return { skip: 'garbled' }
  if (title.includes('\u200D')) return { skip: 'joiner' }
  if (title !== title.trim()) return { skip: 'ends' }
  const to = straightTitle(spelling)   // the spelling can come from a title with a curly apostrophe
  let after = '', from = 0
  const put: { at: number; end: number }[] = []   // where the new spelling is in the new title
  for (const { at, end } of places) {
    const w = title.slice(at, end)
    const token = (/\S*$/.exec(title.slice(0, at))?.[0] ?? '') + (/^\S*/.exec(title.slice(at))?.[0] ?? '')   // everything it is written together with
    if (UNSEEN.test(title.slice(Math.max(at - 1, 0), end + 1)) || /[\p{N}_@#]$/u.test(title.slice(0, at)) || /^[\p{N}_@#]/u.test(title.slice(end)) || ADDRESS.test(token)) return { skip: 'joined' }
    if (plainWord(w) !== plainWord(word)) return { skip: 'accent' }
    after += title.slice(from, at)
    put.push({ at: after.length, end: after.length + inCaseOf(w, to).length })
    after += inCaseOf(w, to)
    from = end
  }
  after += title.slice(from)
  // The new word beside another copy of itself (Harbro Harbor View): that needs a different fix
  const now = wordPlaces(after, to)
  if (now.some(({ at }, i) => i > 0 && /^\s+$/.test(after.slice(now[i - 1].end, at))) || put.some(p => besideItself(after, p))) return { skip: 'twice' }
  return after === title ? null : { after }
}

/** Whether a spelling of one or more words, put in at this place, now repeats the word before or after it, or stands twice in a row (New Harbor Harbor View). */
function besideItself(title: string, { at, end }: { at: number; end: number }): boolean {
  const ws = [...title.matchAll(WORD)].map(m => ({ at: m.index, end: m.index + m[0].length, key: wordKey(m[0]) }))
  const i = ws.findIndex(w => w.at === at), j = ws.findIndex(w => w.end === end), n = j - i + 1
  if (i < 0 || j < i) return false
  const follows = (x: number, y: number): boolean => !!ws[x] && !!ws[y] && /^\s+$/.test(title.slice(ws[x].end, ws[y].at))
  const same = (x: number, y: number): boolean => ws[x].key === ws[y].key
  if ((follows(i - 1, i) && same(i - 1, i)) || (follows(j, j + 1) && same(j, j + 1))) return true
  return n > 1 && follows(j, j + 1) && ws.slice(i, j + 1).every((w, k) => ws[j + 1 + k]?.key === w.key)
}

/** Which word a fix like that changed, from the title before and after: what its finish line calls it. One word can have become several (Oldmill: Old Mill). */
export function changedWord(before: string, after: string): { from: string; to: string } | null {
  const a = [...before.matchAll(WORD)], b = [...after.matchAll(WORD)], i = a.findIndex((w, n) => w[0] !== b[n]?.[0])
  if (i < 0 || !b[i]) return null
  const more = (b.length - a.length) / wordPlaces(before, a[i][0]).length
  const last = b[i + (Number.isInteger(more) && more > 0 ? more : 0)] ?? b[i]
  return { from: a[i][0], to: after.slice(b[i].index, last.index + last[0].length) }
}

// ── The place at the start of a title (#369) ─────────────────────────────────
// Many titles begin with a place and a colon ("Paris - Louvre: stairs"). A place used on a few photos that is a letter or two off one used on many
// is suspected, whether or not a dictionary knows the words: this catches typos that make a real word (Back Boy), ones repeated across a batch, a
// stray letter stuck to a short word, and two-letter slips. Places that differ only in spacing or punctuation are not typos and are left out.

export const PLACE_COMMON = 30      // a place others can be a typo of is on at least this many photos
export const PLACE_RARE = 8         // a typo is on at most this many: one title copied across a batch counts
export const PLACE_REPEAT = 40       // one on up to this many is less certain, and only a letter off (#594)
export const PLACE_TWO_LETTERS = 12 // two letters off counts only in a place at least this long: short places that differ by two are usually other places

export interface PlaceSuspect {
  key: string          // the place, without capitals or accents
  place: string        // as it is usually typed
  suggestion: string   // the place it looks like, as it is usually typed
  used: number         // photos whose title starts with the suggested place
  repeat?: boolean     // on more than a few photos, so less certain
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

/** The title with its misspelled place put right, or why it's left out; null when it starts with another place. Only a place typed exactly as the check
 *  names it is changed, so capitals, accents and spaces in it never change unsaid; everything from the colon on stays as it is. */
export function respellPlace(title: string, place: string, spelling: string): { after: string } | { skip: WordSkip } | null {
  if (startPlace(title)?.key !== placeKey(place)) return null
  if (title.includes('\u200D')) return { skip: 'joiner' }
  if (title !== title.trim()) return { skip: 'ends' }
  if (PLACE.exec(title)?.[2] !== place) return { skip: 'place' }
  const after = withPlace(title, straightTitle(spelling))
  if (titleProblem(after)) return { skip: 'garbled' }
  return after === title ? null : { after }
}
/** One misspelling to put right in many titles: a word wherever it is, or the place a title starts with. */
export interface Misspelling { word: string; to: string; place?: boolean }
export const respell = (title: string, m: Misspelling): ReturnType<typeof respellOne> => (m.place ? respellPlace(title, m.word, m.to) : respellOne(title, m.word, m.to))
/** What to call it: a place by the word in it that's wrong (Lakport, not Lakport - Old Mill) when that one word is all that changes, or else by the whole place. */
export function saidAs(m: Misspelling): { from: string; to: string } {
  const whole = { from: m.word, to: m.to }
  if (!m.place) return whole
  const at = wrongPart(m)
  if (at.at === 0 && at.end === m.word.length) return whole
  return { from: m.word.slice(at.at, at.end), to: m.to.slice(at.at, m.to.length - (m.word.length - at.end)) }
}
/** Where the one wrong word of a misspelled place is, or all of it when more than one word changes: what the box to type in holds. */
function wrongPart(m: Misspelling): { at: number; end: number } {
  const all = { at: 0, end: m.word.length }
  if (!m.place) return all
  const a = [...m.word.matchAll(WORD)], b = [...m.to.matchAll(WORD)], i = a.findIndex((w, n) => w[0] !== b[n]?.[0]), more = b.length - a.length
  if (i < 0 || more < 0 || !b[i + more]) return all
  const at = a[i].index, end = at + a[i][0].length, last = b[i + more]
  return m.word.slice(0, at) + m.to.slice(b[i].index, last.index + last[0].length) + m.word.slice(end) === m.to ? { at, end } : all
}

// ── The right spelling, typed by you (#755, 3.43) ────────────────────────────
// The window sends what was typed and never a title. What is allowed is listed, not what is forbidden, so line breaks, direction marks, emoji, web codes
// and look-alike letters of another alphabet never get into a title (Vera, docs/reviews/security-3.43-start.md). One word can become several: a missed
// space is a slip too (Oldmill: Old Mill).
export const TYPED_WORD_MAX = 60
export const TYPED_PLACE_MAX = 120
const WORD_ONLY = /^\p{L}[\p{L}\p{M}]*(?:[ '-]\p{L}[\p{L}\p{M}]*)*$/u
const PLACE_ONLY = /^[\p{L}\p{N}(][\p{L}\p{M}0-9 '(),./&\u2013\u2014-]*$/u
const WEB = /\bwww\.|\.(?:com|org|net|edu|gov|info|io)\b/i
const OKINA = /[\u02BB\u02BC]/   // letters that belong to no one alphabet
const ALPHABETS = [/\p{Script=Latin}/u, /\p{Script=Greek}/u, /\p{Script=Cyrillic}/u, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30FC]/u, /\p{Script=Hangul}/u, /\p{Script=Hebrew}/u, /\p{Script=Arabic}/u, /\p{Script=Thai}/u, /\p{Script=Devanagari}/u, /\p{Script=Armenian}/u, /\p{Script=Georgian}/u]
/** Only letters of an alphabet the misspelling uses, each an ordinary one: no wide or joined look-alikes, no letter that can't be seen, no loose marks but accents. */
function sameAlphabet(typed: string, word: string): boolean {
  if (typed.normalize('NFKC') !== typed || /[\u034F\uFE00-\uFE0F]/.test(typed)) return false
  const used = ALPHABETS.filter(a => a.test(word)), own = used.length ? used : [ALPHABETS[0]]
  return [...typed].every(c => !/[\p{L}\p{M}]/u.test(c) || OKINA.test(c) || own.some(a => a.test(c)) || (/\p{M}/u.test(c) && (/[\u0300-\u036F]/.test(c) || own.some(a => a !== ALPHABETS[0] && a.test(c)))))
}
/** What a typed spelling makes of this misspelling: the whole new word or place, or why it can't be used. m is the misspelling as it was offered: when one
 *  word of a place is wrong, only that word is typed. */
export function typedSpelling(typed: string, m: Misspelling): { to: string } | { why: string } {
  const part = wrongPart(m), was = m.word.slice(part.at, part.end), whole = !!m.place && was === m.word, max = whole ? TYPED_PLACE_MAX : TYPED_WORD_MAX
  if (typed.length > 1000) return { why: `That’s too long. Use ${max} characters or fewer.` }
  const own = straightTitle(typed.trim().replace(/ {2,}/g, ' '))
  if (!own) return { why: 'Type the right spelling.' }
  if (own.length > max) return { why: `That’s too long. Use ${max} characters or fewer.` }
  if (!(whole ? PLACE_ONLY : WORD_ONLY).test(own) || (whole && WEB.test(own))) return { why: whole ? 'Use only letters, numbers, spaces and simple punctuation, with no colon.' : 'Use only letters, spaces, hyphens and apostrophes.' }
  if (!sameAlphabet(own, m.word)) return { why: 'One of these letters is from another alphabet or isn’t an ordinary letter. Type it again.' }
  if (plainWord(own) === plainWord(was)) return { why: 'That’s how it’s spelled now. If it’s right, press This spelling is fine.' }
  if (!whole && wordPlaces(own, was).some(p => plainWord(own.slice(p.at, p.end)) === plainWord(was))) return { why: `That still has “${was}” in it. Type only the right spelling.` }
  const to = m.word.slice(0, part.at) + own + m.word.slice(part.end)
  if (m.place && (startPlace(`${to}: x`)?.place !== to || titleProblem(to))) return { why: 'A title can’t start with that place. Type it another way.' }
  return { to }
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
    const repeat = n > PLACE_RARE
    if (n > PLACE_REPEAT || key.length < SHORTEST_TYPO) continue
    let best: { key: string; apart: number } | null = null
    for (const other of common) {
      const apart = lettersApart(key, other)
      if (apart < 1 || apart > (repeat ? 1 : 2) || (repeat && used.get(other)! < 2 * n) || (apart === 2 && key.length < PLACE_TWO_LETTERS) || otherPlace(usual(key), usual(other))) continue
      if (!best || apart < best.apart || (apart === best.apart && used.get(other)! > used.get(best.key)!)) best = { key: other, apart }
    }
    if (best) out.push({ key, place: usual(key), suggestion: usual(best.key), used: used.get(best.key)!, ...(repeat ? { repeat: true } : {}) })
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
