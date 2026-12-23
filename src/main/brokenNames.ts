import type Database from 'better-sqlite3'
import type { AuditBroken, AuditConfidence, BrokenKind } from '../shared/types'
import { decodeEntities } from '../shared/description'
import { KIND_WORDS } from '../shared/brokenNames'

// Names broken into pieces (#690, 3.40): names you usually type as one tag that ended up as several, because the quotation marks were missing or in the
// wrong place. Rule P (Dana, docs/reviews/data-690-start.md): everything is learned from the person's own tags, and nothing is tuned to one library.
//   split  "Orange" + "County"                 a name typed as separate one-word tags
//   cut    "Avenue Central"                    the end of one name joined to the start of the next
//   wrong  "Paul Schrader taxi" + "driver"     a word joined to the wrong tag, when the joined pair is one of your own tags
//   loose  "Register"                          a word you almost only use inside longer tags; it never lists a photo by itself
// Worked out in small steps (a generator), so the window never waits for it, and only the photos of the tags that could matter are read.

export const NAME_MIN = 5          // a name is yours: a tag of 2+ words on at least this many photos
export const RARE_MAX = 20         // a cut or wrong tag is on at most this many photos
const MIDDLE_MIN = 20              // a word left between two cut names is a one-word tag on at least this many photos
const LOOSE_MIN = 200, LOOSE_RATIO = 100   // a loose word is inside longer tags on this many photos, and on 100 times as many as alone
const SPLIT_SHARE = 0.5            // at least half the photos with the rarest piece alone have all the pieces
const SPLIT_HABIT = 2              // the name (inside a tag) is on at least twice as many photos as the rarest piece alone
const ORDER_HABIT = 2      // a name whose words are on this many times more photos in another order is that name, turned around
const DAYS_FEW = 3                 // uploaded on at most 3 days, or at most a third as many days as photos: spread out, it's a habit, not a slip
const PAIR_MIN = 2, PAIR_HABIT = 2
const PIECES_MIN = 3               // a photo listed for loose words alone has at least this many
const SMALL = new Set('of the de la le les du des del della di da and y et van von der den el los las a an in on at for by with to e'.split(' '))

export interface BrokenDraft {
  category: 'broken'; tag: string; display: string; count: number; confidence: AuditConfidence
  replacement: string; evidence: string; spellings: string[]; broken: AuditBroken
}
export interface BrokenResult { drafts: BrokenDraft[]; photoIds: [string, string[]][]; tags: string[] }

