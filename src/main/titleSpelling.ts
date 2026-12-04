import type Database from 'better-sqlite3'
import { clearFineReason } from './fineReasons'
import { askSpellChecker } from './spellChecker'
import { respelled, suspectWords, titleWords, wordKey, type Suspect } from '../shared/titleSpelling'

// Health Check > Photos > Misspelled title (#347): the suspected words of your titles, less those the Mac's spell checker knows. The verdicts are kept,
// so the checker is only asked about words it has not seen. A spelling you accept ("This spelling is fine") is accepted in every title that has it.
// Nothing here changes Flickr.

interface Flagged extends Suspect { photos: number }

interface State {
  stamp: string
  suspects: Suspect[]
  flagged: Map<string, Flagged>   // by key: suspected, and unknown to the spell checker
  titles: Set<string>             // every title holding a flagged word
  pending: string[]               // suspected words the checker has not been asked about
}

let on: Database.Database | null = null
let state: State | null = null
let asking: Promise<void> | null = null
let failed: { stamp: string; at: number } | null = null
const RETRY_MS = 5 * 60_000

function tables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS title_spelling_word (word TEXT PRIMARY KEY, known INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS title_spelling_ok (word TEXT PRIMARY KEY, at INTEGER NOT NULL);
  `)
}

const stampOf = (db: Database.Database): string => {
  try { return (db.prepare("SELECT value FROM tag_index_meta WHERE key = 'last_scan_at'").get() as { value: string } | undefined)?.value ?? '' } catch { return '' }
}

function settle(db: Database.Database, s: State, counts: { title: string; n: number }[]): void {
  const verdict = db.prepare('SELECT known FROM title_spelling_word WHERE word = ?')
  s.flagged = new Map(); s.titles = new Set(); s.pending = []
  for (const w of s.suspects) {
    const v = verdict.get(w.word) as { known: number } | undefined
    if (!v) s.pending.push(w.word)
    else if (!v.known) s.flagged.set(w.key, { ...w, photos: 0 })
  }
  if (s.flagged.size === 0) return
  for (const { title, n } of counts) {
    const keys = new Set(titleWords(title).map(wordKey))
    for (const key of keys) { const f = s.flagged.get(key); if (f) { f.photos += n; s.titles.add(title) } }
  }
}

const titleCounts = (db: Database.Database): { title: string; n: number }[] => db.prepare("SELECT title, COUNT(*) AS n FROM photo_meta WHERE title <> '' GROUP BY title").all() as { title: string; n: number }[]

/** The words flagged for the library as it is now. Works from what the spell checker has already answered: it never waits. */
export function spellingNow(db: Database.Database): State {
  if (on !== db) { on = db; state = null; failed = null; tables(db) }
  const stamp = stampOf(db)
  if (state && state.stamp === stamp) return state
  const counts = titleCounts(db)
  state = { stamp, suspects: suspectWords(counts.map(c => c.title)), flagged: new Map(), titles: new Set(), pending: [] }
  settle(db, state, counts)
  syncAccepted(db, state)
  return state
}

/** Whether every suspected word has been put to the spell checker: until then the list is not the whole list. */
export const spellingKnown = (db: Database.Database): boolean => spellingNow(db).pending.length === 0

/** Whether the spell checker could not be asked about the library as it is now. */
export const spellingFailed = (db: Database.Database): boolean => { const s = spellingNow(db); return s.pending.length > 0 && failed?.stamp === s.stamp }

/** Puts any new words to the spell checker. Never throws: after a failure it waits a few minutes, or for a new scan, before asking again. */
export async function askAboutTitles(db: Database.Database): Promise<void> {
  const s = spellingNow(db)
  if (s.pending.length === 0) return
  if (failed && failed.stamp === s.stamp && Date.now() - failed.at < RETRY_MS) return
  asking ??= (async () => {
    try {
      const words = [...s.pending]
      const answers = await askSpellChecker(words)
      const keep = db.prepare('INSERT OR REPLACE INTO title_spelling_word (word, known) VALUES (?, ?)')
      db.transaction(() => { for (const w of words) keep.run(w, answers.get(w) ? 1 : 0) })()
      failed = null
      if (state === s) { settle(db, s, titleCounts(db)); syncAccepted(db, s) }
    } catch (err) {
      failed = { stamp: s.stamp, at: Date.now() }
      console.error('Failed to check title spelling:', err)
    } finally { asking = null }
  })()
  await asking
}

export interface TitleSpellingFix { words: Flagged[]; shouldRead: string }

/** What looks misspelled in one title, and how the title would then read. */
export function spellingFix(db: Database.Database, title: string): TitleSpellingFix | null {
  const s = spellingNow(db)
  if (!s.titles.has(title)) return null
  const words = [...new Set(titleWords(title).map(wordKey))].map(k => s.flagged.get(k)).filter((f): f is Flagged => !!f)
  return words.length ? { words, shouldRead: respelled(title, new Map(words.map(w => [w.key, w.suggestion]))) } : null
}

const acceptedWords = (db: Database.Database): Set<string> => new Set((db.prepare('SELECT word FROM title_spelling_ok').all() as { word: string }[]).map(r => r.word))

// A photo is Marked fine exactly when every flagged word in its title is an accepted spelling. This puts the marks in line, new photos included.
// Returns the photos that lost the mark.
function syncAccepted(db: Database.Database, s: State): string[] {
  const lost: string[] = []
  if (s.titles.size === 0) return lost
  const accepted = acceptedWords(db)
  const fineNow = new Set((db.prepare("SELECT photo_id AS id FROM photo_health_state WHERE condition = 'titleSpelling' AND status = 'fine'").all() as { id: string }[]).map(r => r.id))
  if (accepted.size === 0 && fineNow.size === 0) return lost
  const mark = db.prepare(`INSERT INTO photo_health_state (photo_id, condition, status, updated_at) VALUES (?, 'titleSpelling', 'fine', ?)
    ON CONFLICT(photo_id, condition) DO UPDATE SET status = 'fine', updated_at = excluded.updated_at`)
  const unmark = db.prepare("DELETE FROM photo_health_state WHERE photo_id = ? AND condition = 'titleSpelling' AND status = 'fine'")
  const rows = db.prepare("SELECT photo_id AS id, title FROM photo_meta WHERE title <> ''").all() as { id: string; title: string }[]
  db.transaction(() => {
    for (const { id, title } of rows) {
      if (!s.titles.has(title)) continue
      const keys = titleWords(title).map(wordKey).filter(k => s.flagged.has(k))
      const fine = keys.length > 0 && keys.every(k => accepted.has(k))
      if (fine && !fineNow.has(id)) mark.run(id, Date.now())
      else if (!fine && fineNow.has(id)) { unmark.run(id); lost.push(id) }
    }
  })()
  return lost
}

/** Accepts (or takes back) the spellings flagged in one photo's title, everywhere they appear. */
export function acceptSpelling(db: Database.Database, photoId: string, accept: boolean): void {
  const s = spellingNow(db)
  const title = (db.prepare('SELECT title FROM photo_meta WHERE photo_id = ?').get(photoId) as { title: string } | undefined)?.title ?? ''
  const fix = spellingFix(db, title)
  if (!fix) return
  const add = db.prepare('INSERT OR REPLACE INTO title_spelling_ok (word, at) VALUES (?, ?)')
  const drop = db.prepare('DELETE FROM title_spelling_ok WHERE word = ?')
  db.transaction(() => { for (const w of fix.words) if (accept) add.run(w.key, Date.now()); else drop.run(w.key) })()
  const lost = syncAccepted(db, s)
  // Taking a spelling back also takes back the reason you gave, whichever photo you gave it on
  if (!accept) for (const id of lost) clearFineReason('photos:titleSpelling', id)
}
