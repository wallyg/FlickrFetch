import { fixTags } from '../../shared/tagEdit'
import { oddSpelled } from '../../shared/oddTags'
import type { AlbumFitPhoto, AuditCategory, AuditOdd } from '../../shared/types'
import type { EditTagStart } from '../components/EditTagCard'

// What a tag finding's buttons need, shared by the Health Check rows and the Plan box

/** What Edit tag… opens with: this tag to replace, the fix in the box (as edited) in its place; a fix of nothing opens on Delete (#312). */
export function editStart(f: { tag: string; display: string; category: AuditCategory; odd?: AuditOdd }, fix: string): EditTagStart {
  const to = fixTags(fix, f.category)
  const typed = f.odd ? { typed: { tag: f.tag, spelled: oddSpelled(f.odd), counted: f.odd.unread === 0 } } : {}
  return to.length === 0 ? { from: [f.display], deleting: true, ...typed } : { from: [f.display], to, ...typed }
}

/** An oddly typed tag whose photos have all been read, with at least one typed that way (#338). */
export const counted = (odd?: AuditOdd): odd is AuditOdd => !!odd && odd.unread === 0 && odd.found > 0

/** Only the photos spelled the odd way, for the viewer. */
export async function typedPhotos(tag: string, odd: AuditOdd): Promise<{ photos: AlbumFitPhoto[]; name: string }> {
  const photos = await allPhotoCards(await window.flickrAPI.getAuditPhotoIds(tag, 'junk'))
  return { photos, name: `Spelled ${oddSpelled(odd)}` }
}
export const CARD_PAGE = 400   // photoCards' cap in the main process

/** Cards for every id: the card list returns at most CARD_PAGE a time, so a longer list is read in parts (#339) */
export async function allPhotoCards(ids: readonly string[]): Promise<AlbumFitPhoto[]> {
  const photos: AlbumFitPhoto[] = []
  for (let i = 0; i < ids.length; i += CARD_PAGE) photos.push(...await window.flickrAPI.getPhotoCards(ids.slice(i, i + CARD_PAGE)))
  return photos
}

/** The finding after the one Edit tag was opened from (#408): the row below it, or, once the list has been read again without it, the row now in
 * its place. Rows that cannot be edited are passed over. */
export function nextAfter<T>(rows: readonly T[], keyOf: (r: T) => string, from: { key: string; at: number }, canEdit: (r: T) => boolean): { row: T; at: number } | null {
  const was = rows.findIndex(r => keyOf(r) === from.key)
  for (let i = was >= 0 ? was + 1 : Math.max(0, from.at); i < rows.length; i++) if (keyOf(rows[i]) !== from.key && canEdit(rows[i])) return { row: rows[i], at: i }
  return null
}
