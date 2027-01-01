import type { DownloadSize, VideosApart } from '../shared/types'
import { leftToTry, type Plan, type RunEnd, type RunPhoto } from './downloadRun'

// Try again repeats the first download, not a new one like it (#350, 3.46). The app keeps what each ended download was: whose photos, the folder,
// whether records are kept, the size, and whether it's a ZIP. The window sends only its number, and one press uses it up. Before, the window put a
// new download together from the label on the bar, so someone else's photos could end up with yours and a ZIP could replace the first one.

export interface DownloadJob {
  id: string
  type: 'album' | 'selected' | 'discover-user' | 'discover-group' | 'discover-selected'
  albumId?: string
  photos?: RunPhoto[]          // seq: the photo's number in the album or photostream it came from (#432)
  albumTitle: string
  photoCount?: number
  videoCount?: number
  mediaType?: 'photo' | 'video'
  privacyFilter?: string
  track?: boolean
  smartMode?: 'updated' | 'never-downloaded'
  folderName?: string          // 'selected' downloads: the folder inside the download folder ('' = the download folder itself)
  targetFolder?: string        // 'selected' downloads started by Try again: the exact folder the first try used
  sort?: string                // photostream order, so file numbers follow the order that was chosen
  discoverNsid?: string        // user NSID for discover-user batch
  discoverGroupId?: string     // group ID for discover-group batch
  discoverFolder?: string      // target subfolder override
  peopleSource?: string        // Discover: whose photos, for its own record
  collectionPath?: string[]    // folders for collection batch downloads: the collection, then any sub-collection the album sits in
  zipMode?: boolean            // zip all downloads into a single archive
  zipName?: string             // Try again of a ZIP: a name of its own, so the first ZIP isn't offered for replacing
  videos?: VideosApart         // videos left out because of the Videos choice, for the history (#473)
  downloadSize?: DownloadSize  // the Download size when the job was queued: it runs at that size, as the warning about originals assumed (#421)
}
export type NewJob = Omit<DownloadJob, 'id'>

/** A Discover download that failed before its list of photos was read, and can only hold other people's: a group's, or a person's who isn't you. */
export const othersOnly = (job: Pick<NewJob, 'type' | 'discoverNsid'>, me: string | undefined): boolean =>
  job.type === 'discover-group' || (job.type === 'discover-user' && job.discoverNsid !== me)

const AGAIN = 'Try again: '
export const againLabel = (label: string): string => (label.startsWith(AGAIN) ? label : `${AGAIN}${label}`)

/** The download Try again starts, or null when there's nothing to try. No plan: it never got as far as its list of photos, so it's the same one again. */
export function retryOf(job: DownloadJob, plan: Plan | null, end: RunEnd | null): NewJob | null {
  const { id: _id, ...same } = job
  if (!plan || !end) return same
  const photos = leftToTry(end)
  if (photos.length === 0) return null
  const base = { photos, albumTitle: againLabel(plan.label), track: plan.track, downloadSize: plan.size }
  if (plan.others) return { ...base, type: 'discover-selected', discoverFolder: plan.folder, peopleSource: plan.peopleSource }
  const zip = plan.zipName === undefined ? {} : { zipMode: true, zipName: `${plan.zipName.replace(/ \([\d,]+ more\)$/, '')} (${photos.length.toLocaleString('en-US')} more)` }
  return { ...base, type: 'selected', targetFolder: plan.folder, ...zip }
}

/** The ended downloads that can be tried again, newest kept. */
export class RetryShelf {
  private jobs = new Map<string, NewJob>()
  constructor(private readonly most = 50) {}
  put(id: string, job: NewJob): void {
    this.jobs.delete(id); this.jobs.set(id, job)
    for (const old of this.jobs.keys()) { if (this.jobs.size <= this.most) break; this.jobs.delete(old) }
  }
  look(id: unknown): NewJob | null { return typeof id === 'string' ? this.jobs.get(id) ?? null : null }
  /** Takes it off the shelf: a second press finds nothing. */
  take(id: unknown): NewJob | null { const job = this.look(id); if (job) this.jobs.delete(id as string); return job }
  clear(): void { this.jobs.clear() }
}

/** The photos the window asked for, checked: it comes over from the window. */
export function photosFrom(list: unknown): RunPhoto[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((p: unknown): RunPhoto[] => {
    const { id, title, seq, thumbnailUrl } = (p ?? {}) as Record<string, unknown>
    if (typeof id !== 'string' || !/^\d{1,20}$/.test(id)) return []
    return [{ id, title: typeof title === 'string' ? title.slice(0, 2000) : '', ...(typeof seq === 'number' && Number.isInteger(seq) && seq > 0 ? { seq } : {}), ...(typeof thumbnailUrl === 'string' ? { thumbnailUrl } : {}) }]
  })
}
