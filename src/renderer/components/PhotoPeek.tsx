import React, { useState } from 'react'
import PhotoDetail from './PhotoDetail'
import type { AlbumFitPhoto, FlickrPhoto } from '../../shared/types'

// The in-app photo view for lists that show only a thumbnail strip (the Map's side panel, the suggested photos in Album fit and Tags): the same view
// as the Photostream, over the whole window, with previous and next through the list and "Open on Flickr" inside it. A bare thumbnail never jumps
// out to the browser (#259). It loads its own details from the photo id.
// Its photos are always from your own library, so a tag in it carries the same menu as in the Photostream (#328): the tag's name opens that tag's photos in another view.

// One rule for a tag or date clicked in a viewer (#542, Clara's 3.32 review): the Photostream opens filtered to it, with "‹ Back to the photo".
// A viewer inside a tab (On This Day, Timeline, the Map) stays open there, hidden with its tab, so going back finds it as it was. Any other
// viewer covers the whole window, so it closes itself first, and "‹ Back to the photo" shows the photo again (3.32 code review)
export type DrillRequest = ({ kind: 'tag'; tag: string } | { kind: 'date'; field: 'taken' | 'posted'; day: string }) & { photo: AlbumFitPhoto; stays?: boolean; list?: AlbumFitPhoto[]; at?: number }   // stays: the viewer is still open underneath; list, at: the photos it stepped through and where, so Back to the photo brings them back (3.32 re-check)
export const DRILL_EVENT = 'ff-drill'
// A tag or date clicked on someone else's photo, in their On This Day or Timeline tab: their Photos tab opens filtered to it (3.32 UAT)
export type TheirDrill = { kind: 'tag'; tag: string } | { kind: 'date'; field: 'taken' | 'posted'; day: string }
const drill = (d: DrillRequest): void => { window.dispatchEvent(new CustomEvent<DrillRequest>(DRILL_EVENT, { detail: d })) }

const asFlickrPhoto = (p: AlbumFitPhoto): FlickrPhoto => {
  const base: FlickrPhoto = { id: p.photoId, title: p.title, thumbnailUrl: p.thumbUrl, dateTaken: p.dateTaken ?? '', ...(p.media ? { media: p.media } : {}) }
  if (p.privacy === undefined) return base
  return { ...base, ispublic: p.privacy === 0 ? 1 : 0, isfriend: p.privacy === 1 || p.privacy === 3 ? 1 : 0, isfamily: p.privacy === 2 || p.privacy === 3 ? 1 : 0 }
}

export default function PhotoPeek({ photos, start, sourceName, nameOf, hasMore = false, loadMore, onClose, notMine = false, inPane = false, onTheirDrill }: {
  photos: AlbumFitPhoto[]
  start: number                       // which photo was clicked
  sourceName: string
  nameOf?: (p: AlbumFitPhoto) => string | undefined   // what this one photo is here for, shown in place of the list's name (#732)
  hasMore?: boolean                   // more photos could be loaded at the end of the list (the Map loads a page at a time)
  loadMore?: () => Promise<number>   // how many photos it added; 0 when none could be loaded
  onClose: () => void
  notMine?: boolean                   // someone else's photos (#415): the viewer works as it does in Discover, with no editing, no right-click menu and Discover's download
  inPane?: boolean                    // opened inside a main tab, which hides it along with the tab
  onTheirDrill?: (d: TheirDrill) => void   // someone else's photo: where a tag or date click goes
}): React.JSX.Element | null {
  const [index, setIndex] = useState(start)
  const at = Math.min(index, photos.length - 1)   // never past the end, even if the list is shorter than when it was opened
  const photo = photos[at]
  if (!photo) return null
  const next = async (): Promise<void> => {
    if (at < photos.length - 1) setIndex(at + 1)
    else if (hasMore && loadMore) { if ((await loadMore()) > 0) setIndex(at + 1) }   // a failed or empty load leaves the view where it is
  }
  return (
    <div data-ff-viewer role="dialog" aria-modal="true" aria-label={sourceName} style={{ position: 'fixed', inset: 0, zIndex: 'var(--ff-z-dialog)', background: 'var(--ff-surface)' }}>
      <PhotoDetail
        photo={asFlickrPhoto(photo)} nextPhoto={photos[at + 1] && asFlickrPhoto(photos[at + 1])} index={at} total={photos.length} hasMore={hasMore}
        canGoPrev={at > 0} canGoNext={at < photos.length - 1 || hasMore}
        onPrev={() => setIndex(Math.max(0, at - 1))} onNext={() => void next()} onClose={onClose} sourceName={sourceName} reason={nameOf?.(photo)}
        discoverMode={notMine}
        onTagClick={notMine ? (onTheirDrill ? tag => onTheirDrill({ kind: 'tag', tag }) : undefined) : tag => { if (!inPane) onClose(); drill({ kind: 'tag', tag, photo, stays: inPane, list: photos, at }) }}
        onDateClick={notMine ? (onTheirDrill ? (field, day) => onTheirDrill({ kind: 'date', field, day }) : undefined) : (field, day) => { if (!inPane) onClose(); drill({ kind: 'date', field, day, photo, stays: inPane, list: photos, at }) }}
      />
    </div>
  )
}
