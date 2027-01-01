import axios, { type AxiosRequestConfig } from 'axios'
import { apiKey, editCredentials } from './credentials'
import { getOAuthHeader, getOAuthHeaderForPost, loadToken, loadEditToken, clearEditToken, KeyMismatchError, type Identity } from './auth'
import { USER_AGENT } from './userAgent'
import { SignInRevokedError, isSignInRevoked, tokenOfRequest } from './signInCheck'
import { parsePerms } from './editing'
import { BAD_KEY, LookNo, SaidNo, StopEdit } from './flickrSaid'
import type { EditableTag } from './tagEditRun'
import { tagsParam } from '../shared/tagEdit'
import { cleanTag, foldAccents } from '../shared/tags'
import { parseDiscoverQuery } from '../shared/discoverQuery'
import { privacyFlagsFrom } from '../shared/privacy'
import { decodeEntities } from '../shared/description'
import { titleMatcher, checksTitles } from '../shared/titleSearch'
import { RequestLog, MAX_SLOW_DOWN_RETRIES, slowDownWaitMs, isSlowDown } from './requestLog'
import type { SignInCheck, FlickrTokenData, FlickrUser, FlickrPhoto, PhotoPage, PhotoSize, PhotoInfo, TheirTag, FlickrAlbum, AlbumPage, FlickrCollection, FlickrSet, CameraExif, PhotoSearchParams, DiscoverUser, DiscoverContact, DiscoverGroup } from '../shared/types'

// Every Flickr call goes through this client: a request that gets no answer for 30 seconds fails instead of hanging
const http = axios.create({ timeout: 30000 })

// What this computer has asked Flickr for (shown in Settings), and what to do when Flickr says slow down: wait, then try the same request again
export const flickrHttp = http   // (for the tests)
export const requestLog = new RequestLog()
http.interceptors.request.use(config => {
  if (typeof config.url === 'string' && config.url.startsWith(FLICKR_API_BASE_URL)) requestLog.record(config.url, (config as Retryable).__identity === 'edit' ? 'own' : 'shared')
  return config
})

// When Flickr says the sign-in itself has been taken back (the app's access removed on Flickr, or another sign-in replaced it), any signed call can
// tell. The one place that cares signs the person out and shows the sign-in page, instead of each screen showing Flickr's raw error (#316).
let takenBackHandler: ((token: string) => void) | null = null
export function onSignInTakenBack(handler: (token: string) => void): void { takenBackHandler = handler }
function noticeTakenBack(config: { headers?: unknown } | undefined, status: number | undefined, data: unknown): void {
  if (!takenBackHandler || !isSignInRevoked(status, data)) return
  const headers = config?.headers as { Authorization?: unknown; get?: (n: string) => unknown } | undefined
  const token = tokenOfRequest(headers?.Authorization ?? headers?.get?.('Authorization'))
  if (token) takenBackHandler(token)   // a public call carries no token, and cannot be refused for one
}
http.interceptors.response.use(
  res => { noticeTakenBack(res.config, res.status, res.data); return res },
  (err: unknown) => { const e = err as { config?: { headers?: unknown }; response?: { status?: number; data?: unknown } }; noticeTakenBack(e.config, e.response?.status, e.response?.data); throw err }
)
type Retryable = AxiosRequestConfig & { __slowDownTries?: number; __identity?: Identity }
http.interceptors.response.use(undefined, async (err: unknown) => {
  const e = err as { config?: Retryable; response?: { status?: number; headers?: Record<string, string> } }
  if (!e.config || !isSlowDown(e.response?.status)) throw err
  requestLog.recordSlowDown()
  const attempt = e.config.__slowDownTries ?? 0
  if (attempt >= MAX_SLOW_DOWN_RETRIES) {
    const stopped = new Error(`Flickr is asking us to slow down. Wait a minute, then try again.`) as Error & { response?: unknown }
    stopped.response = e.response   // the status stays readable for code that looks at it
    throw stopped
  }
  await new Promise(r => setTimeout(r, slowDownWaitMs(attempt, e.response?.headers?.['retry-after'])))
  // A signed request carries a one-time number, so the same request is signed again rather than sent as it was
  const retry: Retryable = { ...e.config, __slowDownTries: attempt + 1 }
  const identity = e.config.__identity ?? 'read'
  const token = identity === 'edit' ? loadEditToken() : loadToken()
  if (e.config.headers && 'Authorization' in e.config.headers) {
    if (!token || typeof e.config.url !== 'string') throw err   // signed out while waiting
    retry.headers = { ...e.config.headers, ...getOAuthHeader(e.config.url, (e.config.method ?? 'get').toUpperCase(), token, identity) } as typeof e.config.headers
  }
  return http(retry)
})

// A title search that Flickr can't answer by itself (its text search also matches tags and descriptions) reads up to this many pages of 100 results,
// keeping only the photos whose title (or description) really has the words (3.37)
const OPERATOR_SEARCH_PAGES = 10

const descriptionOf = (r: Record<string, unknown>): string => {
  const d = r.description as { _content?: string } | string | undefined
  return decodeEntities(typeof d === 'string' ? d : d?._content ?? '')
}

/** Keeps the records whose title (and, for Title or description, description) match the search; every record when there's no title search. */
function keepTitleMatches<T extends Record<string, unknown>>(records: T[], search: PhotoSearchParams | undefined): T[] {
  if (!checksTitles(search?.query)) return records
  const matches = titleMatcher(search?.operator, search?.query ?? '')
  return records.filter(r => matches(String(r.title ?? ''), descriptionOf(r)))
}

/** Reads pages of a title search until the end or OPERATOR_SEARCH_PAGES, and returns every match as one page that says how far it got. */
async function collectTitleMatches(read: (page: number) => Promise<{ photos: FlickrPhoto[]; pages: number; checked: number }>): Promise<PhotoPage> {
  const matches: FlickrPhoto[] = []
  const seen = new Set<string>()
  let pg = 1, pages = 1, checked = 0
  do {
    const r = await read(pg)
    pages = r.pages
    checked += r.checked
    for (const p of r.photos) if (!seen.has(p.id)) { seen.add(p.id); matches.push(p) }
    pg++
  } while (pg <= Math.min(pages, OPERATOR_SEARCH_PAGES))
  return { photos: matches, page: 1, pages: 1, total: matches.length, checked, capped: pages > OPERATOR_SEARCH_PAGES }
}

const FLICKR_API_BASE = 'https://www.flickr.com/services/rest/'
const FLICKR_API_BASE_URL = FLICKR_API_BASE
const DEFAULT_AVATAR = 'https://www.flickr.com/images/buddyicon.gif'

interface FlickrPersonResponse {
  id: string
  nsid: string
  iconfarm: number
  iconserver: string
  ispro: number
  datecreate?: string
  photos?: { firstdate?: string | { _content: string }; firstdatetaken?: string; count?: number }
}

function buildAvatarUrl(person: FlickrPersonResponse): string {
  if (!person.iconserver || person.iconserver === '0') {
    return DEFAULT_AVATAR
  }
  return `https://farm${person.iconfarm}.staticflickr.com/${person.iconserver}/buddyicons/${person.nsid}.jpg`
}

/** The key a call is made with: the built-in one for viewing, the one saved in Settings for editing. */
function keyFor(identity: Identity): string {
  if (identity === 'read') return apiKey()
  const own = editCredentials()
  if (!own) throw new Error('Editing needs a Flickr key of your own. Add one first.')
  return own.key
}

/** What Flickr allows this sign-in to do, or null when Flickr could not be asked or the answer was not understood. */
export async function checkTokenPerms(tokenData: FlickrTokenData, identity: Identity = 'read'): Promise<'read' | 'write' | null> {
  try {
    const url =
      `${FLICKR_API_BASE}` +
      `?method=flickr.auth.oauth.checkToken` +
      `&api_key=${encodeURIComponent(keyFor(identity))}` +
      `&oauth_token=${encodeURIComponent(tokenData.accessToken)}` +
      `&format=json` +
      `&nojsoncallback=1`
    const response = await http.get(url, { headers: { ...getOAuthHeader(url, 'GET', tokenData, identity), 'User-Agent': USER_AGENT }, __identity: identity } as Retryable)
    return parsePerms(response.data)
  } catch {
    return null
  }
}

const EDIT_KEY_CHANGED = 'Your key and your editing sign-in no longer match, so editing is off. Turn on editing again in Settings, then pick up where it left off.'

