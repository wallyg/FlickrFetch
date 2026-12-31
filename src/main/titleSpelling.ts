import type Database from 'better-sqlite3'
import { clearFineReason } from './fineReasons'
import { askSpellChecker, spellKey } from './spellChecker'
import { straightTitle } from '../shared/straighten'
import { respellOne, respellPlace, doubledWord, repeatedInTags, withoutRepeat, oneEdit, deletes, respelled, letterChanged, startPlace, suspectPlaces, suspectWordSteps, titleWords, wordKey, withPlace, type PlaceSuspect, type Suspect } from '../shared/titleSpelling'
import { logError } from './logSafe'
import { checkTime } from './checkTime'
import { allAtOnce, inSteps, type Steps } from './steps'
import type { AcceptedWord, TitleChoice } from '../shared/types'

// Health Check > Photos > Misspelled title (#347): the suspected words of your titles, less those the Mac's spell checker knows, and the places at
// the start of a title that look like a typo of one used much more (#369; the spell checker has no say there). The verdicts are kept, so the checker is
// only asked about words it has not seen. A spelling you accept ("This spelling is fine") is accepted in every title that has it.
// Nothing here changes Flickr.

interface Flagged extends Suspect { photos: number; used: number; longerUsed: number; titles: number }   // photos: photos with the flagged spelling, titles: different titles. used: photos with the suggested one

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
export function sameLanguages(db: Database.Database): void {
  const key = spellKey()
  const was = (db.prepare("SELECT value FROM spell_meta WHERE key = 'title_languages'").get() as { value: string } | undefined)?.value
  if (was === key) return
  db.transaction(() => {
    db.prepare('DELETE FROM title_spelling_word').run()
    db.prepare("INSERT OR REPLACE INTO spell_meta (key, value) VALUES ('title_languages', ?)").run(key)
  })()
}

const stampOf = (db: Database.Database): string => { try { return checkTime(db, 'last_scan_at') } catch { return '' } }

type Settled = Pick<State, 'flagged' | 'titles' | 'pending'>
/** Which suspected words the spell checker doesn't know, and every title that has one. Put into the state all at once, never half done. */
function* settleSteps(db: Database.Database, s: Pick<State, 'suspects' | 'places' | 'named'>, counts: { title: string; n: number }[]): Steps<Settled> {
  const verdict = db.prepare('SELECT known FROM title_spelling_word WHERE word = ?')
  const flagged = new Map<string, Flagged>(), titles = new Set<string>(), pending: string[] = []
  let i = 0
  for (const w of s.suspects) {
    const v = verdict.get(w.word) as { known: number } | undefined
    if (!v) pending.push(w.word)
    else if (!v.known) flagged.set(w.key, { ...w, photos: 0, used: 0, longerUsed: 0, titles: 0 })
  }
  for (const { title } of counts) { if (++i % 1000 === 0) yield; if (doubledWord(title, s.named)) titles.add(title) }   // a word typed twice (#596): no spell checker needed
  if (flagged.size === 0 && s.places.size === 0) return { flagged, titles, pending }
  const bySuggestion = new Map<string, Flagged[]>(), byLonger = new Map<string, Flagged[]>()
  const file = (m: Map<string, Flagged[]>, word: string, f: Flagged): void => { const k = wordKey(word), l = m.get(k); if (l) l.push(f); else m.set(k, [f]) }
  for (const f of flagged.values()) { file(bySuggestion, f.suggestion, f); if (f.longer) file(byLonger, f.longer, f) }
  for (const { title, n } of counts) {
    if (++i % 500 === 0) yield
    for (const key of new Set(titleWords(title).map(wordKey))) {
      const f = flagged.get(key); if (f) { f.photos += n; f.titles++; titles.add(title) }
      for (const x of bySuggestion.get(key) ?? []) x.used += n
      for (const x of byLonger.get(key) ?? []) x.longerUsed += n
    }
    if (placeIn(s, title)) titles.add(title)
  }
  return { flagged, titles, pending }
}

const placeIn = (s: Pick<State, 'places'>, title: string): PlaceSuspect | undefined => { const at = startPlace(title); return at ? s.places.get(at.key) : undefined }
const PLACE_MARK = 'place:', TWICE_MARK = 'twice:'
/** Everything flagged in one title, as the names "This spelling is fine" keeps: a word by itself, a place with "place:" in front. */
function flaggedIn(s: State, title: string): string[] {
  const place = placeIn(s, title)
  const twice = doubledWord(title, s.named)
  return [...titleWords(title).map(wordKey).filter(k => s.flagged.has(k)), ...(place ? [PLACE_MARK + place.key] : []), ...(twice ? [TWICE_MARK + wordKey(twice.word)] : [])]
}

