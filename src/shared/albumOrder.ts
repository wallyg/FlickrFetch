import { countOf } from './counts'
import { searchFold } from './straighten'

// Sorting and searching a list of albums (3.49, #468, #822): the same on Albums and inside a collection. It changes only the list on screen, never
// the order on Flickr.

export type AlbumSort = 'flickr' | 'title' | 'title-desc' | 'most' | 'fewest' | 'newest'
/** needs: what the list must hold for this order; an order that can't be worked out is turned off rather than wrong */
export const ALBUM_SORTS: { id: AlbumSort; label: string; needs?: 'count' | 'created' }[] = [
  { id: 'flickr', label: 'Order on Flickr' },
  { id: 'title', label: 'Title A to Z' },
  { id: 'title-desc', label: 'Title Z to A' },
  { id: 'most', label: 'Most photos', needs: 'count' },
  { id: 'fewest', label: 'Fewest photos', needs: 'count' },
  { id: 'newest', label: 'Newest', needs: 'created' }
]
export const isAlbumSort = (v: unknown): v is AlbumSort => ALBUM_SORTS.some(s => s.id === v)

export interface ListedAlbum { id: string; title: string; photoCount?: number; videoCount?: number; created?: number }

const byTitle = new Intl.Collator('en', { sensitivity: 'base', numeric: true })   // accents don't matter, and "Route 2" comes before "Route 10"
const items = (a: ListedAlbum): number => (a.photoCount ?? 0) + (a.videoCount ?? 0)

/** Albums that tie keep the order they have on Flickr. */
export function sortAlbums<T extends ListedAlbum>(albums: T[], sort: AlbumSort): T[] {
  if (sort === 'flickr') return albums
  const by: Record<Exclude<AlbumSort, 'flickr'>, (a: T, b: T) => number> = {
    title: (a, b) => byTitle.compare(a.title, b.title),
    'title-desc': (a, b) => byTitle.compare(b.title, a.title),
    most: (a, b) => items(b) - items(a),
    fewest: (a, b) => items(a) - items(b),
    newest: (a, b) => (b.created ?? 0) - (a.created ?? 0)   // the date the album was made; one without a date goes last
  }
  return [...albums].sort(by[sort])
}

/** Whether this list holds what an order needs: the counts and dates come with the album list, which can fail while the collections themselves load. */
export const canSort = (albums: ListedAlbum[], needs?: 'count' | 'created'): boolean =>
  !needs || albums.some(a => (needs === 'count' ? a.photoCount !== undefined : a.created !== undefined))

export type NameSearchOp = 'contains' | 'starts' | 'ends' | 'exact'
/** Names that match, ignoring capitals, accents and curly marks, as every other search in the app does. */
export function matchNames<T extends { title: string }>(list: T[], query: string, op: NameSearchOp): T[] {
  const q = searchFold(query.trim())
  if (!q) return list
  return list.filter(a => {
    const t = searchFold(a.title.trim())
    return op === 'starts' ? t.startsWith(q) : op === 'ends' ? t.endsWith(q) : op === 'exact' ? t === q : t.includes(q)
  })
}

/** "12 photos · 2 videos", as an album's card says it. */
export const albumItems = (a: { photoCount?: number; videoCount?: number }): string =>
  [countOf(a.photoCount ?? 0, 'photo'), a.videoCount ? countOf(a.videoCount, 'video') : ''].filter(Boolean).join(' · ')
