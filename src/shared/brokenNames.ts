import type { BrokenKind } from './types'

// The words for Names broken into pieces (#690), shared by the check, its list and the plan.
export const KIND_WORDS: Record<BrokenKind, string> = {
  split: 'Split into one-word tags', cut: 'Pieces of two names in one tag', wrong: 'A word on the wrong tag', loose: 'Loose words'
}
/** The names as Flickr's box for adding tags needs them: quotation marks around each one with a space in it, so it stays one tag. */
export const asTyped = (names: readonly string[]): string => names.map(n => n.replace(/["“”„‟]/g, '').trim()).filter(Boolean).map(n => (/[\s,]/.test(n) ? `"${n}"` : n)).join(' ')
