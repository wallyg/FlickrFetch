import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 3.26: the My audits button says what it is, not only what a click does.
test('My audits explains itself when you hover over it', () => {
  const s = readFileSync(join(process.cwd(), 'src/renderer/components/MyAuditsLink.tsx'), 'utf8')
  assert.match(s, /title=\{MY_AUDITS_TIP\}/)
  const tip = s.match(/export const MY_AUDITS_TIP = '([^']+)'/)?.[1] ?? ''
  assert.equal(tip, 'My audits: extra checks set up just for your library. Opens in its own window.', 'option B, chosen 8 Dec; its own window since 3.27')
})
