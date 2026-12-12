import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fetchOriginal, onFlickrWait, clearFlickrBusy, type FlickrWait } from '../src/main/flickrWeb'

// #472: when Flickr refused originals, each photo waited and tried again for minutes while the bar showed only "1 of 4", and failures only
// showed at the end. The bar now says when it's waiting on Flickr, and shows failures so far while running or paused.

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')
const reply = (status: number, headers: Record<string, string> = {}): Response =>
  new Response(status === 200 ? 'x' : '', { status, headers: { 'content-type': status === 200 ? 'image/jpeg' : 'text/html', ...headers } })

test.afterEach(() => { onFlickrWait(null); clearFlickrBusy() })

test('a photo that has to wait on a busy Flickr says so once, and clears it when it is saved', async () => {
  const told: (FlickrWait | null)[] = []
  onFlickrWait(w => told.push(w))
  const answers = [reply(429, { 'retry-after': '1' }), reply(200)]
  const res = await fetchOriginal('https://example.test/orig', { attempts: 3, get: async () => answers.shift() ?? null })
  assert.equal(res?.status, 200)
  assert.deepEqual(told, ['busy', null])
})

test('the waiting note clears when the photo fails too', async () => {
  const told: (FlickrWait | null)[] = []
  onFlickrWait(w => told.push(w))
  await assert.rejects(fetchOriginal('https://example.test/orig', { attempts: 2, get: async () => reply(429, { 'retry-after': '1' }) }))
  assert.deepEqual(told, ['busy', null])
})

test('a photo that never waits says nothing', async () => {
  const told: (FlickrWait | null)[] = []
  onFlickrWait(w => told.push(w))
  await fetchOriginal('https://example.test/orig', { get: async () => reply(200) })
  assert.deepEqual(told, [])
})

test('the window passes waits to the bar only while a download runs; the next update drops the note', () => {
  const main = src('src/main/index.ts')
  assert.match(main, /onFlickrWait\(wait => \{\n\s*if \(!lastBatchProgress \|\| lastBatchProgress\.status !== 'running'\) return/)
})

test('the bar shows failures so far, the waiting line, and says the paused photo will be tried again', () => {
  const bar = src('src/renderer/components/DownloadQueueBar.tsx')
  assert.equal((bar.match(/\$\{total\.toLocaleString\(\)\} done\$\{failed > 0 \? ` · \$\{failed\.toLocaleString\(\)\} failed so far` : ''\}/g) ?? []).length, 2, 'the bar and the queue list')
  assert.match(bar, /Flickr is busy\. Trying again in a moment\\u2026/)
  assert.match(bar, /!isPaused && progress\?\.waiting/)
  assert.match(bar, /Wait a few minutes, then click Resume to try the photo it stopped on again/, 'says Resume is yours to press (cold read)')
})
