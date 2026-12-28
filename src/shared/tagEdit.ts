import { cleanTag, editNames, foldLatinAccents, keepCaseForm, sameTag } from './tags'
import { countOf } from './counts'
import type { Leftovers, TagEditPreview, TagEditProgress } from './types'

// What an edit does to ONE photo's tags (#311). Flickr treats "New York", "newyork" and "NewYork" as the same tag (see cleanTag), but each
// photo keeps the spelling it was given, so a photo's tags are handled as the raw spellings and compared by their clean form.
//
//   Replace [from tags] with [to tags]:
//     - every tag on the photo that is one of the from tags (by clean form, whatever its spelling) is taken off;
//     - every to tag is put on, in the spelling typed, unless the photo already has that tag;
//     - every other tag stays exactly as it is, spelling and order.
//   A to tag that is also a from tag keeps the photo's tag but puts the typed spelling on it (fixing "SunsetBeach" to "Sunset Beach").
// Flickr allows 75 tags on a photo; going over fails the whole call, so such a photo is left alone and listed.

export const MAX_TAGS_PER_PHOTO = 75

/**
 * How the tag box reads what you type or paste (3.30): the same rules either way, so a pasted tag reads exactly as a typed one.
 *   1. A comma, semicolon, new line or tab ends a tag. A space never does: "Musée d'Orsay" is one tag, typed or pasted.
 *   2. The one exception is a list written the way Flickr writes tags: quoted phrases and no commas (nyc "new york" brooklyn). Then quotes hold a
 *      phrase together and spaces separate the rest, as on Flickr.
 *   3. Quote marks in pairs only group words and are dropped: "…", “…”, and ‘…’ or '…' around a whole tag. A comma inside a quoted phrase stays in it
 *      ("Washington, D.C." is one tag). A straight double quote left over is taken out, because a tag with one in it can't be sent (#394).
 *   4. Apostrophes stay as typed, also at the start or end ('90s, Kings').
 *   5. Spaces are trimmed at the ends and two or more in a row become one, so the chip is what is sent.
 * Whether a curly ’ or “ inside a tag is sent as it is or made straight is the Special Characters sprint's question (#484); nothing here changes them.
 */
export interface ReadTags { tags: string[]; strayQuote: boolean }
const OPEN = new Set(['"', '“']), CLOSE_OF: Record<string, string> = { '"': '"', '“': '”' }
const SEPARATOR = /[,;\n\t]/

/** The text cut into pieces at separators outside quotes; each piece knows whether it held a quoted phrase. */
function pieces(text: string, split: (ch: string) => boolean): { text: string; quoted: boolean }[] {
  const chars = [...text]
  const out: { text: string; quoted: boolean }[] = []
  let cur = '', quoted = false, closing: string | null = null
  chars.forEach((ch, i) => {
    if (closing) { if (ch === closing) closing = null; cur += ch; return }
    // A quote mark opens a phrase only when its partner comes later; a lone one is a stray mark, dealt with in tidy()
    if (OPEN.has(ch) && chars.indexOf(CLOSE_OF[ch], i + 1) > i) { closing = CLOSE_OF[ch]; quoted = true; cur += ch; return }
    if (split(ch)) { out.push({ text: cur, quoted }); cur = ''; quoted = false; return }
    cur += ch
  })
  out.push({ text: cur, quoted })
  return out
}

/** One tag as it will be sent: paired quotes around it dropped, a stray straight double quote taken out, spaces tidied. */
function tidy(raw: string): { tag: string; stray: boolean } {
  let t = raw.trim()
  for (let again = true; again && t.length >= 2;) {
    again = false
    for (const [a, b] of [['"', '"'], ['“', '”'], ['‘', '’'], ["'", "'"]]) {
      if (t.startsWith(a) && t.endsWith(b) && t.length > 2) { t = t.slice(1, -1).trim(); again = true; break }
    }
  }
  // A phrase in quotes inside a longer piece ("Big" Apple): the marks only grouped words
  t = t.replace(/“([^”]*)”/g, '$1').replace(/"([^"]*)"/g, '$1')
  const stray = t.includes('"')
  t = t.replace(/"/g, '').replace(/\s+/g, ' ').trim()
  return { tag: t, stray }
}

