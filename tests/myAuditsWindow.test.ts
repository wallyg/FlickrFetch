import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addIgnore, removeIgnore, addIgnores, removeIgnores, readIgnores, IGNORES_MARK, PENDING_IGNORES } from '../src/main/myAudits'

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
  assert.match(s, /if \(url\.split\('#'\)\[0\] === own\) return/, 'only the page itself loads in the window (code review 3.27)')
  assert.match(s, /e\.sender === auditsWin\.webContents/)
  assert.match(s, /open: \(path: string\) => Promise<string> = showInWindow/, 'the My audits button opens the window')
  assert.match(src('electron.vite.config.ts'), /audits: 'src\/preload\/audits\.ts'/)
  const pre = src('src/preload/audits.ts')
  assert.deepEqual([...pre.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map(m => m[1]), ['auditsWin:refresh', 'auditsWin:lastRefreshed', 'auditsWin:ignored', 'auditsWin:ignore', 'auditsWin:unignore', 'auditsWin:ignoreMany', 'auditsWin:unignoreMany', 'auditsWin:notRule', 'auditsWin:insideRule', 'auditsWin:undoNotRule', 'auditsWin:reload', 'auditsWin:find', 'auditsWin:stopFind', 'auditsWin:stopFind'], 'nothing more than the page needs (insideRule: #457; reload, find and stopFind: the window\'s own bars, 3.35 UAT)')
  assert.doesNotMatch(pre.slice(pre.indexOf('Shown in the window itself')), /exposeInMainWorld/, 'the bars are drawn by the window itself; the page gets nothing new')
})

test('Ignore all keeps many photos of one list in one go, and Bring back all undoes it (9 Dec)', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ff-audits-'))
  addIgnore(folder, 'Doubled words', '5', 'already')
  assert.equal(addIgnores(folder, 'Doubled words', [{ photo: '5', title: 'already' }, { photo: '6', title: 'six' }, { photo: 'x7', title: 'bad' }, { photo: '7', title: 'seven' }]), 2, 'new and valid only')
  assert.deepEqual(readIgnores(folder).map(r => r.photo), ['5', '6', '7'])
  assert.equal(addIgnores(folder, 'Doubled words', 'not a list'), 0)
  assert.equal(removeIgnores(folder, 'Doubled words', ['6', '7', '99']), 2)
  assert.deepEqual(readIgnores(folder).map(r => r.photo), ['5'])
  assert.equal(removeIgnores(folder, 'Another list', ['5']), 0, 'only that list')
})

test('code review, 9 Dec: Refresh from the window reloads only when the script worked; renamed checks\' phrases match their names', () => {
  const s = src('src/main/myAudits.ts')
  const refresh = s.slice(s.indexOf("ipcMain.handle('auditsWin:refresh'"), s.indexOf("ipcMain.handle('auditsWin:lastRefreshed'"))
  assert.match(refresh, /if \(await refreshFailed\(folder, REFRESH_LIMIT_MS\)\) return \{ refreshed: false \}/)
  assert.ok(refresh.indexOf('refreshFailed') < refresh.indexOf('showInWindow'), 'checked before reloading')
  const rules = src('src/shared/cleanupRules.ts')
  assert.match(rules, /phrase: 'a description that looks blank'/)
  assert.match(rules, /phrase: 'a pin at 0, 0'/)
  assert.match(rules, /phrase: 'an unknown or default date'/)
})
