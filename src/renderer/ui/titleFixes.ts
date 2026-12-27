import { useEffect, useSyncExternalStore } from 'react'
import { textNews } from './textBus'
import { batchEnded, GOING, type TitleBatchProgress } from '../../shared/titleBatch'

// The fix of many titles that is going, paused or just ended (#372, 3.42), for every screen that shows it: the button at the top of the window, the line in
// the list and its card. One listener for the whole window; each photo done is told on like a title saved by hand, so lists and the viewer have it at once.

let now: TitleBatchProgress | null = null
let listening = false
const hear = new Set<() => void>()
// One that ended while the app is open and whose box nobody has opened since: the button at the top of the window says so until then (3.42 UAT)
let news = ''
const keyOf = (p: TitleBatchProgress): string => `${p.batchId}|${p.state}`
let boxes = 0   // boxes showing how far it is, or what it did: the list keeps its fixed rows while one is open (#751)
const set = (p: TitleBatchProgress | null): void => { now = p; hear.forEach(h => h()) }

export async function readTitleFixes(): Promise<void> { try { set(await window.flickrAPI.getTitleFixes()) } catch { /* no library list yet */ } }
function listen(): void {
  if (listening) return
  listening = true
  window.flickrAPI.onTitleFixes(p => {
    if (p.last) textNews({ photoId: p.last.photoId, text: p.last.text, mark: { editId: p.last.editId, sure: true, note: '', group: true }, changed: true, many: true })
    if (now?.batchId === p.batchId && GOING.includes(now.state) && batchEnded(p) && boxes === 0) news = keyOf(p)
    set(p)
  })
  void readTitleFixes()
}
const subscribe = (fn: () => void): (() => void) => { hear.add(fn); return () => { hear.delete(fn) } }

/** While a box about it is on screen. Opening one is looking at how it ended, so the button at the top goes. */
export function useFixBox(): void {
  useEffect(() => { boxes++; news = ''; hear.forEach(h => h()); return () => { boxes--; hear.forEach(h => h()) } }, [])
}
export const useFixBoxOpen = (): boolean => useSyncExternalStore(subscribe, () => boxes > 0)
/** The one that has just ended and hasn't been looked at, or null. */
export function useFixNews(): TitleBatchProgress | null {
  const p = useTitleFixes(), key = useSyncExternalStore(subscribe, () => news)
  return batchEnded(p) && !p.seen && key === keyOf(p) ? p : null
}

export function useTitleFixes(): TitleBatchProgress | null {
  useEffect(listen, [])
  return useSyncExternalStore(subscribe, () => now, () => now)
}
