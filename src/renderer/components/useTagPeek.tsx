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

/** show(...) opens the viewer; with nothing in the library list it calls fallback (the usual Photostream search). Render peekNode somewhere on the screen. */
export function useTagPeek(): { show: (groups: string[][], mode: TagMode, label: string, fallback: () => void) => void; peekNode: React.ReactNode } {
  const [peek, setPeek] = useState<{ photos: AlbumFitPhoto[]; label: string } | null>(null)
  const show = (groups: string[][], mode: TagMode, label: string, fallback: () => void): void => {
    void libraryPhotoIds(groups, mode).then(ids => ids.length ? window.flickrAPI.getPhotoCards(ids) : [])
      .then(cards => { if (cards.length) setPeek({ photos: cards, label }); else fallback() })
      .catch(() => fallback())
  }
  const peekNode = peek ? createPortal(<PhotoPeek photos={peek.photos} start={0} sourceName={peek.label} onClose={() => setPeek(null)} />, document.body) : null
  return { show, peekNode }
}
