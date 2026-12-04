import type { AuditCategory } from './types'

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
  if (category === 'missing') return `Add "${name}" to ${count.toLocaleString('en-US')} photo${count === 1 ? '' : 's'} that may need it`   // a missing tag: the job is adding it, not changing one
  return category === 'spelling'
    ? `Use "${rep}" for every spelling of "${name}" ${photos}`
    : `Replace "${name}" with ${rep || 'nothing (delete it)'} ${photos}`
}