const EDIT_KEY_REFUSED = 'Flickr didn’t accept the key FlickrFetch uses, so nothing more was changed. Check the key in Settings, then pick up where it left off.'
/** An answer that would be the same for every photo, so the whole edit stops at once: no permission, or a key Flickr doesn't accept (#795). */
async function stopFor(code: number | undefined, tokenData: FlickrTokenData): Promise<StopEdit | null> {
  if (code === 98 || code === 99) return editRefused(tokenData)
  return code !== undefined && BAD_KEY.has(code) ? new StopEdit(EDIT_KEY_REFUSED) : null
}

/** Flickr refused a call made with the editing sign-in. If Flickr confirms that this sign-in can no longer edit, it is forgotten, so Settings shows editing
 *  as off and offers to turn it on again (signing out would not help: the editing sign-in is kept through it). One odd answer is not enough to drop it. */
async function editRefused(tokenData: FlickrTokenData): Promise<StopEdit> {
  const check = await checkSignIn(tokenData, 'edit')
  const gone = check.state === 'taken-back' || (check.state === 'valid' && check.perms === 'read')
  if (!gone) return new StopEdit('Flickr refused the editing sign-in. Wait a minute, then pick up where it left off.')
  if (loadEditToken()?.accessToken === tokenData.accessToken) clearEditToken()
  return new StopEdit('Flickr has taken back the permission to edit, so editing is now off. Turn on editing again in Settings, then pick up where it left off.')
}

interface EditInfo {
  owner?: { nsid?: string }
  dates?: { lastupdate?: number | string }
  title?: { _content?: string }
  description?: { _content?: string }
  tags?: { tag?: { id?: string; raw?: string; _content?: string; machine_tag?: number | string; author?: string; authorname?: string }[] }
}

/** One photo as Flickr has it now, asked with the editing sign-in, so what is about to be changed is what is read. */
async function getInfoForEdit(photoId: string, tokenData: FlickrTokenData): Promise<EditInfo> {
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.photos.getInfo` +
    `&api_key=${encodeURIComponent(keyFor('edit'))}` +
    `&photo_id=${encodeURIComponent(photoId)}` +
    `&format=json` +
    `&nojsoncallback=1`
  try {
    const response = await http.get(url, { headers: { ...getOAuthHeader(url, 'GET', tokenData, 'edit'), 'User-Agent': USER_AGENT }, __identity: 'edit' } as Retryable)
    if (isSignInRevoked(response.status, response.data)) throw await editRefused(tokenData)
    if (response.data.stat !== 'ok') {
      const { code, message } = response.data as { code?: number; message?: string }, stop = await stopFor(code, tokenData)
      throw stop ?? (code === undefined ? new Error(`Flickr said: ${message ?? 'no answer'}`) : new LookNo(`Flickr said: ${message ?? 'no answer'}`, code))
    }
    return (response.data.photo ?? {}) as EditInfo
  } catch (err) {
    if (err instanceof StopEdit) throw err
    if (err instanceof KeyMismatchError) throw new StopEdit(EDIT_KEY_CHANGED)
    const e = err as { response?: { status?: number; data?: unknown } }
    if (isSignInRevoked(e.response?.status, e.response?.data)) throw await editRefused(tokenData)
    if (e.response?.status === 429) throw new StopEdit('Flickr is asking us to slow down. Wait a minute, then pick up where it left off.')
    throw err
  }
}

/** The tags on a photo that someone other than its owner added (#657). A tag with no author isn't listed: it can't be told whose it is. Machine tags are left out. */
export function theirTags(tags: unknown, owner: string): TheirTag[] {
  if (!owner || !Array.isArray(tags)) return []
  return (tags as { raw?: string; author?: string; authorname?: string; machine_tag?: number | string }[])
    .filter(t => t.raw && t.author && t.author !== owner && Number(t.machine_tag) !== 1)
    .map(t => ({ tag: String(t.raw), by: String(t.author), name: plainName(t.authorname) }))
}
/** Another member's name, safe to show in a sentence: no hidden or direction-changing characters, at most 60 letters (Vera, 3.41 H3). */
export const plainName = (v: unknown): string => {
  const s = [...String(v ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim()]
  return s.length > 60 ? `${s.slice(0, 59).join('')}…` : s.join('')
}

/** Every tag on a photo as Flickr has it: the spelling it was given, machine tags included, and who added it. Editing needs all of them, because writing a list replaces the whole list. */
export async function getTagsForEdit(photoId: string, tokenData: FlickrTokenData): Promise<EditableTag[]> {
  return (await getTagsAndOwnerForEdit(photoId, tokenData)).tags
}

/** The same, with whose photo it is, so a tag edit never writes to someone else's photo (Vera, 3.38). */
export async function getTagsAndOwnerForEdit(photoId: string, tokenData: FlickrTokenData): Promise<{ tags: EditableTag[]; owner: string; lastUpdate: number; theirs: TheirTag[] }> {
  const info = await getInfoForEdit(photoId, tokenData)
  const tags = info.tags?.tag
  return {
    tags: Array.isArray(tags) ? tags.map(t => ({ raw: String(t.raw ?? ''), machine: Number(t.machine_tag) === 1, author: String(t.author ?? ''), id: String(t.id ?? ''), clean: String(t._content ?? '') })).filter(t => t.raw !== '') : [],
    owner: String(info.owner?.nsid ?? ''),
    lastUpdate: Number(info.dates?.lastupdate) || 0,
    theirs: theirTags(tags, String(info.owner?.nsid ?? ''))
  }
}

/** A photo's title and description as Flickr has them now, and whose photo it is (#337). */
export async function getTextForEdit(photoId: string, tokenData: FlickrTokenData): Promise<{ title: string; description: string; owner: string }> {
  const info = await getInfoForEdit(photoId, tokenData)
  return { title: String(info.title?._content ?? ''), description: String(info.description?._content ?? ''), owner: String(info.owner?.nsid ?? '') }
}

/** Which of the wanted photos Flickr's search lists under this tag, among your own photos (private ones included). Reads until all are found or the results end.
 *  Only looks, so it uses the viewing key and sign-in. */
export async function ownPhotoIdsWithTag(tag: string, wanted: ReadonlySet<string>, tokenData: FlickrTokenData): Promise<Set<string>> {
  const found = new Set<string>()
  for (let page = 1; ; page++) {
    const url = `${FLICKR_API_BASE}?method=flickr.photos.search` +
      `&api_key=${encodeURIComponent(apiKey())}&user_id=${encodeURIComponent(tokenData.nsid)}` +
      `&tags=${encodeURIComponent(cleanTag(tag))}&per_page=500&page=${page}&format=json&nojsoncallback=1`
    const r = await signedGet(url, tokenData)
    if (r.data.stat !== 'ok') throw new Error(`Flickr said: ${r.data.message ?? 'no answer'}`)
    for (const p of (r.data.photos?.photo ?? []) as { id: string }[]) if (wanted.has(String(p.id))) found.add(String(p.id))
    if (found.size === wanted.size || page >= Number(r.data.photos?.pages ?? 0)) return found
  }
}

/** Sends one change with the editing sign-in. Signed again on each try, since a signed request carries a one-time number. said: words for a Flickr error code that means something particular for this method. */
async function postForEdit(method: string, params: Record<string, string>, tokenData: FlickrTokenData, said: Record<number, string> = {}): Promise<void> {
  const fields: Record<string, string> = { method, api_key: keyFor('edit'), ...params, format: 'json', nojsoncallback: '1' }
  for (let attempt = 0; ; attempt++) {
    requestLog.record(`${FLICKR_API_BASE}?method=${method}`, 'own')
    try {
      const response = await axios.post(FLICKR_API_BASE, new URLSearchParams(fields).toString(), {
        timeout: 30000,
        headers: { ...getOAuthHeaderForPost(FLICKR_API_BASE, fields, tokenData, 'edit'), 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' }
      })
      if (isSignInRevoked(response.status, response.data)) throw await editRefused(tokenData)
      const data = response.data as { stat?: string; code?: number; message?: string }
      if (data.stat === 'ok') return
      const stop = await stopFor(data.code, tokenData)
      if (stop) throw stop
      const known = data.code === undefined ? undefined : said[data.code]
      if (known) throw new SaidNo(known, data.code)
      throw data.code === undefined ? new Error(`Flickr said: ${data.message ?? 'no answer'}`) : new SaidNo(`Flickr said: ${data.message ?? 'no answer'}`, data.code)
    } catch (err) {
      if (err instanceof StopEdit) throw err
      if (err instanceof KeyMismatchError) throw new StopEdit(EDIT_KEY_CHANGED)
      const e = err as { response?: { status?: number; data?: unknown; headers?: Record<string, string> } }
      if (isSignInRevoked(e.response?.status, e.response?.data)) throw await editRefused(tokenData)
      if (isSlowDown(e.response?.status)) {
        requestLog.recordSlowDown()
        if (attempt >= MAX_SLOW_DOWN_RETRIES) throw new StopEdit('Flickr is asking us to slow down. Wait a minute, then pick up where it left off.')
        await new Promise(r => setTimeout(r, slowDownWaitMs(attempt, e.response?.headers?.['retry-after'])))
        continue
      }
      throw err
    }
  }
}

/** Writes a photo's whole tag list (flickr.photos.setTags replaces the list). */
export async function setPhotoTags(photoId: string, tags: readonly string[], tokenData: FlickrTokenData): Promise<void> {
  await postForEdit('flickr.photos.setTags', { photo_id: photoId, tags: tagsParam(tags) }, tokenData, { 2: TAG_LIMIT_MESSAGE })
}

export const TAG_LIMIT_MESSAGE = 'This photo already has 75 tags, the most Flickr allows.'
/** Adds tags to a photo, leaving every other tag as it is (3.38 fix pass). All or nothing; a tag the photo already has in any spelling is left as it is. */
export async function addPhotoTags(photoId: string, tags: readonly string[], tokenData: FlickrTokenData): Promise<void> {
  await postForEdit('flickr.photos.addTags', { photo_id: photoId, tags: tagsParam(tags) }, tokenData, { 2: TAG_LIMIT_MESSAGE })
}

/** Removes one tag from a photo by its full id, read from that photo just now (3.38 fix pass). */
export async function removePhotoTag(tagId: string, tokenData: FlickrTokenData): Promise<void> {
  await postForEdit('flickr.photos.removeTag', { tag_id: tagId }, tokenData)
}

/** Writes a photo's title, description or both (flickr.photos.setMeta). Only what is given is sent: Flickr leaves the other as it is (#393). */
export async function setPhotoText(photoId: string, text: { title?: string; description?: string }, tokenData: FlickrTokenData): Promise<void> {
  const params: Record<string, string> = { photo_id: photoId }
  if (text.title !== undefined) params.title = text.title
  if (text.description !== undefined) params.description = text.description
  await postForEdit('flickr.photos.setMeta', params, tokenData)
}

/** Asks Flickr whether this sign-in is still good, and says why in words when it is not (for App health). */
export async function checkSignIn(tokenData: FlickrTokenData, identity: Identity = 'read'): Promise<SignInCheck> {
  const key = keyFor(identity)
  const keyHint = key.slice(-4)
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.auth.oauth.checkToken` +
    `&api_key=${encodeURIComponent(key)}` +
    `&oauth_token=${encodeURIComponent(tokenData.accessToken)}` +
    `&format=json` +
    `&nojsoncallback=1`
  try {
    const response = await http.get(url, { headers: { ...getOAuthHeader(url, 'GET', tokenData, identity), 'User-Agent': USER_AGENT }, __identity: identity } as Retryable)
    if (isSignInRevoked(response.status, response.data)) return { state: 'taken-back', keyHint }
    const perms = parsePerms(response.data)
    if (perms) return { state: 'valid', perms, keyHint }
    const data = response.data as { stat?: string; code?: number; message?: string }
    return { state: 'unknown', message: `Flickr said: ${data.message ?? 'no answer'}${data.code !== undefined ? ` (code ${data.code})` : ''}`, keyHint }
  } catch (err) {
    if (err instanceof KeyMismatchError) return { state: 'key-mismatch', keyHint }
    const e = err as { response?: { status?: number; data?: unknown } }
    if (isSignInRevoked(e.response?.status, e.response?.data)) return { state: 'taken-back', keyHint }
    return { state: 'unknown', message: "Couldn't reach Flickr.", keyHint }
  }
}

