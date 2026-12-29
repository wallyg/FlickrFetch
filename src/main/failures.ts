// How a download's problem photos are described in the download bar and Download history (3.26)

/** A photo Flickr says doesn't exist: deleted since the library list was made, or no longer visible to you (#425). Try again can't help. */
export const GONE_REASON = 'No longer on Flickr: deleted, or no longer visible to you.'
import { isGoneFromFlickr } from '../shared/goneFromFlickr'
export { isGoneFromFlickr }
import { safeText } from './logSafe'

/** One of your own photos, confirmed gone and taken off FlickrFetch's library list (agreed 8 Dec). A Rebuild would bring back one taken off wrongly. */
export const GONE_REMOVED = 'Deleted from Flickr. Taken off your library list, so it won\u2019t be tried again.'

/** A photo counts as gone only when Flickr says "not found" twice, the second time to a different request (getInfo): a one-off wrong answer
 *  never takes a photo off your library list. Any other second answer (found, busy, offline) means it isn't gone: it counts as failed. */
export async function confirmGone(err: unknown, askAgain: () => Promise<unknown>): Promise<boolean> {
  if (!isGoneFromFlickr(err)) return false
  try { await askAgain(); return false } catch (again) { return isGoneFromFlickr(again) }
}

/** Why a photo failed, in the words the error already uses, for Download history (3.26). Kept short; never empty. */
export function failureReason(err: unknown): string {
  const text = (err instanceof Error ? err.message : String(err ?? '')).replace(/^Error:\s*/, '').replace(/\s+/g, ' ').trim()
  if (!text) return 'Flickr gave no reason.'
  return text.length > 200 ? `${text.slice(0, 199)}…` : text
}

/** Why a whole download couldn't start, stopped, or couldn't save its ZIP (#350): no web address, sign-in or folder from your Mac in it. */
export function downloadProblem(err: unknown): string {
  const e = err as { code?: string; response?: { status?: number } } | null
  const status = e?.response?.status, code = e?.code ?? ''
  if (/photoset not found/i.test(err instanceof Error ? err.message : '')) return 'Flickr can’t find this album. It may have been deleted.'
  if (code === 'ENOSPC') return 'The disk is full. Free up space, or use another disk.'
  if (/^(EACCES|EPERM|EROFS)$/.test(code)) return 'FlickrFetch isn’t allowed to save there. Choose another place.'
  if (/^(ENOENT|ENXIO|EIO|ENODEV)$/.test(code)) return 'The download folder can’t be reached. If it’s on another drive, connect it, then try again.'
  if (status === 429) return 'Flickr is busy. Wait a few minutes, then try again.'
  if (status !== undefined && status >= 500) return 'Flickr isn’t responding properly. Try again in a few minutes.'
  if (/^(ENOTFOUND|ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EPIPE|ERR_NETWORK)$/.test(code) || /timed out|socket hang up|network/i.test(err instanceof Error ? err.message : '')) return 'Couldn’t reach Flickr. Check your internet connection, then try again.'
  return failureReason(safeText(failureReason(err)).replace(/https?:\/\/\S+/gi, 'Flickr'))
}
