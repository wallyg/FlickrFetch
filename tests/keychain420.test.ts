import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync, existsSync, statSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { safeStorage } from 'electron'
import { loadSecrets, readSecret, writeSecret, clearSecret, secretsWritten, secretsAvailable } from '../src/main/secretStore'

// #420: the saved sign-ins and your own key use the keychain's newer calls, read once at startup and kept in memory
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
type FakeStorage = { isEncryptionAvailable: () => boolean; encryptString: (s: string) => Buffer; decryptString: (b: Buffer) => string; decryptStringAsync: (b: Buffer) => Promise<{ shouldReEncrypt: boolean; result: string }> }
const storage = safeStorage as unknown as FakeStorage
const scramble = (s: string): Buffer => Buffer.from(s.split('').reverse().join(''), 'utf-8')
const unscramble = (b: Buffer): string => b.toString('utf-8').split('').reverse().join('')

test('nothing in the app uses the retired instant keychain calls', () => {
  const bad = readdirSync(join(process.cwd(), 'src/main')).filter(f => f.endsWith('.ts') && /safeStorage\.(encryptString|decryptString|isEncryptionAvailable)\(/.test(read(`src/main/${f}`)))
  assert.deepEqual(bad, [])
  assert.match(read('src/main/secretStore.ts'), /safeStorage\.decryptStringAsync\(/)
  assert.match(read('src/main/secretStore.ts'), /safeStorage\.encryptStringAsync\(/)
})

test('the files are read at startup before anything asks for a sign-in, saves finish before quitting, and only one copy runs', () => {
  const index = read('src/main/index.ts')
  const ready = index.slice(index.indexOf('app.whenReady().then(async () => {'))
  const loads = ready.indexOf('await loadSecrets([...SIGN_IN_FILES(), ...KEY_FILES()])')
  assert.ok(loads > 0, 'read at startup')
  assert.ok(loads < ready.indexOf('splitOldSignIn()') && loads < ready.indexOf('loadToken()'), 'before the first sign-in is read')
  assert.match(index, /closeDatabase\(\)\n  await secretsWritten\(\)/)
  assert.match(index, /const onlyCopy = app\.requestSingleInstanceLock\(\)\nif \(!onlyCopy\) app\.quit\(\)/)
  assert.match(ready, /^app\.whenReady\(\)\.then\(async \(\) => \{\n  if \(!onlyCopy\) return/)
})

test('a file saved by an earlier version reads, a save is in memory at once and on disk soon after (owner-only, never plain text), and a clear removes it', async () => {
  storage.isEncryptionAvailable = () => true
  storage.encryptString = scramble
  storage.decryptString = unscramble
  const dir = mkdtempSync(join(tmpdir(), 'ff-secrets-'))
  try {
    const old = join(dir, 'token.enc'), fresh = join(dir, 'key.enc')
    writeFileSync(old, scramble('{"nsid":"1@N01"}').toString('base64'))   // as 3.32 wrote it
    await loadSecrets([old, fresh])
    assert.equal(secretsAvailable(), true)
    assert.equal(readSecret(old), '{"nsid":"1@N01"}')
    assert.equal(readSecret(fresh), null)
    writeSecret(fresh, 'SECRET-VALUE')
    assert.equal(readSecret(fresh), 'SECRET-VALUE', 'instant for the 60-odd places that ask')
    await secretsWritten()
    assert.ok(!readFileSync(fresh, 'utf-8').includes('SECRET-VALUE'))
    assert.equal(statSync(fresh).mode & 0o777, 0o600)
    // a save then a clear straight away: the clear wins, nothing is left on disk
    writeSecret(fresh, 'NEWER'); clearSecret(fresh)
    await secretsWritten()
    assert.equal(existsSync(fresh), false)
    assert.equal(readSecret(fresh), null)
    // two saves in a row: the last one is what is kept
    writeSecret(fresh, 'one'); writeSecret(fresh, 'two')
    await secretsWritten()
    await loadSecrets([fresh])
    assert.equal(readSecret(fresh), 'two')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a file the keychain can\'t open reads as nothing and is kept; a file Electron asks to re-lock is saved again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ff-secrets-'))
  const real = storage.decryptStringAsync
  try {
    const f = join(dir, 'token-edit.enc')
    writeFileSync(f, scramble('kept').toString('base64'))
    storage.decryptStringAsync = async () => { throw new Error('keychain locked') }
    await loadSecrets([f])
    assert.equal(readSecret(f), null)
    assert.ok(existsSync(f), 'never deleted on a bad read')
    let reLocked = 0
    storage.decryptStringAsync = async (b: Buffer) => ({ shouldReEncrypt: reLocked++ === 0, result: unscramble(b) })
    const before = readFileSync(f, 'utf-8')
    storage.encryptString = s => Buffer.from(`v2:${s.split('').reverse().join('')}`, 'utf-8')
    await loadSecrets([f])
    await secretsWritten()
    assert.equal(readSecret(f), 'kept')
    assert.notEqual(readFileSync(f, 'utf-8'), before, 'written again with the new lock')
  } finally {
    storage.decryptStringAsync = real
    storage.encryptString = scramble
    rmSync(dir, { recursive: true, force: true })
  }
})

test('where the keychain can\'t be used, nothing counts as available', async () => {
  storage.isEncryptionAvailable = () => false
  await loadSecrets([])
  assert.equal(secretsAvailable(), false)
  storage.isEncryptionAvailable = () => true
})
