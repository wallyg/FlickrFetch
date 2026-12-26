// What a suggested title changes (#337), so one swapped letter in a long title can be seen: the words that differ, old and new, with the letters
// that differ marked in each.

import { straightTitle } from './straighten'

export interface Piece { text: string; marked: boolean }
export interface WordChange { from: Piece[]; to: Piece[] }   // an empty side: nothing there before, or nothing left after

// Words, with the spaces and marks that separate them kept as pieces of their own
const parts = (title: string): string[] => title.normalize('NFC').split(/(\s+|[-–—:|\/,()])/).filter(p => p !== '')

/** Which items of each list are in the longest run of items the two share, in order. */
function shared<T>(a: readonly T[], b: readonly T[]): [boolean[], boolean[]] {
  const n = a.length, m = b.length
  const len = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1])
  const inA = new Array<boolean>(n).fill(false), inB = new Array<boolean>(m).fill(false)
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] === b[j]) { inA[i] = true; inB[j] = true; i++; j++ }
    else if (len[i + 1][j] >= len[i][j + 1]) i++
    else j++
  }
  return [inA, inB]
}

function pieces(letters: readonly string[], marked: readonly boolean[]): Piece[] {
  const out: Piece[] = []
  letters.forEach((c, i) => { const last = out[out.length - 1]; if (last && last.marked === marked[i]) last.text += c; else out.push({ text: c, marked: marked[i] }) })
  return out
}

/** Two letters that changed places: where they are, or -1 when that is not the difference. */
function swapped(a: readonly string[], b: readonly string[]): number {
  if (a.length !== b.length) return -1
  const off = a.flatMap((c, i) => (c === b[i] ? [] : [i]))
  return off.length === 2 && off[1] === off[0] + 1 && a[off[0]] === b[off[1]] && a[off[1]] === b[off[0]] ? off[0] : -1
}

function compare(from: string, to: string): WordChange {
  const a = Array.from(from), b = Array.from(to)
  const at = swapped(a, b)
  const [keptA, keptB] = at >= 0 ? [a.map((_, i) => i !== at && i !== at + 1), b.map((_, i) => i !== at && i !== at + 1)] : shared(a, b)
  return { from: pieces(a, keptA.map(k => !k)), to: pieces(b, keptB.map(k => !k)) }
}

/** The words a suggestion changes, in order. */
export function titleChanges(from: string, to: string): WordChange[] {
  const a = parts(from), b = parts(to)
  const [keptA, keptB] = shared(a, b)
  const out: WordChange[] = []
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && keptA[i] && j < b.length && keptB[j]) { i++; j++; continue }
    const at = i
    let old = '', now = ''
    while (i < a.length && !keptA[i]) old += a[i++]
    while (j < b.length && !keptB[j]) now += b[j++]
    // Only marks or a number go, with nothing in their place: the word before them is shown too, or it reads as if the title were emptied (Clara, 3.42)
    if (old.trim() && !now.trim() && !/\p{L}/u.test(old)) {
      let k = at - 1
      while (k >= 0 && keptA[k] && !/[\p{L}\p{N}]/u.test(a[k])) k--
      if (k >= 0 && keptA[k]) { const lead = a.slice(k, at).join(''); old = lead + old; now = lead }
    }
    if (old.trim() || now.trim()) out.push(compare(old.trim(), now.trim()))
  }
  return out
}

/** Where the words are that a fix changes or takes out, as places in the title it starts from, so they can be marked there (3.42 UAT). A word that only
 *  gets a straight mark or a joined accent isn't one: those are marked on their own. */
export function changedWords(from: string, to: string): { at: number; end: number }[] {
  const words = (t: string): { at: number; end: number; text: string }[] => [...t.matchAll(/[^\s\-–—:|/,()]+/g)].map(m => ({ at: m.index, end: m.index + m[0].length, text: straightTitle(m[0]) })).filter(w => w.text)
  const a = words(from), b = words(to)
  const [kept] = shared(a.map(w => w.text), b.map(w => w.text))
  return a.filter((_, i) => !kept[i]).map(({ at, end }) => ({ at, end }))
}

/** The one word a spelling fix would change, as it is on Flickr, so "This spelling is fine" can name it (#482: "Keep “Quélen”"). Null when
 *  the fix changes more than one word, or adds or drops one: then the button keeps its general wording. A long word is trimmed by keptLabel. */
export function keptSpelling(onFlickr: string, suggested: string): string | null {
  const changes = titleChanges(onFlickr, suggested)
  if (changes.length !== 1) return null
  const word = changes[0].from.map(p => p.text).join('').trim()
  const fix = changes[0].to.map(p => p.text).join('').trim()
  return word && fix && !/\s/.test(word) ? word : null
}

/** The word as the button shows it: in full up to 20 letters, longer ones cut with … so the bottom row of the card stays on one line (#482).
 *  The hover names the whole word. */
export function keptLabel(word: string): string {
  const letters = Array.from(word)
  return letters.length > 20 ? `${letters.slice(0, 19).join('')}\u2026` : word
}
