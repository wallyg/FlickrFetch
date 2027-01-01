import { dialog, BrowserWindow } from 'electron'
import { createWriteStream, unlinkSync, existsSync, writeFileSync, renameSync, readdirSync, statSync, openSync, readSync, closeSync, fstatSync } from 'fs'
import { extname, join } from 'path'
import { pipeline } from 'stream/promises'
import axios from 'axios'
import { Readable, Transform } from 'stream'
import type { ReadableStream as WebReadableStream } from 'stream/web'
import { USER_AGENT } from './userAgent'
import { embedMetadata, shouldSkipGps } from './exiftool'
import { originalDownloadUrl, HELD_BACK_HEADER, pictureSizeFrom, sizeFromFile, isPictureFile, looksLikeText, isStandIn, videoSizeFrom, videoKind, videoTries } from './originals'
import { fetchOriginal, isFlickrWebUrl } from './flickrWeb'
import { largestPhoto } from '../shared/flickrRules'
import type { PhotoSize, PhotoInfo, DownloadSize, DownloadedSize, ConflictBehavior, MetadataSettings } from '../shared/types'
import { logError } from './logSafe'
import { notePicked } from './pickedPaths'
import { freeName, keepOlder, newBook, noteSaved, placeFor, stampOf, type FileBook, type Place, type WhoseFile } from './savePlace'
import { whoseFile } from './whoseFile'
import { savedOriginals } from './database'
import { readVideoDims } from './videoFile'


export function pickSize(sizes: PhotoSize[], downloadSize: DownloadSize): PhotoSize | undefined {
  const videoSizes = sizes.filter((s) => s.media === 'video')
  const photoSizes = sizes.filter((s) => s.media === 'photo')

  if (videoSizes.length > 0) {
    return (
      videoSizes.find((s) => s.label === 'Video Original') ||
      videoSizes.find((s) => s.label === 'Video HD MP4') ||
      videoSizes[videoSizes.length - 1]
    )
  }

  const find = (...labels: string[]) => labels.reduce<PhotoSize | undefined>(
    (found, label) => found ?? photoSizes.find((s) => s.label === label),
    undefined
  )

  switch (downloadSize) {
    case 'xlarge':
      return find('Large 2048', 'Large 1600', 'Large', 'Original') ?? photoSizes[photoSizes.length - 1]
    case 'large':
      return find('Large', 'Large 1600', 'Medium 800', 'Original') ?? photoSizes[photoSizes.length - 1]
    case 'medium':
      return find('Medium 800', 'Medium 640', 'Medium', 'Large') ?? photoSizes[photoSizes.length - 1]
    case 'small':
      return find('Small 320', 'Small', 'Medium') ?? photoSizes[photoSizes.length - 1]
    case 'square':
      return find('Large Square', 'Square') ?? photoSizes[photoSizes.length - 1]
    case 'original':
    default:
      return find('Original') ?? largestPhoto(photoSizes)   // no original on offer: the largest there is (it used to stop at 2048 pixels)
  }
}

// Which size a photo will come down at, to save with its download record. "Limited" = the original was asked for and Flickr
// did not offer it (free accounts only get sizes up to 1024 px), so the copy is smaller than the original.
export function describeSize(sizes: PhotoSize[], downloadSize: DownloadSize = 'original'): DownloadedSize {
  const chosen = pickSize(sizes, downloadSize)
  if (!chosen) return { label: '', width: 0, height: 0, limited: false }
  const limited = downloadSize === 'original' && chosen.media === 'photo' && chosen.label !== 'Original'
  return { label: chosen.label, width: chosen.width, height: chosen.height, limited }
}

