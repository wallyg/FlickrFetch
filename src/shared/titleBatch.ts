import type { TidyKind } from './titleTidy'
import type { PhotoText, TagEditProgress } from './types'
import { photosWord, toPutBack } from './tagEdit'

// Fixing many titles at once (#372, 3.42), from Health Check > Photos > Spacing and punctuation in title: what the screens and the main process both know.
// The words are the approved mock-up's (docs/mockups/title-batch-3.42.html).

export const TITLE_PACE_MS = 4000        // one photo, three requests: about 2,700 an hour, under Flickr's 3,600 (Vera, 3.42 rule 28)
export const TITLE_BATCH_MAX = 1000      // a mistake has a limit, and a run stays near an hour (rule 7)

export interface TitleLine { photoId: string; before: string; after: string; kinds: TidyKind[] }
export interface TitleLeft { photoId: string; title: string; why: string }
/** The check before a fix. id names it: Start sends this and which photos to leave out, never a title. more: how many are beyond the first 1,000. */
export interface TitlePreview { id: number; lines: TitleLine[]; left: TitleLeft[]; more: number; word?: TitleWord }
/** One misspelling being put right in many titles (#594). unsure: they could be two different names. every: all titles that have it, not only the ones ticked.
 *  to is '' until a spelling is picked or typed, when there is more than one likely one (options); typed: it's yours, not the one offered (#755). */
export interface TitleWord { word: string; to: string; unsure: boolean; every: boolean; place?: boolean; options?: string[]; typed?: boolean; offered: { from: string; to: string } }   // place: the place the titles start with. offered: what the box to type in started from
/** What typing a spelling gives: new lines and a new check, or why it can't be used. The check on screen can't be started then, but typing can go on from it. */
export type TypedReply = { ok: true; preview: TitlePreview } | { ok: false; message: string; retype: boolean }
export type TitlePreviewReply = { ok: true; preview: TitlePreview } | { ok: false; message: string }
export type TitleBatchReply = { ok: true; batchId: number } | { ok: false; message: string }

/** paused and undopaused wait for Resume. done: finished or stopped, with Undo all. undone: every title it could put back is back. */
export type TitleBatchState = 'running' | 'paused' | 'undoing' | 'undopaused' | 'done' | 'undone'
export interface TitleDone { photoId: string; text: PhotoText; editId: number | null; state: 'saved' | 'undone' }
export interface TitleBatchProgress {
  batchId: number
  state: TitleBatchState
  message: string          // why it paused by itself, or ''
  created: number
  total: number
  fixed: number            // Flickr shows the new title
  unsure: number           // sent, but Flickr never showed it
  left: number             // left alone: changed on Flickr since the check, already right, couldn't be read or changed
  notReached: number       // stopped before these
  toDo: number             // still to do, while it runs or is paused
  undone: number
  kept: number             // an Undo left these alone: changed since
  undoFail: number         // an Undo couldn't put these back
  canUndo: number          // titles Undo all would look at
  waiting?: boolean        // waiting for Flickr's hourly limit
  seen: boolean            // its finish line was closed
  word?: { from: string; to: string }   // it put one misspelling right (#594)
  mayReturn?: boolean      // you typed a spelling nothing knows, so it can be listed as a misspelling itself: its box offers This spelling is fine (#755)
  last?: TitleDone         // the photo just done, so a list on screen can say so
}
/** One photo of a batch that wasn't fixed, or couldn't be put back, and why. */
export interface TitleBatchLeft { photoId: string; title: string; why: string }

export const GOING: readonly TitleBatchState[] = ['running', 'undoing']
export const HELD: readonly TitleBatchState[] = ['paused', 'undopaused']

const N = (n: number): string => n.toLocaleString('en-US')
export const titlesWord = (n: number): string => `${N(n)} ${n === 1 ? 'title' : 'titles'}`

/** How long this many titles take: "less than a minute", "about 8 minutes", "about 55 minutes". */
export function titleTime(n: number): string {
  const m = (n * TITLE_PACE_MS) / 60_000
  if (m < 1) return 'less than a minute'
  if (m < 10) { const r = Math.round(m) || 1; return `about ${r} ${r === 1 ? 'minute' : 'minutes'}` }
  return `about ${Math.round(m / 5) * 5} minutes`
}

/** How far it is, and out of how many: the photos of the fix, or the ones being put back. */
export function batchAt(p: TitleBatchProgress): { at: number; of: number } {
  if (p.state === 'undoing' || p.state === 'undopaused') { const at = p.undone + p.kept + p.undoFail; return { at, of: at + p.canUndo - p.undoFail } }
  return { at: p.total - p.toDo - p.notReached, of: p.total }
}

