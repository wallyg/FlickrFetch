import type { TagEditKind, TagEditProgress } from './types'
import { batchAt, titlesWord, type TitleBatchProgress } from './titleBatch'
import { newTags, photosWord, runFraction, toPutBack } from './tagEdit'

// One line for every fix of titles and tags (#765, 3.44): what the screens and the main process both know. The words are the approved mock-up's
// (docs/mockups/one-edit-queue-3.44.html).

export type LineKind = 'titles' | 'tags'
/** What is going, or what paused and holds the rest. back: it puts back what an earlier fix did. ending: Pause or Stop was pressed, and the photo in hand is being finished. */
export interface LineNow { id: number; kind: LineKind; ref: number; back: boolean; going: boolean; name: string; ending?: 'pause' | 'stop'; tags?: TagEditProgress; titles?: TitleBatchProgress }
/** One waiting its turn, or one that couldn't start (message says why). upTo: the most photos it may change, once the fixes ahead have brought more in.
 *  from, to, tagKind and limited: what a tag edit does, so a row or a box can tell it's in the line already. removed: taken off a moment ago, and can be taken back. */
export interface LineItem { id: number; kind: LineKind; back: boolean; name: string; photos: number; upTo?: number; ref?: number; removed?: boolean; message?: string; from?: string[]; to?: string[]; tagKind?: TagEditKind; limited?: boolean }
/** One that has finished and hasn't been closed yet. undoing: its Undo is in the line or going now. undoOff: why it can't be undone. */
export interface LineDone { id: number; kind: LineKind; ref: number; back: boolean; name: string; undoing?: 'queued' | 'going'; undoOff?: string; listed?: true; tags?: TagEditProgress; titles?: TitleBatchProgress }   // listed: the library has updated since
/** held: nothing moves until Resume. why: 'closed' FlickrFetch was closed or signed out, 'off' editing is off. soon: the next one starts in a moment.
 *  beside: another edit than the one it's about, a change to one photo that goes at the same time, or one that paused there. */
export interface EditLine { now: LineNow | null; waiting: LineItem[]; dropped: LineItem[]; finished: LineDone[]; held: boolean; why: '' | 'closed' | 'off'; soon: boolean; beside?: { name: string; going: boolean } }
export type LineReply = { ok: true } | { ok: false; message: string }
/** Photos whose title is in the line now: which misspellings (or 'spacing') are being fixed in each. */
export type TitlesInLine = Record<string, string[]>

/** What a fix of one misspelling is called in TitlesInLine. */
export const wordInLine = (o: { word: string; place?: boolean }): string => `${o.place ? 'place' : 'word'}:${o.word}`

export const REMOVED_MS = 6000   // how long Removed. Undo stays on its row (#678)
export const NO_LINE: EditLine = { now: null, waiting: [], dropped: [], finished: [], held: false, why: '', soon: false }

const N = (n: number): string => n.toLocaleString('en-US')
const plural = (n: number, w: string): string => `${N(n)} ${n === 1 ? w : `${w}s`}`
export const inQueue = (l: EditLine): LineItem[] => l.waiting.filter(w => !w.removed)

/** How far the one going is, and out of how many. */
export function lineAt(n: Pick<LineNow, 'kind' | 'back' | 'tags' | 'titles'>): { at: number; of: number } {
  if (n.titles) return batchAt(n.titles)
  const p = n.tags
  if (!p) return { at: 0, of: 0 }
  if (p.clearing && !n.back) { const c = p.clearing; return { at: c.cleared + c.left + c.failed + (c.stuck ?? 0), of: c.total } }
  return n.back ? { at: p.undone + (p.leftSince ?? 0), of: p.undone + toPutBack(p) } : { at: p.done, of: p.total }
}
/** For the bar: an Undo's photos that couldn't be put back count as looked at. */
export const linePart = (n: LineNow): number => { const { at, of } = lineAt(n); return n.tags && !n.tags.clearing ? runFraction({ ...n.tags, state: n.back ? 'undoing' : 'running' }) : of ? Math.min(1, at / of) : 0 }

