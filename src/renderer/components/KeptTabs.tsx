import React, { useCallback, useEffect, useState } from 'react'
import { primaryBtn, linkBtn, chip } from '../ui/kit'
import { countOf } from '../../shared/counts'
import type { KeptPerson, KeptProgress, KeptResult } from '../../shared/types'
import OnThisDayPanel from './OnThisDayPanel'
import TimelinePanel from './TimelinePanel'
import type { TheirDrill } from './PhotoPeek'

// Someone else's On This Day and Timeline, as two tabs on their page in Discover (3.32 UAT: their photos live on their page, apart from
// My Flickr). FlickrFetch keeps a list of the photos they share with you (#414); nothing is downloaded. Before the list exists, each tab
// says what it is and offers one button that sets up both. While it reads, the tab says so. Afterwards the line at the top of the tab
// says how big the list is, when it was refreshed, and offers Refresh list and Remove list. Wording: the owner's choice after a cold read.

export const KEPT_CHANGED = 'ff-kept-changed'   // sent when a list is made, read again or removed, so every place that shows it updates
export const nameOf = (p: { username: string; realname?: string }): string => p.realname || p.username

export function useKeptPeople(): KeptPerson[] {
  const [list, setList] = useState<KeptPerson[]>([])
  useEffect(() => {
    let live = true
    const load = (): void => { void window.flickrAPI.listKept().then(l => { if (live) setList(l) }).catch(() => undefined) }
    load()
    window.addEventListener(KEPT_CHANGED, load)
    return () => { live = false; window.removeEventListener(KEPT_CHANGED, load) }
  }, [])
  return list
}

const DAY_MS = 24 * 60 * 60 * 1000
export const STALE_AFTER_MS = 30 * DAY_MS   // a list not refreshed in a month says so plainly (#556)
// A person's list is refreshed when their tab opens and the list is more than a day old, once per person each time the app runs (#556)
const openedRefresh = new Set<string>()

const ago = (at: number | null, now: number): string => {
  if (at === null) return 'not refreshed yet'
  const min = Math.round((now - at) / 60000)
  if (min < 1) return 'refreshed just now'
  if (min < 60) return `refreshed ${countOf(min, 'minute')} ago`
  const h = Math.round(min / 60)
  return h < 48 ? `refreshed ${countOf(h, 'hour')} ago` : `refreshed ${countOf(Math.round(h / 24), 'day')} ago`
}

// Each names the person, and says what to do next (Paige's cold read, 3.32 UAT)
const why = (reason: NonNullable<KeptResult['reason']>, name: string): string => ({
  signedOut: `You were signed out, so ${name}’s photos weren’t read. Sign in, then click Try again.`,
  failed: 'Flickr didn’t answer. Click Try again in a few minutes.',
  stopped: 'Stopped. No list was saved.',
  tooBig: `${name} has more than 200,000 photos, which is more than FlickrFetch can list. Click Remove list to clear this tab.`,
  busy: `FlickrFetch is already reading ${name}’s photos. Wait for it to finish.`,
})[reason]

type Person = { nsid: string; username: string; realname?: string; avatarUrl?: string }