/** What the button at the top of the window says; '' when there is nothing to show. */
export function batchPill(p: TitleBatchProgress | null): string {
  if (!p || p.state === 'done' || p.state === 'undone') return ''
  const { at, of } = batchAt(p)
  return `${p.state === 'undoing' ? 'Putting titles back' : p.state === 'running' ? 'Fixing titles' : 'Titles paused'} · ${N(at)} of ${N(of)}`
}

/** What keeps a new title fix from starting, said in the check itself while you look through the titles (#766): one long edit runs at a time. null when nothing does.
 *  text: how far it is; over: what to say once it has finished; titles: it changes titles, so the ones in the check may be out of date when it ends. */
export interface InTheWay { text: string; over: string; paused: boolean; titles: boolean }
export function fixInWay(p: TitleBatchProgress | null, tags: TagEditProgress | null): InTheWay | null {
  if (p && !batchEnded(p)) {
    const { at, of } = batchAt(p), what = p.word ? `The fix of ${p.word.from} → ${p.word.to}` : 'The fix of spacing and punctuation'
    const back = p.state === 'undoing' || p.state === 'undopaused', over = `${back ? `The undo of the ${what.slice(4)}` : what} has finished.`
    if (HELD.includes(p.state)) return { text: `${back ? `The undo of the ${what.slice(4)}` : what} is paused, so these titles can’t be fixed yet. Press Cancel to close this box. Then press Titles paused at the top of the window, and press Resume or Finish here.`, over, paused: true, titles: true }
    return { text: `${what} is ${back ? 'being undone' : 'still going'}: ${N(at)} of its ${titlesWord(of)} done.`, over, paused: false, titles: true }
  }
  if (tags && (tags.state === 'running' || tags.state === 'undoing')) {
    const back = tags.state === 'undoing', at = back ? tags.undone : tags.done, of = back ? tags.undone + toPutBack(tags) : tags.total, name = tags.label ? ` (${tags.label})` : ''
    return { text: `A tag edit${name} is ${back ? 'being undone' : 'still going'}: ${N(at)} of ${photosWord(of)} done.`, over: `The ${back ? 'undo of the ' : ''}tag edit${name} has finished.`, paused: false, titles: false }
  }
  return null
}

/** Ended: fixed, stopped or put back, with nothing going on any more. */
export const batchEnded = (p: TitleBatchProgress | null): p is TitleBatchProgress & { state: 'done' | 'undone' } => !!p && (p.state === 'done' || p.state === 'undone')
/** How many of an ended batch have something to say in See which. */
export const batchLook = (p: TitleBatchProgress): number => (p.state === 'done' && !p.undone ? p.left + p.unsure : p.kept + p.undoFail)
/** What an ended batch is called: the heading of its box and, while nobody has looked yet, the button at the top of the window. */
export function batchEnd(p: TitleBatchProgress): string {
  if (p.state === 'undone' || p.undone > 0) return p.undone === 1 ? 'Title put back' : p.undone ? 'Titles put back' : 'No titles put back'
  return p.fixed === 1 ? 'Title fixed' : p.fixed ? 'Titles fixed' : 'No titles fixed'
}
/** The button at the top once it has ended, with how many still need a look on Flickr. */
export const batchEndPill = (p: TitleBatchProgress): string => { const n = p.undone > 0 || p.state === 'undone' ? p.undoFail : p.unsure; return `${batchEnd(p)}${n ? ` · ${N(n)} to check` : ''}` }

/** What it fixed, for its finish line: a few small fixes in one evening can't be told apart by their counts (Clara). */
export const batchName = (p: TitleBatchProgress): string => (p.word ? `${p.word.from} → ${p.word.to}` : 'Spacing and punctuation')
/** The list it started from, which is where its Undo all stays. */
export const batchList = (p: TitleBatchProgress): string => (p.word ? 'Misspelled title' : 'Spacing and punctuation in title')

/** The line that stays in the list once a batch has ended: what was fixed, and the rest in a few words. */
export function batchLine(p: TitleBatchProgress): { main: string; rest: string } {
  if (p.state === 'undone' || (p.undone > 0 && p.state === 'done')) {
    const rest = [p.kept ? `${N(p.kept)} left alone` : '', p.undoFail ? `${N(p.undoFail)} couldn't be put back` : '', p.canUndo - p.undoFail > 0 ? `${N(p.canUndo - p.undoFail)} still fixed` : ''].filter(Boolean)
    return { main: p.undone ? `${titlesWord(p.undone)} put back` : 'No titles put back', rest: rest.length ? ` · ${rest.join(' · ')}` : '' }
  }
  const rest = [p.unsure ? `${N(p.unsure)} to check on Flickr` : '', p.left ? `${N(p.left)} left as ${p.left === 1 ? 'it was' : 'they were'}` : '', p.notReached ? `stopped with ${N(p.notReached)} to go` : ''].filter(Boolean)
  return { main: p.fixed ? `${titlesWord(p.fixed)} fixed` : 'No titles fixed', rest: rest.length ? ` · ${rest.join(' · ')}` : '' }
}
