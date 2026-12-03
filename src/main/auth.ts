import { safeStorage, app } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import * as crypto from 'crypto'
import OAuth from 'oauth-1.0a'
import axios from 'axios'
import { credentials, editCredentials, credentialProblem, keyPrint, forgetCredentialsCache } from './credentials'
import { USER_AGENT } from './userAgent'
import type { FlickrTokenData } from '../shared/types'

// Two sign-ins (#318). 'read' is the one you make at the start, with the key built into the app: it is used for every look at Flickr.
// 'edit' is the one that allows changes, made with your own key: it is used only to save tag edits.
export type Identity = 'read' | 'edit'
const TOKEN_FILES: Record<Identity, string> = { read: join(app.getPath('userData'), 'token.enc'), edit: join(app.getPath('userData'), 'token-edit.enc') }

// A request that gets no answer for this long fails instead of hanging
const HTTP_TIMEOUT_MS = 30000

const REQUEST_TOKEN_URL = 'https://www.flickr.com/services/oauth/request_token'
const AUTHORIZE_URL = 'https://www.flickr.com/services/oauth/authorize'
const ACCESS_TOKEN_URL = 'https://www.flickr.com/services/oauth/access_token'

// oob = "out of band" — tells Flickr to show a numeric verifier code instead of redirecting
const CALLBACK_URL = 'oob'

// Identify ourselves to Flickr instead of sending the default "axios/x.x.x" user agent,
// which CloudFront WAF blocks as an automated tool.

// Holds the request token and secret in memory between startOAuthFlow and verifyOAuth
let pendingRequestToken: string | null = null
let pendingRequestTokenSecret: string | null = null
let pendingPerms: 'read' | 'write' = 'read'   // what the sign-in in progress asks Flickr for
let pendingKeyPrint = ''   // which key the sign-in in progress started with
let pendingIdentity: Identity = 'read'   // which of the two sign-ins is in progress

// A sign-in belongs to the key that made it (#317). When the key for its job is not that key, Flickr would only answer "Invalid auth token", so the
// call is not made at all. For the viewing sign-in, the one place that cares signs the person out and says what happened; the editing sign-in
// just stops being usable (editing shows as off).
export class KeyMismatchError extends Error {
  constructor() { super("This sign-in was made with a different Flickr key than the one in use."); this.name = 'KeyMismatchError' }
}
let mismatchHandler: ((token: string) => void) | null = null
export function onKeyMismatch(handler: (token: string) => void): void { mismatchHandler = handler }

/** The key and secret for a job: the built-in key for viewing, your own for editing (an error in plain words when there is none). */
function credentialsFor(identity: Identity): { key: string; secret: string } {
  if (identity === 'read') return credentials()
  const own = editCredentials()
  if (!own) throw new Error('Editing needs a Flickr key of your own. Add one first.')
  return own
}

/** Whether this sign-in was made with the key that does its job. Viewing sign-ins from before 3.17 carry no fingerprint and are trusted. */
export function signInMatchesKey(tokenData: FlickrTokenData, identity: Identity = 'read'): boolean {
  if (!tokenData.keyPrint && identity === 'read') return true
  const matches = (): boolean => {
    const c = identity === 'read' ? credentials() : editCredentials()
    return !!c && tokenData.keyPrint === keyPrint(c.key)
  }
  if (matches()) return true
  forgetCredentialsCache()   // another copy of the app may have saved a new key since this one read it: look again before deciding
  return matches()
}

/** Throws KeyMismatchError when this sign-in was made with another key than the one for its job. */
export function assertKeyMatches(tokenData: FlickrTokenData, identity: Identity = 'read'): void {
  if (signInMatchesKey(tokenData, identity)) return
  if (identity === 'read') mismatchHandler?.(tokenData.accessToken)
  throw new KeyMismatchError()
}

function oauthFor(c: { key: string; secret: string }): OAuth {
  return new OAuth({
    consumer: { key: c.key, secret: c.secret },
    signature_method: 'HMAC-SHA1',
    hash_function(base_string, key) {
      return crypto.createHmac('sha1', key).update(base_string).digest('base64')
    }
  })
}

// Signs with the key for the job (the built-in one for viewing, the one saved in Settings for editing); rebuilt when that changes
const oauthCache: Partial<Record<Identity, { id: string; oauth: OAuth }>> = {}
function getOAuth(identity: Identity = 'read'): OAuth {
  const c = credentialsFor(identity)
  const id = `${c.key}:${c.secret}`
  const cached = oauthCache[identity]
  if (!cached || cached.id !== id) oauthCache[identity] = { id, oauth: oauthFor(c) }
  return oauthCache[identity]!.oauth
}

