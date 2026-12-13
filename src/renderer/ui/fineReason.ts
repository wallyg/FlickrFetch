// "This one is fine" asks for a reason afterwards (#189): the panels call askFineReason once the mark is saved, and the host
// (FineReasonHost, mounted once in the app) shows the small bar. Nothing here blocks the mark.

export interface FineAsk {
  checkId: string; key: string; label: string
  pair?: [string, string]   // Possible typos: the tag and the one it looks like a slip for, named in "I use … and … on purpose" (#495)
  later?: () => void        // puts the row in your plan instead, for an "I'll … later" reason (#495)
  undo?: () => void         // takes the mark back: the row returns to the list it was on (UX review 22)
}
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
  return `Marked ${what ? `"${what}" ` : ''}fine${ruleName ? ` (${ruleName})` : ''}. Why is it fine?`
}
/** What the bar says after Undo: the row is back, and a saved reason went with the mark. */
export function fineUndone(label: string, hadReason: boolean): string {
  const what = shortLabel(label)
  return `${what ? `"${what}"` : 'It'} is back on the list.${hadReason ? ' Its reason was removed.' : ''}`
}
/** What the bar says once the reason is saved. */
export function fineSaved(label: string, reason: string, note?: string): string {
  const what = shortLabel(label)
  const why = (reason === OTHER_REASON && note?.trim() ? note.trim() : reason).replace(/[.\s]+$/, '')   // no full stop of its own, so the sentence ends with just one
  return `Reason saved: ${why}.${what ? ` "${what}" is marked fine.` : ''}`   // says what Undo would take back: the mark, not only the reason
}
