// Title search on your own Photostream, answered from the library list on this Mac (3.37, #610). Flickr's text search also matches tags and
// descriptions and gives title checks only 100 results a page, so a title search there could miss matches or bring tag-only ones. The library list
// has every title (and, after a Rebuild since 3.37, every description and license), so the answer is complete, the count is true and it's instant.
// Tags, dates and the sort are applied here too. Interestingness can't be (Flickr's ranking isn't stored), so that sort still asks Flickr.

import type Database from 'better-sqlite3'
import type { FlickrPhoto, PhotoPage, PhotoSearchParams, PickFilters } from '../shared/types'
import { LICENSE_FILTER_IDS } from '../shared/licenses'
import { onDatabaseChange } from './database'
import { titleMatcher } from '../shared/titleSearch'
import { listNames } from '../shared/tags'

export const LIBRARY_PAGE = 100

interface MetaRow {
  photo_id: string; title: string; thumb_url: string; date_taken: string; privacy: number; media: string
  date_upload: number | null; description: string; license: string | null
}

// The photos with one tag, given as its possible library names (most exact first): the first name with photos, joined with names that differ only
// in capitals or a final sigma (one tag Flickr stored two ways long ago), as the library viewer does (useTagPeek, 3.36)
function tagPhotoIds(db: Database.Database, tag: string): Set<string> {
  const names = listNames(tag)
  const idsOf = db.prepare('SELECT tp.photo_id AS id FROM tag_photo tp JOIN tag_names n ON n.id = tp.tag_id WHERE n.name = ?')
  const sameTagKey = (n: string): string => n.toLowerCase().replace(/ς/g, 'σ')
  for (const n of names) {
    const ids = (idsOf.all(n) as { id: string }[]).map(r => r.id)
    if (!ids.length) continue
    const out = new Set(ids)
    for (const other of names) if (other !== n && sameTagKey(other) === sameTagKey(n)) for (const r of idsOf.all(other) as { id: string }[]) out.add(r.id)
    return out
  }
  return new Set()
}

// 0 public, 1 friends, 2 family, 3 friends and family, 4 private (tagIndex privacyOf)
function privacyFields(code: number): Pick<FlickrPhoto, 'ispublic' | 'isfriend' | 'isfamily'> {
  return { ispublic: code === 0 ? 1 : 0, isfriend: code === 1 || code === 3 ? 1 : 0, isfamily: code === 2 || code === 3 ? 1 : 0 }
}

/** A tag with a minus in front means "without this tag" to Flickr. The library list would find the photos WITH it, so it never answers such a search (Vera, 3.47). */
export const leavesOut = (tagQuery: string | undefined): boolean => (tagQuery ?? '').split(',').some(t => t.trim().startsWith('-'))

/** Whether this search can be answered from the library list. */
export function canSearchLibrary(search: PhotoSearchParams | undefined, sort: string, ready: { titles: boolean; descriptions: boolean }): boolean {
  if (!search?.query?.trim() || !ready.titles || leavesOut(search.tagQuery)) return false
  if (sort.startsWith('interestingness')) return false
  if ((search.operator === 'desc' || search.needLicense) && !ready.descriptions) return false
  return true
}

// The last search's matches, so Load more slices them instead of reading the whole library again (3.37 code review: the read alone took about half a
// second on a 70,000-photo library). Any write to the library (an Update, a saved title) changes total_changes(), so a stale list is never reused.
let lastSearch: { key: string; hits: MetaRow[] } | null = null
onDatabaseChange(() => { lastSearch = null })   // it belongs to the library it was read from: never shown to the next account, or after a restore (Vera, 3.47)
const searchKey = (db: Database.Database, sort: string, search: PhotoSearchParams): string => {
  const changes = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
  return JSON.stringify([sort, search.query, search.operator, search.tagQuery, search.tagMode, search.dateField, search.dateMin, search.dateMax, changes])
}

/** One page of a title search from the library list. */
export function librarySearchPage(db: Database.Database, page: number, sort: string, search: PhotoSearchParams): PhotoPage {
  const key = searchKey(db, sort, search)
  const hits = lastSearch?.key === key ? lastSearch.hits : findHits(db, sort, search)
  lastSearch = { key, hits }
  const pages = Math.max(1, Math.ceil(hits.length / LIBRARY_PAGE))
  const slice = hits.slice((page - 1) * LIBRARY_PAGE, page * LIBRARY_PAGE)
  return {
    photos: slice.map(r => ({
      id: r.photo_id,
      title: r.title || 'Untitled',
      thumbnailUrl: r.thumb_url,
      dateTaken: r.date_taken,
      media: r.media === 'video' ? 'video' : 'photo',
      datePosted: r.date_upload ? String(r.date_upload) : undefined,
      license: r.license ?? undefined,
      ...privacyFields(r.privacy),
    })),
    page, pages, total: hits.length, fromLibrary: true,
  }
}

