import { countOf } from './counts'
import type { AlbumKind } from './types'

// The words on the rows of May not fit its album and May be missing from an album (3.48, #491). A row is one photo or a group with the same problem, so every
// line has two forms. The labels are Now in, Why and Better fit; a reason of its own has a line of its own.

const list = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const n = (x: number): string => x.toLocaleString('en-US')
/** The name of one photo or album in a sentence. */
export const named = (title: string): string => title.trim() || '(no title)'

// A date as words; a date that can't be read (an unknown month, such as 2016-00-00) is shown as it is, never as "Invalid Date"
const dateWords = (iso: string, opts: Intl.DateTimeFormatOptions): string => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : d.toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' })
}
export const monthText = (iso: string): string => dateWords(iso, { month: 'short', year: 'numeric' })
export const dayText = (iso: string): string => dateWords(iso, { month: 'short', day: 'numeric', year: 'numeric' })
/** The date under each photo of a row that already gives its dates: nothing when they're all one day, and no year when they share it. */
export function shortDays(dates: string[]): (iso: string) => string | undefined {
  const days = [...new Set(dates.map(d => (d ? dayText(d) : '')))], year = (d: string): string => d.slice(-4)
  if (days.length === 1) return () => undefined
  const oneYear = !days.includes('') && days.every(d => year(d) === year(days[0]))
  return iso => (oneYear ? dayText(iso).replace(/, \d{4}$/, '') : dayText(iso))
}

/** "Taken Jun 12 to Jun 14, 2019": the days a row's photos were taken. '' when none has a date. */
export function takenText(dates: string[]): string {
  const known = dates.filter(Boolean).sort()
  if (!known.length) return ''
  const a = known[0], b = known[known.length - 1]
  if (a.slice(0, 10) === b.slice(0, 10)) return `Taken ${dayText(a)}`
  return `Taken ${a.slice(0, 4) === b.slice(0, 4) ? dayText(a).replace(/, \d{4}$/, '') : dayText(a)} to ${dayText(b)}`
}

/** Miles for distances that can be small: "0.6 miles", "4.2 miles", "4,902 miles". */
export function milesNumber(km: number): string {
  const m = km * 0.621371
  return m >= 9.95 ? n(Math.round(m)) : Math.max(0.1, m).toFixed(1).replace(/\.0$/, '')
}
export const milesText = (km: number): string => { const m = milesNumber(km); return `${m} ${m === '1' ? 'mile' : 'miles'}` }

export interface FitFacts {
  count: number
  types: string[]            // date, place, tag, wrong, double
  visits: { from: string; to: string }[]
  noPlace: boolean
  km: number[]               // place: how far each photo is from the middle
  within: number             // km: how close most of the album's photos are
  tags: string[]             // tag: the album's usual ones
  how?: 'title' | 'near'; start?: string; other?: string
}
/** Why a photo, or a group, may not fit: one line for each reason. */
export function whyNotFit(f: FitFacts): string[] {
  const one = f.count === 1, lines: string[] = []
  if (f.types.includes('date')) {
    const when = list(f.visits.map(v => (monthText(v.from) === monthText(v.to) ? monthText(v.from) : `${monthText(v.from)} to ${monthText(v.to)}`)))
    lines.push(`Most of this album is from ${when}.${f.noPlace ? (one ? ' This photo is from another time, and has no location to show whether it\'s a later visit.' : ' These photos are from another time, and have no location to show whether they\'re a later visit.') : ''}`)
  }
  if (f.types.includes('place') && f.km.length) {
    const lo = Math.min(...f.km), hi = Math.max(...f.km)
    lines.push(`Taken ${milesNumber(lo) === milesNumber(hi) ? milesText(hi) : `${milesNumber(lo)} to ${milesText(hi)}`} from the middle of this album. Most of its photos are within ${milesText(f.within)}.`)
  }
  if (f.types.includes('tag')) {
    lines.push(f.tags.length === 1 ? `${one ? 'It doesn\'t' : 'They don\'t'} have this album's usual tag, ${f.tags[0]}.` : `${one ? 'It has' : 'They have'} none of this album's usual tags, such as ${list(f.tags)}.`)
  }
  const title = `${one ? 'Its title starts' : 'Their titles start'} with "${f.start ?? ''}".`
  if (f.types.includes('wrong')) lines.push(f.how === 'title' ? title : `Nearly all the photos taken near ${one ? 'it' : 'them'} are in another album.`)
  if (f.types.includes('double')) lines.push(`${one ? 'It\'s' : 'They\'re'} also in ${named(f.other ?? '')}, a different place. ${f.how === 'title' ? title : `So are nearly all the photos taken near ${one ? 'it' : 'them'}.`}`)
  return lines
}
/** Said after the better album when the photo is in it already. The album to take it out of is named: "this album" could be read as the better one (Paige). */
export const alreadyThere = (count: number, album: string): string => (count === 1 ? `It's already there, so just take it out of ${named(album)}.` : `They're already there, so just take them out of ${named(album)}.`)