// Named "<file>.<ext>.json" so a photo and video sharing a base name get separate sidecars.
export function writeSidecar(filePath: string, info: PhotoInfo, settings: MetadataSettings): void {
  if (!settings.writeSidecarJson) return
  try {
    // Who added a tag is never saved: another member's account and name don't belong in your files (Vera, 3.41)
    const { theirTags: _notSaved, ...own } = info
    const record = shouldSkipGps(info, settings)
      ? { ...own, latitude: null, longitude: null, locationName: undefined }
      : own
    writeFileSync(`${filePath}.json`, JSON.stringify(record, null, 2), 'utf-8')
  } catch (err) {
    logError(`Sidecar JSON write failed`, err)
  }
}

// A download that was cut off (the app was quit or crashed) leaves name.ext.part behind. Once per folder per session, old ones of ours
// (a photo or video extension, untouched for a day) are removed; anything else in the folder is left alone.
const sweptFolders = new Set<string>()
// zipOnly: the folder is one you picked for a ZIP (Downloads, say), where another app's own unfinished files may be, so only ours are looked at.
export function sweepStaleParts(folder: string, zipOnly = false): void {
  const once = `${zipOnly ? 'zip' : 'all'}:${folder}`
  if (sweptFolders.has(once)) return
  sweptFolders.add(once)
  try {
    for (const name of readdirSync(folder)) {
      if (!/\.flickrfetch-part$/i.test(name) && (zipOnly || !/\.(jpe?g|png|gif|webp|tiff?|mp4|mov|m4v|avi)\.part$/i.test(name))) continue   // (the first: a ZIP's)
      const file = join(folder, name)
      if (Date.now() - statSync(file).mtimeMs > 24 * 3600 * 1000) unlinkSync(file)
    }
  } catch { /* the folder may not exist yet or may not be readable: nothing to clean */ }
}

const CONTENT_TYPE_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/tiff': 'tif',
}

function resolveExtension(url: string): string {
  const pathname = new URL(url).pathname
  const rawExt = pathname.split('.').pop()?.toLowerCase() || ''
  // A valid extension is 2–4 alpha chars
  if (/^[a-z]{2,4}$/.test(rawExt)) return rawExt
  // Flickr video play URLs contain /play/ and are always mp4
  if (pathname.includes('/play/')) return 'mp4'
  return 'jpg'
}

// Opens the download. An Original is asked for at Flickr's download link first, with the flickr.com sign-in when there is one (#421): that
// sends the real file (a non-public photo's only when signed in). When Flickr is busy or throttling it waits and asks again, and fails the
// photo if Flickr keeps refusing, rather than settle for the 1024 copy. Only when Flickr does not offer the original there is the
// picture-server address used. `heldBack` = Flickr marked the reply as a smaller copy than the size asked for.
interface OpenedDownload { stream: NodeJS.ReadableStream; totalBytes: number; encoded: boolean; heldBack: boolean; contentType: string; fromDownloadLink: boolean; landedAt: string }   // landedAt: the address the file finally came from, after Flickr's moves (#424)

/** Ways into a download that a test can stand in for, and the Pause signal of the batch it belongs to. */
export interface DownloadHooks {
  pause?: AbortSignal   // Pause pressed: a wait for a busy Flickr stops, and the photo is tried again after Resume
  original?: (chosen: PhotoSize, signal?: AbortSignal, pause?: AbortSignal) => Promise<Response | null>
  whose?: WhoseFile     // how to tell whose file something in the folder is
}
function fromDownloadLink(chosen: PhotoSize, signal?: AbortSignal, pause?: AbortSignal): Promise<Response | null> {
  const link = originalDownloadUrl(chosen)
  return link ? fetchOriginal(link, { signal, pause }) : Promise.resolve(null)
}