// Your tags as typed: the ones that repeat a word name something (Luna Luna), so a title repeating it is left alone
const tagNames = (db: Database.Database): string[] => {
  try { return (db.prepare("SELECT COALESCE(NULLIF(display, ''), name) AS d FROM tag_names WHERE photo_count > 0").all() as { d: string }[]).map(r => r.d) } catch { return [] }
}
export const titleCounts = (db: Database.Database): { title: string; n: number }[] => db.prepare("SELECT title, COUNT(*) AS n FROM photo_meta WHERE title <> '' GROUP BY title").all() as { title: string; n: number }[]

/** The words flagged for the library as it is now. Works from what the spell checker has already answered: it never waits. */
export function spellingNow(db: Database.Database): State {
  if (on !== db) { on = db; state = null; failed = null; tables(db) }
  sameLanguages(db)
  const stamp = `${stampOf(db)}|${spellKey()}`
  if (state && state.stamp === stamp) return state
  state = allAtOnce(stateSteps(db, stamp))
  syncAccepted(db, state)
  return state
}
function* stateSteps(db: Database.Database, stamp: string): Steps<State> {
  const counts = titleCounts(db)
  yield
  const suspects = yield* suspectWordSteps(counts.map(c => c.title))
  const places = new Map(suspectPlaces(counts).map(p => [p.key, p]))
  yield
  const found = { suspects, places, named: repeatedInTags(tagNames(db)) }
  yield
  return { stamp, ...found, ...(yield* settleSteps(db, found, counts)) }
}
/** After an update, before its answers are shown (#746): the flagged words worked out a little at a time. Gives what puts them in place, or null when
 *  nobody has asked for them yet, so there is nothing to keep fresh. */
export function* freshSpelling(db: Database.Database, stamp: string): Steps<(() => void) | null> {
  if (on !== db || !state) return null
  const next = yield* stateSteps(db, `${stamp}|${spellKey()}`)
  return () => { if (on === db) { state = next; syncAccepted(db, next) } }
}

/** Whether every suspected word has been put to the spell checker: until then the list is not the whole list. */
export const spellingKnown = (db: Database.Database): boolean => spellingNow(db).pending.length === 0

/** Whether the spell checker could not be asked about the library as it is now. */
export const spellingFailed = (db: Database.Database): boolean => { const s = spellingNow(db); return s.pending.length > 0 && failed?.stamp === s.stamp }

/** Asks the Mac about these words and keeps its answers. */
export async function askWords(db: Database.Database, words: string[]): Promise<void> {
  const answers = await askSpellChecker(words)
  const keep = db.prepare('INSERT OR REPLACE INTO title_spelling_word (word, known) VALUES (?, ?)')
  db.transaction(() => { for (const w of words) keep.run(w, answers.get(w) ? 1 : 0) })()
}

/** Puts any new words to the spell checker. Never throws: after a failure it waits a few minutes, or for a new scan, before asking again. */
export async function askAboutTitles(db: Database.Database): Promise<void> {
  const s = spellingNow(db)
  if (s.pending.length === 0) return
  if (failed && failed.stamp === s.stamp && Date.now() - failed.at < RETRY_MS) return
  asking ??= (async () => {
    try {
      await askWords(db, [...s.pending])
      failed = null
      const settled = state === s ? await inSteps(settleSteps(db, s, titleCounts(db)), () => on !== db || state !== s) : null
      if (settled) { Object.assign(s, settled.value); syncAccepted(db, s) }
    } catch (err) {
      failed = { stamp: s.stamp, at: Date.now() }
      logError('Failed to check title spelling', err)
    } finally { asking = null }
  })()
  await asking
}

