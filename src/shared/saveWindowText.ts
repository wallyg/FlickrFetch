import type { SaveWindowNote, SaveWindowState } from './types'

// The words of the save window (#453, 3.28), in one place so they can be tested and read cold. Agreed in the mock-up, boards 4–6.

/** "187 MB", "1.2 GB" */
export function fileSize(bytes: number): string {
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(1).replace(/\.0$/, '')} GB`
  return `${Math.max(1, Math.round(bytes / 1024 ** 2)).toLocaleString()} MB`
}

/** "Pictures › FlickrFetch › NYC- MSG" for a folder in your home folder; the full path otherwise. */
export function folderText(folder: string, home: string): string {
  const h = home.replace(/\/+$/, '')
  const rest = h && (folder === h || folder.startsWith(`${h}/`)) ? folder.slice(h.length).replace(/^\/+/, '') : folder
  return rest ? rest.split('/').filter(Boolean).join(' › ') : 'your home folder'
}

const dimsText = (d: { width: number; height: number } | null): string => (d ? `${d.width} × ${d.height}` : '')

/** The album or selection in quotes (its name may have a colon of its own, like "NYC: MSG"); "your photostream" as it is */
const named = (s: Pick<SaveWindowState, 'source' | 'sourceKind'>): string => (s.sourceKind === 'photostream' ? s.source : `\u201c${s.source}\u201d`)
const LIST = 'Health Check › Backup › Video originals'

export function headline(s: SaveWindowState): string {
  const where = `Video ${Math.min(s.index + 1, s.total)} of ${s.total} from ${named(s)}`
  if (s.phase === 'signin') return `${where} · sign in to Flickr first`
  if (s.phase === 'saving') return `${where} · saving`
  if (s.phase === 'loading') return `${where} · opening the page`
  // Flickr's Download button is a small ↓ arrow in the corner of its viewer, easy to miss (3.28 UAT note 10); the page also rings it (FLICKR_DOWNLOAD_RING)
  return `${where} · click the ↓ arrow at the bottom right, just below the video`
}

/** A pulsing pink ring around Flickr's own download arrow on the video page (3.28 UAT note 10). Only a style rule added to the page: no script,
 *  and FlickrFetch never presses the button. Flickr marks it with a "download" box and a "Download this…" link; if Flickr changes that, no ring
 *  shows and the words above still say where it is. */
export const FLICKR_DOWNLOAD_RING = `
.engagement-item.download, a[title^="Download this"]:not(.engagement-item.download a) {
  outline: 3px solid #FF0084 !important; outline-offset: 4px !important; border-radius: 50%;
  animation: ff-download-ring 1.4s ease-in-out infinite !important;
}
@keyframes ff-download-ring { 0%, 100% { outline-color: rgba(255, 0, 132, 1); } 50% { outline-color: rgba(255, 0, 132, 0.3); } }
`

export function subline(s: SaveWindowState): string {
  if (s.phase === 'signin') return 'Flickr shows its Download button only when you’re signed in. Sign in on Flickr’s page below. You’ll stay signed in next time.'
  const so = `${s.saved.toLocaleString()} saved so far`
  if (s.phase === 'saving' && s.totalBytes) return `${so} · saving ${fileSize(s.receivedBytes ?? 0)} of ${fileSize(s.totalBytes)}`
  return so
}

export function pageLabel(s: SaveWindowState): string {
  return s.phase === 'signin' ? 'Flickr’s own sign-in page (flickr.com)' : 'Flickr’s video page, signed in'
}

export function savedNote(title: string, dims: { width: number; height: number } | null, bytes: number, where: string, more: boolean): SaveWindowNote {
  const parts = [dimsText(dims), fileSize(bytes)].filter(Boolean).join(' · ')
  return { kind: 'saved', title: `Saved the original of \u201c${title}\u201d`, detail: `${parts}, in ${where}.${more ? ' The next video is open.' : ''}` }
}

export function smallerNote(title: string, dims: { width: number; height: number } | null, bytes: number): SaveWindowNote {
  const what = dims ? `${dimsText(dims)}, ${fileSize(bytes)}` : fileSize(bytes)
  return {
    kind: 'smaller',
    title: `That wasn’t the original of “${title}”`,
    detail: `Flickr sent a smaller copy (${what}). Click Download again and choose Original, the largest size. FlickrFetch deleted the smaller copy. Or press Skip to save this one later.`,
  }
}

export const repeatNote: SaveWindowNote = { kind: 'repeat', title: 'Already saving this video', detail: 'One click on Download is enough.' }
export const otherNote: SaveWindowNote = { kind: 'other', title: 'You downloaded a different video, so it wasn’t saved', detail: 'Click Download on the video shown here.' }
export function failedNote(why: string): SaveWindowNote {
  return { kind: 'failed', title: 'That download didn’t finish', detail: `${why} Click Download again, or press Skip.` }
}
export const nameTakenNote: SaveWindowNote = { kind: 'failed', title: 'A file with this name is already in the folder', detail: 'Settings › Downloads says to skip files that already exist, so this video was skipped. To save its original, move or rename that file, or change the setting, then save this video again.' }

export interface SummaryLine { text: string; tone: 'good' | 'quiet' | 'warn' }
export interface Summary { heading: string; lines: SummaryLine[]; where: string }

/** The finished or stopped card. `where` names the folder (folderText) when every original went to one folder. */
export function summary(s: SaveWindowState, folder: string | null): Summary {
  const saved = s.saved
  const savedLine: SummaryLine = { text: `${saved.toLocaleString()} saved at full quality`, tone: 'good' }
  const inFolder = saved > 0 ? (folder ? `Saved in ${folder}. ` : `Saved in ${s.folders.length.toLocaleString()} folders. `) : ''
  if (s.phase === 'stopped') {
    const left = Math.max(0, s.total - saved)
    const again = s.sourceKind === 'album' ? 'download this album again' : s.sourceKind === 'photostream' ? 'download your photostream again' : 'download these again'
    return {
      heading: `Stopped: ${saved.toLocaleString()} of ${s.total.toLocaleString()} originals saved from ${named(s)}`,
      lines: [savedLine, ...(left > 0 ? [{ text: `${left.toLocaleString()} not saved yet`, tone: 'quiet' as const }] : [])],
      where: inFolder + (left > 0 ? `To finish later, go to ${LIST}, or ${again} (photos you already have can be skipped). You’ll only be asked for the ${left.toLocaleString()} that ${left === 1 ? 'is' : 'are'} left.` : ''),
    }
  }
  const lines: SummaryLine[] = [savedLine]
  if (s.skipped > 0) lines.push({ text: `${s.skipped.toLocaleString()} skipped`, tone: 'quiet' })
  if (s.smaller > 0) lines.push({ text: s.smaller === 1 ? '1 was a smaller copy from Flickr, so it wasn’t saved' : `${s.smaller.toLocaleString()} were smaller copies from Flickr, so they weren’t saved`, tone: 'warn' })
  const left = s.skipped + s.smaller
  return {
    heading: `Saved ${saved.toLocaleString()} of ${s.total.toLocaleString()} originals from ${named(s)}`,
    lines,
    where: inFolder + (left > 0 ? `To save the other ${left.toLocaleString()}, go to ${LIST}.` : ''),
  }
}
