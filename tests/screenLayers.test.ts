import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// #477: the On This Day card sat on the toast layer, above dialogs, and covered Confirm download's Start button. The toast layer is
// for things that leave on their own; anything that stays on screen sits below menus and dialogs.

const root = process.cwd()
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? filesUnder(p) : /\.tsx?$/.test(f) ? [p] : []
  })
}

test('only things that hide themselves on a timer use the toast layer (above dialogs)', () => {
  for (const f of filesUnder(join(root, 'src/renderer'))) {
    const s = readFileSync(f, 'utf8')
    if (!s.includes('--ff-z-toast')) continue
    assert.match(s, /setTimeout\(\(\) => [^\n]*set\w+\(null\)/, `${f.replace(root, '')} uses the toast layer but never hides itself; use --ff-z-sticky so dialogs cover it`)
  }
})

test('the On This Day card stays below menus and dialogs', () => {
  const s = readFileSync(join(root, 'src/renderer/components/OnThisDayCard.tsx'), 'utf8')
  assert.ok(!s.includes('--ff-z-toast'))
  assert.match(s, /card: \{ position: 'fixed'[^}]*zIndex: 'var\(--ff-z-sticky\)'/)
})
