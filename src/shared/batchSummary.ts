import type { BatchProgress } from './types'
import { smallerPart } from './downloadLimits'

// One line for a download that ended, the same on the bar and in its list (#479): what was saved, what wasn't and why, the videos the Videos
// choice left out (as Download history says them, #473), and for the list, the time it ended. Before, three copies of this drifted apart.

const n = (x: number): string => x.toLocaleString()
const videos = (x: number): string => `${n(x)} ${x === 1 ? 'video' : 'videos'}`

/** The videos part: skipped, saved separately in the save window, or not saved yet there (stopped before their original was saved). */
export function videoParts(b: Pick<BatchProgress, 'videosLeft' | 'videosHow' | 'videosNotSaved'>): string[] {
  const left = b.videosLeft ?? 0
  if (left <= 0) return []
  if (b.videosHow === 'skipped') return [`${videos(left)} skipped`]
  const notSaved = Math.min(b.videosNotSaved ?? 0, left)
  const parts: string[] = []
  if (left - notSaved > 0) parts.push(`${videos(left - notSaved)} saved separately`)
  if (notSaved > 0) parts.push(`${videos(notSaved)} not saved yet`)
  return parts
}

/** The time a download ended, for its row in the list. */
export function endedAt(b: Pick<BatchProgress, 'completedAt'>): string | null {
  return b.completedAt ? new Date(b.completedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null
}

/** Photos downloaded: all the photos it was given, less the ones not saved for a reason. */
export function savedCount(b: BatchProgress): number {
  if (b.savedCount !== undefined) return b.savedCount
  return (b.total ?? 0) - (b.skippedCount ?? 0) - (b.skippedSizeUnavailableCount ?? 0) - (b.failedCount ?? 0) - (b.gonePhotos?.length ?? 0)
}

/** The summary of a finished or canceled download. withTime adds when it ended (the list shows it; the bar's own line doesn't). */
export function endedSummary(b: BatchProgress, withTime = false): string {
  const parts: string[] = []
  if (b.zipLost) {
    parts.push('ZIP not saved', 'No photos were kept')
  } else if (b.status === 'error') {
    parts.push((b.total ?? 0) > 0 ? `Stopped after ${n(b.current ?? 0)} of ${n(b.total ?? 0)}` : 'Couldn’t start this download')
    if ((b.total ?? 0) > 0) parts.push(`${n(savedCount(b))} saved`)
  } else if (b.status === 'cancelled') {
    parts.push((b.total ?? 0) > 0 ? `Canceled after ${n(b.current ?? 0)} of ${n(b.total ?? 0)}` : 'Canceled before it started')
    if (b.zipMode) parts.push('ZIP not saved', 'No photos were kept')
  } else {
    parts.push(`${n(savedCount(b))} saved`)
    if ((b.skippedCount ?? 0) > 0) parts.push(`${n(b.skippedCount!)} already in the folder`)
    if ((b.keptLargerCount ?? 0) > 0) parts.push(`${n(b.keptLargerCount!)} left out: your copy is larger`)
    if ((b.noDownloadCount ?? 0) > 0) parts.push(`${n(b.noDownloadCount!)} left out: Flickr doesn’t allow downloading ${b.noDownloadCount === 1 ? 'it' : 'them'}`)
    if ((b.skippedSizeUnavailableCount ?? 0) > 0) parts.push(`${n(b.skippedSizeUnavailableCount!)} not available from Flickr`)
    if ((b.failedCount ?? 0) > 0) parts.push(`${n(b.failedCount!)} failed`)
    if ((b.gonePhotos?.length ?? 0) > 0) parts.push(`${n(b.gonePhotos!.length)} no longer on Flickr`)
    const smaller = smallerPart(b.smallerCount)
    if (smaller) parts.push(smaller)
    if ((b.smartFilteredCount ?? 0) > 0) parts.push(`${n(b.smartFilteredCount!)} already downloaded`)
  }
  if ((b.unrecordedCount ?? 0) > 0) parts.push(`${n(b.unrecordedCount!)} not marked as downloaded`)
  parts.push(...videoParts(b))
  const at = withTime ? endedAt(b) : null
  if (at) parts.push(at)
  return parts.join(' · ')
}

/** Saved files whose download record couldn't be written (a full disk), for History. */
export const notNoted = (x: number): string => `${x === 1 ? '1 photo was' : `${n(x)} photos were`} saved, but FlickrFetch couldn’t mark ${x === 1 ? 'it' : 'them'} as downloaded.`

/** The Mac notification when a download finishes. */
export function endedNote(plan: { source: string; zipName?: string }, e: { total: number; saved: number; skipped: number; kept: number; unavailable: number; off: number; failed: unknown[]; gone: unknown[] }): string {
  const photos = `${n(e.saved)} ${e.saved === 1 ? 'photo' : 'photos'} saved`, out = e.skipped + e.kept + e.unavailable
  if (plan.zipName !== undefined && e.saved > 0) return `${plan.source}: ${photos} in a ZIP${e.failed.length > 0 ? `, ${n(e.failed.length)} failed` : ''}`
  return `${plan.source}: ${[photos, out > 0 && `${n(out)} left out`, e.off > 0 && `${n(e.off)} not allowed by Flickr`, e.gone.length > 0 && `${n(e.gone.length)} no longer on Flickr`, e.failed.length > 0 && `${n(e.failed.length)} failed`].filter(Boolean).join(', ')}`
}

/** Asked when a ZIP's save box is canceled, or the ZIP couldn't be saved (#809): the photos aren't thrown away until you say so. */
export function lostZipWords(photos: number, problem?: string): { message: string; detail: string } {
  const what = photos === 1 ? 'The photo is ready' : `The ${n(photos)} photos are ready`
  return { message: problem ? 'The ZIP couldn’t be saved' : 'The ZIP isn’t saved yet', detail: `${problem ? `${problem}\n\n` : ''}${what}, but ${photos === 1 ? 'it isn’t' : 'they aren’t'} saved until you choose a place for the ZIP. If you press Discard, ${photos === 1 ? 'it’s' : 'they’re'} deleted, and FlickrFetch won’t mark ${photos === 1 ? 'it' : 'them'} as downloaded.` }
}
