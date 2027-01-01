import { basename, join } from 'path'
import { newBook, type FileBook } from './savePlace'
import type { DownloadOutcome } from './downloader'
import { notNoted } from '../shared/batchSummary'
import { apiSizes, downloadsOff } from '../shared/flickrRules'
import type { BatchLogEntry, BatchProgress, DownloadedSize, DownloadSize, FailedPhoto, PhotoInfo, PhotoSize, VideosApart } from '../shared/types'

// One download from its list of photos to its end (3.46). Albums, the Photostream, chosen photos and Discover each had their own copy of this loop;
// now each only says what to download (a Plan), and the rest is here, so a rule about saving, recording or failing holds for all of them.
//   - A ZIP's photos are recorded as downloaded only once the ZIP is saved (#809).
//   - Someone else's photo never goes in the record of your own downloads.
//   - Someone else's photo that Flickr doesn't allow downloading is left out, and counted apart: it isn't a failure, so there is nothing to try again (#632).
//   - How it ended is given back whole, so the bar, the history and Try again all say the same thing (#350).

export interface RunPhoto { id: string; title: string; seq?: number; lastUpdate?: number; thumbnailUrl?: string }
export type VideoNote = { videosLeft?: number; videosHow?: VideosApart['how']; videosNotSaved?: number }

export interface Plan {
  label: string                              // the name on the download bar
  source: string                             // the name in the history
  sourceType: BatchLogEntry['sourceType']
  folder: string                             // where the files go (for a ZIP: where its save box opens)
  photos: RunPhoto[]
  listed: number                             // how many there were before "Skip those" or "changed since" left some out
  others: boolean                            // someone else's photos, from Discover
  peopleSource?: string                      // Discover: whose photos, for its own record
  track: boolean
  size: DownloadSize
  zipName?: string                           // set = saved as one ZIP with this name (no .zip)
  videoNote?: () => VideoNote
}

export interface RunEnv {
  signal: AbortSignal                        // Cancel, Skip to next, sign-out or quitting
  me: string | null                          // the signed-in account
  wait: () => Promise<void>                  // waits while paused
  answered: () => void                       // Flickr answered
  again: (err: unknown) => boolean           // true = this photo is tried again after a pause
  why: (err: unknown, photo: RunPhoto) => Promise<{ gone: boolean; photo: FailedPhoto }>
  look: (id: string) => Promise<[PhotoSize[], PhotoInfo]>
  name: (photo: RunPhoto, info: PhotoInfo, seq: number) => string
  save: (sizes: PhotoSize[], name: string, folder: string, info: PhotoInfo, book: FileBook) => Promise<DownloadOutcome>
  recordMine: (photo: RunPhoto, size: DownloadedSize, path?: string) => void
  recordTheirs: (photo: RunPhoto, source: string) => void
  together: (work: () => void) => void       // many records in one go
  send: (p: BatchProgress) => void
  tempFolder: () => string
  dropTemp: (folder: string) => void
  askZipPlace: (suggested: string) => Promise<string | null>
  askLostZip: (photos: number, problem?: string) => Promise<'place' | 'discard'>
  writeZip: (from: string, to: string, manifest: { source: string; exportedAt: string; photos: { id: string; title: string; filename: string }[] }) => Promise<void>
  problem: (err: unknown) => string          // why it stopped, in words for the person
}

export interface RunEnd {
  how: 'done' | 'canceled' | 'zip-lost' | 'stopped'   // zip-lost: every photo came down, but the ZIP was discarded
  at: number                                 // photos dealt with
  total: number
  saved: number                              // files kept (for a ZIP that wasn't saved: none)
  skipped: number                            // already in the folder
  kept: number                               // the copy in the folder is larger, so it stayed
  unavailable: number
  off: number                                // someone else's, and Flickr doesn't allow downloading it
  failed: (RunPhoto & { reason?: string })[]
  gone: FailedPhoto[]
  left: RunPhoto[]                           // stopped partway: the ones Try again still has to get
  lastFile: string | null
  zip: string | null                         // the saved ZIP
  unrecorded: number                         // saved, but the note that they're downloaded couldn't be written
  problem?: string
}

/** Waits for something, but not past Cancel, sign-out or quitting: a slow answer from Flickr, or a save box left open, never holds those up. */
export function orStop<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(Object.assign(new Error('Stopped.'), { name: 'AbortError' }))
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

