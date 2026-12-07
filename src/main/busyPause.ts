import { FlickrBusyError, PausedWhileWaitingError } from './flickrWeb'

// What a batch does after a photo fails (third review, 6 Dec): try it again after a pause, or count it as failed. Flickr busy photo after
// photo pauses the download by itself instead of failing the rest of a big archive one photo at a time.
export const BUSY_FAILURES_BEFORE_PAUSE = 3

export interface AfterFailure { retry: boolean; pause: boolean; busyFailures: number }

/** `busyFailures` = busy failures in a row so far; `paused` = the batch is already paused. */
export function afterFailure(err: unknown, busyFailures: number, paused: boolean): AfterFailure {
  if (err instanceof PausedWhileWaitingError) return { retry: true, pause: false, busyFailures }
  if (!(err instanceof FlickrBusyError)) return { retry: false, pause: false, busyFailures: 0 }
  if (paused) return { retry: true, pause: false, busyFailures: 0 }   // Pause was pressed while Flickr refused: tried again after Resume (fourth review)
  const count = busyFailures + 1
  if (count < BUSY_FAILURES_BEFORE_PAUSE) return { retry: false, pause: false, busyFailures: count }
  return { retry: true, pause: true, busyFailures: 0 }
}
