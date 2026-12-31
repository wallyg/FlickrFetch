import { ipcMain } from 'electron'
import { searchFold } from '../shared/straighten'
import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { albumsDb } from './albumDb'
import { clearFineReason } from './fineReasons'
import { albumNameSlip, albumNameTest, albumNamesFailed, albumNamesKnown, askAboutAlbumNames, slipWhy } from './albumNames'
import { spellingSoon } from './photoHealth'
import { setPlanned, noteHealthFixes } from './fixRecord'
import { fitCounts, fitCsv, fitKinds, fitOpen, fitPhotos, fitQuery, fitSet, fitSetKind, fitStats } from './albumFit'
import { loadSettings } from './settings'
import { ruleState } from '../shared/cleanupRules'
import type { CleanupRuleState } from '../shared/cleanupRules'
import { ownerNsid } from './owner'
import { csvCell, saveCsvFile } from './csv'
import { foldAccents } from '../shared/tags'
import { ALBUM_CONDITIONS } from '../shared/healthChecks'
import type {
  AlbumCondition, AlbumExportQuery, AlbumItem, AlbumLookup, AlbumKindRequest, AlbumListPage, AlbumListQuery, AlbumSetRequest, AlbumSort, AlbumSummary, AlbumBiggest, PlanStatus
} from '../shared/types'

// Album checks (3.7): albums and photos that look wrong, from the local album list the scan keeps. Read-only; nothing here changes Flickr.
//   Photos in no album is a list of photos; every other check is a list of albums.

const NO_ALBUM = 'noAlbum' as const

// The SQL test for each album check, on an album row aliased a
const ALBUM_WHERE: Record<Exclude<AlbumCondition, 'noAlbum' | 'names' | 'misfit' | 'missing'>, string> = {
  empty: 'a.photo_count = 0',
  oneItem: 'a.photo_count = 1',
  noDesc: "trim(a.description) = ''",
  noCollection: 'a.in_collection = 0',
  dupTitle: "lower(trim(a.title)) IN (SELECT lower(trim(title)) FROM album GROUP BY lower(trim(title)) HAVING COUNT(*) > 1)"
}
const albumWhere = (db: Database.Database, c: Exclude<AlbumCondition, 'noAlbum' | 'misfit' | 'missing'>): string => (c === 'names' ? albumNameTest(db) : ALBUM_WHERE[c])
const PHOTO_WHERE = 'p.photo_id NOT IN (SELECT photo_id FROM album_photo)'

const ALBUM_ORDER: Record<AlbumSort, string> = {
  newest: 'a.date_create DESC, a.id DESC',
  oldest: 'a.date_create ASC, a.id ASC',
  title: 'ff_fold(a.title), a.id',
  titleDesc: 'ff_fold(a.title) DESC, a.id DESC'
}
// Photos with no title or no date go last
const PHOTO_ORDER: Record<AlbumSort, string> = {
  newest: 'p.date_taken DESC, p.photo_id DESC',
  oldest: "(p.date_taken = ''), p.date_taken ASC, p.photo_id ASC",
  title: "(p.title = ''), ff_fold(p.title), p.photo_id DESC",
  titleDesc: "(p.title = ''), ff_fold(p.title) DESC, p.photo_id DESC"
}

function hasData(db: Database.Database): boolean {
  return (db.prepare("SELECT value FROM tag_index_meta WHERE key = 'has_albums_37'").get() as { value: string } | undefined)?.value === '1'
}

