import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { largeUrl, pictures } from '../src/renderer/ui/nextPicture'

const src = (f: string): string => readFileSync(join(process.cwd(), 'src/renderer', f), 'utf8')
const t = (n: number): string => `https://live.staticflickr.com/1/${n}_abc_q.jpg`
const big = (n: number): string => `https://live.staticflickr.com/1/${n}_abc_b.jpg`

test('the large picture\'s address comes from the thumbnail\'s, and only from one named the usual way (#736)', () => {
  assert.equal(largeUrl(t(1)), big(1))
  for (const bad of ['', 'https://example.com/1_abc_q.jpg', 'https://live.staticflickr.com/1/1_abc_m.jpg', 'https://live.staticflickr.com/1/1_abc_q.jpg?x=1']) assert.equal(largeUrl(bad), null, bad)
})

test('a picture is ready only once it has loaded, is loaded once, and a missing one is never used (#736)', async () => {
  const asked: string[] = []
  const p = pictures(async url => { asked.push(url); if (url === big(2)) throw new Error('gone'); return { longest: url === big(3) ? 240 : 1024 } })
  const first = p.prepare(t(1))
  assert.equal(p.ready(t(1)), undefined, 'not before it has loaded')
  assert.deepEqual(await Promise.all([first, p.prepare(t(1))]), [big(1), big(1)])
  assert.equal(p.ready(t(1)), big(1))
  await p.prepare(t(1))
  assert.deepEqual(asked, [big(1)])
  assert.equal(await p.prepare(t(2)), null); assert.equal(p.ready(t(2)), undefined)
  assert.equal(await p.prepare(t(3)), null, 'Flickr\'s small "unavailable" picture'); assert.equal(p.ready(t(3)), undefined)
})

test('only a few pictures are kept, the last ones used (#736)', async () => {
  const p = pictures(async () => ({ longest: 1024 }))
  for (const n of [1, 2, 3, 4]) await p.prepare(t(n))
  await p.prepare(t(1)); await p.prepare(t(5))
  assert.deepEqual([1, 2, 3, 4, 5].map(n => !!p.ready(t(n))), [true, false, true, true, true])
})

test('a photo\'s page starts clean before it draws a new photo, and every screen tells it which photo is next (#736)', () => {
  const s = src('components/PhotoDetail.tsx')
  const clean = s.slice(s.indexOf('if (cleanFor !== photo.id) {'), s.indexOf('const scrollAreaRef'))
  for (const set of ['setSizes([])', 'setInfo(null)', 'setVideoPlaying(false)', 'setVideoStreamUrl(null)', 'setDownloadState(', 'setLoadingDetail(true)']) assert.ok(clean.includes(set), set)
  assert.ok(s.includes('const previewUrl = picture?.id === photo.id ? picture.url : ahead.ready(photo.thumbnailUrl) ?? photo.thumbnailUrl'), 'a picture is used only for its own photo')
  assert.ok(s.includes('const exif = readExif?.id === photo.id ? readExif.exif : null'), 'and so is its camera')
  for (const f of ['components/PhotoPeek.tsx', 'components/DiscoverGroups.tsx', 'components/DiscoverPeople.tsx', 'components/DiscoverExplore.tsx', 'pages/MainPage.tsx']) {
    const x = src(f)
    assert.equal(x.split('<PhotoDetail').length - 1, x.split('nextPhoto={').length - 1, f)
  }
})
