import { safeStorage, app } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import { createHash } from 'crypto'
import { FLICKR_API_KEY, FLICKR_API_SECRET } from './config'

// The one place that knows which Flickr key and secret the app signs its calls with (#124): the key you saved in Settings, or else the
// one built into the app. Nothing else in the app reads config.ts for them (a test keeps it so), so a key you add takes effect everywhere.
// Your own secret is kept the way your Flickr sign-in is: encrypted with the system keychain, in a file only you can read.

export interface Credentials { key: string; secret: string }

const KEY_FILE = (): string => join(app.getPath('userData'), 'key.enc')

// undefined = not read from disk yet, null = no key of your own
let own: Credentials | null | undefined

function readOwn(): Credentials | null {
  try {
    if (!existsSync(KEY_FILE()) || !safeStorage.isEncryptionAvailable()) return null
    const parsed = JSON.parse(safeStorage.decryptString(Buffer.from(readFileSync(KEY_FILE(), 'utf-8'), 'base64'))) as Partial<Credentials>
    return typeof parsed.key === 'string' && typeof parsed.secret === 'string' && !credentialProblem(parsed.key, parsed.secret) ? { key: parsed.key, secret: parsed.secret } : null
  } catch (err) {
    console.error('Failed to read the saved Flickr key:', err)
    return null
  }
}

/** The key and secret to use right now. */
export function credentials(): Credentials {
  if (own === undefined) own = readOwn()
  return own ?? { key: FLICKR_API_KEY, secret: FLICKR_API_SECRET }
}
export const apiKey = (): string => credentials().key
export const apiSecret = (): string => credentials().secret

/** Whether a key of your own is in use (not the one built into the app). */
export function usingOwnKey(): boolean {
  if (own === undefined) own = readOwn()
  return own !== null
}

/** The last four characters of your own key, to show which one is in use; null when the built-in key is in use. */
export function ownKeyHint(): string | null {
  return usingOwnKey() ? credentials().key.slice(-4) : null
}

/** A short fingerprint of a key, kept next to a sign-in to say which key made it (#317). It is one-way, so the key itself is never stored there. */
export function keyPrint(key: string): string { return createHash('sha256').update(key.trim().toLowerCase()).digest('hex').slice(0, 12) }

/** Whether this is the key built into the app (what everyone shares), compared without regard to capital letters. */
export function isBuiltInKey(key: string): boolean {
  return key.trim().toLowerCase() === FLICKR_API_KEY.toLowerCase()
}

/** What is wrong with a key and secret typed in, in words for the person, or null when they look right. A Flickr key is 32 letters and numbers, a secret 16. */
export function credentialProblem(key: string, secret: string): string | null {
  if (!/^[0-9a-f]{32}$/i.test(key)) return 'A Flickr key is 32 letters and numbers. Copy it again from Flickr.'
  if (!/^[0-9a-f]{16}$/i.test(secret)) return 'A Flickr secret is 16 letters and numbers. Copy it again from Flickr.'
  if (isBuiltInKey(key)) return 'This is the key FlickrFetch already uses. Paste the key of an app you made on Flickr.'
  return null
}

/** Keeps your own key and secret. Throws when this computer cannot keep them safely (nothing is saved then). */
export function saveOwnKey(key: string, secret: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot keep a key safely, so it was not saved.')
  const encrypted = safeStorage.encryptString(JSON.stringify({ key, secret }))
  writeFileSync(KEY_FILE(), encrypted.toString('base64'), { encoding: 'utf-8', mode: 0o600 })
  own = { key, secret }
}

/** Goes back to the key built into the app. */
export function clearOwnKey(): void {
  if (existsSync(KEY_FILE())) unlinkSync(KEY_FILE())
  own = null
}

/** For tests: forget what was read, so the next call reads the file again. */
export function forgetCredentialsCache(): void {
  own = undefined
}
