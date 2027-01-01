// Opens the DMG in dist/ and checks that it is the one to publish. Nothing is changed or sent.
//   npm run release:check                       a release signed by Apple
//   npm run release:check -- --before-apple     signed with your own certificate, until Apple approves the account
//   npm run release:check -- --published        after publishing: the files on GitHub are the ones that were checked
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { getCurrentFuseWire } from '@electron/fuses'
import { exceptionsIn, listed, ONLY_EXCEPTION, switchProblems } from './releaseParts.mjs'

const root = resolve(import.meta.dirname, '..')
const RECORD = join(root, 'dist', 'release-check.json')
const hash = (file, kind, as) => createHash(kind).update(readFileSync(file)).digest(as)
// codesign and spctl answer on the error channel, so both are read
const ask = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` } }

async function check(beforeApple) {
  const problems = [], say = (ok, what) => { console.log(`${ok ? '  ok ' : ' NO  '} ${what}`); if (!ok) problems.push(what) }
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const name = `FlickrFetch-${version}-arm64.dmg`, dmg = join(root, 'dist', name), ymlFile = join(root, 'dist', 'latest-mac.yml')
  if (!existsSync(dmg) || !existsSync(ymlFile)) { console.error(`dist/ has no ${name} with its latest-mac.yml. Build it first.`); return 1 }

  say(!ask('git', ['-C', root, 'status', '--porcelain']).out.trim(), 'everything is committed')
  const yml = listed(readFileSync(ymlFile, 'utf8'), name)
  say(yml.version === version, `latest-mac.yml is for ${version}`)
  say(yml.sha512 === hash(dmg, 'sha512', 'base64') && yml.size === statSync(dmg).size, 'latest-mac.yml matches the DMG')

  const at = mkdtempSync(join(tmpdir(), 'flickrfetch-check-'))
  const mounted = ask('hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-mountpoint', at])
  if (!mounted.ok) { rmdirSync(at); console.error('The DMG didn’t open.'); return 1 }
  try {
    const app = join(at, 'FlickrFetch.app'), info = k => ask('plutil', ['-extract', k, 'raw', join(app, 'Contents/Info.plist')]).out.trim()
    say(info('CFBundleShortVersionString') === version, `the app inside is ${version}`)
    say(ask('codesign', ['--verify', '--deep', '--strict', app]).ok, 'the signature is whole')
    const wrong = switchProblems(await getCurrentFuseWire(app))
    say(wrong.length === 0, `Electron’s switches are set${wrong.length ? ` (not: ${wrong.join(', ')})` : ''}`)
    const asked = exceptionsIn(ask('codesign', ['-d', '--entitlements', '-', '--xml', app]).out)
    const unpacked = join(app, 'Contents/Resources/app.asar.unpacked/node_modules')
    say(existsSync(join(unpacked, 'better-sqlite3/prebuilds/darwin-arm64.node')), 'the database part is there')
    say(['', 'exiftool-vendored/node_modules/'].some(d => existsSync(join(unpacked, d, 'exiftool-vendored.pl/bin/exiftool'))), 'ExifTool is there')
    say(!['build', 'deps', 'src', 'prebuilds/darwin-x64.node'].some(f => existsSync(join(unpacked, 'better-sqlite3', f))), 'no leftovers from the database library')
    if (beforeApple) {
      say(asked.length === 0, 'no exceptions asked for')
      console.log(' note  signed without Apple, so macOS warns people when they first open it')
    } else {
      const signed = ask('codesign', ['-dvv', app]).out
      say(/Authority=Developer ID Application: /.test(signed) && /flags=0x[0-9a-f]+\([^)]*runtime/.test(signed), 'signed with the Apple certificate, with Apple’s stricter rules on')
      say(asked.length === 1 && asked[0] === ONLY_EXCEPTION, `only one exception asked for${asked.length === 1 ? '' : ` (found: ${asked.join(', ') || 'none'})`}`)
      say(/source=Notarized Developer ID/.test(ask('spctl', ['-a', '-t', 'exec', '-vv', app]).out), 'macOS accepts it as checked by Apple')
      say(ask('xcrun', ['stapler', 'validate', app]).ok, 'Apple’s approval is attached, so it opens offline')
    }
  } finally { ask('hdiutil', ['detach', at]); try { rmdirSync(at) } catch { /* still closing */ } }

  if (problems.length) { console.error(`\nDon’t publish this: ${problems.length} of the checks failed.`); return 1 }
  const files = Object.fromEntries([name, `${name}.blockmap`, 'latest-mac.yml'].map(f => [f, hash(join(root, 'dist', f), 'sha256', 'hex')]))
  writeFileSync(RECORD, JSON.stringify({ version, commit: ask('git', ['-C', root, 'rev-parse', 'HEAD']).out.trim(), files }, null, 2))
  console.log(`\nReady to test and publish. Its fingerprint (SHA-256):\n  ${files[name]}`)
  return 0
}

function published() {
  if (!existsSync(RECORD)) { console.error('Run the check before publishing first.'); return 1 }
  const { version, files } = JSON.parse(readFileSync(RECORD, 'utf8'))
  const { assets } = JSON.parse(execFileSync('gh', ['release', 'view', `v${version}`, '--repo', 'wallyg/FlickrFetch', '--json', 'assets'], { encoding: 'utf8' }))
  let bad = 0
  for (const [name, sha] of Object.entries(files)) { const ok = assets.find(a => a.name === name)?.digest === `sha256:${sha}`; console.log(`${ok ? '  ok ' : ' NO  '} ${name}`); if (!ok) bad++ }
  console.log(bad ? '\nWhat’s on GitHub isn’t what was checked.' : '\nGitHub has exactly the files that were checked.')
  return bad ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(process.argv.includes('--published') ? published() : await check(process.argv.includes('--before-apple')))
