import { spawn } from 'node:child_process'
import { loadSettings } from './settings'

// Asks the Mac's own spell checker about single words (#347), through the scripting tool built into macOS, so nothing is added to the app and nothing
// leaves this computer. A word is known when one of your spelling languages (Tune checks, #406) accepts it, as typed, in lower case or capitalized
// (so place names count). The answer says which language knew it, and whether only its capitalized form is known (then it is likely a name).
// The first line sent is the languages to ask, in order.
const SCRIPT = `
ObjC.import('AppKit')
function run() {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const lines = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)).split('\\n')
  const asked = lines[0].split(',').filter(l => l)
  const words = lines.slice(1).filter(w => w)
  const checker = $.NSSpellChecker.sharedSpellChecker
  const have = ObjC.deepUnwrap(checker.availableLanguages)
  const languages = asked.filter(l => have.includes(l))
  if (!languages.includes('en')) throw new Error('no English spell checker')
  const ok = (f, l) => checker.checkSpellingOfStringStartingAtLanguageWrapInSpellDocumentWithTagWordCount($(f), 0, $(l), false, 0, null).length == 0
  return words.map(w => {
    // The checker lets some words through just for being all capitals (MUESUM), so such a word is not asked about that way
    const shouted = w.length > 1 && w === w.toUpperCase()
    const plain = (shouted ? [] : [w]).concat(w.toLowerCase())
    const capital = w[0].toUpperCase() + w.slice(1).toLowerCase()
    const lang = languages.find(l => plain.some(f => ok(f, l)))
    if (lang) return w + '\\t' + lang + '\\t'
    const named = languages.find(l => ok(capital, l))
    return w + '\\t' + (named || '-') + '\\t' + (named ? 'name' : '')
  }).join('\\n')
}
`
const LIST_SCRIPT = `
ObjC.import('AppKit')
function run() { return ObjC.deepUnwrap($.NSSpellChecker.sharedSpellChecker.availableLanguages).join('\\n') }
`

/** What the Mac said about a word: the language that knows it (null when none does), and whether only its capitalized form is known (a name). */
export interface SpellVerdict { lang: string | null; name: boolean }
export type SpellRunner = (words: string[], languages: string[]) => Promise<Map<string, SpellVerdict | boolean>>   // tests may answer true or false

// The languages asked unless you choose others in Tune checks: the list the title check has used since 3.23. English is always asked.
export const SPELL_DEFAULT = ['en', 'fr', 'es', 'it', 'de', 'nl', 'pt_BR', 'pt_PT', 'hu']
export function spellLanguages(): string[] {
  const chosen = loadSettings().spellLanguages
  const list = Array.isArray(chosen) ? chosen.filter(l => typeof l === 'string' && /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(l)) : SPELL_DEFAULT
  return ['en', ...list.filter(l => l !== 'en')]
}
/** A word that keys the answers already given: a change of languages means asking again. "own script" marks answers given since a language is asked only
 *  about words in its own alphabet (3.36), so answers from before are asked again. */
export const spellKey = (): string => `${spellLanguages().join(',')}|own script`

// Languages written in another alphabet. The Mac's checker for one of them accepts any word in ours (3.36 UAT: "pennsylania is a word in Greek"), so each
// is asked only about words that have letters of its own alphabet.
const CYRILLIC = /\p{Script=Cyrillic}/u, ARABIC = /\p{Script=Arabic}/u, DEVANAGARI = /\p{Script=Devanagari}/u
const OWN_SCRIPT: Record<string, RegExp> = {
  el: /\p{Script=Greek}/u, ru: CYRILLIC, uk: CYRILLIC, bg: CYRILLIC, mk: CYRILLIC, be: CYRILLIC, kk: CYRILLIC, sr: CYRILLIC,
  he: /\p{Script=Hebrew}/u, yi: /\p{Script=Hebrew}/u, ar: ARABIC, fa: ARABIC, ur: ARABIC, hi: DEVANAGARI, mr: DEVANAGARI, ne: DEVANAGARI,
  bn: /\p{Script=Bengali}/u, ta: /\p{Script=Tamil}/u, te: /\p{Script=Telugu}/u, gu: /\p{Script=Gujarati}/u, pa: /\p{Script=Gurmukhi}/u,
  th: /\p{Script=Thai}/u, ko: /\p{Script=Hangul}/u, ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, zh: /\p{Script=Han}/u,
  hy: /\p{Script=Armenian}/u, ka: /\p{Script=Georgian}/u,
}
/** The languages to ask about one word: those written in Latin letters, and any other only when the word has letters of its alphabet. */
export function languagesFor(word: string, languages: readonly string[]): string[] {
  return languages.filter(l => { const own = OWN_SCRIPT[l.split('_')[0]]; return !own || own.test(word) })
}