/** What it's doing: the box's heading, and the first words of the button at the top. */
export const lineVerb = (n: Pick<LineNow, 'kind' | 'back' | 'tags'>): string => (n.back ? (n.kind === 'titles' ? 'Putting titles back' : n.tags?.adds ? 'Taking tags off' : 'Putting tags back') : n.kind === 'titles' ? 'Fixing titles' : n.tags?.kind === 'others' ? 'Removing tags' : n.tags?.adds ? 'Adding tags' : 'Editing tags')
/** One that finished, on its own at the top of the window. */
function endWords(d: LineDone): string {
  const n = d.titles ? (d.back ? d.titles.undone : d.titles.fixed) : d.back ? d.tags?.undone ?? 0 : d.tags?.changed ?? 0
  if (d.kind === 'titles') return d.back ? (n === 1 ? 'Title put back' : n ? 'Titles put back' : 'No titles put back') : n === 1 ? 'Title fixed' : n ? 'Titles fixed' : 'No titles fixed'
  if (d.tags?.adds) return d.back ? (n ? 'Tags taken off' : 'No tags taken off') : n ? 'Tags added' : 'No tags added'
  return d.back ? (n ? 'Tags put back' : 'No tags put back') : n ? 'Tags changed' : 'No tags changed'
}
/** Whether any of a finished one couldn't be saved, or has to be checked on Flickr, or was left without its tag. */
export function lineCheck(d: LineDone): boolean {
  if (d.titles) return (d.back ? d.titles.undoFail : d.titles.unsure) > 0
  const p = d.tags
  return !!p && ((p.missing?.length ?? 0) > 0 || (d.back ? (p.undoFailed ?? 0) + (p.unsure ?? 0) : (p.failed ?? 0) + (p.unsure ?? 0) + (p.cutOff ?? 0)) > 0)
}
/** How many of a finished one have something to look at: left alone or not saved. Photos that were right already don't count. */
export function lineLook(d: LineDone): number {
  if (d.titles) return d.back ? d.titles.kept + d.titles.undoFail : d.titles.left + d.titles.unsure
  const p = d.tags
  if (!p) return 0
  return d.back ? (p.undoFailed ?? 0) + (p.unsure ?? 0) + (p.leftSince ?? 0) : (p.failed ?? 0) + (p.tooMany ?? 0) + (p.unsure ?? 0) + (p.cutOff ?? 0) + (p.othersTags ?? 0)
}

/** How many photos or titles an Undo would look at, or 0 when there is none. Ones an Undo has just left alone aren't offered again: they changed since. */
export const undoable = (d: Pick<LineDone, 'back' | 'tags' | 'titles'>): number => (d.titles ? d.titles.canUndo - (d.back ? d.titles.kept : 0) : d.tags ? toPutBack(d.tags) - (d.back ? d.tags.leftSince ?? 0 : 0) : 0)

export interface Pill { short: string; rest: string; icon: 'on' | 'paused' | 'soon' | 'check' | 'warning' }
/** The button at the top of the window: null when there is nothing to show. short is what the box calls it. */
export function linePill(l: EditLine): Pill | null {
  const n = inQueue(l).length, bad = l.dropped.length ? ` · ${N(l.dropped.length)} couldn’t start` : '', queued = n ? ` · ${N(n)} queued` : ''
  if (l.now) {
    const { at, of } = lineAt(l.now), rest = ` · ${N(at)} of ${N(of)}${l.now.kind === 'tags' ? ` ${of === 1 ? 'photo' : 'photos'}` : ''}${queued}${bad}`
    return l.now.going ? { short: lineVerb(l.now), rest, icon: 'on' } : { short: l.now.kind === 'titles' ? 'Titles paused' : 'Tags paused', rest, icon: 'paused' }
  }
  if (n) return l.held ? { short: l.why === 'off' ? 'Editing is off' : 'Paused', rest: `${queued}${bad}`, icon: 'paused' } : { short: `${N(n)} queued`, rest: ` · next starts in a moment${bad}`, icon: 'soon' }
  if (!l.finished.length) return l.dropped.length ? { short: `${plural(l.dropped.length, 'edit')} couldn’t start`, rest: '', icon: 'warning' } : null
  const look = l.finished.reduce((s, d) => s + lineLook(d), 0)
  return { short: l.finished.length > 1 ? `${N(l.finished.length)} edits finished` : endWords(l.finished[0]), rest: `${look ? ` · ${N(look)} ${l.finished.some(lineCheck) ? 'to check' : 'left alone'}` : ''}${bad}`, icon: 'check' }
}
export const pillLine = (p: Pill | null): string => (p ? p.short + p.rest : '')

