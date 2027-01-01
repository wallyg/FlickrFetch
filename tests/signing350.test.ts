import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { exceptionsIn, listed, ONLY_EXCEPTION, switchProblems } from '../scripts/releaseParts.mjs'

// 3.50: getting ready for Apple's signature (#29). What ships must stay tight from the first signed copy on.
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

test('no certificate, key or sign-in file is in the repo, and git is told to leave them out', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: process.cwd(), encoding: 'utf8' }).split('\n')
  assert.deepEqual(tracked.filter(f => /\.(p12|p8|cer|certSigningRequest)$|(^|\/)\.env|electron-builder\.env$|src\/main\/config\.ts$/.test(f)), [])
  for (const p of ['*.p12', '*.p8', '*.cer', '*.certSigningRequest', '.env*', 'electron-builder.env', 'src/main/config.ts']) assert.ok(read('.gitignore').split('\n').includes(p), p)
})

test('FlickrFetch asks Apple for one exception only', () => {
  assert.deepEqual(exceptionsIn(read('resources/entitlements.mac.plist')), [ONLY_EXCEPTION])
  const release = read('electron-builder.release.yml')
  assert.match(release, /entitlements: resources\/entitlements\.mac\.plist\n  entitlementsInherit: resources\/entitlements\.mac\.plist/, 'or the build tool adds its own list')
  for (const line of ['forceCodeSigning: true', 'hardenedRuntime: true', 'notarize: true']) assert.ok(release.includes(line), line)
})

test('the local build really runs its signing script', () => {
  // electron-builder 26 leaves the app unsigned, without a word, when it finds no Apple certificate and isn't told "-" (found 31 Dec)
  assert.match(read('electron-builder.local.yml'), /identity: "-"\n  sign: scripts\/signLocally\.cjs\n/)
})

test('no command builds and publishes in one go, and the release build never carries a secret', () => {
  const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>
  assert.equal(scripts.build, undefined)
  for (const [name, cmd] of Object.entries(scripts)) if (cmd.includes('electron-builder')) assert.match(cmd, /--publish never/, name)
  const build = read('scripts/buildRelease.mjs').replace(/^\/\/.*$/gm, '')
  assert.match(build, /'--publish', 'never'/)
  assert.ok(!/PASSWORD|API_KEY|apple-id|--password/i.test(build), 'only the name of the saved sign-in')
})

test('the release check tells a changed file and a wrong switch from a right one', () => {
  const yml = 'version: 3.50.0\nfiles:\n  - url: FlickrFetch-3.50.0-arm64.dmg\n    sha512: abc==\n    size: 1234\npath: FlickrFetch-3.50.0-arm64.dmg\nsha512: other==\n'
  assert.deepEqual(listed(yml, 'FlickrFetch-3.50.0-arm64.dmg'), { version: '3.50.0', sha512: 'abc==', size: 1234 })
  assert.equal(listed(yml, 'FlickrFetch-3.49.0-arm64.dmg').sha512, undefined)
  const right = { 0: 48, 1: 48, 2: 48, 3: 48, 4: 49, 5: 49, 6: 48, 7: 49 }
  assert.deepEqual(switchProblems(right), [])
  assert.deepEqual(switchProblems({ ...right, 0: 49, 5: 48 }), ['RunAsNode', 'OnlyLoadAppFromAsar'])
})