export async function getUserInfo(tokenData: FlickrTokenData): Promise<FlickrUser> {
  let avatarUrl = DEFAULT_AVATAR
  let isPro: boolean | undefined   // stays unknown when the lookup fails, so a failed lookup is never taken for a free account
  let memberSince: number | undefined   // stays unknown when the lookup fails (never the current year by default)

  try {
    const url =
      `${FLICKR_API_BASE}` +
      `?method=flickr.people.getInfo` +
      `&api_key=${encodeURIComponent(apiKey())}` +
      `&user_id=${encodeURIComponent(tokenData.nsid)}` +
      `&format=json` +
      `&nojsoncallback=1`

    const authHeader = getOAuthHeader(url, 'GET', tokenData)
    const response = await http.get(url, {
      headers: { ...authHeader, 'User-Agent': USER_AGENT }
    })

    if (isSignInRevoked(response.status, response.data)) throw new SignInRevokedError()
    if (response.data.stat === 'ok') {
      const person: FlickrPersonResponse = response.data.person
      avatarUrl = buildAvatarUrl(person)
      isPro = person.ispro === 1
      const rawDate = person.datecreate || person.photos?.firstdate
      const dateTs = rawDate && typeof rawDate === 'object' ? rawDate._content : rawDate
      if (dateTs && dateTs !== '0') {
        memberSince = new Date(parseInt(dateTs, 10) * 1000).getFullYear()
      }
    }
  } catch (err) {
    // A sign-in that Flickr no longer accepts is reported; anything else (offline, busy) falls through with defaults
    if (err instanceof KeyMismatchError) throw err   // the call was never made: the sign-in does not belong to the key in use
    const failed = err as { response?: { status?: number; data?: unknown } }
    if (err instanceof SignInRevokedError || isSignInRevoked(failed.response?.status, failed.response?.data)) throw new SignInRevokedError()
  }

  return {
    nsid: tokenData.nsid,
    username: tokenData.username,
    realname: tokenData.realname,
    avatarUrl,
    isPro,
    memberSince
  }
}

/** The day before a YYYY-MM-DD date, as YYYY-MM-DD (#324). */
export function dayBefore(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return day
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1))
  return d.toISOString().slice(0, 10)
}

export async function getPhotoInfo(photoId: string, tokenData: FlickrTokenData): Promise<PhotoInfo> {
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.photos.getInfo` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&photo_id=${encodeURIComponent(photoId)}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  const photo = response.data.photo

  // Tags: filter out machine tags (Flickr internal), use raw (user-typed) value
  const rawTags = photo.tags?.tag
  const tags: string[] = Array.isArray(rawTags)
    ? rawTags
        .filter((t: { machine_tag: number }) => !t.machine_tag)
        .map((t: { raw: string }) => t.raw)
    : []

  // Date: skip if Flickr marked it as unknown
  const dateTaken =
    photo.dates?.takenunknown === '1' ? null : (photo.dates?.taken ?? null)

  // GPS: only if both coords are present and valid
  let latitude: number | null = null
  let longitude: number | null = null
  if (photo.location?.latitude != null && photo.location?.longitude != null) {
    const lat = parseFloat(photo.location.latitude)
    const lon = parseFloat(photo.location.longitude)
    // Flickr uses exactly 0, 0 for "no location" (and for a failed lookup), so it is never written into a file or sidecar as a real place
    if (!isNaN(lat) && !isNaN(lon) && !(lat === 0 && lon === 0)) {
      latitude = lat
      longitude = lon
    }
  }

  const isPrivate =
    photo.visibility?.ispublic === 0 &&
    photo.visibility?.isfriend === 0 &&
    photo.visibility?.isfamily === 0

  let locationName: string | undefined
  if (photo.location) {
    const seen = new Set<string>()
    const parts: string[] = []
    for (const field of ['locality', 'region', 'country']) {
      const val: string | undefined = photo.location[field]?._content
      if (val && !seen.has(val)) { seen.add(val); parts.push(val) }
    }
    if (parts.length > 0) locationName = parts.join(', ')
  }

  return {
    id: photo.id,
    title: photo.title?._content ?? '',
    description: photo.description?._content ?? '',
    tags,
    dateTaken,
    latitude,
    longitude,
    locationName,
    ownerName: photo.owner?.realname || photo.owner?.username || '',
    ownerPathAlias: photo.owner?.path_alias || photo.owner?.nsid || '',
    license: photo.license ?? '0',
    isPrivate,
    isPublic: photo.visibility?.ispublic === 1,
    // On your own photos only: which tags someone else added (#657). Nothing is kept for other people's photos (Vera, 3.41)
    ...(tokenData.nsid && photo.owner?.nsid === tokenData.nsid && theirTags(rawTags, tokenData.nsid).length ? { theirTags: theirTags(rawTags, tokenData.nsid) } : {}),
    ownerNsid: String(photo.owner?.nsid ?? ''),   // whose photo it is: Find by photo ID opens someone else's photo as Discover does (#435)
    media: photo.media === 'video' ? 'video' : 'photo',
    ...(Number(photo.dates?.posted) > 0 ? { datePosted: Number(photo.dates.posted) } : {}),
    ...(Number(photo.dates?.lastupdate) > 0 ? { lastUpdate: Number(photo.dates.lastupdate) } : {}),
    ...(photo.visibility ? { visibility: { ispublic: Number(photo.visibility.ispublic) || 0, isfriend: Number(photo.visibility.isfriend) || 0, isfamily: Number(photo.visibility.isfamily) || 0 } } : {}),
  }
}

// Follow Flickr's video redirect chain and return the final streamable CDN URL.
// Flickr "play" URLs redirect to vp.flickr.com with the secret as implicit auth.
// We fetch only bytes 0-0 so we don't download the video, just resolve the final URL.
// Only Flickr's own https addresses are followed; anything else is handed back untouched
function isFlickrHttps(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && /(^|\.)(flickr\.com|staticflickr\.com)$/i.test(u.hostname)
  } catch { return false }
}

export async function resolveVideoUrl(sourceUrl: string): Promise<string> {
  if (!isFlickrHttps(sourceUrl)) return sourceUrl
  try {
    const response = await http.get(sourceUrl, {
      maxRedirects: 10,
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': USER_AGENT,
        'Range': 'bytes=0-0',
      },
      validateStatus: (s) => s < 400 || s === 416,
    })
    const finalUrl = (response.request as { res?: { responseUrl?: string } })?.res?.responseUrl
    return finalUrl ?? sourceUrl
  } catch {
    return sourceUrl
  }
}

export async function getPhotoSizes(photoId: string, tokenData: FlickrTokenData): Promise<PhotoSize[]> {
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.photos.getSizes` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&photo_id=${encodeURIComponent(photoId)}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  return parseSizes(response.data)
}

