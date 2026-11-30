// "This one is fine" asks for a reason afterwards (#189): the panels call askFineReason once the mark is saved, and the host
// (FineReasonHost, mounted once in the app) shows the small bar. Nothing here blocks the mark.

export interface FineAsk { checkId: string; key: string; label: string }
let listener: ((ask: FineAsk) => void) | null = null
export const askFineReason = (ask: FineAsk): void => { listener?.(ask) }
export const onFineAsk = (fn: (ask: FineAsk) => void): (() => void) => { listener = fn; return () => { if (listener === fn) listener = null } }

export const OTHER_REASON = 'Other'   // the reason recorded when you type your own
const LABEL_MAX = 40
/** The name of what was marked, kept to one line: a long album title is cut with an ellipsis. */
export function shortLabel(label: string): string {
  const t = label.trim()
  return t.length > LABEL_MAX ? `${t.slice(0, LABEL_MAX - 1).trimEnd()}…` : t
}
/** The question on the bar, naming what was just marked (the row has already left the list by then). */
export function fineLead(label: string, ruleName?: string): string {
  const what = shortLabel(label)
  return `Marked ${what ? `"${what}" ` : ''}fine${ruleName ? ` (${ruleName})` : ''}. Why?`
}
/** What the bar says once the reason is saved. */
export function fineSaved(label: string, reason: string, note?: string): string {
  const what = shortLabel(label)
  const why = (reason === OTHER_REASON && note?.trim() ? note.trim() : reason).replace(/[.\s]+$/, '')   // no full stop of its own, so the sentence ends with just one
  return `Saved${what ? ` for "${what}"` : ''}: ${why}.`
}
