import { noteCorrections, noteDonePlan } from './correctionLog'
import { ipcMain, clipboard } from 'electron'
import type { BrowserWindow } from 'electron'
import { readFileSync } from 'fs'
import type Database from 'better-sqlite3'
import { getDb, onDatabaseChange } from './database'
import { ownerNsid } from './owner'
import { tagPageUrl, tagSearchUrl } from '../shared/tagLink'
import enableWords from './data/enable1.txt?raw'
import { csvCell, saveCsvFile } from './csv'
import { cleanTag, flickrForm, foldLatinAccents, hasKeptSymbol, GLUE_BOUNDARY_SOURCE, CASE_ONLY_KIND } from '../shared/tags'
import { planLine, NOT_FLAGGED } from '../shared/planLine'
import { decodeEntities } from '../shared/description'
import { isGarbled, repairWhole } from '../shared/garbled'
import { oddReason, splitSpellings, reasonMatches } from '../shared/oddTags'
import { oddTable, oddPhotos, readSpellings } from './oddCounts'
import { flickrCall, onScanFinished } from './tagIndex'
import { AUTO_ODD_MAX } from '../shared/oddTags'
import { loadToken } from './auth'
import { loadSettings } from './settings'
import { photoCards } from './photoCards'
import { ruleById, ruleState, DEFAULT_GENERIC_WORDS } from '../shared/cleanupRules'
import { detectMissingTags, missingSettings } from './missingTags'
import { detectPlurals } from './pluralTags'
import { detectPossessives } from './possessiveTags'
import { clearFineReason } from './fineReasons'
import { isCameraTag } from '../shared/cameraNames'
import type {
  AuditCategory, AuditConfidence, AuditOdd, AuditSort, AuditExportQuery, AuditFinding, AuditListPage, AuditListQuery, AuditPlanRow,
  AuditOverview, AuditSetRequest, AuditStatus, AuditSummary, MissingTagStats, OddCountStatus, OddProgress
} from '../shared/types'

// Tag audit: reads the local tag index and lists likely problems by type. Read-only: nothing here
// changes Flickr or any file. The user's choices (add to plan, this one is fine) are kept in the
// local database so they survive scans.

interface TagRecord { id: number; name: string; display: string; count: number; raws: string[] }
type Finding = Omit<AuditFinding, 'flickrUrl'>      // what the detection and the cache hold
type Draft = Omit<Finding, 'status'>

// A tag this long (letters and digits only, once cleaned) is pasted text, not a tag: 60 or more is flagged, 100 or more is very likely
export const SENTENCE_MIN = 75
export const SENTENCE_STRONG = 100
// Most of the longer words start with a capital: the shape of a long name (a museum, a building) more than of a pasted sentence
export function looksLikeName(display: string): boolean {
  const long = (display.match(/\p{L}+/gu) ?? []).filter(w => w.length > 3)
  return long.length >= 3 && long.filter(w => w[0] !== w[0].toLowerCase()).length / long.length >= 0.6
}
export const AUDIT_CATEGORIES: AuditCategory[] = ['glued', 'typo', 'notwin', 'noaccent', 'junk', 'runon', 'sentence', 'spelling', 'usedonce', 'generic', 'numbers', 'filename', 'missing', 'plural', 'possessive']

// ── Word list (to tell real words from slips) ────────────────────────────────
// The bundled public-domain list, plus the Mac's own list when it exists on this computer.
let wordSet: Set<string> | null = null
function realWords(): Set<string> {
  if (wordSet) return wordSet
  const set = new Set<string>()
  for (const w of enableWords.split('\n')) if (w) set.add(w.trim().toLowerCase())
  try {
    for (const w of readFileSync('/usr/share/dict/words', 'utf-8').split('\n')) if (w) set.add(w.trim().toLowerCase())
  } catch { /* not a Mac, or the file is gone: the bundled list is enough */ }
  wordSet = set
  return set
}

// ── Detection ────────────────────────────────────────────────────────────────

