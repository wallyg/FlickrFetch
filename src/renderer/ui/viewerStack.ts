// Photo viewers can sit on top of one another (a tag clicked inside a viewer opens another viewer). Each listens for keys on the whole page, so
// only the one on top may answer: otherwise the arrows move both and Escape closes both.

const open: symbol[] = []

export interface ViewerSeat { isTop: () => boolean; leave: () => void }

/** A viewer takes the top seat when it opens, and gives it up when it closes. */
export function joinViewers(): ViewerSeat {
  const me = Symbol('viewer')
  open.push(me)
  return {
    isTop: () => open[open.length - 1] === me,
    leave: () => { const at = open.indexOf(me); if (at >= 0) open.splice(at, 1) }
  }
}