/** The sizes in Flickr's answer, and whether it says the photo may be downloaded (#632). Only a plain 0 means no: anything else, or no answer, is a yes. */
export function parseSizes(data: { sizes: { size: Record<string, string>[]; candownload?: unknown } }): PhotoSize[] {
  const off = data.sizes.candownload === 0 || data.sizes.candownload === '0'
  return data.sizes.size.map((s) => ({
    label: s.label,
    width: Number(s.width),
    height: Number(s.height),
    source: s.source,
    media: (s.media === 'video' ? 'video' : 'photo') as 'photo' | 'video',
    ...(off ? { noDownload: true as const } : {})
  }))
}

export async function getAlbums(tokenData: FlickrTokenData, page: number = 1): Promise<AlbumPage> {
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.photosets.getList` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&user_id=${encodeURIComponent(tokenData.nsid)}` +
    `&primary_photo_extras=${encodeURIComponent('url_q')}` +
    `&per_page=500` +
    `&page=${page}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  const data = response.data.photosets
  const albums = (data.photoset as Record<string, unknown>[]).map((s) => {
    const extras = s.primary_photo_extras as Record<string, string> | undefined
    const server = s.server as string
    const primary = s.primary as string
    const secret = s.secret as string
    const coverPhotoUrl = extras?.url_q
      ?? `https://live.staticflickr.com/${server}/${primary}_${secret}_q.jpg`
    const title = (s.title as { _content: string })?._content ?? 'Untitled'
    const description = (s.description as { _content: string })?._content ?? ''
    return {
      id: String(s.id),
      title,
      description,
      photoCount: Number(s.photos),
      videoCount: Number(s.videos ?? 0),
      coverPhotoUrl,
      ...(Number(s.date_create) ? { created: Number(s.date_create) } : {})
    }
  })

  return {
    albums,
    page: Number(data.page),
    pages: Number(data.pages),
    total: Number(data.total)
  }
}

export async function getPublicAlbumPhotos(albumId: string, ownerNsid: string, tokenData: FlickrTokenData, page: number = 1): Promise<PhotoPage> {
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.photosets.getPhotos` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&photoset_id=${encodeURIComponent(albumId)}` +
    `&user_id=${encodeURIComponent(ownerNsid)}` +
    `&extras=${encodeURIComponent('url_q,url_m,date_taken,date_upload,last_update,media,ispublic,isfriend,isfamily,tags,license,description')}` +
    `&per_page=100` +
    `&page=${page}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  const data = response.data.photoset
  const photos: FlickrPhoto[] = (data.photo as Record<string, string>[]).map((p) => ({
    id: p.id,
    title: p.title || 'Untitled',
    thumbnailUrl: p.url_q || '',
    url_m: p.url_m || undefined,
    width_m: p.width_m ? Number(p.width_m) : undefined,
    height_m: p.height_m ? Number(p.height_m) : undefined,
    dateTaken: p.datetaken || '',
    media: (p.media === 'video' ? 'video' : 'photo') as 'photo' | 'video',
    tags: p.tags ? (p.tags as string).split(' ').filter(Boolean) : [],
    lastUpdate: p.lastupdate ? Number(p.lastupdate) : undefined,
    license: p.license,
    description: descriptionOf(p),   // for Title or description, searched within the album (3.37)
    ...privacyFlagsFrom(p),   // who can see it, as Flickr says (#505)
  }))

  return { photos, page: Number(data.page), pages: Number(data.pages), total: Number(data.total) }
}

export async function getAlbumPhotos(albumId: string, tokenData: FlickrTokenData, page: number = 1, mediaType?: 'photo' | 'video'): Promise<PhotoPage> {
  const mediaParam = mediaType ? `&media=${mediaType === 'photo' ? 'photos' : 'videos'}` : ''
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.photosets.getPhotos` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&photoset_id=${encodeURIComponent(albumId)}` +
    `&user_id=${encodeURIComponent(tokenData.nsid)}` +
    `&extras=${encodeURIComponent('url_q,url_m,date_taken,date_upload,last_update,media,ispublic,isfriend,isfamily,tags,license,description')}` +
    `&per_page=100` +
    `&page=${page}` +
    `${mediaParam}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  const data = response.data.photoset
  const photos: FlickrPhoto[] = (data.photo as Record<string, string>[]).map((p) => ({
    id: p.id,
    title: p.title || 'Untitled',
    thumbnailUrl: p.url_q || '',
    url_m: p.url_m || undefined,
    width_m: p.width_m ? Number(p.width_m) : undefined,
    height_m: p.height_m ? Number(p.height_m) : undefined,
    dateTaken: p.datetaken || '',
    media: (p.media === 'video' ? 'video' : 'photo') as 'photo' | 'video',
    datePosted: p.dateupload || undefined,
    ispublic: p.ispublic != null ? Number(p.ispublic) : undefined,
    isfriend: p.isfriend != null ? Number(p.isfriend) : undefined,
    isfamily: p.isfamily != null ? Number(p.isfamily) : undefined,
    tags: p.tags ? (p.tags as string).split(' ').filter(Boolean) : [],
    lastUpdate: p.lastupdate ? Number(p.lastupdate) : undefined,
    license: p.license,
    description: descriptionOf(p),   // for Title or description, searched within the album (3.37)
  }))

  return {
    photos,
    page: Number(data.page),
    pages: Number(data.pages),
    total: Number(data.total)
  }
}

function parseCollection(raw: Record<string, unknown>): FlickrCollection {
  const subCollections = (raw.collection as Record<string, unknown>[] | undefined) ?? []
  const sets = (raw.set as Record<string, unknown>[] | undefined) ?? []
  return {
    id: String(raw.id),
    title: String(raw.title ?? ''),
    description: String(raw.description ?? ''),
    iconUrl: String(raw.iconlarge ?? raw.iconsmall ?? ''),
    coverUrls: [],
    collections: subCollections.map(parseCollection),
    sets: sets.map((s): FlickrSet => ({
      id: String(s.id),
      title: String(s.title ?? 'Untitled'),
      description: String(s.description ?? '')
    }))
  }
}

