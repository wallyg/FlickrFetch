import type Database from 'better-sqlite3'
import { ADDED, TAKEN_OUT, ensureFixTables } from './fixRecord'
import { ownerNsid } from './owner'
import { countOf } from '../shared/counts'
import { ensureCorrectionTables, SOURCE_PLAN } from './correctionLog'
import { ruleById } from '../shared/cleanupRules'
import type { AuditCategory, PlanDone, PlanDoneItem, PlanReport } from '../shared/types'

// The Done group at the bottom of your plan (3.37, #620). Everything you parked that no longer needs doing waits here, each with why: FlickrFetch saw
// the fix, the photo or album left your library, or the check simply stopped flagging it. Nothing leaves by itself: Clear done empties the group (and
// takes the no-longer-flagged items off the plan), with Undo for a few seconds. Fixes are read from the fix records (health_fix, tag_correction)
// made since the last Clear done; nothing new is stored but that one date.

const GONE = 'no longer in your library'   // fixRecord's word for a photo or album that left
const CLEARED = 'plan_done_cleared_at'
const FIRST_LOOK_DAYS = 7   // before the first Clear done, the group starts with the last week's fixes

export function clearedAt(db: Database.Database, now: number = Date.now()): number {
  ensureFixTables(db)
  const row = db.prepare('SELECT value FROM health_fix_state WHERE key = ?').get(CLEARED) as { value: string } | undefined
  if (row) return Number(row.value)
  const start = now - FIRST_LOOK_DAYS * 86_400_000
  db.prepare('INSERT OR REPLACE INTO health_fix_state (key, value) VALUES (?, ?)').run(CLEARED, String(start))
  return start
}
function setClearedAt(db: Database.Database, at: number): void {
  ensureFixTables(db)
  db.prepare('INSERT OR REPLACE INTO health_fix_state (key, value) VALUES (?, ?)').run(CLEARED, String(at))
}

const cut = (s: string, max = 60): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

// A location fix is recorded with the photo's new position, which must never reach the plan, the checklist or the spreadsheet: those get pasted into
// emails and forums, and the photo may be private (Vera, 3.37 security pass). The words say what happened instead.
const COORDS = /-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+/
export function fixedDetail(check: string, before: string | null, after: string | null): string {
  if (!after) return 'Fixed'
  if (check.startsWith('photos:loc') && (COORDS.test(after) || COORDS.test(before ?? '') || /location/.test(after))) {
    if (/removed/.test(after)) return 'Fixed: location removed'
    return (before ?? '').trim() === '' || /no location/.test(before ?? '') ? 'Fixed: location added' : 'Fixed: location changed'
  }
  if (COORDS.test(after)) return 'Fixed'
  const when = friendlyDate(after)
  return when ? `Date taken changed to ${when}` : `Fixed: ${cut(after)}`   // a date reads as the new date taken, not when you fixed it (Paige, 3.37 cold read)
}

