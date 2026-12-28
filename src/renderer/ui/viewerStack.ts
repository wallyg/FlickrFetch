// Photo viewers can sit on top of one another (a tag clicked inside a viewer opens another viewer). Each listens for keys on the whole page, so
// only the one on top may answer: otherwise the arrows move both and Escape closes both. A viewer left open on a tab you have moved away from is
// still there but out of sight, and answers nothing (#331: Escape on another tab used to close it and jump back to the Photostream).

import { dialogOpenedAfter, latestDialog } from './dialogStack'

interface Seat { shown: () => boolean; since: number }
const open: Seat[] = []

export interface ViewerSeat { isTop: () => boolean; leave: () => void }

/** A viewer takes the top seat when it opens, and gives it up when it closes. shown says whether it is on screen right now. isTop is false while a dialog
 *  opened over the viewer is still open, so the keys act on the dialog and never on the viewer behind it (#399). */
export function joinViewers(shown: () => boolean = () => true): ViewerSeat {
  const since = latestDialog(), me: Seat = { shown, since }
  open.push(me)
  return {
    isTop: () => !dialogOpenedAfter(since) && [...open].reverse().find(s => s.shown()) === me,
    leave: () => { const at = open.indexOf(me); if (at >= 0) open.splice(at, 1) }
  }
}

/** True while a photo opened from this dialog, or after it, is on screen: Esc and Tab are the photo's, and the dialog under it stays (#732). */
export const viewerOver = (dialog: number): boolean => open.some(s => s.since >= dialog && s.shown())

/** True while a photo viewer is on screen. A screen behind it (the Timeline) leaves Escape to the viewer: the first Escape closes the photo,
 *  the next one steps the screen back (#351). */
export function viewerOnScreen(): boolean { return open.some(s => s.shown()) }

/** True while a drop-down menu is open. Escape closes the menu first, so a screen behind it (the Timeline's camera roll) leaves that key alone (3.31 walk). */
export function menuOnScreen(): boolean {
  return typeof document !== 'undefined' && document.querySelector('[data-open-menu]') !== null
}
