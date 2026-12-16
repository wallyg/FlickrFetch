import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import axios from 'axios'
import { safeStorage, app } from 'electron'
import { FLICKR_API_KEY, FLICKR_API_SECRET } from '../src/main/config'
import { apiKey, apiSecret, credentials, credentialProblem, isBuiltInKey, saveOwnKey, clearOwnKey, hasEditingKey, editCredentials, ownKeyHint, forgetCredentialsCache } from '../src/main/credentials'
import { checkCredentials } from '../src/main/auth'
import { loadSecrets, secretsWritten } from '../src/main/secretStore'

// Your own Flickr key (#124, #318): which key does which job, how it is kept, how it is checked, and that nothing else reads the built-in one.
// Viewing always uses the built-in key; a key of your own is used for editing only.

const KEY = '0123456789abcdef0123456789abcdef'
const SECRET = '0123456789abcdef'
// A stand-in for the system keychain: scrambles what it is given, so a test can tell the key was not written as plain text
type FakeStorage = { isEncryptionAvailable: () => boolean; encryptString: (s: string) => Buffer; decryptString: (b: Buffer) => string }
const storage = safeStorage as unknown as FakeStorage
const scramble = (s: string): Buffer => Buffer.from(s.split('').reverse().join(''), 'utf-8')
const unscramble = (b: Buffer): string => b.toString('utf-8').split('').reverse().join('')
const keyFile = (): string => join(app.getPath('userData') as string, 'key.enc')
// The app reads saved files once at startup with the keychain's newer calls (#420); this does the same
const restart = async (): Promise<void> => { await secretsWritten(); await loadSecrets([keyFile()]); forgetCredentialsCache() }
async function keychain(available: boolean): Promise<void> {
  storage.isEncryptionAvailable = () => available
  storage.encryptString = scramble
  storage.decryptString = unscramble
  await restart()
}
const fresh = (): void => { clearOwnKey(); forgetCredentialsCache() }

test('without a key of your own, viewing uses the built-in key and there is no editing key', async () => {
  await keychain(true); fresh()
  assert.equal(hasEditingKey(), false)
  assert.equal(editCredentials(), null)
  assert.equal(ownKeyHint(), null)
  assert.equal(apiKey(), FLICKR_API_KEY)
  assert.equal(apiSecret(), FLICKR_API_SECRET)
})

test('a key and secret that look wrong are turned away in plain words, before Flickr is asked', () => {
  assert.equal(credentialProblem(KEY, SECRET), null)
  assert.match(credentialProblem('too short', SECRET) ?? '', /32 letters and numbers/)
  assert.match(credentialProblem(KEY, 'short') ?? '', /16 letters and numbers/)
  assert.match(credentialProblem(KEY + ' ', SECRET) ?? '', /32/)   // a stray space is not a key
  assert.match(credentialProblem(KEY.replace('0', 'g'), SECRET) ?? '', /32/)
})

test('the key built into the app is recognized, with any capital letters, and not accepted as a key of your own', () => {
  assert.equal(isBuiltInKey(FLICKR_API_KEY), true)
  assert.equal(isBuiltInKey(' ' + FLICKR_API_KEY.toUpperCase() + ' '), true)
  assert.equal(isBuiltInKey(KEY), false)
  if (/^[0-9a-f]{32}$/i.test(FLICKR_API_KEY)) assert.match(credentialProblem(FLICKR_API_KEY, SECRET) ?? '', /already uses/)
})

test('your own key is kept encrypted for editing only: viewing keeps the built-in key even after it is saved, and forgetting it removes the file', async () => {
  await keychain(true); fresh()
  saveOwnKey(KEY, SECRET)
  assert.equal(hasEditingKey(), true)
  assert.deepEqual(editCredentials(), { key: KEY, secret: SECRET })
  assert.equal(apiKey(), FLICKR_API_KEY, 'viewing never uses it')
  assert.equal(apiSecret(), FLICKR_API_SECRET)
  assert.deepEqual(credentials(), { key: FLICKR_API_KEY, secret: FLICKR_API_SECRET })
  assert.equal(ownKeyHint(), KEY.slice(-4))
  await secretsWritten()   // saved in the background (#420)
  const onDisk = readFileSync(keyFile(), 'utf-8')
  assert.ok(!onDisk.includes(KEY) && !onDisk.includes(SECRET), 'neither is written as plain text')
  await restart()   // as after a restart: read from the file again
  assert.deepEqual(editCredentials(), { key: KEY, secret: SECRET })
  clearOwnKey()
  assert.equal(existsSync(keyFile()), false)
  assert.equal(hasEditingKey(), false)
  assert.equal(apiKey(), FLICKR_API_KEY)
})

