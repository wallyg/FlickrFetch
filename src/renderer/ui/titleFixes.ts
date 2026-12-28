import { useEffect, useSyncExternalStore } from 'react'
import { textNews } from './textBus'
import type { TitleBatchProgress } from '../../shared/titleBatch'

// The newest fix of many titles (#372, 3.42), for the list it started from and Recent title fixes. How it's going is in the queue's box (ui/editLine.ts). One listener for the whole window; each photo done is told on like a title saved by hand, so lists and the viewer have it at once.

let now: TitleBatchProgress | null = null
let listening = false
const hear = new Set<() => void>()
let boxes = 0   // the queue's box, wherever it was opened from: the list keeps its fixed rows while one is open (#751)
const set = (p: TitleBatchProgress | null): void => { now = p; hear.forEach(h => h()) }

export async function readTitleFixes(): Promise<void> { try { set(await window.flickrAPI.getTitleFixes()) } catch { /* no library list yet */ } }
function listen(): void {
  if (listening) return
  listening = true
  window.flickrAPI.onTitleFixes(p => {
    if (p.last) textNews({ photoId: p.last.photoId, text: p.last.text, mark: { editId: p.last.editId, sure: true, note: '', group: true }, changed: true, many: true })
    set(p)
  })
  void readTitleFixes()
}
const subscribe = (fn: () => void): (() => void) => { hear.add(fn); return () => { hear.delete(fn) } }

/** While the queue's box is on screen. */
export function useFixBox(): void {
  useEffect(() => { boxes++; hear.forEach(h => h()); return () => { boxes--; hear.forEach(h => h()) } }, [])
}
export const useFixBoxOpen = (): boolean => useSyncExternalStore(subscribe, () => boxes > 0)
export function useTitleFixes(): TitleBatchProgress | null {
  useEffect(listen, [])
  return useSyncExternalStore(subscribe, () => now, () => now)
}
