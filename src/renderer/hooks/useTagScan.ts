import { useCallback, useEffect, useState } from 'react'
import type { TagIndexStatus, TagScanProgress } from '../../shared/types'
import { updateLibrary } from '../ui/libraryUpdate'

// The library list's status, and its two actions: Update now and Rebuild from scratch. Used by the Tags tab and Health Check, which both read from it. A Rebuild
// (and the very first list) takes minutes and shows its large card here; an update has the small sign at the top of the window instead (#748).

export function useTagScan(): {
  status: TagIndexStatus | null
  progress: TagScanProgress | null
  scanError: string | null
  scanning: boolean
  startScan: (mode: 'full' | 'refresh') => Promise<void>
  startFullRescan: () => Promise<void>
} {
  const [status, setStatus] = useState<TagIndexStatus | null>(null)
  const [progress, setProgress] = useState<TagScanProgress | null>(null)   // of a Rebuild only
  const [scanError, setScanError] = useState<string | null>(null)

  const loadStatus = useCallback(async () => {
    try { setStatus(await window.flickrAPI.getTagIndexStatus()) } catch { /* shown as empty state */ }
  }, [])
  useEffect(() => { void loadStatus() }, [loadStatus])

  const scanning = !!(status?.rebuilding || (progress !== null && progress.phase !== 'done' && progress.phase !== 'cancelled' && progress.phase !== 'error'))

  useEffect(() => {
    return window.flickrAPI.onTagScanProgress(p => {
      if (p.mode === 'full') setProgress(p)
      setScanError(p.mode === 'full' && p.phase === 'error' ? p.error ?? 'The scan stopped unexpectedly' : null)   // one that starts or ends clears what was said before it, such as that it had to wait
      if (p.phase === 'done' || p.phase === 'cancelled' || p.phase === 'error') void loadStatus()
    })
  }, [loadStatus])

  useEffect(() => window.flickrAPI.onChecksReady(() => void loadStatus()), [loadStatus])   // Health Check's lists have caught up with an update (#746)

  const startScan = useCallback(async (mode: 'full' | 'refresh'): Promise<void> => {
    setScanError(null)
    if (mode === 'refresh') { await updateLibrary(); return }
    setProgress({ mode, phase: 'scanning', page: 0, pages: 0, photos: 0, total: 0 })
    try {
      const r = await window.flickrAPI.startTagScan(mode)
      if (!r.started) setProgress(null)
    } catch (err) {
      setProgress(null)
      setScanError(String(err instanceof Error ? err.message : err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }, [])

  const startFullRescan = useCallback(async (): Promise<void> => {
    const ok = await window.flickrAPI.confirm('Rebuild from scratch?', 'This reads every photo again to rebuild your library list: tags, titles, dates, places and albums. It takes 3 to 5 minutes, and you can use the rest of FlickrFetch while it runs.\n\nYour Health Check marks, library history and download record stay. Nothing changes on Flickr.', 'Rebuild')
    if (ok) void startScan('full')
  }, [startScan])

  return { status, progress, scanError, scanning, startScan, startFullRescan }
}
