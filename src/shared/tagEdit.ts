import { cleanTag } from './tags'
import type { TagEditPreview, TagEditProgress } from './types'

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

/** The tags in a typed or pasted box. A comma, semicolon or new line separates them (so "new york, paris" is two); with none of those, a phrase in quotes is one tag and anything else splits at spaces. Quote marks around a tag are dropped. */
export function parseNewTags(text: string): string[] {
  const strip = (s: string): string => s.trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim()
  let parts: string[]
  if (/[,;\n]/.test(text)) parts = text.split(/[,;\n]+/).map(strip)
  else {
    parts = []
    const re = /["“]([^"”]+)["”]|(\S+)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) parts.push(strip(m[1] ?? m[2] ?? ''))
  }
  return parts.filter(Boolean)
}

/** The tag (or tags) from one typed entry, finished with Return, Tab or a comma. With a comma, semicolon or new line it is a list; otherwise it is ONE tag, spaces and all ("luna grogu" is one tag), unlike a pasted list with no commas, which splits at spaces. */
export function parseTypedEntry(text: string): string[] {
  if (/[,;\n]/.test(text)) return parseNewTags(text)
  const one = text.trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim()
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

export interface PhotoEdit {
  next: string[]            // the photo's tags after the edit (raw spellings)
  changed: boolean          // false when the photo ends up exactly as it was
  overLimit: boolean        // true when the result would pass 75 tags, so nothing should be written
}

/** What a replace does to one photo whose tags (raw spellings, machine tags included) are `current`. */
export function replaceOnPhoto(current: readonly string[], from: readonly string[], to: readonly string[]): PhotoEdit {
  const fromClean = new Set(from.map(cleanTag).filter(Boolean))
  const carries = current.some(t => fromClean.has(cleanTag(t)))
  if (!carries) return { next: current.slice(), changed: false, overLimit: false }
  const kept = current.filter(t => !fromClean.has(cleanTag(t)))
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
export function previewReplace(photoTags: Iterable<readonly string[]>, from: readonly string[], to: readonly string[], needsRespell: boolean): TagEditPreview {
  const fromClean = new Set(from.map(cleanTag).filter(Boolean))
  const toClean = to.map(cleanTag).filter(Boolean)
  let photos = 0
  let willChange = 0
  for (const tags of photoTags) {
    if (!tags.some(t => fromClean.has(t))) continue
    photos++
    const before = new Set(tags)
    const after = new Set(tags.filter(t => !fromClean.has(t)))
    for (const t of toClean) after.add(t)
    const same = before.size === after.size && [...before].every(t => after.has(t))
    if (!same || needsRespell) willChange++
  }
  return { photos, willChange, alreadyHave: photos - willChange }
}

// ── Words for the Edit tag card (#311), kept here so they can be tested ─────────────────────────────────────────────────────────────

export const photosWord = (n: number): string => `${n.toLocaleString('en-US')} photo${n === 1 ? '' : 's'}`

/** About how many minutes a run over this many photos takes: two requests a photo, paced at about a photo a second. Shown only when it is long. */
export const editMinutes = (photos: number): number => Math.max(1, Math.round((photos * 2) / 60))
export const LONG_RUN_MINUTES = 10

/** The from tags that are also in the to list (by clean form): they stay on the photos, and the card says so. */
export function staysOnPhotos(from: readonly string[], to: readonly string[]): string[] {
  const toClean = new Set(to.map(cleanTag))
  return from.filter(t => toClean.has(cleanTag(t)))
}

/** What happened in a run, one line for each thing worth saying, for the finished screen. */
export function finishLines(p: TagEditProgress): string[] {
  const lines: string[] = []
  if (p.state === 'undone') lines.push(`Undone. ${photosWord(p.undone)} ${p.undone === 1 ? 'has' : 'have'} the earlier tags back.`)
  else lines.push(`${photosWord(p.changed)} changed.`)
  if (p.skipped) lines.push(`${photosWord(p.skipped)} left alone: already right, or carrying tags added by someone else.`)
  if (p.tooMany) lines.push(`${photosWord(p.tooMany)} left alone: the change would pass Flickr's limit of 75 tags on a photo.`)
  if (p.failed) lines.push(`${photosWord(p.failed)} couldn't be saved. ${p.failed === 1 ? 'It is as it was.' : 'They are as they were.'}`)
  return lines
}

/** How far along a run is, 0 to 1, for the bar. While undoing, it counts the photos put back. */
export function runFraction(p: TagEditProgress): number {
  if (p.state === 'undoing') { const all = p.undone + p.changed; return all ? p.undone / all : 1 }
  return p.total ? Math.min(1, p.done / p.total) : 1
}

/** Photos of a stopped or paused run that were never reached. */
export const stillToDo = (p: TagEditProgress): number => Math.max(0, p.total - (p.changed + p.skipped + p.tooMany + p.failed + p.undone))
