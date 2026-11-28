import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// A date box from the browser lets a year run past four digits (07/24/414241, #313). Every date box in the app is DateInput, which stops
// at four. This is the class of mistake: a new screen that reaches for a plain date input would bring the bug back.

const dir = join(__dirname, '..', 'src', 'renderer')
const files: string[] = []
const walk = (d: string): void => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx$/.test(f.name)) files.push(p) } }
walk(dir)

test('no screen makes its own date box: they all use ui/DateInput', () => {
  for (const file of files) {
    if (file.endsWith('ui/DateInput.tsx')) continue
    const source = readFileSync(file, 'utf-8')
    assert.ok(!/type=["']date["']/.test(source), `${file} makes a plain date box; use DateInput from ui/DateInput`)
    assert.ok(!/type:\s*['"]date['"]/.test(source), `${file} makes a plain date box; use DateInput from ui/DateInput`)
  }
})

test('DateInput stops a year at four digits and sets a top date', () => {
  const source = readFileSync(join(dir, 'ui', 'DateInput.tsx'), 'utf-8')
  assert.match(source, /length <= 4/)
  assert.match(source, /9999-12-31/)
})