/** For the edit card: filled has only the fixes that are sure; guess adds the less certain ones, for a button; card says why for each, leaving out words offered as two buttons. */
export interface TitleSpellingFix { filled: string; guess?: string; card: { why?: string; guessWhy?: string; tagsToo?: string }; sure: boolean; choices: TitleChoice[]; open: string; words: Flagged[]; place?: PlaceSuspect; shouldRead: string; why: string; inTags?: { word: string; photos: number }[] }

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
  const words = wordsOfTags(db, s.stamp), key = `${w.key}|${wordKey(w.suggestion)}`
  if (near?.words !== words) {
    // Each tag word filed under itself and itself less each letter, so a near one is found without comparing with every tag word (Vera, 3.42)
    const by = new Map<string, string[]>()
    for (const [k, v] of words) if (v.photos >= TAG_ALTERNATIVE_MIN) for (const part of new Set([k, ...deletes(k)])) { const l = by.get(part); if (l) l.push(k); else by.set(part, [k]) }
    near = { words, by, found: new Map() }
  }
  const had = near.found.get(key)
  if (had) return had
  const by = near.by, close = new Set([w.key, ...deletes(w.key)].flatMap(part => by.get(part) ?? []))
  const out: { word: string; photos: number }[] = []
  for (const k of close) if (k !== wordKey(w.suggestion) && oneEdit(w.key, k)) out.push(words.get(k)!)
  const top = out.sort((a, b) => b.photos - a.photos).slice(0, 2)
  near.found.set(key, top)
  return top
}
let near: { words: ReturnType<typeof wordsOfTags>; by: Map<string, string[]>; found: Map<string, { word: string; photos: number }[]> } | null = null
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
const tagsAlso = (words: { word: string; photos: number }[]): string => `Your tags also use ${words.map(t => `“${t.word}” (${photosOf(t.photos)})`).join(' and ')}.`
function whyOf(words: Flagged[], place: PlaceSuspect | undefined, inTags: { word: string; photos: number }[] = [], picks: Map<string, ReturnType<typeof bestSpelling>> = new Map()): string {
  const said = [...(place ? [`${count(place.used)} of your titles start “${place.suggestion}”`] : []), ...words.map(w => {
    const pick = picks.get(w.key)
    // When your tags win, the titles' spelling is still named, so you can pick it in Edit title if that's the one you meant
    return pick?.fromTags ? `“${w.word}” could be “${pick.suggestion}” (a tag on ${photosOf(pick.fromTags.photos)}) or “${pick.fromTags.titleWord}” (in ${count(pick.fromTags.titleUsed)} of your titles)` : `“${w.suggestion}” is in ${count(w.used)} of your titles${w.repeat ? `, and “${w.word}” is in ${count(w.photos)}` : ''}`
  })]
  const named = new Set([...picks.values()].filter(p => p.fromTags).map(p => wordKey(p.suggestion)))
  const rest = inTags.filter(t => !named.has(wordKey(t.word)))
  const tags = rest.length ? ` ${tagsAlso(rest)}` : ''
  if (!said.length) return ''
  const line = said.join('; ')
  return `Why: ${line.charAt(0).toUpperCase()}${line.slice(1)}.${tags}`
}

/** What looks misspelled in one title, and how the title would then read. keep: leave out the spellings you accepted (the edit card's fix). live: how many
 *  photos have each word now, so a title fixed since the last library update isn't counted (#594). */