// A date fix is stored as "2016-01-19 16:43:55"; people read "Jan 19, 2016, 4:43 PM" (3.37 UAT)
export function friendlyDate(s: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::\d{2})?)?$/.exec(s.trim())
  if (!m) return null
  const [, y, mo, d, h, mi] = m
  const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0))
  if (Number.isNaN(date.getTime()) || date.getMonth() !== Number(mo) - 1) return null
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  return h === undefined ? day : `${day}, ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
}

/** A planned item the checks no longer flag, as the plan lists it. */
export interface Unflagged { report: PlanReport | 'tags'; check: string; id: string; ids?: string[]; album?: true; title: string; thumbUrl?: string; flickrUrl?: string; category?: AuditCategory; replacement?: string }

/** The Done group: fixes and departures since the last Clear done, then items no longer flagged. Newest first. */
export function doneItems(db: Database.Database, unflagged: Unflagged[], now: number = Date.now()): PlanDoneItem[] {
  const since = clearedAt(db, now)
  ensureCorrectionTables(db)
  const photoMeta = db.prepare('SELECT thumb_url FROM photo_meta WHERE photo_id = ?')
  const thumbOf = (id: string): string => { try { return (photoMeta.get(id) as { thumb_url: string } | undefined)?.thumb_url ?? '' } catch { return '' } }
  // An album's cover and its page on Flickr, as a photo has (#637)
  const albumRow = (id: string): { title: string; thumb_url: string } | undefined => { try { return db.prepare('SELECT title, thumb_url FROM album WHERE id = ?').get(id) as { title: string; thumb_url: string } | undefined } catch { return undefined } }
  const owner = ownerNsid() ?? 'me'
  const items: PlanDoneItem[] = []
  const together = new Map<string, { item: PlanDoneItem; n: number }>()   // photos added to one album, or taken out of one, are one line
  const fixes = db.prepare('SELECT at, check_id, item_key, label, before, after FROM health_fix WHERE planned = 1 AND at > ? ORDER BY at DESC, id DESC').all(since) as
    { at: number; check_id: string; item_key: string; label: string | null; before: string | null; after: string | null }[]
  const seen = new Set<string>()
  for (const f of fixes) {
    const key = `${f.check_id}|${f.item_key}`
    if (seen.has(key)) continue
    seen.add(key)
    const [report] = f.check_id.split(':')
    const fit = f.check_id === 'albums:misfit' || f.check_id === 'albums:missing', ofPhoto = fit && f.item_key.includes('|')   // May be missing was noted album by album before 3.48, and an album that's gone still is
    const albumId = ofPhoto ? f.item_key.split('|')[1] : fit ? f.item_key : report === 'albums' && f.check_id !== 'albums:noAlbum' ? f.item_key : ''
    if (ofPhoto && (f.after === ADDED || f.after === TAKEN_OUT)) {
      const g = `${f.check_id}|${albumId}`, was = together.get(g), n = (was?.n ?? 0) + 1, a = albumRow(albumId)
      const item: PlanDoneItem = was?.item ?? { key: `${g}|photos`, kind: 'fixed', report: 'albums', checkName: ruleById(f.check_id)?.name ?? f.check_id, title: a?.title.trim() || (f.before ?? '').replace(/^(in|suggested for) /, '') || '(no title)', detail: '', at: f.at, album: true, thumbUrl: a?.thumb_url ?? '', flickrUrl: a ? `https://www.flickr.com/photos/${owner}/albums/${albumId}` : '' }
      item.detail = `${countOf(n, 'photo')} ${f.after === ADDED ? 'added' : 'taken out'}`
      if (!was) items.push(item)
      together.set(g, { item, n })
      continue
    }
    const photoId = report === 'photos' || f.check_id === 'albums:noAlbum' ? f.item_key : ofPhoto ? f.item_key.split('|')[0] : ''
    const gone = f.after === GONE
    const cover = albumId && !photoId && !gone ? albumRow(albumId) : undefined
    items.push({
      key, kind: gone ? 'gone' : 'fixed', report: report as PlanReport, checkName: ruleById(f.check_id)?.name ?? f.check_id,
      title: (f.label ?? '').trim() || '(no title)',
      detail: gone ? 'Deleted from Flickr' : fixedDetail(f.check_id, f.before, f.after),
      at: f.at, ...(photoId ? {} : { album: true as const }), thumbUrl: photoId && !gone ? thumbOf(photoId) : cover?.thumb_url ?? '',
      flickrUrl: photoId && !gone ? `https://www.flickr.com/photo.gne?id=${photoId}` : cover ? `https://www.flickr.com/photos/${owner}/albums/${albumId}` : ''
    })
  }
  const tagFixes = db.prepare('SELECT at, check_id, tag_name, display, used FROM tag_correction WHERE source = ? AND at > ? ORDER BY at DESC, id DESC').all(SOURCE_PLAN, since) as
    { at: number; check_id: string; tag_name: string; display: string | null; used: string | null }[]
  for (const t of tagFixes) {
    const key = `tags:${t.check_id}|${t.tag_name}`
    if (seen.has(key)) continue
    seen.add(key)
    const shown = t.display || t.tag_name
    items.push({ key, kind: 'fixed', report: 'tags', checkName: ruleById(`tags:${t.check_id}`)?.name ?? t.check_id, title: shown, detail: t.used ? `Fixed: now “${cut(t.used)}”` : 'Fixed', at: t.at })
  }
  items.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  for (const u of unflagged) {
    if ((u.ids ?? [u.id]).every(id => seen.has(`${u.check}|${id}`))) continue   // already listed as fixed: one line per item (3.37 code review)
    items.push({ key: `${u.check}|${u.id}`, kind: 'unflagged', report: u.report, checkName: ruleById(u.check)?.name ?? u.check, title: u.title.trim() || '(no title)', detail: 'No longer flagged', ...(u.album ? { album: true as const } : {}), thumbUrl: u.thumbUrl, flickrUrl: u.flickrUrl })
  }
  return items
}

export const DONE_SHOWN = 30   // how many the box lists; Clear done clears them all

export function planDone(db: Database.Database, unflagged: Unflagged[], now: number = Date.now()): PlanDone {
  const all = doneItems(db, unflagged, now)
  return { items: all.slice(0, DONE_SHOWN), total: all.length }
}

/** What Clear done changed, so Undo can put it back. */
export interface ClearToken { was: number; unflagged: Unflagged[] }

/** Empties the Done group: fixes before now are no longer listed, and items no longer flagged come off the plan (`unplan` does that). */
export function clearDone(db: Database.Database, unflagged: Unflagged[], unplan: (items: Unflagged[]) => void, now: number = Date.now()): ClearToken {
  const was = clearedAt(db, now)
  unplan(unflagged)
  setClearedAt(db, now)
  return { was, unflagged }
}

/** Undo for Clear done: the earlier date comes back, and so do the plan items that were taken off. */
export function undoClearDone(db: Database.Database, token: ClearToken, replan: (items: Unflagged[]) => void): void {
  setClearedAt(db, token.was)
  replan(token.unflagged)
}