export function readTags(text: string): ReadTags {
  const parts = pieces(text, ch => SEPARATOR.test(ch))
  const flickrList = parts.length === 1 && parts[0].quoted && !SEPARATOR.test(text)
  const raw = flickrList ? pieces(text, ch => /\s/.test(ch)).map(p => p.text) : parts.map(p => p.text)
  let strayQuote = false
  const tags: string[] = []
  for (const r of raw) {
    const { tag, stray } = tidy(r)
    if (stray) strayQuote = true
    if (tag) tags.push(tag)
  }
  return { tags, strayQuote }
}

/** The tags in a pasted list (see readTags). */
export const parseNewTags = (text: string): string[] => readTags(text).tags

/** The tag (or tags) from one typed entry, finished with Return, Tab, a comma or a semicolon (see readTags). */
export const parseTypedEntry = (text: string): string[] => readTags(text).tags

/** Whether the text has a separator outside quotes: typing one finishes the tag before it, but not inside a quoted phrase ("Washington, D.C."). */
export const endsATag = (text: string): boolean => {
  const open = (text.match(/"/g) ?? []).length % 2 === 1 || (text.match(/“/g) ?? []).length > (text.match(/”/g) ?? []).length   // a quote still being typed
  return !open && pieces(text, ch => SEPARATOR.test(ch)).length > 1
}

/** Said under the box when a stray quote mark was taken out of a tag. */
export const STRAY_QUOTE_NOTE = 'Removed a " mark with no partner. Flickr tags can’t contain it.'

// The checks whose suggestion is always one tag's name, so a comma in it is part of the name ("Washington, D.C."), not a gap between two tags
const ONE_NAME_CHECKS: ReadonlySet<string> = new Set(['typo', 'junk', 'lookalike', 'pairs', 'spelling', 'plural', 'variant', 'possessive'])

/** The tags a Health Check suggestion (or what was typed over it) stands for, for the Edit tag card. The other checks can suggest several, split at commas. */
export function fixTags(fix: string, check: string): string[] {
  if (!ONE_NAME_CHECKS.has(check)) return parseTypedEntry(fix)
  const one = fix.trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim()
  return one ? [one] : []
}

/** Adds typed tags to a list: two that are the same tag on Flickr are added once. Returns a note for each one that was folded into another. */
export function addTypedTags(list: string[], typed: readonly string[], alsoHave: readonly string[] = []): { list: string[]; notes: string[] } {
  const out = list.slice()
  const notes: string[] = []
  for (const t of typed) {
    const hit = [...out, ...alsoHave].find(x => cleanTag(x) === cleanTag(t))
    if (!hit) out.push(t)
    else if (hit !== t) notes.push(`“${t}” is the same tag as “${hit}” on Flickr, so it is added once.`)
  }
  return { list: out, notes }
}

/** An edit that keeps every tag it names, exactly as typed, and adds others ("Theatre" to "Theatre, Theater"). It is sent as an add, so the photos' other
 *  tags are never saved again: saving a whole list can split one of them in two (#698). */
export function keepsAndAdds(from: readonly string[], to: readonly string[]): boolean {
  return from.length > 0 && to.length > from.length && from.every(f => to.includes(f)) && !to.some((t, i) => to.some((u, j) => j > i && sameTag(t, u)))
}
/** Adds take three calls a photo and Flickr allows about 3,600 an hour, so an add on more photos than this goes at a third of the pace (Vera, 3.41). */
export const LONG_ADD = 1200
export const addPace = (photos: number): number => (photos > LONG_ADD ? 3 : 1)

export interface PhotoEdit {
  next: string[]            // the photo's tags after the edit (raw spellings)
  changed: boolean          // false when the photo ends up exactly as it was
  overLimit: boolean        // true when the result would pass 75 tags, so nothing should be written
}

/** What a replace does to one photo whose tags (raw spellings, machine tags included) are `current`. */
export function replaceOnPhoto(current: readonly string[], from: readonly string[], to: readonly string[]): PhotoEdit {
  const isFrom = (t: string): boolean => from.some(f => sameTag(t, f))
  const carries = current.some(isFrom)
  if (!carries) return { next: current.slice(), changed: false, overLimit: false }
  const kept = current.filter(t => !isFrom(t))
  const next = kept.slice()
  const seen = new Set(kept.map(cleanTag))
  for (const t of to) {
    const c = cleanTag(t)
    if (!c || seen.has(c)) continue
    seen.add(c)
    next.push(t)
  }
  const changed = next.length !== current.length || next.some((t, i) => t !== current[i])
  // the order of the other tags is kept; a tag that only changed spelling moves to the end, which is not a change worth reporting
  const sameSet = !changed || [...next].sort().join('\u0000') === [...current].sort().join('\u0000')
  return { next, changed: changed && !sameSet, overLimit: next.length > MAX_TAGS_PER_PHOTO }
}

/** One photo's own tag list, edited in the viewer (#559): the tags taken off and put on, applied to the photo's tags as Flickr has them right now, so
 *  machine tags and anything not shown stay. A retyped tag ("brooklyn" to "Brooklyn") is one taken off and one put on. A tag put on that the photo
 *  already has in another spelling, not taken off, is the same tag on Flickr, so it isn't added twice. */
export function applyPhotoEdit(current: readonly string[], remove: readonly string[], add: readonly string[]): PhotoEdit {
  const next = current.filter(t => !remove.includes(t))
  for (const t of add) if (t.trim() && !next.some(n => n === t || sameTag(n, t))) next.push(t)
  const changed = next.length !== current.length || [...next].sort().join('\u0000') !== [...current].sort().join('\u0000')
  return { next, changed, overLimit: next.length > MAX_TAGS_PER_PHOTO }
}

/** What a tag edit does, in a few words, for the queue and History: "Pairis → Paris", "Delete the tag “brooklyn”", "Remove the tag “brooklyn”" (selected photos), "This photo's tags". */
export function editLabel(e: { from: readonly string[]; to: readonly string[]; kind?: string; title?: string; words?: readonly string[] }): string {   // words: what an edit of kind 'others' takes off
  // A viewer save names its photo, so three of them in the queue can be told apart (Clara, 3.38 queue review)
  if (e.kind === 'add') return e.to.length === 1 ? `Add the tag \u201c${e.to[0] ?? ''}\u201d` : `Add tags ${e.to.map(t => `\u201c${t}\u201d`).join(', ')}`
  if (e.kind === 'group') return groupLabel(e.from, e.to)
  if (e.kind === 'others') return `Remove ${(e.words ?? []).length ? (e.words ?? []).slice(0, 4).map(t => `\u201c${t}\u201d`).join(', ') + ((e.words ?? []).length > 4 ? ` and ${(e.words ?? []).length - 4} more` : '') : 'tags'}, added by someone else`
  if (e.kind === 'photo') return e.title ? `Save tags on \u201c${e.title}\u201d` : e.title === '' ? 'Save tags on an untitled photo' : "Save this photo's tags"
  const from = e.from.join(', ') || 'a tag'
  // A whole-library delete is Delete, as on its tab and its result; Remove is only for selected photos (Clara, 3.38)
  // The tag is in quotes, so "Delete the tag “Orleans County”" can't read as deleting a county (Paige, 3.38)
  const named = e.from.length ? `the tag${e.from.length > 1 ? 's' : ''} ${e.from.map(t => `\u201c${t}\u201d`).join(', ')}` : 'a tag'
  if (e.to.length === 0) return `${e.kind === 'selected' ? 'Remove' : 'Delete'} ${named}`
  // Two spaces are drawn as one, so the two sides of the arrow would read the same (#794)
  const spaces = e.from.length === 1 && e.to.length === 1 ? spacingOnly(e.from[0], e.to[0]) : ''
  return spaces ? `\u201c${e.to[0]}\u201d: ${spaces}` : `${from} → ${e.to.join(', ')}`
}
/** A group of tags, each kept and given its plain spelling: named by its first tag (#330). from: the tags kept; to: those, then the ones added. */
export const groupLabel = (from: readonly string[], to: readonly string[]): string => {
  const added = to.slice(from.length), n = Math.max(from.length, added.length)
  return n === 0 ? 'Several tags' : from.length === 1 && added.length === 1 ? `${from[0]} → ${from[0]}, ${added[0]}` : `${from[0] ?? added[0]}${n > 1 ? ` and ${countOf(n - 1, 'more tag')}` : ''}`
}
/** The same letters, whatever their accents and capitals: all a group may add beside a tag (Vera, 3.45 rule 21). */
export const onlyAccentsDiffer = (a: string, b: string): boolean => { const f = (t: string): string => foldLatinAccents(t.normalize('NFC')).toLowerCase(); return cleanTag(a) !== cleanTag(b) && f(a) === f(b) }
/** What a change of only the spaces did, or '' for any other change. */
export function spacingOnly(from: string, to: string): string {
  const seen = (s: string): string => s.replace(/\s+/g, ' ').trim()
  return from !== to && seen(from) === seen(to) ? (from.length - to.length === 1 ? 'extra space removed' : from.length > to.length ? 'extra spaces removed' : 'spacing changed') : ''
}

/** Flickr wraps a tag with a space in straight double quotes when a tag list is sent, so a tag that holds one cannot be sent back as it is: the
 * quote is dropped, or the tag splits in two (the 3.23 one-photo trial). A photo whose new tag list would hold one is left alone (#394). */
export const QUOTE_NOTE = 'Has a tag with a straight double quote ("), which Flickr would drop or split if the tags were sent back'
export const quotedTags = (tags: readonly string[]): string[] => tags.filter(t => t.includes('"'))

/** How a tag list is sent to Flickr's setTags: separated by spaces, a tag with a space in it in double quotes. */
export function tagsParam(tags: readonly string[]): string {
  return tags.map(t => (/\s/.test(t) ? `"${t}"` : t)).join(' ')
}

/**
 * What a replace would do, worked out from the tags each photo is known to have (clean forms, from the local list) before anything is sent.
 * `photoTags` is every photo that has at least one of the from tags. `needsRespell` is true when a to tag is also a from tag but is typed in a
 * spelling no photo is known to have (a fix such as SunsetBeach to Sunset Beach): then every one of those photos changes.
 * This is an estimate: the run reads each photo's real tags first, and the count it ends with can be a little lower.
 */
export function previewReplace(photoTags: Iterable<readonly string[]>, from: readonly string[], to: readonly string[], needsRespell: boolean, names?: readonly string[]): TagEditPreview {
  const fromClean = new Set(names ?? from.flatMap(editNames))   // the names the library's list holds the tags a run would match (names: as the main process found them, 3.38 UAT)
  const toClean = to.map(cleanTag).filter(Boolean)
  let photos = 0
  let willChange = 0
  let bothForms = 0   // photos that already carry the new tag, so the edit only takes the old one off (#691, Clara 1.5)
  for (const tags of photoTags) {
    if (!tags.some(t => fromClean.has(t))) continue
    photos++
    const before = new Set(tags)
    const after = new Set(tags.filter(t => !fromClean.has(t)))
    for (const t of toClean) after.add(t)
    const same = before.size === after.size && [...before].every(t => after.has(t))
    if (!same || needsRespell) willChange++
    if (!same && toClean.length > 0 && toClean.every(t => before.has(t) && !fromClean.has(t))) bothForms++
  }
  return { photos, willChange, alreadyHave: photos - willChange, ...(bothForms ? { bothForms } : {}), ...(needsRespell ? { respell: true } : {}) }
}

/** Said when an edit limited to the oddly spelled photos cannot be limited, because some photo needs counting again. Nothing is widened to the whole tag. */
export const NOT_COUNTED = 'FlickrFetch is still counting which photos have this spelling. Nothing was changed. Close this and try again when the count is done.'

/** What a replace would do when it is limited to the photos counted with an odd spelling (#338): each of them changes, unless the one new tag is the only odd spelling there is. */
export function previewTyped(photos: number, spellings: readonly string[], to: readonly string[]): TagEditPreview {
  const same = to.length === 1 && spellings.length === 1 && spellings[0].trim() === to[0].trim()
  return { photos, willChange: same ? 0 : photos, alreadyHave: same ? photos : 0, typedOnly: true }
}

// ── Words for the Edit tag card (#311), kept here so they can be tested ─────────────────────────────────────────────────────────────

export const photosWord = (n: number): string => `${n.toLocaleString('en-US')} photo${n === 1 ? '' : 's'}`

/** Real edits take about 1.1 seconds a photo (hundreds timed, and the first real group, 28 Dec). A long one slows down to stay under Flickr's hourly limit, at two requests a photo. */
const PHOTO_SECONDS = 1.1, LONG_SECONDS = 2
/** About how many minutes an edit takes over this many photos. of: how many it has in all, when these are only the ones left. Shown only when it is long. */
export function editMinutes(photos: number, adds = false, of = photos): number {
  const quick = Math.min(photos, Math.max(0, LONG_ADD - (of - photos)))
  const seconds = adds && of > LONG_ADD ? photos * addPace(of) : quick * PHOTO_SECONDS + (photos - quick) * LONG_SECONDS
  return Math.max(1, Math.round(seconds / 60))
}
export const LONG_RUN_MINUTES = 10
export const VERY_LONG_RUN_MINUTES = 60

/** A spelling-only change (the tag stays, only its capitals or spacing change) cannot be aimed at the photos that differ, because the local list keeps one entry per
 *  tag, not per spelling. So every photo that has the tag is read. Past this many photos that is too long a run, and the card says so instead of starting it. */
export const RESPELL_MAX_PHOTOS = 200
/** A time in plain words: minutes up to an hour and a half, then hours ("about 4 hours"). */
export const timeWord = (minutes: number): string => minutes < 90 ? countOf(minutes, 'minute') : `${Math.round(minutes / 6) / 10} hours`
/** The notice on the preview for a run that takes a while (over LONG_RUN_MINUTES): the time, that it can be paused, and that it can be undone when it can (`noUndo`: another line says it can't). Null for a short run. */
/** What a fix of spelling also adds: the new tags that are no spelling of the ones being changed (#738). Named in quotes, or ''. */
export function alsoAdds(from: readonly string[], to: readonly string[]): string {
  const names = to.filter(t => !from.some(f => sameTag(t, f))).map(t => `“${t}”`)
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
export function longRunNotice(photos: number, adds = false): string | null {
  const minutes = editMinutes(photos, adds)
  if (minutes <= LONG_RUN_MINUTES) return null
  return `This is a long edit: about ${timeWord(minutes)}. You can pause it, and it picks up where it left off.`
}
/** From an hour up, the run button also says "anyway", so a long run takes a deliberate click. */
export const isVeryLongRun = (photos: number, adds = false): boolean => editMinutes(photos, adds) >= VERY_LONG_RUN_MINUTES
export function respellTooBig(respell: boolean | undefined, photos: number, alsoAdded = ''): string | null {   // alsoAdded: see alsoAdds
  if (!respell || photos <= RESPELL_MAX_PHOTOS) return null
  if (alsoAdded) return `FlickrFetch can't fix the spelling of a tag on more than ${RESPELL_MAX_PHOTOS} photos, and this one is on ${photos.toLocaleString('en-US')}. `
    + `You can still add ${alsoAdded}: keep the tag as it's spelled now, and add ${alsoAdded} beside it.`
  return `Only the capitals, spacing or punctuation change, so FlickrFetch would have to read all ${photosWord(photos)} to find the ones that differ, about ${timeWord(editMinutes(photos))}. `
    + `Its limit for that is ${RESPELL_MAX_PHOTOS}.`
}

/** The from tags that are also in the to list (by clean form): they stay on the photos, and the card says so. */
export function staysOnPhotos(from: readonly string[], to: readonly string[]): string[] {
  // Compared the way Flickr tells tags apart (3.36): a curly apostrophe, a long dash, a separate accent or an accented capital makes another tag
  const toKey = new Set(to.map(keepCaseForm))
  return from.filter(t => toKey.has(keepCaseForm(t)))
}

/** The names of the tags added by someone else, read back from the notes of the photos a run left alone ("Has tags added by someone else: a, b."). Each name once, at most `max`. */
export function leftAloneTags(notes: readonly string[], max = 10): string[] {
  const out: string[] = []
  for (const note of notes) {
    const at = note.indexOf(': ')
    if (at < 0) continue
    for (const t of note.slice(at + 2).replace(/\.$/, '').split(', ')) {
      const name = t.trim()
      if (name && !out.includes(name)) out.push(name)
      if (out.length >= max) return out
    }
  }
  return out
}

/**
 * Whether an edit that puts back a tag it is also taking off (a fix of spelling: BOston to Boston) has to read every photo with the tag. The library's list knows a tag's
 * spellings but not which photo has which, so unless the tag has only the one spelling typed, any photo could be carrying another one.
 */
export function respellNeeded(rawSpellings: readonly string[], typed: string): boolean {
  return !rawSpellings.includes(typed) || rawSpellings.length > 1
}

/** Whether the library's tag list should be updated now: a run has finished having changed photos, or an Undo has finished putting some back. Nothing to read when nothing changed. */
export function needsListUpdate(p: TagEditProgress): boolean {
  return (p.state === 'done' && (p.changed > 0 || (p.unsure ?? 0) > 0 || (p.clearing?.cleared ?? 0) > 0)) || (p.state === 'undone' && p.undone > 0)
}

/** What a restored edit that wasn't finished says: it's over, and it isn't undone from here. */
export const RESTORED = 'Brought back from a backup, so it can’t be resumed or undone from FlickrFetch.'

/** One for each set of changes the list has not been asked to show. A run comes to 'done' or 'undone' more than once (Finish here on a stopped Undo, Try Undo
 *  again, clearing leftovers), so the counts are part of it. */
export const listUpdateKey = (p: TagEditProgress): string => `${p.runId}:${p.state}:${p.changed}:${p.undone}:${p.clearing?.cleared ?? 0}`

/** A run that only retypes one tag: the same tag to us, in another spelling. */
export const isRespell = (p: Pick<TagEditProgress, 'from' | 'to'>): boolean => p.from?.length === 1 && p.to?.length === 1 && p.from[0] !== p.to[0] && sameTag(p.from[0], p.to[0])

/** What happened in a run, one line for each thing worth saying, for the finished screen. `leftoversSaid` leaves out the photos without the tag, when the screen says more about them itself. */
/** How many tags an edit that only adds puts on. */
export const newTags = (p: Pick<TagEditProgress, 'from' | 'to'>): number => (p.to ?? []).filter(t => !(p.from ?? []).some(f => sameTag(f, t))).length
export function finishLines(p: TagEditProgress, leftoversSaid = false): string[] {
  const lines: string[] = []
  if (p.kind === 'others') return othersLines(p)
  // A photo without a tag it had comes before everything else (#730)
  if (p.missing?.length) {
    const n = p.missing.length, names = [...new Set(p.missing)].map(t => `\u201c${t}\u201d`)
    const which = names.length === 1 ? names[0] : names.length <= 5 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : `${names.slice(0, 5).join(', ')} or ${names.length - 5} more`
    const them = n === 1 ? 'it' : 'them'
    // Undo reaches every photo of the edit, not only these, so it says so (Paige, 3.41)
    const how = p.state === 'undone' ? `Try Undo again tries to put ${them} back.` : `Undo tries to put ${them} back${p.changed > 0 ? ', and undoes the edit on your other photos too' : ''}.`
    const line = `${n === 1 ? 'One photo is' : names.length === 1 ? `${photosWord(n)} are` : 'Some photos are'} missing the tag ${which}. ${how}`
    const rest = finishLines({ ...p, missing: undefined, unsure: Math.max(0, (p.unsure ?? 0) - (p.missingAs?.unsure ?? 0)), undoFailed: Math.max(0, (p.undoFailed ?? 0) - (p.missingAs?.undoFailed ?? 0)) })
    return [rest[0], line, ...rest.slice(1)]
  }
  if (p.state === 'undone') lines.push(p.undone === 0 && toPutBack(p) > 0 ? `Nothing could be ${p.adds ? 'undone' : 'put back'}.` : p.adds ? `Undone. The new ${newTags(p) === 1 ? 'tag is' : 'tags are'} off ${photosWord(p.undone)}.` : `Undone. ${photosWord(p.undone)} ${p.undone === 1 ? 'has' : 'have'} the earlier tags back.`)
  else if (p.kind === 'add') lines.push(p.changed === 0 ? 'No photos changed.' : `Added to ${photosWord(p.changed)}.`)
  else if (p.removing && p.kind === 'selected') lines.push(p.changed === 0 ? 'No photos changed.' : `Removed from ${photosWord(p.changed)}.`)   // Remove means some photos (Paige, 3.39)
  else if (p.removing) lines.push(`Deleted from ${photosWord(p.changed)}.`)
  else lines.push(p.changed === 0 ? 'No photos changed.' : `${photosWord(p.changed)} changed.`)
  if (p.othersTags === undefined) {
    if (p.skipped) lines.push(`${photosWord(p.skipped)} left alone: already right, or carrying tags added by someone else.`)
  } else {
    const without = p.notCarried ?? 0
    if (without > 0 && !leftoversSaid) lines.push(p.removing ? `${withoutTag(p, without)}.` : `${photosWord(without)} ${without === 1 ? "doesn't" : "don't"} have the old tag on Flickr, so ${without === 1 ? 'it was' : 'they were'} left alone.`)
    const already = p.skipped - p.othersTags - without
    // Flickr keeps a spelling in its list after the last photo loses it, so a Lookalike row can name a spelling no photo has (flickr-quirks 11b, 3.38 UAT)
    const gone = p.state === 'done' && p.changed === 0 && already > 0 && already === p.total && isRespell(p)
    if (gone) lines.push(`No photo has the spelling “${p.from?.[0]}” anymore, so there was nothing to change. Flickr can keep listing a spelling after no photo uses it, which is why it showed up. It no longer shows in Health Check.`)
    else if (already > 0) lines.push(`${photosWord(already)} already ${already === 1 ? 'has' : 'have'} the right spelling.`)
    if (p.othersTags > 0 && p.othersAny) lines.push(`${photosWord(p.othersTags)} left alone, because someone else added tags to ${p.othersTags === 1 ? 'it' : 'them'} too. FlickrFetch can change photos like ${p.othersTags === 1 ? 'this' : 'these'} now.`)
    else if (p.othersTags > 0) lines.push(`${photosWord(p.othersTags)} left alone: someone else added this tag to ${p.othersTags === 1 ? 'it' : 'them'}, and edits change only your own tags. To remove it, open the photo in FlickrFetch, point at the tag, press its arrow and choose Remove.`)
  }
  if (p.tooMany) lines.push(`${photosWord(p.tooMany)} left alone: the change would go over Flickr's limit of 75 tags on a photo.`)
  if (p.failed) lines.push(`${photosWord(p.failed)} couldn't be saved. ${p.failed === 1 ? 'It hasn’t changed.' : 'They haven’t changed.'}`)
  if (p.unsure) lines.push(`${photosWord(p.unsure)} may or may not have been saved: Flickr gave no answer. ${p.state === 'undone' ? 'Try Undo again' : 'Undo'} checks ${p.unsure === 1 ? 'it' : 'them'} and puts back whatever was saved.`)
  if (p.undoFailed) lines.push(`${photosWord(p.undoFailed)} couldn't be ${p.adds ? 'undone' : 'put back'}. ${p.undoFailed === 1 ? 'It still has' : 'They still have'} the change.`)
  if (p.leftSince) lines.push(`${photosWord(p.leftSince)} changed since, so ${p.leftSince === 1 ? 'it was' : 'they were'} left alone.`)
  if (p.state === 'done' && p.undone) lines.push(p.adds ? `The new ${newTags(p) === 1 ? 'tag is' : 'tags are'} off ${photosWord(p.undone)} again.` : `${photosWord(p.undone)} ${p.undone === 1 ? 'has' : 'have'} the earlier tags back.`)   // an Undo given up on partway (#389)
  if (p.notReached) lines.push(p.notReached === 1 ? 'You stopped before the other photo. It is unchanged.' : `You stopped before the other ${photosWord(p.notReached)}. They are unchanged.`)
  return lines
}

/** The finished lines of an edit that took off tags someone else added (3.41). Undo there is Put back as my tags. */
function othersLines(p: TagEditProgress): string[] {
  const lines: string[] = []
  if (p.state === 'undone') lines.push(p.undone === 0 && toPutBack(p) > 0 ? 'Nothing could be put back.' : `Put back as your own tags on ${photosWord(p.undone)}.`)
  else lines.push(p.changed === 0 ? 'No photos changed.' : `Removed from ${photosWord(p.changed)}.`)
  const one = p.total === 1   // one photo, on its own page: "this photo", never "1 photo" (Paige)
  if (p.skipped) lines.push(one ? 'This photo no longer has the tag from that person, so nothing was changed.' : `${photosWord(p.skipped)} no longer ${p.skipped === 1 ? 'has' : 'have'} the tag from that person, so nothing was changed there.`)
  if (p.failed) lines.push(`${one ? 'This photo' : photosWord(p.failed)} still ${p.failed === 1 ? 'has' : 'have'} the tag: Flickr didn’t remove it. You can try again.`)
  if (p.unsure) lines.push(`Flickr gave no answer, so ${one ? 'this photo' : photosWord(p.unsure)} may still have the tag. Check ${p.unsure === 1 ? 'it' : 'them'} on Flickr.`)
  if (p.undoFailed) lines.push(`${photosWord(p.undoFailed)} couldn’t get the tag back.`)
  if (p.notReached) lines.push(`You stopped before the other ${p.notReached === 1 ? 'photo. It is' : `${photosWord(p.notReached)}. They are`} unchanged.`)
  return lines
}

// ── Leftover tags (#390): photos Flickr's search lists under a tag they do not have ──────────────────────────────────────────────────

const severalTags = (p: TagEditProgress): boolean => (p.from?.length ?? 1) > 1
const withoutTag = (p: TagEditProgress, n: number): string => `${photosWord(n)} ${n === 1 ? "doesn't" : "don't"} have ${severalTags(p) ? 'these tags' : 'this tag'} on Flickr`

/** What a finished delete says about the photos it found without the tag. `check` is Flickr's search's answer; null while it is being asked. */
export function leftoverLine(p: TagEditProgress, check: Leftovers | null): string {
  const n = check ? check.missing : p.notCarried ?? 0
  const them = n === 1 ? 'it' : 'them'
  const base = withoutTag(p, n)
  const stays = severalTags(p) ? 'the tags stay' : 'the tag stays'
  if (!check) return `${base}. Checking whether Flickr's search still lists ${them}…`
  if (check.cannotSearch) return `${base}. FlickrFetch can't check Flickr's search for ${severalTags(p) ? 'tags with symbols in them' : 'a tag with symbols in it'}, so clearing isn't offered.`
  if (check.listed === null) return `${base}. FlickrFetch couldn't check whether Flickr's search still lists ${them}.`
  if (check.listed === 0) return `${base}, and Flickr's search no longer lists ${them}. Your Tags list updates in a moment.`
  if (check.listed === n) return `${base}, although Flickr's search still lists ${them}. That's why ${stays} in your Tags list.`
  return `${base}. Flickr's search still lists ${check.listed.toLocaleString('en-US')} of them, which is why ${stays} in your Tags list.`
}

/** About how long clearing takes: four requests a photo, about two seconds. */
export const clearTime = (photos: number): string => photos * 2 < 60 ? 'less than a minute' : `about ${timeWord(Math.max(1, Math.round((photos * 2) / 60)))}`

/** What the offer to clear leftovers says above its button. */
export function clearOffer(photos: number, several = false): string {
  const tag = several ? 'the tags' : 'the tag'
  return `Clearing adds ${tag} to ${photos === 1 ? 'this photo' : 'each of these photos'} and removes ${several ? 'them' : 'it'} again, which makes Flickr correct its search. `
    + `${photos === 1 ? 'Its' : 'Their'} tags end up as they are now. Takes ${clearTime(photos)}.`
}

/** Photos of a clearing that are finished with, one way or another. */
export const clearedSoFar = (p: TagEditProgress): number => p.clearing ? p.clearing.cleared + p.clearing.left + p.clearing.failed + (p.clearing.dropped ?? 0) + (p.clearing.stuck ?? 0) : 0
/** Whether a run still has leftovers to clear. */
export const isClearing = (p: TagEditProgress): boolean => !!p.clearing && clearedSoFar(p) < p.clearing.total

/** The finished screen after clearing leftovers. */
export function clearedLines(p: TagEditProgress): string[] {
  const c = p.clearing
  if (!c) return []
  const lines = [`Flickr's search is fixed for ${photosWord(c.cleared)}.`]
  if (c.cleared) lines.push(`${c.cleared === 1 ? 'Its' : 'Their'} tags are as they were, so there is nothing to undo.`)
  if (c.left) lines.push(`${photosWord(c.left)} left alone: ${c.left === 1 ? 'it has' : 'they have'} changed since the delete, or can't take another tag.`)
  if (c.failed) lines.push(`${photosWord(c.failed)} couldn't be cleared. ${c.failed === 1 ? 'It hasn’t changed.' : 'They haven’t changed.'} Delete the tag again to retry.`)
  if (c.stuck) lines.push(`${photosWord(c.stuck)} may still have ${severalTags(p) ? 'one of these tags' : 'this tag'}, which couldn't be removed: ${(p.from ?? []).join(', ')}. Remove it from ${c.stuck === 1 ? 'that photo' : 'those photos'} on Flickr.`)
  if (c.dropped) lines.push(`${photosWord(c.dropped)} ${c.dropped === 1 ? "wasn't" : "weren't"} cleared. Delete the tag again to clear ${c.dropped === 1 ? 'it' : 'them'}.`)
  if (p.changed) lines.push(`The delete itself changed ${photosWord(p.changed)}. Undo still puts ${severalTags(p) ? 'the tags' : 'the tag'} back on ${p.changed === 1 ? 'it' : 'them'}.`)
  return lines
}

/** How far along a run is, 0 to 1, for the bar. While undoing, it counts the photos put back; while clearing leftovers, the leftovers. */
export function runFraction(p: TagEditProgress): number {
  if (p.state === 'undoing') { const all = p.undone + toPutBack(p); return all ? (p.undone + (p.leftSince ?? 0)) / all : 1 }
  if (p.clearing && isClearing(p)) return clearedSoFar(p) / p.clearing.total
  return p.total ? Math.min(1, p.done / p.total) : 1
}

/** Photos that carry the edit, or may, so Undo has something to do. */
export const toPutBack = (p: TagEditProgress): number => p.changed + (p.unsure ?? 0) + (p.cutOff ?? 0)

/** Photos of a stopped or paused run that were never reached. */
export const stillToDo = (p: TagEditProgress): number => Math.max(0, p.total - (p.changed + p.skipped + p.tooMany + p.failed + (p.unsure ?? 0) + (p.notReached ?? 0) + p.undone))
