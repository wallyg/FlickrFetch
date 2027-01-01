import { app, BrowserWindow, session } from 'electron'
import type { Session } from 'electron'
import { classifyOriginalReply, retryDelayMs, ORIGINAL_ATTEMPTS } from './originals'

// Signed in to flickr.com, for originals of non-public photos (#421). Flickr's download link sends the original of a public photo to
// anyone, but the original of a friends, family or private photo only to someone signed in to flickr.com in a browser. This keeps a
// small browser sign-in of its own, apart from the app's page and from the Flickr permission the app uses for everything else: you sign
// in on Flickr's own page, FlickrFetch never sees your password, and Sign out of flickr.com (Settings > General > Flickr access) clears it.

export const WEB_PARTITION = 'persist:flickr-web'
export const SIGN_IN_PAGE = 'https://www.flickr.com/signin/'
const ACCOUNT_PAGE = 'https://www.flickr.com/account/'

/** Flickr's own web pages and picture servers, over https. The sign-in window goes nowhere else. */
export function isFlickrWebUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && /(^|\.)(flickr\.com|staticflickr\.com)$/i.test(u.hostname)
  } catch { return false }
}

/** True when a page address is one of Flickr's sign-in pages (so not signed in yet). */
export function isSignInPage(url: string): boolean {
  try {
    const u = new URL(url)
    return u.hostname === 'identity.flickr.com' || /^\/(signin|login)(\/|$)/i.test(u.pathname)
  } catch { return true }
}

/** A request with no page behind it: one FlickrFetch made itself (the sign-in window's own page loads have one). */
export function isAppRequest(details: { webContentsId?: number; webContents?: unknown }): boolean {
  return details.webContentsId === undefined && !details.webContents
}

/** What the sign-in window calls itself: the browser it is built on, then FlickrFetch and its version. */
export const webAgent = (browser: string, version: string): string => `${browser.replace(/ (FlickrFetch|flickr-fetch|Electron)\/\S+/gi, '')} FlickrFetch/${version}`

let prepared = false
function web(): Session {
  const s = session.fromPartition(WEB_PARTITION)
  if (!prepared) {
    prepared = true
    // Says it is FlickrFetch, as everything else the app sends to Flickr does (#632), and asks for nothing (camera, location, notifications)
    s.setUserAgent(webAgent(app.userAgentFallback, app.getVersion()))
    s.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    // Requests FlickrFetch makes itself in this sign-in (no page behind them): Flickr only, every step of a redirect included, so an original's
    // download can't be sent anywhere else. Electron doesn't report where a followed redirect ended, so this is where it is enforced.
    s.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: isAppRequest(details) && !isFlickrWebUrl(details.url) })
    })
  }
  return s
}

/** The flickr.com sign-in session, set up (user agent, no permissions, app requests kept on Flickr). The save window shows pages in it (#453). */
export function webSession(): Session { return web() }

/** Fetches a Flickr address with the flickr.com sign-in, when there is one. Redirects are followed only within Flickr. */
export async function webFetch(url: string, signal?: AbortSignal): Promise<Response | null> {
  if (!isFlickrWebUrl(url)) return null
  // Not kept in the sign-in's cache: an original is 5–30 MB, and the archive is the copy that matters (third review)
  const res = await web().fetch(url, { signal, cache: 'no-store', headers: { Accept: 'image/*,*/*' } } as RequestInit)   // (Electron's fetch takes cache; its type leaves it out)
  if (!isFlickrWebUrl(res.url || url)) { await res.body?.cancel(); return null }
  return res
}

/** Reads one of Flickr's own web pages with the flickr.com sign-in (#447: the page of people who follow you). Only Flickr's pages; null when
 *  the address is not Flickr's or a redirect left Flickr. `signedOut` is true when Flickr answered with its sign-in page. */
export async function webPage(url: string, signal?: AbortSignal): Promise<{ text: string; signedOut: boolean } | null> {
  if (!isFlickrWebUrl(url)) return null
  const res = await web().fetch(url, { signal: signal ?? AbortSignal.timeout(20000), cache: 'no-store', headers: { Accept: 'text/html' } } as RequestInit)
  const at = res.url || url
  if (!isFlickrWebUrl(at)) { await res.body?.cancel(); return null }
  if (isSignInPage(at)) { await res.body?.cancel(); return { text: '', signedOut: true } }
  // A page far bigger than Flickr's is not read (Vera's review of 3.31): stop as soon as it passes 5 MB, rather than reading it all first (code review)
  const LIMIT = 5_000_000
  if (Number(res.headers.get('content-length') ?? 0) > LIMIT) { await res.body?.cancel(); return { text: '', signedOut: false } }
  const reader = res.body?.getReader()
  if (!reader) return { text: '', signedOut: false }
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > LIMIT) { await reader.cancel(); return { text: '', signedOut: false } }
    parts.push(value)
  }
  return { text: Buffer.concat(parts).toString('utf8'), signedOut: false }
}

