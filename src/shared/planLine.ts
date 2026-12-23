import type { AuditCategory } from './types'
import { asTyped } from './brokenNames'

// One line of the Health Check plan (what to do to one tag). The checklist and the spreadsheet carry the whole tag; the plan screen cuts a very long one
// (a pasted caption is hundreds of characters) so the row stays readable, and shows the whole line on hover (#321).

export const PLAN_TAG_MAX = 80

/** A long tag cut with an ellipsis, for one readable line. */
export function cutLong(text: string, max = PLAN_TAG_MAX): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

export function planLine(display: string, replacement: string, count: number, category: AuditCategory, short = false, uncounted = false): string {
  const name = short ? cutLong(display) : display
  const rep = short ? cutLong(replacement) : replacement
  // `uncounted`: an oddly typed tag whose photos have not been counted yet, so the number is for the whole tag (#338)
  const photos = `(${uncounted ? 'up to ' : ''}${count.toLocaleString('en-US')} photo${count === 1 ? '' : 's'}${uncounted ? ', not counted yet' : ''})`
  if (category === 'placetag') return `Add "${name}" to ${count.toLocaleString('en-US')} photo${count === 1 ? '' : 's'} taken there`   // a place tag: the job is adding it (#303)
  if (category === 'missing') return `Add "${name}" to ${count.toLocaleString('en-US')} photo${count === 1 ? '' : 's'} that may need it`   // a missing tag: the job is adding it, not changing one
  if (category === 'broken') {   // several tags at once, in Flickr's organizer (#690); the quotation marks are what was missing, so they're shown (Paige, 3.40)
    const from = display.split(' + ').map(t => (short ? cutLong(t) : t)), to = replacement.split('; ').map(t => asTyped([t]))
    if (!replacement) return `Fix the ${from.length === 1 ? 'tag' : 'tags'} ${from.map(t => `"${t}"`).join(' and ')} ${photos}.${from.length === 1 ? ' It looks like pieces of two names.' : ''} Look at the photo${count === 1 ? '' : 's'} to see what ${from.length === 1 ? 'it' : 'they'} should be.`
    return `Replace the ${from.length === 1 ? 'tag' : 'tags'} ${from.join(' and ')} with ${to.join(' and ')} ${photos}${to.some(t => t.startsWith('"')) ? '. Type the quotation marks.' : ''}`
  }
  return category === 'spelling'
    ? `Use "${rep}" for every spelling of "${name}" ${photos}`
    : `Replace "${name}" with ${rep || 'nothing (delete it)'} ${photos}`
}

const JOBS: Record<string, (name: string) => string> = {
  'photos:title': n => `Give ${n} a real title`,
  'photos:titleGarbled': n => `Retype the title of ${n}`,
  'photos:titleSpelling': n => `Fix the spelling in the title of ${n}`,
  'photos:description': n => `Add a description to ${n}`,
  'photos:descLink': n => `Rewrite the description of ${n}`,
  'photos:descCopy': n => `Rewrite the description of ${n}`,
  'photos:descMarkup': n => `Rewrite the description of ${n}`,
  'photos:descTags': n => `Rewrite the description of ${n}`,
  'photos:tags': n => `Add tags to ${n}`,
  'photos:tagsOne': n => `Add more tags to ${n}`,
  'photos:tagsMany': n => `Remove some tags from ${n}`,
  'photos:mayBePrivate': n => `Check who can see ${n}`,
  'photos:location': n => `Add a location to ${n}`,
  'photos:locNull': n => `Fix the location of ${n}`,
  'photos:locVague': n => `Make the location of ${n} more exact`,
  'photos:locFar': n => `Check the location of ${n}`,
  'photos:locTitle': n => `Check the location of ${n}`,
  'photos:dateFuture': n => `Fix the date taken of ${n}`,
  'photos:dateAfterUpload': n => `Check the date taken of ${n}`,
  'photos:datePlaceholder': n => `Set the date taken of ${n}`,
  'photos:duplicates': n => `Check ${n} for a duplicate`,
  'albums:noAlbum': n => `Put ${n} in an album`,
  'albums:empty': n => `Fill or delete the album ${n}`,
  'albums:oneItem': n => `Add to or delete the album ${n}`,
  'albums:noDesc': n => `Add a description to the album ${n}`,
  'albums:noCollection': n => `Put the album ${n} in a collection`,
  'albums:dupTitle': n => `Rename the album ${n}`
}

// Said of anything in your plan that its check no longer flags: it waits under Done in the Plan box until you press Clear done (3.37, #620)
export const NOT_FLAGGED = 'No longer flagged'
// One line (#502; Paige's rewrite, 3.37): what changed and what happens now. A planned item you fixed is listed as fixed, so this only shows when nothing
// about the item itself changed.
// The same, in the Plan box's Done group, where there's no Remove from plan button (Paige, 3.37 cold read)
export const DONE_UNFLAGGED_NOTE = 'Nothing about this was fixed, but the check stopped flagging it, because a setting or another photo changed.'
export const NOT_FLAGGED_NOTE = 'Nothing about this was fixed, but the check stopped flagging it, because a setting or another photo changed. It waits under Done in your plan until you press Clear done there, or press Remove from plan.'

/** One line of the checklist for a planned photo or album (#343). May not fit and May be missing name the album too. */
export function healthJob(check: string, title: string, album = '', count = 0): string {
  const name = `"${cutLong(title.trim() || '(no title)')}"`
  if (check === 'albums:misfit') return `Check whether ${name} belongs in the album "${album}"`
  if (check === 'albums:missing' && count === 0) return `Look for photos to add to the album ${name}`   // parked, and nothing is suggested for it now
  // Curly quotes or apostrophes in title (#606): says which, like the row's pill
  if (check === 'photos:titleCurly') {
    const apostrophe = /[\u2018\u2019\u201A\u201B]/.test(title), quote = /[\u201C\u201D\u201E\u201F]/.test(title)
    return `Make the ${apostrophe && quote ? 'apostrophe and quote marks' : apostrophe ? 'apostrophe' : 'quote marks'} straight in the title of ${name}`
  }
  if (check === 'albums:missing') return `Add the ${count.toLocaleString('en-US')} suggested photo${count === 1 ? '' : 's'} to the album ${name}, if they belong`
  return (JOBS[check] ?? ((n: string) => `Fix ${n}`))(name)
}
