import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { auditsPage, openMyAudits, AUDITS_PAGE, AUDITS_SCRIPT } from '../src/main/myAudits'

// The personal audits link (#384): shown only when there is a page; one fixed script brings it up to date first.
const fresh = (): string => mkdtempSync(join(tmpdir(), 'ff-audits-'))
const page = (folder: string, text = 'old'): void => writeFileSync(join(folder, AUDITS_PAGE), text)
const script = (folder: string, body: string): void => writeFileSync(join(folder, AUDITS_SCRIPT), `#!/bin/bash\n${body}\n`)   // not marked executable: it is run by bash
const opener = (): { seen: string[]; open: (p: string) => Promise<string> } => { const seen: string[] = []; return { seen, open: async p => { seen.push(readFileSync(p, 'utf8')); return '' } } }

test('there is no link without a page', async () => {
  const folder = fresh()
  assert.equal(auditsPage(folder), null)
  assert.equal(auditsPage(join(folder, 'nowhere')), null)
  const o = opener()
  script(folder, 'echo ran > ran.txt')
  assert.deepEqual(await openMyAudits(folder, o.open, 10_000, () => undefined), { opened: false, refreshFailed: false })
  assert.equal(o.seen.length, 0)
  assert.throws(() => readFileSync(join(folder, 'ran.txt')))   // nothing is run when there is nothing to open
})

test('the page may be a link to a web page elsewhere, but not to anything else', () => {
  const folder = fresh(), elsewhere = fresh()
  writeFileSync(join(elsewhere, 'mine.html'), 'x')
  symlinkSync(join(elsewhere, 'mine.html'), join(folder, AUDITS_PAGE))
  assert.equal(auditsPage(folder), realpathSync(join(elsewhere, 'mine.html')))
  const other = fresh()
  writeFileSync(join(elsewhere, 'run.command'), 'x')
  symlinkSync(join(elsewhere, 'run.command'), join(other, AUDITS_PAGE))
  assert.equal(auditsPage(other), null)
  const dir = fresh()
  mkdirSync(join(dir, AUDITS_PAGE))
  assert.equal(auditsPage(dir), null)
})

test('the page opens at once; the script then runs behind it, told not to open the page itself, and the window is told it worked (3.35 UAT)', async () => {
  const folder = fresh(), o = opener()
  page(folder)
  script(folder, `printf 'new %s' "$NO_OPEN" > ${AUDITS_PAGE}`)
  const done = new Promise<boolean>(resolve => { void openMyAudits(folder, o.open, 10_000, resolve).then(r => assert.deepEqual(r, { opened: true, refreshFailed: false })) })
  assert.equal(await done, true)
  assert.deepEqual(o.seen, ['old'])
  assert.equal(readFileSync(join(folder, AUDITS_PAGE), 'utf8'), 'new 1')
})

test('with no script the page just opens', async () => {
  const folder = fresh(), o = opener()
  page(folder)
  assert.deepEqual(await openMyAudits(folder, o.open, 10_000, () => undefined), { opened: true, refreshFailed: false })
  assert.deepEqual(o.seen, ['old'])
})

test('a script that fails, or runs too long, leaves the old page open and says so', async () => {
  for (const [body, limit] of [['exit 3', 10_000], ['exec sleep 5', 200]] as const) {
    const folder = fresh(), o = opener()
    page(folder)
    script(folder, body)
    const done = new Promise<boolean>(resolve => { void openMyAudits(folder, o.open, limit, resolve) })
    assert.equal(await done, false, 'the window is told the refresh failed')
    assert.deepEqual(o.seen, ['old'])
  }
})

test('a page that will not open is reported', async () => {
  const folder = fresh()
  page(folder)
  assert.deepEqual(await openMyAudits(folder, async () => 'no app for this', 10_000, () => undefined), { opened: false, refreshFailed: false })
})

test('two presses at once run the script once', async () => {
  const folder = fresh(), o = opener()
  page(folder)
  script(folder, 'echo run >> runs.txt; sleep 0.2')
  let ended: (ok: boolean) => void = () => undefined
  const done = new Promise<boolean>(resolve => { ended = resolve })
  await Promise.all([openMyAudits(folder, o.open, 10_000, ok => ended(ok)), openMyAudits(folder, o.open, 10_000, ok => ended(ok))])
  await done
  assert.equal(readFileSync(join(folder, 'runs.txt'), 'utf8'), 'run\n')
  assert.equal(o.seen.length, 2, 'both presses show the window; only one refresh runs')
})

// UAT 5 Dec: it looked like a stray text link, and at the standard window width it pushed Plan onto a second row
test('My audits is a button like its neighbors, and where it shows they turn to icons sooner so Plan keeps its place', () => {
  const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
  const link = read('src/renderer/components/MyAuditsLink.tsx')
  assert.match(link, /button: \{ \.\.\.quietBtn/)
  assert.doesNotMatch(link, /linkBtn/)
  const panel = read('src/renderer/components/CleanupPanel.tsx')
  // 3.37 UAT: decided by whether the row really wraps, not by a fixed width, so Plan keeps its place whatever the button words
  assert.match(panel, /const needed = tools\.getBoundingClientRect\(\)\.width/)
  assert.match(panel, /if \(needed > w \+ 1\) \{ neededRef\.current = Math\.ceil\(needed\)/)
  assert.match(panel, /useLayoutEffect\(fit\)/)
  assert.match(panel, /\{myAudits && <MyAuditsLink narrow=\{narrow\} \/>\}/)
})
