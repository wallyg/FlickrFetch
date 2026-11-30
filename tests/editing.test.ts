import test from 'node:test'
import assert from 'node:assert/strict'
import axios from 'axios'
import { safeStorage } from 'electron'
import { startOAuthFlow, exchangeVerifier, saveToken, loadToken, clearToken } from '../src/main/auth'
import { parsePerms, canEdit, editingStatus, requireEditing } from '../src/main/editing'
import { saveOwnKey, clearOwnKey, forgetCredentialsCache } from '../src/main/credentials'
import { EDITING_AVAILABLE } from '../src/shared/features'
import type { FlickrTokenData } from '../src/shared/types'

// Editing is off unless turned on (#95): a sign-in that asked Flickr for permission to edit, made with a key of your own.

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
  clearOwnKey(); forgetCredentialsCache(); clearToken()
}
const token = (perms?: 'read' | 'write'): FlickrTokenData => ({ accessToken: 'a', accessTokenSecret: 'b', nsid: '1@N01', username: 'me', realname: 'Me', ...(perms ? { perms } : {}) })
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
  assert.equal(EDITING_AVAILABLE, true, '3.17 ships the tag editor')
  saveToken(token('read'))
  assert.equal(canEdit(token('read')), false)
  assert.equal(editingStatus().on, false)
  assert.equal(editingStatus().available, true)
  saveToken(token('write'))
  assert.equal(canEdit(token('write')), true)
  assert.equal(editingStatus().on, true)
  fresh()
})

test('the switch can still turn editing off for everyone: with it off, nothing can edit, even with a write sign-in and a key of your own', () => {
  fresh()
  saveOwnKey(KEY, SECRET)
  saveToken(token('write'))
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
  assert.deepEqual(editingStatus(true), { on: false, hasOwnKey: true, available: true, hasWriteSignIn: false })
  assert.throws(() => requireEditing(true), /Editing is off/)
  saveToken(token('write'))
  assert.deepEqual(editingStatus(true), { on: true, hasOwnKey: true, available: true, hasWriteSignIn: true })
  assert.equal(requireEditing(true).nsid, '1@N01')
  assert.equal(loadToken()?.perms, 'write', 'the permission is kept with the sign-in')
  fresh()
})

test('a sign-in asks Flickr for read unless editing is being turned on', async () => {
  const original = axios.post
  try {
    post('oauth_token=tok&oauth_token_secret=sec')
    assert.match(await startOAuthFlow(), /perms=read$/)
    assert.match(await startOAuthFlow('read'), /perms=read$/)
    assert.match(await startOAuthFlow('write'), /perms=write$/)
  } finally {
    (axios as unknown as { post: unknown }).post = original
  }
})

test('the code is exchanged without keeping the sign-in, and the token records what was asked for', async () => {
  fresh()
  const original = axios.post
  try {
    post('oauth_token=tok&oauth_token_secret=sec')
    await startOAuthFlow('write')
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
  assert.equal((edit.match(/setPhotoTags\(/g) ?? []).length, 1, 'one place calls setPhotoTags')
  assert.match(edit, /async setTags\([^)]*\) \{\s*let token\s*try \{ token = requireEditing\(\)/)
})

// After Update now, a ticked tag that has no photos left (replaced with Edit tag) is un-ticked, so the next Edit tag does not open with tags that are gone
test('the Tags screen un-ticks tags that no longer have any photo once the list is read again', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/components/TagsPanel.tsx'), 'utf8')
  assert.match(src, /seenVersion\.current === resultsVersion\) return/)
  assert.match(src, /tagsWithNoPhotos\(names\)/)
  assert.match(src, /gone\.forEach\(g => next\.delete\(g\)\)/)
})

// A paused run that changed nothing can be let go (Discard); one that changed photos keeps Undo, so it cannot be discarded
test('Discard is offered only for a run that has changed nothing, and the main side refuses otherwise', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /p\.changed === 0 && <button[\s\S]{0,120}discardTagEdit/)
  const main = readFileSync(join(process.cwd(), 'src/main/tagEdit.ts'), 'utf8')
  assert.match(main, /tagEdit:discard/)
  assert.match(main, /counts\(runId\)\.changed > 0\) return \{ ok: false/)
})
