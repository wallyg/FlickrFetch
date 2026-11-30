import { safeStorage, app } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import * as crypto from 'crypto'
import OAuth from 'oauth-1.0a'
import axios from 'axios'
import { credentials, credentialProblem, keyPrint, forgetCredentialsCache } from './credentials'
import { USER_AGENT } from './userAgent'
import type { FlickrTokenData } from '../shared/types'

const TOKEN_FILE = join(app.getPath('userData'), 'token.enc')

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

// A sign-in belongs to the key that made it (#317). When the key in use is not that key, Flickr would only answer "Invalid auth token", so the
// call is not made at all: the one place that cares signs the person out and says what happened.
export class KeyMismatchError extends Error {
  constructor() { super("This sign-in was made with a different Flickr key than the one in use."); this.name = 'KeyMismatchError' }
}
let mismatchHandler: ((token: string) => void) | null = null
export function onKeyMismatch(handler: (token: string) => void): void { mismatchHandler = handler }

/** Throws KeyMismatchError when this sign-in was made with another key than the one in use. Sign-ins from before 3.17 carry no fingerprint and are trusted. */
export function assertKeyMatches(tokenData: FlickrTokenData): void {
  if (!tokenData.keyPrint || tokenData.keyPrint === keyPrint(credentials().key)) return
  forgetCredentialsCache()   // another copy of the app may have saved a new key since this one read it: look again before deciding
  if (tokenData.keyPrint === keyPrint(credentials().key)) return
  mismatchHandler?.(tokenData.accessToken)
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

// Signs with whichever key is in use now (the built-in one, or the one saved in Settings); rebuilt when that changes
let oauthCache: { id: string; oauth: OAuth } | null = null
function getOAuth(): OAuth {
  const c = credentials()
  const id = `${c.key}:${c.secret}`
  if (!oauthCache || oauthCache.id !== id) oauthCache = { id, oauth: oauthFor(c) }
  return oauthCache.oauth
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
export async function startOAuthFlow(perms: 'read' | 'write' = 'read'): Promise<string> {
  const requestData = {
    url: REQUEST_TOKEN_URL,
    method: 'POST',
    data: { oauth_callback: CALLBACK_URL }
  }

  const headers = getOAuth().toHeader(getOAuth().authorize(requestData))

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
  pendingKeyPrint = keyPrint(credentials().key)

  return `${AUTHORIZE_URL}?oauth_token=${oauthToken}&perms=${perms}`
}

// Step 2: Exchange the verifier code (typed by user) for an access token, and keep it
export async function verifyOAuth(verifierCode: string): Promise<FlickrTokenData> {
  const tokenData = await exchangeVerifier(verifierCode)
  persistToken(tokenData)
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
  const headers = getOAuth().toHeader(getOAuth().authorize(requestData, token))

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
    keyPrint: pendingKeyPrint || keyPrint(credentials().key)
  }

  return tokenData
}

/** Keeps a sign-in (encrypted) in place of the one stored now. */
export function saveToken(tokenData: FlickrTokenData): void { persistToken(tokenData) }

// Kept in memory only when this computer cannot encrypt it (then it is never written to disk)
let memoryToken: FlickrTokenData | null = null

// Encrypt and save the token to disk, readable by this user only
function persistToken(tokenData: FlickrTokenData): void {
  if (!safeStorage.isEncryptionAvailable()) {
    console.warn('safeStorage not available: the sign-in is kept for this session only and not saved')
    memoryToken = tokenData
    return
  }
  memoryToken = null
  const encrypted = safeStorage.encryptString(JSON.stringify(tokenData))
  writeFileSync(TOKEN_FILE, encrypted.toString('base64'), { encoding: 'utf-8', mode: 0o600 })
}

// Read and decrypt the stored token, or return null if not found
export function loadToken(): FlickrTokenData | null {
  if (memoryToken) return memoryToken
  if (!existsSync(TOKEN_FILE)) return null

  try {
    const buf = Buffer.from(readFileSync(TOKEN_FILE, 'utf-8'), 'base64')
    if (!safeStorage.isEncryptionAvailable()) return null   // an old unencrypted file is not trusted
    return JSON.parse(safeStorage.decryptString(buf)) as FlickrTokenData
  } catch (err) {
    console.error('Failed to load token:', err)
    return null
  }
}

// Delete the stored token (sign out)
export function clearToken(): void {
  memoryToken = null
  if (existsSync(TOKEN_FILE)) {
    unlinkSync(TOKEN_FILE)
  }
  pendingRequestToken = null
  pendingRequestTokenSecret = null
}

// Like getOAuthHeader, for a POST whose form fields are part of the signature (Flickr's write calls)
export function getOAuthHeaderForPost(url: string, fields: Record<string, string>, tokenData: FlickrTokenData): Record<string, string> {
  assertKeyMatches(tokenData)
  const token = { key: tokenData.accessToken, secret: tokenData.accessTokenSecret }
  const header = getOAuth().toHeader(getOAuth().authorize({ url, method: 'POST', data: fields }, token))
  return { Authorization: header.Authorization }
}

// Build an OAuth-signed header for Flickr API calls
export function getOAuthHeader(
  url: string,
  method: string,
  tokenData: FlickrTokenData
): Record<string, string> {
  assertKeyMatches(tokenData)
  const token = { key: tokenData.accessToken, secret: tokenData.accessTokenSecret }
  const requestData = { url, method }
  const header = getOAuth().toHeader(getOAuth().authorize(requestData, token))
  return { Authorization: header.Authorization }
}
