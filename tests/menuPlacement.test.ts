import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { besideButton } from '../src/renderer/ui/MoreMenu'

// A menu that opens past the edge of a narrow panel gets cut off (the Copy menu in the photo panel). It measures itself and lines up with the button's left edge instead.
test('the shared menu flips to the left edge when its right edge would be cut off', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/ui/MoreMenu.tsx'), 'utf8')
  assert.match(src, /useLayoutEffect/)
  assert.match(src, /btn\.right - width >= lo \+ gap/)
  assert.match(src, /new ResizeObserver\(measure\)/)   // and again when the menu or the window changes size
  assert.match(src, /addEventListener\('resize', measure\)/)
  assert.match(src, /width > MENU_MIN \? width : Math\.min\(width, minWidth\)/)   // a wide menu keeps its real width (3.40)
  assert.match(src, /hi - gap - wide\)/)
  assert.match(src, /right: 'auto', left: place\.left/)
})

// Under the pointer (or the keyboard), the item you are about to pick shows it
test('a menu item is tinted while the pointer or the keyboard is on it', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/ui/MoreMenu.tsx'), 'utf8')
  assert.match(src, /background: 'var\(--ff-wash-hover\)'/)
  assert.match(src, /onMouseEnter=\{\(\) => setHot\(it\.key\)\}/)
})

test('a menu too tall for its list stands over the window, all of it in sight and never over its button (3.40)', () => {
  const win = { width: 1200, height: 768 }
  const low = besideButton({ left: 1135, right: 1163, bottom: 545 }, 246, 345, win)   // a row two thirds down the Tags list
  assert.ok(low.over + 345 <= win.height && low.over >= 0)
  assert.ok(low.left + 246 <= 1135)
  const near = besideButton({ left: 40, right: 58, bottom: 700 }, 246, 345, win)   // no room to its left: to its right
  assert.ok(near.left >= 58 && near.left + 246 <= win.width)
  assert.deepEqual(besideButton({ left: 1135, right: 1163, bottom: 200 }, 246, 345, win), { left: 917, over: 204 })   // fits under its button: stays there
})

test('a menu over the window follows its button when the list scrolls, and closes once the button is out of sight', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/ui/MoreMenu.tsx'), 'utf8')
  assert.match(src, /position === 'fixed' && !m\.contains\(e\.target as Node\)\) measure\(\)/)
  assert.match(src, /btn\.bottom <= top \|\| btn\.top >= bottom\)\) \{ setOpen\(false\); return \}/)
})

test("the queue button gives way in a narrow window, so Settings and the account button are never pushed off (Clara, 3.40)", () => {
  const main = readFileSync(join(process.cwd(), 'src/renderer/pages/MainPage.tsx'), 'utf8'), pill = readFileSync(join(process.cwd(), 'src/renderer/components/EditQueue.tsx'), 'utf8')
  assert.match(main, /room === 'small' \|\| \(room === 'middle' && pillShown\)/)
  assert.match(main, /headerActions: \{[^}]*minWidth: 0/)
  assert.match(pill, /wrap: \{ position: 'relative', minWidth: 0, flexShrink: 1 \}/)
  assert.match(pill, /pillText: \{ overflow: 'hidden', textOverflow: 'ellipsis' \}/)
})

test('the reason a menu line is off is drawn at full strength', () => {
  assert.match(readFileSync(join(process.cwd(), 'src/renderer/ui/MoreMenu.tsx'), 'utf8'), /it\.note \? \{ opacity: 1 \} : \{\}/)
})

// A box opened from a menu's line gave the keyboard back to the page, since the line it was opened from had gone (Tess, 3.44)
test('a menu that closes gives the keyboard back to its button before it does what was picked', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/ui/MoreMenu.tsx'), 'utf8')
  assert.match(src, /const shut = \(\): void => \{ setOpen\(false\); opener\.current\?\.focus\(\{ preventScroll: true \}\) \}/)
  assert.match(src, /onClick=\{\(\) => \{ shut\(\); it\.onClick\(\) \}\}/)
  assert.equal(src.match(/<button ref=\{opener\}/g)?.length, 2, 'the word button and the small icon button')
})
