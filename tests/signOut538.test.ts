import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { removeAccountData, accountFileOf, REMOVED_NOTE } from '../src/main/removeData'
import { accountDbFile } from '../src/main/accountDb'

// #538: what Sign out removes (decided 15 Dec with Vera and Clara)
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

function mac(): { folder: string; temp: string; downloads: string; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'ff-signout-'))
  const folder = join(root, 'flickr-fetch'), temp = join(root, 'tmp'), downloads = join(root, 'Pictures', 'FlickrFetch')
  for (const d of [folder, temp, downloads, join(folder, 'map-tiles', '12'), join(temp, 'FlickrFetch-share')]) mkdirSync(d, { recursive: true })
  for (const f of ['token.enc', 'token-edit.enc', 'key.enc', 'settings.json', 'on-this-day.json', 'map-tiles/12/1.png']) writeFileSync(join(folder, f), 'x')
  mkdirSync(join(folder, 'my-audits'), { recursive: true }); writeFileSync(join(folder, 'my-audits', 'rules.txt'), 'x')
  writeFileSync(join(temp, 'FlickrFetch-share', 'collage.png'), 'x')
  writeFileSync(join(downloads, 'photo.jpg'), 'x')
  return { folder, temp, downloads, done: () => rmSync(root, { recursive: true, force: true }) }
}

test('the oldest account removes its data: its files go, the note says removed, and nobody else takes the name', async () => {
  const m = mac()
  try {
    const me = '111@N01', other = '222@N02'
    assert.equal(accountDbFile(m.folder, me), join(m.folder, 'flickrfetch.db'), 'the first account adopts the oldest file')
    const theirs = accountDbFile(m.folder, other)
    for (const f of ['flickrfetch.db', 'flickrfetch.db-wal', 'flickrfetch.db-shm', 'flickrfetch.db.before-3.22', 'flickrfetch.db.before-3.22-wal']) writeFileSync(join(m.folder, f), 'mine')
    writeFileSync(theirs, 'theirs')
    writeFileSync(`${theirs}.before-3.30`, 'theirs')
    const r = await removeAccountData(m.folder, me, m.temp)
    assert.deepEqual(r.failed, [])
    for (const f of ['flickrfetch.db', 'flickrfetch.db-wal', 'flickrfetch.db-shm', 'flickrfetch.db.before-3.22', 'flickrfetch.db.before-3.22-wal', 'on-this-day.json', 'map-tiles']) assert.ok(!existsSync(join(m.folder, f)), `${f} is gone`)
    assert.ok(!existsSync(join(m.temp, 'FlickrFetch-share')), 'share pictures are gone')
    assert.equal(readFileSync(join(m.folder, 'db-owner.txt'), 'utf8'), REMOVED_NOTE)
    // kept: other accounts, downloads, settings, sign-in files (the caller forgets editing and the sign-in), the key
    for (const f of ['settings.json', 'key.enc', 'token.enc', 'token-edit.enc', 'my-audits/rules.txt']) assert.ok(existsSync(join(m.folder, f)), `${f} stays`)   // My audits stays until it can be backed up (#578)
    assert.ok(existsSync(theirs) && existsSync(`${theirs}.before-3.30`), 'another account\'s library and its copies stay')
    assert.ok(existsSync(join(m.downloads, 'photo.jpg')), 'downloaded photos are never touched')
    // the other account still opens its own file; the one who removed gets a fresh file of their own
    assert.equal(accountDbFile(m.folder, other), theirs)
    assert.equal(accountDbFile(m.folder, me), join(m.folder, 'flickrfetch-111_N01.db'))
  } finally { m.done() }
})

test('a later account removes only its own file, and finding it never claims the oldest file', async () => {
  const m = mac()
  try {
    writeFileSync(join(m.folder, 'db-owner.txt'), '111@N01')
    writeFileSync(join(m.folder, 'flickrfetch.db'), 'first account')
    const mine = join(m.folder, 'flickrfetch-222_N02.db')
    for (const f of [mine, `${mine}-wal`, `${mine}-shm`]) writeFileSync(f, 'mine')
    assert.deepEqual(accountFileOf(m.folder, '222@N02'), { file: mine, legacy: false })
    const r = await removeAccountData(m.folder, '222@N02', m.temp)
    assert.deepEqual(r.failed, [])
    for (const f of [mine, `${mine}-wal`, `${mine}-shm`]) assert.ok(!existsSync(f))
    assert.ok(existsSync(join(m.folder, 'flickrfetch.db')), 'the first account\'s library stays')
    assert.equal(readFileSync(join(m.folder, 'db-owner.txt'), 'utf8'), '111@N01', 'the note is left alone')
  } finally { m.done() }
})

