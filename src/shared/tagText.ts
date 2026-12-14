import type { TagTextOperator } from './types'

// Words and text made from tags on the Tags screen.

/** Tags as one comma-separated line, for the clipboard (#359). A tag with a comma or a double quote of its own is quoted, so the line can be split again. */
export const tagsAsText = (tags: string[]): string => tags.map(t => (/[",]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)).join(', ')

// How a count of tags reads before the text searched for: for one tag, and for several (#360)
const MATCHES: Record<TagTextOperator, [string, string]> = {
  contains: ['contains', 'contain'],
  startsWith: ['starts with', 'start with'],
  endsWith: ['ends with', 'end with'],
  exact: ['exactly matches', 'exactly match']
}

/** The line above the tag list: "80 tags contain “arron”". `letters` is whether a letter is chosen in the strip as well. */
export function tagCountLine(total: number, text: string, operator: TagTextOperator, letters: boolean): string {
  const count = `${total.toLocaleString('en-US')} tag${total === 1 ? '' : 's'}`
  const typed = text.trim()
  if (!typed) return letters ? count : `${total.toLocaleString('en-US')} different tag${total === 1 ? '' : 's'} in total`   // different: each tag counted once, however many photos have it (Paige, 3.31 fix pass)
  return `${count} ${MATCHES[operator][total === 1 ? 0 : 1]} “${typed}”${letters ? ' within the chosen letter' : ''}`
}

// How many photos the selected tags come to (#379). A photo with several of the tags is counted once, so the total can be less than the tag rows add up to.
export const COUNTED_ONCE = 'Each photo is counted once, even if it has more than one of these tags.'
export const selectedCountLine = (photos: number, shared: boolean): string => `${photos.toLocaleString('en-US')} ${shared && photos > 1 ? 'different ' : ''}photo${photos === 1 ? '' : 's'}`

/** Said in place of the count when the selected tags come to no photos, and on the buttons that then have nothing to open. */
export function noPhotosLine(tags: number, mode: 'any' | 'all'): string {
  if (tags < 2) return 'No photos have this tag'
  if (mode === 'any') return 'No photos have these tags'
  return tags === 2 ? 'No photo has both of these tags' : `No photo has all ${tags.toLocaleString('en-US')} of these tags`
}