const REPLY_TIMEOUT_MS = 60000   // no answer for a minute: ask again (the file itself is then watched for stalls by whoever reads it)

/** Flickr kept saying it was busy (too many requests, or unavailable), so the original could not be fetched: try again later. */
export class FlickrBusyError extends Error {}
/** Pause was pressed while a download waited for a busy Flickr: the photo is tried again after Resume. */
export class PausedWhileWaitingError extends Error {
  constructor() { super('Paused while waiting for Flickr') }
}

// One "busy until" time for every download (third review, 6 Dec): once Flickr says it is busy, every original waits it out together instead
// of each photo asking again on its own, failing, and the next photo starting over.
let busyUntil = 0
/** How much longer Flickr asked everyone to wait, in milliseconds (0 when it did not). */
export function flickrBusyFor(now = Date.now()): number { return Math.max(0, busyUntil - now) }
/** Forgets the busy time (a test starting fresh). */
export function clearFlickrBusy(): void { busyUntil = 0 }

// The download bar says when a download is waiting on Flickr (#472): told once when a photo starts waiting ('busy' = Flickr said too many
// requests or unavailable; 'no-answer' = no reply or no connection), and null when that photo is done, saved or failed.
export type FlickrWait = 'busy' | 'no-answer'
let waitListener: ((wait: FlickrWait | null) => void) | null = null
export function onFlickrWait(listener: ((wait: FlickrWait | null) => void) | null): void { waitListener = listener }
function tellWait(wait: FlickrWait | null): void {
  try { waitListener?.(wait) } catch { /* the bar must never break a download */ }
}

function wait(ms: number, signal?: AbortSignal, pause?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return }
    if (pause?.aborted) { reject(new PausedWhileWaitingError()); return }
    const done = (): void => { clearTimeout(t); signal?.removeEventListener('abort', stop); pause?.removeEventListener('abort', paused) }
    const t = setTimeout(() => { done(); resolve() }, ms)
    const stop = (): void => { done(); reject(signal?.reason) }
    const paused = (): void => { done(); reject(new PausedWhileWaitingError()) }
    signal?.addEventListener('abort', stop, { once: true })
    pause?.addEventListener('abort', paused, { once: true })
  })
}

export interface FetchOriginalOptions {
  signal?: AbortSignal          // cancel: stops at once
  pause?: AbortSignal           // Pause: stops a wait for a busy Flickr (PausedWhileWaitingError), but not a file already arriving
  attempts?: number
  get?: (url: string, signal?: AbortSignal) => Promise<Response | null>
  replyTimeoutMs?: number
}

/** An original from Flickr's download link (#421). Null when Flickr does not offer it there, so the picture-server address is used. When
 *  Flickr is busy or throttling, or does not answer, it waits and asks again; if it keeps refusing, this fails (so the photo is listed as
 *  failed and can be tried again) rather than settle for the 1024 copy. A cancel stops at once. */
