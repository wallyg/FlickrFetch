import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import axios from 'axios'
import { safeStorage } from 'electron'
import { startOAuthFlow, exchangeVerifier, saveToken, loadToken, loadEditToken, clearToken, clearEditToken, splitOldSignIn, splitNoticePending, clearSplitNotice } from '../src/main/auth'
import { parsePerms, canEdit, editingStatus, requireEditing } from '../src/main/editing'
import { setPhotoTags, flickrHttp } from '../src/main/flickr'
import { keyPrint } from '../src/main/credentials'
import { saveOwnKey, clearOwnKey, forgetCredentialsCache } from '../src/main/credentials'
import { EDITING_AVAILABLE } from '../src/shared/features'
import { loadSecrets } from '../src/main/secretStore'
import type { FlickrTokenData } from '../src/shared/types'

// Editing is off unless turned on (#95, #318): a second sign-in that asked Flickr for permission to edit, made with a key of your own. Viewing never uses either.

const KEY = '0123456789abcdef0123456789abcdef'
const SECRET = '0123456789abcdef'
type FakeStorage = { isEncryptionAvailable: () => boolean; encryptString: (s: string) => Buffer; decryptString: (b: Buffer) => string }
const storage = safeStorage as unknown as FakeStorage
const scramble = (s: string): Buffer => Buffer.from(s.split('').reverse().join(''), 'utf-8')
const unscramble = (b: Buffer): string => b.toString('utf-8').split('').reverse().join('')
function fresh(): void {
  storage.isEncryptionAvailable = () => true
  storage.encryptString = scramble
  storage.decryptString = unscramble
  clearOwnKey(); forgetCredentialsCache(); clearToken(); clearEditToken(); clearSplitNotice()
}
// The app reads the keychain once at startup (#420); here the stand-in keychain is ready before any test
before(async () => { fresh(); await loadSecrets([]) })
const token = (perms?: 'read' | 'write'): FlickrTokenData => ({ accessToken: 'a', accessTokenSecret: 'b', nsid: '1@N01', username: 'me', realname: 'Me', keyPrint: keyPrint(KEY), ...(perms ? { perms } : {}) })
const post = (reply: string) => { (axios as unknown as { post: unknown }).post = async () => ({ data: reply }) }

test('what Flickr says a sign-in may do is read from its answer, and anything unclear counts as nothing', () => {
  assert.equal(parsePerms({ oauth: { perms: { _content: 'read' } } }), 'read')
  assert.equal(parsePerms({ oauth: { perms: { _content: 'write' } } }), 'write')
  assert.equal(parsePerms({ oauth: { perms: { _content: 'delete' } } }), 'write')
  assert.equal(parsePerms({ oauth: {} }), null)
  assert.equal(parsePerms({ stat: 'fail' }), null)
  assert.equal(parsePerms(null), null)
  assert.equal(parsePerms({ oauth: { perms: { _content: 'admin' } } }), null)
})

test('editing is off for a sign-in that only reads, an older sign-in with no record, and a write sign-in without a key of your own', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  assert.equal(canEdit(token('read'), true), false)
  assert.equal(canEdit(token(), true), false)
  assert.equal(canEdit(null, true), false)
  assert.equal(canEdit(token('write'), true), true)
  clearOwnKey()
  assert.equal(canEdit(token('write'), true), false, 'the shared key never edits')
  fresh()
})

test('editing is part of this version (3.17), and a sign-in that only reads still cannot edit', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken(token('read'))   // signed in for viewing as the same account: editing works only then (#538)
  assert.equal(EDITING_AVAILABLE, true, '3.17 ships the tag editor')
  saveToken(token('read'), 'edit')
  assert.equal(canEdit(token('read')), false)
  assert.equal(editingStatus().on, false)
  assert.equal(editingStatus().available, true)
  saveToken(token('write'), 'edit')
  assert.equal(canEdit(token('write')), true)
  assert.equal(editingStatus().on, true)
  fresh()
})

