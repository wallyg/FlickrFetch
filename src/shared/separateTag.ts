import { hasCurlyApostrophe, hasCurlyQuote, hasLongDash, hasSeparateAccent, hasHidden, straightTag } from './straighten'

// A tag Flickr keeps apart from its usual spelling (#617): a curly apostrophe or quote, a long dash, an accent typed apart from its letter or a hidden
// character makes another tag on Flickr, so it looks like a duplicate of the usual one. The Tags screen and the photo viewer mark the odd character,
// bold and underlined as in Health Check, with a "Separate tag" label and a note saying why.

/** Why Flickr keeps this tag apart, in a few words ("its curly apostrophe"), or null for a tag typed the usual way. */
export function separateReason(tag: string): string | null {
  if (hasCurlyApostrophe(tag)) return 'its curly apostrophe'
  if (hasCurlyQuote(tag)) return 'its curly quotation marks'
  if (hasLongDash(tag)) return 'its long dash'
  if (hasSeparateAccent(tag)) return 'an accent typed apart from its letter'
  if (hasHidden(tag)) return 'a hidden character'
  return null
}

/** The note on a marked tag, for its hover card and its spoken name. */
export function separateNote(tag: string): string | null {
  const why = separateReason(tag)
  if (!why) return null
  const usual = straightTag(tag).normalize('NFC')
  return `Flickr keeps this apart from ${usual} because of ${why}, so a search for one misses photos with the other. Fix it in Health Check › Tags.`
}

// The characters the mark goes on: the ones that can be seen (an accent typed apart or a hidden character can't, so the label and note carry those)
const MARKED = /([\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2010-\u2015\u2212])/

/** The tag cut into plain text and marked characters: odd places (1, 3, …) are marked. */
export const separateParts = (tag: string): string[] => tag.split(MARKED)