export function spellingFix(db: Database.Database, title: string, keep = false, live?: ReadonlyMap<string, number>): TitleSpellingFix | null {
  const s = spellingNow(db)
  if (!s.titles.has(title)) return null
  const ok = keep ? acceptedWords(db) : new Set<string>()
  const found = placeIn(s, title), place = found && !ok.has(PLACE_MARK + found.key) ? found : undefined
  const pair = doubledWord(title, s.named), twice = pair && !ok.has(TWICE_MARK + wordKey(pair.word)) ? pair : null
  const placed = place ? withPlace(title, place.suggestion) : title
  const corrected = twice ? withoutRepeat(placed, s.named) : placed
  // A word the new place already puts right is not said twice
  const left = new Set(titleWords(corrected).map(wordKey))
  // The last word of a title may be a longer one cut off: then the longer word is the likelier fix (Hollyw: Hollywood, not Holly)
  const last = titleWords(title).at(-1), lastKey = last && title.trimEnd().endsWith(last) ? wordKey(last) : ''
  const words = [...new Set(titleWords(title).map(wordKey))].filter(k => !place || left.has(k)).map(k => s.flagged.get(k)).filter((f): f is Flagged => !!f && !ok.has(f.key))
    .map(f => (f.key === lastKey && f.longer ? { ...f, suggestion: f.longer, used: f.longerUsed } : f)).map(f => ({ ...f, photos: live?.get(f.key) ?? f.photos }))
  if (!words.length && !place && !twice) return null
  const alts = new Map(words.map(w => [w.key, tagAlternatives(db, s, w)]))
  const picks = new Map(words.map(w => [w.key, bestSpelling(alts.get(w.key) ?? [], w)]))
  const inTags = [...alts.values()].flat()
  const to = new Map(words.map(w => [w.key, picks.get(w.key)?.suggestion ?? w.suggestion]))
  const choices = words.flatMap((w): TitleChoice[] => { const p = picks.get(w.key); return p?.fromTags ? [{ key: w.key, word: w.word, options: [{ word: p.suggestion, photos: p.fromTags.photos, where: 'tags' }, { word: p.fromTags.titleWord, photos: p.fromTags.titleUsed, where: 'titles' }] }] : [] })
  const letter = (w: Flagged): boolean => letterChanged(w.key, wordKey(to.get(w.key)!))
  const sure = !place?.repeat && !words.some(letter)
  const single = words.filter(w => !choices.some(c => c.key === w.key))
  const open = respelled(corrected, new Map([...to].filter(([k]) => !choices.some(c => c.key === k))))   // every fix but the words that have a choice
  // One letter changed for another is more often two real names than a slip (22 slips in 72, Dana's trial), so the card never fills it in (Clara, 3.42)
  const start = place?.repeat ? title : placed
  const filled = respelled(twice ? withoutRepeat(start, s.named) : start, new Map(single.filter(w => !letter(w)).map(w => [w.key, to.get(w.key)!])))
  const doubled = twice ? `\u201c${twice.word}\u201d is typed twice in a row` : ''
  // The card says each reason beside the fix it is for: the sure ones under the old title, the less certain one by its button. Other spellings in your tags wait in the hover.
  const surely = [whyOf(single.filter(w => !letter(w)), place?.repeat ? undefined : place, [], picks), doubled && `Why: ${doubled}.`].filter(Boolean).join(' ')
  const maybe = whyOf(single.filter(letter), place?.repeat ? place : undefined, [], picks), others = single.flatMap(w => alts.get(w.key) ?? [])
  const card = { ...(surely ? { why: surely } : {}), ...(maybe ? { guessWhy: maybe } : {}), ...((surely || maybe) && others.length ? { tagsToo: tagsAlso(others) } : {}) }
  return { filled, ...(open !== filled ? { guess: open } : {}), card, sure, choices, open, words, ...(place ? { place } : {}), shouldRead: respelled(corrected, to), why: [whyOf(words, place, inTags, picks), doubled].filter(Boolean).join(' · '), ...(inTags.length ? { inTags } : {}) }
}

/** One misspelling that can be put right in every title that has it (#594). photos: how many titles would change. unsure: one letter for another, often two real names.
 *  options: it has more than one likely spelling, so none is filled in and you pick or type one (#755); to is then only the first of them. */
export interface WordFix { key: string; word: string; to: string; unsure: boolean; photos: number; place?: true; options?: string[] }
/** Every misspelled word in these titles (what Misspelled title lists now, To review and In plan): how many photos have it, and the fix, when it has one right
 *  answer in all of them, or several likely spellings to pick from (#755): one from your tags and one from your titles, or a word cut off at the end of a title
 *  (Hollyw: Holly or Hollywood). No fix for a word you accepted, one its place name reads another way, or one whose suggestion is itself flagged (Vera,
 *  docs/reviews/security-3.42-word-fix.md). */
