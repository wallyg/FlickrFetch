// Makes the copy people download: signed with the Apple certificate, checked by Apple (notarized), then checked here (npm run release:check).
// It publishes nothing. Test the DMG it leaves in dist/, then put that same file on GitHub: any change means starting again.
//
// It needs two things in this Mac's keychain, both set up once by the owner:
//   - a "Developer ID Application" certificate with its private key
//   - a notarytool sign-in saved as "flickrfetch-notary" (xcrun notarytool store-credentials flickrfetch-notary)
// Only that name is used here. No password or key is ever read, printed or passed on.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const PROFILE = 'flickrfetch-notary'
const stop = why => { console.error(`\nStopped: ${why}`); process.exit(1) }
const read = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' })

if (read('git', ['status', '--porcelain']).trim()) stop('some changes aren’t committed yet. Commit them first, so the release matches the code on GitHub.')
if (!read('security', ['find-identity', '-v', '-p', 'codesigning']).includes('Developer ID Application')) stop('there is no “Developer ID Application” certificate in the keychain. Until Apple approves the account, use npm run build:local.')

// The build gets the name of the saved sign-in and nothing else: other signing settings in the environment are left out
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(APPLE_|CSC_|WIN_CSC_)/.test(k)))
env.APPLE_KEYCHAIN_PROFILE = PROFILE
const run = (cmd, args) => { try { execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env }) } catch { stop(`${cmd} ${args[0] ?? ''} didn’t finish. See the lines above.`) } }

run('npm', ['test'])
for (const d of ['dist', 'out']) rmSync(join(root, d), { recursive: true, force: true })
run('npx', ['electron-vite', 'build'])
run('npx', ['electron-builder', '--config', 'electron-builder.release.yml', '--publish', 'never'])

// The app inside is notarized and stapled by now. The DMG is sent too, but not stapled: that would change the file after its checksum is in latest-mac.yml
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
run('xcrun', ['notarytool', 'submit', `dist/FlickrFetch-${version}-arm64.dmg`, '--keychain-profile', PROFILE, '--wait'])
run('node', ['scripts/releaseCheck.mjs'])
