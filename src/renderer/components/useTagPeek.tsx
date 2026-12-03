import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import PhotoPeek from './PhotoPeek'
import type { AlbumFitPhoto, TagMode } from '../../shared/types'

// Flickr's own tag search, signed in as you, finds nothing for a tag with a symbol Flickr keeps in it (the ¡ in a garbled "Yaxcabã¡"). So wherever a screen
// would send such a tag to the Photostream, it opens the photos from the library list in the viewer instead (nothing is fetched from Flickr).
// Each tag is given as the names it can have in the library list; photos with any (or, in 'all' mode, every) tag are shown, newest first.

/** The photo ids for a set of tags, each given as its possible library names. */
export async function libraryPhotoIds(groups: string[][], mode: TagMode): Promise<string[]> {
  const perTag = await Promise.all(groups.map(async names => new Set((await Promise.all(names.map(n => window.flickrAPI.getAuditPhotoIds(n)))).flat())))
  if (perTag.length === 0) return []
  const ids = mode === 'all' ? [...perTag[0]].filter(id => perTag.every(s => s.has(id))) : [...new Set(perTag.flatMap(s => [...s]))]
  return ids.sort((a, b) => Number(b) - Number(a))
}

const PAGE = 400   // how many photo cards the main process gives at once (photoCards)

/** show(...) opens the viewer; with nothing in the library list it calls fallback (the usual Photostream search). Render peekNode somewhere on the screen. */
export function useTagPeek(): { show: (groups: string[][], mode: TagMode, label: string, fallback: () => void) => void; peekNode: React.ReactNode } {
  const [peek, setPeek] = useState<{ photos: AlbumFitPhoto[]; ids: string[]; label: string } | null>(null)
  const show = (groups: string[][], mode: TagMode, label: string, fallback: () => void): void => {
    void libraryPhotoIds(groups, mode)
      .then(async ids => ({ ids, cards: ids.length ? await window.flickrAPI.getPhotoCards(ids.slice(0, PAGE)) : [] }))
      .then(({ ids, cards }) => { if (cards.length) setPeek({ photos: cards, ids, label }); else fallback() })
      .catch(() => fallback())
  }
  // A tag on thousands of photos is loaded a page at a time, as you reach the end of what is there
  const loadMore = async (): Promise<number> => {
    if (!peek) return 0
    const cards = await window.flickrAPI.getPhotoCards(peek.ids.slice(peek.photos.length, peek.photos.length + PAGE)).catch(() => [])
    setPeek(p => p && { ...p, photos: [...p.photos, ...cards] })
    return cards.length
  }
  const peekNode = peek ? createPortal(<PhotoPeek photos={peek.photos} start={0} sourceName={peek.label} hasMore={peek.photos.length < peek.ids.length} loadMore={loadMore} onClose={() => setPeek(null)} />, document.body) : null
  return { show, peekNode }
}