/** Tries a key and secret with Flickr (the first step of a sign-in is signed with both), without signing anyone in or saving anything. */
export async function checkCredentials(key: string, secret: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const problem = credentialProblem(key, secret)
  if (problem) return { ok: false, message: problem }
  const tryOauth = oauthFor({ key, secret })
  const requestData = { url: REQUEST_TOKEN_URL, method: 'POST', data: { oauth_callback: CALLBACK_URL } }
  try {
    const response = await axios.post(REQUEST_TOKEN_URL, null, {
      timeout: HTTP_TIMEOUT_MS,
      headers: { ...tryOauth.toHeader(tryOauth.authorize(requestData)), 'User-Agent': USER_AGENT, 'Accept': 'text/plain, */*' }
    })
    return new URLSearchParams(response.data).get('oauth_token') ? { ok: true } : { ok: false, message: 'Flickr did not accept this key and secret. Check both and try again.' }
  } catch (err: unknown) {
    const status = (err as { response?: { status?: number } }).response?.status
    return { ok: false, message: status === 401 || status === 400 ? 'Flickr did not accept this key and secret. Check both and try again.' : 'Couldn\'t reach Flickr. Check your connection and try again.' }
  }
}

// Step 1: Get a request token and return the Flickr authorization URL
export async function startOAuthFlow(perms: 'read' | 'write' = 'read', identity: Identity = 'read'): Promise<string> {
  const requestData = {
    url: REQUEST_TOKEN_URL,
    method: 'POST',
    data: { oauth_callback: CALLBACK_URL }
  }

  const oauth = getOAuth(identity)
  const headers = oauth.toHeader(oauth.authorize(requestData))

  const response = await axios.post(REQUEST_TOKEN_URL, null, {
    timeout: HTTP_TIMEOUT_MS,
    headers: {
      ...headers,
      'User-Agent': USER_AGENT,
      'Accept': 'text/plain, */*'
    }
  })

  const params = new URLSearchParams(response.data)
  const oauthToken = params.get('oauth_token')
  const oauthTokenSecret = params.get('oauth_token_secret')

  if (!oauthToken || !oauthTokenSecret) {
    throw new Error('Couldn\'t start the sign-in with Flickr.')
  }

  // Store both in memory — needed when the user enters the verifier code
  pendingRequestToken = oauthToken
  pendingRequestTokenSecret = oauthTokenSecret
  pendingPerms = perms
  pendingIdentity = identity
  pendingKeyPrint = keyPrint(credentialsFor(identity).key)

  return `${AUTHORIZE_URL}?oauth_token=${oauthToken}&perms=${perms}`
}

// Step 2: Exchange the verifier code (typed by user) for an access token, and keep it
export async function verifyOAuth(verifierCode: string): Promise<FlickrTokenData> {
  const tokenData = await exchangeVerifier(verifierCode)
  persistToken(tokenData, pendingIdentity)
  return tokenData
}

/** Exchanges the code for an access token without keeping it, so the caller can check it first. `perms` is what was asked for, not yet what Flickr gave. */
export async function exchangeVerifier(verifierCode: string): Promise<FlickrTokenData> {
  if (!pendingRequestToken || !pendingRequestTokenSecret) {
    throw new Error('The sign-in timed out. Press Reopen Flickr to start again.')
  }

  const oauthToken = pendingRequestToken
  const tokenSecret = pendingRequestTokenSecret

  // Kept until Flickr accepts the code: a mistyped code can be corrected and sent again without signing in from the start.
  // Cleared below once the code worked.

  // Put oauth_verifier in the URL so it's part of the signature base string
  // AND is physically present in the request Flickr receives — no ambiguity.
  const accessTokenUrl = `${ACCESS_TOKEN_URL}?oauth_verifier=${encodeURIComponent(verifierCode)}`

  const requestData = {
    url: accessTokenUrl,
    method: 'POST'
  }

  const token = { key: oauthToken, secret: tokenSecret }
  const oauth = getOAuth(pendingIdentity)
  const headers = oauth.toHeader(oauth.authorize(requestData, token))

  let response
  try {
    response = await axios.post(accessTokenUrl, null, {
      timeout: HTTP_TIMEOUT_MS,
      headers: {
        ...headers,
        'User-Agent': USER_AGENT,
        'Accept': 'text/plain, */*'
      }
    })
  } catch (err: unknown) {
    // Only the status is logged: the response and the verifier code are secrets
    const e = err as { response?: { status?: number } }
    process.stderr.write(`[flickrfetch] sign-in failed: HTTP ${e.response?.status ?? 'no response'}\n`)
    throw err
  }

  pendingRequestToken = null
  pendingRequestTokenSecret = null

  const params = new URLSearchParams(response.data)
  const accessToken = params.get('oauth_token')
  const accessTokenSecret = params.get('oauth_token_secret')
  const nsid = params.get('user_nsid')
  const username = params.get('username')
  const fullname = params.get('fullname')

  if (!accessToken || !accessTokenSecret || !nsid || !username) {
    throw new Error('Flickr\'s answer was cut short. Try again.')
  }

  const tokenData: FlickrTokenData = {
    accessToken,
    accessTokenSecret,
    nsid: decodeURIComponent(nsid),
    username: decodeURIComponent(username),
    realname: fullname ? decodeURIComponent(fullname) : decodeURIComponent(username),
    perms: pendingPerms,
    keyPrint: pendingKeyPrint || keyPrint(credentialsFor(pendingIdentity).key)
  }

  return tokenData
}

