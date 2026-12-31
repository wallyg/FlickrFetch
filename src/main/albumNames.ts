import type Database from 'better-sqlite3'
import { acceptedWords, askWords, ensureTitleSpellingTables, sameLanguages, titleCounts } from './titleSpelling'
import { respelled, suspectWordSteps, titleWords, wordKey, type Suspect } from '../shared/titleSpelling'
import { spellKey } from './spellChecker'
import { checkTime } from './checkTime'
import { allAtOnce, type Steps } from './steps'
import { logError } from './logSafe'

// Health Check > Albums > Album names to tidy (#492, 3.49): a word that looks misspelled, by the rule Misspelled title uses, or a space at the start or
// end. Your photo titles and album names are counted together, so a word your photos use often is known here too. A spelling you accepted on photo titles
// is accepted here, and the Mac's answers are kept in the same place. Names are changed on Flickr: nothing here does.

export interface AlbumSlip { stray: 'start' | 'end' | 'both' | null; words: Suspect[]; shouldRead: string }

let on: Database.Database | null = null
let found: { stamp: string; suspects: Suspect[] } | null = null
let failed: { stamp: string; at: number } | null = null
let asking: Promise<void> | null = null
const RETRY_MS = 5 * 60_000

// The Hawaiian ʻokina is counted as the apostrophe many titles have in its place, so Zoraʻi and Zora'i are one word
const counted = (title: string): string => title.replace(/ʻ/g, "'")
const albumTitles = (db: Database.Database): { id: string; title: string }[] => db.prepare("SELECT id, title FROM album WHERE title <> ''").all() as { id: string; title: string }[]
const stampOf = (db: Database.Database): string => `${checkTime(db, 'last_scan_at')}|${checkTime(db, 'albums_scanned_at')}|${spellKey()}`

function* suspectSteps(db: Database.Database, stamp: string): Steps<{ stamp: string; suspects: Suspect[] }> {
  const names = albumTitles(db).map(a => counted(a.title))
  const words = new Set(names.flatMap(t => titleWords(t).map(wordKey)))
  if (!words.size) return { stamp, suspects: [] }
  const all = [...titleCounts(db).map(c => counted(c.title)), ...names]
  yield
  return { stamp, suspects: yield* suspectWordSteps(all, words) }
}

function prepare(db: Database.Database): void {
  if (on !== db) { on = db; found = null; failed = null; ensureTitleSpellingTables(db) }
  sameLanguages(db)
}
function ready(db: Database.Database): { stamp: string; suspects: Suspect[] } {
  prepare(db)
  const stamp = stampOf(db)
  if (found?.stamp !== stamp) found = allAtOnce(suspectSteps(db, stamp))
  return found
}
/** After an update, before its answers are shown (#746): worked out a little at a time. Null when nobody has asked for this list yet. */
export function* freshAlbumNames(db: Database.Database, times: Record<'last_scan_at' | 'albums_scanned_at', string>): Steps<(() => void) | null> {
  if (on !== db || !found) return null
  const next = yield* suspectSteps(db, `${times.last_scan_at}|${times.albums_scanned_at}|${spellKey()}`)
  return () => { if (on === db) found = next }
}

const pending = (db: Database.Database): string[] => {
  const { suspects } = ready(db)   // first: it makes the tables
  const known = db.prepare('SELECT 1 FROM title_spelling_word WHERE word = ?')
  return suspects.filter(s => !known.get(s.word)).map(s => s.word)
}
/** The same answer, worked out a little at a time when it has to be worked out first. */
export function* albumNamesKnownSteps(db: Database.Database): Steps<boolean> {
  prepare(db)
  const stamp = stampOf(db)
  if (found?.stamp !== stamp) { const next = yield* suspectSteps(db, stamp); if (on === db) found = next }
  return albumNamesKnown(db)
}
/** Whether every suspected word has been put to the spell checker: until then the list is not the whole list. */
export const albumNamesKnown = (db: Database.Database): boolean => pending(db).length === 0
export const albumNamesFailed = (db: Database.Database): boolean => pending(db).length > 0 && failed?.stamp === found?.stamp

/** Puts any new words to the spell checker. Never throws: after a failure it waits a few minutes, or for a new update, before asking again. */
export async function askAboutAlbumNames(db: Database.Database): Promise<void> {
  const words = pending(db), stamp = found?.stamp ?? ''
  if (!words.length || (failed?.stamp === stamp && Date.now() - failed.at < RETRY_MS)) return
  asking ??= askWords(db, words).then(() => { failed = null }, err => { failed = { stamp, at: Date.now() }; logError('Failed to check album name spelling', err) }).finally(() => { asking = null })
  await asking
}

/** Every album whose name could be tidied, by its number. It never waits: a word not asked about yet is left out. */
export function albumNamesNow(db: Database.Database): Map<string, AlbumSlip> {
  const { suspects } = ready(db)
  const unknown = db.prepare('SELECT 1 FROM title_spelling_word WHERE word = ? AND known = 0'), ok = acceptedWords(db)
  const flagged = new Map(suspects.filter(s => !ok.has(s.key) && unknown.get(s.word)).map(s => [s.key, s]))
  const out = new Map<string, AlbumSlip>()
  for (const { id, title } of albumTitles(db)) {
    const text = title.trim()
    if (!text) continue
    const start = /^\s/.test(title), end = /\s$/.test(title)
    const to = new Map<string, string>(), words: Suspect[] = []
    if (flagged.size) {
      const last = titleWords(title).at(-1), lastKey = last && text.endsWith(last) ? wordKey(counted(last)) : ''
      for (const w of titleWords(title)) {
        const s = flagged.get(wordKey(counted(w)))
        if (!s || to.has(wordKey(w))) continue
        const pick = wordKey(counted(w)) === lastKey && s.longer ? { ...s, suggestion: s.longer, used: s.longerUsed } : s   // a last word cut short is likelier the longer one
        to.set(wordKey(w), pick.suggestion)
        words.push(pick)
      }
    }
    if (start || end || words.length) out.set(id, { stray: start && end ? 'both' : start ? 'start' : end ? 'end' : null, words, shouldRead: respelled(text, to) })
  }
  return out
}

/** What a row says about the name: the evidence for a spelling, and where the extra space is. */
export function slipWhy(s: AlbumSlip): string {
  const words = s.words.map(w => `“${w.suggestion}” is in ${(w.used ?? 0).toLocaleString('en-US')} of your photo titles and album names`)
  const space = s.stray === 'both' ? 'There’s an extra space at the start and at the end' : s.stray ? `There’s an extra space at the ${s.stray}` : ''
  return [...words, space].filter(Boolean).map(t => `${t}.`).join(' ')
}

/** What the SQL test for this check asks: whether an album's name is one to tidy. Set each time the test is written, just before it runs. */
let slips: ReadonlyMap<string, AlbumSlip> = new Map()
export function albumNameTest(db: Database.Database): string { slips = albumNamesNow(db); return 'ff_album_name(a.id) = 1' }
export const isAlbumNameSlip = (id: unknown): number => (typeof id === 'string' && slips.has(id) ? 1 : 0)
export const albumNameSlip = (id: string): AlbumSlip | undefined => slips.get(id)
