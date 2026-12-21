import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

// American spelling in everything a person reads: "color", "gray", "center", "neighbor" (the app is written for American English).
// Only text people see is checked: string literals and text between tags. Comments, names in the code (setCentre, mapColours) and CSS tokens (--ff-grey-100) are left alone.
// The changelog is checked too, since people read it.
const root = resolve(process.cwd())
const files = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? (n === 'data' && dir.endsWith('main') ? [] : files(p)) : /\.tsx?$/.test(n) ? [p] : [] })

export const BRITISH = /\b(colours?|coloured|colouring|greys?|greyed|greying|greyish|favour\w*|centres?|centred|neighbour\w*|behaviour\w*|organis\w+|recognis\w+|catalogues?|analyse[sd]?|customis\w+|licenced|summaris\w+|realis\w+|minimis\w+|maximis\w+|initialis\w+|normalis\w+|prioritis\w+|categoris\w+|authoris\w+|apologis\w+)\b/i

// British words and forms rather than spellings: "tick" for select or check, "towards", "cancelled". Looked for only in text with a space in it, because
// single words such as 'cancelled' and 'ticked' are also names in the code (#380)
// The old spelling of a saved reason, which the app has to name to move it to the new one
const OLD_ON_PURPOSE = new Set(['Taken on a trip, so far from its neighbours', 'Centre and Center'])   // the second names the British form a tag check looks for (#691)

export const BRITISH_PROSE = /\b((un)?tick(s|ed|ing)?|towards|afterwards|whilst|amongst|straight away|cancell(ed|ing)|full stops?|metres?)\b/i

export function britishPhrases(text: string): string[] {
  return text.trim().includes(' ') ? [...text.matchAll(new RegExp(BRITISH_PROSE.source, 'gi'))].map(m => m[0]) : []
}

export function britishWords(text: string): string[] {
  const t = text.replace(/--ff-[a-z0-9-]+/g, '').replace(/\bvar\([^)]*\)/g, '')
  return [...t.matchAll(new RegExp(BRITISH.source, 'gi'))].map(m => m[0])
}

const ts = require('typescript') as typeof import('typescript')
/** The words of every text built around variables (`${n} photos`), with the variables taken out (#388). */
export function templateTexts(code: string, name = 'x.tsx'): string[] {
  const out: string[] = []
  const walk = (node: import('typescript').Node): void => {
    if (ts.isTemplateExpression(node)) out.push([node.head.text, ...node.templateSpans.map(s => s.literal.text)].join(' '))
    node.forEachChild(walk)
  }
  walk(ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS))
  return out
}

const literal = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$\n]|\\.)*)`/g
const jsxText = />\s*([^<>{}\n]*[A-Za-z][^<>{}\n]*?)\s*(?=<|\{)/g
const stripComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')

test('the spelling rule itself: British spellings are caught, American ones and code names are not', () => {
  for (const bad of ['colour', 'Colours from your photos', 'a grey bar', 'greyed out', 'the centre', 'your neighbours', 'organise', 'behaviour', 'catalogue'])
    assert.ok(britishWords(bad).length > 0, bad)
  for (const ok of ['color', 'Colors from your photos', 'a gray bar', 'grayed out', 'the center', 'neighbors', 'organize', 'behavior', 'var(--ff-grey-100)', 'Color'])
    assert.deepEqual(britishWords(ok), [], ok)
})

test('British words are caught in sentences, and left alone where they are names in the code', () => {
  for (const bad of ['Tick a photo', 'the ticked tags', 'untick them first', 'counts towards your scores', 'Scan cancelled.', 'straight away']) assert.ok(britishPhrases(bad).length > 0, bad)
  for (const ok of ['ticked', 'cancelled', 'Select a photo', 'a sticker pack', 'counts toward your scores', 'Scan canceled.']) assert.deepEqual(britishPhrases(ok), [], ok)
})

test('a message that contains a variable is read too', () => {
  const texts = templateTexts('const a = `${n} photos are ticked in ${where}`; const b = `The colour of ${x}`')
  assert.deepEqual(texts.flatMap(t => [...britishWords(t), ...britishPhrases(t)]), ['ticked', 'colour'])
})

test('nothing a person reads uses a British spelling or word', () => {
  const found: string[] = []
  for (const dir of ['src/renderer', 'src/main', 'src/shared']) for (const f of files(join(root, dir))) {
    const code = stripComments(readFileSync(f, 'utf8'))
    for (const s of [...[...code.matchAll(literal)].map(m => m[1] ?? m[2] ?? m[3] ?? ''), ...templateTexts(readFileSync(f, 'utf8'), f)]) { if (OLD_ON_PURPOSE.has(s)) continue; const w = [...britishWords(s), ...britishPhrases(s)]; if (w.length) found.push(`${relative(root, f)}: "${s.slice(0, 70)}" (${w.join(', ')})`) }
    if (f.endsWith('.tsx')) for (const m of code.matchAll(jsxText)) { const w = [...britishWords(m[1]), ...britishPhrases(m[1])]; if (w.length) found.push(`${relative(root, f)}: text "${m[1].slice(0, 70)}" (${w.join(', ')})`) }
  }
  assert.deepEqual(found, [], 'Use American spelling (color, gray, center, neighbor) in text people read')
})
