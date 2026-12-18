import type Database from 'better-sqlite3'
import { clearFineReason } from './fineReasons'
import { askSpellChecker, spellKey } from './spellChecker'
import { doubledWord, repeatedInTags, withoutRepeat, oneEdit, respelled, startPlace, suspectPlaces, suspectWords, titleWords, wordKey, withPlace, type PlaceSuspect, type Suspect } from '../shared/titleSpelling'
import { logError } from './logSafe'

// Health Check > Photos > Misspelled title (#347): the suspected words of your titles, less those the Mac's spell checker knows, and the places at
// the start of a title that look like a typo of one used much more (#369; the spell checker has no say there). The verdicts are kept, so the checker is
// only asked about words it has not seen. A spelling you accept ("This spelling is fine") is accepted in every title that has it.
// Nothing here changes Flickr.

interface Flagged extends Suspect { photos: number; used: number }   // photos: titles with the flagged spelling. used: titles with the suggested one

interface State {
  stamp: string
  suspects: Suspect[]
  places: Map<string, PlaceSuspect>   // by key: the places that look like typos
  flagged: Map<string, Flagged>   // by key: suspected, and unknown to the spell checker
  titles: Set<string>             // every title holding a flagged word
  pending: string[]               // suspected words the checker has not been asked about
  named: Set<string>              // words your tags repeat (Luna Luna): in a title, part of a name rather than typed twice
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
    CREATE TABLE IF NOT EXISTS spell_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
}

// The spell checker's answers hold for the languages they were given in: choosing other languages (Tune checks, #406) asks again
function sameLanguages(db: Database.Database): void {
  const key = spellKey()
  const was = (db.prepare("SELECT value FROM spell_meta WHERE key = 'title_languages'").get() as { value: string } | undefined)?.value
  if (was === key) return
  db.transaction(() => {
    db.prepare('DELETE FROM title_spelling_word').run()
    db.prepare("INSERT OR REPLACE INTO spell_meta (key, value) VALUES ('title_languages', ?)").run(key)
  })()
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
    else if (!v.known) s.flagged.set(w.key, { ...w, photos: 0, used: 0 })
  }
  for (const { title } of counts) if (doubledWord(title, s.named)) s.titles.add(title)   // a word typed twice (#596): no spell checker needed
  if (s.flagged.size === 0 && s.places.size === 0) return
  for (const { title, n } of counts) {
    const keys = new Set(titleWords(title).map(wordKey))
    for (const key of keys) { const f = s.flagged.get(key); if (f) { f.photos += n; s.titles.add(title) } }
    for (const f of s.flagged.values()) if (keys.has(wordKey(f.suggestion))) f.used += n
    if (placeIn(s, title)) s.titles.add(title)
  }
}

const placeIn = (s: State, title: string): PlaceSuspect | undefined => { const at = startPlace(title); return at ? s.places.get(at.key) : undefined }
/** Everything flagged in one title, as the names "This spelling is fine" keeps: a word by itself, a place with "place:" in front. */
function flaggedIn(s: State, title: string): string[] {
  const place = placeIn(s, title)
  const twice = doubledWord(title, s.named)
  return [...titleWords(title).map(wordKey).filter(k => s.flagged.has(k)), ...(place ? [`place:${place.key}`] : []), ...(twice ? [`twice:${wordKey(twice.word)}`] : [])]
}

// Your tags as typed: the ones that repeat a word name something (Luna Luna), so a title repeating it is left alone
const tagNames = (db: Database.Database): string[] => {
  try { return (db.prepare("SELECT COALESCE(NULLIF(display, ''), name) AS d FROM tag_names WHERE photo_count > 0").all() as { d: string }[]).map(r => r.d) } catch { return [] }
}
const titleCounts = (db: Database.Database): { title: string; n: number }[] => db.prepare("SELECT title, COUNT(*) AS n FROM photo_meta WHERE title <> '' GROUP BY title").all() as { title: string; n: number }[]

/** The words flagged for the library as it is now. Works from what the spell checker has already answered: it never waits. */
export function spellingNow(db: Database.Database): State {
  if (on !== db) { on = db; state = null; failed = null; tables(db) }
  sameLanguages(db)
  const stamp = `${stampOf(db)}|${spellKey()}`
  if (state && state.stamp === stamp) return state
  const counts = titleCounts(db)
  state = { stamp, suspects: suspectWords(counts.map(c => c.title)), places: new Map(suspectPlaces(counts).map(p => [p.key, p])), flagged: new Map(), titles: new Set(), pending: [], named: repeatedInTags(tagNames(db)) }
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
      logError('Failed to check title spelling', err)
    } finally { asking = null }
  })()
  await asking
}