export default function KeptPane({ person, kept, tab, active, jumpTo, onOpenDay, onTheirDrill }: {
  person: Person
  kept: KeptPerson | null
  tab: 'onthisday' | 'timeline'
  active: boolean                     // this tab is showing (the Timeline answers Esc only then)
  jumpTo: { month: number; day: number; year?: number; nonce: number } | null
  onOpenDay: (month: number, day: number, year: number) => void   // See in On This Day, from their Timeline
  onTheirDrill: (d: TheirDrill) => void                           // a tag or date clicked on one of their photos: their Photos tab
}): React.JSX.Element {
  const name = nameOf(person)
  const [progress, setProgress] = useState<KeptProgress | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => window.flickrAPI.onKeptProgress(p => { if (p.owner === person.nsid) setProgress(p) }), [person.nsid])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(t) }, [])
  useEffect(() => { setProgress(null); setNote(null); setBusy(false) }, [person.nsid])
  // A read this tab didn't start (the daily one after Update, or one from before you came back) sends no word when it ends: look again
  // every few seconds until it has (3.32 code review)
  useEffect(() => {
    if (!kept?.reading || busy) return
    const t = setInterval(() => window.dispatchEvent(new Event(KEPT_CHANGED)), 3000)
    return () => clearInterval(t)
  }, [kept?.reading, busy])

  // Opening their tab with a list more than a day old refreshes it (#556): no list is dropped silently, and a photo they made private or
  // deleted leaves soon (Flickr's API terms). Once per person each run, so a failing refresh isn't tried again and again.
  useEffect(() => {
    if (!active || !kept || kept.refreshedAt === null || kept.reading || busy || openedRefresh.has(kept.nsid)) return
    if (Date.now() - kept.refreshedAt < DAY_MS) return
    openedRefresh.add(kept.nsid)
    void refresh(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, kept?.nsid, kept?.refreshedAt, kept?.reading, busy])

  const finish = useCallback((who: string, r: KeptResult, auto = false): void => {
    window.dispatchEvent(new Event(KEPT_CHANGED))
    if (who !== person.nsid) return
    setBusy(false); setProgress(null)
    // The refresh on opening the tab says nothing when the daily one got there first (code review)
    setNote(r.ok || (auto && r.reason === 'busy') ? null : why(r.reason ?? 'failed', nameOf(person)))
  }, [person])
  const show = async (): Promise<void> => {
    const who = person.nsid
    setNote(null); setBusy(true); setProgress({ owner: who, done: 0, pages: 1, photos: 0 })
    window.dispatchEvent(new Event(KEPT_CHANGED))
    finish(who, await window.flickrAPI.keepPerson({ nsid: who, username: person.username, realname: person.realname, avatarUrl: person.avatarUrl }).catch(() => ({ ok: false, count: 0, reason: 'failed' as const })))
  }
  const refresh = async (auto = false): Promise<void> => {
    const who = person.nsid
    setNote(null); setBusy(true); setProgress({ owner: who, done: 0, pages: 1, photos: 0 })
    finish(who, await window.flickrAPI.refreshKept(who).catch(() => ({ ok: false, count: 0, reason: 'failed' as const })), auto)
  }
  const remove = async (): Promise<void> => {
    const ok = await window.flickrAPI.confirm(`Remove the list of ${name}’s photos?`, `${name}’s On This Day and Timeline tabs will be empty until you click their Show button again. Nothing changes on Flickr. Time Machine backups of this Mac may still have an older copy.`, 'Remove list')
    if (!ok) return
    await window.flickrAPI.stopKeeping(person.nsid).catch(() => undefined)
    setProgress(null); setNote(null)
    window.dispatchEvent(new Event(KEPT_CHANGED))
  }

  // Reading: started here, or still running from before you came back to this person. A list that was never finished and isn't being read
  // (a read cut short, or the app quit mid-read) offers Try again instead of saying "Reading…" forever
  const reading = busy || !!kept?.reading
  if (reading) {
    const p = progress
    return (
      <div style={styles.box} role="status">
        Reading {name}’s photos…{p && p.photos > 0 ? ` ${p.photos.toLocaleString('en-US')} so far` : ''}{p && p.pages > 1 ? ` (about ${Math.round((p.done / p.pages) * 100)}% done)` : ''}.
      </div>
    )
  }

  if (!kept) {
    const what = tab === 'onthisday' ? `See the photos ${name} took on this date in past years.` : `See every month and day ${name} took photos.`
    return (
      <div style={styles.box}>
        <p style={styles.text}>{what} To show them, FlickrFetch keeps a list on your Mac of the photos {name} shares with you: their public photos, plus any they share with friends or family if you’re on those lists. It refreshes the list once a day until you remove it. Nothing is downloaded, and nothing changes on Flickr.</p>
        <div style={styles.row}>
          <button style={primaryBtn} onClick={() => void show()}>{tab === 'onthisday' ? `Show ${name}’s On This Day` : `Show ${name}’s Timeline`}</button>
          <span style={styles.muted}>{tab === 'onthisday' ? `This also sets up ${name}’s Timeline.` : `This also sets up ${name}’s On This Day.`}</span>
        </div>
        {note && <p style={styles.note} role="status">{note}</p>}
      </div>
    )
  }

  // The list never finished reading: say why, and offer to try again
  if (kept.refreshedAt === null) {
    return (
      <div style={styles.box}>
        <p style={styles.text}>{note ?? (kept.failed ? why('failed', name) : `The list of ${name}’s photos wasn’t finished. Click Try again.`)}</p>
        <div style={styles.row}>
          <button style={primaryBtn} onClick={() => void refresh()}>Try again</button>
          <button style={styles.link} onClick={() => void remove()}>Remove list</button>
        </div>
      </div>
    )
  }

  const line = (
    <div style={styles.line}>
      <span>List of {countOf(kept.photoCount, 'photo')} · {ago(kept.refreshedAt, now)}{now - kept.refreshedAt > STALE_AFTER_MS
        ? `. Some may have changed or been made private since.`
        : kept.failed ? ' · couldn’t refresh last time, click Refresh list to try again' : ''}</span>
      <button style={styles.link} onClick={() => void refresh()}>Refresh list</button>
      <button style={styles.link} onClick={() => void remove()}>Remove list</button>
      {note && <span style={styles.note} role="status">{note}</span>}
    </div>
  )

  if (kept.photoCount === 0) {
    return <div style={styles.wrap}>{line}<div style={styles.box}><p style={styles.text}>{name} has no photos you can see on Flickr right now.</p></div></div>
  }

  const owner = { ...kept, username: kept.username || person.username, realname: kept.realname || person.realname || '' }
  return (
    <div style={styles.wrap}>
      {line}
      {tab === 'onthisday'
        ? <OnThisDayPanel refreshKey={kept.refreshedAt ?? 0} jumpTo={jumpTo} owner={owner} onTheirDrill={onTheirDrill}
            onOpenRange={() => undefined} onDownload={(photos, title) => downloadTheirs(owner, photos, title)} onFullRescan={() => undefined} />
        : <TimelinePanel active={active} refreshKey={kept.refreshedAt ?? 0} owner={owner} onTheirDrill={onTheirDrill}
            onOpenRange={() => undefined} onDownload={(photos, title) => downloadTheirs(owner, photos, title)} onOpenDay={onOpenDay} onFullRescan={() => undefined} />}
    </div>
  )
}

