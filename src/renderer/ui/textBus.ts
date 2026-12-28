import { useEffect, useReducer, useRef, useSyncExternalStore } from 'react'
import { undoPartly } from '../../shared/textEdit'
import { saveTracker, troubleLine, type BackgroundSave, type SaveTracker } from './saveTracker'
import type { PhotoText } from '../../shared/types'

// Titles and descriptions changed here (#337): whoever shows a photo hears about it, so lists and the viewer have the new text at once, and every
// place that offers Undo for a change agrees about it. Kept for as long as the app is open.

/** What is known about the last change made to a photo. editId: what Undo would put back; null once there is nothing of it left to undo. */
export interface TextMark { editId: number | null; sure: boolean; note: string; group?: boolean }   // group: fixed together with other titles, so its Undo is theirs, in History (3.45)
export interface TextNews { photoId: string; text?: PhotoText; mark?: TextMark; changed?: boolean; many?: boolean }   // many: one of many titles being fixed, so a list waits for the end before it reads itself again. changed: a save or an Undo just happened, not only something remembered

const marks = new Map<string, TextMark>()
const listeners = new Set<(n: TextNews) => void>()

export const markOf = (photoId: string): TextMark | undefined => marks.get(photoId)

export function textNews(news: TextNews): void {
  if (news.mark) { if (news.mark.editId === null && !news.mark.note) marks.delete(news.photoId); else marks.set(news.photoId, news.mark) }
  listeners.forEach(l => l(news))
}

/** Calls `fn` whenever a photo's text or its Undo changes, and draws the caller again. */
export function useTextNews(fn?: (news: TextNews) => void): void {
  const [, again] = useReducer((n: number) => n + 1, 0)
  const latest = useRef(fn)
  latest.current = fn
  useEffect(() => {
    const listen = (news: TextNews): void => { latest.current?.(news); again() }
    listeners.add(listen)
    return () => { listeners.delete(listen) }
  }, [])
}

/** A list of photos with this news in it: the same list when none of them is the photo. An empty title shows as the photo lists show one. */
export function retitled<T extends { id: string; title: string }>(photos: T[], news: TextNews): T[] {
  const title = news.text ? news.text.title || 'Untitled' : null
  if (title === null || !photos.some(p => p.id === news.photoId && p.title !== title)) return photos
  return photos.map(p => (p.id === news.photoId ? { ...p, title } : p))
}

/** Puts one change back, and tells everyone what came of it. Gives what there is to say, '' when it all went back. */
export async function undoTextEdit(photoId: string, editId: number): Promise<string> {
  const kept = (note: string, text?: PhotoText): string => { textNews({ photoId, text, mark: { editId, sure: marks.get(photoId)?.sure ?? true, note }, changed: true }); return note }
  try {
    const r = await window.flickrAPI.undoTextEdit(editId)
    if (!r.ok) return kept(r.message, r.text)
    const note = r.left.length ? undoPartly(r.left) : ''
    textNews({ photoId, text: r.text, mark: { editId: null, sure: true, note }, changed: true })
    return note
  } catch {
    return kept('Something went wrong. Try Undo again.')
  }
}

/** Puts a line's note away, keeping its Undo. */
export function clearNote(photoId: string): void {
  const mark = marks.get(photoId)
  if (mark?.note) textNews({ photoId, mark: { ...mark, note: '' } })
}

// Saves that Save and next handed over (#407). Each tells everyone what came of it, as a save in the card does; one that did not go through also
// leaves a note on the photo's row, so it is seen after the card is closed.
let tracker: SaveTracker | null = null
export function backgroundSaves(): SaveTracker {
  tracker ??= saveTracker((photoId, opened, change, mayClear) => window.flickrAPI.saveTextEdit(photoId, opened, change, mayClear), ({ photoId }, r) => {
    if (r.ok) textNews({ photoId, text: r.text, ...(r.editId !== null ? { mark: { editId: r.editId, sure: true, note: '' }, changed: true } : {}) })
    else if (r.why === 'unsure' && r.editId !== undefined) textNews({ photoId, text: r.text, mark: { editId: r.editId, sure: false, note: '' }, changed: true })
    else textNews({ photoId, text: r.text, mark: { ...(marks.get(photoId) ?? { editId: null, sure: true }), note: `Didn't save. ${troubleLine(r.why, r.message)}` }, changed: true })
  })
  return tracker
}

/** The saves still on their way, and those that did not go through; draws the caller again as they change. */
export function useBackgroundSaves(): readonly BackgroundSave[] {
  const t = backgroundSaves()
  return useSyncExternalStore(t.subscribe, t.entries)
}