export function albumSummary(): AlbumSummary {
  const db = albumsDb()
  const none = { total: 0, issue: 0, warning: 0 }
  if (!hasData(db)) return { hasData: false, albums: 0, photos: 0, scannedAt: null, rows: [], groups: { albums: none, photos: none }, issues: [], warnings: [] }
  const one = (sql: string, ...params: string[]): number => (db.prepare(sql).get(...params) as { n: number }).n
  const fits = fitCounts()
  const rows = ALBUM_CONDITIONS.map(condition => {
    if (condition === 'misfit' || condition === 'missing') return { condition, ...fits[condition] }
    if (condition === NO_ALBUM) {
      const base = `FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ? WHERE ${PHOTO_WHERE}`
      return { condition, open: one(`SELECT COUNT(*) AS n ${base} AND s.status IS NULL`, condition), fine: one(`SELECT COUNT(*) AS n ${base} AND s.status = 'fine'`, condition),
        plan: one("SELECT COUNT(*) AS n FROM photo_health_state s JOIN photo_meta p ON p.photo_id = s.photo_id WHERE s.condition = ? AND s.status = 'plan'", condition) }
    }
    const base = `FROM album a LEFT JOIN album_health_state s ON s.album_id = a.id AND s.condition = ? WHERE ${albumWhere(db, condition)}`
    return { condition, open: one(`SELECT COUNT(*) AS n ${base} AND s.status IS NULL`, condition), fine: one(`SELECT COUNT(*) AS n ${base} AND s.status = 'fine'`, condition),
      plan: one("SELECT COUNT(*) AS n FROM album_health_state s JOIN album a ON a.id = s.album_id WHERE s.condition = ? AND s.status = 'plan'", condition) }
  })
  const scanned = (db.prepare("SELECT value FROM tag_index_meta WHERE key = 'albums_scanned_at'").get() as { value: string } | undefined)?.value
  const albums = one('SELECT COUNT(*) AS n FROM album'), photos = one('SELECT COUNT(*) AS n FROM photo_meta')

  // The two groups of checks as shares of their whole: how many albums (or photos) have an Issue, and how many have only a Warning.
  // A thing flagged by several checks counts once, and a check set to Off counts for nothing.
  const rules = loadSettings().cleanupRules
  const stateOf = (c: AlbumCondition): CleanupRuleState => ruleState(rules, `albums:${c}`)
  const split = (parts: { state: CleanupRuleState; ids: Iterable<string> }[]): { issue: number; warning: number } => {
    const issue = new Set<string>(), warn = new Set<string>()
    for (const p of parts) {
      if (p.state === 'on') for (const id of p.ids) issue.add(id)
      else if (p.state === 'optional') for (const id of p.ids) warn.add(id)
    }
    let warning = 0
    for (const id of warn) if (!issue.has(id)) warning++
    return { issue: issue.size, warning }
  }
  const albumIds = (c: Exclude<AlbumCondition, 'noAlbum' | 'misfit' | 'missing'>): string[] =>
    (db.prepare(`SELECT a.id AS id FROM album a LEFT JOIN album_health_state s ON s.album_id = a.id AND s.condition = ? WHERE ${albumWhere(db, c)} AND COALESCE(s.status, '') <> 'fine'`).all(c) as { id: string }[]).map(r => r.id)
  const noAlbumIds = (db.prepare(`SELECT p.photo_id AS id FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ? WHERE ${PHOTO_WHERE} AND COALESCE(s.status, '') <> 'fine'`).all(NO_ALBUM) as { id: string }[]).map(r => r.id)
  const open = fitOpen()
  const ofAlbums = split((['names', 'empty', 'noCollection', 'oneItem', 'noDesc', 'dupTitle'] as const).map(c => ({ state: stateOf(c), ids: albumIds(c) })))
  const ofPhotos = split([
    { state: stateOf('noAlbum'), ids: noAlbumIds }, { state: stateOf('misfit'), ids: open.misfitPhotos }, { state: stateOf('missing'), ids: open.missingPhotos }
  ])
  const biggest = (state: CleanupRuleState): AlbumBiggest[] =>
    open.byAlbum.filter(b => stateOf(b.condition) === state).sort((a, b) => b.photos - a.photos).slice(0, 5)

  return {
    hasData: true, albums, photos, scannedAt: scanned ? Number(scanned) : null, rows,
    groups: { albums: { total: albums, ...ofAlbums }, photos: { total: photos, ...ofPhotos } },
    issues: biggest('on'), warnings: biggest('optional'),
    ...(stateOf('names') === 'off' || albumNamesKnown(db) ? {} : { spelling: albumNamesFailed(db) ? 'unavailable' as const : 'checking' as const })
  }
}