export function lookAtWords(db: Database.Database, rows: readonly { title: string }[]): { live: Map<string, number>; fixes: Map<string, WordFix> } {
  const s = spellingNow(db), ok = acceptedWords(db)
  const live = new Map<string, number>(), offers = new Map<string, { to: Set<string>; pick: boolean; no: boolean }>()   // pick: more than one likely spelling, even in one title. no: no fix at all
  const titles = new Map<string, number>()
  for (const r of rows) titles.set(r.title, (titles.get(r.title) ?? 0) + 1)
  const wordsOf = new Map<string, string[]>()
  for (const [title, n] of titles) {
    const typed = titleWords(title), keys = [...new Set(typed.map(wordKey))].filter(k => s.flagged.has(k) && !ok.has(k))
    if (!keys.length) continue
    wordsOf.set(title, keys)
    const last = typed.at(-1), lastKey = last && title.trimEnd().endsWith(last) ? wordKey(last) : ''
    const place = placeIn(s, title), placed = place && !ok.has(PLACE_MARK + place.key) ? new Set(titleWords(withPlace(title, place.suggestion)).map(wordKey)) : null
    for (const key of keys) {
      live.set(key, (live.get(key) ?? 0) + n)
      const f = s.flagged.get(key) as Flagged
      const w = key === lastKey && f.longer ? { ...f, suggestion: f.longer, used: f.longerUsed } : f
      const pick = bestSpelling(tagAlternatives(db, s, w), w), to = straightTitle(pick.suggestion)
      const likely = (pick.fromTags ? [to, straightTitle(pick.fromTags.titleWord), ...tagAlternatives(db, s, w).map(t => straightTitle(t.word))] : [to]).filter(t => !s.flagged.has(wordKey(t)))
      const elsewhere = placed !== null && !placed.has(key) && !likely.some(t => placed.has(wordKey(t)))   // the place's own fix puts another word there
      const had = offers.get(key) ?? { to: new Set<string>(), pick: false, no: false }
      for (const t of likely) had.to.add(t)
      offers.set(key, { to: had.to, pick: had.pick || !!pick.fromTags, no: had.no || elsewhere || !likely.length })
    }
  }
  const fixes = new Map<string, WordFix>()
  for (const [key, o] of offers) {
    const [to] = o.to, many = o.pick || o.to.size > 1
    if (!o.no) fixes.set(key, { key, word: (s.flagged.get(key) as Flagged).word, to, unsure: !many && letterChanged(key, wordKey(to)), photos: 0, ...(many ? { options: [...o.to] } : {}) })
  }
  // A misspelled place has its own fix, unless a word's fix already puts it right (3.42 UAT). None when the place suggested is itself flagged
  for (const [title, n] of titles) {
    const place = placeIn(s, title), key = place && PLACE_MARK + place.key
    if (!place || !key || ok.has(key)) continue
    live.set(key, (live.get(key) ?? 0) + n)
    if (!fixes.has(key)) {
      const byWord = [...fixes.values()].some(f => { const p = f.place || f.options ? null : respellOne(place.place, f.word, f.to); return !!p && 'after' in p && p.after === place.suggestion })
      if (byWord || s.places.has(startPlace(`${place.suggestion}: `)?.key ?? '') || titleWords(place.suggestion).some(w => s.flagged.has(wordKey(w)))) continue
      fixes.set(key, { key, word: place.place, to: straightTitle(place.suggestion), unsure: !!place.repeat, photos: 0, place: true })
    }
    const f = fixes.get(key) as WordFix, plan = respellPlace(title, f.word, f.to)
    if (plan && 'after' in plan) f.photos += n
  }
  for (const [title, keys] of wordsOf) for (const k of keys) { const f = fixes.get(k), plan = f && respellOne(title, f.word, f.to); if (f && plan && 'after' in plan) f.photos += titles.get(title) as number }
  return { live, fixes }
}
/** Whether a typed spelling is one you use or the Mac knows: false says so above the titles, and it can still be used, because a name is often in no
 *  dictionary (#755). Each word is looked for in your titles and tags first. The Mac's answer isn't kept. Null when the Mac can't be asked. */
export async function spellingUsed(db: Database.Database, spelling: string): Promise<boolean | null> {
  const s = spellingNow(db), tags = wordsOfTags(db, s.stamp), unknown = new Set<string>()
  if (titlesWords?.stamp !== s.stamp) {
    const made = await inSteps(titleWordSteps(db), () => on !== db)
    if (!made) return null
    titlesWords = { stamp: s.stamp, words: made.value }
  }
  for (const w of titleWords(spelling)) if (!titlesWords.words.has(wordKey(w)) && !tags.has(wordKey(w))) unknown.add(w)
  if (!unknown.size) return true
  try { const said = await askSpellChecker([...unknown]); return [...unknown].every(w => said.get(w)) } catch { return null }
}
function* titleWordSteps(db: Database.Database): Steps<Set<string>> {
  const all = new Set<string>()
  let i = 0
  for (const { title } of titleCounts(db)) { if (++i % 1000 === 0) yield; for (const w of titleWords(title)) all.add(wordKey(w)) }
  return all
}
let titlesWords: { stamp: string; words: Set<string> } | null = null   // every word of your titles, until the next library update
/** What names a place's fix in lookAtWords and in the spellings you accepted. */
export const placeFixKey = (place: string): string => PLACE_MARK + (startPlace(`${place}: `)?.key ?? '')
/** The misspelled words of one title, and its place, that you haven't accepted. */
export function wordsToFix(db: Database.Database, title: string): string[] {
  const s = spellingNow(db), ok = acceptedWords(db)
  const place = placeIn(s, title)
  return [...[...new Set(titleWords(title).map(wordKey))].filter(k => s.flagged.has(k)), ...(place ? [PLACE_MARK + place.key] : [])].filter(k => !ok.has(k))
}
/** Whether you have said this spelling is right. */
export const isAccepted = (db: Database.Database, word: string, place = false): boolean => { tables(db); return acceptedWords(db).has(place ? placeFixKey(word) : wordKey(word)) }

