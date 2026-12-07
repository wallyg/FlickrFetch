import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The app's page only loads its own code and Flickr's pictures (#293)

test('the page has a strict security policy: own scripts only, no plugins, frames or forms', () => {
  const html = readFileSync(join(process.cwd(), 'src/renderer/index.html'), 'utf8')
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)
  assert.ok(m, 'the policy is in index.html')
  const policy = m![1]
  assert.match(policy, /default-src 'self'/)
  assert.match(policy, /script-src 'self';/, 'scripts: the app\'s own only')
  assert.doesNotMatch(policy, /unsafe-eval/)
  assert.doesNotMatch(policy.match(/script-src[^;]*/)![0], /unsafe-inline/, 'no inline scripts in a built copy')
  for (const rule of ["object-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'"]) assert.ok(policy.includes(rule), rule)
  assert.match(policy, /img-src 'self' data: blob: https:\/\/\*\.staticflickr\.com https:\/\/\*\.flickr\.com/)
})

test('only the dev server loosens scripts, for React\'s reload helper', () => {
  const config = readFileSync(join(process.cwd(), 'electron.vite.config.ts'), 'utf8')
  assert.match(config, /apply: 'serve'/)
})