const month = (seconds: number | null): string => (seconds ? new Date(seconds * 1000).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '')
const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

interface PhotoRow { photo_id: string; title: string; thumb_url: string; date_taken: string; status: string | null; unflagged?: number }
interface AlbumRow { id: string; title: string; thumb_url: string; photo_count: number; date_create: number | null; same: number; status: string | null; unflagged?: number }

function query(q: AlbumExportQuery, limit: number, offset: number): AlbumListPage {
  if (q.condition === 'misfit' || q.condition === 'missing') return fitQuery(q, limit, offset)
  const db = albumsDb()
  const owner = ownerNsid()
  const search = (q.search ?? '').trim()
  const like = search ? `%${searchFold(search).replace(/[\\%_]/g, m => '\\' + m)}%` : ''
  const statusSql = q.status === 'fine' ? "s.status = 'fine'" : q.status === 'plan' ? "s.status = 'plan'" : 's.status IS NULL'
  // In plan lists what you parked, whether or not the check still finds it
  const found = (test: string): string => (q.status === 'plan' ? '1 = 1' : test)
  const sort = q.sort ?? 'newest'
  const judged = (test: string): string => (q.status === 'plan' ? `, CASE WHEN ${test} THEN 0 ELSE 1 END AS unflagged` : '')
  const mark = (n: number | undefined): { unflagged?: boolean } => (n ? { unflagged: true } : {})

  if (q.condition === NO_ALBUM) {
    const base = `FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ? WHERE ${found(PHOTO_WHERE)} AND ${statusSql}${search ? " AND ff_fold(p.title) LIKE ? ESCAPE '\\'" : ''}`
    const params: string[] = [q.condition, ...(search ? [like] : [])]
    const total = (db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...params) as { n: number }).n
    const raw = db.prepare(`SELECT p.photo_id, p.title, p.thumb_url, p.date_taken, s.status${judged(PHOTO_WHERE)} ${base} ORDER BY ${PHOTO_ORDER[sort]} LIMIT ? OFFSET ?`).all(...params, limit, offset) as PhotoRow[]
    return {
      total,
      rows: raw.map((r): AlbumItem => ({
        id: r.photo_id, title: r.title, thumbUrl: r.thumb_url, isPhoto: true, why: '', albumId: '', albumUrl: '', kind: '', kindGuessed: false,
        detail: r.date_taken ? `Taken ${r.date_taken.slice(0, 10)}` : 'No date taken',
        flickrUrl: owner ? `https://www.flickr.com/photos/${owner}/${r.photo_id}` : `https://www.flickr.com/photo.gne?id=${r.photo_id}`,
        status: asStatus(r.status), ...mark(r.unflagged)
      }))
    }
  }

  const where = albumWhere(db, q.condition)
  const settled = q.condition !== 'names' || albumNamesKnown(db)   // a name not put to the spell checker yet isn't one that was fixed: it stays a to-do
  const base = `FROM album a LEFT JOIN album_health_state s ON s.album_id = a.id AND s.condition = ? WHERE ${found(where)} AND ${statusSql}${search ? " AND ff_fold(a.title) LIKE ? ESCAPE '\\'" : ''}`
  const params: string[] = [q.condition, ...(search ? [like] : [])]
  const total = (db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...params) as { n: number }).n
  const raw = db.prepare(`SELECT a.id, a.title, a.thumb_url, a.photo_count, a.date_create,
      (SELECT COUNT(*) FROM album b WHERE lower(trim(b.title)) = lower(trim(a.title))) AS same, s.status${judged(where)} ${base} ORDER BY ${ALBUM_ORDER[sort]} LIMIT ? OFFSET ?`).all(...params, limit, offset) as AlbumRow[]
  return {
    total,
    rows: raw.map((r): AlbumItem => {
      const parts = [plural(r.photo_count, 'photo', 'photos')]
      if (r.date_create) parts.push(`created ${month(r.date_create)}`)
      if (q.condition === 'noCollection' && !r.unflagged) parts.push('not in a collection')
      if (q.condition === 'noDesc' && !r.unflagged) parts.push('no description')
      if (q.condition === 'dupTitle' && !r.unflagged) parts.push(`${r.same} albums share this title`)
      const slip = q.condition === 'names' ? albumNameSlip(r.id) : undefined
      return {
        ...(slip ? { why: slipWhy(slip), shouldRead: slip.shouldRead, stray: !!slip.stray } : { why: '' }),
        id: r.id, title: r.title || '(no title)', thumbUrl: r.thumb_url, isPhoto: false, detail: parts.join(' · '), albumId: '', albumUrl: '', kind: '', kindGuessed: false,
        flickrUrl: owner ? `https://www.flickr.com/photos/${owner}/albums/${r.id}` : `https://www.flickr.com/photos/me/albums/${r.id}`,
        status: asStatus(r.status), ...mark(settled ? r.unflagged : 0), album: { id: r.id, title: r.title || '(no title)', photos: r.photo_count }
      }
    })
  }
}

