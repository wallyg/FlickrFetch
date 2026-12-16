import { safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import { logError } from './logSafe'

// The saved sign-ins and your own Flickr key, encrypted with the Mac's keychain (#420). Electron 45 retired the instant keychain calls in favor
// of ones that wait, so the files are read once when the app starts (loadSecrets, before anything asks) and kept in memory. Reading stays
// instant for the 60-odd places that ask for a sign-in, and saving updates memory at once, then writes the file in the background, in order.
//   - Files saved by earlier versions read the same way (Electron: data from encryptString can be read with decryptStringAsync).
//   - A file is written again only when Electron says its lock changed (shouldReEncrypt); a file that reads fine is left alone.
//   - A file that can't be read is never deleted, so a locked keychain can't wipe a sign-in. It reads as nothing until the next start.

const plain = new Map<string, string | null>()   // file → its decrypted text; null: no file, or it couldn't be read
let available = false
let writes: Promise<void> = Promise.resolve()

/** Reads every saved file once. Called at startup after the app is ready, and before anything reads a sign-in or a key. */
export async function loadSecrets(files: string[]): Promise<void> {
  available = await safeStorage.isAsyncEncryptionAvailable().catch(() => false)
  for (const file of files) {
    plain.set(file, null)
    if (!available || !existsSync(file)) continue
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(readFileSync(file, 'utf-8'), 'base64'))
      plain.set(file, result)
      if (shouldReEncrypt) writeSecret(file, result)
    } catch (err) {
      logError('Failed to read a saved sign-in or key', err)
    }
  }
}

/** Whether this Mac can keep a sign-in or key encrypted (known once loadSecrets has run). */
export const secretsAvailable = (): boolean => available

/** The decrypted text of a saved file, or null. */
export function readSecret(file: string): string | null { return plain.get(file) ?? null }

/** Keeps the text now, and writes it encrypted to the file (owner-only) in the background. A later save or a clear wins over this one. */
export function writeSecret(file: string, text: string): void {
  plain.set(file, text)
  writes = writes.then(async () => {
    if (plain.get(file) !== text) return
    const encrypted = await safeStorage.encryptStringAsync(text)
    if (plain.get(file) !== text) return
    writeFileSync(file, encrypted.toString('base64'), { encoding: 'utf-8', mode: 0o600 })
  }).catch(err => { logError('Failed to save a sign-in or key', err) })
}

/** Forgets a saved file, in memory and on disk. */
export function clearSecret(file: string): void {
  plain.set(file, null)
  if (existsSync(file)) unlinkSync(file)
}

/** Waits for every background write (before the app quits, and in tests). */
export function secretsWritten(): Promise<void> { return writes }
