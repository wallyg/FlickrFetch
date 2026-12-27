import { useEffect, useSyncExternalStore } from 'react'
import type { TagEditProgress } from '../../shared/types'

// How far the tag edit over many photos is, for a screen that isn't about tags: the check before a title fix says one is in the way (#766, 3.43).
let now: TagEditProgress | null = null
let listening = false
const hear = new Set<() => void>()
const set = (p: TagEditProgress | null): void => { now = p; hear.forEach(h => h()) }
function listen(): void {
  if (!listening) { listening = true; window.flickrAPI.onTagEditProgress(set) }
  void window.flickrAPI.getTagEditStatus().then(set).catch(() => undefined)
}
const subscribe = (fn: () => void): (() => void) => { hear.add(fn); return () => { hear.delete(fn) } }
export function useTagRun(): TagEditProgress | null {
  useEffect(listen, [])
  return useSyncExternalStore(subscribe, () => now, () => now)
}