const failedNote = (p: RunPhoto & { reason?: string }): FailedPhoto => ({ id: p.id, title: p.title, reason: p.reason, ...(p.seq ? { seq: p.seq } : {}) })
const countsOf = (e: Pick<RunEnd, 'skipped' | 'kept' | 'unavailable' | 'off' | 'failed'>): Partial<BatchProgress> => ({ skippedCount: e.skipped, keptLargerCount: e.kept, skippedSizeUnavailableCount: e.unavailable, noDownloadCount: e.off, failedCount: e.failed.length })

export async function runPlan(plan: Plan, env: RunEnv): Promise<RunEnd> {
  const { photos } = plan, total = photos.length, zip = plan.zipName !== undefined
  const end: RunEnd = { how: 'done', at: 0, total, saved: 0, skipped: 0, kept: 0, unavailable: 0, off: 0, failed: [], gone: [], left: [], lastFile: null, zip: null, unrecorded: 0 }
  const show = (p: Partial<BatchProgress>): void => env.send({ current: end.at, total, albumTitle: plan.label, activeTitle: '', latestTitle: '', latestFilePath: null, status: 'running', ...countsOf(end), savedCount: end.saved, ...p })
  const canceled = (): RunEnd => ({ ...end, how: 'canceled', saved: zip ? 0 : end.saved })
  const stopped = (): boolean => env.signal.aborted
  const packed: { photo: RunPhoto; theirs: boolean; size: DownloadedSize; file: string }[] = []   // in the ZIP's folder, not saved yet
  // Asked of Flickr for each photo: a photo that isn't yours never joins your own downloads, however it got into the list
  const isTheirs = (info: PhotoInfo): boolean => plan.others || !!(info.ownerNsid && env.me && info.ownerNsid !== env.me)
  // The file is saved either way: a note that can't be written (a full disk) is counted and said, and the download goes on
  const record = (photo: RunPhoto, theirs: boolean, size: DownloadedSize, path?: string): void => {
    if (!plan.track) return
    try { if (theirs) env.recordTheirs(photo, plan.peopleSource ?? plan.source); else env.recordMine(photo, size, path) } catch { end.unrecorded++ }
  }
  let temp: string | null = null
  try {
    if (zip) temp = env.tempFolder()
    const folder = temp ?? plan.folder, book = newBook()
    show({ allTitles: photos.map(p => p.title) })
    while (end.at < total) {
      if (!stopped()) await env.wait()
      if (stopped()) return canceled()
      const photo = photos[end.at]
      show({ activeTitle: photo.title })
      let out: DownloadOutcome | null, info: PhotoInfo
      try {
        const [sizes, about] = await orStop(env.look(photo.id), env.signal)
        info = about
        out = isTheirs(info) && downloadsOff(sizes, info.ownerNsid, env.me) ? null : await env.save(apiSizes(sizes, info.ownerNsid, env.me), env.name(photo, info, photo.seq ?? end.at + 1), folder, info, book)
      } catch (err) {
        if ((err as { name?: string }).name === 'AbortError' || stopped()) return canceled()
        if (env.again(err)) continue   // Flickr busy, or paused during a wait: this photo again after Resume
        const why = await orStop(env.why(err, photo), env.signal).catch(() => null)
        if (stopped()) return canceled()
        if (why?.gone) end.gone.push(why.photo); else end.failed.push({ ...photo, seq: photo.seq ?? end.at + 1, reason: why?.photo.reason ?? env.problem(err) })   // the file number stays the same when it's tried again
        end.at++
        show({ latestTitle: photo.title })
        continue
      }
      // From here the photo is dealt with, whatever happens: the list moves on by exactly one
      end.at++
      env.answered()
      if (!out) {
        end.off++
        show({})
      } else if (out.status === 'downloaded') {
        end.saved++
        if (zip) packed.push({ photo, theirs: isTheirs(info), size: out.size, file: basename(out.filePath) })
        else { end.lastFile = out.filePath; record(photo, isTheirs(info), out.size, out.filePath) }
        show({ latestTitle: photo.title, latestFilePath: out.filePath })
      } else {
        if (out.reason === 'size-unavailable') end.unavailable++; else if (out.reason === 'larger-kept') end.kept++; else end.skipped++
        show({})
      }
    }
    if (zip && stopped()) return canceled()   // Cancel during its last photo: no save box
    if (!temp || packed.length === 0) return end
    const place = await saveZip(plan, env, temp, packed.map(p => ({ id: p.photo.id, title: p.photo.title, filename: p.file })))
    if (!place) return { ...end, how: stopped() ? 'canceled' : 'zip-lost', saved: 0 }
    try { env.together(() => { for (const p of packed) record(p.photo, p.theirs, p.size) }) } catch { end.unrecorded = packed.length }
    return { ...end, zip: place, lastFile: place }
  } catch (err) {
    // Nothing above should get here; if it does, the photos not saved yet can be tried again
    return { ...end, how: 'stopped', saved: zip ? 0 : end.saved, left: photos.map((p, i) => ({ ...p, seq: p.seq ?? i + 1 })).filter((p, i) => (zip ? !end.failed.some(f => f.id === p.id) : i >= end.at)), problem: env.problem(err) }
  } finally {
    if (temp) env.dropTemp(temp)
  }
}

