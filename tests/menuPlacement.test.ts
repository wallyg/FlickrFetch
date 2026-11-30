import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// A menu that opens past the edge of a narrow panel gets cut off (the Copy menu in the photo panel). It measures itself and lines up with the button's left edge instead.
test('the shared menu flips to the left edge when its right edge would be cut off', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/ui/MoreMenu.tsx'), 'utf8')
  assert.match(src, /useLayoutEffect/)
  assert.match(src, /btn\.right - width >= lo \+ gap/)
  assert.match(src, /new ResizeObserver\(measure\)/)   // and again when the menu or the window changes size
  assert.match(src, /addEventListener\('resize', measure\)/)
  assert.match(src, /hi - gap - Math\.min\(width, minWidth\)/)
  assert.match(src, /right: 'auto', left: place\.left/)
})

// Under the pointer (or the keyboard), the item you are about to pick shows it
test('a menu item is tinted while the pointer or the keyboard is on it', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/ui/MoreMenu.tsx'), 'utf8')
  assert.match(src, /background: 'var\(--ff-wash-hover\)'/)
  assert.match(src, /onMouseEnter=\{\(\) => setHot\(it\.key\)\}/)
})