test('where the keychain cannot be used, nothing is saved and editing has no key', async () => {
  await keychain(false); fresh()
  assert.throws(() => saveOwnKey(KEY, SECRET), /not saved/)
  assert.equal(existsSync(keyFile()), false)
  assert.equal(hasEditingKey(), false)
  assert.equal(apiKey(), FLICKR_API_KEY)
})

test('a saved file that cannot be read or is not a key is ignored, not trusted, and never deleted', async () => {
  await keychain(true); fresh()
  saveOwnKey(KEY, SECRET)
  storage.decryptString = () => { throw new Error('keychain locked') }
  await restart()
  assert.equal(hasEditingKey(), false)
  assert.equal(apiKey(), FLICKR_API_KEY)
  assert.ok(existsSync(keyFile()), 'a file that couldn\'t be read is kept')
  storage.decryptString = () => JSON.stringify({ key: 'nope', secret: 'nope' })
  await restart()
  assert.equal(hasEditingKey(), false)
  await keychain(true); fresh()
})

test('Flickr must accept a key and secret before they count: accepted, refused (401), and not reachable', async () => {
  const post = axios.post
  try {
    ;(axios as unknown as { post: unknown }).post = async () => ({ data: 'oauth_callback_confirmed=true&oauth_token=abc&oauth_token_secret=def' })
    assert.deepEqual(await checkCredentials(KEY, SECRET), { ok: true })
    ;(axios as unknown as { post: unknown }).post = async () => { throw Object.assign(new Error('x'), { response: { status: 401 } }) }
    const refused = await checkCredentials(KEY, SECRET)
    assert.equal(refused.ok, false)
    assert.match(refused.ok ? '' : refused.message, /did not accept/)
    ;(axios as unknown as { post: unknown }).post = async () => { throw new Error('offline') }
    const offline = await checkCredentials(KEY, SECRET)
    assert.match(offline.ok ? '' : offline.message, /Couldn't reach Flickr/)
    // a key that is the wrong shape never reaches Flickr
    let asked = false
    ;(axios as unknown as { post: unknown }).post = async () => { asked = true; return { data: '' } }
    const bad = await checkCredentials('short', SECRET)
    assert.equal(bad.ok, false)
    assert.equal(asked, false)
  } finally {
    ;(axios as unknown as { post: unknown }).post = post
  }
})

// The class of mistake this prevents: a new place in the app that reads the built-in key straight from config.ts would ignore the key you saved
test('nothing but credentials.ts reads the built-in key or secret', () => {
  const dir = join(__dirname, '..', 'src')
  const files: string[] = []
  const walk = (d: string): void => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f.name)) files.push(p) } }
  walk(dir)
  const allowed = new Set(['config.ts', 'config.example.ts', 'credentials.ts'])
  for (const file of files) {
    const name = file.split('/').pop() as string
    if (allowed.has(name)) continue
    const source = readFileSync(file, 'utf-8')
    assert.ok(!/FLICKR_API_KEY|FLICKR_API_SECRET/.test(source), `${file} reads the built-in key; use apiKey() or apiSecret() from credentials.ts`)
    assert.ok(!/from '\.\/config'/.test(source), `${file} imports config.ts; only credentials.ts may`)
  }
  for (const name of ['flickr.ts', 'tagIndex.ts']) {
    const source = readFileSync(join(dir, 'main', name), 'utf-8')
    assert.ok(/apiKey\(\)/.test(source), `${name} signs its calls with apiKey()`)
  }
})
