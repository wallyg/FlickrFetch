import { useEffect, useReducer, useRef } from 'react'
import { undoPartly } from '../../shared/textEdit'
import type { PhotoText } from '../../shared/types'

// Titles and descriptions changed here (#337): whoever shows a photo hears about it, so lists and the viewer have the new text at once, and every
// place that offers Undo for a change agrees about it. Kept for as long as the app is open.

/** What is known about the last change made to a photo. editId: what Undo would put back; null once there is nothing of it left to undo. */
export interface TextMark { editId: number | null; sure: boolean; note: string }
export interface TextNews { photoId: string; text?: PhotoText; mark?: TextMark; changed?: boolean }   // changed: a save or an Undo just happened, not only something remembered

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

/** Puts one change back, and tells everyone what came of it. */
export async function undoTextEdit(photoId: string, editId: number): Promise<void> {
  const kept = (note: string, text?: PhotoText): void => textNews({ photoId, text, mark: { editId, sure: marks.get(photoId)?.sure ?? true, note }, changed: true })
  try {
    const r = await window.flickrAPI.undoTextEdit(editId)
    if (r.ok) textNews({ photoId, text: r.text, mark: { editId: null, sure: true, note: r.left.length ? undoPartly(r.left) : '' }, changed: true })
    else kept(r.message, r.text)
  } catch {
    kept('Something went wrong. Try Undo again.')
  }
}