/** What a check box says about its turn, or '' when it starts right away. one: a change to one photo's tags, which only waits for a tag edit (rule 17). */
export function aheadLine(l: EditLine, one = false): string {
  if (one) return l.now?.kind !== 'tags' ? '' : l.now.going ? 'Goes next, after the current tag edit.' : 'Waits until you resume or stop the paused tag edit.'
  const n = (l.now ? 1 : 0) + inQueue(l).length
  if (!n) return ''
  if (l.now && !l.now.going) return 'Waits until you resume or stop the paused edit.'
  if (l.held) return 'The queue is paused. This waits until you press Resume.'
  return `Starts after ${n === 1 ? '1 other edit' : `${N(n)} other edits`}.`
}
/** An Undo asked for on a photo's own page that waits its turn in the queue, or ''. */
export function undoWaits(l: EditLine, ref: number | undefined | null): string {
  if (!l.waiting.some(w => w.back && w.kind === 'tags' && w.ref === ref && !w.removed)) return ''
  return l.held ? `Undo queued. The queue is paused. To go on, press ${linePill(l)?.short ?? 'the edits button'} at the top of the window, then Resume.` : 'Undo queued. It goes next.'
}
/** Why that Undo won't happen: it was taken out of the queue, or couldn't start. '' otherwise. */
export function undoGone(l: EditLine, ref: number | undefined | null): string {
  if (l.waiting.some(w => w.back && w.kind === 'tags' && w.ref === ref && w.removed)) return 'The Undo was taken out of the queue.'
  return l.dropped.find(w => w.back && w.kind === 'tags' && w.ref === ref)?.message ?? ''
}
/** How many photos or titles one in the queue is about. */
export function sizeLine(w: LineItem): string {
  if (w.kind === 'titles') return titlesWord(w.photos)
  return w.back || w.photos === 1 || w.tagKind === 'add' || w.tagKind === 'group' || w.tagKind === 'photo' ? photosWord(w.photos) : `${photosWord(w.photos)} with the tag`
}
/** When the edits ahead bring in more photos: how many it may come to (rule 7). On its own line, so a name is never cut short for it. */
export const upToLine = (w: LineItem): string => (w.upTo && w.upTo > w.photos ? `May be up to ${N(w.upTo)} when it starts` : '')
/** What a finished one did: the count, and what's left over. */
export function doneLine(d: LineDone): { main: string; rest: string } {
  const bits: string[] = []
  if (d.titles) {
    const t = d.titles
    if (d.back) {
      if (t.kept) bits.push(`${N(t.kept)} left alone`)
      if (t.undoFail) bits.push(`${N(t.undoFail)} couldn’t be put back`)
      if (t.canUndo - t.undoFail - t.kept > 0) bits.push(`ended with ${N(t.canUndo - t.undoFail - t.kept)} to go`)
      return { main: t.undone ? `${titlesWord(t.undone)} put back` : 'No titles put back', rest: bits.map(b => ` · ${b}`).join('') }
    }
    if (t.unsure) bits.push(`${N(t.unsure)} to check on Flickr`)
    if (t.left) bits.push(`${N(t.left)} left alone`)
    if (t.notReached) bits.push(`ended with ${N(t.notReached)} to go`)
    return { main: t.fixed ? `${titlesWord(t.fixed)} fixed` : 'No titles fixed', rest: bits.map(b => ` · ${b}`).join('') }
  }
  const p = d.tags
  if (!p) return { main: '', rest: '' }
  const n = (x?: number): number => x ?? 0
  if (p.missing?.length) bits.push(`missing ${[...new Set(p.missing)].slice(0, 3).map(t => `“${t}”`).join(', ')} on ${photosWord(p.missing.length)}`)
  if (d.back) {
    if (n(p.undoFailed)) bits.push(`${photosWord(n(p.undoFailed))} couldn’t be ${p.adds ? 'undone' : 'put back'}`)
    if (n(p.unsure)) bits.push(`${photosWord(n(p.unsure))} to check on Flickr`)
    if (n(p.leftSince)) bits.push(`${N(n(p.leftSince))} left alone`)
    const left = p.changed - n(p.undoFailed) - n(p.leftSince)
    if (left > 0 && p.state === 'done') bits.push(`ended with ${N(left)} to go`)
    if (p.adds) return { main: p.undone ? `New ${newTags(p) === 1 ? 'tag' : 'tags'} taken off ${photosWord(p.undone)}` : 'No tags taken off', rest: bits.map(b => ` · ${b}`).join('') }
    return { main: p.undone ? `Tags put back on ${photosWord(p.undone)}` : 'No tags put back', rest: bits.map(b => ` · ${b}`).join('') }
  }
  const right = Math.max(0, n(p.skipped) - n(p.othersTags) - n(p.notCarried))
  if (right) bits.push(`${N(right)} already right`)
  if (n(p.othersTags)) bits.push(`${N(n(p.othersTags))} left alone: ${p.othersAny ? 'someone else added tags' : 'someone else’s tag'}`)
  if (n(p.tooMany)) bits.push(`${N(n(p.tooMany))} left alone: 75-tag limit`)
  if (n(p.failed)) bits.push(`${N(n(p.failed))} couldn’t be saved`)
  if (n(p.unsure) + n(p.cutOff)) bits.push(`${N(n(p.unsure) + n(p.cutOff))} to check on Flickr`)
  if (n(p.notReached)) bits.push(`ended with ${N(n(p.notReached))} to go`)
  return { main: p.changed ? `${photosWord(p.changed)} changed` : 'No photos changed', rest: bits.map(b => ` · ${b}`).join('') }
}