/** Why photos may belong in an album: how they were found first, then the tags and words they share with it. */
export function whyMissing(f: { count: number; title: number; near: number; both: number; subject: boolean; tags: string[]; words: string[]; named: number; minutes: number }): string[] {
  const one = f.count === 1, lines: string[] = []
  if (f.both === f.count) lines.push(one ? 'It matches by title and by photos taken nearby.' : 'They all match by title and by photos taken nearby.')
  else if (f.title && f.near) lines.push(`${n(f.title)} ${f.title === 1 ? 'matches' : 'match'} by title and ${n(f.near)} by photos taken nearby.${f.both ? ` ${n(f.both)} of them ${f.both === 1 ? 'matches' : 'match'} both ways.` : ''}`)
  else if (f.title) lines.push(`${one ? 'Its title starts' : 'Their titles start'} the same way as photos in this album.`)
  else lines.push(`${one ? 'It was' : 'They were'} taken within ${countOf(f.minutes, 'minute')} of photos in this album.`)
  if (f.tags.length) {
    lines.push(f.subject ? `${one ? 'It has' : 'Each has'} at least one of this album's usual tags.`
      : `${one ? 'It has' : 'They all have'} the ${f.tags.length === 1 ? 'tag' : 'tags'} ${list(f.tags)}.`)
  }
  if (f.words.length && f.named) {
    const words = f.words.map(w => `"${w}"`).join(' or ')
    lines.push(one ? `It has ${words} in its title or tags.` : f.named === f.count ? `${f.count === 2 ? 'Both' : `All ${n(f.count)}`} have ${words} in their title or tags.` : `${n(f.named)} of ${n(f.count)} ${f.named === 1 ? 'has' : 'have'} ${words} in ${f.named === 1 ? 'its' : 'their'} title or tags.`)
  }
  return lines
}

/** What the photos are called in a sentence: one by its title, more by how many. */
const them = (count: number, title: string): string => (count === 1 ? `"${named(title)}"` : countOf(count, 'photo'))
/** One line of your plan for these two checks: what to do on Flickr, with the album it is about. */
export function fitJob(check: 'misfit' | 'missing', count: number, title: string, album: string, better?: { title: string; already: boolean }): string {
  const x = them(count, title), a = named(album)
  if (check === 'missing') return `Add ${x} to ${a}`
  if (better) return better.already ? `Take ${x} out of ${a}` : `Move ${x} from ${a} to ${named(better.title)}`
  return `Check whether ${x} ${count === 1 ? 'belongs' : 'belong'} in ${a}`
}

export const KIND_WORD: Record<AlbumKind, string> = { date: 'date', place: 'place', tag: 'subject', anything: 'don\'t check' }
/** The choices for how an album is judged, each saying what it means. */
export const KIND_CHOICE: Record<AlbumKind, string> = { date: 'Date (a trip or event)', place: 'Place (one area)', tag: 'Subject (a shared tag)', anything: 'Don\'t check' }

export interface KindFacts { kind: AlbumKind; guessed: boolean; visits: number; series?: { name: string; agree: number; of: number } }
/** "Lakeport: Harbor is judged by place (the app's pick, like your other Lakeport albums)." */
export function judgedText(album: string, k: KindFacts): string {
  const how = !k.guessed ? 'your choice' : `the app's pick${k.series ? `, like ${k.series.agree < k.series.of ? 'most of ' : ''}your other ${k.series.name} albums`
    : k.kind === 'place' ? ', because its photos are close together'
    : k.kind === 'date' ? `, because its photos are from ${k.visits === 1 ? 'one visit' : `${n(k.visits)} visits`}`
    : k.kind === 'tag' ? ', because many of its photos share a tag' : ''}`
  return k.kind === 'anything' ? `${named(album)} isn't checked (${how}).` : `${named(album)} is judged by ${KIND_WORD[k.kind]} (${how}).`
}
/** What is said once an album's kind was changed from a row: where its photos went. `left` is negative when more are listed now. */
export function kindChanged(album: string, kind: AlbumKind, left: number): string {
  const what = kind === 'anything' ? `${named(album)} is no longer checked.` : `${named(album)} is now judged by ${KIND_WORD[kind]}.`
  return `${what}${left > 0 ? ` ${countOf(left, 'photo')} ${left === 1 ? 'is' : 'are'} off this list now.` : left < 0 ? ` ${countOf(-left, 'photo')} joined this list.` : ''}`
}
