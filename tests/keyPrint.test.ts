import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import axios from 'axios'
import { safeStorage, app } from 'electron'
import { keyPrint, saveOwnKey, clearOwnKey, forgetCredentialsCache } from '../src/main/credentials'
import { FLICKR_API_KEY } from '../src/main/config'
import { getOAuthHeader, getOAuthHeaderForPost, onKeyMismatch, KeyMismatchError, startOAuthFlow, exchangeVerifier } from '../src/main/auth'
import { checkSignIn } from '../src/main/flickr'
import { loadSecrets } from '../src/main/secretStore'
import type { FlickrTokenData } from '../src/shared/types'

// A sign-in remembers which key made it (#317): with another key in use it is refused before Flickr is asked, instead of Flickr answering "Invalid auth token".

const KEY1 = '1111111111111111aaaaaaaaaaaaaaaa'
const KEY2 = '2222222222222222bbbbbbbbbbbbbbbb'
const SECRET = '0123456789abcdef'
type FakeStorage = { isEncryptionAvailable: () => boolean; encryptString: (s: string) => Buffer; decryptString: (b: Buffer) => string }
const storage = safeStorage as unknown as FakeStorage
storage.isEncryptionAvailable = () => true
storage.encryptString = s => Buffer.from(s.split('').reverse().join(''), 'utf-8')
storage.decryptString = b => b.toString('utf-8').split('').reverse().join('')
const keyFile = (): string => join(app.getPath('userData') as string, 'key.enc')
before(async () => { await loadSecrets([]) })   // the app reads the keychain once at startup (#420)
const tokenOf = (print?: string): FlickrTokenData => ({ accessToken: 'tok', accessTokenSecret: 'sec', nsid: '1@N00', username: 'u', realname: 'U', perms: 'read', keyPrint: print })
const told: string[] = []
onKeyMismatch(t => told.push(t))

test('a fingerprint is short, the same for the same key whatever its capitals, different for another key, and does not contain the key', () => {
  assert.equal(keyPrint(KEY1), keyPrint(KEY1.toUpperCase()))
  assert.notEqual(keyPrint(KEY1), keyPrint(KEY2))
  assert.equal(keyPrint(KEY1).length, 12)
  assert.ok(!KEY1.includes(keyPrint(KEY1)))
})

const SHARED = keyPrint(FLICKR_API_KEY)   // what a viewing sign-in is stamped with: viewing always uses the built-in key (#318)

test('a viewing sign-in made with the shared key is signed as usual, even with a key of your own saved; one from before 3.17 has no fingerprint and is trusted', () => {
  clearOwnKey(); saveOwnKey(KEY1, SECRET); told.length = 0
  assert.ok(getOAuthHeader('https://example.test/a', 'GET', tokenOf(SHARED)).Authorization)
  assert.ok(getOAuthHeader('https://example.test/a', 'GET', tokenOf(undefined)).Authorization)
  assert.deepEqual(told, [])
  clearOwnKey(); forgetCredentialsCache()
})

test('a viewing sign-in made with another key is refused before any call, for reads and for writes, and the one place that cares is told which sign-in', () => {
  clearOwnKey(); told.length = 0
  assert.throws(() => getOAuthHeader('https://example.test/a', 'GET', tokenOf(keyPrint(KEY2))), KeyMismatchError)
  assert.throws(() => getOAuthHeaderForPost('https://example.test/a', { a: 'b' }, tokenOf(keyPrint(KEY2))), KeyMismatchError)
  assert.deepEqual(told, ['tok', 'tok'])
})

test('an editing sign-in is signed with your own key: made with it, fine; made with another key, or with no key saved, refused without signing anyone out', () => {
  clearOwnKey(); saveOwnKey(KEY1, SECRET); told.length = 0
  assert.ok(getOAuthHeader('https://example.test/a', 'GET', tokenOf(keyPrint(KEY1)), 'edit').Authorization)
  assert.ok(getOAuthHeaderForPost('https://example.test/a', { a: 'b' }, tokenOf(keyPrint(KEY1)), 'edit').Authorization)
  assert.throws(() => getOAuthHeader('https://example.test/a', 'GET', tokenOf(keyPrint(KEY2)), 'edit'), KeyMismatchError)
  assert.throws(() => getOAuthHeader('https://example.test/a', 'GET', tokenOf(undefined), 'edit'), KeyMismatchError, 'an editing sign-in always carries its fingerprint')
  clearOwnKey(); forgetCredentialsCache()
  assert.throws(() => getOAuthHeader('https://example.test/a', 'GET', tokenOf(keyPrint(KEY1)), 'edit'), KeyMismatchError)
  assert.deepEqual(told, [], 'only a viewing sign-in signs you out')
})

test('when another copy of the app saved a new editing key, this copy refuses the editing sign-in until it starts again, without signing anyone out', () => {
  // Since 3.33 the key file is read once at startup (#420), and only one copy of the app runs at a time (requestSingleInstanceLock)
  clearOwnKey(); saveOwnKey(KEY1, SECRET)
  told.length = 0
  assert.throws(() => getOAuthHeader('https://example.test/a', 'GET', tokenOf(keyPrint(KEY2)), 'edit'), KeyMismatchError)
  assert.deepEqual(told, [], 'nobody is signed out')
  clearOwnKey(); forgetCredentialsCache()
})

test('App health says the key and sign-in do not match, without asking Flickr', async () => {
  clearOwnKey()
  const post = axios.post
  let asked = false
  ;(axios as unknown as { post: unknown }).post = async () => { asked = true; return { data: '' } }
  try {
    const result = await checkSignIn(tokenOf(keyPrint(KEY2)))
    assert.equal(result.state, 'key-mismatch')
    assert.equal(asked, false)
  } finally { ;(axios as unknown as { post: unknown }).post = post }
})

test('a new sign-in is stamped with the key it started with: the shared key for viewing, your own for editing', async () => {
  clearOwnKey(); saveOwnKey(KEY1, SECRET)
  const post = axios.post
  let step = 0
  ;(axios as unknown as { post: unknown }).post = async () => ({
    data: step++ % 2 === 0 ? 'oauth_callback_confirmed=true&oauth_token=rt&oauth_token_secret=rs' : 'oauth_token=at&oauth_token_secret=as&user_nsid=1%40N00&username=u&fullname=U'
  })
  try {
    await startOAuthFlow('read')
    assert.equal((await exchangeVerifier('123-456-789')).keyPrint, SHARED)
    await startOAuthFlow('write', 'edit')
    assert.equal((await exchangeVerifier('123-456-789')).keyPrint, keyPrint(KEY1))
  } finally { ;(axios as unknown as { post: unknown }).post = post; clearOwnKey(); forgetCredentialsCache() }
})

// The class of mistake this prevents: a new way of signing a call that skips the check, so a mismatched sign-in reaches Flickr again
test('every signed call goes through the two signing functions that check, and nothing else signs with a token', () => {
  const auth = readFileSync(join(process.cwd(), 'src/main/auth.ts'), 'utf8')
  assert.equal((auth.match(/assertKeyMatches\(tokenData, identity\)/g) ?? []).length, 2)
  const main = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.match(main, /app:signInKeyMismatch/)
  assert.match(main, /keyMismatch: true/)
})
