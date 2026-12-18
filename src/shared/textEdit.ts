import type { PhotoText, TextChange, TextField } from './types'

// The photo checks that are about a title, and about a description: their lists and plan lines offer Edit
const TITLE_CHECKS: readonly string[] = ['title', 'titleGarbled', 'titleSpelling', 'titleCurly']
const DESCRIPTION_CHECKS: readonly string[] = ['description', 'descLink', 'descCopy', 'descMarkup', 'descTags']
/** Which field a photo check's findings are fixed in, or null when it is neither. */
export const textFieldOf = (condition: string): TextField | null => (TITLE_CHECKS.includes(condition) ? 'title' : DESCRIPTION_CHECKS.includes(condition) ? 'description' : null)

// The words and rules of the title and description card (#337), kept apart from the screen so they can be tested.
//
// What Flickr does with the text (trial of 5 Dec 2026, one test photo):
//   a title comes back as it was sent, except that spaces at either end go;
//   a description is kept as web code: " < > & come back as &quot; &lt; &gt; &amp;, a bare address becomes a link, and sending back what was read changes nothing.

/** A description as the card shows it: quotation marks and ampersands as themselves, everything else (links and other codes) as Flickr stores it.
 *  Only these two are shown decoded, and only outside tags, because sending them back gives exactly what was there. */
export function forEditing(description: string): string {
  return description.replace(/\r\n?/g, '\n').split(/(<[^<>]*>)/).map((part, i) => i % 2 === 1 ? part
    : part.replace(/&quot;/g, '"').replace(/&amp;(?!(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, '&')).join('')
}

/** What has to be sent: only a field that differs from what Flickr had when the card read it. */
export function changeFor(opened: PhotoText, edited: PhotoText): TextChange {
  const change: TextChange = {}
  if (edited.title !== opened.title && edited.title.trim() !== opened.title.trim()) change.title = edited.title.trim()
  const description = edited.description.trim() ? edited.description : ''
  if (description !== forEditing(opened.description) && !(description === '' && opened.description.trim() === '')) change.description = description
  return change
}

export const hasChange = (change: TextChange): boolean => change.title !== undefined || change.description !== undefined

/** True when the change would take away a description that is there: the card asks before sending that. */
export const clearsDescription = (opened: PhotoText, change: TextChange): boolean => change.description === '' && opened.description.trim() !== ''

/** The line in the card that says what Save will send. */
export function sendLine(change: TextChange): string {
  const t = change.title, d = change.description
  if (t !== undefined && d !== undefined) return `The title and the description will be sent to Flickr.${t === '' ? ' The photo will have no title.' : ''}${d === '' ? ' The description will be removed.' : ''}`
  if (t !== undefined) return t ? "Only the title will be sent to Flickr, because you haven't changed the description." : 'This leaves the photo with no title. The description stays as it is.'
  if (d !== undefined) return d ? "Only the description will be sent to Flickr, because you haven't changed the title." : 'This removes the description. The title stays as it is.'
  return 'Nothing changed yet.'
}

export const CHANGED_SINCE_OPEN = 'This changed on Flickr after the card opened, so nothing was sent. What you typed is still here; saving again replaces what Flickr has now.'
export const UNDO_LEFT_ALONE = 'Undo left this alone: the text has changed on Flickr since you saved it, so putting the old text back would overwrite that change.'

/** Said after an Undo that could only put some of the text back. */
export function undoPartly(left: readonly TextField[]): string {
  return left.includes('title')
    ? 'Undo put the description back. The title has changed on Flickr since, so it was left alone.'
    : 'Undo put the title back. The description has changed on Flickr since, so it was left alone.'
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "Taken April 19, 2026 at 3:42 PM", from a date taken as Flickr writes it. Exactly midnight is a made-up time (a scan, a date typed in), so only the day is said. */
export function takenLine(dateTaken: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?/.exec(dateTaken)
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined
  if (!m || !month) return ''
  const day = `Taken ${month} ${Number(m[3])}, ${m[1]}`
  if (m[4] === undefined || (m[4] === '00' && m[5] === '00' && (m[6] ?? '00') === '00')) return day
  const hour = Number(m[4])
  return `${day} at ${hour % 12 || 12}:${m[5]} ${hour < 12 ? 'AM' : 'PM'}`
}

/** When a change made here is shown beside a photo: "today", or "on Dec 5". */
export function changedWhen(at: number, now: number = Date.now()): string {
  const d = new Date(at), n = new Date(now)
  if (d.toDateString() === n.toDateString()) return 'today'
  return `on ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() === n.getFullYear() ? {} : { year: 'numeric' }) })}`
}