/** The question before quitting, counting every edit in the line; '' when nothing would stop. */
export function quitWords(l: EditLine, saving = false): { message: string; detail: string } | null {   // saving: a tag edit goes, whatever the line is about
  const n = inQueue(l).length
  if (saving && l.held) return { message: 'A photo’s tags are being saved', detail: 'Quitting finishes that photo first. The paused edit waits until you open FlickrFetch again and press Resume.' }
  if (l.held || (!l.now && !n)) return null
  const rest = 'The rest waits until you open FlickrFetch again and press Resume.'
  if (!l.now) return { message: `${plural(n, 'edit')} ${n === 1 ? 'is' : 'are'} queued`, detail: rest }
  const { at, of } = lineAt(l.now), titles = l.now.kind === 'titles', off = !titles && l.now.back && !!l.now.tags?.adds, did = l.now.back ? 'put back' : titles ? 'fixed' : 'changed'
  return { message: off ? 'New tags are being taken off' : l.now.back ? `${titles ? 'Titles' : 'Tags'} are being put back` : titles ? 'Titles are being fixed' : 'Tags are being changed',
    detail: `${N(at)} of ${titles ? titlesWord(of) : photosWord(of)} ${at === 1 ? 'is' : 'are'} ${!off && (titles || l.now.back) ? did : 'done'}${n ? `, and ${plural(n, 'more edit')} ${n === 1 ? 'is' : 'are'} queued` : ''}. ${rest}` }
}
