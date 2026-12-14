import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// #351: small fixes to keys, back links, album selection and dashboard links.
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

test('Esc on a photo opened from the camera roll closes the photo first, not the camera roll too', () => {
  const stack = read('src/renderer/ui/viewerStack.ts')
  const timeline = read('src/renderer/components/TimelinePanel.tsx')
  assert.match(stack, /export function viewerOnScreen\(\): boolean \{ return open\.some\(s => s\.shown\(\)\) \}/)
  assert.match(timeline, /if \(e\.key !== 'Escape' \|\| viewerOnScreen\(\) \|\| menuOnScreen\(\)\) return/)
  // 3.31 walk: Esc with the More menu open closes just the menu
  assert.match(read('src/renderer/ui/MoreMenu.tsx'), /role="menu" data-open-menu/)
})

test('clicks inside a viewer opened from a Tags row stay out of the row, so they do not tick it', () => {
  const menu = read('src/renderer/components/TagMenu.tsx')
  assert.match(menu, /peekNode && <span style=\{\{ display: 'contents' \}\} onClick=\{e => e\.stopPropagation\(\)\}>\{peekNode\}<\/span>/)
})

test('opening an album from Health Check starts it fresh, even the album already open', () => {
  const page = read('src/renderer/pages/MainPage.tsx')
  const open = page.slice(page.indexOf('onOpenAlbum={(id, title, items) =>'))
  assert.match(open.slice(0, 200), /exitAlbumSelect\(\); setAlbumFreshOpen\(n => n \+ 1\)/)
})

test('the Back link stays while you stay on the Photostream, and a visit from its own tab has none', () => {
  const grid = read('src/renderer/components/PhotoGrid.tsx')
  const page = read('src/renderer/pages/MainPage.tsx')
  assert.match(grid, /\{onBackToDates && dateSearchRequest && \(/)
  assert.match(grid, /\{onBackToTags && tagSearchRequest && \(/)
  assert.ok(!/activeSearch\.dateMin === dateSearchRequest\.from/.test(grid), 'changing the date no longer takes the way back away')
  assert.match(page, /if \(view !== 'photostream'\) \{ setDateSearchRequest\(null\); setTagSearchRequest\(null\) \}/)
})

test('a dashboard link to a switched-off check says so and offers to turn it on, instead of opening another list', () => {
  const panel = read('src/renderer/components/HealthPanel.tsx')
  assert.match(panel, /const off = stateOf\(`photos:\$\{openRequest\.condition\}`\) === 'off'/)
  assert.match(panel, /if \(!off\) setCondition\(openRequest\.condition\)/)
  assert.match(panel, /is switched off, so its list isn't shown\./)
  assert.match(panel, />Turn it on<\/button>/)
  assert.match(read('src/renderer/components/CleanupPanel.tsx'), /onTurnOn=\{\(id, state\) => void rules\.setState\(id, state\)\}/)
})
