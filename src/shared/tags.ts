// Flickr's own tag form: lower case with spaces and punctuation removed (accents are kept).
// "New York" and "newyork" both become "newyork"; "Québec" becomes "québec".
// Flickr writes a Greek final sigma as a plain one in the names it makes today (Σαμοθράκης daru is σαμοθράκησdaru, UAT 3.36), so ours do too.
// Names it made long ago kept ς; listNames still looks a tag up that way.
const FINAL_SIGMA = /ς/g
export function cleanTag(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(FINAL_SIGMA, 'σ')
}

/** What the Typed more than one way check says when the spellings differ only in capital letters (the check's evidence, and how a row knows). */
export const CASE_ONLY_KIND = 'capitalization only'

/** A tag as Flickr keeps it in its own list: lower case, with spaces and plain keyboard punctuation gone. Everything else stays, so a symbol (© in "musã©e"),
 *  a mark such as ¡ in a garbled "Yaxcabã¡", and a curly quote all remain, as the 98,000 spellings in one real library showed (cleanTag drops those too).
 *  Kept from the keyboard set: = | ~ { }. */
export function flickrForm(s: string): string {
  return oldFlickrForm(s).replace(FINAL_SIGMA, 'σ')
}
/** Flickr's name as it made them long ago: a final sigma kept as ς. */
function oldFlickrForm(s: string): string {
  return s.toLowerCase().replace(/[\u0000-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007f]/g, ch => '=|~{}'.includes(ch) ? ch : '')
}

/** Whether the tag has a symbol or mark in it that Flickr keeps but cleanTag drops (the © in "musã©e", the ¡ in a garbled "Yaxcabã¡"). Flickr's own tag search,
 *  signed in as you, finds none of these, so a screen that wants their photos reads them from the library list instead. */
export function hasKeptSymbol(tag: string): boolean {
  return flickrForm(tag) !== cleanTag(tag)
}

/** Flickr's form with only A to Z lowered. Some tag names on Flickr keep an accented capital ("placedelÉtoile", 3.36 survey: 47 tags), while most are
 *  lowered ("émilebrunet"), so a tag is looked up under both. */
export function keepCaseForm(s: string): string {
  return s.replace(/[A-Z]/g, c => c.toLowerCase()).replace(/[\u0000-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007f]/g, ch => '=|~{}'.includes(ch) ? ch : '')
}

/** Whether Flickr's own tag search misses this tag, so a screen should read its photos from the library list instead: a kept symbol or mark, or a
 *  Latin letter with an accent. Flickr's tag search folds accents and finds an accented tag only on photos that also carry its plain spelling (3.36
 *  test, 18 letters); a tag with no plain twin finds nothing (#342). Other alphabets (Greek, Japanese) are found as typed. */
export function searchMisses(tag: string): boolean {
  const f = flickrForm(tag)
  return hasKeptSymbol(tag) || foldLatinAccents(f) !== f
}

/** The names a tag can have in the library's tag list, most exact first: the capitals as typed (placedelÉtoile), Flickr's own form with any symbol,
 *  mark or separate accent kept (musã©e), then the clean form with those dropped. A screen reading photos takes the first that has any (3.36: a
 *  two-piece "Dalí" never brings in the plain "Dali" photos). */
export function listNames(tag: string): string[] {
  const forms = [keepCaseForm(tag), flickrForm(tag), cleanTag(tag), oldFlickrForm(tag)]
  return [...new Set([...forms, ...circumflexForms(flickrForm(tag))].filter(Boolean))]
}

// The Greek circumflex (perispomeni, U+0342). Flickr's own names treat it two ways (#615, one real library): Περικλῆς is kept as περικλη + a separate
// circumflex, and Ἑρμοῦ πόλις as ἑρμουπόλισ with the circumflex dropped. A tag with one is looked up both ways as well.
const PERISPOMENI = String.fromCharCode(0x342)
function circumflexForms(f: string): string[] {
  if (!f.normalize('NFD').includes(PERISPOMENI)) return []
  const apart = [...f].map(c => (c.normalize('NFD').includes(PERISPOMENI) ? c.normalize('NFD') : c)).join('')
  const dropped = [...f].map(c => (c.normalize('NFD').includes(PERISPOMENI) ? c.normalize('NFD').split(PERISPOMENI).join('').normalize('NFC') : c)).join('')
  return [apart, dropped]
}

/** The library names to read for an edit of this tag. A tag with a kept symbol is matched exactly by a run (see sameTag), so its clean form doesn't count. */
export function editNames(tag: string): string[] {
  return hasKeptSymbol(tag) ? [...new Set([keepCaseForm(tag), flickrForm(tag)].filter(Boolean))] : listNames(tag)
}

const HAS_SYMBOL = /[\p{S}\p{M}]/u

/** Whether a photo's tag is the tag asked for. A tag with a symbol in it (a garbled "musã©e") matches only itself, so a plain "musãe" on the same photo is left alone; any other matches by its clean form, as always. */
export function sameTag(photoTag: string, wanted: string): boolean {
  if (flickrForm(photoTag) === flickrForm(wanted)) return true
  if (HAS_SYMBOL.test(wanted) || HAS_SYMBOL.test(photoTag)) return false
  return cleanTag(photoTag) === cleanTag(wanted)
}

/** The tags typed in a filter box: separated by commas, each in Flickr's own form, so "New York, Paris" is two tags, "newyork" and "paris". */
export function parseTagInput(input: string): string[] {
  return input.split(',').map(cleanTag).filter(Boolean)
}

/** Whether a photo carries the wanted tags (from parseTagInput): all of them, or at least one. No tags typed means every photo matches. */
export function hasTags(photoTags: readonly string[] | undefined, wanted: readonly string[], mode: 'any' | 'all'): boolean {
  if (wanted.length === 0) return true
  const have = (photoTags ?? []).map(cleanTag)
  return mode === 'all' ? wanted.every(t => have.includes(t)) : wanted.some(t => have.includes(t))
}

// The Unicode block of combining accent marks (U+0300 to U+036F), written with code points so it stays readable
const COMBINING_ACCENTS = new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`, 'g')

// Removes accents from Latin letters ("Québec" becomes "Quebec"). Letters of other scripts are untouched.
export function foldAccents(s: string): string {
  return s.normalize('NFD').replace(COMBINING_ACCENTS, '').normalize('NFC')
}

// Like foldAccents, but only for Latin letters: Cyrillic, Greek, kana and other scripts keep their marks.
export function foldLatinAccents(s: string): string {
  const out: string[] = []
  let baseIsLatin = false
  for (const ch of s.normalize('NFD')) {
    if (/\p{M}/u.test(ch)) {
      if (baseIsLatin) continue
    } else {
      baseIsLatin = /^[A-Za-z]$/.test(ch)
    }
    out.push(ch)
  }
  return out.join('').normalize('NFC')
}

// Where a lower-case letter runs straight into a capital with no gap ("SunsetBeach"): a zero-width match
// between the two. Shared so the audit's detection and the red join marks on screen always agree.
export const GLUE_BOUNDARY_SOURCE = '(?<=[a-zß-ÿā-ſ])(?=[A-ZÀ-Þ])'