export interface TitleSpellingFix { words: Flagged[]; place?: PlaceSuspect; shouldRead: string; why: string; inTags?: { word: string; photos: number }[] }

// The words of your tags, each with the photos whose tags use it and its usual spelling, so a title fix can name a spelling your tags use (#483)
let tagWords: { stamp: string; words: Map<string, { word: string; photos: number }> } | null = null
function wordsOfTags(db: Database.Database, stamp: string): Map<string, { word: string; photos: number }> {
  if (tagWords?.stamp === stamp) return tagWords.words
  const words = new Map<string, { word: string; photos: number }>()
  try {
    for (const { display, n } of db.prepare('SELECT COALESCE(display, name) AS display, photo_count AS n FROM tag_names WHERE photo_count > 0').all() as { display: string; n: number }[]) {
      for (const w of new Set(titleWords(display))) {
        const k = wordKey(w), had = words.get(k)
        if (!had) words.set(k, { word: w, photos: n }); else had.photos += n
      }
    }
  } catch { /* no library list yet */ }
  tagWords = { stamp, words }
  return words
}
const TAG_ALTERNATIVE_MIN = 10   // a tag word on at least this many photos is worth naming beside the title suggestion
/** Spellings one letter off a flagged word that your tags use often, other than the suggestion itself (Cemeterio: your tags use Cemitério on 31 photos). */
function tagAlternatives(db: Database.Database, s: State, w: Flagged): { word: string; photos: number }[] {
  const out: { word: string; photos: number }[] = []
  for (const [k, v] of wordsOfTags(db, s.stamp)) if (v.photos >= TAG_ALTERNATIVE_MIN && k !== wordKey(w.suggestion) && oneEdit(w.key, k)) out.push(v)
  return out.sort((a, b) => b.photos - a.photos).slice(0, 2)
}
/** The spelling to suggest for a flagged word: your titles' usual spelling, unless your tags use another spelling one letter off on more photos
 *  than the titles use theirs (Horrison: Morrison is in 128 titles, but your tags say Harrison on 393 photos). Then the tags' spelling is
 *  suggested, and the titles' is named as the other choice (UAT 3.30, Clara). */
export function bestSpelling(alternatives: { word: string; photos: number }[], w: { suggestion: string; used: number }): { suggestion: string; fromTags?: { photos: number; titleWord: string; titleUsed: number } } {
  const top = alternatives[0]
  return top && top.photos > w.used ? { suggestion: top.word, fromTags: { photos: top.photos, titleWord: w.suggestion, titleUsed: w.used } } : { suggestion: w.suggestion }
}


const count = (n: number): string => n.toLocaleString('en-US')
/** The evidence for a suggestion, in a sentence: what you write far more often. */
const photosOf = (n: number): string => `${count(n)} photo${n === 1 ? '' : 's'}`
function whyOf(words: Flagged[], place: PlaceSuspect | undefined, inTags: { word: string; photos: number }[] = [], picks: Map<string, ReturnType<typeof bestSpelling>> = new Map()): string {
  const said = [...(place ? [`${count(place.used)} of your titles start “${place.suggestion}”`] : []), ...words.map(w => {
    const pick = picks.get(w.key)
    // When your tags win, the titles' spelling is still named, so you can pick it in Edit title if that's the one you meant
    return pick?.fromTags ? `your tags use “${pick.suggestion}” on ${photosOf(pick.fromTags.photos)}, or “${pick.fromTags.titleWord}” is in ${count(pick.fromTags.titleUsed)} of your titles` : `“${w.suggestion}” is in ${count(w.used)} of your titles`
  })]
  const named = new Set([...picks.values()].filter(p => p.fromTags).map(p => wordKey(p.suggestion)))
  const rest = inTags.filter(t => !named.has(wordKey(t.word)))
  const tags = rest.length ? ` Your tags also use ${rest.map(t => `“${t.word}” (${photosOf(t.photos)})`).join(' and ')}.` : ''
  if (!said.length) return ''
  const line = said.join('; ')
  return `Why: ${line.charAt(0).toUpperCase()}${line.slice(1)}.${tags}`
}

