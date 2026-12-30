import { useEffect, useRef, useState } from 'react'
import { askFor, type FrozenList } from '../../shared/pick'
import type { FlickrPhoto, PhotoPick } from '../../shared/types'

// The photos picked in Select photos, on the Photostream and in an album alike (#621, #622, 3.47). Photos picked by hand stay picked when the search changes, so
// you can collect from several searches. Everything a search found (Select all) belongs to that search, so changing it clears them, and the bar says so.

/** What the edit cards need: the photos, how to ask for them, and what to say about the ones you can't see. */
export interface PickedPhotos { ids: string[]; frozen?: FrozenList; about?: string }

const photosWord = (n: number): string => `${n.toLocaleString('en-US')} photo${n === 1 ? '' : 's'}`
export const clearedNote = (n: number): string => `Selection of ${photosWord(n)} cleared, because the search changed.`

/** What a changed search does to a selection: a Select all goes, with these words; photos picked by hand stay (Vera, 3.46 rule 14). */
export const afterSearch = (n: number, all: boolean): string => (all && n > 0 ? clearedNote(n) : '')

/** The line in each box about photos that aren't in sight. words: the search and filters of a Select all. */
export function aboutPicked(ids: ReadonlySet<string>, frozen: FrozenList | null, words: string, hidden: number): string {
  const n = ids.size, found = frozen ? [...frozen.ids].filter(id => ids.has(id)).length : 0, same = !!frozen && n === frozen.ids.size && n === found
  const from = !frozen ? '' : same ? `${n === 1 ? 'The photo you selected is the only one' : 'The photos you selected are all the ones'} your search found (${words}). ` : found === 0 ? '' : `${found === n ? (n === 1 ? 'The photo you selected was' : 'The photos you selected were') : `${found.toLocaleString('en-US')} of the photos you selected ${found === 1 ? 'was' : 'were'}`} found by your search (${words}). `
  const away = hidden === 0 ? '' : n === 1 ? 'It isn’t on the screen behind this box.' : hidden === n ? 'None of them are on the screen behind this box.' : `${hidden.toLocaleString('en-US')} of them ${hidden === 1 ? 'isn’t' : 'aren’t'} on the screen behind this box.`
  return (from + away).trim()
}

export interface PhotoPicker {
  ids: ReadonlySet<string>
  frozen: FrozenList | null
  hidden: number              // picked, and not among the photos shown now
  note: string                // why the selection is gone, or why Select all didn't work
  tag?: string                // the one tag the photos were picked under, while the Tags box still says it
  toggle: (photo: FlickrPhoto, shift: boolean) => void
  addShown: () => void        // every photo shown, as if each was pressed
  takeAll: (ids: readonly string[], words: string, list?: number) => void   // everything the search finds
  say: (note: string) => void
  clear: () => void
  about: () => string
  pick: () => PhotoPick       // what to send to act on them
  picked: () => PickedPhotos
  known: () => FlickrPhoto[]  // the ones the window has read, the ones shown first and in their order
}

/** shown: the photos on screen now (loading: a new search is on its way, so nothing is said about what isn't shown). asked: the search and filters, as one string. tags: what the Tags box is set to. */
export function usePhotoSelection(shown: readonly FlickrPhoto[], asked: string, tags: readonly string[], loading = false): PhotoPicker {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState<{ words: string; frozen: FrozenList | null } | null>(null)
  const [note, setNote] = useState('')
  const [under, setUnder] = useState<string | null>(null)   // the Tags box when the first photo was picked; '' once it has changed since
  const last = useRef<string | null>(null)
  const seen = useRef(new Map<string, FlickrPhoto>())        // photos picked by hand, kept for when a search takes them off the screen
  const box = tags.join('\u0000')

  const clear = (): void => { setIds(new Set()); setAll(null); setNote(''); setUnder(null); last.current = null; seen.current.clear() }
  const add = (photos: readonly FlickrPhoto[]): void => {
    for (const p of photos) seen.current.set(p.id, p)
    setNote('')
    if (ids.size === 0) setUnder(box)
    setIds(new Set([...ids, ...photos.map(p => p.id)]))
  }

  const askedBefore = useRef(asked)
  useEffect(() => {
    if (askedBefore.current === asked) return
    askedBefore.current = asked
    last.current = null   // a Shift range never runs across two searches
    const why = afterSearch(ids.size, !!all)
    if (why) clear()
    setNote(why)
  }, [asked])
  useEffect(() => { setUnder(u => (u !== null && u !== box ? '' : u)) }, [box])

  const showing = new Set(shown.map(p => p.id))
  let away = 0
  for (const id of ids) if (!showing.has(id)) away++
  const hidden = loading ? 0 : away   // the bar stays quiet until the new photos are in; the boxes always say it (Vera, 3.47)
  const frozen = all?.frozen ?? null
  const about = (): string => aboutPicked(ids, frozen, all?.words ?? '', away)
  return {
    ids, frozen, hidden, note, clear, about, say: setNote,
    tag: under && under === box && tags.length === 1 && !tags[0].startsWith('-') ? tags[0] : undefined,
    toggle: (photo, shift) => {
      const a = shift && last.current ? shown.findIndex(p => p.id === last.current) : -1, b = shown.findIndex(p => p.id === photo.id)
      if (a >= 0 && b >= 0) { add(shown.slice(Math.min(a, b), Math.max(a, b) + 1)); return }
      if (!ids.has(photo.id)) add([photo])
      else {
        const next = new Set(ids); next.delete(photo.id); setNote('')
        if (next.size === 0) { clear() } else setIds(next)
      }
      last.current = photo.id
    },
    addShown: () => add(shown),
    takeAll: (found, words, list) => {
      setNote('')
      if (ids.size === 0) setUnder(box)
      setIds(new Set([...ids, ...found]))
      setAll({ words, frozen: list === undefined ? null : { list, ids: new Set(found) } })
      for (const p of shown) seen.current.set(p.id, p)
    },
    pick: () => askFor(ids, frozen),
    picked: () => ({ ids: [...ids], ...(frozen ? { frozen } : {}), ...(about() ? { about: about() } : {}) }),
    known: () => {
      const on = shown.filter(p => ids.has(p.id))
      return [...on, ...[...ids].filter(id => !showing.has(id)).flatMap(id => seen.current.get(id) ?? [])]
    }
  }
}
