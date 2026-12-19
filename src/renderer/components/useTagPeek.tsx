import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import PhotoPeek from './PhotoPeek'
import type { AlbumFitPhoto, TagMode } from '../../shared/types'

// Flickr's own tag search, signed in as you, finds nothing for a tag with a symbol Flickr keeps in it (the ¡ in a garbled "Yaxcabã¡"). So wherever a screen
// would send such a tag to the Photostream, it opens the photos from the library list in the viewer instead (nothing is fetched from Flickr).
// Each tag is given as the names it can have in the library list; photos with any (or, in 'all' mode, every) tag are shown, newest first.

/** The photo ids for a set of tags, each given as its possible library names, most exact first (listNames). Each tag reads the first name that has
 *  photos, so two tags Flickr keeps apart (a two-piece "Dalí" and a plain "Dali") never share photos (3.36). */
export async function libraryPhotoIds(groups: string[][], mode: TagMode): Promise<string[]> {
  // Names that differ only in capitals or a final sigma are one tag Flickr stored two ways long ago (Ελλάδα beside ελλάδα): their photos are joined
  // (code review 3.36). A separate accent or a symbol makes a different tag, so those never join.
  const sameTagKey = (n: string): string => n.toLowerCase().replace(/ς/g, 'σ')
  const firstWithPhotos = async (names: string[]): Promise<Set<string>> => {
    for (const n of names) {
      const ids = await window.flickrAPI.getAuditPhotoIds(n)
      if (!ids.length) continue
      const out = new Set(ids)
      for (const other of names) if (other !== n && sameTagKey(other) === sameTagKey(n)) for (const id of await window.flickrAPI.getAuditPhotoIds(other)) out.add(id)
      return out
    }
    return new Set()
  }
  const perTag = await Promise.all(groups.map(firstWithPhotos))
  if (perTag.length === 0) return []
  const ids = mode === 'all' ? [...perTag[0]].filter(id => perTag.every(s => s.has(id))) : [...new Set(perTag.flatMap(s => [...s]))]
  return ids.sort((a, b) => Number(b) - Number(a))
}

const PAGE = 400   // how many photo cards the main process gives at once (photoCards)

/** show(...) opens the viewer on a tag's photos, showList(...) on a list of photos at one of them; with nothing in the library list each calls fallback. Render peekNode somewhere on the screen. */
export function useTagPeek(): { show: (groups: string[][], mode: TagMode, label: string, fallback: () => void) => void; showList: (ids: string[], at: number, label: string, fallback: () => void) => void; peekNode: React.ReactNode } {
  const [peek, setPeek] = useState<{ photos: AlbumFitPhoto[]; ids: string[]; start: number; label: string } | null>(null)
  const showList = (all: string[], at: number, label: string, fallback: () => void): void => {
    const ids = all.slice(Math.max(0, at - PAGE / 2))   // a long list opens around the photo asked for
    void window.flickrAPI.getPhotoCards(ids.slice(0, PAGE))
      .then(cards => {
        const start = cards.findIndex(c => c.photoId === all[at])
        if (start < 0) fallback(); else setPeek({ photos: cards, ids, start, label })
      })
      .catch(() => fallback())
  }
  const show = (groups: string[][], mode: TagMode, label: string, fallback: () => void): void => {
    void libraryPhotoIds(groups, mode)
      .then(ids => { if (ids.length) showList(ids, 0, label, fallback); else fallback() })
      .catch(() => fallback())
  }
  // A tag on thousands of photos is loaded a page at a time, as you reach the end of what is there
  const loadMore = async (): Promise<number> => {
    if (!peek) return 0
    const cards = await window.flickrAPI.getPhotoCards(peek.ids.slice(peek.photos.length, peek.photos.length + PAGE)).catch(() => [])
    setPeek(p => p && { ...p, photos: [...p.photos, ...cards] })
    return cards.length
  }
  const peekNode = peek ? createPortal(<PhotoPeek photos={peek.photos} start={peek.start} sourceName={peek.label} hasMore={peek.photos.length < peek.ids.length} loadMore={loadMore} onClose={() => setPeek(null)} />, document.body) : null
  return { show, showList, peekNode }
}
