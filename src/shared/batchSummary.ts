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
  return (b.total ?? 0) - (b.skippedCount ?? 0) - (b.skippedSizeUnavailableCount ?? 0) - (b.failedCount ?? 0) - (b.gonePhotos?.length ?? 0)
}

/** The summary of a finished or canceled download. withTime adds when it ended (the list shows it; the bar's own line doesn't). */
export function endedSummary(b: BatchProgress, withTime = false): string {
  const parts: string[] = []
  if (b.status === 'cancelled') {
    parts.push(`Canceled after ${n(b.current ?? 0)} of ${n(b.total ?? 0)}`)
  } else {
    parts.push(`${n(savedCount(b))} saved`)
    if ((b.skippedCount ?? 0) > 0) parts.push(`${n(b.skippedCount!)} already in the folder`)
    if ((b.skippedSizeUnavailableCount ?? 0) > 0) parts.push(`${n(b.skippedSizeUnavailableCount!)} not available from Flickr`)
    if ((b.failedCount ?? 0) > 0) parts.push(`${n(b.failedCount!)} failed`)
    if ((b.gonePhotos?.length ?? 0) > 0) parts.push(`${n(b.gonePhotos!.length)} no longer on Flickr`)
    const smaller = smallerPart(b.smallerCount)
    if (smaller) parts.push(smaller)
    if ((b.smartFilteredCount ?? 0) > 0) parts.push(`${n(b.smartFilteredCount!)} already downloaded`)
  }
  parts.push(...videoParts(b))
  const at = withTime ? endedAt(b) : null
  if (at) parts.push(at)
  return parts.join(' · ')
}