// A photo or video is never taken from anywhere but Flickr (videos too since 3.33, #539: Flickr's video links land on live.staticflickr.com): a size Flickr doesn't have has been answered with a move to a "photo unavailable" picture
// on another site, which would be saved in the photo's place (third review, 6 Dec)
export function stayOnFlickr(options: Record<string, unknown>): void {
  const host = String(options.hostname ?? options.host ?? '')
  if (testHosts.includes(host)) return
  if (!isFlickrWebUrl(`https://${host}/`)) throw new Error('Flickr sent a stand-in picture, not this photo. Try again later.')
}
// The tests' pretend Flickr runs on this Mac; nothing in the app ever calls this
let testHosts: string[] = []
export function allowTestRedirects(hosts: string[]): void { testHosts = hosts }

async function openDownload(chosen: PhotoSize, signal?: AbortSignal, hooks: DownloadHooks = {}): Promise<OpenedDownload> {
  const res = await (hooks.original ?? fromDownloadLink)(chosen, signal, hooks.pause)
  if (res?.body) {
    const encoding = (res.headers.get('content-encoding') ?? '').toLowerCase()
    return { stream: Readable.fromWeb(res.body as unknown as WebReadableStream), totalBytes: Number(res.headers.get('content-length') ?? 0), encoded: !!encoding && encoding !== 'identity', heldBack: !!res.headers.get(HELD_BACK_HEADER), contentType: res.headers.get('content-type') ?? '', fromDownloadLink: true, landedAt: res.url || chosen.source }
  }
  const response = await axios<NodeJS.ReadableStream>({
    method: 'GET',
    url: chosen.source,
    responseType: 'stream',
    signal,
    timeout: 60000,   // no answer for a minute: fail instead of hanging
    // The file as it is, not compressed for the trip: then the size Flickr gives is the size of what is saved (fourth review)
    headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity' },
    beforeRedirect: stayOnFlickr
  })
  const encoding = String(response.headers['content-encoding'] ?? '').toLowerCase()
  return { stream: response.data, totalBytes: parseInt(String(response.headers['content-length'] || '0'), 10), encoded: !!encoding && encoding !== 'identity', heldBack: !!response.headers[HELD_BACK_HEADER], contentType: String(response.headers['content-type'] ?? ''), fromDownloadLink: false, landedAt: String((response.request as { res?: { responseUrl?: string } } | undefined)?.res?.responseUrl ?? chosen.source) }
}

/** Opens a download. A video whose size answers "not found" (an old video's app link, #424) is tried at its other sizes, largest first;
 *  anything else that goes wrong fails as before. */
async function openWithFallback(sizes: PhotoSize[], chosen: PhotoSize, signal?: AbortSignal, hooks: DownloadHooks = {}): Promise<OpenedDownload> {
  if (chosen.media !== 'video') return openDownload(chosen, signal, hooks)
  for (const size of videoTries(sizes, chosen)) {
    try { return await openDownload(size, signal, hooks) } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status
      if (status !== 404 && status !== 410) throw err
    }
  }
  throw new Error('Flickr has no copy of this video for apps: every size answered "not found". The original can still be saved from its Flickr page.')
}

/** The width and height of a saved picture, reading only the few bytes needed (not the whole file, and not a fixed 4 MB). */
export function readPictureSize(filePath: string): { width: number; height: number } | null {
  try {
    const fd = openSync(filePath, 'r')
    try {
      const length = fstatSync(fd).size
      return pictureSizeFrom((pos, len) => { const b = Buffer.alloc(len); return b.subarray(0, readSync(fd, b, 0, len, pos)) }, length)
    } finally { closeSync(fd) }
  } catch { return null }
}

function readHead(filePath: string, bytes = 64): Buffer {
  const fd = openSync(filePath, 'r')
  try { const b = Buffer.alloc(bytes); return b.subarray(0, readSync(fd, b, 0, bytes, 0)) } finally { closeSync(fd) }
}

/** Every saved file is checked before it takes the photo's name (third review, 6 Dec): not empty, every byte Flickr said it would send, and a
 *  picture (or for a video, not a web page). A failure removes the half file and fails the photo, so it can be tried again; nothing that
 *  isn't the photo is ever recorded as downloaded. Returns the picture's measured size (null for a video or a kind it can't measure). */
