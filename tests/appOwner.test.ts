import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { saveToken, clearToken } from '../src/main/auth'
import { isAppOwner, APP_OWNER_NSID } from '../src/main/appOwner'
import type { FlickrTokenData } from '../src/shared/types'

// The App health screen is for the app's owner only (#314): recognized by the signed-in Flickr account, and checked in the main process.

type FakeStorage = { isEncryptionAvailable: () => boolean; encryptString: (s: string) => Buffer; decryptString: (b: Buffer) => string }
const storage = safeStorage as unknown as FakeStorage
storage.isEncryptionAvailable = () => true
storage.encryptString = s => Buffer.from(s, 'utf-8')
storage.decryptString = b => b.toString('utf-8')
const token = (nsid: string): FlickrTokenData => ({ accessToken: 'a', accessTokenSecret: 'b', nsid, username: 'x', realname: 'X' })

test('only the owner account counts as the owner, and nobody when signed out', () => {
  clearToken()
  assert.equal(isAppOwner(), false)
  saveToken(token('12345678@N00'))
  assert.equal(isAppOwner(), false)
  saveToken(token(APP_OWNER_NSID))
  assert.equal(isAppOwner(), true)
  clearToken()
})

test('the main process hands the numbers only to the owner, and nothing else gives them out', () => {
  const index = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf-8')
  const at = index.indexOf("ipcMain.handle('app:health'")
  assert.ok(at > 0, 'the app:health handler exists')
  assert.match(index.slice(at, at + 200), /isAppOwner\(\)/, 'app:health checks the account before answering')
  assert.equal((index.match(/requestLog\.stats\(\)/g) ?? []).length, 1, 'the request numbers leave the main process in one place only')
})
