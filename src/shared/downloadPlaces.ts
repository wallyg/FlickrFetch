import type { AlreadyDownloaded, DiskFit } from './types'

// How the Confirm download box says where photos downloaded before were saved (#437)

/** A folder as the confirmation shows it: inside the download folder, only the part below it; elsewhere, with ~ for your home folder */
export function shownFolder(folder: string, root: string): string {
  const base = root.replace(/\/+$/, '')
  if (base && folder === base) return 'the download folder'
  if (base && folder.startsWith(base + '/')) return folder.slice(base.length + 1)
  return folder.replace(/^\/Users\/[^/]+/, '~')
}

/** "40 in Paris – Eiffel Tower, 6 in Spring Break 2025 and 2 earlier, before FlickrFetch noted folders" */
export function placesLine(found: AlreadyDownloaded, root: string, most = 3): string {
  const parts = found.places.slice(0, most).map(p => `${p.count.toLocaleString()} in ${shownFolder(p.folder, root)}`)
  const more = found.places.length - most
  if (more > 0) parts.push(`more in ${more.toLocaleString()} other folder${more === 1 ? '' : 's'}`)
  if (found.noPlace > 0) parts.push(`${found.noPlace.toLocaleString()} earlier, before FlickrFetch noted folders`)
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** "about 12 GB", "about 340 MB": a size to show as an estimate (#116) */
export function aboutSize(bytes: number): string {
  const gb = bytes / 1024 ** 3
  if (gb >= 10) return `about ${Math.round(gb).toLocaleString()} GB`
  if (gb >= 1) return `about ${gb.toFixed(1).replace(/\.0$/, '')} GB`   // "about 9 GB", not "about 9.0 GB"
  return `about ${Math.max(1, Math.round(bytes / 1024 ** 2)).toLocaleString()} MB`
}

/** "436 GB free" (whole gigabytes; under 1 GB in megabytes) */
export function freeText(bytes: number): string {
  const gb = bytes / 1024 ** 3
  return gb >= 1 ? `${Math.floor(gb).toLocaleString()} GB free` : `${Math.floor(bytes / 1024 ** 2).toLocaleString()} MB free`
}

/** The warning under the size when a download won't fit, or would leave less than 20 GB free; empty when it fits well (#116) */
export const ROOM_TO_KEEP = 20 * 1024 ** 3       // under this left free, a download that takes a big share of the space is warned about
export const BIG_SHARE = 0.25                    // "a big share": more than a quarter of the free space
export const LOW_SPACE = 5 * 1024 ** 3           // a running download pauses when less than this is free; a download that would leave less is warned about

/** Whether a download fits (3.26). Only a warning, never a lock, because the size is an estimate: the real protection is the pause while it runs.
 *  300 MB with 19 GB free is fine; 10 GB with 19 GB free is tight; anything leaving under 5 GB would pause before the end. */
export function fitOf(bytes: number | null, free: number | null): DiskFit {
  if (bytes === null || free === null) return 'unknown'
  if (bytes > free) return 'no'
  const left = free - bytes
  if (left < LOW_SPACE) return 'low'
  if (left < ROOM_TO_KEEP && bytes > free * BIG_SHARE) return 'tight'
  return 'yes'
}

const PAUSE_NOTE = 'If you go ahead anyway, the download pauses when less than 5 GB is left, so you can free up space and Resume.'

/** The note under Size in Confirm download (3.26): only when the download won't fit, would leave the disk nearly full, or takes a big share of
 *  little room. A warning only: Download still works. */
export function spaceWarning(fit: DiskFit, bytes: number | null, free: number | null): string {
  if (bytes === null || free === null) return ''
  if (fit === 'no') return `This won't fit: ${aboutSize(bytes)} to save and ${freeText(free)} on this disk. Free up space, or choose another download folder in Settings. ${PAUSE_NOTE}`
  if (fit === 'low') return `This would leave the disk nearly full: ${aboutSize(bytes)} to save and ${freeText(free)}. ${PAUSE_NOTE}`
  if (fit === 'tight') return `After this download, ${aboutSize(free - bytes)} would be left free on this disk.`
  return ''
}

/** The estimated time in Confirm download (3.26): "about 40 minutes", "about 2 hours", "under a minute" */
export function durationText(seconds: number): string {
  if (seconds < 60) return 'under a minute'
  const min = Math.round(seconds / 60)
  if (min < 60) return `about ${min} minute${min === 1 ? '' : 's'}`
  const hours = seconds / 3600
  if (hours < 10) {
    const h = Math.round(hours * 2) / 2
    return `about ${h % 1 === 0 ? h : h.toFixed(1)} hour${h === 1 ? '' : 's'}`
  }
  if (hours < 48) return `about ${Math.round(hours)} hours`
  return `about ${Math.round(hours / 24)} days`
}
