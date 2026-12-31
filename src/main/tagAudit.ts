import { noteCorrections, noteDonePlan } from './correctionLog'
import { fixTags } from '../shared/tagEdit'
import { countOf } from '../shared/counts'
import { ipcMain, clipboard } from 'electron'
import type { BrowserWindow } from 'electron'
import { readFileSync } from 'fs'
import type Database from 'better-sqlite3'
import { getDb, onDatabaseChange } from './database'
import { ownerNsid } from './owner'
import { tagPageUrl, tagSearchUrl } from '../shared/tagLink'
import { realWords } from './wordList'
import { csvCell, saveCsvFile } from './csv'
import { cleanTag, flickrForm, foldLatinAccents, hasKeptSymbol, GLUE_BOUNDARY_SOURCE, CASE_ONLY_KIND } from '../shared/tags'
import { searchFold, straightTag, hasCurlyApostrophe, hasCurlyQuote, hasLongDash, hasSeparateAccent, hasHidden } from '../shared/straighten'
import { doubledWord, withoutRepeat } from '../shared/titleSpelling'
import { planLine, NOT_FLAGGED } from '../shared/planLine'
import { decodeEntities } from '../shared/description'
import { isGarbled, repairWhole, lostHalfGuesses } from '../shared/garbled'
import { oddReason, withoutStrayQuote, LOOKALIKE_REASONS, splitSpellings, reasonMatches } from '../shared/oddTags'
import { oddTable, oddPhotos, readSpellings } from './oddCounts'
import { changedSince, flickrCall, onScanFinished, scanRunning } from './tagIndex'
import { requestLog } from './flickr'
import { flickrAnswer, settledSpellings } from './renameOnFlickr'
import { COUNT_PACE_MS, TWO_CAPS, type CountScope } from '../shared/oddTags'
import { offersFlickr } from '../shared/renameNames'
import { AutoCounter, type HoldReason, type ListScope } from './autoCount'
import { loadToken } from './auth'
import { loadSettings } from './settings'
import { allAtOnce, inSteps, type Steps } from './steps'
import { checksHeld, checkTime } from './checkTime'
import { photoCards } from './photoCards'
import { ruleById, ruleState, DEFAULT_GENERIC_WORDS } from '../shared/cleanupRules'
import { missingSteps, missingSettings, type MissingResult } from './missingTags'
import { placeSteps, type PlaceResult, placePrivacy, confirmPlaceTag, confirmedPlaceTags } from './placeTags'
import { pluralSteps } from './pluralTags'
import { detectNameVariants } from './nameVariants'
import { brokenNamesSlowly, findBrokenNames, type BrokenResult } from './brokenNames'
import { possessiveSteps } from './possessiveTags'
import { askSpelling, availableSpellLanguages, spellKey, spellLanguages, type SpellVerdict } from './spellChecker'
import { acceptTitleWord, titleTypoWords, unacceptTitleWord } from './titleSpelling'
import { respelled, titleWords, wordKey } from '../shared/titleSpelling'
import { clearFineReason } from './fineReasons'
import { isCameraTag, isWebAddressTag } from '../shared/cameraNames'
import type {
  AuditCategory, AuditConfidence, AuditOdd, AuditSort, AuditExportQuery, AuditFinding, AuditListPage, AuditListQuery, AuditPlanRow,
  AuditOverview, AuditSetRequest, AuditStatus, AuditSummary, MissingTagStats, OddCountStatus, OddProgress
} from '../shared/types'
import { logError } from './logSafe'

// Tag audit: reads the local tag index and lists likely problems by type. Read-only: nothing here
// changes Flickr or any file. The user's choices (add to plan, this one is fine) are kept in the
// local database so they survive scans.

interface TagRecord { id: number; name: string; display: string; count: number; raws: string[] }
type Finding = Omit<AuditFinding, 'flickrUrl'>      // what the detection and the cache hold
type Draft = Omit<Finding, 'status'>

// A tag this long (letters and digits only, once cleaned) is pasted text, not a tag: the standard length is flagged, 25 more is very likely.
// The length is a setting in Tune checks (#403); Very likely moves with it.
export const SENTENCE_MIN = 75
export const SENTENCE_STRONG = 100
const SENTENCE_STEP = SENTENCE_STRONG - SENTENCE_MIN
export const sentenceMinSetting = (): number => { const n = Number(loadSettings().healthSentenceMin); return Number.isFinite(n) && n >= 20 && n <= 200 ? Math.round(n) : SENTENCE_MIN }
// Most of the longer words start with a capital: the shape of a long name (a museum, a building) more than of a pasted sentence
export function looksLikeName(display: string): boolean {
  const long = (display.match(/\p{L}+/gu) ?? []).filter(w => w.length > 3)
  return long.length >= 3 && long.filter(w => w[0] !== w[0].toLowerCase()).length / long.length >= 0.6
}
export const AUDIT_CATEGORIES: AuditCategory[] = ['glued', 'several', 'typo', 'notwin', 'noaccent', 'junk', 'pairs', 'lookalike', 'runon', 'broken', 'sentence', 'spelling', 'usedonce', 'generic', 'numbers', 'filename', 'missing', 'placetag', 'plural', 'variant', 'possessive', 'twocaps']

// ── Detection ────────────────────────────────────────────────────────────────

const isMachine = (t: TagRecord): boolean => t.name.includes(':')
const rawsOf = (t: TagRecord): string[] => (t.raws.length ? t.raws : [t.display])
// A word that starts with two capitals and goes on in lowercase: "HArbor", "ZEro" (#391). An all-capitals word (NYC) or a capital in the middle (McDonald) is not one.
// A Roman numeral written in capitals, with or without a French ordinal ending (XIIIe, XIVe, IIIe, Ier): a number, never a typo or a typo's fix (#567).
// Only capitals count, because "de", "le", "mix" and "di" read as numerals too.
const ROMAN = /^(?=[MDCLXVI])M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})(e|er|re|ème|eme)?$/
export const romanInCaps = (t: TagRecord, word: string): boolean =>
  rawsOf(t).some(r => r.split(/\s+/).some(w => cleanTag(w) === word && ROMAN.test(w) && (/^[MDCLXVI]{2,}/.test(w) || /^[MDCLXVI](e|er|re|ème|eme)$/.test(w))))   // one letter with an ending too: Xe, Ve (#591)
const lettersOnly = (s: string): boolean => /^\p{L}+$/u.test(s)
const alnumOnly = (s: string): boolean => /^[\p{L}\p{N}]+$/u.test(s)
const sameCase = (orig: string, lower: string): string =>
  orig.length > 1 && orig === orig.toUpperCase() ? lower.toUpperCase()
    : orig[0] !== orig[0].toLowerCase() ? lower[0].toUpperCase() + lower.slice(1) : lower
const order: Record<AuditConfidence, number> = { high: 0, medium: 1, low: 2 }

function dl1(a: string, b: string): boolean {
  if (a === b) return false
  const la = a.length, lb = b.length
  if (Math.abs(la - lb) > 1) return false
  if (la === lb) {
    const diff: number[] = []
    for (let i = 0; i < la; i++) if (a[i] !== b[i]) diff.push(i)
    if (diff.length === 1) return true
    return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]
  }
  const [shorter, longer] = la < lb ? [a, b] : [b, a]
  for (let i = 0; i < longer.length; i++) if (shorter === longer.slice(0, i) + longer.slice(i + 1)) return true
  return false
}

// Possible typos: the usual limits, and wider ones (#336). A wider match is listed as less certain, and may stretch only one limit at a time.
interface TypoLimits { rare: number; popular: number; bad: number; good: number }   // photos on the odd tag and on the popular one (at least 8 times as many); tags using the odd word and the right one
const TYPO_USUAL: TypoLimits = { rare: 2, popular: 10, bad: 2, good: 5 }
const TYPO_WIDER: TypoLimits = { rare: 6, popular: 4, bad: 6, good: 2 }
// A slip copied across a batch is on many photos (#591, 3.36: Pennsylania on 102): any number, as long as the right spelling is on 8 times as many; listed as Less certain
const TYPO_ONE_WIDER: TypoLimits[] = [...(['rare', 'popular', 'bad', 'good'] as const).map(k => ({ ...TYPO_USUAL, [k]: TYPO_WIDER[k] })), { ...TYPO_USUAL, rare: Number.MAX_SAFE_INTEGER }]
type TypoUse = TypoLimits
interface TypoMatch { tag: TagRecord; bad: string; use: TypoUse }
const typoFits = (u: TypoUse, l: TypoLimits): boolean => u.rare <= l.rare && u.popular >= Math.max(l.popular, 8 * u.rare) && u.bad <= l.bad && u.good >= l.good
const typoDoubt = (u: TypoUse): string =>
  u.rare > TYPO_USUAL.rare ? `it is on ${u.rare} photos`
    : u.popular < TYPO_USUAL.popular ? `the other spelling is on only ${countOf(u.popular, 'photo')}`
      : u.bad > TYPO_USUAL.bad ? `the odd word is in ${u.bad} of your tags` : `the other word is in only ${u.good} of your tags`

function deletes(s: string): string[] {
  const out: string[] = []
  for (let i = 0; i < s.length; i++) out.push(s.slice(0, i) + s.slice(i + 1))
  return out
}

// Names stuck together: a lower-case letter running straight into a capital, with no gap.
const GLUE = new RegExp(GLUE_BOUNDARY_SOURCE, 'g')
const GLUE_PREFIX_OK = new Set(['mc', 'mac', 'de', 'di', 'la', 'le', 'van', 'von', 'o', 'al', 'el'])
function gluePieces(token: string): string[] | null {
  const cuts = [...token.matchAll(GLUE)].map(m => m.index as number)
  if (cuts.length === 0) return null
  const pieces: string[] = []
  let last = 0
  for (const c of [...cuts, token.length]) { pieces.push(token.slice(last, c)); last = c }
  const letters = (x: string): number => [...x].filter(ch => /\p{L}/u.test(ch)).length
  if (pieces.some(p => letters(p) < 3) || GLUE_PREFIX_OK.has(pieces[0].toLowerCase())) return null
  return pieces
}