const asStatus = (s: string | null): PlanStatus => (s === 'fine' || s === 'plan' ? s : 'open')

/** Every album (or photo, for Photos in no album) a check finds, less those marked fine: what the fix record watches (#344). */
export function albumFlagged(condition: Exclude<AlbumCondition, 'misfit' | 'missing'>): string[] {
  const db = albumsDb()
  const sql = condition === NO_ALBUM
    ? `SELECT p.photo_id AS id FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ? WHERE ${PHOTO_WHERE} AND COALESCE(s.status, '') <> 'fine'`
    : `SELECT a.id AS id FROM album a LEFT JOIN album_health_state s ON s.album_id = a.id AND s.condition = ? WHERE ${albumWhere(db, condition)} AND COALESCE(s.status, '') <> 'fine'`
  return (db.prepare(sql).all(condition) as { id: string }[]).map(r => r.id)
}

/** Every row of a list, for the plan's checklist and spreadsheet. */
export const albumAll = (q: AlbumExportQuery): AlbumItem[] => query(q, 1_000_000, 0).rows

export function albumList(q: AlbumListQuery): AlbumListPage {
  return query(q, Math.min(Math.max(q.limit, 1), 500), Math.max(q.offset, 0))
}

// Every photo id in a Photos in no album list (not just the page on screen), for the batch editor
export function albumPhotoIds(q: AlbumExportQuery): string[] {
  if (q.condition !== NO_ALBUM) return []
  const db = albumsDb()
  const search = (q.search ?? '').trim()
  const like = search ? `%${searchFold(search).replace(/[\\%_]/g, m => '\\' + m)}%` : ''
  const sql = `SELECT p.photo_id FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = ?
    WHERE ${q.status === 'plan' ? "s.status = 'plan'" : `${PHOTO_WHERE} AND ${q.status === 'fine' ? "s.status = 'fine'" : 's.status IS NULL'}`}${search ? " AND ff_fold(p.title) LIKE ? ESCAPE '\\'" : ''} ORDER BY ${PHOTO_ORDER[q.sort ?? 'newest']}`
  return (db.prepare(sql).all(q.condition, ...(search ? [like] : [])) as { photo_id: string }[]).map(r => r.photo_id)
}

export function albumSet(req: AlbumSetRequest): void {
  if (req.condition === 'misfit' || req.condition === 'missing') { fitSet(req); return }
  const db = albumsDb()
  const table = req.condition === NO_ALBUM ? 'photo_health_state' : 'album_health_state'
  const key = req.condition === NO_ALBUM ? 'photo_id' : 'album_id'
  if (req.status === 'open') {
    db.prepare(`DELETE FROM ${table} WHERE ${key} = ? AND condition = ?`).run(req.id, req.condition)
    clearFineReason(`albums:${req.condition}`, req.id)
  } else {
    db.prepare(`INSERT INTO ${table} (${key}, condition, status, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(${key}, condition) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`).run(req.id, req.condition, req.status, Date.now())
  }
  setPlanned(`albums:${req.condition}`, [req.id], req.status === 'plan')
}

