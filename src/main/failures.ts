// How a download's problem photos are described in the download bar and Download history (3.26)

/** A photo Flickr says doesn't exist: deleted since the library list was made, or no longer visible to you (#425). Try again can't help. */
export const GONE_REASON = 'No longer on Flickr: deleted, or no longer visible to you.'
import { isGoneFromFlickr } from '../shared/goneFromFlickr'
export { isGoneFromFlickr }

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
