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
  const photos = await window.flickrAPI.getPhotoCards(await window.flickrAPI.getAuditPhotoIds(tag, 'junk'))
  return { photos, name: `Spelled ${oddSpelled(odd)}` }
}