const isMachine = (t: TagRecord): boolean => t.name.includes(':')
const rawsOf = (t: TagRecord): string[] => (t.raws.length ? t.raws : [t.display])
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
const TYPO_ONE_WIDER: TypoLimits[] = (['rare', 'popular', 'bad', 'good'] as const).map(k => ({ ...TYPO_USUAL, [k]: TYPO_WIDER[k] }))
type TypoUse = TypoLimits
interface TypoMatch { tag: TagRecord; bad: string; use: TypoUse }
const typoFits = (u: TypoUse, l: TypoLimits): boolean => u.rare <= l.rare && u.popular >= Math.max(l.popular, 8 * u.rare) && u.bad <= l.bad && u.good >= l.good
const typoDoubt = (u: TypoUse): string =>
  u.rare > TYPO_USUAL.rare ? `it is on ${u.rare} photos`
    : u.popular < TYPO_USUAL.popular ? `the other spelling is on only ${u.popular} photos`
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
  t = t.replace(/["“”`]/g, '').replace(/^#+|#+$/g, '').trim()
  t = t.replace(/^[^\p{L}\p{N}([¿¡]+/u, '').replace(/[:;,\-–—/\\]+$/, '').trim()
  return t
}

const GLUE_PIECE_MIN_PHOTOS = 20   // names stuck together: each piece must be a tag used on at least this many photos

export function detectFindings(tags: TagRecord[], genericWords: string[] = DEFAULT_GENERIC_WORDS, answeredRunons: ReadonlySet<string> = new Set()): Draft[] {
  const out: Draft[] = []
  const add = (t: TagRecord, category: AuditCategory, replacement: string, evidence: string, confidence: AuditConfidence, display?: string): void => {
    out.push({ category, tag: t.name, display: display ?? t.display, count: t.count, confidence, replacement, evidence, spellings: t.raws.slice(0, 6) })
  }
  const byName = new Map(tags.map(t => [t.name, t]))
  const words = realWords()

  // Frequencies of whole words and of letter runs across every spelling
  const tokenFreq = new Map<string, number>()
  const wordFreq = new Map<string, number>()
  const runFreq = new Map<string, number>()
  const bump = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1) }
  for (const t of tags) {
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
    tokens.forEach(k => bump(tokenFreq, k)); ws.forEach(k => bump(wordFreq, k)); runs.forEach(k => bump(runFreq, k))
  }

  // 1. Names stuck together
  for (const t of tags) {
    if (isMachine(t) || t.count > 25) continue   // a tag on many photos was written that way on purpose
    for (const raw of rawsOf(t)) {
      const segments: string[] = []
      let current = ''
      let hit: string | null = null
      let hitPieces: string[] = []
      for (const word of raw.split(/\s+/).filter(Boolean)) {
        // garbled characters ("GeneviÃ¨ve") look like a capital after a letter but belong in Odd characters
        const pieces = word.length >= 8 && (tokenFreq.get(word) ?? 0) <= 2 && !isGarbled(word) ? gluePieces(word) : null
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
    if (isMachine(t) || t.count > 12 || t.name.length < 10 || !alnumOnly(t.name)) continue
    if (words.has(t.name)) continue   // a real word such as cheesecake or storehouse, not several tags run together
    if (!rawsOf(t).some(alnumOnly)) continue
    // Also typed with a space (Baseball bat): one name, listed under Typed more than one way. One you already planned or marked stays listed.
    if (!answeredRunons.has(t.name) && rawsOf(t).some(r => /\s/.test(r.trim()))) continue
    const seg = segment(t.name)
    if (seg && seg.length >= 2 && seg.every(x => x.length >= 2)) {
      add(t, 'runon', seg.map(x => byName.get(x)?.display ?? x).join(', '), `${seg.length} popular tags run together`,
        seg.length >= 3 || t.name.length >= 16 ? 'high' : 'medium')
    }
  }

  // 3. Possible typos: a rare tag one letter from a popular one, where the odd word is not a real word
  const pop = tags.filter(t => t.count >= TYPO_WIDER.popular && t.name.length >= 5 && !isMachine(t) && lettersOnly(t.name))
  const delIndex = new Map<string, TagRecord[]>()
  const put = (k: string, t: TagRecord): void => { const a = delIndex.get(k); if (a) a.push(t); else delIndex.set(k, [t]) }
  for (const t of pop) { put(t.name, t); for (const d of deletes(t.name)) put(d, t) }
  const wordsOfTag = (t: TagRecord): string[] => rawsOf(t)[0].split(/\s+/).map(cleanTag).filter(Boolean)
  for (const t of tags) {
    if (t.count > TYPO_WIDER.rare || t.name.length < 6 || !lettersOnly(t.name) || isMachine(t)) continue
    const s = t.name
    const cands = new Map<number, TagRecord>()
    for (const key of [s, ...deletes(s)]) for (const p of delIndex.get(key) ?? []) cands.set(p.id, p)
    const mine = wordsOfTag(t)
    // The best match within the usual limits, and the best within one widened limit, which is only used when there is no usual one
    let usual: TypoMatch | null = null, wider: TypoMatch | null = null
    for (const p of cands.values()) {
      if (p.name === s || !dl1(s, p.name)) continue
      if (p.name === s + 's' || p.name === s + 'es' || s === p.name + 's' || s === p.name + 'es') continue
      if (foldLatinAccents(s) === foldLatinAccents(p.name)) continue
      const theirs = wordsOfTag(p)
      if (theirs.length !== mine.length) continue
      const diff = mine.map((w, i) => [w, theirs[i]]).filter(([a, b]) => a !== b)
      if (diff.length !== 1) continue
      const [bad, good] = diff[0]
      if (words.has(bad)) continue
      const use: TypoUse = { rare: t.count, popular: p.count, bad: wordFreq.get(bad) ?? 0, good: wordFreq.get(good) ?? 0 }
      const match: TypoMatch = { tag: p, bad, use }
      if (typoFits(use, TYPO_USUAL)) { if (!usual || p.count > usual.tag.count) usual = match }
      else if (TYPO_ONE_WIDER.some(limits => typoFits(use, limits))) { if (!wider || p.count > wider.tag.count) wider = match }
    }
    const found = usual ?? wider
    if (found) {
      const why = `"${found.bad}" is used in only ${found.use.bad} tag(s) in your library`
      add(t, 'typo', found.tag.display, usual ? why : `${why}; less certain, because ${typoDoubt(found.use)}`,
        !usual ? 'low' : t.count === 1 && found.tag.count >= 30 ? 'high' : 'medium')
    }
  }

  // 4. Accents: keep both spellings (accented AND plain), and accent every word that needs it
  for (const t of tags) {
    if (isMachine(t)) continue
    const plain = foldLatinAccents(t.name)
    if (plain !== t.name && !byName.has(plain)) {
      const plainDisplay = foldLatinAccents(t.display)
      add(t, 'notwin', `${t.display}, ${plainDisplay}`, `there is no tag "${plain}"; Flickr search cannot find accented tags`, t.count >= 20 ? 'high' : 'medium')
    }
  }
  const variants = new Map<string, Map<string, number>>()   // plain letter run -> { spelling: how many tags use it }
  for (const [run, f] of runFreq) {
    const key = foldLatinAccents(run)
    const m = variants.get(key) ?? new Map<string, number>()
    m.set(run, f)
    variants.set(key, m)
  }
  for (const t of tags) {
    if (isMachine(t) || foldLatinAccents(t.name) !== t.name) continue
    let changed = false, strong = true
    const accented = t.display.replace(/\p{L}+/gu, run => {
      const lower = run.toLowerCase()
      const m = variants.get(lower)
      if (!m) return run
      let bestRun = '', bestF = 0
      for (const [k, f] of m) if (k !== lower && f > bestF) { bestRun = k; bestF = f }
      const plainF = m.get(lower) ?? 0
      if (!bestRun || bestF < 2 || bestF < Math.max(plainF, 1)) return run
      changed = true
      if (!(bestF >= 5 && bestF >= 3 * Math.max(plainF, 1))) strong = false
      return sameCase(run, bestRun)
    })
    if (changed && !byName.has(cleanTag(accented))) {
      add(t, 'noaccent', `${t.display}, ${accented}`, 'your other tags usually spell these words with accents', strong && t.count >= 10 ? 'high' : 'medium')
    }
  }

  // 5. Odd characters
  for (const t of tags) {
    if (isMachine(t)) continue
    for (const r of rawsOf(t)) {
      const reason = oddReason(r)
      if (!reason) continue
      const s = r.trim()
      const tidy = tidyJunk(r)
      // shown under the offending spelling itself, so the plan line reads: Replace "MoMA:" with MoMA
      add(t, 'junk', tidy && tidy !== s ? tidy : t.display, reason, 'medium', s)
      break
    }
  }

  // 6. Typed more than one way (cosmetic)
  for (const t of tags) {
    if (t.raws.length < 2 || isMachine(t)) continue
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
    if (isMachine(t)) continue
    if (t.count === 1) add(t, 'usedonce', '', 'on a single photo', 'low')
    if (exactGeneric.has(t.name) || startsGeneric.some(g => t.name.startsWith(g))) add(t, 'generic', '', 'a word that says nothing about the photo', 'medium')
    if (t.name.length >= SENTENCE_MIN) {
      const name = t.name.length < SENTENCE_STRONG && looksLikeName(t.display)   // very long ones are pasted text however they are written
      add(t, 'sentence', '', `${t.name.length} characters: ${name ? 'mostly capitalized, so it may be a long name' : 'a sentence or paragraph, not a tag'}`, name ? 'low' : t.name.length >= SENTENCE_STRONG ? 'high' : 'medium')
    }
    if (/^\d+$/.test(t.name) && !/^(?:19|20)\d\d$/.test(t.name)) add(t, 'numbers', '', 'digits only, not a year', 'medium')
    if (isCameraTag(t.name) || rawsOf(t).some(isCameraTag)) add(t, 'filename', '', 'looks like a camera file name', 'high')
  }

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
const twinKey = (category: string, tag: string): string => `${category}|${foldLatinAccents(tag)}`
const sharesFine = (category: AuditCategory): boolean => category !== 'missing'

// Checks whose answer depends on a rule or a list you can edit (or on other tags), so a plan item for one drops off the plan only when the tag itself is gone
export const RULE_DEPENDENT: ReadonlySet<AuditCategory> = new Set<AuditCategory>(['glued', 'runon', 'plural', 'possessive', 'generic', 'sentence'])

let cache: { builtFor: number; words: string; computedAt: number; findings: Finding[]; ids: Map<string, number>; raws: Map<string, string[]>; missingIds: Map<string, string[]>; missingSuggestions: number } | null = null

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
  const row = db.prepare("SELECT value FROM tag_index_meta WHERE key = 'last_scan_at'").get() as { value: string } | undefined
  return row ? Number(row.value) : null
}

// Runs the detection when the tag list has changed since the last run, then applies the user's marks.
// The tag-by-tag findings depend only on the tag list and the generic words; the missing-tag findings also depend on albums, titles and
// their own numbers. They are kept apart so changing one number does not rerun every check.
let baseCache: { stamp: number; words: string; drafts: Draft[]; records: TagRecord[] } | null = null
let missingCache: { stamp: number; key: string; result: ReturnType<typeof detectMissingTags> } | null = null
onDatabaseChange(() => { cache = null; baseCache = null; missingCache = null })   // another account's data is never answered from these

function currentFindings(db: Database.Database): Finding[] | null {
  const stamp = indexStamp(db)
  if (stamp === null) return null
  const genericWords = loadSettings().auditGenericWords ?? DEFAULT_GENERIC_WORDS
  const albumsStamp = (db.prepare("SELECT value FROM tag_index_meta WHERE key = 'albums_scanned_at'").get() as { value: string } | undefined)?.value ?? ''
  const wordsKey = genericWords.join('\n')
  // The missing-tag numbers, the album numbers they share (nearby photos, titles) and the album scan all change the missing-tag answer
  const missingKey = `${missingSettings().key}|${albumsStamp}|${JSON.stringify(loadSettings().albumFit ?? {})}`
  const fullKey = `${wordsKey}|${missingKey}`
  if (cache && cache.builtFor === stamp && cache.words === fullKey) return cache.findings
  const states = new Map<string, StateRow>()
  for (const s of db.prepare('SELECT * FROM tag_audit_state').all() as StateRow[]) states.set(`${s.tag_name}|${s.category}`, s)
  if (!baseCache || baseCache.stamp !== stamp || baseCache.words !== wordsKey) {
    const records = loadTagRecords(db)
    const answeredRunons = new Set([...states.values()].filter(s => s.category === 'runon').map(s => s.tag_name))
    baseCache = { stamp, words: wordsKey, records, drafts: [...detectFindings(records, genericWords, answeredRunons), ...detectPlurals(db), ...detectPossessives(db)] }
  }
  if (!missingCache || missingCache.stamp !== stamp || missingCache.key !== missingKey) missingCache = { stamp, key: missingKey, result: detectMissingTags(db) }
  const { records, drafts } = baseCache
  const missing = missingCache.result
  const fineTwins = new Set([...states.values()].filter(s => s.status === 'fine' && sharesFine(s.category)).map(s => twinKey(s.category, s.tag_name)))
  const findings: Finding[] = [...drafts, ...missing.drafts].map(d => {
    const s = states.get(`${d.tag}|${d.category}`)
    return { ...d, status: (s ? s.status : fineTwins.has(twinKey(d.category, d.tag)) ? 'fine' : 'open') as AuditStatus, replacement: s?.replacement || d.replacement }
  })
  // A plan item whose problem no longer shows up is done, so it drops off the plan (nothing is counted as fixed)
  const live = new Set(findings.map(f => `${f.tag}|${f.category}`))
  const drop = db.prepare('DELETE FROM tag_audit_state WHERE tag_name = ? AND category = ?')
  // These checks depend on rules and on other tags, so they drop off only when the tag itself is gone; a rule that merely stops flagging a tag is not a fix
  const names = new Set(records.map(r => r.name))
  const dropped: StateRow[] = []
  for (const s of states.values()) {
    if (s.status !== 'plan' || live.has(`${s.tag_name}|${s.category}`)) continue
    if (RULE_DEPENDENT.has(s.category) && names.has(s.tag_name)) continue
    if (s.category === 'missing' && plannedUnderOtherNumbers(db, s.tag_name)) continue   // the numbers changed since it was parked: its absence proves nothing
    drop.run(s.tag_name, s.category)
    dropped.push(s)
  }
  // What a plan item or a tag fixed elsewhere looked like, kept for good so the checks can be calibrated (#322). Never lets a failure here stop the checks.
  try { noteCorrections(db, drafts.map(d => ({ tag: d.tag, category: d.category, display: d.display, suggested: d.replacement, count: d.count })), names, wordsKey, dropped) } catch (err) { console.error('Failed to log corrections:', err) }
  cache = { builtFor: stamp, words: fullKey, computedAt: Date.now(), findings, ids: new Map(records.map(r => [r.name, r.id])), raws: new Map(records.map(r => [r.name, rawsOf(r)])), missingIds: missing.photoIds, missingSuggestions: missing.suggestions }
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
function narrowOdd(db: Database.Database, f: Finding): Narrowed {
  const whole: Narrowed = { finding: f, ids: [], unread: [] }
  if (f.category !== 'junk') return whole
  const tagId = cache?.ids.get(f.tag)
  const { odd, normal } = splitSpellings(cache?.raws.get(f.tag) ?? [])
  if (tagId === undefined || odd.length === 0 || normal.length === 0) return whole   // every spelling is odd: the tag's count is right
  const { ids, unread } = oddPhotos(db, tagId, odd)
  const tagCount = (f as Narrowed['finding']).odd?.tagCount ?? f.count   // a row can pass through here twice (sorting, then linking)
  const info: AuditOdd = { spellings: odd, tagCount, found: ids.length, unread: unread.length }
  return { finding: { ...f, odd: info, count: unread.length === 0 ? ids.length : tagCount }, ids, unread }
}
/** The photos found with the odd spelling, once all the tag's photos are read; null when the row is about the whole tag, or not yet counted. */
export function oddPhotoIds(tag: string): string[] | null {
  const db = auditDb()
  const f = currentFindings(db)?.find(x => x.category === 'junk' && x.tag === tag)
  if (!f) return null
  const n = narrowOdd(db, f)
  return n.finding.odd && n.unread.length === 0 ? n.ids : null
}
export const oddSpellingsOf = (tag: string): string[] => splitSpellings(cache?.raws.get(tag) ?? []).odd
// A counted row links to the newest photo typed that way: Flickr's tag page cannot tell the spellings apart
const photoUrl = (id: string): string => { const owner = ownerNsid(); return owner ? `https://www.flickr.com/photos/${owner}/${id}` : `https://www.flickr.com/photo.gne?id=${id}` }
function linked(db: Database.Database, f: Finding): AuditFinding {
  const n = narrowOdd(db, f)
  return { ...n.finding, flickrUrl: n.finding.odd && n.unread.length === 0 && n.ids.length > 0 ? photoUrl(n.ids[0]) : tagUrl(f.tag) }
}

// Rows still to be counted (open or on the plan), and the photos that reading them would take, in the list's order
function oddWork(): { rows: number; ids: string[] } {
  const db = auditDb()
  const ids = new Set<string>()
  let rows = 0
  for (const f of currentFindings(db) ?? []) {
    if (f.category !== 'junk' || f.status === 'fine') continue
    const { unread } = narrowOdd(db, f)
    if (unread.length) { rows++; unread.forEach(i => ids.add(i)) }
  }
  return { rows, ids: [...ids] }
}

let counting: OddProgress = { running: false, done: 0, total: 0, message: '' }
let stopCounting = false
onDatabaseChange(() => { stopCounting = true; counting = { running: false, done: 0, total: 0, message: '' } })

export function oddStatus(): OddCountStatus {
  const work = counting.running ? { rows: 0, ids: [] as string[] } : oddWork()   // not worked out again for every photo read
  return { ...counting, rows: work.rows, toRead: counting.running ? counting.total - counting.done : work.ids.length }
}

const COUNT_PACE_MS = 1000   // about one photo a second, as edits are paced: the viewing key's hourly allowance is shared

// #456: a few photos to read (they changed on Flickr since they were counted, often from your own tag fixes) are read by themselves after an
// update, about a second each, so the Count button is only for big batches. More than AUTO_ODD_MAX waits for the button.
/** After an update: counts the odd spellings again when only a few photos need reading. True when it started. */
export function autoOddCount(getWindow: () => BrowserWindow | null): boolean {
  if (counting.running || !loadToken()) return false
  let n = 0
  try { n = oddWork().ids.length } catch { return false }   // no library list yet
  if (n === 0 || n > AUTO_ODD_MAX) return false
  return startOddCount(getWindow).ok
}

export function startOddCount(getWindow: () => BrowserWindow | null): { ok: true } | { ok: false; message: string } {
  if (counting.running) return { ok: true }
  const token = loadToken()
  if (!token) return { ok: false, message: 'Sign in to Flickr first.' }
  const db = auditDb()
  const { ids } = oddWork()
  if (ids.length === 0) return { ok: true }
  stopCounting = false
  counting = { running: true, done: 0, total: ids.length, message: '' }
  const tell = (p: OddProgress): void => { if (db !== getDb()) return; counting = p; getWindow()?.webContents.send('audit:oddProgress', oddStatus()) }
  const waiting = uncountedOddRows(db)   // the rows this count is for, to say afterward which turned out to have nothing to fix (3.26)
  void readSpellings(db, ids, {
    paceMs: COUNT_PACE_MS, stopped: () => stopCounting, progress: tell,
    read: async photoId => {
      const data = await flickrCall(token, 'flickr.photos.getInfo', { photo_id: photoId })
      return ((data.photo as { tags?: { tag?: { raw?: string }[] } } | undefined)?.tags?.tag ?? []).map(t => String(t.raw ?? '')).filter(Boolean)
    }
  }).then(final => {
    if (final.running || db !== getDb()) return
    let gone = ''
    try { gone = nothingLeftNote(waiting.filter(r => leftNothing(db, r.tag)).map(r => r.spelling)) } catch (err) { console.error('Odd spellings note:', err) }   // never turns a finished count into a failed one
    if (gone) tell({ ...final, message: [gone, final.message].filter(Boolean).join(' ') })
  }).catch(err => { console.error('Counting odd spellings stopped:', err); tell({ running: false, done: counting.done, total: counting.total, message: "Couldn't finish counting. What was read is kept." }) })
  return { ok: true }
}

/** Odd characters rows still open and not fully counted, with the odd spelling each is about ('girl) */
function uncountedOddRows(db: Database.Database): { tag: string; spelling: string }[] {
  return (currentFindings(db) ?? []).filter(f => f.category === 'junk' && f.status === 'open')
    .map(f => narrowOdd(db, f)).filter(n => n.finding.odd && n.unread.length > 0)
    .map(n => ({ tag: n.finding.tag, spelling: n.finding.odd!.spellings[0] ?? n.finding.display }))
}
/** Counted, and no photo carries the odd spelling: the row leaves the list by itself */
function leftNothing(db: Database.Database, tag: string): boolean {
  const f = (currentFindings(db) ?? []).find(x => x.category === 'junk' && x.tag === tag)
  if (!f) return false
  const n = narrowOdd(db, f)
  return !!n.finding.odd && n.unread.length === 0 && n.ids.length === 0
}
/** Why rows disappeared after counting (Wally, 8 Dec: "running count odd spellings made it go away. i dont understand what just happened") */
export function nothingLeftNote(spellings: readonly string[]): string {
  if (spellings.length === 0) return ''
  const named = spellings.length <= 3 ? spellings : [...spellings.slice(0, 2), `${(spellings.length - 2).toLocaleString('en-US')} others`]
  const list = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} or ${named[named.length - 1]}`
  return spellings.length === 1
    ? `Counted. No photo has ${list} anymore (Flickr still listed that spelling), so there's nothing to fix and it left the list.`
    : `Counted. No photo has ${list} anymore (Flickr still listed those spellings), so there's nothing to fix and they left the list.`
}

// Counted, and no photo is typed the odd way: nothing is left to fix, so the row leaves Open and the plan by itself (Flickr can go on listing a
// spelling none of your photos carry). Marked fine keeps it, as your record. It comes back if a photo on the tag is new or changed, until that one is read.
function shownFindings(db: Database.Database): Finding[] | null {
  const all = currentFindings(db)
  if (!all) return null
  const done: Finding[] = []
  const shown = all.filter(f => {
    if (f.category !== 'junk' || f.status === 'fine') return true
    const n = narrowOdd(db, f)
    if (!n.finding.odd || n.unread.length > 0 || n.ids.length > 0) return true
    if (f.status === 'plan') done.push(f)
    return false
  })
  if (done.length) {
    const parked = db.prepare("SELECT * FROM tag_audit_state WHERE tag_name = ? AND category = ? AND status = 'plan'")
    const forget = db.prepare('DELETE FROM tag_audit_state WHERE tag_name = ? AND category = ?')
    const rows = done.flatMap(f => parked.all(f.tag, f.category) as StateRow[])
    for (const f of done) { forget.run(f.tag, f.category); f.status = 'open' }
    try { noteDonePlan(db, rows) } catch (err) { console.error('Failed to log corrections:', err) }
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
      open: mine.filter(f => f.status === 'open').length,
      plan: mine.filter(f => f.status === 'plan').length,
      fine: mine.filter(f => f.status === 'fine').length
    }
  })
  return { computedAt: cache?.computedAt ?? 0, hasIndex: true, rows }
}

// Every finding in one list (a type and status, plus any filter text)
/** Puts a list in the chosen order. Suggested keeps the order the detection gave (strongest suspicion first); the others reorder the whole list,
 *  so paging and the export follow it too. Ties fall back to A to Z. Least sure first turns the suggested order over by how sure each row is. */
export function sortFindings<T extends { display: string; count: number; confidence: AuditConfidence }>(rows: T[], sort?: AuditSort): T[] {
  if (sort === 'unsure') return [...rows].sort((a, b) => order[b.confidence] - order[a.confidence])   // stable: each group stays in the suggested order
  if (!sort || sort === 'suggested') return rows
  const byName = (a: T, b: T): number => a.display.localeCompare(b.display, undefined, { sensitivity: 'base' })
  return [...rows].sort(sort === 'most' ? (a, b) => b.count - a.count || byName(a, b)
    : sort === 'fewest' ? (a, b) => a.count - b.count || byName(a, b)
    : sort === 'alphaDesc' ? (a, b) => byName(b, a) : byName)
}

function matchingRows(q: AuditExportQuery): Finding[] {
  const db = auditDb()
  const findings = shownFindings(db) ?? []
  const needle = (q.search ?? '').trim().toLowerCase()
  const match = (f: { display: string; replacement: string; evidence?: string }): boolean =>
    !needle || f.display.toLowerCase().includes(needle) || f.replacement.toLowerCase().includes(needle) || (f.evidence ?? '').toLowerCase().includes(needle)
  let rows: Finding[]
  rows = findings.filter(f => f.category === q.category && f.status === q.status && match(f))
  if (q.reason && q.category === 'junk') rows = rows.filter(f => reasonMatches(f.evidence, q.reason!))   // Odd characters, one kind of problem or one group of kinds (#455)
  return sortFindings(rows.map(f => narrowOdd(db, f).finding), q.sort)
}

// Every check can be On, Optional or Off (Tune checks), including the cosmetic spelling check, which is Optional by default
const DASHBOARD_CATEGORIES: AuditCategory[] = ['notwin', 'noaccent', 'typo', 'glued', 'junk', 'runon', 'sentence', 'spelling', 'plural', 'possessive', 'missing', 'generic', 'numbers', 'filename', 'usedonce']

// The numbers behind the dashboard: how many tags and photos are affected, and how the work is going
export function auditOverview(): AuditOverview {
  const db = auditDb()
  const findings = shownFindings(db)?.filter(f => !f.unflagged)
  const empty: AuditOverview = { hasIndex: false, totalTags: 0, totalPhotos: 0, flaggedTags: 0, flaggedPhotos: 0, optionalTags: 0, optionalPhotos: 0, plan: 0, fine: 0, byType: [] }
  if (!findings) return empty
  const totalTags = (db.prepare('SELECT COUNT(*) AS n FROM tag_names WHERE photo_count > 0').get() as { n: number }).n
  const totalPhotos = (db.prepare('SELECT COUNT(*) AS n FROM tag_indexed_photo').get() as { n: number }).n
  const ids = cache?.ids ?? new Map<string, number>()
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
  const live = findings.filter(f => shown.includes(f.category) && (f.status === 'open' || f.status === 'plan'))
  const liveOn = live.filter(f => stateOf(f.category) === 'on')
  const states = db.prepare('SELECT category, status, COUNT(*) AS n FROM tag_audit_state GROUP BY category, status').all() as { category: AuditCategory; status: string; n: number }[]
  const stateCount = (category: AuditCategory, status: string): number => states.find(s => s.category === category && s.status === status)?.n ?? 0
  const byType = shown.map(category => {
    const mine = live.filter(f => f.category === category)
    return {
      category,
      state: stateOf(category) as 'optional' | 'on',
      open: mine.filter(f => f.status === 'open').length,
      plan: stateCount(category, 'plan'),
      fine: stateCount(category, 'fine'),
      photos: category === 'missing' ? photosMissing([...new Set(mine.map(f => f.tag))]) : photosFor(mine)
    }
  })
  // Suggestions of a tag to add are not tag problems, so they stay out of the headline counts of tags and photos with problems
  const flaggedOn = liveOn.filter(f => f.category !== 'missing')
  const flagged = new Set(flaggedOn.map(f => f.tag))
  const optional = live.filter(f => f.category !== 'missing' && stateOf(f.category) === 'optional' && !flagged.has(f.tag))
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

export function auditList(q: AuditListQuery): AuditListPage {
  const all = matchingRows({ ...q, reason: undefined })
  // Odd characters has seven kinds of problem; the menu shows how many rows each has and can show just one
  let reasons: Record<string, number> | undefined
  if (q.category === 'junk') { reasons = {}; for (const f of all) reasons[f.evidence] = (reasons[f.evidence] ?? 0) + 1 }
  const rows = q.reason ? matchingRows(q) : all
  const offset = Math.max(q.offset, 0)
  const page = rows.slice(offset, offset + Math.min(Math.max(q.limit, 1), 500))
  const db = auditDb()
  return { rows: page.map(f => linked(db, f)), total: rows.length, ...(reasons ? { reasons } : {}) }
}

// Every row of the list, with no page limit, for export
function allRows(q: AuditExportQuery): AuditFinding[] {
  const db = auditDb()
  return matchingRows(q).map(f => linked(db, f))
}

// A missing-tag finding also disappears when the numbers behind the check change, so a parked one remembers the numbers it was parked under
const missingNumbers = (): string => `${missingSettings().key}|${JSON.stringify(loadSettings().albumFit ?? {})}`
const parkedKey = (tag: string): string => `missing_plan:${tag}`
function plannedUnderOtherNumbers(db: Database.Database, tag: string): boolean {
  const parked = (db.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(parkedKey(tag)) as { value: string } | undefined)?.value
  return parked !== undefined && parked !== missingNumbers()
}

/** Saves a mark on a finding. Returns the other findings the same mark covered (accent twins), so the screen can take them off the list too. */
export function auditSet(req: AuditSetRequest): { tag: string; display: string }[] {
  const db = auditDb()
  const findings = currentFindings(db) ?? []
  const finding = findings.find(f => f.tag === req.tag && f.category === req.category)
  if (!finding) {
    // Planned, and no longer found: it can still be taken off the plan, or marked fine
    if (req.status === 'open') db.prepare("DELETE FROM tag_audit_state WHERE tag_name = ? AND category = ? AND status = 'plan'").run(req.tag, req.category)
    else if (req.status === 'fine') db.prepare("UPDATE tag_audit_state SET status = 'fine', updated_at = ? WHERE tag_name = ? AND category = ?").run(Date.now(), req.tag, req.category)
    return []
  }
  const twins = sharesFine(req.category) ? findings.filter(f => f !== finding && f.category === req.category && twinKey(f.category, f.tag) === twinKey(req.category, req.tag)) : []
  const covered: { tag: string; display: string }[] = []
  const move = (f: Finding, status: AuditStatus): void => { if (f.status === status) return; f.status = status; covered.push({ tag: f.tag, display: f.display }) }
  const forget = db.prepare('DELETE FROM tag_audit_state WHERE tag_name = ? AND category = ?')
  const fineRows = (): string[] => (db.prepare("SELECT tag_name FROM tag_audit_state WHERE category = ? AND status = 'fine'").all(req.category) as { tag_name: string }[])
    .map(r => r.tag_name).filter(name => sharesFine(req.category) && twinKey(req.category, name) === twinKey(req.category, req.tag))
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
  if (req.category === 'missing' && req.status === 'plan') db.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(parkedKey(req.tag), missingNumbers())
  finding.status = req.status
  finding.replacement = replacement
  if (req.status === 'fine') for (const f of twins) if (f.status === 'open') move(f, 'fine')
  return covered
}

// Every photo that carries this tag, for the batch editor; for the "missing" check, the photos that should have it but do not
export function auditPhotoIds(tag: string, category?: AuditCategory): string[] {
  const db = auditDb()
  if (category === 'missing') { currentFindings(db); return cache?.missingIds.get(tag) ?? [] }
  if (category === 'junk') { const odd = oddPhotoIds(tag); if (odd) return odd }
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
  const live = new Map(findings.filter(f => f.category === 'junk').map(f => [f.tag, f]))
  const rows = db.prepare("SELECT * FROM tag_audit_state WHERE status = 'plan' ORDER BY category, photo_count DESC").all() as StateRow[]
  const gone = new Set(findings.filter(f => f.unflagged).map(f => `${f.tag}|${f.category}`))
  return rows.map(s => {
    const f = s.category === 'junk' ? live.get(s.tag_name) : undefined
    const now = f ? linked(db, f) : undefined   // an oddly typed tag shows what has been counted since it was parked
    const display = s.display ?? s.tag_name, count = now?.count ?? s.photo_count ?? 0
    return {
      category: s.category, tag: s.tag_name, display, count, replacement: s.replacement ?? '', flickrUrl: now?.flickrUrl ?? tagUrl(s.tag_name),
      line: planLine(display, s.replacement ?? '', count, s.category, false, !!now?.odd && now.odd.unread > 0) + (gone.has(`${s.tag_name}|${s.category}`) ? ` (${NOT_FLAGGED.toLowerCase()})` : ''),
      ...(gone.has(`${s.tag_name}|${s.category}`) ? { unflagged: true } : {}),
      ...(now?.odd ? { odd: now.odd } : {})
    }
  })
}

// The plan as it leaves the app, with links that work outside it
function planForExport(): AuditPlanRow[] {
  const rows = auditPlan()
  const db = auditDb()
  return rows.map(r => ({ ...r, flickrUrl: r.odd && r.odd.unread === 0 && r.odd.found > 0 ? r.flickrUrl : linkOut(db, r.tag, r.display, r.flickrUrl) }))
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
    csvCell(r.odd && r.odd.unread === 0 && r.odd.found > 0 ? r.flickrUrl : linkOut(db, r.tag, r.display, r.flickrUrl))])
}