/** What looks misspelled in one title, and how the title would then read. */
export function spellingFix(db: Database.Database, title: string): TitleSpellingFix | null {
  const s = spellingNow(db)
  if (!s.titles.has(title)) return null
  const place = placeIn(s, title)
  const twice = doubledWord(title, s.named)
  const corrected = withoutRepeat(place ? withPlace(title, place.suggestion) : title, s.named)
  // A word the new place already puts right is not said twice
  const left = new Set(titleWords(corrected).map(wordKey))
  const words = [...new Set(titleWords(title).map(wordKey))].filter(k => !place || left.has(k)).map(k => s.flagged.get(k)).filter((f): f is Flagged => !!f)
  if (!words.length && !place && !twice) return null
  const alts = new Map(words.map(w => [w.key, tagAlternatives(db, s, w)]))
  const picks = new Map(words.map(w => [w.key, bestSpelling(alts.get(w.key) ?? [], w)]))
  const inTags = [...alts.values()].flat()
  return { words, ...(place ? { place } : {}), shouldRead: respelled(corrected, new Map(words.map(w => [w.key, picks.get(w.key)?.suggestion ?? w.suggestion]))), why: [whyOf(words, place, inTags, picks), twice ? `\u201c${twice.word}\u201d is typed twice in a row` : ''].filter(Boolean).join(' · '), ...(inTags.length ? { inTags } : {}) }
}

/** The words Misspelled title flags and you haven't accepted, for Possible typos to look for in your tags (#483). */
export function titleTypoWords(db: Database.Database): { key: string; word: string; suggestion: string; photos: number; used: number; inTags: { word: string; photos: number }[]; fromTags?: { photos: number; titleWord: string; titleUsed: number } }[] {
  const s = spellingNow(db)
  if (s.flagged.size === 0) return []
  const ok = acceptedWords(db)
  // Asked each time a tag list is read, so the answer is kept until the titles, the spell checker's answers or the accepted words change (3.30 review)
  const memoKey = `${s.stamp}|${s.flagged.size}|${s.pending.length}|${[...ok].sort().join(',')}`
  if (typoMemo && typoMemo.s === s && typoMemo.key === memoKey) return typoMemo.words
  const words = [...s.flagged.values()].filter(f => !ok.has(f.key)).map(f => {
    const inTags = tagAlternatives(db, s, f), pick = bestSpelling(inTags, f)
    return { key: f.key, word: f.word, suggestion: pick.suggestion, photos: f.photos, used: f.used, inTags: pick.fromTags ? inTags.filter(t => t.word !== pick.suggestion) : inTags, ...(pick.fromTags ? { fromTags: pick.fromTags } : {}) }
  })
  typoMemo = { s, key: memoKey, words }
  return words
}
let typoMemo: { s: State; key: string; words: ReturnType<typeof titleTypoWords> } | null = null
/** Accepts a spelling in every title that has it: a tag with the same word was marked fine (#483). */
export function acceptTitleWord(db: Database.Database, key: string): void {
  const s = spellingNow(db)
  db.prepare('INSERT OR REPLACE INTO title_spelling_ok (word, at) VALUES (?, ?)').run(key, Date.now())
  syncAccepted(db, s)
}
/** Takes back a spelling that a tag's fine mark accepted, for Undo: its titles come back on Misspelled title, without the reasons given on them. */
export function unacceptTitleWord(db: Database.Database, key: string): void {
  const s = spellingNow(db)
  db.prepare('DELETE FROM title_spelling_ok WHERE word = ?').run(key)
  for (const id of syncAccepted(db, s)) clearFineReason('photos:titleSpelling', id)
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
      const keys = flaggedIn(s, title)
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
  if (!spellingFix(db, title)) return
  const add = db.prepare('INSERT OR REPLACE INTO title_spelling_ok (word, at) VALUES (?, ?)')
  const drop = db.prepare('DELETE FROM title_spelling_ok WHERE word = ?')
  db.transaction(() => { for (const key of flaggedIn(s, title)) if (accept) add.run(key, Date.now()); else drop.run(key) })()
  const lost = syncAccepted(db, s)
  // Taking a spelling back also takes back the reason you gave, whichever photo you gave it on
  if (!accept) for (const id of lost) clearFineReason('photos:titleSpelling', id)
}

/** Makes sure the title spelling tables exist (a restore from a backup, #578, writes into them). */
export function ensureTitleSpellingTables(db: Database.Database): void { tables(db) }