export function albumsCsvRows(q: AlbumExportQuery): string[][] {
  if (q.condition === 'misfit' || q.condition === 'missing') return fitCsv(q).map(r => [r.title || '(no title)', r.album, r.detail, r.why, r.better, r.url].map(csvCell))
  return query(q, 1_000_000, 0).rows.map(r => [csvCell(r.title || '(no title)'), r.shouldRead ? csvCell(`Should be “${r.shouldRead}”. ${r.why}`) : csvCell(r.detail), csvCell(r.flickrUrl)])
}

/** See what's flagged, from an album's own page (#819): the window sends the album's number only, and the name and counts come from the library. */
export function lookUpAlbum(id: unknown): AlbumLookup {
  const db = albumsDb()
  const none: AlbumLookup = { id: '', title: '', known: false, read: hasData(db), misfit: 0, missing: 0 }
  if (typeof id !== 'string' || !/^\d{1,25}$/.test(id)) return none
  const album = db.prepare('SELECT title FROM album WHERE id = ?').get(id) as { title: string } | undefined
  if (!album) return { ...none, id }
  const photos = (c: 'misfit' | 'missing'): number => mine.find(b => b.condition === c)?.photos ?? 0
  const mine = fitOpen().byAlbum.filter(b => b.albumId === id)
  return { id, title: album.title, known: true, read: true, misfit: photos('misfit'), missing: photos('missing') }
}

/** Puts any new words of your album names to the spell checker, unless the check is off. */
async function albumNamesReady(): Promise<void> {
  if (ruleState(loadSettings().cleanupRules, 'albums:names') === 'off') return
  const db = albumsDb()
  if (hasData(db)) await askAboutAlbumNames(db)
}

export function registerAlbumsIpc(getWindow: () => BrowserWindow | null): void {
  // Counts come whole when the spell checker answers soon; if it's slow they are read again once it has (#492)
  const namesSoon = (): Promise<void> => spellingSoon(() => getWindow()?.webContents.send('health:spelling'), undefined, albumNamesReady)
  ipcMain.handle('albums:summary', async () => { await namesSoon(); noteHealthFixes(); return albumSummary() })
  ipcMain.handle('albums:lookUp', (_event, id: unknown) => lookUpAlbum(id))
  ipcMain.handle('albums:list', (_event, q: AlbumListQuery) => albumList(q))
  ipcMain.handle('albums:ids', (_event, q: AlbumExportQuery) => albumPhotoIds(q))
  ipcMain.handle('albums:set', (_event, req: AlbumSetRequest) => albumSet(req))
  ipcMain.handle('albums:fitStats', () => fitStats())
  ipcMain.handle('albums:fitPhotos', (_event, keys: unknown) => (Array.isArray(keys) ? fitPhotos(keys.filter((k): k is string => typeof k === 'string')) : []))
  ipcMain.handle('albums:kinds', () => fitKinds())
  ipcMain.handle('albums:setKind', (_event, req: AlbumKindRequest) => {
    // Only the four kinds, or 'auto' to go back to the app's pick
    if (typeof req?.albumId === 'string' && ['auto', 'date', 'place', 'tag', 'anything'].includes(req.kind)) return fitSetKind(req.albumId, req.kind)
    throw new Error('Not a kind of album')
  })
  ipcMain.handle('albums:saveCsv', (_event, q: AlbumExportQuery) =>
    saveCsvFile(getWindow, `albums-${q.condition}-${q.status}.csv`, q.condition === 'misfit' || q.condition === 'missing' ? ['Title', 'Album', 'Details', 'Why', 'Better fit', 'Flickr page'] : ['Title', 'Details', 'Flickr page'], albumsCsvRows(q)))
}
