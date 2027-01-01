import { app, ipcMain, dialog, clipboard, ClipboardItem, nativeImage, ShareMenu } from 'electron'
import type { BrowserWindow } from 'electron'
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { safePngName, staleShareFiles, pickCopySize, pictureType, copiedSmaller, type CopySize } from './shareFile'
import { loadToken } from './auth'
import { getPhotoInfo, getPhotoSizes } from './flickr'
import { apiSizes, downloadsOff, isMine, largestPhoto, linkOnly } from '../shared/flickrRules'
import { originalDownloadUrl, HELD_BACK_HEADER } from './originals'
import { fetchOriginal, FlickrBusyError } from './flickrWeb'
import { notePicked } from './pickedPaths'

// Support for the On This Day collage and card maker: fetching picture bytes for the canvas (Flickr's
// picture servers do not allow a web page to read them directly), saving the result, and copying it.

// Only Flickr's picture servers, and only over https
function allowed(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && (u.hostname === 'staticflickr.com' || u.hostname.endsWith('.staticflickr.com'))
  } catch { return false }
}

const MAX_IMAGE_BYTES = 64 * 1024 * 1024   // the collage asks for display sizes (a few hundred KB); this is only a safety stop

async function fetchImage(url: string): Promise<string | null> {
  if (!allowed(url)) return null
  try {
    // No redirects (the allowlist above only covers the address we were given) and a size cap
    const res = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error', headers: { 'User-Agent': 'FlickrFetch' } })
    const type = res.headers.get('content-type') ?? ''
    // A size Flickr does not have comes back as a small placeholder gif, not as an error
    if (!res.ok || !type.startsWith('image/') || type === 'image/gif') return null
    if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return null
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length > MAX_IMAGE_BYTES) return null
    return `data:${type};base64,${bytes.toString('base64')}`
  } catch { return null }
}

const PNG_PREFIX = 'data:image/png;base64,'

const MAX_ORIGINAL_BYTES = 256 * 1024 * 1024   // an original is usually 5–30 MB; this is only a safety stop
// macOS's own name for a JPEG on the clipboard. Handing over the file as it is takes milliseconds; the Mac turns it into a PNG or TIFF for
// whichever app pastes it. Making a PNG here first took about 3 seconds for a 24-megapixel photo and held up the whole app meanwhile.
const MAC_JPEG = 'electron application/osclipboard;format="public.jpeg"'

const MAC_GIF = 'electron application/osclipboard;format="com.compuserve.gif"'

// smaller: Flickr held back the original and sent its 1024-pixel copy (#421). busy: Flickr kept saying it was busy (too many requests).
export type CopyPhotoResult = 'copied' | 'smaller' | 'none' | 'failed' | 'superseded' | 'busy'

// The picture for Copy photo: an Original from Flickr's download link first, with the flickr.com sign-in when there is one (#421), asking
// twice if Flickr is busy; else the picture-server address (no redirects there). Gives up after three minutes in all. A GIF is fine when it
// is the original itself (a missing size on the picture server comes back as a small placeholder GIF, so other sizes may not be GIFs).
async function fetchForCopy(size: { label: string; width: number; height: number; source: string; media: 'photo' | 'video' }): Promise<Response | null> {
  const signal = AbortSignal.timeout(180000)
  const usable = (r: Response): boolean => { const t = r.headers.get('content-type') ?? ''; return r.ok && t.startsWith('image/') && (t !== 'image/gif' || size.label === 'Original') }
  const link = originalDownloadUrl(size)
  if (link) {
    const r = await fetchOriginal(link, { signal, attempts: 2 })
    if (r) return r
  }
  if (!allowed(size.source)) return null
  const r = await fetch(size.source, { signal, redirect: 'error', headers: { 'User-Agent': 'FlickrFetch' } })
  return usable(r) ? r : null
}

/** Copy photo (side panel Copy menu, right-click on a tile): puts one of the photo's sizes on the clipboard as a picture. */
// Only the newest copy reaches the clipboard: a big original still downloading must not replace a photo copied after it (second review)
let newestCopy = 0

