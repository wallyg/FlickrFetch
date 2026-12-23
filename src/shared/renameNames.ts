import { cleanTag, flickrForm } from './tags'
import { straightTag } from './straighten'
import type { AuditCategory } from './types'

export const RENAME_NAME_MAX = 100

/** The new names as they'll be copied for Flickr's edit page (#660), or why they can't be used. The card asks while you type (Tess, 3.40), and the main
 *  process asks again before it opens the page. The same tag with other capitals, spacing or accents is allowed: Flickr's page changes those too (owner's
 *  tests, 3.40 UAT). */
export function newNamesFor(to: unknown): { names: string[] } | { message: string } {
  const list = Array.isArray(to) && to.length <= 20 && to.every(t => typeof t === 'string') ? [...new Set((to as string[]).map(t => straightTag(t).trim()).filter(Boolean))] : []
  if (list.length === 0) return { message: 'Type the new name first.' }
  if (list.some(t => t.includes('"'))) return { message: 'Type the name without quotation marks ("). FlickrFetch adds them when it copies the name, if Flickr needs them.' }
  if (list.some(t => t.length > RENAME_NAME_MAX)) return { message: `That name is too long. Keep it to ${RENAME_NAME_MAX} characters or fewer.` }
  if (list.some(t => !cleanTag(t))) return { message: 'Flickr can’t use that as a tag. Type a name with at least one letter or number.' }
  if (list.some(t => t.includes(':') && t.includes('='))) return { message: 'Flickr treats a name with both a colon and an equals sign as a special kind of tag. Leave one of them out.' }
  return { names: list }
}

/** The new name that is the old tag typed another way (New York for new york), or null when every name is a different tag. With one, the tag itself never
 *  goes away, so an update looks at how it's typed instead. name: the old tag as Flickr writes it. */
export const sameTagName = (names: readonly string[], name: string): string | null => names.find(n => flickrForm(n) === name) ?? null

/** The Health Check lists whose rows have Edit on Flickr…. The others don't, because one change to the whole tag can't make their fix safely: a character
 *  Flickr's page can't handle (pairs, lookalike), a fix that keeps the old tag (notwin, noaccent), a tag Flickr takes for a different right one (possessive:
 *  Cliff's and Cliffs), several tags at once (broken), or a tag to add (missing, placetag). */
const ON_FLICKR: ReadonlySet<AuditCategory> = new Set<AuditCategory>(['glued', 'several', 'runon', 'typo', 'junk', 'sentence', 'spelling', 'twocaps', 'plural', 'variant', 'generic', 'numbers', 'filename', 'usedonce'])
export const offersFlickr = (category: AuditCategory): boolean => ON_FLICKR.has(category)
