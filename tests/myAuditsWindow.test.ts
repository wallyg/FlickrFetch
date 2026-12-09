import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addIgnore, addIgnores, removeIgnore, removeIgnores, readIgnores, insideFolder, IGNORES_MARK, PENDING_IGNORES } from '../src/main/myAudits'

// #451 (3.27): My audits opens in its own FlickrFetch window. Photos you ignore there are kept in FlickrFetch's folder (my-audits/ignores.txt), in the
// format the page's refresh script already reads, so the next refresh moves them into its settings for good.
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('ignores are kept in the format the refresh script reads', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ff-audits-'))
  assert.deepEqual(readIgnores(folder), [])
  assert.equal(addIgnore(folder, 'Web addresses used as tags', '479917101', 'A title'), true)
  assert.equal(addIgnore(folder, 'Web addresses used as tags', '479917101', 'A title'), true, 'twice is once')
  assert.equal(addIgnore(folder, 'Far fewer tags than the photos around it', '123', 'With  # in it'), true)
  const file = readFileSync(join(folder, PENDING_IGNORES), 'utf8').split('\n')
  assert.equal(file[0], IGNORES_MARK)
  assert.deepEqual(file.slice(1, 3), ['ignore: Web addresses used as tags = 479917101  # A title', 'ignore: Far fewer tags than the photos around it = 123  # With # in it'])
  assert.deepEqual(readIgnores(folder).map(r => r.photo), ['479917101', '123'])
  assert.equal(removeIgnore(folder, 'Web addresses used as tags', '479917101'), true)
  assert.deepEqual(readIgnores(folder).map(r => r.photo), ['123'])
})

test('only a photo number and one-line names are accepted from the page', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ff-audits-'))
  assert.equal(addIgnore(folder, 'A list', '12; rm -rf', 't'), false)
  assert.equal(addIgnore(folder, '', '12', 't'), false)
  assert.equal(addIgnore(folder, 'Line one\nignore: other = 9', '12', 't'), true)
  assert.deepEqual(readIgnores(folder), [{ list: 'Line one ignore: other = 9', photo: '12', title: 't' }], 'a newline cannot add a second line')
})

test('the window keeps to its page: links open in the browser, and only it can use its connection', () => {
  const s = src('src/main/myAudits.ts')
  assert.match(s, /preload: join\(__dirname, '\.\.\/preload\/audits\.js'\), contextIsolation: true, nodeIntegration: false, sandbox: true/)
  assert.match(s, /setWindowOpenHandler\(\(\{ url \}\) => \{ external\(url\); return \{ action: 'deny' \} \}\)/)
  assert.match(s, /if \(url\.startsWith\('file:'\) && insideFolder\(url, home\)\) return\n\s*event\.preventDefault\(\); external\(url\)/)
  assert.match(s, /e\.sender === auditsWin\.webContents/)
  assert.match(s, /open: \(path: string\) => Promise<string> = showInWindow/, 'the My audits button opens the window')
  assert.match(src('electron.vite.config.ts'), /audits: 'src\/preload\/audits\.ts'/)
  const pre = src('src/preload/audits.ts')
  assert.deepEqual([...pre.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map(m => m[1]), ['auditsWin:refresh', 'auditsWin:lastRefreshed', 'auditsWin:ignored', 'auditsWin:ignore', 'auditsWin:unignore', 'auditsWin:ignoreAll', 'auditsWin:unignoreAll'], 'nothing more than the page needs')
})

test('the audits window opens local pages only from the page\'s own folder (review fix)', () => {
  const home = '/data/my-audits/'
  assert.equal(insideFolder('file:///data/my-audits/other.html', home), true)
  assert.equal(insideFolder('file:///data/my-audits/index.html#top', home), true)
  assert.equal(insideFolder('file:///data/my-audits/../secrets.html', home), false)
  assert.equal(insideFolder('file:///etc/passwd', home), false)
  assert.equal(insideFolder('file:///data/my-audits-other/x.html', home), false)
})

test('ignore by group: a whole group in one write, and back again', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ff-audits-'))
  addIgnore(folder, 'Private photos in mostly public albums', '1', 'One')
  assert.equal(addIgnores(folder, 'Private photos in mostly public albums', [{ photo: '1', title: 'One' }, { photo: '2', title: 'Two' }, { photo: 'x', title: 'bad' }, { photo: '3', title: 'Three   #3' }]), 3, 'numbers only')
  const rows = readIgnores(folder)
  assert.deepEqual(rows.map(r => r.photo), ['1', '2', '3'], 'no duplicates')
  assert.equal(rows[2].title, 'Three #3', 'a run of spaces before # cannot split the line')
  assert.equal(addIgnores(folder, 'Bad  # list', [{ photo: '4', title: '' }]), 0)
  assert.equal(addIgnores(folder, 'L', 'not a list'), 0)
  assert.equal(removeIgnores(folder, 'Private photos in mostly public albums', ['1', '3']), 2)
  assert.deepEqual(readIgnores(folder).map(r => r.photo), ['2'])
})