/** A tag's words: lower case, letters and digits only ("U.S. National" → us, national). */
export const tagWords = (s: string): string[] => s.split(/\s+/).map(w => w.toLowerCase().replace(/[^\p{L}\p{N}_]/gu, '')).filter(Boolean)
const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const allLower = (s: string): boolean => s === s.toLowerCase() && s !== s.toUpperCase()
const hasLetter = (s: string): boolean => /\p{L}/u.test(s)
const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Arabic', 'Hebrew', 'Thai', 'Devanagari', 'Armenian', 'Georgian'].map(n => new RegExp(`\\p{Script=${n}}`, 'u'))
const alphabet = (w: string): number => { const c = /\p{L}/u.exec(w)?.[0]; return c === undefined ? -1 : SCRIPTS.findIndex(r => r.test(c)) }
const inARow = (words: readonly string[], text: readonly string[]): boolean => ` ${text.join(' ')} `.includes(` ${words.join(' ')} `)
const localDay = (seconds: number | null): string => { if (!seconds) return ''; const d = new Date(seconds * 1000); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` }

interface Tag { id: number; name: string; shown: string; words: string[]; key: string; count: number }
interface Name { words: string[]; key: string; count: number; shown: string }
interface Photo { id: string; title: string; day: string; tags: Tag[] }

export function* findBrokenNames(db: Database.Database): Generator<void, BrokenResult> {
  // ── What the person's tags say ──
  const tags = new Map<number, Tag>()
  const names = new Map<string, Name>()                 // every run of 2+ words some tag spells, on its most used tag
  const single = new Map<string, Tag[]>()               // one-word tags by their word
  const rows = db.prepare('SELECT id, name, COALESCE(display, name) AS display, photo_count AS n FROM tag_names WHERE photo_count > 0').all() as { id: number; name: string; display: string; n: number }[]
  for (let i = 0; i < rows.length; i++) {
    if (i % 4000 === 3999) yield
    const r = rows[i]
    if (/^[\p{L}\p{N}_]+:[\p{L}\p{N}_]+=/u.test(r.display)) continue
    const words = tagWords(r.display)
    const t: Tag = { id: r.id, name: r.name, shown: r.display.replace(/^[“”]+|[“”]+$/g, ''), words, key: words.join(' '), count: r.n }
    tags.set(t.id, t)
    if (words.length === 1) { const l = single.get(words[0]); if (l) l.push(t); else single.set(words[0], [t]) }
    else if (words.length > 1) { const n = names.get(t.key); if (!n || t.count > n.count) names.set(t.key, { words, key: t.key, count: t.count, shown: t.shown }) }
  }
  yield
  const yours = [...names.values()].filter(n => n.count >= NAME_MIN)
  const isYours = new Set(yours.map(n => n.key))
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V): void => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }
  const partsOf = (words: readonly string[], add: (part: string) => void): void => {
    for (let a = 0; a < words.length; a++) for (let b = a + 2; b <= words.length; b++) if (a > 0 || b < words.length) add(words.slice(a, b).join(' '))
  }
  const endsWith = new Map<string, Name[]>(), startsWith = new Map<string, Name[]>(), parts = new Set<string>()
  for (let i = 0; i < yours.length; i++) {
    if (i % 4000 === 3999) yield
    const n = yours[i]
    for (let k = 1; k < n.words.length; k++) { push(endsWith, n.words.slice(k).join(' '), n); push(startsWith, n.words.slice(0, k).join(' '), n) }
    partsOf(n.words, p => parts.add(p))
  }
  yield
  const mostAlone = (w: string): number => Math.max(0, ...(single.get(w) ?? []).map(t => t.count))

  // ── Photos, read only when a tag of theirs could matter ──
  const ofTag = db.prepare('SELECT tp.photo_id FROM tag_photo tp JOIN photo_meta m ON m.photo_id = tp.photo_id WHERE tp.tag_id = ?').pluck()
  const tagPhotos = new Map<number, string[]>()
  const photosOf = (t: Tag): string[] => { let l = tagPhotos.get(t.id); if (!l) tagPhotos.set(t.id, l = ofTag.all(t.id) as string[]); return l }
  const ofPhoto = db.prepare('SELECT tag_id FROM tag_photo WHERE photo_id = ?').pluck()
  const metaOf = db.prepare('SELECT title, date_upload AS up FROM photo_meta WHERE photo_id = ?')
  const photos = new Map<string, Photo>()
  const photo = (id: string): Photo => {
    let p = photos.get(id)
    if (!p) {
      const m = metaOf.get(id) as { title: string | null; up: number | null } | undefined
      photos.set(id, p = { id, title: m?.title ?? '', day: localDay(m?.up ?? null), tags: (ofPhoto.all(id) as number[]).map(t => tags.get(t)).filter((t): t is Tag => !!t && t.words.length > 0) })
    }
    return p
  }
  // ── Which name was meant (Dana, docs/reviews/data-690-meant.md): a wrong suggestion is copied onto photos, so a name needs support on the photo itself ──
  const describe = db.prepare('SELECT description FROM photo_meta WHERE photo_id = ?').pluck()
  const texts = new Map<string, string>()                // a photo's title and description as plain words, accents ignored
  const textOf = (p: Photo): string => {
    let x = texts.get(p.id)
    if (x === undefined) {
      const said = decodeEntities(String(describe.get(p.id) ?? '').replace(/<[^>]+>/g, ' '))
      texts.set(p.id, x = ` ${[...tagWords(p.title), '|', ...tagWords(said)].map(fold).join(' ')} `)
    }
    return x
  }
  const inText = (p: Photo, words: readonly string[]): boolean => textOf(p).includes(` ${words.map(fold).join(' ')} `)
  const looksBroken = (u: Tag): boolean => u.words.length > 1 && u.count <= RARE_MAX && !isYours.has(u.key) && !parts.has(u.key)
  const mainWords = (w: readonly string[]): number => w.filter(x => !SMALL.has(x)).length
  /** The best supported name for one side of a cut tag: every other word of it is a piece on the photo (Flickr never keeps "of" or "the" alone, so small
   *  words are excused; the outermost may be the edge of another broken tag), and the photo doesn't have the name already. Null when none is. */
  const bestName = (p: Photo, t: Tag, list: Name[], side: 'first' | 'second', k: number, not?: Name): Name | null => {
    const one = new Set<string>(), edge = new Set<string>(), whole = new Set<string>()
    for (const u of p.tags) {
      if (u === t) continue
      whole.add(u.key)
      if (u.words.length === 1) one.add(u.words[0])
      else if (looksBroken(u)) edge.add(side === 'first' ? u.words[u.words.length - 1] : u.words[0])
    }
    const ok = list.filter(n => {
      if (n === not || whole.has(n.key)) return false
      const rest = side === 'first' ? n.words.slice(0, -k) : n.words.slice(k), outer = side === 'first' ? 0 : rest.length - 1
      return rest.every((w, i) => SMALL.has(w) || one.has(w) || (i === outer && edge.has(w)))
    })
    if (ok.length < 2) return ok[0] ?? null
    return ok.map(n => ({ n, said: Number(inText(p, n.words)), long: mainWords(n.words) })).sort((x, y) => y.said - x.said || y.long - x.long || y.n.count - x.n.count)[0].n
  }
  let steps = 0
  const due = (): boolean => ++steps % 100 === 0

  // ── 1. Cut and joined ──
  interface Cut { a: Name | null; middle: string[]; b: Name | null }
  const cutOn = new Map<string, Map<Tag, Cut>>()
  const put = <V>(m: Map<string, Map<Tag, V>>, id: string, t: Tag, v: V): void => { let x = m.get(id); if (!x) m.set(id, x = new Map()); x.set(t, v) }
  for (const t of tags.values()) {
    const w = t.words
    if (w.length < 2 || t.count > RARE_MAX || isYours.has(t.key) || parts.has(t.key)) continue
    const splits: { head: string[]; middle: string[]; tail: string[] }[] = []
    for (let i = 1; i < w.length; i++) {
      if (!endsWith.has(w.slice(0, i).join(' '))) continue
      for (let j = i; j < w.length; j++) if (startsWith.has(w.slice(j).join(' ')) && w.slice(i, j).every(m => mostAlone(m) >= MIDDLE_MIN)) splits.push({ head: w.slice(0, i), middle: w.slice(i, j), tail: w.slice(j) })
    }
    if (splits.length === 0) continue
    const own = [...w].sort().join(' ')
    const other = (n: Name): boolean => n.words.length !== w.length || [...n.words].sort().join(' ') !== own
    for (const id of photosOf(t)) {
      if (due()) yield
      const p = photo(id)
      if (inARow(w, tagWords(p.title))) continue   // the title writes it that way: a real name
      const last = new Set<string>(), first = new Set<string>()
      for (const u of p.tags) if (u !== t) { last.add(u.words[u.words.length - 1]); first.add(u.words[0]) }
      let found: Cut | null = null   // the first split that gives both names, else the first that gives one, else no name at all
      for (const s of splits) {
        const as = endsWith.get(s.head.join(' '))!.filter(a => last.has(a.words[a.words.length - s.head.length - 1]) && other(a)).sort((x, y) => y.count - x.count)
        if (as.length === 0) continue
        const bs = startsWith.get(s.tail.join(' '))!.filter(b => first.has(b.words[s.tail.length]) && other(b)).sort((x, y) => y.count - x.count)
        if (!as.some(a => bs.some(b => b !== a))) continue
        const a = bestName(p, t, as, 'first', s.head.length), b = bestName(p, t, bs, 'second', s.tail.length, a ?? undefined)
        const hit: Cut = { a, middle: s.middle, b }
        if (a && b) { found = hit; break }
        if (!found || (!found.a && !found.b && (a || b))) found = hit
      }
      if (found) put(cutOn, id, t, found)
    }
  }
  yield

  // ── 2. Split into one-word tags ──
  // The same words in another order are the same pieces, so the order you use most is the one suggested: Historic District, not a stray District historic (3.40)
  const inOrder = (n: Name): string => [...n.words].sort().join(' ')
  const most = new Map<string, Name>()
  for (const n of yours) if (n.words.length <= 4 && n.count > (most.get(inOrder(n))?.count ?? 0)) most.set(inOrder(n), n)
  const usual = (n: Name): Name => { const m = most.get(inOrder(n))!; return m.count >= ORDER_HABIT * n.count ? m : n }
  const candidates = yours.filter(n => n.words.length <= 4 && new Set(n.words).size === n.words.length && n.words.every(w => single.has(w)))
  const wanted = new Set(candidates.map(n => n.key))
  const holding = new Map<string, Tag[]>()              // the tags that write the name's words in a row
  for (const t of tags.values()) {
    if (t.words.length < 2) continue
    const got = new Set<string>()
    for (let a = 0; a < t.words.length; a++) for (let b = a + 2; b <= Math.min(t.words.length, a + 4); b++) { const k = t.words.slice(a, b).join(' '); if (wanted.has(k)) got.add(k) }
    for (const k of got) push(holding, k, t)
  }
  yield
  const aloneSets = new Map<string, Set<string>>()
  const alone = (w: string): Set<string> => { let s = aloneSets.get(w); if (!s) aloneSets.set(w, s = new Set((single.get(w) ?? []).flatMap(photosOf))); return s }
  const splitOn = new Map<string, Map<Name, Tag[]>>()
  for (const n of candidates) {
    // Cheap test first, on the counts alone: the name has to be used whole at least twice as often as its rarest piece
    const rarest = Math.min(...n.words.map(mostAlone))
    if ((holding.get(n.key) ?? []).reduce((s, t) => s + t.count, 0) < SPLIT_HABIT * rarest) continue
    if (due()) yield
    const sets = n.words.map(alone).sort((a, b) => a.size - b.size)
    let both = [...sets[0]].filter(id => sets.every(s => s.has(id)))
    if (both.length / sets[0].size < SPLIT_SHARE) continue
    yield
    const whole = new Set((holding.get(n.key) ?? []).flatMap(photosOf))
    both = both.filter(id => !whole.has(id))
    if (both.length === 0 || both.length / sets[0].size < SPLIT_SHARE || whole.size < SPLIT_HABIT * sets[0].size) continue
    const days = new Set(both.map(id => photo(id).day)).size
    if (days > DAYS_FEW && days > both.length / 3) continue
    const name = usual(n)
    for (const id of both) {
      if (name !== n && photo(id).tags.some(u => u.key.includes(name.key))) continue   // it has the usual name already
      const pieces = photo(id).tags.filter(u => u.words.length === 1 && n.words.includes(u.words[0]))
      if (pieces.every(u => allLower(u.shown))) continue
      let m = splitOn.get(id); if (!m) splitOn.set(id, m = new Map())
      m.set(name, pieces)
    }
  }
  yield

  // ── 3. Loose words ──
  const inLonger = new Map<string, Tag[]>()
  for (const t of tags.values()) if (t.words.length > 1) for (const w of new Set(t.words)) if (single.has(w)) push(inLonger, w, t)
  yield
  const looseWords = new Set<string>()
  for (const [w, list] of inLonger) {
    if (!hasLetter(w)) continue
    const need = Math.max(LOOSE_MIN, LOOSE_RATIO * mostAlone(w))
    if (list.reduce((s, t) => s + t.count, 0) < need) continue
    if (due()) yield
    const min = Math.max(LOOSE_MIN, LOOSE_RATIO * alone(w).size)
    if (list.some(t => t.count >= min)) { looseWords.add(w); continue }
    if (list.reduce((s, t) => s + t.count, 0) < min) continue
    const seen = new Set<string>()
    for (const t of list) { for (const id of photosOf(t)) seen.add(id); if (seen.size >= min) break }
    if (seen.size >= min) looseWords.add(w)
    yield
  }
  const namesWith = new Map<string, Name[]>()
  for (const n of yours) for (const w of new Set(n.words)) if (looseWords.has(w)) push(namesWith, w, n)
  yield

  // ── 4. A word joined to the wrong tag, when the joined pair is one of your tags ──
  const folded = new Map<Tag, string[]>()
  const pairs = new Map<string, { count: number; shown: string; words: string[] }>(), aloneSum = new Map<string, number>()
  let i4 = 0
  for (const t of tags.values()) {
    if (++i4 % 4000 === 0) yield
    const f = t.words.map(fold); folded.set(t, f)
    if (f.length === 1) aloneSum.set(f[0], (aloneSum.get(f[0]) ?? 0) + t.count)
    else if (f.length > 1) { const k = f.join(' '), had = pairs.get(k); if (!had || t.count > had.count) pairs.set(k, { count: t.count, shown: t.shown, words: f }) }
  }
  const yoursF = new Set<string>(), partsF = new Set<string>()
  for (const [k, n] of pairs) if (n.count >= NAME_MIN) { yoursF.add(k); partsOf(n.words, p => partsF.add(p)) }
  yield
  // Which words could finish a pair, from either side: tested once per pair, before any photo is read
  const after = new Map<string, Map<string, { count: number; shown: string }>>(), beforeW = new Map<string, Map<string, { count: number; shown: string }>>()
  for (const p of pairs.values()) {
    if (p.words.length !== 2 || p.count < PAIR_MIN) continue
    const [x, y] = p.words
    if (SMALL.has(y) || /\p{N}/u.test(x + y) || alphabet(x) !== alphabet(y)) continue
    const lone = (w: string): boolean => (aloneSum.get(w) ?? 0) > 0 && aloneSum.get(w)! <= PAIR_HABIT * p.count
    if (lone(y)) { let m = after.get(x); if (!m) after.set(x, m = new Map()); m.set(y, p) }
    if (lone(x)) { let m = beforeW.get(y); if (!m) beforeW.set(y, m = new Map()); m.set(x, p) }
  }
  const okRest = (rest: readonly string[]): boolean => rest.length > 0 && !SMALL.has(rest[0]) && !SMALL.has(rest[rest.length - 1]) && rest.some(x => x.length >= 3 && !/^\p{N}+$/u.test(x))
  interface Wrong { meant: string[]; left: string; others: Tag[] }
  interface Side { count: number; shown: string; tag: Tag }
  const wrongOn = new Map<string, Map<Tag, Wrong>>()
  for (const t of tags.values()) {
    const f = folded.get(t)!, k = f.join(' ')
    if (f.length < 2 || t.count > RARE_MAX || yoursF.has(k) || partsF.has(k)) continue
    const endSide = okRest(f.slice(0, -1)) ? after.get(f[f.length - 1]) : undefined, startSide = okRest(f.slice(1)) ? beforeW.get(f[0]) : undefined
    if (!endSide && !startSide) continue
    if (due()) yield
    const ids = photosOf(t)
    if (new Set(ids.map(id => photo(id).day || id)).size > 1) continue
    for (const id of ids) {
      if (cutOn.get(id)?.has(t)) continue
      const p = photo(id)
      const have = new Set(p.tags.map(u => folded.get(u)!.join(' ')))
      const best: { end?: Side; start?: Side } = {}
      const better = (a: Side | undefined, b: Side): Side => (!a || b.count > a.count || (b.count === a.count && b.shown < a.shown) ? b : a)
      for (const u of p.tags) {
        const uw = folded.get(u)!
        if (u === t || uw.length !== 1 || f.includes(uw[0])) continue
        const e = endSide?.get(uw[0]), s = startSide?.get(uw[0])
        if (e && !have.has(`${f[f.length - 1]} ${uw[0]}`)) best.end = better(best.end, { count: e.count, shown: e.shown, tag: u })
        if (s && !have.has(`${uw[0]} ${f[0]}`)) best.start = better(best.start, { count: s.count, shown: s.shown, tag: u })
      }
      if (!best.end && !best.start) continue
      const said = [...tagWords(p.title), ...tagWords(decodeEntities(String(describe.get(id) ?? '').replace(/<[^>]+>/g, ' ')))].map(fold)
      if (inARow(f, said)) continue   // the title or description writes it that way
      if (best.start && best.end && best.start.tag === best.end.tag) { if (best.start.count >= best.end.count) best.end = undefined; else best.start = undefined }
      const typed = t.shown.split(/\s+/).filter(x => tagWords(x).length > 0)
      const rest = typed.slice(best.start ? 1 : 0, typed.length - (best.end ? 1 : 0)).join(' ').replace(/^[ ,;:)('"]+|[ ,;:)('"]+$/g, '')
      // The joined pair is suggested when you use it often or the photo's own words have it, and what's left of the tag only when that
      const pair = (x: Side | undefined): string[] => (x && (x.count >= NAME_MIN || inText(p, tagWords(x.shown))) ? [x.shown] : [])
      // is a name of yours. Anything else left of it is shown as left over, so retyping the tags doesn't quietly lose it.
      const yoursToo = isYours.has(tagWords(rest).join(' '))
      const meant = [...pair(best.start), ...(yoursToo ? [rest] : []), ...pair(best.end)]
      put(wrongOn, id, t, { meant, left: yoursToo || meant.length === 0 ? '' : rest, others: [best.start?.tag, best.end?.tag].filter((x): x is Tag => !!x) })
    }
  }
  yield

  // ── The photos, and one row for each broken name ──
  const looseTags = [...looseWords].flatMap(w => single.get(w)!)
  const looseOn = new Map<string, Tag[]>()
  for (const t of looseTags) for (const id of photosOf(t)) push(looseOn, id, t)
  yield
  interface Row { kind: BrokenKind; key: string; ids: string[]; pieces: Map<string, number>; meant: Map<string, number>; order: (p: string) => number }
  const out = new Map<string, Row>()
  const rowsOf = new Map<string, Row[]>()
  const bump = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1) }
  const addTo = (id: string, kind: BrokenKind, key: string, pieces: string[], meant: string[], order: Row['order'] = () => 0, more: { half?: boolean; left?: string } = {}): void => {
    let r = out.get(`${kind}:${key}`)
    if (!r) out.set(`${kind}:${key}`, r = { kind, key: `${kind}:${key}`, ids: [], pieces: new Map(), meant: new Map(), order })
    r.ids.push(id); pieces.forEach(p => bump(r.pieces, p)); bump(r.meant, JSON.stringify({ names: meant, ...more })); push(rowsOf, id, r)
  }
  const batchKeys = new Map<string, string[]>()
  for (const id of new Set([...cutOn.keys(), ...splitOn.keys(), ...wrongOn.keys(), ...[...looseOn].filter(([, l]) => l.length >= PIECES_MIN).map(([p]) => p)])) {
    if (due()) yield
    const cut = cutOn.get(id) ?? new Map<Tag, Cut>(), split = splitOn.get(id) ?? new Map<Name, Tag[]>(), wrong = wrongOn.get(id) ?? new Map<Tag, Wrong>(), loose = looseOn.get(id) ?? []
    const got = new Set<Tag>([...cut.keys(), ...[...split.values()].flat(), ...loose, ...wrong.keys(), ...[...wrong.values()].flatMap(w => w.others)])
    if (got.size === 1 && cut.size > 0 && wrong.size === 0) continue   // a single cut tag and nothing else: mostly a real name
    for (const [t, c] of cut) addTo(id, 'cut', t.name, [t.shown], c.a || c.b ? [...(c.a ? [c.a.shown] : []), ...c.middle, ...(c.b ? [c.b.shown] : [])] : [], undefined, !c.a !== !c.b ? { half: true } : {})
    for (const [n, us] of split) addTo(id, 'split', n.words.join(' '), us.map(u => u.shown), [n.shown], p => n.words.indexOf(tagWords(p)[0]))
    for (const [t, w] of wrong) addTo(id, 'wrong', t.name, [t.shown, ...w.others.map(u => u.shown)], w.meant, x => (x === t.shown ? 0 : 1), w.left ? { left: w.left } : {})
    if (cut.size + split.size + wrong.size === 0) {
      if (got.size < PIECES_MIN) continue
      // The name this row is about: it holds at least two of the loose words, and most of its words are somewhere in the photo's tags
      const its = photo(id).tags, alone = new Set(loose.map(u => u.words[0]))
      const have = new Set(its.filter(u => u.words.length === 1 || !isYours.has(u.key) || u.count <= RARE_MAX).flatMap(u => u.words))
      let best: Name | null = null, score: number[] = []
      for (const n of new Set(loose.flatMap(u => namesWith.get(u.words[0]) ?? []))) {
        const need = [...new Set(n.words)].filter(w => !SMALL.has(w)), found = need.filter(w => have.has(w)).length, held = need.filter(w => alone.has(w)).length
        if (held < 2 || found / need.length < 0.75) continue
        const now = [held, found / need.length, need.length, n.count], i = now.findIndex((v, j) => v !== score[j])
        if (!best || (i >= 0 && now[i] > score[i])) { best = n; score = now }
      }
      const sure = best !== null
      if (!best) {   // still listed, under the name its words point to, but with nothing suggested
        const words = new Set(its.filter(u => u.words.length === 1).map(u => u.words[0]))
        const share = (n: Name): number => n.words.filter(x => words.has(x)).length / n.words.length
        for (const u of loose) {
          for (const n of namesWith.get(u.words[0]) ?? []) if (n.words.filter(x => words.has(x)).length >= 2 && (!best || share(n) > share(best) || (share(n) === share(best) && n.count > best.count))) best = n
          if (best) break
        }
      }
      if (!best) continue
      const n = best
      addTo(id, 'loose', n.key, photo(id).tags.filter(u => u.words.length === 1 && n.words.includes(u.words[0])).map(u => u.shown), sure ? [n.shown] : [], p => n.words.indexOf(tagWords(p)[0]))
    }
    // Photos uploaded in one go with the same mistakes are kept side by side
    const p = photo(id), few = [...got].filter(t => !cut.has(t) && !wrong.has(t) && ![...wrong.values()].some(w => w.others.includes(t))).map(t => t.id).sort((a, b) => a - b)
    const keys = rowsOf.get(id)!.filter(r => r.kind !== 'loose').map(r => r.key)
    if (p.day) keys.push(`day|${p.day}|${p.title.split(':', 1)[0].trim().slice(0, 80).toLowerCase()}`)
    if (few.length <= 12) for (let a = 0; a < few.length; a++) for (let b = a + 1; b < few.length; b++) for (let c = b + 1; c < few.length; c++) keys.push(`3|${few[a]}|${few[b]}|${few[c]}`)
    batchKeys.set(id, keys)
  }
  yield
  const parent = new Map([...batchKeys.keys()].map(id => [id, id]))
  const root = (x: string): string => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x)!)!); x = parent.get(x)! } return x }
  const firstWith = new Map<string, string>()
  for (const [id, keys] of batchKeys) for (const k of keys) { const f = firstWith.get(k); if (f) parent.set(root(id), root(f)); else firstWith.set(k, id) }
  const batchSize = new Map<string, number>()
  for (const id of batchKeys.keys()) bump(batchSize, root(id))

  // One chip for each piece: a piece typed two ways ("County", "county") shows the way most of the photos have it
  const chips = (r: Row): string[] => {
    const by = new Map<string, [string, number]>()
    for (const [p, n] of r.pieces) { const k = tagWords(p).join(' '), had = by.get(k); if (!had || n > had[1]) by.set(k, [p, n]) }
    return [...by.values()].map(([p]) => p).sort((a, b) => r.order(a) - r.order(b))
  }
  const newest = (a: string, b: string): number => (b.length - a.length) || (b < a ? -1 : b > a ? 1 : 0)
  // Several photos: the answer most of them give, and on a tie the one with more names
  interface Answer { names: string[]; half?: boolean; left?: string }
  const answer = (r: Row): Answer => [...r.meant].map(([j, n]) => ({ ...(JSON.parse(j) as Answer), n })).sort((a, b) => b.n - a.n || b.names.length - a.names.length)[0]
  const made = [...out.values()].map(r => { const { names: meant, half, left } = answer(r); return { r, tags: chips(r), meant, more: { ...(half ? { half } : {}), ...(left ? { left } : {}) }, batch: root(r.ids[0]) } })
  const nameOf = new Map(made.map(m => [m.r, m.tags.join(' + ')]))
  made.sort((x, y) => batchSize.get(y.batch)! - batchSize.get(x.batch)! || (x.batch < y.batch ? -1 : x.batch > y.batch ? 1 : 0) || y.r.ids.length - x.r.ids.length || nameOf.get(x.r)!.localeCompare(nameOf.get(y.r)!))
  const drafts = made.map(({ r, tags: pieces, meant, more }): BrokenDraft => {
    const also = [...new Set(r.ids.flatMap(id => rowsOf.get(id)!).filter(o => o !== r).map(o => nameOf.get(o)!))]
    return { category: 'broken', tag: r.key, display: nameOf.get(r)!, count: r.ids.length, confidence: 'medium', replacement: meant.join('; '), evidence: KIND_WORDS[r.kind], spellings: [], broken: { kind: r.kind, tags: pieces, meant, ...more, also } }
  })
  return { drafts, photoIds: made.map(({ r }) => [r.key, r.ids.sort(newest)]), tags: [...new Set(made.filter(m => m.r.kind === 'cut' || m.r.kind === 'wrong').map(m => m.r.key.slice(m.r.kind.length + 1)))] }
}

/** All at once (tests, and small libraries). */
export function brokenNamesNow(db: Database.Database): BrokenResult {
  const g = findBrokenNames(db)
  for (;;) { const s = g.next(); if (s.done) return s.value }
}
/** A little at a time, so the window stays quick. Null when it was told to stop. */
export async function brokenNamesSlowly(db: Database.Database, stopped: () => boolean, sliceMs = 12): Promise<BrokenResult | null> {
  const g = findBrokenNames(db)
  for (;;) {
    if (stopped()) return null
    const until = Date.now() + sliceMs
    while (Date.now() < until) { const s = g.next(); if (s.done) return s.value }
    await new Promise(r => setTimeout(r, 4))
  }
}
