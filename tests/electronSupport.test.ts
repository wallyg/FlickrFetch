import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ELECTRON_END_OF_SUPPORT, electronSupport, electronSupportLine } from '../src/shared/electronSupport'

// App health says when the app's Electron stops getting security fixes (#419)

test('the Electron the app is built on has a support end date in the list, so an upgrade cannot forget it', () => {
  const installed = JSON.parse(readFileSync(join(process.cwd(), 'node_modules/electron/package.json'), 'utf8')).version as string
  const major = Number(installed.split('.')[0])
  assert.ok(ELECTRON_END_OF_SUPPORT[major], `Electron ${major} needs an end date in src/shared/electronSupport.ts (see releases.electronjs.org/schedule)`)
})

test('ok until six weeks before the end, then soon, then ended; an unlisted version says so', () => {
  const at = (y: number, m: number, d: number): Date => new Date(y, m - 1, d, 15, 0)
  assert.equal(electronSupport('45.4.1', at(2026, 12, 6)).state, 'ok')
  assert.equal(electronSupport('45.4.1', at(2027, 3, 20)).state, 'soon')
  assert.equal(electronSupport('45.4.1', at(2027, 4, 27)).state, 'ended')
  assert.equal(electronSupport('35.7.5', at(2026, 12, 6)).state, 'unknown')
  assert.equal(electronSupportLine(electronSupport('45.4.1', at(2026, 12, 6))), 'Built on Electron 45. Security fixes until about April 2027.')
  assert.match(electronSupportLine(electronSupport('45.4.1', at(2027, 4, 1))), /end about April 27, 2027: time to upgrade/)
  assert.match(electronSupportLine(electronSupport('45.4.1', at(2027, 5, 1))), /no longer gets security fixes/)
})