// A spelling with its stray characters tidied, offered as the starting point for "odd characters"
function tidyJunk(raw: string): string {
  let t = decodeEntities(raw)
  t = repairWhole(t) ?? t
  t = withoutStrayQuote(t.replace(/["“”`]/g, '').replace(/^#+|#+$/g, '').trim())
  t = t.replace(/^[^\p{L}\p{N}([¿¡]+/u, '').replace(/[:;,\-–—/\\]+$/, '').trim()
  return straightTag(t)   // lookalike characters become what FlickrFetch saves anyway (3.36): straight marks, hyphens, one-piece accents
}

/** The reason on a Same words in two tags row: what each side has, and how many photos (#605). */
function pairEvidence(t: TagRecord, target: TagRecord, fix: string): string {
  const d = t.display || t.name
  const many = (re: RegExp): boolean => (d.match(re) ?? []).length > 1
  const [odd, plain] = hasCurlyApostrophe(d) ? (many(/[\u2018\u2019\u201a\u201b]/g) ? ['curly apostrophes', 'straight ones'] : ['a curly apostrophe', 'a straight one'])
    : hasCurlyQuote(d) ? ['curly quote marks', 'straight ones']
    : hasLongDash(d) ? (many(/[\u2010-\u2015\u2212]/g) ? ['long dashes', 'hyphens'] : ['a long dash', 'a hyphen'])
    : hasSeparateAccent(d) ? ['an accent stored apart from its letter', 'it joined'] : hasHidden(d) ? ['a hidden character', 'none']
    : ['a lookalike character', 'the usual one']
  // Name the other tag unless it is this one straightened: Star Tours – The Adventures Continue beside Star Tours: The Adventures Continue
  const typed = target.display && target.display !== target.name ? target.display : ''
  const other = !typed || typed.toLowerCase() === fix.toLowerCase() ? `one with ${plain}` : `\u201c${typed}\u201d`
  return `Two tags on Flickr: this one, with ${odd} (${countOf(t.count, 'photo')}), and ${other} (${countOf(target.count, 'photo')})`
}

const GLUE_PIECE_MIN_PHOTOS = 20   // names stuck together: each piece must be a tag used on at least this many photos
const GLUE_WORD_MIN = 6           // and the stuck word at least this long: 8 until 3.30, when a trial on the owner's library found ParkNYC with nothing else new (#454)

export const detectFindings = (tags: TagRecord[], genericWords?: string[], answeredRunons?: ReadonlySet<string>, sentenceMin?: number): Draft[] => allAtOnce(findingSteps(tags, genericWords, answeredRunons, sentenceMin))
export function* findingSteps(tags: TagRecord[], genericWords: string[] = DEFAULT_GENERIC_WORDS, answeredRunons: ReadonlySet<string> = new Set(), sentenceMin: number = SENTENCE_MIN): Steps<Draft[]> {
  let done = 0   // tags looked at, over every check: a rest comes every so often
  const sentenceStrong = sentenceMin + SENTENCE_STEP
  const out: Draft[] = []
  const add = (t: TagRecord, category: AuditCategory, replacement: string, evidence: string, confidence: AuditConfidence, display?: string): void => {
    out.push({ category, tag: t.name, display: display ?? t.display, count: t.count, confidence, replacement, evidence, spellings: t.raws.slice(0, 6), ...(t.raws.length > 6 ? { moreSpellings: t.raws.length - 6 } : {}) })
  }
  // A name Flickr made long ago may keep a final ς where today's form (and cleanTag) has σ: either finds the tag (code review 3.36)
  const sigma = (n: string): string => n.replace(/ς/g, 'σ')
  const byName = new Map(tags.flatMap(t => (sigma(t.name) === t.name ? [[t.name, t]] : [[t.name, t], [sigma(t.name), t]]) as [string, TagRecord][]))
  const words = realWords()

  // Frequencies of whole words and of letter runs across every spelling
  const tokenFreq = new Map<string, number>()
  const wordFreq = new Map<string, number>()
  const runFreq = new Map<string, number>()
  const accentedAs = accentedSpellings(tags)   // the plain copies of accented tags (#761)
  const bump = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1) }
  for (const t of tags) {
    if (++done % 500 === 0) yield
    const tokens = new Set<string>(), ws = new Set<string>(), runs = new Set<string>()
    for (const r of rawsOf(t)) {
      for (const w of r.split(/\s+/)) {
        if (!w) continue
        tokens.add(w)
        const c = cleanTag(w)
        if (c) ws.add(c)
        for (const m of w.matchAll(/\p{L}+/gu)) runs.add(m[0].toLowerCase())
      }
    }
    tokens.forEach(k => bump(tokenFreq, k)); ws.forEach(k => bump(wordFreq, k)); if (!accentedAs.has(t.name)) runs.forEach(k => bump(runFreq, k))   // a plain copy kept for Flickr's search says nothing about how you type the word
  }

  // 1. Names stuck together
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t) || t.count > 25) continue   // a tag on many photos was written that way on purpose
    for (const raw of rawsOf(t)) {
      const segments: string[] = []
      let current = ''
      let hit: string | null = null
      let hitPieces: string[] = []
      for (const word of raw.split(/\s+/).filter(Boolean)) {
        // garbled characters ("GeneviÃ¨ve") look like a capital after a letter but belong in Odd characters
        const pieces = word.length >= GLUE_WORD_MIN && (tokenFreq.get(word) ?? 0) <= 2 && !isGarbled(word) ? gluePieces(word) : null
        if (!pieces) { current = current ? `${current} ${word}` : word; continue }
        if (!hit) { hit = word; hitPieces = pieces }
        current = current ? `${current} ${pieces[0]}` : pieces[0]
        for (const p of pieces.slice(1)) { segments.push(current); current = p }
      }
      if (!hit) continue
      // A comma was probably lost only if every piece is a tag you also use on its own; and if the tag is also typed with the gap,
      // it is one tag spelled two ways (Typed more than one way), not two tags run together
      if (!hitPieces.every(p => (byName.get(cleanTag(p))?.count ?? 0) >= GLUE_PIECE_MIN_PHOTOS)) continue
      const spaced = hitPieces.join(' ').toLowerCase()
      if (rawsOf(t).some(r => r.toLowerCase().includes(spaced))) continue
      segments.push(current)
      // A name used on several photos was probably written that way on purpose (CubaOcho, DinoLand)
      const longEnough = raw.split(/\s+/).length >= 4 || raw.length >= 30
      add(t, 'glued', segments.join(', '), `no gap in "${hit}"`, longEnough && t.count <= 5 ? 'high' : 'medium')
      break
    }
  }

  // 2. Run-ons: typed with no spaces or punctuation, made of popular tags
  const vocab = new Set(tags.filter(t => t.count >= 30 && t.name.length >= 2 && !isMachine(t)).map(t => t.name))
  const segment = (s: string): string[] | null => {
    const n = s.length
    const best: (string[] | null)[] = new Array(n + 1).fill(null)
    best[0] = []
    for (let i = 1; i <= n; i++) {
      for (let j = Math.max(0, i - 24); j < i; j++) {
        const prev = best[j]
        if (prev && vocab.has(s.slice(j, i)) && !(j === 0 && i === n)) {
          const cand = [...prev, s.slice(j, i)]
          if (!best[i] || cand.length < (best[i] as string[]).length) best[i] = cand
        }
      }
    }
    return best[n]
  }
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t) || t.count > 12 || t.name.length < 10 || !alnumOnly(t.name)) continue
    if (words.has(t.name)) continue   // a real word such as cheesecake or storehouse, not several tags run together
    if (!rawsOf(t).some(alnumOnly)) continue
    // Also typed with a space (Baseball bat): one name, listed under Typed more than one way. One you already planned or marked stays listed.
    if (!answeredRunons.has(t.name) && rawsOf(t).some(r => /\s/.test(r.trim()))) continue
    const seg = segment(t.name)
    if (seg && seg.length >= 2 && seg.every(x => x.length >= 2)) {
      add(t, 'runon', seg.map(x => byName.get(x)?.display ?? x).join(', '), `${seg.length} popular tags run together`,
        seg.length >= 3 || t.name.length >= 16 ? 'high' : 'medium')
      out[out.length - 1].word = t.name   // a real word in one of your spelling languages is not tags run together (#406)
    }
  }

  // 3. Possible typos: a rare tag one letter from a popular one, where the odd word is not a real word
  const pop = tags.filter(t => t.count >= TYPO_WIDER.popular && t.name.length >= 5 && !isMachine(t) && lettersOnly(t.name))
  const delIndex = new Map<string, TagRecord[]>()
  const put = (k: string, t: TagRecord): void => { const a = delIndex.get(k); if (a) a.push(t); else delIndex.set(k, [t]) }
  for (const t of pop) { if (++done % 200 === 0) yield; put(t.name, t); for (const d of deletes(t.name)) put(d, t) }
  const wordsOfTag = (t: TagRecord): string[] => rawsOf(t)[0].split(/\s+/).map(cleanTag).filter(Boolean)
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (t.name.length < 6 || !lettersOnly(t.name) || isMachine(t)) continue
    const s = t.name
    const cands = new Map<number, TagRecord>()
    for (const key of [s, ...deletes(s)]) for (const p of delIndex.get(key) ?? []) cands.set(p.id, p)
    const mine = wordsOfTag(t)
    // The best match within the usual limits, and the best within one widened limit, which is only used when there is no usual one
    let usual: TypoMatch | null = null, wider: TypoMatch | null = null
    for (const p of cands.values()) {
      if (p.name === s || !dl1(s, p.name)) continue
      if (p.name === s + 's' || p.name === s + 'es' || s === p.name + 's' || s === p.name + 'es') continue
      if (foldLatinAccents(s).toLowerCase() === foldLatinAccents(p.name).toLowerCase()) continue   // only accents differ, also on a capital (Flickr keeps É in "Écolemilitaire"): not a typo (#340)
      const theirs = wordsOfTag(p)
      if (theirs.length !== mine.length) continue
      const diff = mine.map((w, i) => [w, theirs[i]]).filter(([a, b]) => a !== b)
      if (diff.length !== 1) continue
      const [bad, good] = diff[0]
      if (words.has(bad)) continue
      if (romanInCaps(t, bad) || romanInCaps(p, good)) continue   // XIIIe is the 13th, not a slip for IIIe (#567)
      const use: TypoUse = { rare: t.count, popular: p.count, bad: wordFreq.get(bad) ?? 0, good: wordFreq.get(good) ?? 0 }
      const match: TypoMatch = { tag: p, bad, use }
      if (typoFits(use, TYPO_USUAL)) { if (!usual || p.count > usual.tag.count) usual = match }
      else if (TYPO_ONE_WIDER.some(limits => typoFits(use, limits))) { if (!wider || p.count > wider.tag.count) wider = match }
    }
    const found = usual ?? wider
    if (found) {
      const why = `${found.bad} is in only ${found.use.bad} of your tags`
      add(t, 'typo', found.tag.display, usual ? why : `${why}; less certain, because ${typoDoubt(found.use)}`,
        !usual ? 'low' : t.count === 1 && found.tag.count >= 30 ? 'high' : 'medium')
      out[out.length - 1].word = found.bad   // asked about in your spelling languages (#406)
      out[out.length - 1].twin = found.tag.name
    }
  }

  // 3a. A word typed twice in a row (#596, 3.36): "Brooklyn Bridge Bridge" is nearly always a slip. Left alone: a number (Route 66 66), a word joined by a
  // hyphen (Miami Miami-Dade), short words (Goo Goo), and a repeat that is part of a name you use as its own tag (Luna Luna beside Luna Luna Restaurant).
  const ownTags = new Set(tags.flatMap(t => [t.name, sigma(t.name)]))
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t)) continue
    const raw = rawsOf(t)[0]
    const twice = doubledWord(raw)   // the same rule as Misspelled title's
    if (!twice) continue
    const repeated = cleanTag(`${twice.word}${twice.word}`)
    // A name you use in more than one tag: Luna Luna beside Luna Luna Restaurant, Guilo Guilo beside Guilo Guilo Hitoshina
    if (tags.filter(o => !isMachine(o) && cleanTag(o.name).includes(repeated)).length >= 2) continue
    // A species name, a capital then the same word in lower case: Bison bison, Caretta caretta (UAT 3.36)
    const ws = raw.trim().split(/\s+/)
    if (ws.length === 2 && /^\p{Lu}/u.test(ws[0]) && ws[1] === ws[1].toLowerCase()) continue
    // Possible only when the tag without the repeat is one of your tags (Brooklyn Bridge); otherwise it may be a name (Dance Dance Revolution, Yo Gabba Gabba)
    const shorter = withoutRepeat(raw)
    const why = `\u201c${twice.word}\u201d is typed twice in a row`
    if (ownTags.has(cleanTag(shorter))) add(t, 'typo', shorter, why, 'medium')
    else add(t, 'typo', shorter, `${why}. The fix makes a new tag: you don't have \u201c${shorter}\u201d yet`, 'low')
  }

  // 3b. Same words in two tags (#605, 3.36): two tags that read the same but are two tags on Flickr, because one has a lookalike character (a curly
  // apostrophe or quote, a long dash), an accent stored apart from its letter, or an invisible character. The photos are split between them. Read from
  // Flickr's own tag names, not the typed text (UAT 3.36): a tag pairs only with the tag whose name is its own name straightened, and its fix is its own
  // typing straightened, so the photos join that tag without taking another tag's spelling (Ayres–Ayres becomes Ayres-Ayres, beside Ayres & Ayres).
  // Left out: two tags that differ only by an accented capital Flickr kept in its name (Ελλάδα beside ελλάδα). The typed text is the same, so an edit
  // can't tell their photos apart, and Flickr has made no such names since 2008.
  const paired = new Set<string>()
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t)) continue
    const own = straightTag(t.name)
    if (own === t.name) continue
    const target = byName.get(flickrForm(own))
    if (!target || target === t || isMachine(target)) continue
    const fix = straightTag(t.display || t.name).replace(/\s{2,}/g, ' ').trim()
    if (!fix) continue
    add(t, 'pairs', fix, pairEvidence(t, target, fix), 'high')
    paired.add(t.name)
  }

  // A garbled tag's fix is its repaired spelling (Odd characters), never a plain copy of its scrambled letters ("Ale-de-France", 3.39)
  const scrambled = new Set(tags.filter(t => rawsOf(t).some(r => oddReason(r) === 'garbled characters')).map(t => t.name))

  // 4. Accents: keep both spellings (accented AND plain), and accent every word that needs it
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t) || paired.has(t.name) || scrambled.has(t.name)) continue
    const plain = foldLatinAccents(t.name)
    if (plain !== t.name && !byName.has(plain)) {
      const plainDisplay = foldLatinAccents(t.display)
      add(t, 'notwin', `${t.display}, ${plainDisplay}`, `Flickr's tag search finds ${t.display} only on photos that are also tagged ${plainDisplay}, and none are`, t.count >= 20 ? 'high' : 'medium')   // tested 3.36 (#592)
    }
  }
  const variants = new Map<string, Map<string, number>>()   // plain letter run -> { spelling: how many tags use it }
  for (const [run, f] of runFreq) {
    if (++done % 2000 === 0) yield
    const key = foldLatinAccents(run)
    const m = variants.get(key) ?? new Map<string, number>()
    m.set(run, f)
    variants.set(key, m)
  }
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t) || foldLatinAccents(t.name) !== t.name || accentedAs.has(t.name)) continue   // its accented tag is already there: there's nothing to add
    let changed = false, strong = true, usual = false
    const accented = t.display.replace(/\p{L}+/gu, run => {
      const lower = run.toLowerCase()
      const m = variants.get(lower)
      if (!m) return run
      let bestRun = '', bestF = 0
      for (const [k, f] of m) if (k !== lower && f > bestF) { bestRun = k; bestF = f }
      const plainF = m.get(lower) ?? 0
      if (!bestRun || bestF < 2 || bestF < Math.max(plainF, 1)) return run
      changed = true
      if (bestF >= ACCENT_TIMES * Math.max(plainF, 1)) usual = true
      if (!(bestF >= 5 && bestF >= ACCENT_TIMES * Math.max(plainF, 1))) strong = false
      return sameCase(run, bestRun)
    })
    if (changed && usual && !byName.has(cleanTag(accented))) {
      add(t, 'noaccent', `${t.display}, ${accented}`, 'your other tags usually spell these words with accents', strong && t.count >= 10 ? 'high' : 'medium')
    }
  }

  // 5. Odd characters
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t) || paired.has(t.name)) continue
    for (const r of rawsOf(t)) {
      const reason = oddReason(r)
      if (!reason) continue
      const s = r.trim()
      let tidy = tidyJunk(r)
      // A letter that lost its second half can't be repaired alone: the guess that is one of your tags, with more photos, is the fix (Ãle-de-France)
      if (reason === 'garbled characters' && tidy.includes('\u00c3')) {
        let best: TagRecord | undefined
        for (const g of lostHalfGuesses(tidy)) { const hit = byName.get(flickrForm(g)); if (hit && hit !== t && hit.count > t.count && (!best || hit.count > best.count)) { best = hit; tidy = g } }
      }
      // shown under the offending spelling itself, so the plan line reads: Replace "MoMA:" with MoMA
      add(t, LOOKALIKE_REASONS.includes(reason) ? 'lookalike' : 'junk', tidy && tidy !== s ? tidy : t.display, reason, 'medium', s)   // lookalikes are a list of their own (3.36 UAT)
      break
    }
  }

  // 5b. Two capitals at the start (#391): a word typed with Shift held a moment too long, "Pearl HArbor". Listed when a normal spelling of the same
  // tag is beside it, or when it is the tag's only spelling and the word is a dictionary word ("HArbor" -> harbor). Found from the spellings on
  // this Mac, with no reading of photos. A tag listed here is left out of Typed more than one way, so one tag is on one list.
  const twoCaps = new Set<string>()
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t)) continue
    const raws = rawsOf(t)
    const slip = raws.find(r => r.split(/\s+/).some(w => TWO_CAPS.test(w)))
    if (!slip) continue
    const normal = raws.find(r => r !== slip && !r.split(/\s+/).some(w => TWO_CAPS.test(w)) && r.toLowerCase() === slip.toLowerCase())
    const fixed = slip.split(/(\s+)/).map(w => (TWO_CAPS.test(w) ? w[0] + w.slice(1).toLowerCase() : w)).join('')
    if (!normal && !slip.split(/\s+/).filter(w => TWO_CAPS.test(w)).every(w => words.has(w.toLowerCase()))) continue
    // The fix is always the corrected word (HArbor -> Harbor), never another spelling of the tag: that could be all lowercase or all capitals (3.35 UAT, Tess D1).
    // Another spelling only makes it more likely the capitals are a slip.
    add(t, 'twocaps', fixed, normal ? 'typed this way on some photos and another way on others' : 'the only way this tag is typed', normal ? 'high' : 'medium', slip)
    twoCaps.add(t.name)
  }

  // 6. Typed more than one way (cosmetic)
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (t.raws.length < 2 || isMachine(t) || twoCaps.has(t.name)) continue
    const lowers = new Set(t.raws.map(r => r.split(/\s+/).filter(Boolean).join(' ').toLowerCase()))
    const kind = lowers.size === 1 ? CASE_ONLY_KIND : 'spacing or punctuation differs'
    add(t, 'spelling', t.display, `${t.raws.length} spellings, ${kind}`, lowers.size === 1 ? 'low' : 'medium')
  }

  // 7. Tag use: generic words, numbers that are not years, camera file names, and tags on a single photo
  const exactGeneric = new Set<string>()
  const startsGeneric: string[] = []
  for (const w of genericWords) {
    const c = cleanTag(w.replace(/\*/g, ''))
    if (!c) continue
    if (w.trim().endsWith('*')) startsGeneric.push(c); else exactGeneric.add(c)
  }
  for (const t of tags) {
    if (++done % 500 === 0) yield
    if (isMachine(t)) continue
    if (t.count === 1) add(t, 'usedonce', '', 'on a single photo', 'low')
    if (exactGeneric.has(t.name) || startsGeneric.some(g => t.name.startsWith(g))) add(t, 'generic', '', 'a word that says nothing about the photo', 'medium')
    if (t.name.length >= sentenceMin) {
      const name = t.name.length < sentenceStrong && looksLikeName(t.display)   // very long ones are pasted text however they are written
      add(t, 'sentence', '', name ? 'Mostly capitalized, so it may be a name or a list of names' : 'Reads like a sentence', name ? 'low' : t.name.length >= sentenceStrong ? 'high' : 'medium')
    }
    if (/^\d+$/.test(t.name) && !/^(?:19|20)\d\d$/.test(t.name)) add(t, 'numbers', '', 'digits only, not a year', 'medium')
    if (isCameraTag(t.name) || rawsOf(t).some(isCameraTag)) add(t, 'filename', '', 'Looks like a camera file name', 'high')
    else if (rawsOf(t).some(isWebAddressTag)) add(t, 'filename', '', 'Looks like a web address', 'high')   // #597
  }

  yield
  // Strongest suspicion first; for stuck-together names the rarest come first (a slip is rarely repeated)
  out.sort((a, b) => order[a.confidence] - order[b.confidence] ||
    (a.category === 'glued' && b.category === 'glued' ? a.count - b.count : b.count - a.count))
  return out
}

