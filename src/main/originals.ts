import type { DownloadedSize } from '../shared/types'

// Original files (#421). Late in 2026 Flickr stopped sending originals from their picture-server address: asking
// live.staticflickr.com for a photo's _o file now sends its 1024-pixel "Large" copy, with the reply marked
// "downgradedfrom: o". Flickr's own download link (the Download menu on a photo's page) still sends the real file, so
// originals are asked for there first; if that link fails, the picture-server address is the fallback, and a copy
// marked as held back is recorded as the smaller size it is, not as the Original.

interface SizeLike { label: string; width: number; height: number; source: string; media: 'photo' | 'video' }

const ORIGINAL_SOURCE = /^https:\/\/(?:live|farm\d{1,3})\.staticflickr\.com\/\d+\/(\d+)_([0-9a-f]+)_o\.[a-z0-9]{2,4}$/i

/** Flickr's download link for a photo's original, worked out from its picture-server address; null for any other size or a video. */
export function originalDownloadUrl(size: SizeLike): string | null {
  if (size.media !== 'photo' || size.label !== 'Original') return null
  const m = ORIGINAL_SOURCE.exec(size.source)
  return m ? `https://www.flickr.com/photo_download.gne?id=${m[1]}&secret=${m[2]}&size=o` : null
}

/** The name of the reply header Flickr adds when it sends a smaller copy than the one asked for. */
export const HELD_BACK_HEADER = 'downgradedfrom'

/** What a held-back copy really is: Flickr sends the 1024-pixel Large in its place. */
export function heldBackSize(sizes: readonly SizeLike[], asked: DownloadedSize): DownloadedSize {
  const large = sizes.find(s => s.media === 'photo' && s.label === 'Large')
  if (large) return { label: large.label, width: large.width, height: large.height, limited: true }
  const long = Math.max(asked.width, asked.height)
  const scale = long > 1024 ? 1024 / long : 1
  return { label: 'Large', width: Math.round(asked.width * scale), height: Math.round(asked.height * scale), limited: true }
}

// How a reply from the download link is treated. 'retry': Flickr is throttling or had a server error ("too many requests", 5xx), so wait and ask
// again rather than settle for the 1024 copy. 'not-offered': Flickr won't send it there (a non-public photo while signed out answers 404),
// so the picture-server address is used. 'ok': the file itself, normally image/…, or a download Flickr labels as a plain file but names
// as a picture.
export type OriginalReply = 'ok' | 'not-offered' | 'retry'
export function classifyOriginalReply(status: number, contentType: string | null, disposition: string | null): OriginalReply {
  if (status === 429 || status >= 500) return 'retry'
  if (status < 200 || status >= 300) return 'not-offered'
  const type = (contentType ?? '').toLowerCase()
  if (type.startsWith('image/')) return 'ok'
  const pictureName = /filename\*?=[^;]*\.(jpe?g|png|gif|tiff?|webp|heic|heif|bmp)["']?\s*(;|$)/i.test(disposition ?? '')
  return /^(application|binary)\/octet-stream/.test(type) && pictureName ? 'ok' : 'not-offered'
}

/** Tries at the download link before giving up on an original that Flickr keeps refusing (the photo then fails and can be tried again). */
export const ORIGINAL_ATTEMPTS = 4

/** How long to wait before asking again: Flickr's Retry-After when it gives seconds (at most 2 minutes), otherwise 5, 10, then 20 seconds. */
export function retryDelayMs(attempt: number, retryAfter: string | null): number {
  const seconds = retryAfter !== null && /^\s*\d+\s*$/.test(retryAfter) ? Number(retryAfter) : NaN
  if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 120000)
  return Math.min(5000 * 2 ** attempt, 60000)
}

// Check the real size of every download (second review, 6 Dec). Flickr's "held back" reply header is one signal; the saved file itself is the
// proof. After a photo is saved its width and height are read from the file and compared with the Original Flickr lists: smaller is recorded
// and counted as smaller, whatever the reply said. Compared on the long side, because Flickr may list a turned photo the other way round.

/** Reads `len` bytes of a picture from position `pos` (fewer at the end of the file). */
export type PictureReader = (pos: number, len: number) => Uint8Array

/** A picture's width and height (JPEG, PNG or GIF), reading only the few bytes it needs: a JPEG's camera details and color profile are
 *  stepped over, not read, however big they are (a phone portrait can carry several megabytes before the size). Null for anything else. */
export function pictureSizeFrom(read: PictureReader, length: number): { width: number; height: number } | null {
  const b = read(0, Math.min(32, length))
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const u32 = (i: number): number => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]
    return { width: u32(16), height: u32(20) }
  }
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8) }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  let i = 2
  for (let steps = 0; steps < 100000 && i + 9 <= length; steps++) {
    const s = read(i, 9)
    if (s.length < 9 || s[0] !== 0xff) return null                 // lost track of the segments: don't guess
    const marker = s[1]
    if (marker === 0xff) { i++; continue }                          // padding
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue }   // markers with no length
    if (marker === 0xd9 || marker === 0xda) return null             // end of picture, or the picture data itself, with no size found
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame) return { height: (s[5] << 8) | s[6], width: (s[7] << 8) | s[8] }
    i += 2 + ((s[2] << 8) | s[3])                                   // skip this segment (camera details, color profile…)
  }
  return null
}

/** A picture's width and height from its bytes in memory. */
export function pictureSize(b: Uint8Array): { width: number; height: number } | null {
  return pictureSizeFrom((pos, len) => b.subarray(pos, pos + len), b.length)
}

