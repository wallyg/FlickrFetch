import { foldAccents } from './tags'
// What FlickrFetch saves to Flickr (#485, 3.36): straight apostrophes and quote marks, one-piece accents and no hidden marks, in tags, titles and
// descriptions alike; long dashes become hyphens in tags only. Only the text being saved changes: a tag you didn't touch is never rewritten.
// Why: in a tag, a curly apostrophe or long dash makes a separate tag on Flickr that people typing normally never find. In titles and descriptions
// Flickr's search finds either, but straight marks and one-piece accents survive every tool that reads a downloaded file's name and the details saved
// inside it, and match the rest of the library. Left alone: the Hawaiian ʻokina (a letter), emoji and the marks that build them.

const CURLY_SINGLE = /[\u2018\u2019\u201A\u201B]/g          // ‘ ’ ‚ ‛
const CURLY_DOUBLE = /[\u201C\u201D\u201E\u201F]/g          // “ ” „ ‟
const LONG_DASH = /[\u2010-\u2015\u2212]/g                   // hyphen, no-break hyphen, figure dash, en and em dash, bar, minus
// Hidden marks with no job in a tag or a title: zero-width space, left-to-right and right-to-left marks and embeddings, word joiner, byte order mark,
// soft hyphen. The joiners that build emoji (U+200D) and some scripts (U+200C) stay.
const HIDDEN = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/g
// The emoji marker (U+FE0F) belongs after a symbol (❤️), a keycap digit (3️⃣) or a letter-like emoji (ℹ️); after a plain letter or digit, or at the start,
// it's a slip (code review 3.36: keycaps were being broken)
const STRAY_MARKER = /(?:^|(?<=[\p{L}\p{N}])(?<!\p{Emoji}))\uFE0F(?!\u20E3)/gu

function straightBase(s: string): string {
  return s.normalize('NFC').replace(CURLY_SINGLE, "'").replace(CURLY_DOUBLE, '"').replace(HIDDEN, '').replace(STRAY_MARKER, '')
}

/** A tag as FlickrFetch saves it. */
export const straightTag = (s: string): string => straightBase(s).replace(LONG_DASH, '-')
/** A title as FlickrFetch saves it: long dashes stay (a title may mean one). */
export const straightTitle = (s: string): string => straightBase(s)
/** A description as FlickrFetch saves it: only the text outside link code changes, so an address or a code is never altered. */
export const straightDescription = (s: string): string => s.split(/(<[^<>]*>)/).map((part, i) => (i % 2 === 1 ? part : straightBase(part))).join('')

// What a spelling has, for the checks that list these (Odd characters, Same words in two tags, the title warning)
export const hasCurlyApostrophe = (s: string): boolean => /[\u2018\u2019\u201A\u201B]/.test(s)
export const hasCurlyQuote = (s: string): boolean => /[\u201C\u201D\u201E\u201F]/.test(s)
export const hasLongDash = (s: string): boolean => /[\u2010-\u2015\u2212]/.test(s)
export const hasSeparateAccent = (s: string): boolean => s.normalize('NFC') !== s
export const hasHidden = (s: string): boolean => /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/.test(s) || /(?:^|(?<=[\p{L}\p{N}])(?<!\p{Emoji}))\uFE0F(?!\u20E3)/u.test(s)

/** Text as the list filters compare it (3.36): lowercase, accents off, and lookalike marks as their plain ones, so typing d'orsay finds
 *  Musée d’Orsay, and any run of spaces as one, so typing "old mill" finds a title with two spaces there (#372). */
export const searchFold = (s: string): string => foldAccents(straightTag(s)).replace(/\s{2,}/g, ' ').toLowerCase()

type Field = 'tag' | 'title' | 'description'
const straight = (s: string, field: Field): string => (field === 'tag' ? straightTag(s) : field === 'title' ? straightTitle(s) : straightDescription(s))

/** The note under the title box when a mark that was typed is saved another way; '' when nothing changes. Short, as the card is (3.42 UAT). */
export function straightTitleNote(s: string): string {
  if (straightTitle(s) === s) return ''
  return hasCurlyApostrophe(s) || hasCurlyQuote(s) ? 'Curly marks are saved as straight ones.' : hasSeparateAccent(s) ? 'Accents are joined to their letters (they look the same).' : 'Invisible characters are left out.'
}

/** The gray note under a box when what's saved differs from what's there; '' when nothing changes. */
export function straightNote(s: string, field: Field): string {
  const after = straight(s, field)
  if (after === s) return ''
  const outside = field === 'description' ? s.split(/(<[^<>]*>)/).filter((_, i) => i % 2 === 0).join('') : s
  const kinds = [
    CURLY_SINGLE.test(outside) && 'apostrophe',
    CURLY_DOUBLE.test(outside) && 'quote',
    field === 'tag' && LONG_DASH.test(outside) && 'dash',
    outside.normalize('NFC') !== outside && 'accent',
    (HIDDEN.test(outside) || /\uFE0F/.test(outside)) && 'hidden'
  ].filter(Boolean)
  for (const r of [CURLY_SINGLE, CURLY_DOUBLE, LONG_DASH, HIDDEN]) r.lastIndex = 0
  const what = kinds.length !== 1 ? (kinds.every(k => k === 'apostrophe' || k === 'quote') ? 'straight marks in place of curly ones' : 'straight punctuation in place of lookalike characters')
    : kinds[0] === 'apostrophe' ? "a straight apostrophe (') in place of ’"
    : kinds[0] === 'quote' ? 'straight quote marks (") in place of “ ”'
    : kinds[0] === 'dash' ? 'a hyphen (-) in place of the long dash'
    : kinds[0] === 'accent' ? (field === 'tag' ? 'the accent joined to its letter (it looks the same)' : 'accents joined to their letters (they look the same)')
    : 'an invisible character taken out'
  return field === 'tag' ? `Saved to Flickr with ${what}, so it matches the usual way of typing it.`
    : field === 'title' ? `Saved with ${what}, to match the titles FlickrFetch saves and show correctly in older apps.`
    : `Saved with ${what}, to match what FlickrFetch saves and show correctly in older apps.`
}
