import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { countOf, itemsLabel } from '../src/shared/counts'

// #511: counts that said "1 photos", "1 states" or "1 public photos". A class of slip, so a guard: any number written straight in front of a
// plural noun must decide between one and many on the same line (countOf, itemsLabel, or a check for 1), or be listed here with the reason.

test('countOf says one or many', () => {
  assert.equal(countOf(1, 'photo'), '1 photo')
  assert.equal(countOf(0, 'photo'), '0 photos')
  assert.equal(countOf(1204, 'person', 'people'), '1,204 people')
  assert.equal(itemsLabel(1, 0), '1 photo')
})

const NOUNS = 'photos|videos|albums|tags|states|people|items|years|groups|places|countries|minutes|hours|days'
// A number: formatted with toLocaleString, fmt() or n(), or a value named like a count
const NUMBER = String.raw`(?:[\w.?!()\[\]]+\.toLocaleString\(\)|(?:fmt|n)\([^()]*\)|[\w.?]*(?:count|Count|total|Total|length|size|days|hours|minutes|items|rare|popular|groups|same)\b)`
const NUMBER_THEN_PLURAL = new RegExp(String.raw`(?:\$\{|\{)\s*${NUMBER}\s*\}\s+(?:${NOUNS})\b(?!\s*[=:])`)
const DECIDES = /countOf|itemsLabel|countWith|===\s*1\b|!==\s*1\b|<\s*2\b|>\s*1\b|>=\s*2\b/

// Lines where the number can never be 1, with the reason
const NEVER_ONE: [string, RegExp, string][] = [
  ['src/renderer/components/OnThisDayPanel.tsx', /Show all \$\{data\.years\.length\} years/, 'only shown when there are more than five years'],
  ['src/renderer/components/ShareDialog.tsx', /The \{ticked\.length\} photos you selected/, 'only offered for two or more'],
  ['src/renderer/components/BatchEditButton.tsx', /of \{n\.toLocaleString\(\)\} photos/, 'parts only exist past 500 photos'],
  ['src/renderer/components/AuditPanel.tsx', /of \$\{oddCount\.total\.toLocaleString\(\)\} photos/, 'a count of a whole library being read'],
  ['src/renderer/components/DashboardCards.tsx', /\$\{r\.streak\.days\} days in a row/, 'a streak is only shown when it is more than one day'],
  ['src/main/albumChecks.ts', /\$\{r\.same\} albums share this title/, 'sharing a title takes two albums or more'],
  ['src/shared/dashboardInsights.ts', /\$\{fmt\(s\.items\)\} photos share one spot/, 'only said for 20 photos or more'],
  ['src/main/tagAudit.ts', /it is on \$\{u\.rare\} photos/, 'said only when it is on more than the usual 2']
]

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : []
  })
}

test('no number is written in front of a plural noun without deciding between one and many', () => {
  const root = process.cwd()
  const bad: string[] = []
  for (const f of [...files(join(root, 'src/renderer')), ...files(join(root, 'src/main')), ...files(join(root, 'src/shared'))]) {
    const rel = f.slice(root.length + 1)
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line) || !NUMBER_THEN_PLURAL.test(line) || DECIDES.test(line)) return
      if (NEVER_ONE.some(([file, re]) => file === rel && re.test(line))) return
      bad.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`)
    })
  }
  assert.deepEqual(bad, [])
})