test('finding the file to remove never writes the owner note (accountDbFile would)', () => {
  const m = mac()
  try {
    accountFileOf(m.folder, '111@N01')
    assert.ok(!existsSync(join(m.folder, 'db-owner.txt')))
    assert.doesNotMatch(read('src/main/removeData.ts'), /accountDbFile\(/)
  } finally { m.done() }
})

test('a value that isn\'t an account ID removes nothing', async () => {
  const m = mac()
  try {
    writeFileSync(join(m.folder, 'flickrfetch.db'), 'x')
    const r = await removeAccountData(m.folder, '../../etc', m.temp)
    assert.ok(r.failed.length > 0)
    assert.ok(existsSync(join(m.folder, 'flickrfetch.db')))
  } finally { m.done() }
})

test('the editing permission works only while the same account is signed in, and remove-data forgets it', () => {
  assert.match(read('src/main/editing.ts'), /return edit && read && read\.nsid === edit\.nsid \? edit : null/)
  const index = read('src/main/index.ts')
  const handler = /ipcMain\.handle\('auth:signout'[\s\S]*?\n\}\)/.exec(index)?.[0] ?? ''
  assert.match(handler, /const remove = removeData === true/)
  assert.match(handler, /const nsid = loadToken\(\)\?\.nsid \?\? ''\n  await endAccountSession\(\)/, 'the account is read before the sign-in goes, and data goes only after the database closes')
  assert.match(handler, /if \(remove && nsid\) \{[\s\S]*removeAccountData\(app\.getPath\('userData'\), nsid, app\.getPath\('temp'\)\)[\s\S]*clearEditToken\(\)/)
  assert.ok(handler.indexOf('clearEditToken()') < handler.indexOf('clearToken()\n'), 'plain Sign out keeps editing; only remove-data forgets it')
  // the sign-outs that aren't the person's choice never delete data
  assert.equal((index.match(/removeAccountData\(/g) ?? []).length, 1)
})

test('the Sign out box: says what it stops, stays open while signing out, and the remove step names what goes and starts on Cancel', () => {
  const d = read('src/renderer/components/SignOutDialog.tsx')
  assert.match(d, /\{going \? 'Signing out…' : 'Sign out'\}/)
  assert.match(d, /Sign out and remove my data…/)
  assert.match(d, /useEffect\(\(\) => \{ if \(step === 'remove'\) \{ cancelRef\.current\?\.focus\(\); setCancelFocused\(document\.activeElement === cancelRef\.current\) \} \}, \[step\]\)/)
  assert.match(d, /Your downloaded photos and videos, your settings and the Flickr key you added in Settings stay\. Time Machine backups of this Mac may still have older copies\./)
  assert.match(d, /An edit is partway through: some photos are changed and some aren&rsquo;t yet\. If you remove your data, FlickrFetch can&rsquo;t finish or undo it\./)
  assert.match(d, /The edit that’s going pauses[^\n]*After you sign back in, press [^\n]*then press Resume\./, 'a plain Sign out pauses it; it is not in the stop list')
  assert.match(d, /Flickr will still list FlickrFetch as a connected app\. To remove it there too, go to/)
  assert.match(d, /your edit history, so past tag, title and description edits can&rsquo;t be undone from FlickrFetch/)
  assert.match(d, /your download record, so FlickrFetch won&rsquo;t know which photos you&rsquo;ve already downloaded/)
  const m = read('src/renderer/pages/MainPage.tsx')
  assert.match(m, /window\.flickrAPI\.onMenuSignOut\(\(\) => setShowSignOutConfirm\('choose'\)\)/, 'the Mac menu opens the box, never signs out straight away')
  assert.doesNotMatch(m, /onMenuSignOut\(\(\) => onSignOut\(\)\)/)
  assert.match(m, /window\.addEventListener\(OPEN_REMOVE_DATA, open\)/)
  assert.match(read('src/renderer/components/SettingsModal.tsx'), /Your data on this Mac[\s\S]{0,1200}window\.dispatchEvent\(new Event\(OPEN_REMOVE_DATA\)\)/)
})

test('3.33 UAT fix pass: curly apostrophes, a visible Cancel, the flickr.com line, a named account button, the Editing row, and Video resolution', () => {
  const d = read('src/renderer/components/SignOutDialog.tsx')
  assert.doesNotMatch(d, /that\\'s|someone\\'s|that's running/, 'curly apostrophes in the Sign out box, like the rest of it')
  assert.match(d, /\.\.\.\(cancelFocused \? styles\.focusRing : \{\}\)/)
  assert.match(d, /You&rsquo;ll need to sign in again to use FlickrFetch\. To download photos that aren&rsquo;t public at full size, also press Sign in to flickr\.com&hellip; in Settings &rsaquo; General &rsaquo; Flickr access\./)
  assert.match(read('src/renderer/components/FlickrAccessSettings.tsx'), /'Sign in to flickr\.com…'/, 'the button the Sign out box names exists with that name')
  assert.match(read('src/renderer/pages/MainPage.tsx'), /aria-label=\{`Account menu for \$\{displayName\}\$\{upkeepNote \? ' · App health has a note' : ''\}`\} aria-haspopup="menu" aria-expanded=\{showAvatarPopover\}/)
  const f = read('src/renderer/components/FlickrAccessSettings.tsx')
  assert.match(f, /'Off'\}<\/b>\n      <\/div>\n[\s\S]{0,200}\{panel === 'none' && \(\n        <div style=\{styles\.row\}>\n          <span style=\{styles\.label\} \/>/, 'the editing button sits on its own line under the words')
  assert.match(read('src/renderer/components/PhotoDetail.tsx'), /\{photo\.media === 'video' \? 'Video resolution' : 'Photo resolution'\}/)
})