// Walk a collection tree and fill in iconUrl + coverUrls from the cover map.
// For sub-collections: take one cover from each sub-collection first (spread),
// so the mosaic represents different sub-collections rather than 4 from the same one.
function collectCovers(col: FlickrCollection, coverMap: Map<string, string>, limit: number): string[] {
  const urls: string[] = []

  // Direct sets first
  for (const s of col.sets) {
    if (urls.length >= limit) break
    const url = coverMap.get(s.id)
    if (url) urls.push(url)
  }

  if (urls.length >= limit) return urls

  // One from each sub-collection (spread), then fill extras
  const subFirsts = col.collections
    .map(sub => collectCovers(sub, coverMap, limit)[0])
    .filter((u): u is string => u !== undefined)

  for (const url of subFirsts) {
    if (urls.length >= limit) break
    urls.push(url)
  }

  return urls
}

function enrichCollectionCovers(collections: FlickrCollection[], coverMap: Map<string, string>, albums: Map<string, FlickrAlbum>): FlickrCollection[] {
  return collections.map((col) => {
    const coverUrls = collectCovers(col, coverMap, 4)
    const firstCover = coverUrls[0] ?? ''
    return {
      ...col,
      iconUrl: firstCover || col.iconUrl,
      coverUrls,
      sets: col.sets.map((s) => {
        const a = albums.get(s.id)
        return { ...s, coverPhotoUrl: coverMap.get(s.id) ?? '', ...(a ? { photoCount: a.photoCount, videoCount: a.videoCount, created: a.created } : {}) }
      }),
      collections: enrichCollectionCovers(col.collections, coverMap, albums)
    }
  })
}