// ── IPC wiring ───────────────────────────────────────────────────────────────

export function registerAuditIpc(getWindow: () => BrowserWindow | null): void {
  onScanFinished(() => { autoOddCount(getWindow) })
  ipcMain.handle('audit:summary', () => auditSummary())
  ipcMain.handle('audit:overview', () => auditOverview())
  ipcMain.handle('audit:list', (_event, q: AuditListQuery) => auditList(q))
  ipcMain.handle('audit:set', (_event, req: AuditSetRequest) => auditSet(req))
  ipcMain.handle('audit:photoIds', (_event, tag: string, category?: AuditCategory) => (typeof tag === 'string' ? auditPhotoIds(tag, category === 'missing' || category === 'junk' ? category : undefined) : []))
  ipcMain.handle('tags:flickrUrl', (_event, tag: string) => (typeof tag === 'string' ? tagUrl(cleanTag(tag)) : ''))
  ipcMain.handle('photos:cards', (_event, ids: string[]) => (Array.isArray(ids) ? photoCards(ids) : []))
  ipcMain.handle('audit:missingStats', () => missingStats())
  ipcMain.handle('audit:oddStatus', () => oddStatus())
  ipcMain.handle('audit:oddStart', () => startOddCount(getWindow))
  ipcMain.handle('audit:oddStop', () => { stopCounting = true })
  ipcMain.handle('audit:plan', () => auditPlan())
  ipcMain.handle('audit:saveListCsv', (_event, q: AuditExportQuery) => saveCsvFile(getWindow, `tag-audit-${q.category}-${q.status}.csv`, LIST_CSV_HEADER, listCsvRows(q)))
}