// Someone else's photos download the way Discover does: Flickr's own download setting and the creator's details are respected, into
// Downloads › FlickrFetch › Users › their Flickr name › the title
function downloadTheirs(owner: KeptPerson, photos: { id: string; title: string }[], title: string): void {
  if (photos.length === 0) return
  const who = nameOf(owner)
  void window.flickrAPI.startDiscoverSelectedBatch(photos, `${who}: ${title} (${photos.length})`, ['Users', owner.username || who, title], true)
}

// The people whose On This Day and Timeline you've set up, on Discover › People, so they're one click away (Clara, 3.32 UAT; a first step toward starred people, #562)
export function PeopleYouKeep({ people, onOpen }: { people: KeptPerson[]; onOpen: (p: KeptPerson) => void }): React.JSX.Element | null {
  if (people.length === 0) return null
  return (
    <div style={styles.keptRow}>
      <span style={styles.keptLabel}>On This Day and Timeline for</span>
      {people.map(p => (
        <button key={p.nsid} style={styles.keptChip} onClick={() => onOpen(p)} aria-label={`Open ${nameOf(p)}’s page`} title={`Open ${nameOf(p)}’s page (${countOf(p.photoCount, 'photo')} in the list)`}>
          {p.avatarUrl && <img src={p.avatarUrl} alt="" style={styles.keptAvatar} onError={e => { e.currentTarget.style.display = 'none' }} />}
          {nameOf(p)}
        </button>
      ))}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8 },
  box: { maxWidth: 640, padding: '24px 0', display: 'flex', flexDirection: 'column', gap: 12, fontSize: 14, color: 'var(--ff-text)' },
  text: { margin: 0, lineHeight: 1.5 },
  row: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  note: { margin: 0, fontSize: 13, color: 'var(--ff-text-secondary)' },
  line: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 12, color: 'var(--ff-text-secondary)' },
  link: { ...linkBtn, fontSize: 12 },
  keptRow: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  keptLabel: { fontSize: 13, fontWeight: 700, color: 'var(--ff-text)', marginRight: 4 },
  keptChip: { ...chip, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 12px 2px 4px' },
  keptAvatar: { width: 20, height: 20, borderRadius: '50%', objectFit: 'cover' },
}
