import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

// House style (Paige, 3.38): screen text says "press", not "click". This counts "click" in the text people read (strings and JSX text, not comments
// or code names like onClick), file by file, and fails when a file has MORE than its ceiling in tests/click-ceiling.json. Shift-click and right-click
// name a gesture and aren't counted. The ceilings only go down:   UPDATE_CLICK_CEILING=1 node scripts/test.mjs clickGuard
const root = resolve(process.cwd())
const SRC = join(root, 'src/renderer')
const CEILING_FILE = join(root, 'tests/click-ceiling.json')
const files = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !n.endsWith('.d.ts') ? [p] : [] })

/** "click" words in a file's screen text: comments and code are left out. */
export function clickWords(source: string): number {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.replace(/(^|[^:'"`\w])\/\/.*$/, '$1')).join('\n')
  const words = text.match(/(?<![-\w])[Cc]lick(?:s|ed|ing)?\b/g) ?? []
  const events = text.match(/['"`]click['"`]/g) ?? []   // an event name, not text
  return Math.max(0, words.length - events.length)
}

const counts = (): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const f of files(SRC)) { const n = clickWords(readFileSync(f, 'utf8')); if (n > 0) out[relative(root, f)] = n }
  return out
}
const ceiling = (): Record<string, number> => (existsSync(CEILING_FILE) ? JSON.parse(readFileSync(CEILING_FILE, 'utf8')) as Record<string, number> : {})

test('the counter sees click in text and skips comments, code names and gestures', () => {
  assert.equal(clickWords("const a = 'Click to see it.'\n// click here\nonClick={go} addEventListener('click', f) 'Shift-click another' 'right-click it'"), 1)
  assert.equal(clickWords('<span>Then click Resume</span> /* click */'), 1)
})

test('the tag editing screens say press, never click (Paige, 3.38)', () => {
  for (const f of ['components/EditTagCard.tsx', 'components/EditQueue.tsx', 'components/EditProgress.tsx', 'components/PhotoTagsCard.tsx']) assert.equal(clickWords(readFileSync(join(SRC, f), 'utf8')), 0, f)
  assert.doesNotMatch(readFileSync(join(SRC, 'components/TagsPanel.tsx'), 'utf8'), /or click Clear selection/)
  assert.doesNotMatch(readFileSync(join(SRC, 'components/PhotoDetail.tsx'), 'utf8'), /Click anywhere in the FlickrFetch window/)
})

test('no file says click more often than its ceiling, and a file with fewer lowers it', () => {
  const now = counts(), max = ceiling()
  if (process.env.UPDATE_CLICK_CEILING === '1') {
    const raised = existsSync(CEILING_FILE) ? Object.keys(now).filter(f => now[f] > (max[f] ?? 0)) : []
    assert.deepEqual(raised, [], 'the ceilings only go down')
    writeFileSync(CEILING_FILE, JSON.stringify(Object.fromEntries(Object.entries(now).sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n')
    return
  }
  const more = Object.keys(now).filter(f => now[f] > (max[f] ?? 0)).map(f => `${f}: ${now[f]} (ceiling ${max[f] ?? 0})`)
  assert.deepEqual(more, [], 'New "click" in screen text. House style says "press" (Press Resume, Press to show them).')
  const fewer = Object.keys(max).filter(f => (now[f] ?? 0) < max[f]).map(f => `${f}: ${now[f] ?? 0} (ceiling ${max[f]})`)
  assert.deepEqual(fewer, [], 'Fewer "click"s than the ceiling: lower it with  UPDATE_CLICK_CEILING=1 node scripts/test.mjs clickGuard')
})