export async function getCollectionTree(tokenData: FlickrTokenData): Promise<FlickrCollection[]> {
  const treeUrl =
    `${FLICKR_API_BASE}` +
    `?method=flickr.collections.getTree` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&user_id=${encodeURIComponent(tokenData.nsid)}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(treeUrl, 'GET', tokenData)
  const response = await http.get(treeUrl, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  const topLevel = (response.data.collections?.collection as Record<string, unknown>[] | undefined) ?? []
  const tree = topLevel.map(parseCollection)

  // Fetch album covers so we can show them on collection cards and sets
  try {
    const first = await getAlbums(tokenData, 1)
    const allAlbums = [...first.albums]
    for (let p = 2; p <= first.pages; p++) {
      const next = await getAlbums(tokenData, p)
      allAlbums.push(...next.albums)
    }
    const coverMap = new Map<string, string>(allAlbums.map((a) => [a.id, a.coverPhotoUrl]))
    return enrichCollectionCovers(tree, coverMap, new Map(allAlbums.map(a => [a.id, a])))
  } catch {
    return tree
  }
}

// Flickr's tag search cannot find tags typed with some accented letters (é, ã, ñ, ç…) when it is
// given the accented spelling: "québec" returns nothing while "quebec" finds the photos. Tags with
// macrons (ō) or non-Latin letters (日本) are found as typed. So each accented tag in a search is
// checked once (a one-photo probe) and, if Flickr doesn't understand it as typed, sent without its
// accents. The answer is remembered for half an hour and forgotten after a tag rescan. The plain-letter
// search also returns photos tagged with the plain spelling ("Montreal" as well as "Montréal"), so those
// searches ask for each photo's tags and the extras are dropped again here, leaving exactly the photos
// that carry the tags that were asked for.
const FOLD_MEMORY_MS = 30 * 60 * 1000
const foldChoice = new Map<string, { folded: boolean; at: number }>()   // "owner|tag" -> sent without accents?
const droppedExtras = new Map<string, number>()

export function clearTagSearchMemory(): void {
  foldChoice.clear()
  droppedExtras.clear()
}

export async function signedGet(url: string, tokenData: FlickrTokenData): Promise<{ data: Record<string, any> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  return http.get(url, { headers: { ...authHeader, 'User-Agent': USER_AGENT }, timeout: 30000 })
}

async function searchUnderstandsTag(tokenData: FlickrTokenData, ownerId: string, tag: string): Promise<boolean> {
  const url = `${FLICKR_API_BASE}?method=flickr.photos.search` +
    `&api_key=${encodeURIComponent(apiKey())}&user_id=${encodeURIComponent(ownerId)}` +
    `&tags=${encodeURIComponent(tag)}&per_page=1&format=json&nojsoncallback=1`
  const r = await signedGet(url, tokenData)
  return r.data.stat === 'ok' && Number(r.data.photos?.total) > 0
}

// Decide, tag by tag, which spelling to send. `folded` is true when any tag was sent without accents.
async function resolveTagQuery(tokenData: FlickrTokenData, ownerId: string, tagQuery: string | undefined): Promise<{ query: string | undefined; folded: boolean }> {
  if (!tagQuery) return { query: tagQuery, folded: false }
  const sent: string[] = []
  let folded = false
  for (const tag of tagQuery.split(',').map(t => t.trim()).filter(Boolean)) {
    const plain = foldAccents(tag)
    if (plain === tag) { sent.push(tag); continue }
    const key = `${ownerId}|${tag}`
    let choice = foldChoice.get(key)
    if (!choice || Date.now() - choice.at > FOLD_MEMORY_MS) {
      choice = { folded: !(await searchUnderstandsTag(tokenData, ownerId, tag)), at: Date.now() }
      foldChoice.set(key, choice)
    }
    if (choice.folded) { sent.push(plain); folded = true } else sent.push(tag)
  }
  return folded ? { query: sent.join(','), folded } : { query: tagQuery, folded: false }
}

interface TagSearchResult { response: { data: Record<string, any> }; folded: boolean } // eslint-disable-line @typescript-eslint/no-explicit-any

// buildUrl(tags, withTags): withTags asks Flickr to include each photo's tags (needed to trim extras)
async function searchWithTagFallback(
  tokenData: FlickrTokenData, ownerId: string, tagQuery: string | undefined, buildUrl: (tags: string | undefined, withTags: boolean) => string
): Promise<TagSearchResult> {
  const { query, folded } = await resolveTagQuery(tokenData, ownerId, tagQuery)
  return { response: await signedGet(buildUrl(query, folded), tokenData), folded }
}

// Keep only photos that really carry the requested tag(s); returns the total Flickr should be
// reported with, which settles on the exact figure once every page has been read.
function trimToRequestedTags<T extends Record<string, string>>(
  records: T[], search: PhotoSearchParams | undefined, sort: string, page: number, flickrTotal: number, folded: boolean
): { records: T[]; total: number } {
  if (!folded || !search?.tagQuery) return { records, total: flickrTotal }
  const wanted = search.tagQuery.split(',').map(cleanTag).filter(Boolean)
  const kept = records.filter(r => {
    const have = new Set((r.tags ?? '').split(' ').filter(Boolean).map(cleanTag))
    return search.tagMode === 'all' ? wanted.every(t => have.has(t)) : wanted.some(t => have.has(t))
  })
  const key = JSON.stringify([search, sort])
  if (droppedExtras.size > 100) droppedExtras.clear()
  const dropped = (page === 1 ? 0 : droppedExtras.get(key) ?? 0) + (records.length - kept.length)
  droppedExtras.set(key, dropped)
  return { records: kept, total: Math.max(flickrTotal - dropped, kept.length) }
}

// Early-morning photos (#324): Flickr's search files some photos (seen on a video taken at 4:43 AM) under the day before the date taken it shows,
// so a range that starts on that day missed them. The search asks for exactly the range chosen; one more small read of the day before, as
// Flickr files it, picks up the photos whose date taken, as written, is in the range, and the total counts them. Photos Flickr files inside the
// range whose date taken is outside it are left out, and the total drops by them too. Kept per search, so later pages agree with the first
const edgeState = new Map<string, { extras: FlickrPhoto[]; dropped: Map<number, number> }>()   // dropped: per page, so a page read again isn't counted twice
/** Sign out forgets the early-morning search memory, which can hold the last account's photos (Vera, 3.32 release pass). */
export function clearEarlyMorning(): void { edgeState.clear() }
export const EDGE_PER_PAGE = 500
export function edgeDates(dateMin: string): { min: string; max: string } {
  const d = dayBefore(dateMin)
  return { min: d, max: `${d} 23:59:59` }
}
export async function withEarlyMorning(
  key: string, search: PhotoSearchParams | undefined, sort: string, page: number,
  base: PhotoPage, readEdge: () => Promise<FlickrPhoto[]>
): Promise<PhotoPage> {
  if (search?.dateField !== 'taken' || !search.dateMin) return base
  const min = search.dateMin
  const max = search.dateMax || '9999-12-31'
  const inRange = (p: FlickrPhoto): boolean => { const d = p.dateTaken.slice(0, 10); return !d || (d >= min && d <= max) }
  const k = JSON.stringify([key, search, sort])
  if (edgeState.size > 100) edgeState.clear()
  let st = edgeState.get(k)
  if (page === 1 || !st) {
    let extras: FlickrPhoto[] = []
    try { extras = (await readEdge()).filter(p => !!p.dateTaken && inRange(p)) } catch { extras = [] }   // a failed extra read leaves the search as Flickr gave it
    st = { extras, dropped: new Map() }
    edgeState.set(k, st)
  }
  const kept = base.photos.filter(inRange)
  st.dropped.set(page, base.photos.length - kept.length)
  const droppedAll = [...st.dropped.values()].reduce((n, x) => n + x, 0)
  const ids = new Set(kept.map(p => p.id))
  const add = st.extras.filter(p => !ids.has(p.id))
  // They are the earliest photos of the range, so newest-taken-first puts them on the last page; every other order on the first
  const last = sort === 'date-taken-desc'
  const here = add.length > 0 && (last ? page >= base.pages : page === 1)
  const photos = here ? (last ? [...kept, ...add] : [...add, ...kept]) : kept
  return {
    photos,
    page: base.page || page,
    pages: Math.max(base.pages, photos.length > 0 ? 1 : 0),
    total: Math.max(base.total - droppedAll + st.extras.length, photos.length)
  }
}

export async function getPhotos(tokenData: FlickrTokenData, page: number = 1, sort: string = 'date-posted-desc', search?: PhotoSearchParams): Promise<PhotoPage> {
  if (!checksTitles(search?.query)) return readOwnPage(tokenData, page, sort, search)
  return collectTitleMatches(pg => readOwnPage(tokenData, pg, sort, search).then(r => ({ photos: r.photos, pages: r.pages, checked: r.checked ?? r.photos.length })))
}

// One page of your own photos from Flickr; a title search keeps only its matches and says how many results it looked at (`checked`)
async function readOwnPage(tokenData: FlickrTokenData, page: number, sort: string, search?: PhotoSearchParams): Promise<PhotoPage> {
  // Flickr's plain "my photos" call cannot rank by interestingness; its search call can
  const useSearch = !!(search?.query || search?.tagQuery || search?.dateMin || search?.dateMax) || sort.startsWith('interestingness')

  const buildUrl = (tagQuery: string | undefined, withTags: boolean, edge = false): string => {
    let url: string
    if (useSearch) {
      url =
        `${FLICKR_API_BASE}` +
        `?method=flickr.photos.search` +
        `&api_key=${encodeURIComponent(apiKey())}` +
        `&user_id=${encodeURIComponent(tokenData.nsid)}` +
        `&extras=${encodeURIComponent('url_q,url_m,date_taken,date_upload,last_update,media,ispublic,isfriend,isfamily,license' + (withTags ? ',tags' : '') + (search?.operator === 'desc' ? ',description' : ''))}` +
        `&sort=${encodeURIComponent(sort)}` +
        `&per_page=${edge ? EDGE_PER_PAGE : 100}` +
        `&page=${edge ? 1 : page}` +
        `&format=json` +
        `&nojsoncallback=1`

      if (search?.query) {
        url += `&text=${encodeURIComponent(search.query)}`
      }
      if (tagQuery) {
        url += `&tags=${encodeURIComponent(tagQuery)}&tag_mode=${search?.tagMode ?? 'any'}`
      }
      if (search?.dateField === 'taken' && edge && search.dateMin) {
        const e = edgeDates(search.dateMin)   // the day before, for early-morning photos (#324, withEarlyMorning)
        url += `&min_taken_date=${encodeURIComponent(e.min)}&max_taken_date=${encodeURIComponent(e.max)}`
      } else if (search?.dateField === 'taken') {
        if (search?.dateMin) url += `&min_taken_date=${encodeURIComponent(search.dateMin)}`
        if (search?.dateMax) url += `&max_taken_date=${encodeURIComponent(search.dateMax + ' 23:59:59')}`
      } else if (search?.dateField === 'posted') {
        if (search?.dateMin) {
          const ts = Math.floor(new Date(search.dateMin + 'T00:00:00').getTime() / 1000)
          url += `&min_upload_date=${ts}`
        }
        if (search?.dateMax) {
          const ts = Math.floor(new Date(search.dateMax + 'T23:59:59').getTime() / 1000)
          url += `&max_upload_date=${ts}`
        }
      }
    } else {
      url =
        `${FLICKR_API_BASE}` +
        `?method=flickr.people.getPhotos` +
        `&api_key=${encodeURIComponent(apiKey())}` +
        `&user_id=${encodeURIComponent(tokenData.nsid)}` +
        `&extras=${encodeURIComponent('url_q,url_m,date_taken,date_upload,last_update,media,ispublic,isfriend,isfamily,license')}` +
        `&sort=${encodeURIComponent(sort)}` +
        `&per_page=100` +
        `&page=${page}` +
        `&format=json` +
        `&nojsoncallback=1`
    }
    return url
  }

  const { response, folded } = await searchWithTagFallback(tokenData, tokenData.nsid, search?.tagQuery, buildUrl)

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  const data = response.data.photos
  const trimmed = trimToRequestedTags(data.photo as Record<string, string>[], search, sort, page, Number(data.total), folded)
  const toPhoto = (p: Record<string, string>): FlickrPhoto => ({
    id: p.id,
    title: p.title || 'Untitled',
    thumbnailUrl: p.url_q || '',
    url_m: p.url_m || undefined,
    width_m: p.width_m ? Number(p.width_m) : undefined,
    height_m: p.height_m ? Number(p.height_m) : undefined,
    dateTaken: p.datetaken || '',
    media: (p.media === 'video' ? 'video' : 'photo') as 'photo' | 'video',
    datePosted: p.dateupload || undefined,
    ispublic: p.ispublic != null ? Number(p.ispublic) : undefined,
    isfriend: p.isfriend != null ? Number(p.isfriend) : undefined,
    isfamily: p.isfamily != null ? Number(p.isfamily) : undefined,
    lastUpdate: p.lastupdate ? Number(p.lastupdate) : undefined,
    license: p.license,
  })
  const photos: FlickrPhoto[] = keepTitleMatches(trimmed.records, search).map(toPhoto)

  const result: PhotoPage = { photos, page: Number(data.page), pages: Number(data.pages), total: trimmed.total, checked: trimmed.records.length }
  if (checksTitles(search?.query)) return result   // title-checked pages: collected by getPhotos
  return withEarlyMorning(tokenData.nsid, search, sort, page, result, async () => {
    const edge = await searchWithTagFallback(tokenData, tokenData.nsid, search?.tagQuery, (t, w) => buildUrl(t, w, true))
    if (edge.response.data.stat !== 'ok') return []
    const recs = edge.response.data.photos.photo as Record<string, string>[]
    return trimToRequestedTags(recs, search, `${sort}#edge`, 1, recs.length, edge.folded).records.map(toPhoto)
  })
}

export async function getPhotoExif(photoId: string, tokenData: FlickrTokenData): Promise<CameraExif> {
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.photos.getExif` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&photo_id=${encodeURIComponent(photoId)}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') return {}

  const photo = response.data.photo
  const result: CameraExif = {}

  if (photo.camera) result.camera = String(photo.camera)

  const exifList: Array<{ tag: string; raw?: { _content: string }; clean?: { _content: string } }> =
    Array.isArray(photo.exif) ? photo.exif : []

  for (const entry of exifList) {
    const val = entry.clean?._content || entry.raw?._content
    if (!val) continue
    const tag = entry.tag
    if (!result.lens && (tag === 'LensModel' || tag === 'Lens' || tag === 'LensInfo')) {
      result.lens = val
    } else if (!result.aperture && (tag === 'FNumber' || tag === 'Aperture')) {
      result.aperture = val.startsWith('f/') || val.startsWith('F/') ? val : `f/${val}`
    } else if (!result.shutterSpeed && (tag === 'ExposureTime' || tag === 'ShutterSpeedValue')) {
      result.shutterSpeed = val
    } else if (!result.iso && (tag === 'ISO' || tag === 'ISOSpeedRatings')) {
      result.iso = val
    } else if (!result.focalLength && tag === 'FocalLength') {
      result.focalLength = val
    }
  }

  return result
}

// ---- Discover ----

function buildAvatarUrlFromParts(nsid: string, iconfarm: string | number, iconserver: string): string {
  if (iconfarm && iconserver && iconserver !== '0') {
    return `https://farm${iconfarm}.staticflickr.com/${iconserver}/buddyicons/${nsid}.jpg`
  }
  return DEFAULT_AVATAR
}

