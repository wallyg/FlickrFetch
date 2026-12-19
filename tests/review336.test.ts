import test from 'node:test'
import assert from 'node:assert/strict'
import { straightTitle, straightTag, hasHidden } from '../src/shared/straighten'
import { fixTags } from '../src/shared/tagEdit'
import { listNames, keepCaseForm } from '../src/shared/tags'
import { detectFindings } from '../src/main/tagAudit'

// Fixes from the 3.36 code review

test('saving keeps keycap and other emoji whose marker follows a digit or letter-like symbol; a stray marker after a letter still goes', () => {
  assert.equal(straightTitle('Top 3\uFE0F\u20E3 views'), 'Top 3\uFE0F\u20E3 views')
  assert.equal(straightTitle('Info \u2139\uFE0F desk'), 'Info \u2139\uFE0F desk')
  assert.equal(straightTag('V\uFE0Falladolid'), 'Valladolid')
  assert.equal(hasHidden('Top 3\uFE0F\u20E3'), false)
  assert.equal(hasHidden('\u2139\uFE0F'), false)
  assert.equal(hasHidden('V\uFE0Falladolid'), true)
})

test('a Same words in two tags fix is one tag, even with a comma in it', () => {
  assert.deepEqual(fixTags("Washington, D.C.'s Mall", 'pairs'), ["Washington, D.C.'s Mall"])
})

test('a tag split between a capital-kept name and its lowercase name opens with the photos of both; a two-piece accent still never joins its plain twin', async () => {
  const held: Record<string, string[]> = { 'Ελλάδα': ['1', '2'], 'ελλάδα': ['3'], 'salvadordali\u0301': ['5'], salvadordali: ['6'] }
  ;(globalThis as unknown as { window: unknown }).window = { flickrAPI: { getAuditPhotoIds: async (n: string) => held[n] ?? [] } }
  const { libraryPhotoIds } = await import('../src/renderer/components/useTagPeek')
  assert.deepEqual(await libraryPhotoIds([listNames('Ελλάδα')], 'any'), ['3', '2', '1'])
  assert.deepEqual(await libraryPhotoIds([listNames('Salvador Dali\u0301')], 'any'), ['5'])
})

test('an old library name that kept a final ς still counts as the tag in the tag checks', () => {
  type Rec = Parameters<typeof detectFindings>[0][number]
  const rec = (id: number, display: string, count: number, name?: string): Rec => ({ id, name: name ?? keepCaseForm(display), display, count, raws: [display] }) as Rec
  // "Ιερός Ναός Ναός" with the shorter tag stored long ago as ιερόςναός (final ς kept)
  const found = detectFindings([rec(1, 'Ιερός Ναός Ναός', 2, 'ιερόσναόσναόσ'), rec(2, 'Ιερός Ναός', 40, 'ιερόςναός')])
  const twice = found.filter(d => d.category === 'typo' && /typed twice/.test(d.evidence))
  assert.equal(twice.length, 1)
  assert.equal(twice[0].confidence, 'medium', 'the shorter tag is found under its old name, so the row is Possible')
})
