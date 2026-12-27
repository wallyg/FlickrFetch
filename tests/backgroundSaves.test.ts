import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { oneAtATime } from '../src/main/saveQueue'
import { saveTracker, troubleLine, type SaveRequest } from '../src/renderer/ui/saveTracker'
import type { TextSaveResult } from '../src/shared/types'

// Save and next hands the save over and opens the next photo at once (#407)

const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
const tick = (): Promise<void> => new Promise(r => setImmediate(r))
const later = <T>(): { p: Promise<T>; done: (v: T) => void; fail: (e: unknown) => void } => {
  let done!: (v: T) => void, fail!: (e: unknown) => void
  const p = new Promise<T>((a, b) => { done = a; fail = b })
  return { p, done, fail }
}
const text = { title: 'Philadelphia - Old City', description: '' }
const req = (photoId: string, title = 'Philadelphia - Old City'): SaveRequest =>
  ({ photoId, shown: title, boxes: { title }, opened: { title: 'Phialdelphia - Old City', description: '' }, change: { title }, mayClear: false })

test('saves go one after another, in order, and a failed one does not stop the rest', async () => {
  const q = oneAtATime()
  const order: string[] = []
  const a = later<string>(), b = later<string>()
  const ra = q.run(async () => { order.push('a starts'); return a.p })
  const rb = q.run(async () => { order.push('b starts'); return b.p })
  const rc = q.run(async () => { order.push('c starts'); return 'c' })
  await tick()
  assert.deepEqual(order, ['a starts'], 'the second waits for the first')
  assert.equal(q.pending, 3)
  a.fail(new Error('Flickr said no'))
  await assert.rejects(ra)
  await tick()
  assert.deepEqual(order, ['a starts', 'b starts'])
  b.done('b')
  assert.equal(await rb, 'b')
  assert.equal(await rc, 'c')
  assert.deepEqual(order, ['a starts', 'b starts', 'c starts'])
  assert.equal(q.pending, 0)
})

test('idle waits until the last save has finished', async () => {
  const q = oneAtATime()
  await q.idle()   // nothing waiting: at once
  const a = later<void>()
  void q.run(() => a.p)
  let idle = false
  void q.idle().then(() => { idle = true })
  await tick()
  assert.equal(idle, false)
  a.done()
  await tick(); await tick()
  assert.equal(idle, true)
})

test('a save is shown as saving, then leaves the list when Flickr has it, and everyone hears the result', async () => {
  const flickr = later<TextSaveResult>()
  const heard: TextSaveResult[] = []
  const t = saveTracker(() => flickr.p, (_r, result) => heard.push(result))
  t.send(req('1'))
  assert.equal(t.entries().length, 1)
  assert.equal(t.entries()[0].state, 'saving')
  flickr.done({ ok: true, editId: 7, text })
  await tick()
  assert.equal(t.entries().length, 0)
  assert.equal(heard.length, 1)
})

test('one that Flickr turned away stays, with Try again; one that may have gone through or changed cannot be sent again as it was', async () => {
  let answer: TextSaveResult = { ok: false, why: 'failed', message: "Couldn't save this photo. Nothing was changed." }
  let sends = 0
  const t = saveTracker(async () => { sends++; return answer }, () => undefined)
  const id = t.send(req('1'))
  await tick()
  assert.equal(t.entries()[0].state, 'trouble')
  assert.equal(t.entries()[0].why, 'failed')
  answer = { ok: true, editId: 8, text }
  t.retry(id)
  assert.equal(t.entries()[0].state, 'saving')
  await tick()
  assert.equal(sends, 2)
  assert.equal(t.entries().length, 0)

  answer = { ok: false, why: 'changed', message: 'changed', text }
  const changed = t.send(req('2'))
  await tick()
  t.retry(changed)
  await tick()
  assert.equal(sends, 3, 'a save of a photo that changed on Flickr is opened again, not resent')
  assert.equal(t.entries()[0].why, 'changed')
  t.dismiss(changed)
  assert.equal(t.entries().length, 0)
})