test('the switch can still turn editing off for everyone: with it off, nothing can edit, even with a write sign-in and a key of your own', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken(token('read'))
  saveToken(token('write'), 'edit')
  assert.equal(canEdit(token('write'), false), false)
  assert.equal(editingStatus(false).on, false)
  assert.equal(editingStatus(false).available, false)
  assert.equal(editingStatus(false).hasWriteSignIn, true, 'a write sign-in is still shown so it can be revoked')
  assert.throws(() => requireEditing(false), /isn't available yet/)
  fresh()
})

test('status and the guard that every write starts with', () => {
  fresh()
  assert.deepEqual(editingStatus(true), { on: false, hasOwnKey: false, available: true, hasWriteSignIn: false })
  assert.throws(() => requireEditing(true), /Editing is off/)
  saveOwnKey(KEY, SECRET)
  saveToken(token('read'))
  saveToken(token('read'), 'edit')
  assert.deepEqual(editingStatus(true), { on: false, hasOwnKey: true, available: true, hasWriteSignIn: false })
  assert.throws(() => requireEditing(true), /Editing is off/)
  saveToken(token('write'), 'edit')
  assert.deepEqual(editingStatus(true), { on: true, hasOwnKey: true, available: true, hasWriteSignIn: true })
  assert.equal(requireEditing(true).nsid, '1@N01')
  assert.equal(loadEditToken()?.perms, 'write', 'the permission is kept with the editing sign-in')
  assert.equal(loadToken()?.perms, 'read', 'the sign-in for viewing is a separate one, and was not touched')
  fresh()
})

test('#538: with nobody signed in for viewing, the saved editing sign-in can\'t edit, and it works again when the same account signs in', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken(token('write'), 'edit')
  assert.equal(editingStatus(true).on, false, 'signed out: nothing can edit')
  assert.throws(() => requireEditing(true), /Editing is off/)
  assert.equal(loadEditToken()?.perms, 'write', 'Sign out keeps it on this Mac')
  saveToken(token('read'))
  assert.equal(editingStatus(true).on, true, 'the same account signed back in')
  fresh()
})

test('the editing sign-in is used only for the account you are signed in with for viewing, and forgetting it leaves viewing alone', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken({ ...token('read'), nsid: '1@N01' })
  saveToken(token('write'), 'edit')
  assert.equal(editingStatus(true).on, true)
  saveToken({ ...token('read'), nsid: '2@N02' })
  assert.equal(editingStatus(true).on, false, 'another account is signed in')
  assert.throws(() => requireEditing(true), /Editing is off/)
  saveToken({ ...token('read'), nsid: '1@N01' })
  assert.equal(editingStatus(true).on, true)
  clearEditToken()
  assert.equal(editingStatus(true).on, false)
  assert.ok(loadToken(), 'viewing is still signed in')
  fresh()
})

test('before 3.19 one sign-in did every job: with a key of your own saved, a write sign-in becomes the editing sign-in and the viewing sign-in is dropped, once', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken({ ...token('write'), keyPrint: keyPrint(KEY) })
  assert.equal(splitOldSignIn(), true)
  assert.equal(loadToken(), null, 'it was made with the key that no longer views')
  assert.equal(loadEditToken()?.perms, 'write')
  assert.equal(editingStatus(true).hasOwnKey, true)
  assert.equal(splitNoticePending(), true, 'the sign-in page says why')
  assert.equal(splitOldSignIn(), false, 'nothing left to split')
  clearSplitNotice()
  assert.equal(splitNoticePending(), false)
  fresh()
})

test('a read-only sign-in made with your own key is simply dropped; one made with the shared key, or with no key of your own saved, is left alone', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken({ ...token('read'), keyPrint: keyPrint(KEY) })
  assert.equal(splitOldSignIn(), true)
  assert.equal(loadToken(), null)
  assert.equal(loadEditToken(), null, 'nothing to edit with')
  clearSplitNotice()
  saveToken({ ...token('read'), keyPrint: 'a-shared-key-print' })
  assert.equal(splitOldSignIn(), false, 'made with another key: already a viewing sign-in')
  assert.ok(loadToken())
  clearOwnKey(); forgetCredentialsCache()
  assert.equal(splitOldSignIn(), false, 'no key of your own: nothing to split')
  assert.ok(loadToken())
  assert.equal(splitNoticePending(), false)
  fresh()
})

