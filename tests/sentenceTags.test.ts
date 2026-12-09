import test from 'node:test'
import assert from 'node:assert/strict'
import { detectFindings, SENTENCE_MIN, SENTENCE_STRONG, RULE_DEPENDENT } from '../src/main/tagAudit'
import { CLEANUP_RULES, fineReasonsFor, logicOf } from '../src/shared/cleanupRules'

// Sentence tags (#320): a tag that is a pasted caption or paragraph, which no other check looks at.

const SENTENCE = '40 Bond Street is a luxury condominium launched in 2007 by Ian Schrager and designed by Pritzker Prize-winning Swiss team of Herzog & de Meuron Architekten'
const tag = (id: number, display: string, count = 1): { id: number; name: string; display: string; count: number; raws: string[] } =>
  ({ id, name: display.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), display, count, raws: [display] })
const flagged = (display: string, count = 1): ReturnType<typeof detectFindings>[number] | undefined =>
  detectFindings([tag(1, display, count)]).find(f => f.category === 'sentence')

test('a caption pasted in as a tag is flagged, and a very long one is very likely', () => {
  const f = flagged(SENTENCE)
  assert.ok(f)
  assert.equal(f?.confidence, 'high')
  assert.ok(flagged('Parque da Luz served as a zone for prostitution and drug trafficking for a great many long years')?.confidence === 'medium')
})

test('ordinary tags, even long names, are left alone', () => {
  for (const name of ['New York City', 'Metropolitan Museum of Art', 'Cathedral of Saint John the Divine', 'Herzog and de Meuron']) assert.equal(flagged(name), undefined, name)
  assert.ok(SENTENCE_MIN > 40 && SENTENCE_STRONG > SENTENCE_MIN)
})

test('the length counts letters and digits only, so spaces and punctuation do not push a tag over', () => {
  const justUnder = 'a, b. c! '.repeat(8) + 'a'.repeat(SENTENCE_MIN - 25)   // lots of punctuation, one letter short
  assert.equal(flagged(justUnder), undefined)
  assert.ok(flagged(justUnder + 'a'))
})

test('a tag used on many photos is still flagged, and the check is listed with its reasons for "This one is fine"', () => {
  assert.ok(flagged(SENTENCE, 40))
  assert.ok(CLEANUP_RULES.some(r => r.id === 'tags:sentence' && r.name === 'Sentence tags'))
  assert.ok(fineReasonsFor('tags:sentence').includes('A long name on purpose'))
})

test('the check starts at 75 characters, and its rule text says the same (#404)', () => {
  assert.equal(SENTENCE_MIN, 75)
  const rule = CLEANUP_RULES.find(r => r.id === 'tags:sentence')!
  assert.ok(rule.blurb.includes(`${SENTENCE_MIN} or more characters`))
  const text = logicOf('tags:sentence')
  assert.ok(text.includes(`${SENTENCE_MIN} or more characters`) && text.includes(`${SENTENCE_MIN} to ${SENTENCE_STRONG - 1} characters`))
})

// A tag that stops being flagged only because the length changed is not a fix: it stays in the plan, and the corrections log says nothing
test('a sentence tag drops off the plan or counts as corrected only when the tag itself is gone', () => {
  assert.ok(RULE_DEPENDENT.has('sentence'))
})
