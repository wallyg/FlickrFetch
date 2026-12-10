import test from 'node:test'
import assert from 'node:assert/strict'
import { watchStart } from '../src/main/startWatch'

// UAT 3.27 (9 Dec): twice the app sat on its splash with no window. The page had started loading and stayed blank (about:blank), so
// "ready to show" never came. Both times a keychain prompt had just held up the start. A reload brought it back each time.
function fakeWindow(url: string) {
  const w = { url, reloads: 0, shown: 0,
    getURL: () => w.url, reload: () => { w.reloads++ }, show: () => { w.shown++ }, isVisible: () => w.shown > 0 }
  return w
}
function clock() {
  const jobs: { at: number; run: () => void }[] = []
  let now = 0
  return { later: (ms: number, run: () => void) => { jobs.push({ at: now + ms, run }) },
    pass: (ms: number) => { now += ms; for (const j of jobs.splice(0).sort((a, b) => a.at - b.at)) { if (j.at <= now) j.run(); else jobs.push(j) } } }
}

test('a page stuck blank is reloaded after 10 seconds', () => {
  const w = fakeWindow('about:blank'), c = clock()
  watchStart(w, c.later)
  c.pass(9000); assert.equal(w.reloads, 0)
  c.pass(1500); assert.equal(w.reloads, 1)
})

test('if it still has not shown after 20 seconds, the window shows anyway', () => {
  const w = fakeWindow(''), c = clock()
  watchStart(w, c.later)
  c.pass(10500); c.pass(10000)
  assert.equal(w.shown, 1)
})

test('a normal start is left alone', () => {
  const w = fakeWindow('file:///app/out/renderer/index.html'), c = clock()
  watchStart(w, c.later)
  w.show()   // ready to show came, the splash closed and the window showed
  c.pass(25000)
  assert.equal(w.reloads, 0)
  assert.equal(w.shown, 1, 'not shown a second time')
})

test('a page that loaded but is slow to show gets no reload, only the late show', () => {
  const w = fakeWindow('file:///app/out/renderer/index.html'), c = clock()
  watchStart(w, c.later)
  c.pass(10500); assert.equal(w.reloads, 0)
  c.pass(10000); assert.equal(w.shown, 1)
})

test('the app window is watched at start', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.match(src, /watchStart\(/)
})