// The dates of a search and its order, for the page of photos and for Select all alike
function dateRules(search: PhotoSearchParams): { where: string[]; args: (string | number)[] } {
  const where: string[] = []
  const args: (string | number)[] = []
  if (search.dateField === 'taken') {
    if (search.dateMin) { where.push("date_taken >= ?"); args.push(search.dateMin) }
    if (search.dateMax) { where.push("date_taken <= ?"); args.push(search.dateMax + ' 23:59:59') }
  } else if (search.dateField === 'posted') {
    if (search.dateMin) { where.push('date_upload >= ?'); args.push(Math.floor(new Date(search.dateMin + 'T00:00:00').getTime() / 1000)) }
    if (search.dateMax) { where.push('date_upload <= ?'); args.push(Math.floor(new Date(search.dateMax + 'T23:59:59').getTime() / 1000)) }
  }
  return { where, args }
}
const orderOf = (sort: string): string => sort === 'date-taken-asc' ? 'date_taken ASC' : sort === 'date-taken-desc' ? 'date_taken DESC'
  : sort === 'date-posted-asc' ? 'date_upload ASC' : 'date_upload DESC'
const tagsOf = (search: PhotoSearchParams): string[] => (search.tagQuery ?? '').split(',').map(t => t.trim()).filter(Boolean)

function findHits(db: Database.Database, sort: string, search: PhotoSearchParams): MetaRow[] {
  const { where, args } = dateRules(search)
  // The description is read only when the search looks in it
  const rows = db.prepare(`SELECT photo_id, title, thumb_url, date_taken, privacy, media, date_upload, ${search.operator === 'desc' ? 'description' : "'' AS description"}, license FROM photo_meta
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderOf(sort)}, CAST(photo_id AS INTEGER) DESC`).all(...args) as MetaRow[]

  const matches = titleMatcher(search.operator, search.query ?? '')
  let hits = rows.filter(r => matches(r.title, r.description))
  const tags = tagsOf(search)
  if (tags.length) {
    const perTag = tags.map(t => tagPhotoIds(db, t))
    hits = hits.filter(r => search.tagMode === 'all' ? perTag.every(s => s.has(r.photo_id)) : perTag.some(s => s.has(r.photo_id)))
  }
  return hits.map(r => ({ ...r, description: '' }))   // the match list keeps no descriptions
}

/** Every photo a search and its filters find in the library list, in the order shown, for Select all (#622). The same rules as the page of photos above and
 *  the grid's own filters. Only photos the list knows whole, so an edit can reach each one. */
export function libraryMatches(db: Database.Database, sort: string, search: PhotoSearchParams, f: PickFilters): string[] {
  const { where, args } = dateRules(search), tags = tagsOf(search), title = !!search.query?.trim()
  where.push('EXISTS (SELECT 1 FROM tag_indexed_photo t WHERE t.photo_id = m.photo_id)')
  if (f.media !== 'all') { where.push(f.media === 'video' ? "media = 'video'" : "media <> 'video'") }
  if (f.privacy !== 'all') { where.push('privacy = ?'); args.push(['public', 'friends', 'family', 'friendsFamily', 'private'].indexOf(f.privacy)) }
  if (f.license !== 'all') { const ids = LICENSE_FILTER_IDS[f.license]; where.push(`license IN (${ids.map(() => '?').join(',')})`); args.push(...ids) }
  if (f.downloaded !== 'all') where.push(`${f.downloaded === 'downloaded' ? '' : 'NOT '}EXISTS (SELECT 1 FROM photo_download_record d WHERE d.photo_id = m.photo_id)`)
  if (tags.length) {
    const perTag = tags.map(t => tagPhotoIds(db, t))
    const ids = search.tagMode === 'all' ? [...perTag[0]].filter(id => perTag.every(s => s.has(id))) : [...new Set(perTag.flatMap(s => [...s]))]
    where.push('photo_id IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(ids))
  }
  // A title search just shown on screen has its matches in memory: they're only narrowed, so no title is read twice
  const known = title && lastSearch?.key === searchKey(db, sort, search) ? new Set(lastSearch.hits.map(h => h.photo_id)) : null
  const desc = search.operator === 'desc'
  const rows = db.prepare(`SELECT photo_id AS id${title && !known ? `, title, ${desc ? 'description' : "''"} AS description` : ''} FROM photo_meta m WHERE ${where.join(' AND ')}
    ORDER BY ${orderOf(sort)}, CAST(photo_id AS INTEGER) DESC`).all(...args) as { id: string; title: string; description: string }[]
  const matches = titleMatcher(search.operator, search.query ?? '')
  return rows.filter(r => !title || (known ? known.has(r.id) : matches(r.title, r.description))).map(r => r.id)
}