function mapPublicPhotos(photos: Record<string, string>[]): FlickrPhoto[] {
  return photos.map(p => ({
    id: p.id,
    title: p.title || 'Untitled',
    thumbnailUrl: p.url_q || '',
    url_m: p.url_m || undefined,
    width_m: p.width_m ? Number(p.width_m) : undefined,
    height_m: p.height_m ? Number(p.height_m) : undefined,
    dateTaken: p.datetaken || '',
    media: (p.media === 'video' ? 'video' : 'photo') as 'photo' | 'video',
    datePosted: p.dateupload || undefined,
    lastUpdate: p.lastupdate ? Number(p.lastupdate) : undefined,
    tags: p.tags ? (p.tags as string).split(' ').filter(Boolean) : [],
    license: p.license,
    ...privacyFlagsFrom(p),   // who can see it, as Flickr says (#505)
  }))
}

export async function findDiscoverUser(query: string, tokenData: FlickrTokenData): Promise<DiscoverUser> {
  const wanted = parseDiscoverQuery(query)
  let nsid: string | null = wanted.kind === 'nsid' ? wanted.nsid : null

  // Try flickr.urls.lookupUser (handles path aliases and links to their page or one of their photos)
  if (!nsid && wanted.kind === 'name') {
    try {
      const lookupUrl = `${FLICKR_API_BASE}?method=flickr.urls.lookupUser` +
        `&api_key=${encodeURIComponent(apiKey())}` +
        `&url=${encodeURIComponent('https://www.flickr.com/photos/' + encodeURIComponent(wanted.name) + '/')}` +
        `&format=json&nojsoncallback=1`
      const authHeader = getOAuthHeader(lookupUrl, 'GET', tokenData)
      const r = await http.get(lookupUrl, { headers: { ...authHeader, 'User-Agent': USER_AGENT } })
      if (r.data.stat === 'ok') nsid = r.data.user.id
    } catch { /* fall through */ }
  }

  // Fall back to flickr.people.findByUsername
  if (!nsid) {
    const findUrl = `${FLICKR_API_BASE}?method=flickr.people.findByUsername` +
      `&api_key=${encodeURIComponent(apiKey())}` +
      `&username=${encodeURIComponent(wanted.kind === 'name' ? wanted.name : query.trim())}` +
      `&format=json&nojsoncallback=1`
    const authHeader = getOAuthHeader(findUrl, 'GET', tokenData)
    const r = await http.get(findUrl, { headers: { ...authHeader, 'User-Agent': USER_AGENT } })
    if (r.data.stat !== 'ok') throw new Error(/user not found/i.test(String(r.data.message ?? 'User not found')) ? 'No one on Flickr has that username. Check the spelling and try again.' : r.data.message)
    nsid = r.data.user.nsid
  }

  const infoUrl = `${FLICKR_API_BASE}?method=flickr.people.getInfo` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&user_id=${encodeURIComponent(nsid!)}` +
    `&format=json&nojsoncallback=1`
  const authHeader2 = getOAuthHeader(infoUrl, 'GET', tokenData)
  const r2 = await http.get(infoUrl, { headers: { ...authHeader2, 'User-Agent': USER_AGENT } })
  if (r2.data.stat !== 'ok') throw new Error(r2.data.message ?? 'Couldn\'t get that person\'s Flickr details.')

  const person = r2.data.person
  return {
    nsid: nsid!,
    username: person.username._content || '',
    realname: person.realname?._content || '',
    avatarUrl: buildAvatarUrlFromParts(nsid!, person.iconfarm, person.iconserver),
    photoCount: person.photos?.count?._content ? Number(person.photos.count._content) : undefined,
  }
}

export async function getDiscoverCollectionTree(nsid: string, tokenData: FlickrTokenData): Promise<FlickrCollection[]> {
  const treeUrl =
    `${FLICKR_API_BASE}` +
    `?method=flickr.collections.getTree` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&user_id=${encodeURIComponent(nsid)}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(treeUrl, 'GET', tokenData)
  const response = await http.get(treeUrl, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  const topLevel = (response.data.collections?.collection as Record<string, unknown>[] | undefined) ?? []
  const tree = topLevel.map(parseCollection)

  try {
    const first = await getUserPublicAlbums(nsid, tokenData, 1)
    const allAlbums = [...first.albums]
    for (let p = 2; p <= first.pages; p++) {
      const next = await getUserPublicAlbums(nsid, tokenData, p)
      allAlbums.push(...next.albums)
    }
    const coverMap = new Map<string, string>(allAlbums.map((a) => [a.id, a.coverPhotoUrl]))
    return enrichCollectionCovers(tree, coverMap, new Map())   // someone else’s collections: their lists don’t show counts
  } catch {
    return tree
  }
}

export async function getPublicPhotos(nsid: string, tokenData: FlickrTokenData, page: number = 1, sort: string = 'date-posted-desc', search?: PhotoSearchParams): Promise<PhotoPage> {
  // Flickr's search stops at about 4,000 results, so a whole photostream, newest first with no filters, is read with people.getPhotos instead,
  // the call your own Photostream and Rebuild use (#549, from Dana's 3.32 review). Searches and other orders still use search
  const plainStream = !search?.query && !search?.tagQuery && !search?.dateMin && !search?.dateMax && sort === 'date-posted-desc'
  const buildUrl = (tagQuery: string | undefined, withTags: boolean, pg: number = page, edge = false): string => {
    let url = `${FLICKR_API_BASE}?method=${plainStream ? 'flickr.people.getPhotos' : 'flickr.photos.search'}` +
      `&api_key=${encodeURIComponent(apiKey())}` +
      `&user_id=${encodeURIComponent(nsid)}` +
      `&extras=${encodeURIComponent('url_q,url_m,date_taken,date_upload,last_update,media,ispublic,isfriend,isfamily,license' + (withTags ? ',tags' : '') + (search?.operator === 'desc' ? ',description' : ''))}` +
      `&sort=${encodeURIComponent(sort)}` +
      `&per_page=${edge ? EDGE_PER_PAGE : 100}&page=${edge ? 1 : pg}&format=json&nojsoncallback=1`

    if (search?.query) url += `&text=${encodeURIComponent(search.query)}`
    if (tagQuery) url += `&tags=${encodeURIComponent(tagQuery)}&tag_mode=${search?.tagMode ?? 'any'}`
    if (search?.dateField === 'taken' && edge && search.dateMin) {
      const e = edgeDates(search.dateMin)   // the day before, for early-morning photos (#324, withEarlyMorning)
      url += `&min_taken_date=${encodeURIComponent(e.min)}&max_taken_date=${encodeURIComponent(e.max)}`
    } else if (search?.dateField === 'taken') {
      if (search?.dateMin) url += `&min_taken_date=${encodeURIComponent(search.dateMin)}`
      if (search?.dateMax) url += `&max_taken_date=${encodeURIComponent(search.dateMax + ' 23:59:59')}`
    } else if (search?.dateField === 'posted') {
      if (search?.dateMin) url += `&min_upload_date=${Math.floor(new Date(search.dateMin + 'T00:00:00').getTime() / 1000)}`
      if (search?.dateMax) url += `&max_upload_date=${Math.floor(new Date(search.dateMax + 'T23:59:59').getTime() / 1000)}`
    }
    return url
  }

  // One page of results, with the tag trimming applied
  const readPage = async (pg: number): Promise<PhotoPage> => {
    const { response, folded } = await searchWithTagFallback(tokenData, nsid, search?.tagQuery, (t, w) => buildUrl(t, w, pg))
    if (response.data.stat !== 'ok') throw new Error(response.data.message ?? 'unknown error')
    const data = response.data.photos
    const trimmed = trimToRequestedTags(data.photo as Record<string, string>[], search, sort, pg, Number(data.total), folded)
    const base = { photos: mapPublicPhotos(keepTitleMatches(trimmed.records, search)), page: Number(data.page), pages: Number(data.pages), total: trimmed.total, checked: trimmed.records.length }
    if (checksTitles(search?.query)) return base
    return withEarlyMorning(nsid, search, sort, pg, base, async () => {
      const edge = await searchWithTagFallback(tokenData, nsid, search?.tagQuery, (t, w) => buildUrl(t, w, 1, true))
      if (edge.response.data.stat !== 'ok') return []
      const recs = edge.response.data.photos.photo as Record<string, string>[]
      return mapPublicPhotos(trimToRequestedTags(recs, search, `${sort}#edge`, 1, recs.length, edge.folded).records)
    })
  }

  // A title search is decided on the title (and description) here, after Flickr's broader text search, so several pages of results are read
  // (up to OPERATOR_SEARCH_PAGES) and the matches from all of them are returned together
  if (!checksTitles(search?.query)) return readPage(page)
  return collectTitleMatches(pg => readPage(pg).then(r => ({ photos: r.photos, pages: r.pages, checked: r.checked ?? r.photos.length })))
}

