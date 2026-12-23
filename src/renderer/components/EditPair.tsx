import React from 'react'
import Icon from '../ui/Icon'
import { quietBtn, doThisBtn } from '../ui/kit'
import { counted } from '../ui/tagFinding'
import { fixTags, staysOnPhotos, respellNeeded, RESPELL_MAX_PHOTOS } from '../../shared/tagEdit'
import { straightTag } from '../../shared/straighten'
import { oddSpelled } from '../../shared/oddTags'
import { EDIT_HERE, EDIT_ON_FLICKR } from '../../shared/tagMenu'
import type { AuditCategory, AuditOdd } from '../../shared/types'
import type { FlickrEditStart } from './RenameCard'

// The two ways to fix a tag finding, on every Health Check row and plan line (#660, Clara M4): Edit in FlickrFetch…, then Edit on Flickr…, always in that
// order. The blue outline marks the one to use for this row: FlickrFetch's, unless only the capitals or spacing change on more photos than it can read.

interface Finding { tag: string; display: string; category: AuditCategory; count: number; spellings?: string[]; odd?: AuditOdd; onFlickr?: { ok: boolean; message: string } }

/** Whether the fix in the box is one FlickrFetch refuses: the same tag typed another way, on too many photos to read. A counted row knows its photos, so it never
 *  is, and neither is Keep both, where the tag stays just as every photo has it (the edit's own rule, respellNeeded). */
export function overLimit(f: Finding, box: string): boolean {
  if (f.count <= RESPELL_MAX_PHOTOS || counted(f.odd)) return false
  return fixTags(box, f.category).map(straightTag).some(t => staysOnPhotos([f.display], [t]).length > 0 && respellNeeded(f.spellings ?? [], t))
}
/** Its photos are still being read. Once they are, FlickrFetch changes only the ones typed this way, so the row says to wait instead of pointing to a change
 *  of the whole tag that can't be undone (Clara A, 3.40 final look). */
const stillCounting = (odd?: AuditOdd): odd is AuditOdd => !!odd && odd.unread > 0
/** Said on the row while that's so. '' otherwise. */
export function limitLine(f: Finding, box: string): string {
  if (!overLimit(f, box)) return ''
  if (stillCounting(f.odd)) {
    const all = f.odd.tagCount.toLocaleString('en-US')
    return `FlickrFetch is still finding which of this tag’s ${all} photos are typed “${oddSpelled(f.odd)}”. When it’s done, ${EDIT_HERE} can change just those.${f.onFlickr?.ok ? ` ${EDIT_ON_FLICKR} would change all ${all}.` : ''}`
  }
  const start = `FlickrFetch can change capitals, spacing or punctuation on up to ${RESPELL_MAX_PHOTOS} photos, and this tag is on ${f.count.toLocaleString('en-US')}.`
  return f.onFlickr?.ok ? `${start} Use ${EDIT_ON_FLICKR} instead.` : `${start} Flickr’s page can’t safely change it either. Use Flickr’s organizer, under Open.`
}
/** What the Flickr card opens with: the fix in the box, and which photos the row is about when that's fewer than the tag has (Clara M5). */
export const flickrStart = (f: Finding, box: string): FlickrEditStart => ({ tag: f.display, to: fixTags(box, f.category), ...(counted(f.odd) ? { row: { photos: f.odd.found, spelled: oddSpelled(f.odd) } } : {}) })

export default function EditPair({ f, box, onEdit, onFlickr }: { f: Finding; box: string; onEdit: () => void; onFlickr: () => void }): React.JSX.Element {
  const over = overLimit(f, box), counting = stillCounting(f.odd)
  const why = fixTags(box, f.category).length === 0 ? `Type a new name in the box first. To delete the tag, use ${EDIT_HERE.slice(0, -1)}.` : f.onFlickr?.ok === false ? (over && !counting ? limitLine(f, box) : f.onFlickr.message) : ''
  const off = { opacity: 0.5, cursor: 'default' }
  return (
    <>
      <button style={over ? { ...quietBtn, ...off } : doThisBtn} disabled={over} title={over ? limitLine(f, box) : 'Changes your photos one at a time, about 2 seconds each. You see what will change first, and you can usually undo it.'} onClick={onEdit}>{EDIT_HERE}</button>
      {f.onFlickr && <button style={{ ...(over && !why && !counting ? doThisBtn : quietBtn), ...(why ? off : {}) }} disabled={!!why} onClick={onFlickr}
        title={why || 'Shows you the steps, then opens Flickr’s page in your browser. A change there is for every photo with this tag. You can’t undo it.'}>
        {EDIT_ON_FLICKR} <Icon name="external" /></button>}
    </>
  )
}
