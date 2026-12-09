import type { DownloadedSize } from '../shared/types'

// How many photos in the running batch came down smaller than the Original that was asked for (#126). The batch queue runs one batch at a time:
// it starts a new tally before each one, every photo's size is passed through note(), and the batch's progress messages carry the total.
let smaller = 0

export function resetSizeTally(): void { smaller = 0 }

/** Counts the photo when its size is a limited one, and gives the size back unchanged. */
export function noteSize(size: DownloadedSize): DownloadedSize {
  if (size.limited && !isVideoSize(size)) smaller++   // a video's copy is tracked in Backup › Video originals, not the Saved smaller list (3.26 UAT)
  return size
}

export function smallerSoFar(): number { return smaller }

/** A video's size, as videoSizeFrom labels it: the original, or Flickr's copy */
export function isVideoSize(size: DownloadedSize): boolean { return size.label === 'Video Original' || size.label.startsWith('Flickr copy') }
