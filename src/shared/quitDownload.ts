import { countOf } from './counts'

// What the quit question says about downloads (#769, 3.46). One question covers edits and downloads both. A download doesn't wait for next time as
// edits do, so it never says that: it says what's saved, that the rest stops, and how to get it later.

export interface DownloadsNow { going: boolean; done: number; total: number; zip: boolean; records: boolean; waiting: number; paused: boolean }
export interface QuitWords { message: string; detail: string }
const N = (n: number): string => n.toLocaleString('en-US')

export function downloadQuitWords(d: DownloadsNow | null): QuitWords | null {
  if (!d) return null
  const left = Math.max(0, d.total - d.done), more = d.waiting > 0 ? ` ${countOf(d.waiting, 'more download')} ${d.waiting === 1 ? 'is' : 'are'} waiting and won’t start.` : ''
  const message = d.paused ? 'A download is paused' : 'Photos are being downloaded'
  // The window is closed, so the next download is waiting for it
  if (!d.going) return { message: d.waiting === 1 ? 'A download is waiting' : `${N(d.waiting)} downloads are waiting`, detail: `If you quit now, ${d.waiting === 1 ? 'it won’t' : 'they won’t'} start.` }
  if (d.total === 0) return { message: 'A download is starting', detail: `Quitting stops it before any photos are saved.${more}` }
  if (d.zip) return { message, detail: `${left > 0 ? `${N(d.done)} of ${countOf(d.total, 'photo')} ${d.done === 1 ? 'is' : 'are'} ready, but the` : 'The'} ZIP isn’t saved yet. If you quit now, no photos from this download are kept.${more}` }
  const rest = left === 0 ? 'Quitting now can leave out the last one.' : `Quitting stops the other ${N(left)}. Photos already saved stay in the folder.`
  return { message, detail: `${N(d.done)} of ${countOf(d.total, 'photo')} ${d.done === 1 ? 'is' : 'are'} done. ${rest}${d.records && left > 0 ? ' To get the rest later, start the download again. When it asks about photos downloaded before, choose Skip those.' : ''}${more}` }
}

/** One box for everything that's going. Null = nothing to ask about. */
export function allQuitWords(parts: readonly (QuitWords | null)[]): QuitWords | null {
  const going = parts.filter((p): p is QuitWords => p !== null)
  if (going.length < 2) return going[0] ?? null
  return { message: 'Quit while FlickrFetch is still working?', detail: going.map(p => `${p.message}. ${p.detail}`).join('\n\n') }
}