/** Keeps a sign-in (encrypted) in place of the one stored now for its job. */
export function saveToken(tokenData: FlickrTokenData, identity: Identity = 'read'): void { persistToken(tokenData, identity) }

// Kept in memory only when this computer cannot encrypt it (then it is never written to disk)
const memoryTokens: Partial<Record<Identity, FlickrTokenData>> = {}

// Encrypt and save the token to disk, readable by this user only
function persistToken(tokenData: FlickrTokenData, identity: Identity = 'read'): void {
  if (!safeStorage.isEncryptionAvailable()) {
    console.warn('safeStorage not available: the sign-in is kept for this session only and not saved')
    memoryTokens[identity] = tokenData
    return
  }
  delete memoryTokens[identity]
  const encrypted = safeStorage.encryptString(JSON.stringify(tokenData))
  writeFileSync(TOKEN_FILES[identity], encrypted.toString('base64'), { encoding: 'utf-8', mode: 0o600 })
}

function readTokenFile(identity: Identity): FlickrTokenData | null {
  const memory = memoryTokens[identity]
  if (memory) return memory
  const file = TOKEN_FILES[identity]
  if (!existsSync(file)) return null
  try {
    const buf = Buffer.from(readFileSync(file, 'utf-8'), 'base64')
    if (!safeStorage.isEncryptionAvailable()) return null   // an old unencrypted file is not trusted
    return JSON.parse(safeStorage.decryptString(buf)) as FlickrTokenData
  } catch (err) {
    console.error('Failed to load token:', err)
    return null
  }
}

// Read and decrypt the sign-in used for viewing, or return null if not found
export function loadToken(): FlickrTokenData | null { return readTokenFile('read') }

/** The sign-in that allows changes (made with your own key), or null when editing has not been turned on. */
export function loadEditToken(): FlickrTokenData | null { return readTokenFile('edit') }

// Delete the stored viewing sign-in (sign out)
export function clearToken(): void {
  delete memoryTokens.read
  if (existsSync(TOKEN_FILES.read)) {
    unlinkSync(TOKEN_FILES.read)
  }
  pendingRequestToken = null
  pendingRequestTokenSecret = null
}

/** Forgets the sign-in that allows changes. Viewing is not affected. */
export function clearEditToken(): void {
  delete memoryTokens.edit
  if (existsSync(TOKEN_FILES.edit)) unlinkSync(TOKEN_FILES.edit)
}

/** Before 3.19 there was one sign-in, made with your own key when you had one, and it did every job. It is split once: a write sign-in made with your own
 *  key becomes the editing sign-in, and the sign-in for viewing is dropped, because it was made with a key that no longer views (you sign in once more,
 *  with the shared key). Returns whether the viewing sign-in was dropped, so the app can say why. Does nothing when no key of your own is saved. */
export function splitOldSignIn(): boolean {
  const own = editCredentials()
  if (!own || !existsSync(TOKEN_FILES.read)) return false
  const old = readTokenFile('read')
  if (!old) return false
  if (old.keyPrint && old.keyPrint !== keyPrint(own.key)) return false   // made with another key (the shared one): already a viewing sign-in
  if (old.perms === 'write') persistToken({ ...old, keyPrint: keyPrint(own.key) }, 'edit')   // the sign-in in use until now is the newest: it replaces any older editing one
  writeFileSync(SPLIT_NOTICE_FILE, '1', { encoding: 'utf-8', mode: 0o600 })   // the sign-in page says why, until someone signs in
  clearToken()   // last, so that if anything above fails the old sign-in is still there to split next time
  return true
}

const SPLIT_NOTICE_FILE = join(app.getPath('userData'), 'key-split-notice')
/** Whether the sign-in page should say that FlickrFetch now views with its shared key, so the person signs in once more (#318). */
export function splitNoticePending(): boolean { return existsSync(SPLIT_NOTICE_FILE) }
export function clearSplitNotice(): void { if (existsSync(SPLIT_NOTICE_FILE)) unlinkSync(SPLIT_NOTICE_FILE) }

// Like getOAuthHeader, for a POST whose form fields are part of the signature (Flickr's write calls)
export function getOAuthHeaderForPost(url: string, fields: Record<string, string>, tokenData: FlickrTokenData, identity: Identity = 'read'): Record<string, string> {
  assertKeyMatches(tokenData, identity)
  const token = { key: tokenData.accessToken, secret: tokenData.accessTokenSecret }
  const oauth = getOAuth(identity)
  const header = oauth.toHeader(oauth.authorize({ url, method: 'POST', data: fields }, token))
  return { Authorization: header.Authorization }
}

// Build an OAuth-signed header for Flickr API calls
export function getOAuthHeader(
  url: string,
  method: string,
  tokenData: FlickrTokenData,
  identity: Identity = 'read'
): Record<string, string> {
  assertKeyMatches(tokenData, identity)
  const token = { key: tokenData.accessToken, secret: tokenData.accessTokenSecret }
  const requestData = { url, method }
  const oauth = getOAuth(identity)
  const header = oauth.toHeader(oauth.authorize(requestData, token))
  return { Authorization: header.Authorization }
}