export function checkSavedFile(partPath: string, opened: Pick<OpenedDownload, 'totalBytes' | 'encoded' | 'contentType'>, media: 'photo' | 'video'): { width: number; height: number } | null {
  const bytes = statSync(partPath).size
  if (bytes === 0) throw new Error('Flickr sent an empty file. Try again.')
  if (opened.totalBytes > 0 && !opened.encoded && bytes !== opened.totalBytes) {
    throw new Error(`Flickr sent only part of the file (${bytes.toLocaleString()} of ${opened.totalBytes.toLocaleString()} bytes). Try again.`)
  }
  const head = readHead(partPath)
  if (media === 'photo' ? !isPictureFile(head) : (looksLikeText(head) || /^text\//i.test(opened.contentType))) {
    throw new Error(media === 'photo' ? 'Flickr didn\'t send a picture (it may have sent an error page). Try again later.' : 'Flickr didn\'t send the video (it may have sent an error page). Try again later.')
  }
  return media === 'photo' ? readPictureSize(partPath) : null
}

// The file name extension for what Flickr really sent, when it is a different kind of picture than the address said (a JPEG in place of a
// PNG original, say), so the file opens and takes its metadata. Null when it is the same kind, or not a picture this knows.
export function sentExtension(contentType: string, planned: string): string | null {
  const sent = CONTENT_TYPE_EXT[contentType.split(';')[0].trim().toLowerCase()]
  if (!sent || !sent.match(/^(jpg|png|gif|webp|tif)$/)) return null
  const same = (a: string): string => (a === 'jpeg' ? 'jpg' : a === 'tiff' ? 'tif' : a)
  return same(planned.toLowerCase()) === sent ? null : sent
}

// Fails a download that stops arriving: no data for a minute ends it with an error (the half file is removed and the photo can be tried again),
// instead of waiting forever. Used between Flickr's reply and the file on disk, so it watches every download.
export const STALL_MS = 60000
export function stallGuard(ms: number = STALL_MS): Transform {
  let timer: NodeJS.Timeout | undefined
  const guard: Transform = new Transform({
    transform(chunk, _enc, done) { arm(); done(null, chunk) },
    flush(done) { clearTimeout(timer); done() },
    destroy(err, done) { clearTimeout(timer); done(err) }
  })
  const arm = (): void => { clearTimeout(timer); timer = setTimeout(() => guard.destroy(new Error('Flickr stopped sending the file. Try again.')), ms) }
  arm()
  return guard
}

export async function downloadPhoto(
  sizes: PhotoSize[],
  photoTitle: string,
  win: BrowserWindow,
  signal?: AbortSignal,
  photoInfo?: PhotoInfo,
  metadataSettings?: MetadataSettings,
  downloadSize: DownloadSize = 'original',
): Promise<{ filePath: string; size: DownloadedSize } | null> {
  const chosen = pickSize(sizes, downloadSize)
  if (!chosen) throw new Error('No downloadable size found')

  const ext = resolveExtension(chosen.source)
  const safeName = photoTitle.normalize('NFC').replace(/[/\\:*?"<>|]/g, '_').trim() || 'photo'   // accents joined (#607)
  const fileTypeName = ['mp4', 'mov', 'avi'].includes(ext) ? 'Video' : 'Image'

  const picked = await dialog.showSaveDialog(win, {
    defaultPath: `${safeName}.${ext}`,
    filters: [{ name: fileTypeName, extensions: [ext] }]
  })

  if (picked.canceled || !picked.filePath) return null
  let filePath = notePicked(picked.filePath)

  const opened = await openWithFallback(sizes, chosen, signal)
  const { stream, totalBytes } = opened
  let downloaded = 0

  stream.on('data', (chunk: Buffer) => {
    downloaded += chunk.length
    if (totalBytes > 0) {
      const percent = Math.round((downloaded / totalBytes) * 100)
      win.webContents.send('download:progress', { percent })
    }
  })

  // Written under a temporary name and moved into place only when it is complete, so a failed or cancelled download never
  // damages a file that was already there (overwrite mode) and never leaves half a photo under the real name
  const partPath = `${filePath}.part`
  const asked = describeSize(sizes, downloadSize)
  let actual: { width: number; height: number } | null
  try {
    await pipeline(stream, stallGuard(), createWriteStream(partPath))
    actual = checkSavedFile(partPath, opened, chosen.media)
    if (!opened.heldBack && isStandIn(asked, actual)) throw new Error('Flickr sent a stand-in picture, not this photo. Try again later.')
    // Named for what Flickr really sent, as batch downloads are (#431): a JPEG sent for a PNG original, or a video's real kind
    const planned = extname(filePath).slice(1)
    const kind = chosen.media === 'video' ? videoKind(readHead(partPath), opened.contentType) : sentExtension(opened.contentType, planned)
    if (kind && kind !== planned.toLowerCase()) {
      filePath = freeName(`${filePath.slice(0, filePath.length - extname(filePath).length)}.${kind}`)
    }
    renameSync(partPath, filePath)
  } catch (err) {
    if (existsSync(partPath)) unlinkSync(partPath)
    throw err
  }

  if (photoInfo && metadataSettings) {
    try {
      await embedMetadata(filePath, photoInfo, metadataSettings)
    } catch (err) {
      logError(`ExifTool embedding failed`, err)
    }
    writeSidecar(filePath, photoInfo, metadataSettings)
  }

  win.webContents.send('download:progress', { percent: 100 })

  const size = chosen.media === 'video' ? videoSizeFrom(sizes, opened.landedAt) : sizeFromFile(sizes, asked, opened.heldBack, actual, opened.fromDownloadLink)
  return { filePath, size }
}

export type DownloadOutcome =
  | { status: 'downloaded'; filePath: string; size: DownloadedSize }   // size: what really came down (#421)
  | { status: 'skipped'; reason: 'collision' }
  | { status: 'skipped'; reason: 'larger-kept' }   // the copy already in the folder is larger, so it stayed (#350)
  | { status: 'skipped'; reason: 'size-unavailable' }

export async function downloadToFolder(
  sizes: PhotoSize[],
  filename: string,
  destFolder: string,
  signal?: AbortSignal,
  photoInfo?: PhotoInfo,
  conflictBehavior: ConflictBehavior = 'rename',
  downloadSize: DownloadSize = 'original',
  metadataSettings?: MetadataSettings,
  book: FileBook = newBook(),   // the files saved so far in this download, and whose they are
  hooks: DownloadHooks = {},
): Promise<DownloadOutcome> {
  const chosen = pickSize(sizes, downloadSize)
  if (!chosen) return { status: 'skipped', reason: 'size-unavailable' }

  const photoId = photoInfo?.id ?? '', whose = hooks.whose ?? whoseFile
  const placeAs = (ext: string): Promise<Place> => placeFor({ folder: destFolder, name: filename, ext, photoId, behavior: conflictBehavior, book, whose })
  let ext = resolveExtension(chosen.source)
  sweepStaleParts(destFolder)
  let place = await placeAs(ext)
  if (!place) return { status: 'skipped', reason: 'collision' }

  const opened = await openWithFallback(sizes, chosen, signal, hooks)
  const { stream, contentType } = opened
  // Named for what Flickr really sent, if that is a different kind of picture than planned
  const sent = chosen.media === 'photo' ? sentExtension(contentType, ext) : null
  if (sent) {
    ext = sent
    place = await placeAs(ext)
    if (!place) { (stream as unknown as { destroy?: () => void }).destroy?.(); return { status: 'skipped', reason: 'collision' } }
  }

  // Written under a temporary name and moved into place only when it is complete, so a failed or cancelled download never
  // damages a file that was already there (overwrite mode) and never leaves half a photo under the real name
  const partPath = `${place.path}.part`
  const asked = describeSize(sizes, downloadSize)
  let actual: { width: number; height: number } | null
  let size: DownloadedSize
  let target: string
  try {
    await pipeline(stream, stallGuard(), createWriteStream(partPath))
    actual = checkSavedFile(partPath, opened, chosen.media)
    // A picture asked for at a smaller size that comes down smaller still, with no word from Flickr that it held it back, is a stand-in
    if (!opened.heldBack && isStandIn(asked, actual)) throw new Error('Flickr sent a stand-in picture, not this photo. Try again later.')
    // A video is named for the kind of file it really is (an iPhone original is a .mov, Flickr's copy an .mp4), whatever the address said (#424)
    const kind = chosen.media === 'video' ? videoKind(readHead(partPath), contentType) : null
    if (kind && kind !== ext) { ext = kind; place = await placeAs(ext) }
    // What really came down, checked against the saved file itself (measured before the metadata was written into it). A video by where
    // Flickr's link landed: the original, or Flickr's copy (#424).
    size = chosen.media === 'video' ? videoSizeFrom(sizes, opened.landedAt) : sizeFromFile(sizes, asked, opened.heldBack, actual, opened.fromDownloadLink)
    const moved = await moveIntoPlace({ part: partPath, place, again: () => placeAs(ext), media: chosen.media, label: size.label, photoId, book })
    if (moved.path === null) { unlinkSync(partPath); return { status: 'skipped', reason: moved.why } }
    target = moved.path
  } catch (err) {
    if (existsSync(partPath)) unlinkSync(partPath)
    throw err
  }

  if (photoInfo && metadataSettings) {
    try {
      await embedMetadata(target, photoInfo, metadataSettings)
    } catch (err) {
      logError(`ExifTool batch embed failed`, err)
    }
    writeSidecar(target, photoInfo, metadataSettings)
  }

  savedFiles++
  try { savedBytes += statSync(target).size } catch { /* counted without its size */ }
  return { status: 'downloaded', filePath: target, size }
}

/** Gives a finished file its real name (#350). The folder is looked at once more just before the move, because the name was chosen before the
 *  download: a file that appeared meanwhile is never replaced, and a smaller copy never takes the place of a larger one. */
export async function moveIntoPlace(o: { part: string; place: Place; again: () => Promise<Place>; media: 'photo' | 'video'; label: string; photoId: string; book: FileBook }): Promise<{ path: string } | { path: null; why: 'collision' | 'larger-kept' }> {
  let place = o.place
  const measure = (path: string): { size: { width: number; height: number } | null; bytes: number } => ({ size: o.media === 'video' ? readVideoDims(path) : readPictureSize(path), bytes: statSync(path).size })
  for (let tries = 0; ; tries++) {
    if (!place) return { path: null, why: 'collision' }
    if (stampOf(place.path) === place.replaces) break
    if (tries >= 20) throw new Error('Files in the folder kept changing. Try again.')
    o.book.seen.clear()
    place = await o.again()
  }
  if (place.replaces !== null && keepOlder({ media: o.media, label: o.label, originalSaved: o.media === 'video' && savedOriginals([o.photoId]).has(o.photoId), older: measure(place.path), newer: measure(o.part) })) return { path: null, why: 'larger-kept' }
  renameSync(o.part, place.path)
  noteSaved(o.book, place.path, o.photoId)
  return { path: place.path }
}

// Files and bytes a download has saved so far, for timing downloads (3.26): read and reset when each download starts and ends
let savedFiles = 0
let savedBytes = 0
export function takeSaved(): { files: number; bytes: number } {
  const out = { files: savedFiles, bytes: savedBytes }
  savedFiles = 0
  savedBytes = 0
  return out
}
