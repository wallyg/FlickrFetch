import { ipcMain } from 'electron'
import { getDb, dbGeneration } from './database'
import { leavesOut, libraryMatches } from './librarySearch'
import { searchReadiness } from './tagIndex'
import { logError } from './logSafe'
import { LICENSE_FILTER_IDS } from '../shared/licenses'
import type { FrozenPick, MatchCount, MatchList, PhotoSearchParams, PickFilters, PickItem } from '../shared/types'

// Select all, for every photo a search and its filters find, shown or not (#622, 3.47). The window sends the search and the filters; the list is worked out here,
// from the library list only, and kept here under a number. To act on it the window sends that number, the photos unticked since, the ones added by hand
// and the number on the button. Anything that doesn't add up starts nothing (Vera, 3.43 rules 1–6 and 3.46 rules 14–18). A library update never adds to a
// list already made, and a list ends with the account it was made for.

const KEPT = 5
const lists = new Map<number, { opened: number; ids: string[]; has: Set<string> }>()
let lastList = 0

const ID = /^\d{1,20}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const text = (v: unknown, max: number): boolean => v === undefined || (typeof v === 'string' && v.length <= max)
const one = (v: unknown, ...of: unknown[]): boolean => of.includes(v)
const only = (o: object, ...keys: string[]): boolean => Object.keys(o).every(k => keys.includes(k))

/** The search and filters, checked. Null when one isn't known: an odd filter is never read as "no filter", nor is nothing at all. */
export function pickAsk(search: unknown, filters: unknown): { search: PhotoSearchParams; filters: PickFilters } | null {
  if (!search || typeof search !== 'object' || !filters || typeof filters !== 'object') return null
  const s = search as Record<string, unknown>, f = filters as Record<string, unknown>
  if (!only(s, 'query', 'operator', 'tagQuery', 'tagMode', 'dateField', 'dateMin', 'dateMax', 'needLicense') || !only(f, 'media', 'privacy', 'downloaded', 'license')) return null
  if (!text(s.query, 500) || !text(s.tagQuery, 2000) || !one(s.operator, undefined, 'contains', 'starts', 'ends', 'exact', 'desc') || !one(s.tagMode, undefined, 'any', 'all')) return null
  if (!one(s.dateField, undefined, 'taken', 'posted') || ![s.dateMin, s.dateMax].every(d => d === undefined || d === '' || (typeof d === 'string' && DAY.test(d)))) return null
  if ((s.dateMin || s.dateMax) && !s.dateField) return null
  if (leavesOut(s.tagQuery as string | undefined)) return null   // "-harbor": the list would take the opposite photos
  if (!one(f.media, 'all', 'photo', 'video') || !one(f.privacy, 'all', 'public', 'friends', 'family', 'friendsFamily', 'private') || !one(f.downloaded, 'all', 'downloaded', 'not-downloaded') || typeof f.license !== 'string' || !Object.hasOwn(LICENSE_FILTER_IDS, f.license)) return null
  const p = s as PhotoSearchParams, k = f as unknown as PickFilters
  // No search and no filter: there is nothing to select all of (rule 4)
  const some = !!p.query?.trim() || !!p.tagQuery?.split(',').some(t => t.trim()) || !!p.dateMin || !!p.dateMax || k.media !== 'all' || k.privacy !== 'all' || k.downloaded !== 'all' || k.license !== 'all'
  return some ? { search: p, filters: k } : null
}

function find(search: unknown, filters: unknown, sort: unknown): { ok: true; ids: string[] } | { ok: false; no: 'rebuild' | 'list' | 'off' } {
  const ask = pickAsk(search, filters), db = getDb()
  if (!ask) return { ok: false, no: 'off' }
  const ready = db ? searchReadiness(db) : null
  if (!db || !ready?.titles) return { ok: false, no: 'list' }
  if (!ready.descriptions && (ask.filters.license !== 'all' || (ask.search.operator === 'desc' && !!ask.search.query?.trim()))) return { ok: false, no: 'rebuild' }
  // A list made before 3.5 or 3.6 has every photo as public, or as a photo with no upload date
  if ((!ready.privacy && ask.filters.privacy !== 'all') || (!ready.uploads && (ask.filters.media !== 'all' || ask.search.dateField === 'posted'))) return { ok: false, no: 'rebuild' }
  return { ok: true, ids: libraryMatches(db, typeof sort === 'string' ? sort : 'date-posted-desc', ask.search, ask.filters) }
}

export function countMatches(search: unknown, filters: unknown, sort?: unknown): MatchCount {
  const r = find(search, filters, sort)
  return r.ok ? { ok: true, count: r.ids.length } : r
}

/** Makes the list and keeps it as it is now. */
export function makeList(search: unknown, filters: unknown, sort?: unknown): MatchList {
  const r = find(search, filters, sort)
  if (!r.ok) return r
  lists.set(++lastList, { opened: dbGeneration(), ids: r.ids, has: new Set(r.ids) })
  for (const n of lists.keys()) if (lists.size > KEPT || lists.get(n)!.opened !== dbGeneration()) lists.delete(n)
  return { ok: true, list: lastList, ids: r.ids }
}

/** The photos of a pick made with Select all, or null when anything about it doesn't add up. */
export function listedPhotos(v: unknown): string[] | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const { list, without, also, count } = v as Partial<Record<keyof FrozenPick, unknown>>
  const kept = typeof list === 'number' ? lists.get(list) : undefined
  if (!kept || kept.opened !== dbGeneration() || !Array.isArray(without) || !Array.isArray(also)) return null
  if (!without.every(id => typeof id === 'string' && kept.has.has(id)) || !also.every(id => typeof id === 'string' && ID.test(id) && !kept.has.has(id))) return null
  const off = new Set(without as string[]), ids = [...kept.ids.filter(id => !off.has(id)), ...new Set(also as string[])]
  return ids.length > 0 && ids.length === count ? ids : null
}

/** What a download needs of each photo, with its title from the library list: most of a Select all was never loaded in the window (rule 11). */
export function pickItems(v: unknown): PickItem[] | null {
  const ids = listedPhotos(v), db = getDb()
  if (!ids || !db) return null
  const rows = db.prepare('SELECT photo_id AS id, title, media FROM photo_meta WHERE photo_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)) as { id: string; title: string | null; media: string }[]
  const of = new Map(rows.map(r => [r.id, r]))
  return ids.map(id => ({ id, title: of.has(id) ? of.get(id)!.title || 'Untitled' : null, media: of.get(id)?.media === 'video' ? 'video' : 'photo' }))
}

export function registerPickIpc(): void {
  // A fault here must never look like "no photos": it's said in the log, and the window says the matches couldn't be found
  const safe = <T>(work: () => T, no: T): T => { try { return work() } catch (err) { logError('Finding the photos for Select all failed', err); return no } }
  ipcMain.handle('pick:count', (_e, search: unknown, filters: unknown, sort: unknown): MatchCount => safe(() => countMatches(search, filters, sort), { ok: false, no: 'off' } as MatchCount))
  ipcMain.handle('pick:make', (_e, search: unknown, filters: unknown, sort: unknown): MatchList => safe(() => makeList(search, filters, sort), { ok: false, no: 'off' } as MatchList))
  ipcMain.handle('pick:items', (_e, pick: unknown): PickItem[] | null => safe(() => pickItems(pick), null))
}
