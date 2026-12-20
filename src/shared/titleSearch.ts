// Photo search by title (3.37, #610): one list of choices for every photo screen, and one way of matching.
// Title choices look at the title only, never at tags (tags have their own box). "Title or description" adds the description.
// Matching folds curly marks and accents (d'Orsay finds d’Orsay, Dali finds Dalí), as Health Check's filters do (3.36).

import { searchFold } from './straighten'
import type { PhotoSearchParams, SearchOperator } from './types'

export interface SearchChoice {
  value: SearchOperator
  label: string        // the menu line, and the start of the chip
  placeholder: string  // inside the box
  name: string         // the box's screen-reader name
}

export const SEARCH_CHOICES: readonly SearchChoice[] = [
  { value: 'contains', label: 'Title contains', placeholder: 'Search titles…', name: 'Search titles' },
  { value: 'starts', label: 'Title starts with', placeholder: 'Search titles…', name: 'Search titles' },
  { value: 'ends', label: 'Title ends with', placeholder: 'Search titles…', name: 'Search titles' },
  { value: 'exact', label: 'Title is exactly', placeholder: 'Search titles…', name: 'Search titles' },
  { value: 'desc', label: 'Title or description', placeholder: 'Search titles and descriptions…', name: 'Search titles and descriptions' },
]

export function searchChoice(op: SearchOperator | undefined): SearchChoice {
  return SEARCH_CHOICES.find(c => c.value === op) ?? SEARCH_CHOICES[0]
}

/** The chip under the toolbar for a title search: "Title contains: sunset". */
export function searchChip(op: SearchOperator | undefined, query: string): string {
  return `${searchChoice(op).label}: ${query.trim()}`
}

const fold = (s: string): string => searchFold(s).replace(/\s+/g, ' ').trim()

/** A matcher for one search: Title contains (and Title or description) want every word somewhere; the others compare the whole title. */
export function titleMatcher(op: SearchOperator | undefined, query: string): (title: string, description?: string) => boolean {
  const q = fold(query)
  if (!q) return () => true
  const words = q.split(' ')
  const hasWords = (text: string): boolean => words.every(w => text.includes(w))
  switch (op ?? 'contains') {
    case 'starts': return t => fold(t).startsWith(q)
    case 'ends': return t => fold(t).endsWith(q)
    case 'exact': return t => fold(t) === q
    case 'desc': return (t, d) => hasWords(fold(t) + ' ' + fold((d ?? '').replace(/<[^>]*>/g, ' ')))   // a word may be in either; a link's code isn't searched (Vera, 3.37)
    default: return t => hasWords(fold(t))
  }
}

/** True for a search that Flickr can't answer by itself, so the title (and description) are checked here. Every title choice is: Flickr's text search
 *  also matches tags and descriptions. */
export const checksTitles = (query: string | undefined): boolean => !!query?.trim()

export interface SearchAnswer { fromLibrary?: boolean; checked?: number; capped?: boolean; needsRebuild?: boolean; libraryAt?: number | null }

// A library search more than an hour old says so: photos added or retitled on Flickr since the last update aren't in it yet (3.37 code review)
function libraryAge(answer: SearchAnswer, long = false, now: number = Date.now()): string {
  if (!answer.fromLibrary || !answer.libraryAt) return ''
  const mins = Math.round((now - answer.libraryAt) / 60000)
  if (mins < 60) return ''
  const hours = Math.round(mins / 60), days = Math.round(hours / 24)
  if (hours < 24) return long ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ago` : `${hours} h ago`
  return `${days.toLocaleString('en-US')} ${days === 1 ? 'day' : 'days'} ago`
}
// Paige's 3.37 cold read: what the search missed, then how to update
const OLD_LIST = (age: string): string => ` This search used your library list from ${age}, so it misses photos added or retitled on Flickr since then. To update your library list, go to Health Check, press the Library button at the top, then choose Update now.`
// Said only where it matters: a search that stopped early because the library list was built before 3.37 (Paige 3.37 cold read: the button's label
// changes, so it's named by what it is)
const REBUILD_HINT = ' To search every description instead, rebuild your library list once: press the Library button at the top of Health Check, then choose Rebuild from scratch. Nothing on Flickr changes.'

const n = (x: number): string => x.toLocaleString('en-US')
const photos = (x: number): string => `${n(x)} ${x === 1 ? 'photo' : 'photos'}`

// What a capped search looked for in each photo it checked
function wanted(op: SearchOperator | undefined): string {
  switch (op ?? 'contains') {
    case 'desc': return 'has all your words in its title or description'
    case 'starts': return 'has a title that starts with your words'
    case 'ends': return 'has a title that ends with your words'
    case 'exact': return 'has exactly your words as its title'
    default: return 'has all your words in its title'
  }
}

/** The count line under the toolbar for a title search. A search that stopped before the end of Flickr's results says how far it got. */
export function searchCountLine(search: PhotoSearchParams, total: number, loaded: number, answer: SearchAnswer): string {
  const q = (search.query ?? '').trim()
  if (answer.capped) return `${n(total)} found. FlickrFetch checked the first ${photos(answer.checked ?? 0)} that mention “${q}” anywhere on Flickr, so more may be after these. Add another word, so there are fewer photos to check.${answer.needsRebuild ? REBUILD_HINT : ''}`
  const age = libraryAge(answer)
  return `${photos(total)} found${loaded < total ? ` · ${n(loaded)} loaded · Load more at the bottom` : ''}${age ? ` · from your library list, updated ${age}` : ''}`
}

/** The empty screen when a search finds nothing: says what was searched and what to try. */
export function searchEmptyText(search: PhotoSearchParams, answer: SearchAnswer): { title: string; body: string } {
  const q = (search.query ?? '').trim()
  if (q && answer.capped) return {
    title: `No match in the first ${photos(answer.checked ?? 0)}`,
    body: `FlickrFetch checked the first ${photos(answer.checked ?? 0)} that mention “${q}” anywhere on Flickr, and none ${wanted(search.operator)}. More may be after these. Add another word, so there are fewer photos to check.${answer.needsRebuild ? REBUILD_HINT : ''}`,
  }
  const title = 'No photos match your search'
  const menu = 'in the menu beside the search box'
  if (q) {
    const age = libraryAge(answer, true)
    const old = age ? OLD_LIST(age) : ''
    switch (search.operator ?? 'contains') {
      case 'desc': return { title, body: `No photo has “${q}” in its title or description. Try different words, or remove a filter.${old}` }
      case 'starts': return { title, body: `No title starts with “${q}”. Choose Title contains ${menu}, or remove a filter.${old}` }
      case 'ends': return { title, body: `No title ends with “${q}”. Choose Title contains ${menu}, or remove a filter.${old}` }
      case 'exact': return { title, body: `No title is exactly “${q}”. Choose Title contains ${menu}, or remove a filter.${old}` }
      default: return { title, body: `No photo has “${q}” in its title. To search more widely, choose Title or description ${menu}, or remove a filter.${old}` }
    }
  }
  if (search.tagQuery) {
    const tags = search.tagQuery.split(',').map(t => t.trim()).filter(Boolean)
    if (tags.length === 1) return { title, body: `No photo has the tag ${tags[0]}. Check the spelling, or remove a filter.` }
    return search.tagMode === 'all'
      ? { title, body: 'No photo has all of these tags. Choose Any of these tags at the front of the Tags box, or remove a tag.' }
      : { title, body: 'No photo has any of these tags. Check the spelling, or remove a filter.' }
  }
  return { title, body: 'Try different words, or remove a filter.' }
}
