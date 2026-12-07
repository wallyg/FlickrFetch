// Small rules for the picture files the collage maker writes (no Electron here, so they can be tested on their own).
import { pictureSize } from './originals'

/** A file name that is safe to write: letters, digits, dot, dash, space and underscore, always ending in .png. */
export function safePngName(name: string): string {
  const cleaned = String(name ?? '').replace(/[^\w.\- ]+/g, '_').replace(/^\.+/, '').trim()
  if (!cleaned) return 'on-this-day.png'
  return /\.png$/i.test(cleaned) ? cleaned : `${cleaned}.png`
}

/** The Mac share sheet reads the file after it opens (AirDrop and Mail can take a moment), so a shared picture is kept for a day and then cleared. */
export const SHARE_FILE_KEEP_MS = 24 * 60 * 60 * 1000

/** Which of the files waiting in the share folder are old enough to delete. `files` is name + last-changed time (ms). */
export function staleShareFiles(files: { name: string; changedMs: number }[], nowMs: number): string[] {
  return files.filter(f => f.name.toLowerCase().endsWith('.png') && nowMs - f.changedMs > SHARE_FILE_KEEP_MS).map(f => f.name)
}

/** Copy photo: "for messages" is about 2048 pixels on the long side, so it pastes fast and still looks sharp in Messages, Mail or Notes. */
export const MESSAGES_LONG_SIDE = 2048
export type CopySize = 'messages' | 'original'
interface SizeLike { label: string; width: number; height: number; source: string; media: 'photo' | 'video' }

/**
 * Which of Flickr's sizes to copy. "original" is Flickr's Original only (someone else's photo has one only when its owner lets people
 * download it). "messages" is the biggest still picture no longer than 2048 pixels on its long side, or the smallest if every size is bigger.
 */
export function pickCopySize<T extends SizeLike>(sizes: readonly T[], which: CopySize): T | null {
  const stills = sizes.filter(s => s.media === 'photo' && !!s.source)
  if (which === 'original') return stills.find(s => s.label === 'Original') ?? null
  const long = (s: T): number => Math.max(s.width, s.height)
  const fits = stills.filter(s => s.label !== 'Original' && long(s) <= MESSAGES_LONG_SIDE).sort((a, b) => long(b) - long(a))
  return fits[0] ?? [...stills].sort((a, b) => long(a) - long(b))[0] ?? null
}

/** What kind of picture the bytes are, by their first bytes; the reply's label when they are none of the usual ones. */
export function pictureType(bytes: Uint8Array, label: string): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif'
  return label.split(';')[0].trim().toLowerCase()
}

/** True when an original copied came down smaller than Flickr lists it: Flickr's "held back" label, or the picture itself measured (third
 *  review, 6 Dec: the label alone can be missing). */
export function copiedSmaller(size: { width: number; height: number }, bytes: Uint8Array, heldBack: boolean): boolean {
  if (heldBack) return true
  const actual = pictureSize(bytes)
  return !!actual && Math.max(actual.width, actual.height) + 2 < Math.max(size.width, size.height)
}