/** Asks where the ZIP goes and saves it. Canceling the save box doesn't throw the photos away: it asks first (#809). Null = not saved. */
async function saveZip(plan: Plan, env: RunEnv, from: string, photos: { id: string; title: string; filename: string }[]): Promise<string | null> {
  for (;;) {
    const to = await orStop(env.askZipPlace(join(plan.folder, `${plan.zipName}.zip`)), env.signal).catch(() => null)
    if (env.signal.aborted) return null
    let problem: string | undefined
    if (to) {
      try { await env.writeZip(from, to, { source: plan.source, exportedAt: new Date().toISOString(), photos }); return to } catch (err) { problem = env.problem(err) }
      if (env.signal.aborted) return null
    }
    if (await orStop(env.askLostZip(photos.length, problem), env.signal).catch(() => 'discard') === 'discard' || env.signal.aborted) return null
  }
}

/** The last word on the download bar. */
export function endProgress(plan: Plan, end: RunEnd): BatchProgress {
  return {
    current: end.at, total: end.total, albumTitle: plan.label, activeTitle: '', latestTitle: '', latestFilePath: end.zip,
    status: end.how === 'done' ? 'done' : end.how === 'stopped' ? 'error' : 'cancelled',
    ...countsOf(end), savedCount: end.saved, failedPhotos: end.failed.map(failedNote), gonePhotos: end.gone,
    ...(end.how === 'done' ? { smartFilteredCount: plan.listed - end.total } : {}),
    ...(end.how === 'zip-lost' ? { zipLost: true } : {}),
    ...(end.problem ? { error: end.problem } : {}), ...(end.unrecorded > 0 ? { unrecordedCount: end.unrecorded } : {}), ...(plan.videoNote?.() ?? {}),
  }
}

export const ZIP_LOST = 'ZIP not saved · No photos were kept'
/** The line in Download history. */
export function endLog(plan: Plan, end: RunEnd, now = Date.now()): Omit<BatchLogEntry, 'id'> {
  const partial = end.failed.length + end.skipped + end.kept + end.unavailable + end.off > 0, zipLost = end.how !== 'done' && plan.zipName !== undefined
  return {
    ...(plan.videoNote?.() ?? {}), createdAt: now, source: plan.source, sourceType: plan.sourceType, total: plan.listed, downloaded: end.saved,
    skippedCollision: end.skipped, keptLarger: end.kept, unavailable: end.unavailable + end.off, failed: end.failed.length,
    status: end.how === 'stopped' ? 'error' : end.how !== 'done' ? 'cancelled' : partial ? 'partial' : 'complete',
    ...(end.how === 'done' ? {} : { notTried: end.total - end.at }),
    ...(end.problem || zipLost || end.unrecorded > 0 ? { problem: [end.problem, zipLost ? ZIP_LOST : '', end.unrecorded > 0 ? notNoted(end.unrecorded) : ''].filter(Boolean).join(' ') } : {}),
    failedPhotos: end.failed.map(failedNote), gonePhotos: end.gone,
  }
}

/** The photos Try again would get: the ones that failed, and after a stop partway the rest too. A canceled download has none. */
export const leftToTry = (end: RunEnd): RunPhoto[] => (end.how === 'done' || end.how === 'stopped' ? [...end.failed.map(({ reason: _r, ...p }) => p), ...end.left] : [])