test('a sign-in asks Flickr for read unless editing is being turned on', async () => {
  const original = axios.post
  try {
    post('oauth_token=tok&oauth_token_secret=sec')
    assert.match(await startOAuthFlow(), /perms=read$/)
    assert.match(await startOAuthFlow('read'), /perms=read$/)
    saveOwnKey(KEY, SECRET)
    assert.match(await startOAuthFlow('write', 'edit'), /perms=write$/)
    clearOwnKey(); forgetCredentialsCache()
    await assert.rejects(() => startOAuthFlow('write', 'edit'), /key of your own/)
  } finally {
    (axios as unknown as { post: unknown }).post = original
  }
})

test('the code is exchanged without keeping the sign-in, and the token records what was asked for', async () => {
  fresh()
  const original = axios.post
  try {
    saveOwnKey(KEY, SECRET)
    post('oauth_token=tok&oauth_token_secret=sec')
    await startOAuthFlow('write', 'edit')
    post('oauth_token=acc&oauth_token_secret=accsec&user_nsid=1%40N01&username=me&fullname=Me')
    const exchanged = await exchangeVerifier('123456')
    assert.equal(exchanged.perms, 'write')
    assert.equal(loadToken(), null, 'nothing is kept until the caller has checked it')
    // a plain sign-in afterwards asks for read again
    post('oauth_token=tok&oauth_token_secret=sec')
    await startOAuthFlow()
    post('oauth_token=acc&oauth_token_secret=accsec&user_nsid=1%40N01&username=me')
    assert.equal((await exchangeVerifier('123456')).perms, 'read')
  } finally {
    (axios as unknown as { post: unknown }).post = original
    fresh()
  }
})

// The class of mistake: a screen or handler that writes to Flickr without asking whether editing is on
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
test('the only code that writes tags to Flickr is tagEdit.ts, and it checks that editing is on first', () => {
  const dir = join(__dirname, '..', 'src')
  const files: string[] = []
  const walk = (d: string): void => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f.name)) files.push(p) } }
  walk(dir)
  for (const file of files) {
    const name = file.split('/').pop() as string
    if (name === 'flickr.ts' || name === 'tagEdit.ts') continue
    assert.ok(!/setPhotoTags|photos\.setTags|photos\.addTags|photos\.removeTag/.test(readFileSync(file, 'utf-8')), `${file} writes tags; only tagEdit.ts may, after requireEditing()`)
  }
  const edit = readFileSync(join(dir, 'main', 'tagEdit.ts'), 'utf-8')
  // Each write (setTags, and since 3.38 addTags and removeTag) is called once, through editToken(), which asks requireEditing() first
  for (const call of ['setPhotoTags', 'addPhotoTags', 'removePhotoTag']) assert.equal((edit.match(new RegExp(`${call}\\(`, 'g')) ?? []).length, 1, `one place calls ${call}`)
  assert.match(edit, /await setPhotoTags\(photoId, tags, editToken\(\)\)/)
  assert.match(edit, /await addPhotoTags\(photoId, tags, editToken\(\)\)/)
  assert.match(edit, /return removePhotoTag\(tagId, editToken\(\)\)/)
  assert.match(edit, /function editToken\(\): FlickrTokenData \{\s*try \{ return requireEditing\(\) \}/)
})

