import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { localDay, presetDays } from '../src/shared/localDay'

// #634: "Last 7 days" and "Last 30 days" ran on London's date, so in the evening they ended tomorrow; and they went back a day too many

test('the day is the one on this Mac’s calendar, at every hour', () => {
  for (const h of [0, 1, 12, 19, 20, 23]) assert.equal(localDay(new Date(2026, 11, 29, h, 30)), '2026-12-29', `at ${h}:30`)
  assert.equal(localDay(new Date(2026, 0, 3, 23, 59).getTime()), '2026-01-03', 'a time in milliseconds works too')
})

test('Last 7 days is today and the six days before it, Last 30 days today and the 29 before', () => {
  const evening = new Date(2026, 11, 29, 21, 15)
  assert.deepEqual(presetDays('last7', evening), { min: '2026-12-23', max: '2026-12-29' })
  assert.deepEqual(presetDays('last30', evening), { min: '2026-11-30', max: '2026-12-29' })
  assert.deepEqual(presetDays('last7', new Date(2026, 2, 10, 0, 5)), { min: '2026-03-04', max: '2026-03-10' }, 'across a clock change')
})

test('This year ends today, and on New Year’s Eve in the evening it is still this year', () => {
  assert.deepEqual(presetDays('thisYear', new Date(2026, 11, 31, 22, 0)), { min: '2026-01-01', max: '2026-12-31' })
  assert.deepEqual(presetDays('lastYear', new Date(2026, 11, 31, 22, 0)), { min: '2025-01-01', max: '2025-12-31' })
})

test('no screen works out a day from London time, and neither does a ZIP’s name', () => {
  const dirs = ['src/renderer/components', 'src/renderer/pages', 'src/renderer/ui', 'src/renderer/hooks']
  for (const d of dirs) for (const f of readdirSync(join(process.cwd(), d)).filter(f => /\.tsx?$/.test(f))) {
    assert.doesNotMatch(readFileSync(join(process.cwd(), d, f), 'utf8'), /toISOString\(\)\.(?:slice|substring)\(0, 10\)/, `${d}/${f}: use localDay from shared/localDay`)
  }
  assert.doesNotMatch(readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8'), /toISOString\(\)\.slice/)
})

test('a photo ID opens a photo and never narrows the grid; "Not on Flickr" only when Flickr says so (#673)', () => {
  const grid = readFileSync(join(process.cwd(), 'src/renderer/components/PhotoGrid.tsx'), 'utf8')
  assert.doesNotMatch(grid, /p\.id === photoIdQuery/)
  assert.match(grid, /setPhotoIdStatus\(isGoneFromFlickr\(err\) \? 'not-found' : 'failed'\)/)
  assert.match(grid, /\{photoIdQuery\.trim\(\) && photoIdStatus !== 'searching' && \(/, 'Open is there whenever an ID is typed')
  assert.equal(grid.match(/clearPhotoId\(\)/g)?.length, 3, 'Clear all, and arriving from a tag or a date, empty the ID box')
})
