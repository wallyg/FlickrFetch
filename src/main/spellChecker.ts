import { spawn } from 'node:child_process'

// Asks the Mac's own spell checker about single words (#347), through the scripting tool built into macOS, so nothing is added to the app and nothing
// leaves this computer. A word is known when any of these languages accepts it, as typed, in lower case or capitalized (so place names count).
const SCRIPT = `
ObjC.import('AppKit')
function run() {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const words = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)).split('\\n').filter(w => w)
  const checker = $.NSSpellChecker.sharedSpellChecker
  const have = ObjC.deepUnwrap(checker.availableLanguages)
  const languages = ['en', 'fr', 'es', 'it', 'de', 'nl', 'pt_BR', 'pt_PT', 'hu'].filter(l => have.includes(l))
  if (!languages.includes('en')) throw new Error('no English spell checker')
  return words.map(w => {
    // The checker lets some words through just for being all capitals (MUESUM), so such a word is not asked about that way
    const shouted = w.length > 1 && w === w.toUpperCase()
    const forms = (shouted ? [] : [w]).concat(w.toLowerCase(), w[0].toUpperCase() + w.slice(1).toLowerCase())
    const known = languages.some(l => forms.some(f => checker.checkSpellingOfStringStartingAtLanguageWrapInSpellDocumentWithTagWordCount($(f), 0, $(l), false, 0, null).length == 0))
    return w + '\\t' + (known ? 'ok' : 'bad')
  }).join('\\n')
}
`

export type SpellRunner = (words: string[]) => Promise<Map<string, boolean>>   // word -> does the Mac know it

const TIME_LIMIT_MS = 60_000

const macRunner: SpellRunner = words => new Promise((resolve, reject) => {
  const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] })
  let out = '', err = ''
  const timer = setTimeout(() => child.kill(), TIME_LIMIT_MS)
  child.stdout.setEncoding('utf8').on('data', d => { out += d })
  child.stderr.setEncoding('utf8').on('data', d => { err += d })
  child.on('error', e => { clearTimeout(timer); reject(e) })
  child.on('close', code => {
    clearTimeout(timer)
    const answers = new Map(out.split('\n').map(l => l.split('\t')).filter(p => p.length === 2).map(([w, s]) => [w, s === 'ok'] as const))
    if (code === 0 && words.every(w => answers.has(w))) resolve(answers)
    else reject(new Error(`spell checker stopped (${code}): ${err.slice(0, 300)}`))
  })
  child.stdin.on('error', () => undefined)   // the close handler reports what went wrong
  child.stdin.end(words.join('\n') + '\n')
})

let runner: SpellRunner = macRunner
export const askSpellChecker: SpellRunner = words => runner(words)
export const setSpellRunner = (r: SpellRunner | null): void => { runner = r ?? macRunner }   // tests put their own in