test('the only code that writes titles and descriptions to Flickr is textEdit.ts, and it checks that editing is on first', () => {
  const dir = join(__dirname, '..', 'src')
  const files: string[] = []
  const walk = (d: string): void => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f.name)) files.push(p) } }
  walk(dir)
  for (const file of files) {
    const name = file.split('/').pop() as string
    if (name === 'flickr.ts' || name === 'textEdit.ts') continue
    assert.ok(!/setPhotoText|photos\.setMeta/.test(readFileSync(file, 'utf-8')), `${file} writes titles or descriptions; only textEdit.ts may, after requireEditing()`)
  }
  const edit = readFileSync(join(dir, 'main', 'textEdit.ts'), 'utf-8')
  assert.equal((edit.match(/setPhotoText\(/g) ?? []).length, 1, 'one place calls setPhotoText')
  assert.match(edit, /const signedIn = [^\n]*\{\s*try \{ return requireEditing\(\)/)
  assert.match(edit, /async write\(photoId, change\) \{ return setPhotoText\(photoId, change, signedIn\(\)\) \}/)
})

// After Update now, a ticked tag that has no photos left (replaced with Edit tag) is un-ticked, so the next Edit tag does not open with tags that are gone
test('the Tags screen un-ticks tags that no longer have any photo once the list is read again', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/components/TagsPanel.tsx'), 'utf8')
  assert.match(src, /seenVersion\.current === resultsVersion\) return/)
  assert.match(src, /tagsWithNoPhotos\(names\)/)
  assert.match(src, /gone\.forEach\(g => next\.delete\(g\)\)/)
})

// A paused run that changed nothing can be let go (Discard); one that changed photos keeps Undo, so it cannot be discarded
test('a paused edit is ended with Stop, whether or not it changed anything: Discard is gone (3.44)', () => {
  const read = (f: string): string => readFileSync(join(process.cwd(), 'src', f), 'utf8')
  assert.match(read('renderer/components/EditQueue.tsx'), /onStop=\{now \? \(\) => act\(\(\) => \(now\.going \? window\.flickrAPI\.stopEdit\(now\.id\) : window\.flickrAPI\.finishEditHere\(now\.id\)\)\) : undefined\}/)
  for (const f of ['main/tagEdit.ts', 'preload/index.ts', 'renderer/components/EditTagCard.tsx', 'renderer/components/EditQueue.tsx']) assert.doesNotMatch(read(f), /tagEdit:discard|>Discard</, f)
})

// The class of mistake this prevents (#318): viewing signed with the editing key or sign-in, which would break Discover again (Flickr limits a personal key to your own photos)
test('only the three editing calls use the editing key and sign-in; every other call in flickr.ts views with the shared key', () => {
  const flickr = readFileSync(join(__dirname, '..', 'src', 'main', 'flickr.ts'), 'utf-8')
  assert.equal((flickr.match(/editCredentials\(\)/g) ?? []).length, 1, 'only keyFor() reads the editing key')
  const editCalls = flickr.match(/getOAuthHeader(ForPost)?\([^)]*'edit'\)/g) ?? []
  assert.equal(editCalls.length, 2, 'getTagsForEdit and setPhotoTags (checkTokenPerms takes the identity it is given, and only the editing sign-in passes \'edit\')')
  assert.equal((flickr.match(/keyFor\('edit'\)/g) ?? []).length, 2, 'the key for the editing reads and writes')
  assert.match(flickr, /api_key=\$\{encodeURIComponent\(keyFor\(identity\)\)\}/)
})