// ── State kept between runs ──────────────────────────────────────────────────

interface StateRow { tag_name: string; category: AuditCategory; status: 'plan' | 'fine'; replacement: string | null; display: string | null; photo_count: number | null }

let ready: Database.Database | null = null
function auditDb(): Database.Database {
  const db = getDb()
  if (!db) throw new Error('Database is not open')
  if (ready !== db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tag_audit_state (
        tag_name TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL,
        replacement TEXT,
        display TEXT,
        photo_count INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (tag_name, category)
      );
    `)
    db.prepare("DELETE FROM tag_audit_state WHERE status = 'fixed'").run()   // "fixed" is not a state any more (#220): those rows were finished plan items
    oddTable(db)
    ready = db
  }
  return db
}

// "This one is fine" covers the accent twin of the tag too (Kanto and Kantō), on the same check: marking one answers for both, whenever the twin
// turns up. Nothing extra is saved for the twin, so undoing the mark brings both back. A suggestion of a tag to add is about that spelling only.
const twinKey = (category: string, tag: string): string => `${category}|${foldLatinAccents(tag).toLowerCase()}`   // also a capital accent Flickr keeps (Écolemilitaire, #403)
const sharesFine = (category: AuditCategory): boolean => category !== 'missing' && category !== 'placetag'
// Singular and plural (#195): a fine mark is for the pair, so if the counts flip and the other form is flagged, it is covered too
export const pairKey = (tag: string, replacement: string): string => [tag, cleanTag(replacement)].sort().join('|')
// Names you usually write another way (#691) marks its pair the same way: if the counts flip, the other form is covered too (Clara)
const PAIR_FINE: ReadonlySet<AuditCategory> = new Set<AuditCategory>(['plural', 'variant'])

// Checks whose answer depends on a rule or a list you can edit (or on other tags), so a plan item for one drops off the plan only when the tag itself is gone
export const RULE_DEPENDENT: ReadonlySet<AuditCategory> = new Set<AuditCategory>(['glued', 'runon', 'plural', 'variant', 'possessive', 'generic', 'sentence', 'several'])

let cache: { builtFor: number; words: string; computedAt: number; findings: Finding[]; raws: Map<string, string[]>; missingIds: Map<string, string[]>; missingSuggestions: number; placeIds: Map<string, string[]>; brokenIds: Map<string, string[]>; variantIds: Map<string, string[]> } | null = null

function loadTagRecords(db: Database.Database): TagRecord[] {
  const byId = new Map<number, TagRecord>()
  for (const r of db.prepare('SELECT id, name, display, photo_count FROM tag_names WHERE photo_count > 0').all() as { id: number; name: string; display: string | null; photo_count: number }[]) {
    byId.set(r.id, { id: r.id, name: r.name, display: r.display ?? r.name, count: r.photo_count, raws: [] })
  }
  for (const r of db.prepare('SELECT tag_id, raw FROM tag_raw').iterate() as IterableIterator<{ tag_id: number; raw: string }>) {
    byId.get(r.tag_id)?.raws.push(r.raw)
  }
  return [...byId.values()]
}

function indexStamp(db: Database.Database): number | null {
  const at = checkTime(db, 'last_scan_at')
  return at ? Number(at) : null
}
/** A tag's number, looked up by its name each time: the number of a tag that has gone can be given to a new one (Vera, 3.43 W6). */
const tagNumber = (db: Database.Database, tag: string): number | undefined => (db.prepare('SELECT id FROM tag_names WHERE name = ?').get(tag) as { id: number } | undefined)?.id

// Runs the detection when the tag list has changed since the last run, then applies the user's marks.
// The tag-by-tag findings depend only on the tag list and the generic words; the missing-tag findings also depend on albums, titles and
// their own numbers. They are kept apart so changing one number does not rerun every check.
interface Base { stamp: number; words: string; drafts: Draft[]; records: TagRecord[]; variantIds: Map<string, string[]> }
let baseCache: Base | null = null
// Names broken into pieces (#690) takes most of a second on a big library, so it is worked out a little at a time after each update, never while a screen
// waits, and kept with the library for the next start. Until the new answer is in, the list shows the one from before the update.
/** The rule of Plain tags missing an accented spelling: raise it when the rule changes, so rows that leave the list then aren't taken for fixes (#761, #770). */
const ACCENT_RULE = 2
/** At least one word of the tag has to be typed with accents this many times as often as without. Below it, twice as many suggestions are wrong (Dana, 3.45). */
const ACCENT_TIMES = 3
/** Each plain spelling that also has an accented tag with the same letters, and how that one is typed. */
export const accentedSpellings = (tags: readonly { name: string; display: string }[]): Map<string, string> => new Map(tags.map(t => [foldLatinAccents(t.name), t] as const).filter(([plain, t]) => plain !== t.name).map(([plain, t]) => [plain, t.display]))
export const BROKEN_RULE = 4   // raise when the rule changes, so a saved answer is worked out again
let broken: { stamp: number; result: BrokenResult } | null = null
let brokenJob: { stamp: number; stop: boolean; failed?: boolean } | null = null
const brokenOff = (): boolean => ruleState(loadSettings().cleanupRules, 'tags:broken') === 'off'
export function brokenNames(db: Database.Database, stamp: number): { stamp: number; result: BrokenResult } | null {
  if (brokenOff()) return null
  if (!broken) {
    try {
      const saved = JSON.parse((db.prepare("SELECT value FROM tag_index_meta WHERE key = 'broken_names'").get() as { value: string } | undefined)?.value ?? 'null') as { rule: number; stamp: number; result: BrokenResult } | null
      if (saved && saved.rule === BROKEN_RULE) broken = { stamp: saved.stamp, result: saved.result }
    } catch { /* worked out again */ }
  }
  if (broken?.stamp !== stamp && brokenJob?.stamp !== stamp) {
    if (brokenJob) brokenJob.stop = true
    const job: { stamp: number; stop: boolean; failed?: boolean } = { stamp, stop: false }
    brokenJob = job
    void brokenNamesSlowly(db, () => job.stop || db !== getDb()).then(result => {
      if (!result || job.stop || db !== getDb()) return
      keepBroken(db, stamp, result)
      countWindow()?.webContents.send('audit:spelling')   // the tag lists are read again
    }).catch(err => { job.failed = true; logError('Names broken into pieces', err) })   // the job stays, so a failure is not tried again until the next update
  }
  return broken
}
function keepBroken(db: Database.Database, stamp: number, result: BrokenResult): void {
  if (brokenJob) brokenJob.stop = true
  broken = { stamp, result }
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('broken_names', ?)").run(JSON.stringify({ rule: BROKEN_RULE, stamp, result }))
  brokenJob = null
}
const brokenPending = (): boolean => !!brokenJob && !brokenJob.failed && !broken && !brokenOff()
onDatabaseChange(() => { if (brokenJob) brokenJob.stop = true; broken = null; brokenJob = null })

let missingCache: { stamp: number; key: string; result: MissingResult } | null = null
let placeCache: { stamp: number; key: string; result: PlaceResult } | null = null
onDatabaseChange(() => { cache = null; baseCache = null; missingCache = null; placeCache = null })   // another account's data is never answered from these

// A tag with a word Misspelled title has flagged in your titles (and you haven't accepted) is a Possible typo too, with the same fix (#483): the title
// check compares words, so it finds a slip the tag check, which compares whole tags, can miss ("Cemeterio São Paulo"). Marking it fine accepts the word in titles too.
export function titleTypoTags(records: { name: string; display: string; count: number; raws: string[] }[], drafts: { category: AuditCategory; tag: string }[], words: { key: string; word: string; suggestion: string; photos: number; used: number; inTags?: { word: string; photos: number }[]; fromTags?: { photos: number; titleWord: string; titleUsed: number } }[]): Draft[] {
  if (words.length === 0) return []
  const byKey = new Map(words.map(w => [w.key, w]))
  const already = new Set(drafts.filter(d => d.category === 'typo').map(d => d.tag))
  const out: Draft[] = []
  for (const r of records) {
    if (already.has(r.name) || r.name.includes(':')) continue
    const hit = titleWords(r.display).map(wordKey).map(k => byKey.get(k)).find(Boolean)
    if (!hit) continue
    const n = (x: number): string => x.toLocaleString('en-US')
    const ph = (x: number): string => `${n(x)} photo${x === 1 ? '' : 's'}`
    out.push({ category: 'typo', tag: r.name, display: r.display, count: r.count, confidence: 'medium', replacement: respelled(r.display, new Map([[hit.key, hit.suggestion]])),
      evidence: `${hit.word} is flagged in your titles too: it is in the titles of ${ph(hit.photos)}, and ${hit.fromTags ? `your tags use ${hit.suggestion} on ${ph(hit.fromTags.photos)} (${hit.fromTags.titleWord} is in ${n(hit.fromTags.titleUsed)} titles)` : `${hit.suggestion} in ${n(hit.used)}`}${hit.inTags?.length ? `. Your tags also use ${hit.inTags.map(t => `${t.word} (${ph(t.photos)})`).join(' and ')}` : ''}`, spellings: (r.raws.length ? r.raws : [r.display]).slice(0, 6), fromTitles: hit.key })
  }
  return out
}

// Several tags in one (#496): one tag holding a list of your own tags, typed or pasted without being split ("streetart graffiti brooklyn"), or two of
// your tags joined by a comma ("Ecole Militaire,École Militaire"). A list is told from a long name by its words being tags you use on their own and
// usually together on the same photos, by having no joining words (of, the, &) and no two neighboring words that are already one of your tags (park
// avenue, dog run), and by being mostly lowercase or repeating a word. A comma counts only between two spellings of one tag, or between tags you use
// together on their own (not "John F. Kennedy, Jr."). Tried on the owner's library: 3 joined by commas, about 20 lists. The fix splits it into those tags.
const SEVERAL_MAX_PHOTOS = 3, SEVERAL_COMMA_MAX = 12, SEVERAL_WORD_PHOTOS = 10, SEVERAL_TOGETHER = 5, SEVERAL_SHARE = 0.6
const JOINING_WORDS = new Set(['of', 'the', 'at', 'and', '&', 'de', 'la', 'le', 'des', 'du', 'in', 'on', 'a', 'an', 'for', 'to', 'y', 'e', 'di', 'da', 'van', 'von', 'el'])
export function detectSeveral(db: Database.Database, records: TagRecord[]): Draft[] {
  const byName = new Map(records.map(r => [r.name, r]))
  const count = (name: string): number => byName.get(name)?.count ?? 0
  const read = db.prepare('SELECT photo_id FROM tag_photo WHERE tag_id = ?')
  const photos = new Map<number, Set<string>>()
  const photosOf = (id: number): Set<string> => { let p = photos.get(id); if (!p) { p = new Set((read.all(id) as { photo_id: string }[]).map(r => r.photo_id)); photos.set(id, p) } return p }
  const together = (a: TagRecord, b: TagRecord): boolean => {
    const [small, big] = [photosOf(a.id), photosOf(b.id)].sort((x, y) => x.size - y.size)
    let n = 0
    for (const p of small) if (big.has(p) && ++n >= SEVERAL_TOGETHER) return true
    return false
  }
  const shareTogether = (tags: TagRecord[]): number => {
    let pairs = 0, with_ = 0
    for (let i = 0; i < tags.length; i++) for (let j = i + 1; j < tags.length; j++) { pairs++; if (together(tags[i], tags[j])) with_++ }
    return pairs ? with_ / pairs : 0
  }
  const out: Draft[] = []
  for (const r of records) {
    if (isMachine(r) || r.count > SEVERAL_COMMA_MAX) continue
    // Joined by commas: two spellings of one tag, or tags you use together on their own
    const withComma = rawsOf(r).find(x => x.includes(','))
    if (withComma) {
      const parts = withComma.split(',').map(p => p.trim()).filter(Boolean)
      const tags = parts.map(p => byName.get(cleanTag(p)))
      if (parts.length >= 2 && tags.every(t => t && t.name !== r.name)) {
        const known = tags as TagRecord[]
        const sameTag = new Set(known.map(t => foldLatinAccents(t.name).toLowerCase())).size === 1
        if (sameTag || (known.every(t => t.name.length >= 3 && t.count >= SEVERAL_WORD_PHOTOS) && shareTogether(known) === 1)) {
          out.push({ category: 'several', tag: r.name, display: r.display, count: r.count, confidence: sameTag ? 'high' : 'medium', replacement: parts.join(', '),
            evidence: sameTag ? `${parts.length} spellings of one tag, joined by a comma` : `${parts.length} of your tags joined by a comma`, spellings: rawsOf(r).slice(0, 6) })
          continue
        }
      }
    }
    if (r.count > SEVERAL_MAX_PHOTOS) continue
    const words = r.display.split(/\s+/).filter(Boolean)
    if (words.length < 3) continue
    const cleaned = words.map(cleanTag).filter(Boolean)
    const distinct = [...new Set(cleaned)]
    const known = distinct.map(w => byName.get(w)).filter((t): t is TagRecord => !!t && t.count >= SEVERAL_WORD_PHOTOS && t.name.length >= 3)
    if (known.length < 3 || known.length / distinct.length < SEVERAL_SHARE) continue
    const meaningful = cleaned.filter(w => !JOINING_WORDS.has(w))
    const repeated = new Set(meaningful).size < meaningful.length
    if (!repeated) {
      const lower = words.filter(w => /^\p{Ll}/u.test(w)).length >= words.length / 2
      if (!lower || looksLikeName(r.display)) continue
      if (words.some(w => JOINING_WORDS.has(w.toLowerCase()))) continue                        // "model of the statue": a name
      if (cleaned.some((w, i) => i > 0 && count(cleaned[i - 1] + w) >= 2)) continue            // "park avenue …": already one of your tags
    }
    if (shareTogether(known) < SEVERAL_SHARE) continue
    const seen = new Set<string>()
    const split = words.filter(w => { const k = cleanTag(w); if (!k || seen.has(k)) return false; seen.add(k); return true }).map(w => byName.get(cleanTag(w))?.display ?? w)
    out.push({ category: 'several', tag: r.name, display: r.display, count: r.count, confidence: repeated || known.length === seen.size ? 'high' : 'medium', replacement: split.join(', '),
      evidence: `${known.length} of its words are tags you use on their own, usually together${repeated ? ', and a word is repeated' : ''}`, spellings: rawsOf(r).slice(0, 6) })
  }
  return out
}

// A rare tag on photos that all carry the tag it looks like a slip for (Yebisu, on a photo also tagged Ebisu) was typed on purpose, as a second spelling:
// changing it would only take it off. Possible typos leaves it out (3.30 testing).
export function dropBothTagged<D extends { category: AuditCategory; tag: string; twin?: string }>(db: Database.Database, drafts: D[], records: { id: number; name: string }[]): D[] {
  const idOf = new Map(records.map(r => [r.name, r.id]))
  const lacking = db.prepare('SELECT COUNT(*) AS n FROM tag_photo a WHERE a.tag_id = ? AND NOT EXISTS (SELECT 1 FROM tag_photo b WHERE b.photo_id = a.photo_id AND b.tag_id = ?)')
  return drafts.filter(d => {
    if (d.category !== 'typo' || !d.twin) return true
    const rare = idOf.get(d.tag), twin = idOf.get(d.twin)
    if (rare === undefined || twin === undefined) return true
    return (lacking.get(rare, twin) as { n: number }).n > 0
  })
}

// ── Spelling languages (#406) ────────────────────────────────────────────────
// Possible typos and Tags run together ask the Mac's spell checker about their odd word, in the languages you chose in Tune checks (the same ones
// Misspelled title uses). A typo whose word the Mac knows stays listed, as Less certain, with why: a word in Italian, or a name. A run-together tag
// that is a real word in one of your languages is not listed. The answers are kept for that set of languages; new words are asked in the background,
// and the lists are read again when the answers come.
let spellAnswered = 0
let spellAsking: Promise<void> | null = null
let spellFailedAt = 0
let spellWindow: (() => BrowserWindow | null) | null = null
const SPELL_RETRY_MS = 5 * 60_000

/** A language code as English words: "it" is Italian, "pt_BR" is Brazilian Portuguese. */
export function languageName(code: string): string {
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code.replace('_', '-')) ?? code } catch { return code }
}

/** The spell checker's answers already given for the findings' words; the rest are asked in the background. */
function spellingVerdicts(db: Database.Database, drafts: { word?: string; category: AuditCategory }[]): Map<string, SpellVerdict> {
  const known = new Map<string, SpellVerdict>()
  const words = [...new Set(drafts.filter(d => d.word && (d.category === 'typo' || d.category === 'runon')).map(d => d.word as string))]
  if (words.length === 0) return known
  db.exec('CREATE TABLE IF NOT EXISTS tag_spell_word (word TEXT NOT NULL, langs TEXT NOT NULL, lang TEXT, name INTEGER NOT NULL, PRIMARY KEY (word, langs))')
  const langs = spellKey()
  const get = db.prepare('SELECT lang, name FROM tag_spell_word WHERE word = ? AND langs = ?')
  const pending: string[] = []
  for (const w of words) {
    const r = get.get(w, langs) as { lang: string | null; name: number } | undefined
    if (r) known.set(w, { lang: r.lang, name: !!r.name }); else pending.push(w)
  }
  if (pending.length && !spellAsking && Date.now() - spellFailedAt > SPELL_RETRY_MS) {
    spellAsking = askSpelling(pending).then(answers => {
      const keep = db.prepare('INSERT OR REPLACE INTO tag_spell_word (word, langs, lang, name) VALUES (?, ?, ?, ?)')
      db.transaction(() => { for (const [w, v] of answers) keep.run(w, langs, v.lang, v.name ? 1 : 0) })()
      spellAnswered++
      spellWindow?.()?.webContents.send('audit:spelling')
    }).catch(err => { spellFailedAt = Date.now(); logError('Failed to check tag spelling', err) }).finally(() => { spellAsking = null })
  }
  return known
}

/** The findings with the spell checker's answers applied: a known typo word is Less certain and says why; a known run-together word is left out. */
export function withSpelling<F extends { category: AuditCategory; word?: string; confidence: AuditConfidence; evidence: string }>(findings: F[], known: ReadonlyMap<string, SpellVerdict>): F[] {
  return findings.flatMap(f => {
    const v = f.word ? known.get(f.word) : undefined
    if (!v || !v.lang) return [f]
    if (f.category === 'runon') return v.name ? [f] : []
    if (f.category !== 'typo') return [f]
    const why = v.name ? `${f.word} looks like a name` : `${f.word} is a word in ${languageName(v.lang)}`
    return [{ ...f, confidence: 'low' as AuditConfidence, evidence: f.evidence.includes('less certain, because') ? `${f.evidence}, and ${why}` : `${f.evidence}; less certain, because ${why}` }]
  })
}

/** Saved rows (marked fine, in the plan) of tags now listed under Lookalike characters move there from Odd characters. */
function movedLookalikes(db: Database.Database, states: Map<string, StateRow>, tags: ReadonlySet<string>): void {
  const move = db.prepare("UPDATE tag_audit_state SET category = 'lookalike' WHERE tag_name = ? AND category = 'junk'")
  for (const tag of tags) {
    const s = states.get(`${tag}|junk`)
    if (!s || states.has(`${tag}|lookalike`)) continue
    move.run(tag)
    states.delete(`${tag}|junk`)
    states.set(`${tag}|lookalike`, { ...s, category: 'lookalike' })
  }
}

/** What each kind of answer depends on besides the library itself: when one of these changes, that answer is worked out again. */
function checkKeys(db: Database.Database, albumsStamp: string): { genericWords: string[]; sentenceMin: number; words: string; missing: string; place: string } {
  const set = loadSettings(), genericWords = set.auditGenericWords ?? DEFAULT_GENERIC_WORDS, sentenceMin = sentenceMinSetting()
  return { genericWords, sentenceMin,
    words: `${genericWords.join('\n')}|${sentenceMin}|${JSON.stringify(set.possessiveVenueWords ?? null)}|${set.possessiveVenueShare ?? ''}|a${ACCENT_RULE}`,   // the venue words change the possessive answer (#498)
    // The missing-tag numbers, the album numbers they share (nearby photos, titles) and the album scan all change the missing-tag answer
    missing: `${missingSettings().key}|${albumsStamp}|${JSON.stringify(set.albumFit ?? {})}`,
    place: `${placePrivacy()}|${JSON.stringify(confirmedPlaceTags(db))}` }
}
/** The checks that read only tags and the photos they are on: a new title never changes them. */
function* baseSteps(db: Database.Database, stamp: number, keys: ReturnType<typeof checkKeys>, answeredRunons: ReadonlySet<string>): Steps<Base> {
  const records = loadTagRecords(db)
  yield
  const variants = detectNameVariants(db)
  yield
  // A tag you usually write another way is listed there only, not also under Typed more than one way, so one tag is on one list (#691, Clara)
  const rareForms = new Set(variants.drafts.map(d => d.tag))
  const simple = yield* findingSteps(records, keys.genericWords, answeredRunons, keys.sentenceMin)
  const base = dropBothTagged(db, simple, records).filter(d => !(d.category === 'spelling' && rareForms.has(d.tag)))
  yield
  const several = detectSeveral(db, records)
  yield
  const plurals = yield* pluralSteps(db), possessives = yield* possessiveSteps(db)
  return { stamp, words: keys.words, records, drafts: [...base, ...several, ...plurals, ...variants.drafts, ...possessives], variantIds: variants.photoIds }
}
const runonsAnswered = (db: Database.Database): Set<string> => new Set((db.prepare("SELECT tag_name FROM tag_audit_state WHERE category = 'runon'").pluck().all() as string[]))

/** After an update (#746): every tag check worked out again a little at a time, put in place together. onlyWords: nothing but titles and descriptions
 *  changed since the answers there are, so the ones that don't read titles are kept. Null when the tag lists haven't been asked for yet. */
export function* freshTagChecks(db: Database.Database, times: { last_scan_at: string; albums_scanned_at: string }, onlyWords: boolean): Steps<(() => void) | null> {
  if (!baseCache) return null
  auditDb()
  const stamp = Number(times.last_scan_at), was = indexStamp(db), keys = checkKeys(db, times.albums_scanned_at)
  const base: Base = onlyWords && baseCache.stamp === was && baseCache.words === keys.words ? { ...baseCache, stamp } : yield* baseSteps(db, stamp, keys, runonsAnswered(db))
  const place = onlyWords && placeCache?.stamp === was && placeCache.key === keys.place ? { ...placeCache, stamp } : { stamp, key: keys.place, result: yield* placeSteps(db) }
  const missing = { stamp, key: keys.missing, result: yield* missingSteps(db, place.result.owned) }
  const pieces = brokenOff() ? null : yield* findBrokenNames(db)
  return () => { baseCache = base; placeCache = place; missingCache = missing; if (pieces) keepBroken(db, stamp, pieces) }
}

let firstTime: Promise<void> | null = null
/** The first time the tag lists are asked for since FlickrFetch opened, they are worked out a little at a time as well (3.49): done in one go they held up
 *  every other answer for several seconds, and with them the whole of Health Check. If anything they depend on changes meanwhile, the ordinary way notices. */
export function tagChecksReady(): Promise<void> {
  const db = auditDb(), stamp = indexStamp(db)
  if (baseCache || stamp === null) return Promise.resolve()
  return firstTime ??= (async () => {
    const keys = checkKeys(db, checkTime(db, 'albums_scanned_at'))
    const work = function* (): Steps<() => void> {
      const base = yield* baseSteps(db, stamp, keys, runonsAnswered(db))
      const place = { stamp, key: keys.place, result: yield* placeSteps(db) }
      const missing = { stamp, key: keys.missing, result: yield* missingSteps(db, place.result.owned) }
      return () => { baseCache = base; placeCache = place; missingCache = missing }
    }
    const done = await inSteps(work(), () => getDb() !== db || !!baseCache || indexStamp(db) !== stamp)
    if (done && getDb() === db && !baseCache) done.value()
  })().catch(err => logError('The tag checks could not be worked out in steps', err)).finally(() => { firstTime = null })
}

function currentFindings(db: Database.Database): Finding[] | null {
  const stamp = indexStamp(db)
  if (stamp === null) return null
  const keys = checkKeys(db, checkTime(db, 'albums_scanned_at')), wordsKey = keys.words, missingKey = keys.missing, placeKey = keys.place
  const fromTitles = titleTypoWords(db)
  const pieces = brokenNames(db, stamp)
  const fullKey = `${wordsKey}|${missingKey}|${placeKey}|${pieces?.stamp ?? (brokenPending() ? 'wait' : 'off')}|${spellKey()}|${spellAnswered}|${fromTitles.map(w => w.key).join(',')}`
  if (cache && cache.builtFor === stamp && cache.words === fullKey) return cache.findings
  const states = new Map<string, StateRow>()
  for (const s of db.prepare('SELECT * FROM tag_audit_state').all() as StateRow[]) states.set(`${s.tag_name}|${s.category}`, s)
  if (!baseCache || baseCache.stamp !== stamp || baseCache.words !== wordsKey) baseCache = allAtOnce(baseSteps(db, stamp, keys, new Set([...states.values()].filter(s => s.category === 'runon').map(s => s.tag_name))))
  // Lookalike characters left Odd characters in 3.36: a row marked fine or planned there moves with it (once; the saved row is renamed)
  movedLookalikes(db, states, new Set(baseCache.drafts.filter(d => d.category === 'lookalike').map(d => d.tag)))
  // No country or state tag first: Photos missing a tag leaves the country and state tags it suggests to it (3.35 review of every check)
  if (!placeCache || placeCache.stamp !== stamp || placeCache.key !== placeKey) { placeCache = { stamp, key: placeKey, result: allAtOnce(placeSteps(db)) }; missingCache = null }
  const places = placeCache.result
  if (!missingCache || missingCache.stamp !== stamp || missingCache.key !== missingKey) missingCache = { stamp, key: missingKey, result: allAtOnce(missingSteps(db, places.owned)) }
  const { records, drafts } = baseCache
  const missing = missingCache.result
  const fineTwins = new Set([...states.values()].filter(s => s.status === 'fine' && sharesFine(s.category)).map(s => twinKey(s.category, s.tag_name)))
  const finePairs = new Set([...states.values()].filter(s => s.status === 'fine' && PAIR_FINE.has(s.category)).map(s => `${s.category}|${pairKey(s.tag_name, s.replacement ?? '')}`))
  const pairFine = (d: { category: AuditCategory; tag: string; replacement: string }): boolean => PAIR_FINE.has(d.category) && finePairs.has(`${d.category}|${pairKey(d.tag, d.replacement)}`)
  // A tag Names broken into pieces lists stays out of the two accent lists until it's fixed or marked fine, so their fix doesn't copy a broken tag
  // (Dana, #690). One you planned or marked there already stays there.
  const brokenTags = new Set((pieces?.result.drafts ?? []).filter(d => (d.broken.kind === 'cut' || d.broken.kind === 'wrong') && states.get(`${d.tag}|broken`)?.status !== 'fine').map(d => d.tag.slice(d.broken.kind.length + 1)))
  const listed = drafts.filter(d => !((d.category === 'notwin' || d.category === 'noaccent') && brokenTags.has(d.tag) && !states.has(`${d.tag}|${d.category}`)))
  const findings: Finding[] = withSpelling([...listed, ...titleTypoTags(records, drafts, fromTitles), ...missing.drafts, ...places.drafts, ...(pieces?.result.drafts ?? [])].map(d => {
    const s = states.get(`${d.tag}|${d.category}`)
    return { ...d, status: (s ? s.status : fineTwins.has(twinKey(d.category, d.tag)) || pairFine(d) ? 'fine' : 'open') as AuditStatus, replacement: (d.category === 'pairs' ? '' : s?.replacement) || d.replacement }   // a pair's fix is always its own spelling straightened: one saved by the first 3.36 build may be a squashed name (UAT 3.36)
  }), spellingVerdicts(db, drafts))
  // A plan item whose problem no longer shows up is done, so it drops off the plan (nothing is counted as fixed)
  const live = new Set(findings.map(f => `${f.tag}|${f.category}`))
  const drop = db.prepare('DELETE FROM tag_audit_state WHERE tag_name = ? AND category = ?')
  // These checks depend on rules and on other tags, so they drop off only when the tag itself is gone; a rule that merely stops flagging a tag is not a fix
  const names = new Set(records.map(r => r.name)), accented = accentedSpellings(records)
  const dropped: StateRow[] = []
  for (const s of states.values()) {
    if (s.status !== 'plan' || live.has(`${s.tag_name}|${s.category}`)) continue
    if (s.category === 'broken' && !pieces) continue   // not worked out yet, or switched off: its absence proves nothing
    if (RULE_DEPENDENT.has(s.category) && names.has(s.tag_name)) continue
    if (s.category === 'noaccent' && names.has(s.tag_name) && !accented.has(s.tag_name)) continue   // it isn't done until you have the accented one
    if (PARKED.has(s.category) && plannedUnderOtherNumbers(db, s.tag_name, s.category)) continue   // the numbers (or the place check's privacy choice) changed since it was parked: its absence proves nothing
    drop.run(s.tag_name, s.category)
    dropped.push(s)
  }
  // What a plan item or a tag fixed elsewhere looked like, kept for good so the checks can be calibrated (#322). Never lets a failure here stop the checks.
  try { noteCorrections(db, drafts.map(d => ({ tag: d.tag, category: d.category, display: d.display, suggested: d.replacement, count: d.count })), names, wordsKey, dropped, undefined, accented) } catch (err) { logError('Failed to log corrections', err) }
  cache = { builtFor: stamp, words: fullKey, computedAt: Date.now(), findings, raws: new Map(records.map(r => [r.name, rawsOf(r)])), missingIds: missing.photoIds, missingSuggestions: missing.suggestions, placeIds: places.photoIds, variantIds: baseCache.variantIds, brokenIds: new Map(pieces?.result.photoIds ?? []) }
  return findings
}

// This tag's page on the user's Flickr account (the owner id is read once from the stored sign-in)
function tagUrl(cleanName: string): string {
  return tagPageUrl(ownerNsid() ?? '', cleanName)   // an accented tag goes to Flickr's search instead, where it is found (UAT 3.27)
}

// Flickr's own tag page, signed in, says "no matches" for a tag with a symbol Flickr keeps in it (a garbled "Yaxcabã¡"). It used to send a checklist
// or spreadsheet to the newest photo with the tag (#332); a Flickr search for the tag finds them all (checked 9 Dec: "ãledefrance", 15 public photos),
// the same as the Health Check rows do for accented tags (code review 3.27)
function linkOut(db: Database.Database, tag: string, display: string, page: string): string {
  if (!hasKeptSymbol(display)) return page
  const owner = ownerNsid()
  if (owner) return tagSearchUrl(owner, flickrForm(display))
  // no account to search in: the newest photo with the tag, as before (#332)
  const row = db.prepare('SELECT tp.photo_id AS id FROM tag_photo tp JOIN tag_names n ON n.id = tp.tag_id WHERE n.name = ? ORDER BY CAST(tp.photo_id AS INTEGER) DESC LIMIT 1').get(tag) as { id: string } | undefined
  return row ? `https://www.flickr.com/photo.gne?id=${row.id}` : page
}

// ── Odd characters on a tag that is also typed normally (#338) ───────────────
// Applied as findings are read, not kept in the cache, so counts follow the photos as they are read. `ids` are the photos found with an odd spelling.
interface Narrowed { finding: Finding & { odd?: AuditOdd }; ids: string[]; unread: string[] }
// Two capitals at the start counts the same way (3.37, #613): Flickr folds capitals, so "Pearl HArbor" and "Pearl Harbor" are one tag and its count
// covers both. A row whose two-capital spelling is the only way the tag is typed is exact already, and isn't read (Clara T1).
// One-word tags ending in 's counts too (#636, 3.38): Flickr drops the apostrophe, so "Cliff's" and "Cliffs" are one tag, and about one photo in six of
// the check's count was typed without it (Dana, 19 Dec). Counted, its count, Edit tag and photo list cover only the photos typed with the 's.
export const COUNTED: ReadonlySet<AuditCategory> = new Set(['junk', 'twocaps', 'possessive'])
/** Whether a check's rows count the photos typed its own way (the window passes the check back with an edit; anything else is ignored). */
export const countedCheck = (c: unknown): AuditCategory | undefined => (typeof c === 'string' && COUNTED.has(c as AuditCategory) ? c as AuditCategory : undefined)
const hasTwoCaps = (raw: string): boolean => raw.split(/\s+/).some(w => TWO_CAPS.test(w))
const isOneWordPossessive = (raw: string): boolean => /['’]s$/i.test(raw.trim()) && !/\s/.test(raw.trim())
function spellingsFor(category: AuditCategory, raws: readonly string[]): { odd: string[]; normal: string[] } {
  if (category === 'twocaps') return { odd: raws.filter(hasTwoCaps), normal: raws.filter(r => !hasTwoCaps(r)) }
  if (category === 'possessive') return { odd: raws.filter(isOneWordPossessive), normal: raws.filter(r => !isOneWordPossessive(r)) }
  return splitSpellings(raws)
}
function narrowOdd(db: Database.Database, f: Finding): Narrowed {
  const whole: Narrowed = { finding: f, ids: [], unread: [] }
  if (!COUNTED.has(f.category)) return whole
  const tagId = tagNumber(db, f.tag)
  const { odd, normal } = spellingsFor(f.category, cache?.raws.get(f.tag) ?? [])
  if (tagId === undefined || odd.length === 0 || normal.length === 0) return whole   // every spelling is odd: the tag's count is right
  const { ids, unread } = oddPhotos(db, tagId, odd)
  const tagCount = (f as Narrowed['finding']).odd?.tagCount ?? f.count   // a row can pass through here twice (sorting, then linking)
  const info: AuditOdd = { spellings: odd, tagCount, found: ids.length, unread: unread.length }
  return { finding: { ...f, odd: info, count: unread.length === 0 ? ids.length : tagCount }, ids, unread }
}
/** The photos found with the odd spelling, once all the tag's photos are read; null when the row is about the whole tag, or not yet counted. */
export function oddPhotoIds(tag: string, category?: AuditCategory): string[] | null {
  const db = auditDb()
  // The row's own check: a tag can have both an Odd characters row and a Two capitals row, each with its own photos (3.37 code review)
  const pick = (c: AuditCategory): Finding | undefined => currentFindings(db)?.find(x => x.category === c && x.tag === tag)
  const f = category && COUNTED.has(category) ? pick(category) : pick('junk') ?? pick('twocaps')
  if (!f) return null
  const n = narrowOdd(db, f)
  return n.finding.odd && n.unread.length === 0 ? n.ids : null
}
export const oddSpellingsOf = (tag: string, category?: AuditCategory): string[] => {
  const raws = cache?.raws.get(tag) ?? []
  if (category && COUNTED.has(category)) return spellingsFor(category, raws).odd
  const junk = splitSpellings(raws).odd
  return junk.length ? junk : spellingsFor('twocaps', raws).odd
}
// A counted row links to the newest photo typed that way: Flickr's tag page cannot tell the spellings apart
const photoUrl = (id: string): string => { const owner = ownerNsid(); return owner ? `https://www.flickr.com/photos/${owner}/${id}` : `https://www.flickr.com/photo.gne?id=${id}` }
function linked(db: Database.Database, f: Finding): AuditFinding {
  const n = narrowOdd(db, f)
  if (f.category === 'broken') return { ...n.finding, flickrUrl: '' }   // several tags, so there is no one page for them
  return { ...n.finding, flickrUrl: n.finding.odd && n.unread.length === 0 && n.ids.length > 0 ? photoUrl(n.ids[0]) : tagUrl(f.tag), ...onFlickr(db, f) }
}
// Sent with each row, so a page of 100 doesn't ask 100 questions (Clara, 3.40 M4)
const onFlickr = (db: Database.Database, f: { tag: string; category: AuditCategory; unflagged?: boolean }): { onFlickr?: { ok: boolean; message: string } } => (offersFlickr(f.category) ? { onFlickr: flickrAnswer(db, f.tag) } : {})

/** Which photos a count reads: the counted checks' (Odd characters, Two capitals, One-word 's), or Lookalike characters' (owner, 3.38: Flickr keeps
 *  listing a spelling after the last photo loses it, so reading a Lookalike row's photos clears it when none has the spelling). */
// Each list counts on its own (3.39, #683): Odd characters, Two capitals and One-word 's each have their own count, so a bar only speaks for its list
export const countScope = (v: unknown): CountScope => (v === 'lookalike' || v === 'junk' || v === 'twocaps' || v === 'possessive' ? v : 'counted')
const inScope = (scope: CountScope, category: AuditCategory): boolean => (scope === 'counted' ? COUNTED.has(category) : category === scope)

/** Lookalike rows still shown (open or on the plan) and the photos on their tags not yet read. */
function lookalikeWork(db: Database.Database): { rows: number; ids: string[]; tags: string[] } {
  const ids = new Set<string>(), tags: string[] = []
  for (const f of currentFindings(db) ?? []) {
    if (f.category !== 'lookalike' || f.status === 'fine') continue
    const tagId = tagNumber(db, f.tag)
    const { odd } = splitSpellings(cache?.raws.get(f.tag) ?? [])
    if (tagId === undefined || odd.length === 0) continue
    const { unread, ids: found } = oddPhotos(db, tagId, odd)
    if (unread.length && found.length === 0) { tags.push(f.tag); unread.forEach(i => ids.add(i)) }   // a row with a photo known to carry it is real: nothing to check
  }
  return { rows: tags.length, ids: [...ids], tags }
}

// Rows still to be counted (open or on the plan), and the photos that reading them would take
function oddWork(scope: CountScope = 'counted'): { rows: number; ids: string[] } {
  const db = auditDb()
  if (scope === 'lookalike') return lookalikeWork(db)
  const waiting: string[][] = []
  for (const f of currentFindings(db) ?? []) {
    if (!COUNTED.has(f.category) || !inScope(scope, f.category) || f.status === 'fine') continue
    const { unread } = narrowOdd(db, f)
    if (unread.length) waiting.push(unread)
  }
  waiting.sort((a, b) => a.length - b.length)   // the rows with the fewest photos to read first, so most rows are right soonest (#704)
  return { rows: waiting.length, ids: [...new Set(waiting.flat())] }
}

// Counting runs by itself after every library update, one list after another (#704, owner, 3.40). What may hold it is registered by the part of the app that
// needs Flickr first (a tag edit, a download); a library update holds it too.
const holds: (() => HoldReason)[] = [() => (scanRunning() ? 'update' : '')]
export function holdCounting(why: () => HoldReason): void { holds.push(why) }
holdCounting(() => (requestLog.backgroundShouldWait() ? 'limit' : ''))
/** Signing out: no photo is read with the account being left (Vera, 3.40 H3). */
export const stopCounting = (): void => counter.reset()
let countWindow: () => BrowserWindow | null = () => null
const workOf = (scope: CountScope): { rows: number; ids: string[] } => { try { return oddWork(scope) } catch { return { rows: 0, ids: [] } } }   // no library list yet
interface CountSnapshot { tags: string[]; rows: ReturnType<typeof uncountedOddRows> }
const counter = new AutoCounter({
  work: scope => ruleState(loadSettings().cleanupRules, `tags:${scope}`) === 'off' ? [] : workOf(scope).ids,   // a list you switched off isn't worth Flickr's time
  read: (ids, opts) => readSpellings(auditDb(), ids, {
    ...opts, paceMs: COUNT_PACE_MS,
    read: async photoId => {
      const token = loadToken()
      if (!token) throw new Error('Signed out')
      const data = await flickrCall(token, 'flickr.photos.getInfo', { photo_id: photoId })
      return ((data.photo as { tags?: { tag?: { raw?: string }[] } } | undefined)?.tags?.tag ?? []).map(t => String(t.raw ?? '')).filter(Boolean)
    }
  }),
  // The rows a count is for, to say afterward which turned out to have nothing to fix (3.26)
  before: (scope): CountSnapshot => { const db = auditDb(); return { tags: scope === 'lookalike' ? lookalikeWork(db).tags : [], rows: uncountedOddRows(db).filter(r => inScope(scope, r.category)) } },
  note: (scope: ListScope, was) => {
    const db = auditDb(), { tags, rows } = was as CountSnapshot
    try {
      if (scope === 'lookalike') {
        const all = currentFindings(db) ?? []
        const cleared = tags.filter(tag => { const f = all.find(x => x.category === 'lookalike' && x.tag === tag); return !f || lookalikeGone(db, f) }).length
        return lookalikeClearedNote(cleared, tags.length - cleared)
      }
      const left = rows.filter(r => leftNothing(db, r.tag, r.category))
      return nothingLeftNote(left.map(r => r.spelling), rows.length - left.length)
    } catch (err) { logError('Odd spellings note', err); return '' }   // never turns a finished count into a failed one
  },
  signedIn: () => !!loadToken(),
  holdReason: () => { for (const h of holds) { const why = h(); if (why) return why } return '' },
  changed: () => { countWindow()?.webContents.send('audit:oddProgress', { running: counter.running }) },
  failed: err => logError('Counting odd spellings stopped', err),
  sleep: ms => new Promise(r => setTimeout(r, ms))
})
onDatabaseChange(() => counter.reset())

export function oddStatus(scope: CountScope = 'counted'): OddCountStatus {
  const first = counter.status(scope, null)
  if (first.running) return first   // not worked out again for every photo read
  const { rows, ids } = workOf(scope)
  return counter.status(scope, { rows, toRead: ids.length })
}

/** Odd characters rows still open and not fully counted, with the odd spelling each is about ('girl) */
function uncountedOddRows(db: Database.Database): { tag: string; spelling: string; category: AuditCategory }[] {
  return (currentFindings(db) ?? []).filter(f => COUNTED.has(f.category) && f.status === 'open')
    .map(f => narrowOdd(db, f)).filter(n => n.finding.odd && n.unread.length > 0)
    .map(n => ({ tag: n.finding.tag, spelling: n.finding.odd!.spellings[0] ?? n.finding.display, category: n.finding.category }))
}
/** Counted, and no photo carries the odd spelling: the row leaves the list by itself */
function leftNothing(db: Database.Database, tag: string, category?: AuditCategory): boolean {
  const f = (currentFindings(db) ?? []).find(x => (category ? x.category === category : COUNTED.has(x.category)) && x.tag === tag)
  if (!f) return false
  const n = narrowOdd(db, f)
  return !!n.finding.odd && n.unread.length === 0 && n.ids.length === 0
}
/** What a Lookalike check says when it's done. */
export function lookalikeClearedNote(cleared: number, kept = 0): string {
  if (cleared === 0) return ''   // counted by itself, so there is nothing to report (#704)
  const gone = `Counted. ${cleared.toLocaleString('en-US')} row${cleared === 1 ? ' was for a spelling' : 's were for spellings'} no photo uses anymore, so ${cleared === 1 ? 'it was' : 'they were'} removed.`
  return kept > 0 ? `${gone} The other ${kept.toLocaleString('en-US')} still ${kept === 1 ? 'has photos' : 'have photos'} with ${kept === 1 ? 'its' : 'their'} spelling. Press Edit in FlickrFetch… to fix ${kept === 1 ? 'it' : 'them'}.` : gone
}
/** Why rows disappeared after counting (Wally, 8 Dec: "running count odd spellings made it go away. i dont understand what just happened") */
// Says how many rows left and how many are still to fix, with an example (3.39 UAT: "Counted. No photo has Church” anymore…" was hard to follow)
export function nothingLeftNote(spellings: readonly string[], kept = 0): string {
  if (spellings.length === 0) return ''
  const n = spellings.length
  const gone = n === 1
    ? `Counted. 1 row was for a spelling no photo uses anymore (the spelling ${spellings[0]}), so it was removed.`
    : `Counted. ${n.toLocaleString('en-US')} rows were for spellings no photo uses anymore (like the spelling ${spellings[0]}), so they were removed.`
  return kept > 0 ? `${gone} The other ${kept.toLocaleString('en-US')} still ${kept === 1 ? 'has photos' : 'have photos'} to fix.` : gone
}

/** A Lookalike row whose odd spelling no photo on the tag carries, by the spellings read photo by photo (by a count or a tag edit). Unread photos keep the row. */
function lookalikeGone(db: Database.Database, f: Finding): boolean {
  const tagId = tagNumber(db, f.tag)
  const { odd } = splitSpellings(cache?.raws.get(f.tag) ?? [])
  if (tagId === undefined || odd.length === 0) return false
  const { ids, unread } = oddPhotos(db, tagId, odd)
  return unread.length === 0 && ids.length === 0
}

// Counted, and no photo is typed the odd way: nothing is left to fix, so the row leaves Open and the plan by itself (Flickr can go on listing a
// spelling none of your photos carry). Marked fine keeps it, as your record. It comes back if a photo on the tag is new or changed, until that one is read.
function shownFindings(db: Database.Database): Finding[] | null {
  const all = currentFindings(db)
  if (!all) return null
  const done: Finding[] = []
  const settled = settledSpellings(db)
  const shown = all.filter(f => {
    if (f.status === 'fine') return true
    // Put right on Flickr's page: the spellings stay listed on Flickr with no photo left on them, so the row goes until a new one turns up (#660, Clara M6)
    const put = f.category === 'spelling' ? settled.get(f.tag) : undefined
    if (put && (cache?.raws.get(f.tag) ?? f.spellings).every(r => put.has(r))) { if (f.status === 'plan') done.push(f); return false }
    if (f.category === 'lookalike') return !lookalikeGone(db, f)   // Flickr keeps a spelling listed after the last photo loses it (flickr-quirks 11b, Dana 3.38)
    if (!COUNTED.has(f.category)) return true   // Odd characters, Two capitals and One-word 's alike: a counted spelling no photo has leaves (3.39: Vice PResident stayed)
    const n = narrowOdd(db, f)
    if (!n.finding.odd || n.unread.length > 0 || n.ids.length > 0) return true
    if (f.status === 'plan') done.push(f)
    return false
  })
  if (done.length && !checksHeld(db)) {   // never from lists an update has already overtaken (Vera, 3.43 W6)
    const parked = db.prepare("SELECT * FROM tag_audit_state WHERE tag_name = ? AND category = ? AND status = 'plan'")
    const forget = db.prepare('DELETE FROM tag_audit_state WHERE tag_name = ? AND category = ?')
    const rows = done.flatMap(f => parked.all(f.tag, f.category) as StateRow[])
    for (const f of done) { forget.run(f.tag, f.category); f.status = 'open' }
    try { noteDonePlan(db, rows) } catch (err) { logError('Failed to log corrections', err) }
  }
  return shown.concat(unfoundPlanned(db, all))
}

// What you parked that its check no longer finds (a rule or another tag changed, so nothing says it was fixed): listed under In plan, and said so
function unfoundPlanned(db: Database.Database, found: Finding[]): Finding[] {
  const have = new Set(found.map(f => `${f.tag}|${f.category}`))
  return (db.prepare("SELECT * FROM tag_audit_state WHERE status = 'plan'").all() as StateRow[]).filter(s => !have.has(`${s.tag_name}|${s.category}`)).map(s => ({
    category: s.category, tag: s.tag_name, display: s.display ?? s.tag_name, count: s.photo_count ?? 0, confidence: 'low' as AuditConfidence,
    replacement: s.replacement ?? '', evidence: '', spellings: [], status: 'plan' as AuditStatus, unflagged: true
  }))
}

export function auditSummary(): AuditSummary {
  const db = auditDb()
  const findings = shownFindings(db)
  if (!findings) return { computedAt: 0, hasIndex: false, rows: [] }
  const rows = AUDIT_CATEGORIES.map(category => {
    const mine = findings.filter(f => f.category === category)
    return {
      category,
      open: mine.filter(f => f.status === 'open' && !isCapsOnly(f)).length,   // capitals-only spellings are shown only when asked for (3.35 review)
      plan: mine.filter(f => f.status === 'plan').length,
      fine: mine.filter(f => f.status === 'fine').length
    }
  })
  return { computedAt: cache?.computedAt ?? 0, hasIndex: true, rows, ...(brokenPending() ? { pending: ['broken' as AuditCategory] } : {}) }
}

// Every finding in one list (a type and status, plus any filter text)
/** Puts a list in the chosen order. Suggested keeps the order the detection gave (strongest suspicion first); the others reorder the whole list,
 *  so paging and the export follow it too. Ties fall back to A to Z. Least sure first turns the suggested order over by how sure each row is. */
const lettersOf = (f: { display: string; tag?: string }): number => (f.tag ?? f.display.replace(/[^\p{L}\p{N}]/gu, '')).length
export function sortFindings<T extends { display: string; count: number; confidence: AuditConfidence; tag?: string }>(rows: T[], sort?: AuditSort): T[] {
  if (sort === 'unsure') return [...rows].sort((a, b) => order[b.confidence] - order[a.confidence])   // stable: each group stays in the suggested order
  if (!sort || sort === 'suggested') return rows
  const byName = (a: T, b: T): number => a.display.localeCompare(b.display, undefined, { sensitivity: 'base' })
  if (sort === 'longest') return [...rows].sort((a, b) => lettersOf(b) - lettersOf(a) || byName(a, b))   // Sentence tags (#403)
  return [...rows].sort(sort === 'most' ? (a, b) => b.count - a.count || byName(a, b)
    : sort === 'fewest' ? (a, b) => a.count - b.count || byName(a, b)
    : sort === 'alphaDesc' ? (a, b) => byName(b, a) : byName)
}

function matchingRows(q: AuditExportQuery): Finding[] {
  const db = auditDb()
  const findings = shownFindings(db) ?? []
  const needle = searchFold((q.search ?? '').trim())   // d'orsay finds Musée d’Orsay (3.36)
  const match = (f: { display: string; replacement: string; evidence?: string }): boolean =>
    !needle || searchFold(f.display).includes(needle) || searchFold(f.replacement).includes(needle) || searchFold(f.evidence ?? '').includes(needle)
  let rows: Finding[]
  rows = findings.filter(f => f.category === q.category && f.status === q.status && match(f))
  if (q.reason && (q.category === 'junk' || q.category === 'lookalike' || q.category === 'broken')) rows = rows.filter(f => reasonMatches(f.evidence, q.reason!))   // Odd characters, one kind of problem or one group of kinds (#455)
  if (q.category === 'spelling' && q.reason !== 'all') rows = rows.filter(f => isCapsOnly(f) === (q.reason === 'caps'))   // Typed more than one way: capitals-only rows only when asked for (3.35 review)
  const sorted = sortFindings(rows.map(f => narrowOdd(db, f).finding), q.sort)
  // Names broken into pieces: Also broken on filters to one name, so the row that is that name comes before rows that only contain it (Tess, 3.40)
  return needle && q.category === 'broken' ? [...sorted.filter(f => searchFold(f.display) === needle), ...sorted.filter(f => searchFold(f.display) !== needle)] : sorted
}

// Every check can be On, Optional or Off (Tune checks), including the cosmetic spelling check, which is Optional by default
const DASHBOARD_CATEGORIES: AuditCategory[] = ['notwin', 'noaccent', 'typo', 'glued', 'several', 'junk', 'pairs', 'lookalike', 'runon', 'broken', 'sentence', 'spelling', 'twocaps', 'plural', 'variant', 'possessive', 'missing', 'placetag', 'generic', 'numbers', 'filename', 'usedonce']

// The numbers behind the dashboard: how many tags and photos are affected, and how the work is going
export const auditOverview = (): AuditOverview => allAtOnce(overviewSteps())
let counting: Promise<AuditOverview> | null = null, nextCount: Promise<AuditOverview> | null = null
/** The same, a little at a time. One at once: the counting goes through temporary tables. Asked while one is going, a new one starts after it: something
 *  may have been marked, or the lists brought up to date, since that one began. */
export function overviewSlowly(): Promise<AuditOverview> {
  if (counting) return nextCount ??= counting.catch(() => undefined).then(() => { nextCount = null; return overviewSlowly() })
  const db = getDb()
  return counting = inSteps(overviewSteps(), () => getDb() !== db).then(r => r?.value ?? auditOverview()).finally(() => { counting = null })
}
function* overviewSteps(): Steps<AuditOverview> {
  const db = auditDb()
  const listed = shownFindings(db)
  const findings = listed?.filter(f => !f.unflagged)
  const empty: AuditOverview = { hasIndex: false, totalTags: 0, totalPhotos: 0, flaggedTags: 0, flaggedPhotos: 0, optionalTags: 0, optionalPhotos: 0, plan: 0, fine: 0, byType: [] }
  if (!findings) return empty
  const totalTags = (db.prepare('SELECT COUNT(*) AS n FROM tag_names WHERE photo_count > 0').get() as { n: number }).n
  const totalPhotos = (db.prepare('SELECT COUNT(*) AS n FROM tag_indexed_photo').get() as { n: number }).n
  const ids = new Map((db.prepare('SELECT name, id FROM tag_names').raw().all() as [string, number][]))
  // How many different photos these findings cover: every photo on the tag, or for an oddly typed tag that has been counted, only the photos typed
  // that way (#338). The ids go through temporary tables instead of a huge IN (...) list, which would hit SQLite's limit in a very large library.
  db.exec('CREATE TEMP TABLE IF NOT EXISTS audit_pick (tag_id INTEGER PRIMARY KEY); CREATE TEMP TABLE IF NOT EXISTS audit_set (photo_id TEXT PRIMARY KEY); CREATE TEMP TABLE IF NOT EXISTS audit_except (photo_id TEXT PRIMARY KEY)')
  const fillPick = db.prepare('INSERT OR IGNORE INTO audit_pick (tag_id) VALUES (?)')
  const fill = (table: 'audit_set' | 'audit_except', mine: Finding[]): void => {
    db.exec(`DELETE FROM audit_pick; DELETE FROM ${table}`)
    const putPhoto = db.prepare(`INSERT OR IGNORE INTO ${table} (photo_id) VALUES (?)`)
    db.transaction(() => {
      for (const f of mine) {
        const n = narrowOdd(db, f)
        if (n.finding.odd && n.unread.length === 0) { for (const i of n.ids) putPhoto.run(i); continue }
        if (f.category === 'broken') { for (const i of cache?.brokenIds.get(f.tag) ?? []) putPhoto.run(i); continue }   // only the row's own photos (#690)
        const id = ids.get(f.tag); if (id !== undefined) fillPick.run(id)
      }
    })()
    db.exec(`INSERT OR IGNORE INTO ${table} (photo_id) SELECT tp.photo_id FROM tag_photo tp JOIN audit_pick k ON k.tag_id = tp.tag_id`)
  }
  const photosFor = (mine: Finding[]): number => {
    fill('audit_set', mine)
    return (db.prepare('SELECT COUNT(*) AS n FROM audit_set').get() as { n: number }).n
  }
  // Photos covered by `mine` and not by `except`: a photo with an Issue tag and a Warning tag is counted once, under the Issue
  const photosOnlyFor = (mine: Finding[], except: Finding[]): number => {
    fill('audit_except', except)
    fill('audit_set', mine)
    return (db.prepare('SELECT COUNT(*) AS n FROM audit_set WHERE photo_id NOT IN (SELECT photo_id FROM audit_except)').get() as { n: number }).n
  }
  // Photos missing a tag count the photos that lack it, not the photos that carry it, so they are counted apart from the tag problems
  const photosMissing = (tagNames: string[]): number => new Set(tagNames.flatMap(n => cache?.missingIds.get(n) ?? [])).size
  // Checks that are Off are left out; Optional ones are shown but do not count towards the headline
  const cleanupRules = loadSettings().cleanupRules
  const stateOf = (c: AuditCategory): 'off' | 'optional' | 'on' => ruleState(cleanupRules, `tags:${c}`)
  const shown = DASHBOARD_CATEGORIES.filter(c => stateOf(c) !== 'off')
  const live = findings.filter(f => shown.includes(f.category) && (f.status === 'open' || f.status === 'plan') && !isCapsOnly(f))   // capitals-only spellings aren't counted (3.35 review)
  const liveOn = live.filter(f => stateOf(f.category) === 'on')
  // Marked fine counts what that list shows (#341), not every mark ever saved: a mark on a tag the check no longer finds is left out.
  // In plan counts the planned rows the check still finds, the same rows its photo count covers (#638: "5 tags on 3 photos" counted two No longer
  // flagged rows in the tags but not the photos). No longer flagged rows show in the plan's Done group instead.
  const listCount = (category: AuditCategory, status: 'plan' | 'fine'): number => (status === 'plan' ? live : listed ?? []).filter(f => f.category === category && f.status === status).length
  const byType: AuditOverview['byType'] = []
  for (const category of shown) {
    yield
    const mine = live.filter(f => f.category === category)
    byType.push({
      category,
      state: stateOf(category) as 'optional' | 'on',
      open: mine.filter(f => f.status === 'open').length,
      plan: listCount(category, 'plan'),
      fine: listCount(category, 'fine'),
      photos: category === 'spelling' ? 0 : category === 'missing' ? photosMissing([...new Set(mine.map(f => f.tag))]) : category === 'placetag' ? new Set(mine.flatMap(f => cache?.placeIds.get(f.tag) ?? [])).size : photosFor(mine)
    })
  }
  yield
  // Suggestions of a tag to add are not tag problems, so they stay out of the headline counts of tags and photos with problems
  // Counted apart from tag problems: suggestions of a tag to add, and Typed more than one way, which can't know which photos have the odd spelling
  // without reading them, so it is counted in tags only (one odd spelling on a tag used 3,000 times marked all 3,000; 3.35 review)
  const isGap = (c: AuditCategory): boolean => c === 'missing' || c === 'placetag' || c === 'spelling'
  const flaggedOn = liveOn.filter(f => !isGap(f.category))
  const flagged = new Set(flaggedOn.map(f => f.tag))
  const optional = live.filter(f => !isGap(f.category) && stateOf(f.category) === 'optional' && !flagged.has(f.tag))
  return {
    hasIndex: true,
    totalTags, totalPhotos,
    flaggedTags: flagged.size,
    flaggedPhotos: photosFor(flaggedOn),
    optionalTags: new Set(optional.map(f => f.tag)).size,
    optionalPhotos: photosOnlyFor(optional, flaggedOn),
    plan: byType.reduce((n, r) => n + r.plan, 0),
    fine: byType.reduce((n, r) => n + r.fine, 0),
    byType
  }
}

// Typed more than one way: a row whose spellings differ only in capitals (Flickr already treats them as one tag), hidden unless you ask for them
const isCapsOnly = (f: { category: AuditCategory; evidence: string }): boolean => f.category === 'spelling' && f.evidence.includes(CASE_ONLY_KIND)

export function auditList(q: AuditListQuery): AuditListPage {
  const all = matchingRows({ ...q, reason: q.category === 'spelling' ? 'all' : undefined })
  // Odd characters has seven kinds of problem; the menu shows how many rows each has and can show just one
  let reasons: Record<string, number> | undefined
  if (q.category === 'junk' || q.category === 'lookalike' || q.category === 'broken') { reasons = {}; for (const f of all) reasons[f.evidence] = (reasons[f.evidence] ?? 0) + 1 }
  if (q.category === 'spelling') { const caps = all.filter(isCapsOnly).length; reasons = { other: all.length - caps, caps } }
  const rows = q.reason || q.category === 'spelling' ? matchingRows(q) : all
  const offset = Math.max(q.offset, 0)
  const page = rows.slice(offset, offset + Math.min(Math.max(q.limit, 1), 500))
  const db = auditDb()
  // Also broken names only rows this view has, so its links never lead to an empty list (Clara, 3.40 S8)
  const here = q.category === 'broken' ? new Set((shownFindings(db) ?? []).filter(f => f.category === 'broken' && f.status === q.status).map(f => f.display)) : null
  return { rows: page.map(f => linked(db, f)).map(f => (here && f.broken ? { ...f, broken: { ...f.broken, also: f.broken.also.filter(a => here.has(a)) } } : f)), total: rows.length, ...(reasons ? { reasons } : {}) }
}

// Every row of the list, with no page limit, for export
function allRows(q: AuditExportQuery): AuditFinding[] {
  const db = auditDb()
  return matchingRows(q).map(f => linked(db, f))
}

// A missing-tag finding also disappears when the numbers behind the check change, so a parked one remembers the numbers it was parked under
const missingNumbers = (): string => `${missingSettings().key}|${JSON.stringify(loadSettings().albumFit ?? {})}`
// No country or state tag the same way (3.35 code review): a planned place also disappears when you switch its photos to Public only
const PARKED = new Set<AuditCategory>(['missing', 'placetag'])
const parkedNumbers = (category: AuditCategory): string => (category === 'placetag' ? `privacy:${placePrivacy()}` : missingNumbers())
const parkedKey = (tag: string): string => `missing_plan:${tag}`   // a place row's key (place-state-…) can't be a tag name, so the two never meet
const titleOkKey = (tag: string): string => `title_ok_from:${tag}`
function plannedUnderOtherNumbers(db: Database.Database, tag: string, category: AuditCategory): boolean {
  const parked = (db.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(parkedKey(tag)) as { value: string } | undefined)?.value
  return parked !== undefined && parked !== parkedNumbers(category)
}

/** A row just marked as fine: its tag, the tags its fix puts there, and whether its button adds a tag instead of changing one. */
export interface FineRow { name?: string; display: string; to: string[]; adds: boolean; mark?: { tag: string; category: AuditCategory } }   // mark: the one that was made, which can cover several rows
/** Told which rows were just marked as fine, so a waiting edit of one can leave the queue (3.44). */
export const tagsFine: ((rows: FineRow[]) => void)[] = []
const fineRow = (f: { tag?: string; display: string; replacement: string }, c: AuditCategory, tag: string): FineRow => ({ ...(f.tag ? { name: f.tag } : {}), display: f.display, to: fixTags(f.replacement, c), adds: c === 'missing' || c === 'placetag', mark: { tag, category: c } })
/** Whether a mark that says a row is fine is still there. */
export const stillFine = (tag: string, category: AuditCategory): boolean => !!auditDb().prepare("SELECT 1 FROM tag_audit_state WHERE tag_name = ? AND category = ? AND status = 'fine'").get(tag, category)
/** Saves a mark on a finding. Returns the other findings the same mark covered (accent twins), so the screen can take them off the list too. */
export function auditSet(req: AuditSetRequest): { tag: string; display: string }[] {
  const db = auditDb()
  // Undoing a fine mark that accepted a title word (#483) takes the word back first, so the row is found and comes back
  if (req.status === 'open' && req.category === 'typo') {
    const word = (db.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(titleOkKey(req.tag)) as { value: string } | undefined)?.value
    if (word !== undefined) {
      db.prepare('DELETE FROM tag_index_meta WHERE key = ?').run(titleOkKey(req.tag))
      try { unacceptTitleWord(db, word) } catch (err) { logError('Failed to take back the title spelling', err) }
    }
  }
  const findings = currentFindings(db) ?? []
  const finding = findings.find(f => f.tag === req.tag && f.category === req.category)
  // Marking a cut or joined tag fine, or taking that back, moves it in or out of the accent lists. Any other mark changes no list, so nothing is worked out again
  if (finding?.broken && (finding.broken.kind === 'cut' || finding.broken.kind === 'wrong') && (finding.status === 'fine') !== (req.status === 'fine')) queueMicrotask(() => { cache = null })
  if (!finding) {
    // Planned, and no longer found: it can still be taken off the plan, or marked fine
    if (req.status === 'open') db.prepare("DELETE FROM tag_audit_state WHERE tag_name = ? AND category = ? AND status = 'plan'").run(req.tag, req.category)
    else if (req.status === 'fine') db.prepare("UPDATE tag_audit_state SET status = 'fine', updated_at = ? WHERE tag_name = ? AND category = ?").run(Date.now(), req.tag, req.category)
    if (req.status === 'fine') for (const tell of tagsFine) tell([fineRow({ tag: req.tag, display: req.tag, replacement: req.replacement ?? '' }, req.category, req.tag)])
    return []
  }
  const twins = sharesFine(req.category) ? findings.filter(f => f !== finding && f.category === req.category && twinKey(f.category, f.tag) === twinKey(req.category, req.tag)) : []
  const covered: { tag: string; display: string }[] = []
  const move = (f: Finding, status: AuditStatus): void => { if (f.status === status) return; f.status = status; covered.push({ tag: f.tag, display: f.display }) }
  const forget = db.prepare('DELETE FROM tag_audit_state WHERE tag_name = ? AND category = ?')
  // The marks that cover this row: its accent twins', and for Singular and plural the other form's (#195)
  const fineRows = (): string[] => (db.prepare("SELECT tag_name, replacement FROM tag_audit_state WHERE category = ? AND status = 'fine'").all(req.category) as { tag_name: string; replacement: string | null }[])
    .filter(r => (sharesFine(req.category) && twinKey(req.category, r.tag_name) === twinKey(req.category, req.tag)) || (PAIR_FINE.has(req.category) && pairKey(r.tag_name, r.replacement ?? '') === pairKey(finding.tag, finding.replacement)))
    .map(r => r.tag_name)
  if (req.status === 'open') {
    const wasFine = finding.status === 'fine'
    // Undoing "fine" takes back every mark that covers this spelling, so both twins come back
    for (const name of wasFine ? [...new Set([req.tag, ...fineRows()])] : [req.tag]) {
      forget.run(name, req.category)
      clearFineReason(`tags:${req.category}`, `${req.category}|${name}`)
    }
    finding.status = !wasFine && fineRows().length > 0 ? 'fine' : 'open'
    if (wasFine) for (const f of twins) if (f.status === 'fine') move(f, 'open')
    return covered
  }
  const replacement = (req.replacement ?? finding.replacement).trim() || finding.replacement
  db.prepare(`
    INSERT INTO tag_audit_state (tag_name, category, status, replacement, display, photo_count, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tag_name, category) DO UPDATE SET status = excluded.status, replacement = excluded.replacement,
      display = excluded.display, photo_count = excluded.photo_count, updated_at = excluded.updated_at
  `).run(req.tag, req.category, req.status, replacement, finding.display, finding.count, Date.now())
  if (PARKED.has(req.category) && req.status === 'plan') db.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(parkedKey(req.tag), parkedNumbers(req.category))
  finding.status = req.status
  finding.replacement = replacement
  if (req.status === 'fine') for (const f of twins) if (f.status === 'open') move(f, 'fine')
  if (req.status === 'fine' && finding.fromTitles) {   // one mark covers both (#483); the word is remembered so Undo can take it back
    try { acceptTitleWord(db, finding.fromTitles); db.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(titleOkKey(req.tag), finding.fromTitles) } catch (err) { logError('Failed to accept the title spelling', err) }
  }
  if (req.status === 'fine') {
    const rows = [{ tag: finding.tag, display: finding.display, replacement }, ...findings.filter(f => f !== finding && f.category === req.category && covered.some(c => c.tag === f.tag))]
    for (const tell of tagsFine) tell(rows.map(f => fineRow(f, req.category, req.tag)))
  }
  return covered
}

// Every photo that carries this tag, for the batch editor; for the "missing" check, the photos that should have it but do not
/** What Add tag puts on photos for a Photos missing a tag or No country or state tag row, worked out here from the finding itself, never from the
 *  window: the tag as your library spells it, and the photos the row lists (Vera, 3.39 W1). Null when the row is gone. */
export function addTarget(tag: string, category: AuditCategory): { tag: string; ids: string[] } | null {
  if (category !== 'missing' && category !== 'placetag') return null
  const db = auditDb()
  const f = (currentFindings(db) ?? []).find(x => x.category === category && x.tag === tag)
  if (!f || !f.display.trim()) return null
  // While the lists catch up with an update, a photo that changed gets nothing from an old one (Vera, 3.43 W5). If it still needs the tag, the new list has it
  return { tag: f.display, ids: auditPhotoIds(tag, category).filter(id => !changedSince(id)) }
}

/** One list's rows as they are now, for fixing several of them together (#330). */
export const listedRows = (category: AuditCategory): Finding[] => (shownFindings(auditDb()) ?? []).filter(f => f.category === category)

export function auditPhotoIds(tag: string, category?: AuditCategory): string[] {
  const db = auditDb()
  if (category === 'missing') { currentFindings(db); return cache?.missingIds.get(tag) ?? [] }
  if (category === 'placetag') { currentFindings(db); return cache?.placeIds.get(tag) ?? [] }
  if (category === 'broken') { currentFindings(db); return cache?.brokenIds.get(tag) ?? [] }   // only the row's own photos, never every photo with a piece (Vera W3)
  if (category === 'variant') { currentFindings(db); const ids = cache?.variantIds.get(tag); if (ids) return ids }   // the row's own photos: the rare form alone (#691, Clara 1.5)
  if (category && COUNTED.has(category)) { const odd = oddPhotoIds(tag, category); if (odd) return odd }
  return (db.prepare('SELECT tp.photo_id FROM tag_photo tp JOIN tag_names n ON n.id = tp.tag_id WHERE n.name = ? ORDER BY tp.photo_id DESC').all(tag) as { photo_id: string }[]).map(r => r.photo_id)
}

// What the missing-tag check finds with the current numbers, for the live counts in Tune checks
export function missingStats(): MissingTagStats {
  const db = auditDb()
  const f = currentFindings(db)
  return { tags: f ? f.filter(x => x.category === 'missing').length : 0, photos: new Set([...(cache?.missingIds.values() ?? [])].flat()).size, suggestions: cache?.missingSuggestions ?? 0 }
}

export function auditPlan(): AuditPlanRow[] {
  const db = auditDb()
  const findings = shownFindings(db) ?? []   // also makes sure items whose problem is gone have dropped off
  const live = new Map(findings.filter(f => COUNTED.has(f.category)).map(f => [`${f.tag}|${f.category}`, f]))
  const rows = db.prepare("SELECT * FROM tag_audit_state WHERE status = 'plan' ORDER BY category, photo_count DESC").all() as StateRow[]
  const gone = new Set(findings.filter(f => f.unflagged).map(f => `${f.tag}|${f.category}`))
  return rows.map(s => {
    const f = live.get(`${s.tag_name}|${s.category}`)
    const now = f ? linked(db, f) : undefined   // an oddly typed tag shows what has been counted since it was parked
    const display = s.display ?? s.tag_name, count = now?.count ?? s.photo_count ?? 0
    return {
      category: s.category, tag: s.tag_name, display, count, replacement: s.replacement ?? '', flickrUrl: s.category === 'broken' ? '' : now?.flickrUrl ?? tagUrl(s.tag_name),
      line: planLine(display, s.replacement ?? '', count, s.category, false, !!now?.odd && now.odd.unread > 0) + (gone.has(`${s.tag_name}|${s.category}`) ? ` (${NOT_FLAGGED.toLowerCase()})` : ''),
      ...(gone.has(`${s.tag_name}|${s.category}`) ? { unflagged: true } : {}),
      ...(now?.odd ? { odd: now.odd } : {}),
      spellings: cache?.raws.get(s.tag_name) ?? [],
      ...onFlickr(db, { tag: s.tag_name, category: s.category })
    }
  })
}

// The plan as it leaves the app, with links that work outside it
function planForExport(): AuditPlanRow[] {
  const rows = auditPlan().filter(r => !r.unflagged)   // to-dos only: lines no longer flagged are in the plan's Done section (3.37)
  const db = auditDb()
  return rows.map(r => ({ ...r, flickrUrl: r.category === 'broken' || (r.odd && r.odd.unread === 0 && r.odd.found > 0) ? r.flickrUrl : linkOut(db, r.tag, r.display, r.flickrUrl) }))
}

export function planText(): string {
  const rows = planForExport()
  if (rows.length === 0) return 'No tag fixes planned.'
  return ['Tag fixes to make on Flickr', ''].concat(rows.map(r => `[ ] ${r.line}${r.flickrUrl ? `\n      ${r.flickrUrl}` : ''}`)).join('\n')
}

const LIST_CSV_HEADER = ['Confidence', 'Tag', 'Photos', 'Replace with', 'Why flagged', 'Flickr page']

export function planCsvRows(): string[][] {
  return planForExport().map(r => ['To do', csvCell(ruleById(`tags:${r.category}`)?.name ?? r.category), csvCell(r.display), String(r.count), csvCell(r.replacement), csvCell(r.flickrUrl)])
}

export function listCsvRows(q: AuditExportQuery): string[][] {
  const rows = allRows(q)
  const db = auditDb()
  return rows.map(r => [r.confidence, csvCell(r.display), String(r.count), csvCell(r.replacement),
    csvCell(r.odd && r.odd.unread > 0 ? `${r.evidence} (not counted yet: the photo count includes photos spelled normally)` : r.evidence),
    csvCell(r.category === 'broken' || (r.odd && r.odd.unread === 0 && r.odd.found > 0) ? r.flickrUrl : linkOut(db, r.tag, r.display, r.flickrUrl))])
}

/** Tags the Tags screen and the viewer mark as Separate tag (#617, smoke test 3.38): only a tag whose straightened twin is also one of your tags, the
 *  same rule as Same words in two tags, and only while that row is still open there. A long dash or curly mark with no twin splits nothing, and a pair
 *  you marked fine stays unmarked, so "Fix it in Health Check" always lands on a row. Flickr names; most are plain ASCII and skipped at once. */
export function separateTags(db: Database.Database = auditDb()): string[] {
  let rows: { name: string }[]
  try { rows = db.prepare('SELECT name FROM tag_names').all() as { name: string }[] } catch { return [] }
  const names = new Set(rows.map(r => r.name))
  // A fine mark covers the tag's accent twin too, as in the list (Vieux-Quebec beside Vieux-Québec)
  const settled = new Set((db.prepare("SELECT tag_name FROM tag_audit_state WHERE category = 'pairs' AND status = 'fine'").all() as { tag_name: string }[]).map(r => twinKey('pairs', r.tag_name)))
  return rows.filter(({ name }) => {
    if (/^[\x00-\x7f]*$/.test(name) || name.includes(':') || settled.has(twinKey('pairs', name))) return false
    const own = straightTag(name)
    if (own === name) return false
    const twin = flickrForm(own)
    return twin !== name && names.has(twin)
  }).map(r => r.name)
}

// ── IPC wiring ───────────────────────────────────────────────────────────────

export function registerAuditIpc(getWindow: () => BrowserWindow | null): void {
  spellWindow = getWindow
  ipcMain.handle('spelling:languages', async () => ({ available: await availableSpellLanguages(), chosen: spellLanguages() }))
  countWindow = getWindow
  onScanFinished(() => counter.afterUpdate())
  onScanFinished(() => { const db = auditDb(), stamp = indexStamp(db); if (stamp !== null) brokenNames(db, stamp) })   // ready before Health Check is opened (#690)
  ipcMain.handle('audit:summary', async () => { await tagChecksReady(); return auditSummary() })
  ipcMain.handle('audit:separateTags', () => separateTags())
  ipcMain.handle('audit:overview', async () => { await tagChecksReady(); return overviewSlowly() })
  ipcMain.handle('audit:list', async (_event, q: AuditListQuery) => { await tagChecksReady(); return auditList(q) })
  // Only a mark the app has, on a check it has (Vera, 3.40 H4)
  ipcMain.handle('audit:set', (_event, req: AuditSetRequest) => {
    const ok = typeof req?.tag === 'string' && req.tag.length <= 2000 && AUDIT_CATEGORIES.includes(req.category) && ['open', 'plan', 'fine'].includes(req.status)
      && (req.replacement === undefined || (typeof req.replacement === 'string' && req.replacement.length <= 5000))
    return ok ? auditSet(req) : []
  })
  ipcMain.handle('audit:photoIds', (_event, tag: string, category?: AuditCategory) => (typeof tag === 'string' ? auditPhotoIds(tag, category && AUDIT_CATEGORIES.includes(category) ? category : undefined) : []))   // every check, so a row that has its own photos never falls back to its tag's (3.40)
  // No country or state tag: confirm the tag for a place (or forget it, so the row asks again), and list the confirmed ones (#303)
  ipcMain.handle('audit:confirmPlaceTag', (_event, place: unknown, tag: unknown) => { if (typeof place !== 'string' || !/^(country|state):/.test(place) || (tag !== null && typeof tag !== 'string')) return; confirmPlaceTag(auditDb(), place, typeof tag === 'string' ? tag.slice(0, 200) : null); cache = null })
  ipcMain.handle('audit:placeTags', () => confirmedPlaceTags(auditDb()))
  ipcMain.handle('tags:flickrUrl', (_event, tag: string) => (typeof tag === 'string' ? tagUrl(cleanTag(tag)) : ''))
  ipcMain.handle('photos:cards', (_event, ids: string[]) => (Array.isArray(ids) ? photoCards(ids) : []))
  ipcMain.handle('audit:missingStats', () => missingStats())
  ipcMain.handle('audit:oddStatus', (_e, scope?: unknown) => oddStatus(countScope(scope)))
  ipcMain.handle('audit:oddStart', () => counter.ensure())   // a counted list was opened
  ipcMain.handle('audit:oddStop', () => counter.stop())
  ipcMain.handle('audit:oddSeen', (_e, scope?: unknown) => counter.seen(countScope(scope)))
  ipcMain.handle('audit:plan', async () => { await tagChecksReady(); return auditPlan() })
  ipcMain.handle('audit:saveListCsv', (_event, q: AuditExportQuery) => saveCsvFile(getWindow, `tag-audit-${q.category}-${q.status}.csv`, LIST_CSV_HEADER, listCsvRows(q)))
}

/** Makes sure the tag check tables exist (a restore from a backup, #578, writes into them). */
export function ensureAuditTables(): void { auditDb() }