const TIME_LIMIT_MS = 60_000

const macRunner: SpellRunner = (words, languages) => new Promise((resolve, reject) => {
  const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] })
  let out = '', err = ''
  const timer = setTimeout(() => child.kill(), TIME_LIMIT_MS)
  child.stdout.setEncoding('utf8').on('data', d => { out += d })
  child.stderr.setEncoding('utf8').on('data', d => { err += d })
  child.on('error', e => { clearTimeout(timer); reject(e) })
  child.on('close', code => {
    clearTimeout(timer)
    const answers = new Map(out.split('\n').map(l => l.split('\t')).filter(p => p.length >= 2).map(([w, lang, name = '']) => [w, { lang: lang === '-' ? null : lang, name: name === 'name' } as SpellVerdict] as const))
    if (code === 0 && words.every(w => answers.has(w))) resolve(answers)
    else reject(new Error(`spell checker stopped (${code}): ${err.slice(0, 300)}`))
  })
  child.stdin.on('error', () => undefined)   // the close handler reports what went wrong
  child.stdin.end([languages.join(','), ...words].join('\n') + '\n')
})

let runner: SpellRunner = macRunner
const verdictOf = (a: SpellVerdict | boolean | undefined): SpellVerdict => (typeof a === 'boolean' || a === undefined ? { lang: a ? 'en' : null, name: false } : a)
/** Asks about words in your spelling languages: what the Mac said about each. */
export async function askSpelling(words: string[]): Promise<Map<string, SpellVerdict>> {
  const all = spellLanguages()
  const groups = new Map<string, string[]>()   // the words to ask, by the languages to ask them in
  for (const w of words) { const k = languagesFor(w, all).join(','); const g = groups.get(k); if (g) g.push(w); else groups.set(k, [w]) }
  const out = new Map<string, SpellVerdict>()
  for (const [k, ws] of groups) {
    const answers = await runner(ws, k.split(','))
    for (const w of ws) out.set(w, verdictOf(answers.get(w)))
  }
  return new Map(words.map(w => [w, out.get(w) ?? verdictOf(undefined)]))
}
/** Whether the Mac knows each word in one of your spelling languages, as a plain word (a name counts as known: Misspelled title lets it be). */
export const askSpellChecker = async (words: string[]): Promise<Map<string, boolean>> => new Map([...(await askSpelling(words))].map(([w, v]) => [w, v.lang !== null]))
export const setSpellRunner = (r: SpellRunner | ((words: string[]) => Promise<Map<string, boolean>>) | null): void => { runner = (r as SpellRunner) ?? macRunner }   // tests put their own in

// The languages this Mac's spell checker has, asked once
let have: Promise<string[]> | null = null
export function availableSpellLanguages(): Promise<string[]> {
  have ??= new Promise<string[]>(resolve => {
    const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', LIST_SCRIPT], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => child.kill(), 15_000)
    child.stdout.setEncoding('utf8').on('data', d => { out += d })
    child.on('error', () => { clearTimeout(timer); resolve([]) })
    child.on('close', () => { clearTimeout(timer); resolve(out.split('\n').map(l => l.trim()).filter(Boolean)) })
  }).then(list => { if (list.length === 0) have = null; return list })
  return have
}
