// The count on the left of a Health Check list bar (3.27, "Description and empty-state spacing", owner's layout D, 9 Dec):
// how many are in the list you are looking at, worded for the Show choice. Nothing is said for an empty list (the empty box says it).
import { countOf } from '../../shared/counts'
export type ListStatus = 'open' | 'plan' | 'fine'

export function listCount(n: number, unit: string, status: ListStatus): string {
  if (n <= 0) return ''
  const num = n.toLocaleString('en-US')
  if (status === 'plan') return `${num} in your plan`
  if (status === 'fine') return `${num} marked fine`
  return `${num} ${unit}${n === 1 ? '' : 's'} to review`
}

// The two album fit lists: photos everywhere, and how many rows or albums hold them (#490)
export function fitCount(photos: number, rows: number, unit: 'row' | 'album', status: ListStatus): string {
  const what = status === 'plan' ? 'in your plan' : status === 'fine' ? 'marked fine' : 'to review'
  return rows <= 0 ? '' : `${countOf(photos, 'photo')} ${what}, in ${countOf(rows, unit)}`
}

// The Backup lists have no Show choice: just how many are on the list
export function onListCount(n: number): string {
  return n > 0 ? `${n.toLocaleString('en-US')} on this list` : ''
}

// What an empty list says (code review 3.27): the all-clear only when nothing narrows the list. A search, a year or a Reason menu choice that
// leaves nothing is "matches the filter", even under Open, because other rows of the check may still be waiting.
export type EmptyKind = 'clear' | 'filtered' | 'plan' | 'fine'
export function emptyKind(status: ListStatus, filtered: boolean): EmptyKind {
  if (filtered) return 'filtered'
  return status === 'open' ? 'clear' : status
}