export async function fetchOriginal(link: string, opts: FetchOriginalOptions = {}): Promise<Response | null> {
  const { signal, pause, attempts = ORIGINAL_ATTEMPTS, get = webFetch, replyTimeoutMs = REPLY_TIMEOUT_MS } = opts
  let delay = 0
  let why = ''
  let busy = false
  let waited = false
  try {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const hold = Math.max(delay, flickrBusyFor())
    if (hold > 0) {
      if (!waited) { waited = true; tellWait(busy || why === '' ? 'busy' : 'no-answer') }   // why is '' when the wait is the shared busy hold
      await wait(hold, signal, pause)
    }
    const noAnswer = new AbortController()
    const timer = setTimeout(() => noAnswer.abort(new Error('no answer')), replyTimeoutMs)
    let res: Response | null
    try {
      res = await get(link, signal ? AbortSignal.any([signal, noAnswer.signal]) : noAnswer.signal)
    } catch (err) {
      if (signal?.aborted) throw err
      why = noAnswer.signal.aborted ? 'Flickr did not answer' : 'the connection failed'
      busy = false
      delay = retryDelayMs(attempt, null)
      continue
    } finally {
      clearTimeout(timer)
    }
    if (!res) return null
    const kind = classifyOriginalReply(res.status, res.headers.get('content-type'), res.headers.get('content-disposition'))
    if (kind === 'ok') return res
    await res.body?.cancel().catch(() => { /* already closed */ })
    if (kind === 'not-offered') return null
    why = res.status === 429 ? 'Flickr said too many requests' : `Flickr answered ${res.status}`
    // Only "too many requests" and "unavailable" mean Flickr is busy for everyone; any other server error is this photo's alone (fourth review)
    busy = res.status === 429 || res.status === 503
    delay = retryDelayMs(attempt, res.headers.get('retry-after'))
    if (busy) busyUntil = Math.max(busyUntil, Date.now() + delay)
  }
  const message = `Couldn't get the original: ${why}. Try again later.`
  throw busy ? new FlickrBusyError(message) : new Error(message)
  } finally {
    if (waited) tellWait(null)
  }
}

/** Whether this computer is signed in to flickr.com for originals: 'unknown' when Flickr could not be asked (offline, say). Asks Flickr:
 *  not followed, its account page answers a signed-out visitor with a move to the sign-in page, and a signed-in one with the page itself. */
export async function webSignInState(): Promise<'yes' | 'no' | 'unknown'> {
  try {
    const res = await web().fetch(ACCOUNT_PAGE, { signal: AbortSignal.timeout(15000), redirect: 'manual' })
    await res.body?.cancel()
    if (res.status === 200) return 'yes'
    return res.status >= 300 && res.status < 400 || res.status === 0 ? 'no' : 'unknown'
  } catch (err) {
    // Electron reports the move to the sign-in page as an error, "Redirect was cancelled" (checked 6 Dec); anything else is a failure to ask
    return isRedirectRefusal(err) ? 'no' : 'unknown'
  }
}

/** True for the error Electron gives when a not-followed request is answered with a move elsewhere. */
export function isRedirectRefusal(err: unknown): boolean { return /redirect was cancel/i.test(String(err instanceof Error ? err.message : err)) }

export async function webSignedIn(): Promise<boolean> { return (await webSignInState()) === 'yes' }

let signInWindow: BrowserWindow | null = null
let signingIn: Promise<boolean> | null = null

/** Opens Flickr's own sign-in page in a small window. Resolves when the window closes: true if you are signed in by then. Asked again while
 *  the window is open (Settings, then a download's warning), it brings that window forward and every caller waits for the same answer. */
export function openWebSignIn(parent: BrowserWindow | null): Promise<boolean> {
  if (signingIn && signInWindow && !signInWindow.isDestroyed()) { signInWindow.focus(); return signingIn }
  const mine: Promise<boolean> = new Promise<boolean>(resolve => {
    const win = new BrowserWindow({
      parent: parent ?? undefined, width: 520, height: 760, title: 'Sign in to flickr.com', autoHideMenuBar: true,
      webPreferences: { partition: WEB_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    signInWindow = win
    web()   // user agent and permissions set before the first page loads
    // Flickr's pages only: a link anywhere else does nothing here
    win.webContents.on('will-navigate', (e, url) => { if (!isFlickrWebUrl(url)) e.preventDefault() })
    win.webContents.on('will-redirect', (e, url) => { if (!isFlickrWebUrl(url)) e.preventDefault() })
    win.webContents.setWindowOpenHandler(({ url }) => { if (isFlickrWebUrl(url)) void win.loadURL(url); return { action: 'deny' } })
    // Signed in: Flickr leaves its sign-in pages for flickr.com itself. Check with Flickr, then close the window.
    win.webContents.on('did-navigate', (_e, url) => {
      if (isSignInPage(url) || !isFlickrWebUrl(url)) return
      void webSignedIn().then(ok => { if (ok && !win.isDestroyed()) win.close() })
    })
    win.on('closed', () => { if (signInWindow === win) signInWindow = null; void webSignedIn().then(ok => { if (signingIn === mine) signingIn = null; resolve(ok) }) })
    void win.loadURL(SIGN_IN_PAGE)
  })
  signingIn = mine
  return mine
}

/** Signs this computer out of flickr.com for originals: forgets the browser sign-in and everything that window kept. */
export async function webSignOut(): Promise<void> {
  const s = web()
  await s.clearStorageData()
  await s.clearCache()
}