export async function copyPhotoImage(photoId: string, which: CopySize): Promise<CopyPhotoResult> {
  if (!/^\d+$/.test(String(photoId)) || (which !== 'messages' && which !== 'original')) return 'failed'
  const mine = ++newestCopy
  const token = loadToken()
  if (!token) return 'failed'
  try {
    const sizes = await getPhotoSizes(photoId, token)
    // Copying follows the same rules as downloading (#632). Whose photo it is is asked only when that matters: Flickr says no, or gives no original of its own
    const owner = sizes.some(s => s.noDownload || linkOnly(s)) || !sizes.some(s => s.label === 'Original') ? (await getPhotoInfo(photoId, token)).ownerNsid : token.nsid
    if (downloadsOff(sizes, owner, token.nsid)) return 'none'
    const usable = apiSizes(sizes, owner, token.nsid)
    const size = pickCopySize(usable, which) ?? (isMine(owner, token.nsid) ? null : largestPhoto(usable) ?? null)
    if (!size) return 'none'
    const res = await fetchForCopy(size)
    if (!res) return 'failed'
    if (Number(res.headers.get('content-length') ?? 0) > MAX_ORIGINAL_BYTES) return 'failed'
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length > MAX_ORIGINAL_BYTES) return 'failed'
    if (mine !== newestCopy) return 'superseded'   // another copy was asked for meanwhile: that one goes on the clipboard
    const type = pictureType(bytes, res.headers.get('content-type') ?? '')   // from the file itself: a download can be labeled as a plain file
    if (type === 'image/jpeg') {
      await clipboard.write([new ClipboardItem({ [MAC_JPEG]: new Blob([bytes], { type }) })])
    } else if (type === 'image/gif') {
      await clipboard.write([new ClipboardItem({ [MAC_GIF]: new Blob([bytes], { type }) })])   // as it is, so it stays animated where pasted
    } else {
      // PNG originals go in as they are; anything else (a TIFF, say) is turned into a PNG first
      const png = type === 'image/png' ? bytes : new Uint8Array(nativeImage.createFromBuffer(Buffer.from(bytes)).toPNG())
      if (!png.length) return 'failed'
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })])
    }
    return which === 'original' && copiedSmaller(size, bytes, !!res.headers.get(HELD_BACK_HEADER)) ? 'smaller' : 'copied'
  } catch (err) { return err instanceof FlickrBusyError ? 'busy' : 'failed' }
}

export function registerShareIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('share:image', (_e, url: string) => fetchImage(url))
  ipcMain.handle('photo:copyImage', (_e, photoId: string, which: CopySize) => copyPhotoImage(photoId, which))

  ipcMain.handle('share:savePng', async (_e, dataUrl: string, defaultName: string): Promise<string | null> => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_PREFIX)) return null
    const win = getWindow()
    const safeName = safePngName(defaultName)
    const options = { defaultPath: join(app.getPath('downloads'), safeName), filters: [{ name: 'Image', extensions: ['png'] }] }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    notePicked(result.filePath)
    try {
      writeFileSync(result.filePath, Buffer.from(dataUrl.slice(PNG_PREFIX.length), 'base64'))
    } catch (err) {
      const box = { type: 'error' as const, message: 'Couldn’t save the picture', detail: err instanceof Error ? err.message : String(err) }
      if (win) await dialog.showMessageBox(win, box); else await dialog.showMessageBox(box)
      return null
    }
    return result.filePath
  })

  // Electron 45 replaced clipboard.writeImage with the web-style clipboard.write (#292): the picture goes in as a PNG item.
  ipcMain.handle('share:copyImage', async (_e, dataUrl: string): Promise<boolean> => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_PREFIX)) return false
    const img = nativeImage.createFromDataURL(dataUrl)
    if (img.isEmpty()) return false
    try {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })])
      return true
    } catch { return false }
  })

  // The Mac share sheet (Mail, Messages, AirDrop, Notes...). It needs a file, so the picture is written to a folder of its own in the
  // system's temporary files; `x` and `y` are where the Share button sits in the window, so the sheet opens right under it.
  ipcMain.handle('share:shareImage', (_e, dataUrl: string, defaultName: string, x: number, y: number, text?: string): boolean => {
    if (process.platform !== 'darwin') return false
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_PREFIX)) return false
    const win = getWindow()
    if (!win) return false
    try {
      const folder = join(app.getPath('temp'), 'FlickrFetch-share')
      mkdirSync(folder, { recursive: true })
      const now = Date.now()
      const waiting = readdirSync(folder).flatMap(name => { try { return [{ name, changedMs: statSync(join(folder, name)).mtimeMs }] } catch { return [] } })   // a file that vanished meanwhile is skipped
      for (const old of staleShareFiles(waiting, now)) { try { unlinkSync(join(folder, old)) } catch { /* it goes next time */ } }
      const file = join(folder, safePngName(defaultName))
      writeFileSync(file, Buffer.from(dataUrl.slice(PNG_PREFIX.length), 'base64'))
      // The words (links to each year, #267) travel with the picture; a share target that takes only one of them takes the picture
      const words = typeof text === 'string' ? text.trim().slice(0, 5000) : ''
      const menu = new ShareMenu(words ? { filePaths: [file], texts: [words] } : { filePaths: [file] })
      menu.popup({ window: win, x: Math.round(Number.isFinite(x) ? x : 0), y: Math.round(Number.isFinite(y) ? y : 0) })
      return true
    } catch { return false }
  })
}
