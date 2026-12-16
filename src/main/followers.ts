import { webPage } from './flickrWeb'
import type { FollowerPage, FollowerPerson, FollowerSee } from '../shared/types'
import { isNsid, isFlickrPicture } from '../shared/nsid'

// Who follows you (#447). Flickr's API only lists the people you follow; it has no list of your followers. Flickr's own web page of
// "people who call you a contact" does, with exact counts, and it is read here with the flickr.com sign-in FlickrFetch already keeps for
// originals (Settings › Flickr access). The trial of 13 Dec checked it page by page against Flickr's own counts.
// It is one of Flickr's older pages, so a change there could break this: then nothing is shown, never a 0 or a guess.

export const FOLLOWERS_PER_PAGE = 15
// &amp; is decoded last, so a name written as "&amp;lt;" shows as "&lt;", exactly as written (#539)
export const decode = (t: string): string => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim()
const num = (t: string | undefined): number | null => (t === undefined ? null : Number(t.replace(/[^\d]/g, '')))

/** Reads one page of the followers list. Null when the page isn't the one expected (Flickr changed it, or it isn't your own list). */
type FollowerData = { counts: { all: number; oneWay: number; mutual: number }; people: FollowerPerson[]; page: number; pages: number }
export function parseFollowerPage(html: string): FollowerData | null {
  if (!/<option value="mutual"/.test(html)) return null   // only your own list has the "followers you follow" choice
  const all = num(/value="all"[^>]*>[^<(]*\(([\d,]+)\)/.exec(html)?.[1])
  const oneWay = num(/value="one-way"[^>]*>[^<(]*\(([\d,]+)\)/.exec(html)?.[1])
  const mutual = num(/value="mutual"[^>]*>[^<(]*\(([\d,]+)\)/.exec(html)?.[1])
  if (all === null || oneWay === null || mutual === null) return null
  const pages = Number(/data-page-count="(\d+)"/.exec(html)?.[1] ?? '1') || 1
  const page = Number(/<span class="this-page">(\d+)<\/span>/.exec(html)?.[1] ?? '1') || 1
  const people: FollowerPerson[] = []
  for (const chunk of html.split('<td class="contact-list-bicon">').slice(1)) {
    // The account ID, which matches the people you follow. A link can carry someone's custom web address instead, so the ID is read first from
    // the row's status tag, then from the picture address, and the link only when it is itself an ID (Vera's review of 3.31)
    const href = /href="\/photos\/([^/"]+)\/"/.exec(chunk)?.[1] ?? ''
    const nsid = /uber_contact_status_([\w-]+@N\d+)"/.exec(chunk)?.[1] ?? /[#/]([\w-]+@N\d+)(?:\.jpg)?"/.exec(chunk)?.[1] ?? (isNsid(href) ? href : '')
    if (!nsid) continue
    const img = /<img src="([^"]+)"[^>]*alt="([^"]*)"/.exec(chunk)
    const realname = /class="contact-list-fullname"><a[^>]*>([^<]*)<\/a>/.exec(chunk)?.[1] ?? ''
    const added = /class="contact-list-added[^"]*">([^<]*)</.exec(chunk)?.[1] ?? ''
    const avatar = img?.[1] ?? ''
    const flickrPicture = isFlickrPicture(avatar)   // pictures from Flickr only
    people.push({ nsid: decode(nsid), username: decode(img?.[2] ?? ''), realname: decode(realname), avatarUrl: flickrPicture ? avatar.split('#')[0] : '', added: decode(added) })
  }
  return { counts: { all, oneWay, mutual }, people, page, pages }
}

/** One page of your followers: 'mutual' (people you follow back) or 'one-way' (people you don't follow), newest first. */
export async function readFollowerPage(nsid: string, see: FollowerSee, page: number): Promise<FollowerPage> {
  if (!isNsid(nsid)) return { ok: false, reason: 'unreadable' }
  const p = Math.max(1, Math.min(1000, Math.floor(page) || 1))
  try {
    const r = await webPage(`https://www.flickr.com/people/${nsid}/contacts/rev/${see === 'mutual' ? 'mutual' : 'one-way'}/${p > 1 ? `?page=${p}` : ''}`)
    if (!r) return { ok: false, reason: 'unreadable' }
    if (r.signedOut) return { ok: false, reason: 'signedOut' }
    const parsed = parseFollowerPage(r.text)
    return parsed ? { ok: true as const, ...parsed } : { ok: false, reason: 'unreadable' }
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
}

export const MUTUAL_MAX_PAGES = 400   // 6,000 people; past that the tiles are left out rather than showing short counts
const MUTUAL_AT_ONCE = 10

/** Everyone you follow back. Every page is read, ten at a time: a list cut short would give wrong exact counts (code review, 3.31). */
export async function readMutual(nsid: string): Promise<FollowerPage> {
  const first = await readFollowerPage(nsid, 'mutual', 1)
  if (!first.ok) return first
  if (first.pages > MUTUAL_MAX_PAGES) return { ok: false, reason: 'unreadable' }
  const rest: FollowerPage[] = []
  for (let next = 2; next <= first.pages; next += MUTUAL_AT_ONCE) {
    const batch = await Promise.all(Array.from({ length: Math.min(MUTUAL_AT_ONCE, first.pages - next + 1) }, (_, i) => readFollowerPage(nsid, 'mutual', next + i)))
    const failed = batch.find(r => !r.ok)
    if (failed) return failed
    rest.push(...batch)
  }
  const people = [...first.people, ...rest.flatMap(r => (r.ok ? r.people : []))]
  return { ...first, people, page: 1, pages: 1 }
}
