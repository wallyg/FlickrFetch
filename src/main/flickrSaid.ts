// What Flickr's answer to a change means for the edit it belongs to (#795, 3.45). One table for tags and titles, both ways (Vera, docs/reviews/security-3.45-start.md,
// rules 33 to 37): no answer, "Flickr is having trouble" and a refusal each count toward the three in a row that pause an edit, and the pause names the
// right one; a reason of the photo's own (it's deleted, it has 75 tags) says nothing about the next photo, so it doesn't count.

/** Thrown when the whole edit should stop (sign-in taken back, no permission, a key Flickr doesn't accept, Flickr asking us to slow down), not just this photo. */
export class StopEdit extends Error {}
/** This photo is left alone for a reason of its own (it isn't yours), which says nothing about the connection. */
export class LeaveAlone extends Error {}
/** Flickr said the photo has 75 tags, the most it allows (addTags is all or nothing, so nothing changed). */
export class TagLimitError extends Error {}
/** Flickr answered a save and said no. Unless it's only having trouble, nothing was changed. */
export class SaidNo extends Error { constructor(message: string, readonly code?: number) { super(message) } }
/** Flickr answered the look before or after a save and said no. Never taken as proof of what a save did. */
export class LookNo extends Error { constructor(message: string, readonly code?: number) { super(message) } }

export type Why = 'lost' | 'trouble' | 'refused' | 'own'
const TROUBLE = new Set([105, 106])   // "Service currently unavailable" and "Write operation failed": the save may still land
/** Flickr's codes for a key or a signature it doesn't accept: every photo would get the same answer, so the edit pauses at once. */
export const BAD_KEY = new Set([96, 97, 100])

/** Why a call failed. */
export function whyOf(err: unknown): Why {
  if (err instanceof LeaveAlone || err instanceof TagLimitError) return 'own'
  if (err instanceof SaidNo || err instanceof LookNo) return err.code !== undefined && TROUBLE.has(err.code) ? 'trouble' : /\b(?:photo|tag)\b.*not found/i.test(err.message) ? 'own' : 'refused'
  const status = (err as { response?: { status?: number } } | null)?.response?.status
  return status !== undefined && status >= 500 ? 'trouble' : 'lost'
}
/** Flickr said no to a save, so nothing was changed. Any other failure of a save may still land a moment later (Vera, 3.44). */
export const answered = (err: unknown): boolean => err instanceof TagLimitError || (err instanceof SaidNo && whyOf(err) !== 'trouble')

// ── Three in a row ───────────────────────────────────────────────────────────
export const FAILS = 3
/** The failures one after another, whichever edits they were in (#774). */
export interface InRow { n: number; whys?: Why[]; said?: string }
export const newRow = (): InRow => ({ n: 0 })
const words = (err: unknown): string => {
  const s = [...(err instanceof Error ? err.message : '').replace(/^Flickr said: /, '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().replace(/\.$/, '')]
  return s.length > 120 ? `${s.slice(0, 119).join('')}…` : s.join('')
}
/** Counts one. err: what went wrong, or null when Flickr said OK and the change never showed. True once there are three. */
export function another(row: InRow, err: unknown): boolean {
  const why = err === null ? 'trouble' : whyOf(err)
  row.whys = [...(row.n ? row.whys ?? [] : []), why]
  row.n++
  if (why === 'refused') row.said = words(err)
  return row.n >= FAILS
}
export const THREE_LOST = 'Flickr couldn’t be reached for three photos in a row. Check your internet connection, then press Resume.'
export const THREE_FAILED = 'Three titles in a row couldn’t be saved, so it paused. Check your internet connection, then press Resume.'
export const THREE_NOT_BACK = 'Three titles in a row couldn’t be put back, so it paused. Check your internet connection, then press Resume. If those photos are no longer on Flickr, press Stop.'
/** What the pause says after three in a row, and starts the count again. again: Resume tries them once more. */
export function threeInRow(row: InRow, o: { kind: 'tags' | 'titles'; back?: boolean; again?: boolean }): string {
  const whys = row.whys ?? ['lost'], last = whys[whys.length - 1], said = row.said ?? ''
  row.n = 0; row.whys = []
  const things = o.kind === 'tags' ? 'photos' : 'titles'
  const next = o.back ? 'Press Resume to try again, or Stop to leave the rest as they are.' : `Press Resume to ${o.again ? 'try again' : 'leave them as they are'} and go on with the rest, or Stop to end here.`
  if (whys.some(w => w !== last)) {
    const reason = last === 'refused' ? `Flickr said “${said}”` : last === 'trouble' ? 'Flickr is having trouble' : 'Flickr couldn’t be reached'
    return `Three changes in a row couldn’t be ${o.back ? 'put back' : 'saved'}, so it paused. The last reason: ${reason}. ${next}`
  }
  if (last === 'refused') return `Flickr refused changes to three ${things} in a row, so it paused. Flickr’s reason: “${said}”. ${next}`
  if (last === 'trouble') return `Flickr is having trouble, so it paused after three ${things} in a row. Wait a few minutes, then press Resume.`
  return o.kind === 'tags' ? THREE_LOST : o.back ? THREE_NOT_BACK : THREE_FAILED
}
/** Whether an edit paused for that reason: with no photo left to do it still isn't finished, or the edits behind it would go the same way (Vera, 3.44). */
export const pausedOnThree = (message: string): boolean => /^(?:Flickr couldn’t be reached for three|Flickr is having trouble, so it paused|Flickr refused changes to three|Three (?:changes|titles) in a row)/.test(message)
