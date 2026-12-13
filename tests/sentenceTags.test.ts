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
  assert.ok(fineReasonsFor('tags:sentence').includes('A long name, such as a museum'))
})

test('the check starts at 75 letters and digits unless you change it, and its rule text says so (#404, #403)', () => {
  assert.equal(SENTENCE_MIN, 75)
  const rule = CLEANUP_RULES.find(r => r.id === 'tags:sentence')!
  assert.ok(rule.blurb.includes('75 or more letters and digits (set in Settings › Health Check › Tune checks).'))
  assert.deepEqual(rule.number && [rule.number.key, rule.number.min, rule.number.max, rule.number.def], ['healthSentenceMin', 20, 200, 75])
  const text = logicOf('tags:sentence')
  assert.ok(text.includes('75 unless you change it in Settings › Health Check › Tune checks') && text.includes('25 or more letters and digits past your setting'))
})

test('the length is a setting: a shorter one flags more, Very likely moves with it, and rows say how many letters and digits (#403)', () => {
  const tag = (display: string, count = 1): Parameters<typeof detectFindings>[0][number] => ({ id: Math.random(), name: display.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), display, count, raws: [display] })
  const fifty = 'this is a caption pasted in as a tag again and again'   // 43 letters and digits
  const n = fifty.replace(/[^a-z]/g, '').length
  assert.equal(detectFindings([tag(fifty)], [], new Set(), 75).some(f => f.category === 'sentence'), false)
  const found = detectFindings([tag(fifty)], [], new Set(), n).find(f => f.category === 'sentence')!
  assert.equal(found.confidence, 'medium')
  assert.equal(found.evidence, 'Reads like a sentence')   // the row's own label shows the length, so the line below doesn't repeat it
  assert.equal(detectFindings([tag(fifty)], [], new Set(), n - 25).find(f => f.category === 'sentence')!.confidence, 'high', '25 past the setting is Very likely')
})

test('Longest first puts the most letters and digits first, and a fine mark covers the accented twin, capitals included (#403)', async () => {
  const { sortFindings } = await import('../src/main/tagAudit')
  const rows = [{ tag: 'abc', display: 'abc', count: 9, confidence: 'medium' as const }, { tag: 'abcdefgh', display: 'abc defgh', count: 1, confidence: 'medium' as const }]
  assert.deepEqual(sortFindings(rows, 'longest').map(r => r.tag), ['abcdefgh', 'abc'])
  const audit = (await import('node:fs')).readFileSync('src/main/tagAudit.ts', 'utf8')
  assert.match(audit, /const twinKey = \(category: string, tag: string\): string => `\$\{category\}\|\$\{foldLatinAccents\(tag\)\.toLowerCase\(\)\}`/)
})


test('the Sentence tags description says the length you set (UAT 3.30)', async () => {
  const { sentenceBlurb } = await import('../src/renderer/components/AuditPanel')
  const { ruleById } = await import('../src/shared/cleanupRules')
  const blurb = ruleById('tags:sentence')!.blurb
  assert.match(sentenceBlurb(blurb, 60), /^A caption or paragraph pasted in as a tag: 60 or more letters and digits \(set in Settings › Health Check › Tune checks\)\./)
  assert.equal(sentenceBlurb(blurb, 75), blurb, 'at the standard 75 it reads the same, so people still learn where to change it')
})