/** The words Misspelled title flags and you haven't accepted, for Possible typos to look for in your tags (#483). */
export function titleTypoWords(db: Database.Database): { key: string; word: string; suggestion: string; photos: number; used: number; inTags: { word: string; photos: number }[]; fromTags?: { photos: number; titleWord: string; titleUsed: number } }[] {
  const s = spellingNow(db)
  if (s.flagged.size === 0) return []
  const ok = acceptedWords(db)
  // Asked each time a tag list is read, so the answer is kept until the titles, the spell checker's answers or the accepted words change (3.30 review)
  const memoKey = `${s.stamp}|${s.flagged.size}|${s.pending.length}|${[...ok].sort().join(',')}`
  if (typoMemo && typoMemo.s === s && typoMemo.key === memoKey) return typoMemo.words
  const words = [...s.flagged.values()].filter(f => !f.repeat && !ok.has(f.key)).map(f => {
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
  spellingFine.forEach(cb => cb())
}
/** Told when a misspelling is marked as right, so a fix of it that waits in the queue leaves it (3.44). */
export const spellingFine: (() => void)[] = []
/** Takes back a spelling that a tag's fine mark accepted, for Undo: its titles come back on Misspelled title, without the reasons given on them. */
export function unacceptTitleWord(db: Database.Database, key: string): void {
  const s = spellingNow(db)
  db.prepare('DELETE FROM title_spelling_ok WHERE word = ?').run(key)
  for (const id of syncAccepted(db, s)) clearFineReason('photos:titleSpelling', id)
}

export const acceptedWords = (db: Database.Database): Set<string> => new Set((db.prepare('SELECT word FROM title_spelling_ok').all() as { word: string }[]).map(r => r.word))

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

/** The spellings you said are right, newest first, each as your titles have it and on how many photos (#515). */
export function acceptedList(db: Database.Database): AcceptedWord[] {
  const s = spellingNow(db)
  const rows = db.prepare('SELECT word, at FROM title_spelling_ok ORDER BY at DESC, word').all() as { word: string; at: number }[]
  if (!rows.length) return []
  const out = new Map(rows.map(r => [r.word, { key: r.word, word: '', kind: r.word.startsWith(PLACE_MARK) ? 'place' as const : r.word.startsWith(TWICE_MARK) ? 'twice' as const : 'word' as const, photos: 0, at: r.at }]))
  for (const { title, n } of titleCounts(db)) {
    if (!s.titles.has(title)) continue
    const place = placeIn(s, title), twice = doubledWord(title, s.named)
    if (place) { const e = out.get(PLACE_MARK + place.key); if (e) { e.photos += n; e.word ||= place.place } }
    if (twice) { const e = out.get(TWICE_MARK + wordKey(twice.word)); if (e) { e.photos += n; e.word ||= twice.word } }
    const seen = new Set<string>()
    for (const w of titleWords(title)) { const k = wordKey(w), e = out.get(k); if (e && !seen.has(k)) { seen.add(k); e.photos += n; e.word ||= w } }
  }
  for (const e of out.values()) e.word ||= s.flagged.get(e.key)?.word ?? e.key.replace(/^(?:place|twice):/, '')
  return [...out.values()]
}
/** Takes one accepted spelling back: its titles are listed again. Returns how many photos came back. */
export function forgetAccepted(db: Database.Database, key: string): number {
  const s = spellingNow(db)
  db.prepare('DELETE FROM title_spelling_ok WHERE word = ?').run(key)
  const lost = syncAccepted(db, s)
  for (const id of lost) clearFineReason('photos:titleSpelling', id)
  return lost.length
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
