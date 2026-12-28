import { useEffect, useSyncExternalStore } from 'react'
import { NO_LINE, inQueue, lineLook, type EditLine, type LineDone, type LineItem, type TitlesInLine } from '../../shared/editLine'
import { cleanTag } from '../../shared/tags'

// The one queue of title and tag edits (#765, 3.44), for every screen that shows it: the button at the top of the window, its box, the check boxes and the
// rows. One listener for the whole window. Which titles are in it is read again only when what's in the queue changes, not as each photo is done.

let line: EditLine = NO_LINE
let titles: TitlesInLine = {}
let listening = false, inLineKey = '', asked = 0
const hear = new Set<() => void>()
const tell = (): void => hear.forEach(h => h())

const keyOf = (l: EditLine): string => [l.now?.kind === 'titles' ? `${l.now.id}${l.now.back}${l.now.going}` : '', ...inQueue(l).filter(w => w.kind === 'titles').map(w => w.id)].join('|')
function set(l: EditLine | null): void {
  line = l ?? NO_LINE
  const key = keyOf(line)
  if (key !== inLineKey) {
    inLineKey = key
    const mine = ++asked
    if (key === '') titles = {}
    else void window.flickrAPI.getTitlesInLine().then(t => { if (mine === asked) { titles = t; tell() } }).catch(() => undefined)
  }
  keepSaved(line)
  tell()
}
export async function readEditLine(): Promise<void> { try { set(await window.flickrAPI.getEditLine()) } catch { /* no library list yet */ } }
function listen(): void {
  if (listening) return
  listening = true
  window.flickrAPI.onEditLine(set)
  window.flickrAPI.onTagScanProgress(p => { if (p.phase === 'done') { saved = new Map(); void readEditLine() } })   // which edits the update has covered is the main process's to say
  void readEditLine()
}
const subscribe = (fn: () => void): (() => void) => { hear.add(fn); return () => { hear.delete(fn) } }

export function useEditLine(): EditLine {
  useEffect(listen, [])
  return useSyncExternalStore(subscribe, () => line, () => line)
}
/** Photos whose title is in the queue, or being fixed now: which misspellings, or 'spacing'. */
export function useTitlesInLine(): TitlesInLine {
  useEffect(listen, [])
  return useSyncExternalStore(subscribe, () => titles, () => titles)
}

/** Which tags' rows say Queued, Saving… or Saved to Flickr: every tag an edit takes off, and for one that keeps a tag and adds another (Put both), both. adds: tags being added.
 *  saved: it changed every photo it was for, and the list hasn't been read again since. */
export type RowState = 'queued' | 'going' | 'saved'
/** The tag edits that finished, still 'Saved to Flickr' on their rows after the box is closed, until the library has updated. Undo takes one off again. */
let saved = new Map<string, Pick<LineItem, 'from' | 'to' | 'tagKind'>>()
/** listed: the library has updated since, so a row that's still there needs its button, even while the box's results haven't been closed (code review, 3.44). */
const isSaved = (d: LineDone): boolean => !!d.tags && !d.listed && !d.back && !d.undoing && d.tags.changed > 0 && (d.tags.kind === 'group' ? !!d.tags.savedTags?.length : !lineLook(d) && !d.tags.notReached && !d.tags.missing?.length)
/** Which tags a finished edit saved: of a group, only the ones whose photos all have the new tag, so one photo left alone doesn't hide the rest (Clara, 3.45). */
const doneTags = (d: LineDone): Pick<LineItem, 'from' | 'to' | 'tagKind'> => ({ from: d.tags?.kind === 'group' ? d.tags.savedTags : d.tags?.from, to: d.tags?.to, tagKind: d.tags?.kind })
export function keepSaved(l: EditLine): Map<string, Pick<LineItem, 'from' | 'to' | 'tagKind'>> {
  const next = new Map(saved)
  for (const d of l.finished) if (isSaved(d)) next.set(`${d.ref}`, doneTags(d)); else if (d.kind === 'tags') next.delete(`${d.ref}`)
  for (const w of inQueue(l)) if (w.kind === 'tags' && w.back) next.delete(`${w.ref}`)
  if (l.now?.kind === 'tags' && l.now.back) next.delete(`${l.now.ref}`)
  saved = next
  return saved
}
/** Another library was opened, or it has updated. */
export const forgetSaved = (): void => { saved = new Map() }
export interface TagsInLine { edits: Map<string, RowState>; adds: Map<string, RowState> }
export const ROW_STATE: Record<RowState, { text: string; why: string }> = {
  queued: { text: 'Queued', why: 'This is in the queue. It starts by itself when its turn comes.' },
  going: { text: 'Saving…', why: 'This is being saved to Flickr now' },
  saved: { text: 'Saved to Flickr', why: 'It leaves this list once your library has updated' }
}
export function tagsInLine(l: EditLine, done = saved): TagsInLine {
  const edits: TagsInLine['edits'] = new Map(), adds: TagsInLine['adds'] = new Map()
  const put = (e: Pick<LineItem, 'from' | 'to' | 'tagKind'>, how: RowState): void => {
    const from = e.from ?? [], to = e.to ?? []
    if (e.tagKind === 'add') { for (const t of to) if (!adds.has(cleanTag(t))) adds.set(cleanTag(t), how); return }
    if (e.tagKind === 'group') { for (const t of from) if (!edits.has(cleanTag(t))) edits.set(cleanTag(t), how); return }   // each row of a group speaks for its own tag (#330)
    if (e.tagKind) return   // one photo's tags, or picked photos: the row's own fix is still to do
    for (const t of to.some(x => from.includes(x)) ? [...from, ...to] : from) if (!edits.has(cleanTag(t))) edits.set(cleanTag(t), how)
  }
  const p = l.now?.tags
  if (p && !l.now?.back) put({ from: p.from, to: p.to, tagKind: p.kind }, 'going')
  for (const w of inQueue(l)) if (w.kind === 'tags' && !w.back) put(w, 'queued')
  for (const d of l.finished) if (isSaved(d)) put(doneTags(d), 'saved')
  for (const e of done.values()) put(e, 'saved')
  return { edits, adds }
}

/** Pause becomes Resume in the same spot, and Stop may move on to the next edit, so the second press of a double-click (or a held key) must not count
 *  (Vera, 3.44). Presses that don't count are remembered too, so a held key stays out until it's let go. */
export const SAME_PRESS_MS = 500
export function samePress(last: { current: number }, now = Date.now()): boolean {
  const same = now - last.current < SAME_PRESS_MS
  last.current = now
  return same
}
