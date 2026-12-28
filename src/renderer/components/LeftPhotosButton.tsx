import React, { useState } from 'react'
import PhotoPeek from './PhotoPeek'
import BatchEditButton from './BatchEditButton'
import { doThisBtn, quietBtn } from '../ui/kit'
import { photosWord } from '../../shared/tagEdit'
import type { LineKind } from '../../shared/editLine'
import type { AlbumFitPhoto } from '../../shared/types'

// Ways to the photos an edit left alone or couldn't save (#732): here first, where you can go through them one by one, then Flickr's organizer. The main
// process finds them in its own record (Vera, 3.45 rule 38), and each one says above it why it's in the list.

export default function LeftPhotosButton({ kind, id, back = false, count }: { kind: LineKind; id: number; back?: boolean; count: number }): React.JSX.Element {
  const [open, setOpen] = useState<{ photos: AlbumFitPhoto[]; why: Map<string, string> } | null>(null)
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const what = count === 1 ? 'the photo' : `the ${photosWord(count)}`
  const look = async (): Promise<void> => {
    if (busy) return
    setBusy(true); setNote('')
    try {
      const r = await window.flickrAPI.getLeftPhotos(kind, id, back), photos = r.photos.length ? await window.flickrAPI.getPhotoCards(r.photos.map(p => p.id)) : []
      if (r.gone) setNote(`${r.gone === 1 ? '1 is' : `${r.gone.toLocaleString('en-US')} are`} no longer in your library.`)
      if (photos.length) setOpen({ photos, why: new Map(r.photos.map(p => [p.id, p.why])) })
      else if (!r.gone) setNote('Couldn’t find these photos in your library. Try again after the next library update.')
    } catch { setNote('Couldn’t open them. Try again.') } finally { setBusy(false) }
  }
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <button style={{ ...doThisBtn, opacity: busy ? 0.5 : 1 }} aria-disabled={busy || undefined} onClick={() => void look()}>Open {what} in FlickrFetch</button>
      <BatchEditButton label={`Open ${count === 1 ? 'it' : 'them'} in Flickr’s organizer`} style={quietBtn} getIds={async () => (await window.flickrAPI.getLeftPhotos(kind, id, back)).photos.map(p => p.id)} />
      {note && <span role="status">{note}</span>}
      {open && <PhotoPeek photos={open.photos} start={0} sourceName="Photos left alone" nameOf={p => open.why.get(p.photoId)} onClose={() => setOpen(null)} />}
    </div>
  )
}