// Is it a picture at all (third review, 6 Dec)? Flickr can answer with a web page, an empty reply or a stand-in; none of those may be saved
// as a photo. Known by the first bytes of the file: JPEG, PNG, GIF, WebP, TIFF, BMP, HEIC and AVIF.
export function isPictureFile(b: Uint8Array): boolean {
  const at = (i: number, text: string): boolean => [...text].every((c, k) => b[i + k] === c.charCodeAt(0))
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true
  if (b[0] === 0x89 && at(1, 'PNG')) return true
  return at(0, 'GIF8') || (at(0, 'RIFF') && at(8, 'WEBP')) || at(0, 'II*\0') || at(0, 'MM\0*') || at(0, 'BM') || at(4, 'ftyp')
}

/** True when a reply that should be a video starts like a web page or a message instead. */
export function looksLikeText(b: Uint8Array): boolean {
  let i = 0
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d || b[i] === 0xef || b[i] === 0xbb || b[i] === 0xbf)) i++
  return i < b.length && (b[i] === 0x3c || b[i] === 0x7b)   // < or {
}

/** What really came down: the size asked for, corrected by the held-back header and, above all, by the size read from the saved file. When
 *  the file can't be measured, where it came from decides: Flickr's download link sends the real original, but an "original" from the
 *  picture server that can't be checked is counted as the smaller copy that server now sends, so it stays on the Backup "smaller" list. */
export function sizeFromFile(sizes: readonly SizeLike[], asked: DownloadedSize, heldBack: boolean, actual: { width: number; height: number } | null, fromDownloadLink = true): DownloadedSize {
  if (!actual || actual.width <= 0 || actual.height <= 0) return heldBack || (asked.label === 'Original' && !fromDownloadLink) ? heldBackSize(sizes, asked) : asked
  const long = Math.max(actual.width, actual.height)
  const askedLong = Math.max(asked.width, asked.height)
  if ((asked.label === 'Original' || heldBack) && askedLong > 0 && long + 2 < askedLong) {   // (any size Flickr says it held back)
    const match = sizes.find(s => s.media === 'photo' && Math.max(s.width, s.height) === long)
    return { label: match?.label ?? 'Smaller copy', width: actual.width, height: actual.height, limited: true }
  }
  return { ...asked, width: actual.width, height: actual.height }
}

/** True when a picture asked for at a size other than Original came down smaller than that size: a stand-in, not the photo. */
export function isStandIn(asked: DownloadedSize, actual: { width: number; height: number } | null): boolean {
  if (!actual || asked.label === 'Original') return false
  const askedLong = Math.max(asked.width, asked.height)
  return askedLong > 0 && Math.max(actual.width, actual.height) + 2 < askedLong
}

// ── Videos (#424) ────────────────────────────────────────────────────────────
// Flickr's "Video Original" link for apps no longer sends the original: it moves on to a re-made copy (1080p.mp4, or 700.mp4 / appletv.mp4 on
// old videos), and the true original only comes from the owner's Download button on flickr.com. So a video is recorded by where Flickr's link
// really landed, never by the label that was asked for.

/** What a video download really was, from the address Flickr's link ended at: ".../orig.mov" is the original; anything else is Flickr's copy,
 *  named for the size it is (1080p, 700, appletv…) and counted as smaller. An unknown end counts as Flickr's copy. */
export function videoSizeFrom(sizes: readonly SizeLike[], landedAt: string): DownloadedSize {
  let name = ''
  try { name = (new URL(landedAt).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '') } catch { /* not an address: unknown */ }
  if (name.toLowerCase() === 'orig') {
    const original = sizes.find(s => s.media === 'video' && s.label === 'Video Original')
    return { label: 'Video Original', width: original?.width ?? 0, height: original?.height ?? 0, limited: false }
  }
  const match = name ? sizes.find(s => s.media === 'video' && s.label.toLowerCase() === name.toLowerCase()) : undefined
  return { label: name ? `Flickr copy (${name})` : 'Flickr copy', width: match?.width ?? 0, height: match?.height ?? 0, limited: true }
}

/** The kind of video a file is, from its first bytes (Flickr may call it "binary/octet-stream"): a QuickTime .mov, an .mp4, or an .avi.
 *  Null when it can't tell. */
export function videoKind(head: Uint8Array, contentType = ''): 'mov' | 'mp4' | 'avi' | null {
  const text = (from: number, to: number): string => String.fromCharCode(...head.subarray(from, to))
  if (head.length >= 12 && text(4, 8) === 'ftyp') return text(8, 12) === 'qt  ' ? 'mov' : 'mp4'
  if (head.length >= 12 && text(0, 4) === 'RIFF' && text(8, 12) === 'AVI ') return 'avi'
  if (head.length >= 8 && ['moov', 'mdat', 'wide', 'free'].includes(text(4, 8))) return 'mov'   // older QuickTime files start without ftyp
  const type = contentType.split(';')[0].trim().toLowerCase()
  return type === 'video/quicktime' ? 'mov' : type === 'video/mp4' ? 'mp4' : type === 'video/x-msvideo' || type === 'video/avi' ? 'avi' : null
}

/** The video sizes to try, in order, when the first one is gone (an old video's app link answers "not found"): the one chosen, then the
 *  others from largest to smallest. Sizes Flickr lists without dimensions come last. */
export function videoTries<T extends SizeLike>(sizes: readonly T[], chosen: T): T[] {
  const others = sizes.filter(s => s.media === 'video' && s !== chosen && s.source !== chosen.source)
    .sort((a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height))
  return [chosen, ...others]
}
