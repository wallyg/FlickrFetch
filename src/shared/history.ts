import type { LineDone, LineKind } from './editLine'

// History's list of what FlickrFetch changed on Flickr (#783, 3.45): what the main process sends and the screen shows, from the approved mock-up
// (docs/mockups/batch-tag-fixes-3.45.html). Undo is decided photo by photo when it runs; the list says only what is known (Vera, rules 23 to 32).

/** Many tags or titles changed together. inQueue: its Undo is going or waits, or the edit itself isn't over, so there's no Undo here. undoneAt: when it was put back, 0 when that isn't known.
 *  rest: how many that Undo left alone and can be tried again. */
export interface GroupChange { how: 'group'; key: string; at: number; done: LineDone; inQueue?: 'undoing' | 'queued' | 'edit'; undoneAt?: number; rest?: number }
/** One photo's title or description, saved on its own. no: why it can't be undone. */
export interface SingleChange { editId: number; photoId: string; at: number; title: string; what: string; undone?: boolean; no?: string }
/** Those saved one after another are one line that opens (Dana, 3.45). */
export interface SinglesChange { how: 'singles'; key: string; at: number; items: SingleChange[] }
export type Change = GroupChange | SinglesChange
export interface ChangesPage { rows: Change[]; more: boolean; restoredAt?: number }   // restoredAt: a backup was restored then, and it doesn't say which titles were fixed together
/** Which photos of an edit were left alone or not saved, and how many of them have left the library since. */
export interface LeftPhoto { id: string; why: string }
export interface LeftPhotos { photos: LeftPhoto[]; gone: number }
export const isLineKind = (v: unknown): v is LineKind => v === 'titles' || v === 'tags'
export const CHANGES_PAGE = 50

/** "Today", "Yesterday", "December 21", or with the year once it isn't this one. */
export function dayWord(at: number, now = Date.now()): string {
  const d = new Date(at), t = new Date(now), start = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((start(t) - start(d)) / 86_400_000)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(d.getFullYear() === t.getFullYear() ? {} : { year: 'numeric' }) })
}
export const timeOf = (at: number): string => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
/** "12 titles, edited one at a time": or photos, when descriptions were changed too. */
export const singlesName = (items: readonly SingleChange[]): string => `${items.length.toLocaleString('en-US')} ${items.every(i => i.what === 'Title edited') ? 'titles' : items.every(i => i.what === 'Description edited') ? 'descriptions' : 'titles and descriptions'}, edited one at a time`
