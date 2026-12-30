import { useEffect, useSyncExternalStore } from 'react'
import type { TagIndexStatus, TagScanProgress } from '../../shared/types'

// The library update you asked for (#748): Refresh, ⌘R or Update now. One place for the whole window, so the sign at the top (LibrarySign) says the same thing
// whichever screen it was pressed on. The quiet updates (after an edit, once a day) and a Rebuild don't show here.

export interface LibraryUpdate {
  state: 'none' | 'updating' | 'done' | 'waiting' | 'failed'
  progress: TagScanProgress | null
  error: string
  status: TagIndexStatus | null   // read when it ends, for what changed today
}
const NONE: LibraryUpdate = { state: 'none', progress: null, error: '', status: null }
const DONE_MS = 6000   // how long "Library updated" stays

let now = NONE, listening = false, open = false
let hide: ReturnType<typeof setTimeout> | null = null
const hear = new Set<() => void>()
function set(next: LibraryUpdate): void {
  if (hide) { clearTimeout(hide); hide = null }
  now = next
  if (now.state === 'done' && !open) hide = setTimeout(() => set(NONE), DONE_MS)
  hear.forEach(h => h())
}

/** What a progress message from the main process makes of the sign. Exported for the tests. */
export function afterProgress(u: LibraryUpdate, p: TagScanProgress): LibraryUpdate {
  if (p.mode === 'full') return u.state === 'none' ? u : NONE   // a Rebuild has its own large card
  if (p.phase === 'error') return { ...NONE, state: 'failed', error: p.error ?? '' }
  if (p.phase === 'cancelled') return u.state === 'updating' ? NONE : u
  if (p.phase === 'done') return u.state === 'updating' ? { ...NONE, state: 'done' } : u   // a quiet one ends without a word
  return { ...NONE, state: 'updating', progress: p }
}

function listen(): void {
  if (listening) return
  listening = true
  window.flickrAPI.onTagScanProgress(p => {
    // A Rebuild that was next in line found titles being fixed: its card goes, and the sign says it waits (Vera, 3.47)
    if (p.mode === 'full' && p.phase === 'done') void window.flickrAPI.getTagIndexStatus().then(s => { if (s.updateWaits) set({ ...NONE, state: 'waiting' }) }).catch(() => undefined)
    const next = afterProgress(now, p)
    if (next === now) return
    set(next)
    if (next.state === 'done') void window.flickrAPI.getTagIndexStatus().then(status => { if (now.state === 'done') set(status.updateWaits ? { ...NONE, state: 'waiting' } : { ...now, status }) }).catch(() => undefined)
  })
  // The page was loaded again in the middle of one
  void window.flickrAPI.getTagIndexStatus().then(s => { if (now.state === 'none') { if (s.scanning && !s.rebuilding) set({ ...NONE, state: 'updating' }); else if (s.updateWaits) set({ ...NONE, state: 'waiting' }) } }).catch(() => undefined)
}

/** Refresh, for the library: starts an update, or says it waits. With no library list yet, or while a Rebuild goes, there's nothing to say. */
export async function updateLibrary(): Promise<void> {
  try {
    const r = await window.flickrAPI.updateLibrary()
    if (r === 'started') { if (now.state !== 'updating') set({ ...NONE, state: 'updating' }) }
    else if (r === 'waiting') set({ ...NONE, state: 'waiting' })
  } catch (err) { set({ ...NONE, state: 'failed', error: err instanceof Error ? err.message : String(err) }) }
}
/** Signed out: the next person's window starts without the last one's sign (Vera, 3.47). */
export function forgetLibraryUpdate(): void { set(NONE) }
/** Cancel, for the one going or the one waiting. */
export function cancelLibraryUpdate(): void { window.flickrAPI.cancelTagScan(); set(NONE) }
/** The box was opened or closed. "Library updated" waits until it's closed; a failure has then been seen. */
export function libraryBoxOpen(isOpen: boolean): void {
  open = isOpen
  if (!isOpen && (now.state === 'done' || now.state === 'failed')) set(NONE)
  else if (isOpen && hide) { clearTimeout(hide); hide = null }
}

const subscribe = (fn: () => void): (() => void) => { hear.add(fn); return () => { hear.delete(fn) } }
export function useLibraryUpdate(): LibraryUpdate {
  useEffect(listen, [])
  return useSyncExternalStore(subscribe, () => now, () => now)
}