test('a save that throws counts as not saved, and the card can wait for a photo before opening it again', async () => {
  const flickr = later<TextSaveResult>()
  const t = saveTracker(() => flickr.p, () => undefined)
  t.send(req('1'))
  let opened = false
  void t.waitFor('1').then(() => { opened = true })
  await t.waitFor('2')   // a photo with nothing on its way opens at once
  await tick()
  assert.equal(opened, false, 'not while its save is on its way')
  flickr.fail(new Error('gone'))
  await tick(); await tick()
  assert.equal(opened, true)
  assert.equal(t.entries()[0].why, 'failed')
})

test('the line says plainly why a save did not go through', () => {
  assert.match(troubleLine('changed', ''), /changed on Flickr after you opened it/)
  assert.match(troubleLine('unsure', ''), /may or may not have been saved/)
  assert.equal(troubleLine('failed', "Couldn't save this photo. Nothing was changed."), "Couldn't save this photo. Nothing was changed.")
})

test('every title or description save goes through the one-at-a-time line, and quitting asks while one is on its way', () => {
  const edit = read('src/main/textEdit.ts')
  assert.match(edit, /ipcMain\.handle\('textEdit:save'[\s\S]{0,700}?textSaves\.run\(/)
  const main = read('src/main/index.ts')
  assert.match(main, /app\.on\('before-quit'[\s\S]*textSaves\.pending[\s\S]*Quit when saved/)
})

test('the card shows the title on Flickr on one line under the box, never says the change twice, counts saves, and says nothing about a save opened again (UAT 3.24)', () => {
  const card = read('src/renderer/components/EditTextCard.tsx')
  assert.doesNotMatch(card, /filled in above\)|not filled in|Fix filled in above|sendLine/, 'the box shows the change; nothing repeats it (3.42 UAT)')
  assert.match(card, /<span style=\{styles\.onFlickrLabel\}>On Flickr now:<\/span>/)
  assert.doesNotMatch(card, /Filled in above\. /, 'the old run-together sentence is gone')
  assert.match(card, /saved to Flickr<\/span>/)
  assert.match(card, /setLast\(l => \(l\?\.photoId === e\.photoId \? null : l\)\)/)
  assert.match(read('src/renderer/components/SuggestedChange.tsx'), /'Suggested fix:'/)
})

test('idle waits for every save on its way, and a closed card forgets its saves once they settle (review of 3.24)', async () => {
  const a = later<TextSaveResult>()
  const t = saveTracker(() => a.p, () => undefined)
  const id = t.send(req('1'))
  let idle = false
  void t.idle().then(() => { idle = true })
  t.release([id])
  assert.equal(t.entries().length, 1, 'a save still on its way is kept until it settles')
  a.done({ ok: false, why: 'failed', message: 'no' })
  await tick(); await tick()
  assert.equal(idle, true)
  assert.equal(t.entries().length, 0, 'a released save that failed is not kept')
  const b = saveTracker(async () => ({ ok: false, why: 'failed', message: 'no' }), () => undefined)
  const id2 = b.send(req('2'))
  await tick()
  assert.equal(b.entries().length, 1)
  b.release([id2])
  assert.equal(b.entries().length, 0)
})

test('the walk reads on only once saves have landed, and again if one lands mid-read; quitting asks even with the window closed (review of 3.24)', () => {
  const panel = read('src/renderer/components/HealthPanel.tsx')
  assert.match(panel, /await backgroundSaves\(\)\.idle\(\)[\s\S]{0,200}const offset = rowsRef\.current\.length/)
  assert.match(panel, /if \(leftList\.current !== removed\)/)
  assert.match(read('src/main/index.ts'), /mainWindow \? dialog\.showMessageBox\(mainWindow, options\) : dialog\.showMessageBox\(options\)/)
  const card = read('src/renderer/components/EditTagCard.tsx')
  assert.match(card, /if \(fromAll\.length && \(deleting \|\| toAll\.length\)\) toPreview\(\)/)
  assert.match(card, /onClick=\{\(\) => \{ setEditedFix\(true\); toPreview\(\) \}\}>Preview/)
})