export async function getUserPublicAlbums(nsid: string, tokenData: FlickrTokenData, page: number = 1): Promise<AlbumPage> {
  const url = `${FLICKR_API_BASE}?method=flickr.photosets.getList` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&user_id=${encodeURIComponent(nsid)}` +
    `&per_page=50&page=${page}&format=json&nojsoncallback=1`
  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, { headers: { ...authHeader, 'User-Agent': USER_AGENT } })
  if (response.data.stat !== 'ok') throw new Error(response.data.message ?? 'unknown error')
  const data = response.data.photosets
  const albums: FlickrAlbum[] = (data.photoset as Record<string, unknown>[]).map(s => ({
    id: s.id as string,
    title: (s.title as { _content: string })._content || 'Untitled',
    description: (s.description as { _content: string })._content || '',
    photoCount: Number(s.count_photos) || 0,
    videoCount: Number(s.count_videos) || 0,
    coverPhotoUrl: `https://farm${s.farm}.staticflickr.com/${s.server}/${s.primary}_${s.secret}_q.jpg`,
  }))
  return { albums, page: Number(data.page), pages: Number(data.pages), total: Number(data.total) }
}

export async function getContacts(tokenData: FlickrTokenData): Promise<DiscoverContact[]> {
  const all: DiscoverContact[] = []
  let page = 1
  let pages = 1
  // Flickr returns the people you follow in pages of 200; read every page
  while (page <= pages) {
    const url = `${FLICKR_API_BASE}?method=flickr.contacts.getList` +
      `&api_key=${encodeURIComponent(apiKey())}` +
      `&per_page=200&page=${page}&format=json&nojsoncallback=1`
    const authHeader = getOAuthHeader(url, 'GET', tokenData)
    const response = await http.get(url, { headers: { ...authHeader, 'User-Agent': USER_AGENT } })
    if (response.data.stat !== 'ok') throw new Error(response.data.message ?? 'unknown error')
    const data = response.data.contacts
    pages = Number(data.pages) || 1
    for (const c of (data.contact ?? []) as Record<string, string>[]) {
      all.push({ nsid: c.nsid, username: c.username || '', realname: c.realname || '', avatarUrl: buildAvatarUrlFromParts(c.nsid, c.iconfarm, c.iconserver) })
    }
    page++
  }
  return all
}

/** Someone's tags with how many of their photos carry each, most used first (#413). Flickr's "popular tags" list, up to `count` of them. */
export async function getUserTags(nsid: string, tokenData: FlickrTokenData, count = 500): Promise<{ tag: string; count: number }[]> {
  const url = `${FLICKR_API_BASE}?method=flickr.tags.getListUserPopular` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&user_id=${encodeURIComponent(nsid)}` +
    `&count=${Math.max(1, Math.min(1000, Math.floor(count)))}&format=json&nojsoncallback=1`
  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, { headers: { ...authHeader, 'User-Agent': USER_AGENT } })
  if (response.data.stat !== 'ok') throw new Error(response.data.message ?? 'unknown error')
  return parseUserTags(response.data)
}

/** The tags out of Flickr's answer, most used first. */
export function parseUserTags(data: unknown): { tag: string; count: number }[] {
  const list = (data as { who?: { tags?: { tag?: { _content?: string; count?: string | number }[] } } })?.who?.tags?.tag ?? []
  return list.map(t => ({ tag: String(t._content ?? ''), count: Number(t.count) || 0 })).filter(t => t.tag !== '').sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export async function getUserGroups(tokenData: FlickrTokenData): Promise<DiscoverGroup[]> {
  const url = `${FLICKR_API_BASE}?method=flickr.people.getGroups` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&user_id=${encodeURIComponent(tokenData.nsid)}` +
    `&format=json&nojsoncallback=1`
  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, { headers: { ...authHeader, 'User-Agent': USER_AGENT } })
  if (response.data.stat !== 'ok') throw new Error(response.data.message ?? 'unknown error')
  const groups = response.data.groups.group as Record<string, unknown>[]
  return groups.map(g => ({
    id: g.id as string,
    nsid: g.nsid as string,
    name: decodeEntities(String(g.name ?? '')),   // Flickr sends group names with web codes ("&gt;&gt; Visit Paris", "America&#039;s") (3.31 walk)
    memberCount: g.members ? Number(g.members) : undefined,
    photoCount: g.pool_count ? Number(g.pool_count) : undefined,
    iconUrl: buildAvatarUrlFromParts(g.nsid as string, g.iconfarm as number, g.iconserver as string),
  }))
}

export async function getGroupPhotos(groupId: string, tokenData: FlickrTokenData, page: number = 1): Promise<PhotoPage> {
  const url = `${FLICKR_API_BASE}?method=flickr.groups.pools.getPhotos` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&group_id=${encodeURIComponent(groupId)}` +
    `&extras=${encodeURIComponent('url_q,url_m,date_taken,date_upload,last_update,media,ispublic,isfriend,isfamily,ownername,tags,license')}` +
    `&per_page=100&page=${page}&format=json&nojsoncallback=1`
  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, { headers: { ...authHeader, 'User-Agent': USER_AGENT } })
  if (response.data.stat !== 'ok') throw new Error(response.data.message ?? 'unknown error')
  const data = response.data.photos
  return { photos: mapPublicPhotos(data.photo), page: Number(data.page), pages: Number(data.pages), total: Number(data.total) }
}

export async function getInterestingness(tokenData: FlickrTokenData, page: number = 1): Promise<PhotoPage> {
  const url = `${FLICKR_API_BASE}?method=flickr.interestingness.getList` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&extras=${encodeURIComponent('url_q,url_m,date_taken,date_upload,last_update,media,ownername')}` +
    `&per_page=100&page=${page}&format=json&nojsoncallback=1`
  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, { headers: { ...authHeader, 'User-Agent': USER_AGENT } })
  if (response.data.stat !== 'ok') throw new Error(response.data.message ?? 'unknown error')
  const data = response.data.photos
  return { photos: mapPublicPhotos(data.photo), page: Number(data.page), pages: Number(data.pages), total: Number(data.total) }
}

export async function getRecentlyUpdated(tokenData: FlickrTokenData, minDate: number, page: number = 1): Promise<PhotoPage> {
  const url =
    `${FLICKR_API_BASE}` +
    `?method=flickr.photos.recentlyUpdated` +
    `&api_key=${encodeURIComponent(apiKey())}` +
    `&min_date=${minDate}` +
    `&extras=${encodeURIComponent('url_q,date_taken,date_upload,last_update,media,ispublic,isfriend,isfamily')}` +
    `&per_page=100` +
    `&page=${page}` +
    `&format=json` +
    `&nojsoncallback=1`

  const authHeader = getOAuthHeader(url, 'GET', tokenData)
  const response = await http.get(url, {
    headers: { ...authHeader, 'User-Agent': USER_AGENT }
  })

  if (response.data.stat !== 'ok') {
    throw new Error(`Flickr returned an error: ${response.data.message ?? 'unknown error'}`)
  }

  const data = response.data.photos
  const photos: FlickrPhoto[] = (data.photo as Record<string, string>[]).map((p) => ({
    id: p.id,
    title: p.title || 'Untitled',
    thumbnailUrl: p.url_q || '',
    dateTaken: p.datetaken || '',
    media: (p.media === 'video' ? 'video' : 'photo') as 'photo' | 'video',
    datePosted: p.dateupload || undefined,
    ispublic: p.ispublic != null ? Number(p.ispublic) : undefined,
    isfriend: p.isfriend != null ? Number(p.isfriend) : undefined,
    isfamily: p.isfamily != null ? Number(p.isfamily) : undefined,
    lastUpdate: p.lastupdate ? Number(p.lastupdate) : undefined,
  }))

  return {
    photos,
    page: Number(data.page),
    pages: Number(data.pages),
    total: Number(data.total)
  }
}
