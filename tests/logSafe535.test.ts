import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { safeText, errText, logError, logLine } from '../src/main/logSafe'

// #535: people paste logs into public bug reports, so nothing the main process logs may carry a sign-in, a key or the
// home folder. Two guards: one reads the code (every log line goes through logSafe), one feeds the logger pretend secrets.

const MAIN = join(process.cwd(), 'src/main')
const mainFiles = readdirSync(MAIN).filter(f => f.endsWith('.ts') && f !== 'logSafe.ts')

test('every main-process log line goes through logSafe (no console.* and no raw stderr writes)', () => {
  const bad: string[] = []
  for (const f of mainFiles) {
    readFileSync(join(MAIN, f), 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '')
      if (/\bconsole\.(log|info|warn|error|debug|trace)\s*\(/.test(code)) bad.push(`${f}:${i + 1} console`)
      if (/process\.(stderr|stdout)\.write\s*\(/.test(code)) bad.push(`${f}:${i + 1} stderr`)
    })
  }
  assert.deepEqual(bad, [], `log through logError/logLine in src/main/logSafe.ts instead:\n${bad.join('\n')}`)
})

test('the sign-in success line never writes the username', () => {
  const src = readFileSync(join(MAIN, 'index.ts'), 'utf8')
  assert.ok(!/logLine\([^)]*username/.test(src), 'a log line names the username')
})

// What the log would get, without printing it
const capture = (fn: () => void): string => {
  const real = process.stderr.write.bind(process.stderr)
  let out = ''
  ;(process.stderr as unknown as { write: (s: string) => boolean }).write = (s: string) => { out += s; return true }
  try { fn() } finally { (process.stderr as unknown as { write: typeof real }).write = real }
  return out
}

const SECRETS = ['SECRET-TOKEN-123', 'SIG-abc%3D', 'TOKEN-SECRET-xyz', 'MY-API-SECRET', 'VERIFIER-777']

test('a failed Flickr request error never logs its OAuth header or address values', () => {
  const err = Object.assign(new Error('Request failed with status code 500 for https://api.flickr.com/services/rest?oauth_token=SECRET-TOKEN-123&oauth_signature=SIG-abc%3D&method=flickr.photos.setTags'), {
    config: { headers: { Authorization: 'OAuth oauth_consumer_key="k", oauth_token="SECRET-TOKEN-123", oauth_signature="SIG-abc%3D"' } },
    request: { _header: 'POST /services/rest HTTP/1.1\r\nAuthorization: OAuth oauth_token="SECRET-TOKEN-123", oauth_signature="SIG-abc%3D"' }
  })
  const out = capture(() => { logError('Tag edit stopped', err) })
  for (const s of SECRETS) assert.ok(!out.includes(s), `logged ${s}: ${out}`)
  assert.match(out, /\[flickrfetch\] Tag edit stopped: Request failed with status code 500/)
  assert.match(out, /oauth_token=hidden/)
})

test('a damaged sign-in or key file never has its contents quoted', () => {
  let err: unknown
  try { JSON.parse('{"token":"SECRET-TOKEN-123","tokenSecret":"TOKEN-SECRET-xyz",') } catch (e) { err = e }
  const out = capture(() => { logError('Failed to load token', err) })
  for (const s of SECRETS) assert.ok(!out.includes(s), `logged ${s}: ${out}`)
  assert.equal(out, '[flickrfetch] Failed to load token: the saved file could not be read\n')
})

test('JSON-looking sign-in values and api keys in text are hidden', () => {
  const t = safeText('bad file {"apiSecret": "MY-API-SECRET", "oauth_verifier":"VERIFIER-777"} api_key=abc123&api_sig=def456')
  for (const s of [...SECRETS, 'abc123', 'def456']) assert.ok(!t.includes(s), `kept ${s}: ${t}`)
})

test('the home folder is written as ~ and long lines are cut', () => {
  const out = capture(() => { logError('ExifTool embedding failed', new Error(`Error: could not write ${join(homedir(), 'Pictures/Flickr/Some album/Photo title.jpg')}`)) })
  assert.ok(!out.includes(homedir()), out)
  assert.match(out, /~\/Pictures\/Flickr/)
  assert.ok(safeText('x'.repeat(1000)).length <= 300)
})

test('errors that are not Error objects still log as short text', () => {
  assert.equal(errText(undefined), 'unknown error')
  assert.equal(errText('plain words'), 'plain words')
  assert.equal(errText(Object.assign(new Error(''), { code: 'ENOENT' })), 'ENOENT')
  assert.equal(capture(() => { logLine('signed in') }), '[flickrfetch] signed in\n')
})
