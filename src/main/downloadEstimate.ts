import { statfsSync, existsSync } from 'fs'
import { dirname } from 'path'
import axios from 'axios'
import type { DownloadEstimate, DownloadSize, PhotoSize } from '../shared/types'
import { USER_AGENT } from './userAgent'

// How big a download will be, and whether it fits (#116). Flickr doesn't say how big a photo's file is, so a few photos are measured and the
// rest is estimated from them. It is always shown as "about".

export const SAMPLE_PHOTOS = 8
export const ORIGINAL_BYTES_PER_PIXEL = 0.4      // a camera JPEG original: about 4.8 MB for 12 megapixels
export const SMALLER_BYTES_PER_PIXEL = 0.25      // a resized copy, when Flickr doesn't say its size
export const VIDEO_COPY_BYTES = 20 * 1024 ** 2   // Flickr's re-made copy of a video, typically 1080p or smaller
export const VIDEO_ORIGINAL_BYTES = 110 * 1024 ** 2   // an original video, from the six measured on 8 Dec (17.8 MB to 370 MB)
export { ROOM_TO_KEEP, BIG_SHARE, LOW_SPACE, fitOf } from '../shared/downloadPlaces'   // shared so Confirm download can judge what will really download (3.26 UAT)
import { LOW_SPACE, fitOf } from '../shared/downloadPlaces'

/** True when the download folder's disk has less than 5 GB free: a running download pauses before the next photo (3.26). */
export function diskNearlyFull(folder: string, free: (f: string) => number | null = freeSpace): boolean {
  const n = free(folder)
  return n !== null && n < LOW_SPACE
}

/** Free space on the disk a folder is on (the nearest folder that exists, for one not made yet). Null when it can't be read. */
export function freeSpace(folder: string): number | null {
  let at = folder
  while (at && !existsSync(at) && dirname(at) !== at) at = dirname(at)
  try { const s = statfsSync(at); return Number(s.bavail) * Number(s.bsize) } catch { return null }
}

/** Spread a sample evenly over the list, so a long album isn't judged by its first few photos. */
export function evenSample<T>(items: readonly T[], most: number): T[] {
  if (items.length <= most) return [...items]
  return Array.from({ length: most }, (_v, k) => items[Math.floor((k * items.length) / most)])
}

/** One photo's bytes: an original from its pixels (the picture server no longer sends originals, so it can't be asked); a smaller size from
 *  what the picture server says, or its pixels when it doesn't say. */
export async function photoBytes(chosen: PhotoSize, ask: (url: string) => Promise<number | null> = headLength): Promise<number> {
  const pixels = chosen.width * chosen.height
  if (chosen.label === 'Original') return pixels * ORIGINAL_BYTES_PER_PIXEL
  return (await ask(chosen.source).catch(() => null)) ?? pixels * SMALLER_BYTES_PER_PIXEL
}

async function headLength(url: string): Promise<number | null> {
  const res = await axios.head(url, { timeout: 15000, headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity' }, maxRedirects: 3 })
  const n = Number(res.headers['content-length'] ?? 0)
  return n > 0 ? n : null
}

/** The estimate for a download of these photos and videos. sizesOf asks Flickr for one photo's sizes; pick chooses the size the download will take. */
export async function estimateDownload(
  photoIds: readonly string[], videoCount: number, folder: string, downloadSize: DownloadSize,
  sizesOf: (id: string) => Promise<PhotoSize[]>, pick: (sizes: PhotoSize[], size: DownloadSize) => PhotoSize | undefined,
  videoOriginals = false, ask?: (url: string) => Promise<number | null>, timeFor: (files: number, bytes: number | null) => number | null = () => null,
): Promise<DownloadEstimate> {
  const sample = evenSample(photoIds, SAMPLE_PHOTOS)
  const measured: number[] = []
  for (const id of sample) {
    try { const chosen = pick(await sizesOf(id), downloadSize); if (chosen) measured.push(await photoBytes(chosen, ask)) } catch { /* that photo couldn't be asked: judge by the others */ }
  }
  const perPhoto = measured.length > 0 ? measured.reduce((a, b) => a + b, 0) / measured.length : 0
  const photoBytesTotal = photoIds.length > 0 && measured.length === 0 ? null : perPhoto * photoIds.length
  const videoBytesTotal = videoCount * (videoOriginals ? VIDEO_ORIGINAL_BYTES : VIDEO_COPY_BYTES)
  const bytes = photoBytesTotal === null ? null : Math.round(photoBytesTotal + videoBytesTotal)
  const free = freeSpace(folder)
  return { bytes, free, fit: fitOf(bytes, free), measured: measured.length, videosGuessed: videoCount > 0, seconds: timeFor(photoIds.length + videoCount, bytes) }
}
