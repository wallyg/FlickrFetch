import type { TagListQuery, TagTextOperator } from '../../shared/types'
import { cleanTag, foldAccents } from '../../shared/tags'

// What My Flickr's Tags and Discover's Tags tab share, so the two read the same (Clara, 3.31 UAT)
export const OPERATOR_LABELS: Record<TagTextOperator, string> = {
  contains: 'Contains',
  startsWith: 'Starts with',
  endsWith: 'Ends with',
  exact: 'Exact match'
}

// Discover leaves out Recently used: Flickr gives no dates for someone else's tags
export const TAG_SORTS: { value: NonNullable<TagListQuery['sort']>; label: string }[] = [
  { value: 'alpha', label: 'A to Z' },
  { value: 'alphaDesc', label: 'Z to A' },
  { value: 'count', label: 'Most photos first' },
  { value: 'countAsc', label: 'Fewest photos first' },
  { value: 'recent', label: 'Newest uploads first' },   // what it does: "Recently used" read as tags added lately (Paige, 3.31 fix pass)
]

/** Does a tag match what was typed, the way My Flickr's Find tags does: "new york" also finds "newyork", accents ignored. */
export function tagMatches(tag: string, text: string, op: TagTextOperator): boolean {
  const q = cleanTag(foldAccents(text.trim()))
  if (!q) return true
  const t = cleanTag(foldAccents(tag))
  return op === 'startsWith' ? t.startsWith(q) : op === 'endsWith' ? t.endsWith(q) : op === 'exact' ? t === q : t.includes(q)
}
