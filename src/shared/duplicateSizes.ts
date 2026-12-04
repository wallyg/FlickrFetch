// Pixel sizes on the Possible duplicates cards (#353): photos taken the same second are often different crops of one shot, which only their sizes and
// the whole picture show. The same size does not show that one file was uploaded twice: the pictures themselves are not compared.

export interface PixelSize { width: number; height: number }
export type SizeVerdict = 'same' | 'different'

export const SIZE_LABEL: Record<SizeVerdict, string> = { same: 'Same size', different: 'Different sizes' }
export const SIZE_NOTE: Record<SizeVerdict, string> = {
  same: 'The width and height match. That can be one file uploaded twice, an edit of it, or another shot: the pictures themselves are not compared.',
  different: 'The width or height differ: a crop, a resize or another version of the shot.'
}

export const sizeText = (s: PixelSize): string => `${s.width.toLocaleString('en-US')} × ${s.height.toLocaleString('en-US')}`

/** What a group's sizes say, or null while any of them is unknown (or there is only one photo to compare). */
export function sizeVerdict(sizes: (PixelSize | undefined)[]): SizeVerdict | null {
  if (sizes.length < 2 || sizes.some(s => !s)) return null
  const first = sizes[0]!
  return sizes.every(s => s!.width === first.width && s!.height === first.height) ? 'same' : 'different'
}

/** Whether this photo has the most pixels of a group whose sizes differ. */
export function isLargest(size: PixelSize | undefined, sizes: (PixelSize | undefined)[]): boolean {
  if (!size || sizeVerdict(sizes) !== 'different') return false
  const area = (s: PixelSize): number => s.width * s.height
  return area(size) === Math.max(...sizes.map(s => area(s!)))
}

/** The stored thumbnail is Flickr's square cut from the middle. This is the address of the whole picture, small (320 on the long edge). */
export const wholeThumb = (url: string): string => url.replace(/_q(\.[a-z]+)$/i, '_n$1')
