import { dialog } from 'electron'
import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb } from './database'
import { webSignInState, openWebSignIn } from './flickrWeb'
import type { DownloadSize } from '../shared/types'

// Warn before downloading originals while signed out of flickr.com (#421). Flickr sends the original of a friends, family or private photo
// only to someone signed in to flickr.com; signed out, those come down at 1024 pixels. So before a download of your own photos at Original
// size starts, if it could include a non-public photo and this computer is signed out, a box offers Sign in…, Download anyway or Cancel.
// Public-only downloads, other sizes, and the times Flickr can't be asked (offline) start without the box. Other people's photos never ask: they are
// saved at the largest size Flickr's API gives, which needs no flickr.com sign-in (3.50).

const PUBLIC = 0   // photo_meta.privacy: 0 public, 1 friends, 2 family, 3 friends and family, 4 private

/** True when any of these photos is not public, or is not in the library list (so its privacy is not known). */
export function photosMayHavePrivate(db: Database.Database | null, ids: readonly string[]): boolean {
  const unique = [...new Set(ids)]   // (the count below is of library rows, one per photo)
  if (unique.length === 0) return false
  if (!db) return true
  const ask = db.prepare(`SELECT COUNT(*) AS n FROM photo_meta WHERE privacy = ${PUBLIC} AND photo_id IN (SELECT value FROM json_each(?))`)
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500)
    const { n } = ask.get(JSON.stringify(chunk)) as { n: number }
    if (n < chunk.length) return true
  }
  return false
}

/** True when the library list has one of these photos and it is not public. Photos that aren't in it are other people's. */
export function listedPrivate(db: Database.Database | null, ids: readonly string[]): boolean {
  if (!db || ids.length === 0) return false
  return !!db.prepare(`SELECT 1 FROM photo_meta WHERE privacy <> ${PUBLIC} AND photo_id IN (SELECT value FROM json_each(?)) LIMIT 1`).get(JSON.stringify([...new Set(ids)]))
}

/** True when an album could hold a non-public photo: one is in it, or the album's photos are not in the library list yet. */
export function albumMayHavePrivate(db: Database.Database | null, albumId: string): boolean {
  if (!db) return true
  const row = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN m.privacy = ${PUBLIC} THEN 1 ELSE 0 END) AS open
    FROM album_photo a LEFT JOIN photo_meta m ON m.photo_id = a.photo_id WHERE a.album_id = ?`).get(albumId) as { total: number; open: number | null }
  return row.total === 0 || (row.open ?? 0) < row.total
}

/** True when the library list has a non-public photo (or has no photos listed yet). */
export function libraryMayHavePrivate(db: Database.Database | null): boolean {
  if (!db) return true
  const row = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN privacy = ${PUBLIC} THEN 1 ELSE 0 END) AS open FROM photo_meta`).get() as { total: number; open: number | null }
  return row.total === 0 || (row.open ?? 0) < row.total
}

export type Scope =
  | { kind: 'photos'; ids: readonly string[] }
  | { kind: 'album'; albumId: string; privacyFilter?: string; mediaType?: 'photo' | 'video' }
  | { kind: 'albums'; albumIds: readonly string[] }
  | { kind: 'photostream'; privacyFilter?: string }
  | { kind: 'known'; mayHavePrivate: boolean }   // a single photo whose privacy was just asked of Flickr
  | { kind: 'discover'; ids: readonly string[] } // photos picked in Discover: only your own among them can come down smaller
  | { kind: 'unknown' }                          // photos whose privacy the list does not say

/** Whether the library list knows who can see each photo. A list made before 3.5 and never rebuilt has no privacy saved, and every photo in it
 *  reads as public (#433), so it can't promise a download is public only. */
export function privacySaved(db: Database.Database | null): boolean {
  if (!db) return false
  try { return (db.prepare("SELECT value FROM tag_index_meta WHERE key = 'has_catalog_v2'").get() as { value: string } | undefined)?.value === '1' } catch { return false }
}

/** Whether a download of this scope could include a non-public photo. */
export function scopeMayHavePrivate(db: Database.Database | null, scope: Scope): boolean {
  if (scope.kind === 'discover') return listedPrivate(db, scope.ids)
  if (scope.kind !== 'known' && scope.kind !== 'unknown' && !privacySaved(db)) return true   // privacy never saved: assume it might (#433)
  switch (scope.kind) {
    case 'photos': return photosMayHavePrivate(db, scope.ids)
    case 'album':
      if (scope.mediaType === 'video' || scope.privacyFilter === 'public') return false
      return scope.privacyFilter && scope.privacyFilter !== 'all' ? true : albumMayHavePrivate(db, scope.albumId)
    case 'albums': return scope.albumIds.some(id => albumMayHavePrivate(db, id))
    case 'known': return scope.mayHavePrivate
    case 'unknown': return true
    case 'photostream':
      if (scope.privacyFilter === 'public') return false
      return scope.privacyFilter && scope.privacyFilter !== 'all' ? true : libraryMayHavePrivate(db)
  }
}

export const WARNING = {
  message: 'You\'re not signed in to flickr.com',
  detail: 'Friends, family and private photos in this download will come down at 1024 pixels, not at their original size. Sign in once and they come down at full size.',
  buttons: ['Sign in…', 'Download anyway', 'Cancel'],
}

/** Asks before a download of your own photos at Original size while signed out. True = go ahead with the download. */
export async function okToDownloadOriginals(win: BrowserWindow | null, size: DownloadSize, scope: Scope): Promise<boolean> {
  if (size !== 'original') return true
  if (!scopeMayHavePrivate(getDb(), scope)) return true
  if ((await webSignInState()) !== 'no') return true
  for (;;) {
    const box = { type: 'warning' as const, message: WARNING.message, detail: WARNING.detail, buttons: WARNING.buttons, defaultId: 0, cancelId: 2, noLink: true }
    const { response } = win ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box)
    if (response === 1) return true
    if (response !== 0) return false
    if (await openWebSignIn(win)) return true   // signed in: download at full size. Window closed without signing in: ask again
  }
}