test('adding, replacing or forgetting your own key, and going back, never signs you out, and the sign-in page no longer offers a key switch', () => {
  const main = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf-8')
  assert.ok(!main.includes('signOutForKeyChange'), 'no sign-out for a key change')
  const login = readFileSync(join(__dirname, '..', 'src', 'renderer', 'pages', 'LoginPage.tsx'), 'utf-8')
  assert.ok(!/Use the shared key instead|useBuiltInKey|getKeyStatus/.test(login))
  const settings = readFileSync(join(__dirname, '..', 'src', 'renderer', 'components', 'FlickrAccessSettings.tsx'), 'utf-8')
  assert.ok(!/Switching keys signs you out|Going back to the shared key signs you out|Go back to the shared key|Use a key of your own/.test(settings))
  assert.match(settings, /Uses FlickrFetch's shared key/)
  assert.match(settings, /revokeEditing\(\)/)
  assert.match(main, /keySplit: true/)
})

test('Flickr access lists Viewing, then one Editing line with the key under it and the footnote last; App health groups by job, and its check says which sign-in it tests', () => {
  const settings = readFileSync(join(__dirname, '..', 'src', 'renderer', 'components', 'FlickrAccessSettings.tsx'), 'utf-8')
  const at = (needle: string): number => settings.indexOf(needle)
  assert.ok(at('Uses FlickrFetch') < at('>Editing</span>') && at('>Editing</span>') < at('Uses your key ending') && at('Uses your key ending') < at('Good to know'), 'the order')
  assert.ok(!settings.includes('Flickr caps how many requests'), 'a worry nobody can act on any more')
  const health = readFileSync(join(__dirname, '..', 'src', 'renderer', 'components', 'AppHealthModal.tsx'), 'utf-8')
  assert.ok(health.indexOf('>Viewing</p>') < health.indexOf('Check with Flickr') && health.indexOf('Check with Flickr') < health.indexOf('>Editing</p>'), 'the check sits under Viewing, because it tests the viewing sign-in')
  assert.match(health, /On: FlickrFetch can change your tags/)
  assert.ok(!health.includes('Flickr keys</p>'))
})

test('Settings and the Edit tag card word the setup steps the same way, from one place, in plain words', () => {
  const read = (f: string): string => readFileSync(join(__dirname, '..', 'src', 'renderer', 'components', f), 'utf-8')
  const steps = read('EditingSteps.tsx')
  for (const file of ['FlickrAccessSettings.tsx', 'EditingSetup.tsx']) {
    const src = read(file)
    assert.match(src, /<OwnKeyForm /, `${file} uses the shared key step`)
    assert.match(src, /<AllowChangesForm /, `${file} uses the shared allow step`)
    assert.ok(!/non-commercial use|Check and save the key|limit that's yours alone/.test(src), `${file} keeps its own old wording`)
  }
  assert.match(steps, /Get a key from Flickr/)
  assert.match(steps, />\{busy \? 'Checking…' : 'Save key'\}</)
  assert.ok(!/makes many requests|create an app/.test(steps), 'no developer jargon')
})

test('Editing is one line with one button, and nobody with a saved key is told to go and get one', () => {
  const settings = readFileSync(join(__dirname, '..', 'src', 'renderer', 'components', 'FlickrAccessSettings.tsx'), 'utf-8')
  assert.match(settings, /\{keyStatus\.own \? 'Turn on editing' : 'Set up editing…'\}/)
  assert.match(settings, />Turn off editing<\/button>/)
  assert.ok(!/Revoke editing access|Forget my key|Add your key|>Your key</.test(settings), 'the old three verbs and the second row are gone')
  assert.match(settings, /!canTurnOff && !keyStatus\.own && \(/, 'the get-a-key note only when there is no key')
  assert.match(settings, /Flickr still lists the permission/)
})

test('turning editing on says what happens next: a headed panel, steps in order, what to do after Flickr opens, and a line when it is done', () => {
  const read = (f: string): string => readFileSync(join(__dirname, '..', 'src', 'renderer', 'components', f), 'utf-8')
  const steps = read('EditingSteps.tsx'), settings = read('FlickrAccessSettings.tsx')
  assert.match(steps, /On Flickr, choose to allow changes\. Flickr then shows you a code\./)
  assert.match(steps, /Paste the code here when you have it/)
  assert.match(steps, /if \(opened\) codeRef\.current\?\.focus\(\)/)
  assert.match(settings, /\{fromScratch \? 'Set up editing' : 'Turn on editing'\}/)
  assert.match(settings, /Step 1 of 2: your key/)
  assert.match(settings, /Key saved\. Next, approve on Flickr\./)
  assert.match(settings, /Editing is on\. Use <b>Edit in FlickrFetch…<\/b> on any tag\./)
})

// A key and an editing sign-in that do not belong together, and an editing sign-in Flickr has taken back (found by the 3.19 code review)
const OTHER_KEY = 'ffffffffffffffffffffffffffffffff'

test('a sign-in made with another key than the saved one does not show editing as on, and Settings offers to turn it on', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken({ ...token('write'), keyPrint: keyPrint(OTHER_KEY) }, 'edit')
  assert.deepEqual(editingStatus(true), { on: false, hasOwnKey: true, available: true, hasWriteSignIn: false })
  assert.throws(() => requireEditing(true), /Editing is off/)
  fresh()
})

/** Flickr as a write and the check that follows it would see it: what the write answers, and what checkToken then says. */
async function writeAgainst(writeReply: unknown, checkReply: unknown, sign = token('write')): Promise<Error> {
  const post = axios.post, adapter = flickrHttp.defaults.adapter
  ;(axios as unknown as { post: unknown }).post = async () => ({ status: 200, data: writeReply })
  flickrHttp.defaults.adapter = async config => ({ data: checkReply, status: 200, statusText: 'OK', headers: {}, config })
  try {
    await setPhotoTags('1', ['a'], sign)
    throw new Error('the write was expected to stop')
  } catch (err) { return err as Error } finally { ;(axios as unknown as { post: unknown }).post = post; flickrHttp.defaults.adapter = adapter }
}
const signedIn = (): void => { fresh(); saveOwnKey(KEY, SECRET); saveToken(token('read')); saveToken(token('write'), 'edit') }
const REFUSED = { stat: 'fail', code: 98, message: 'Invalid auth token' }
const mayOnly = (perms: string) => ({ stat: 'ok', oauth: { perms: { _content: perms } } })

test('when Flickr confirms the editing permission is gone, the editing sign-in is forgotten and the run says to turn editing on again; viewing stays signed in', async () => {
  for (const [write, check] of [[REFUSED, REFUSED], [{ stat: 'fail', code: 99, message: 'Insufficient permissions' }, mayOnly('read')]] as const) {
    signedIn()
    const err = await writeAgainst(write, check)
    assert.match(err.message, /editing is now off\. Turn on editing again in Settings/)
    assert.equal(loadEditToken(), null)
    assert.ok(loadToken(), 'the viewing sign-in is not touched')
    assert.equal(editingStatus(true).on, false)
  }
  fresh()
})

test('one odd answer does not drop the editing sign-in', async () => {
  signedIn()
  const err = await writeAgainst(REFUSED, mayOnly('write'))
  assert.match(err.message, /Flickr refused the editing sign-in/)
  assert.ok(loadEditToken())
  fresh()
})

test('a key that no longer matches the editing sign-in stops the whole run, not photo by photo', async () => {
  signedIn()
  const err = await writeAgainst({ stat: 'ok' }, mayOnly('write'), { ...token('write'), keyPrint: keyPrint(OTHER_KEY) })
  assert.equal(err.constructor.name, 'StopEdit')
  assert.match(err.message, /no longer match/)
  fresh()
})

test('the one-time split lets the sign-in in use replace an older editing one, and a failure there cannot stop the window opening', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken({ ...token('write'), accessToken: 'older' }, 'edit')
  saveToken({ ...token('write'), accessToken: 'newest' })
  assert.equal(splitOldSignIn(), true)
  assert.equal(loadEditToken()?.accessToken, 'newest')
  assert.match(readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf-8'), /try \{ splitOldSignIn\(\) \} catch/)
  fresh()
})

test('the sign-in-once-more note only says the editing sign-in was kept when there is one', () => {
  const app = readFileSync(join(__dirname, '..', 'src', 'renderer', 'App.tsx'), 'utf-8')
  assert.match(app, /setNotice\(editKept \? KEY_SPLIT_EDITING : KEY_SPLIT\)/)
  assert.match(readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf-8'), /editKept: editingStatus\(\)\.hasWriteSignIn/)
})
