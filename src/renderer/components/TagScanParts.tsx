import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { countOf } from '../../shared/counts'
import Icon from '../ui/Icon'
import type { TagIndexStatus, TagScanProgress } from '../../shared/types'
import { quietBtn, linkBtn, primaryBtn, headingCard } from '../ui/kit'

// Pieces of the library scan shown in both the Tags tab and the Cleanup tab.

export function formatWhen(ms: number | null, short = false): string {
  if (!ms) return 'never'
  const mins = Math.round((Date.now() - ms) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return short ? `${hours} h ago` : `${hours} hour${hours === 1 ? '' : 's'} ago`
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

// While a scan runs: a card with a progress bar and Cancel
export function ScanProgressCard({ progress }: { progress: TagScanProgress | null }): React.JSX.Element {
  const p = progress
  const pct = p && p.pages > 0 ? Math.min(100, Math.round((p.page / p.pages) * 100)) : 0
  const label = p?.phase === 'finishing' ? 'Finishing up…'
    : p?.phase === 'missing' ? `Checking for deleted photos… ${p.photos.toLocaleString()} of ${p.total.toLocaleString()}`
    : p?.phase === 'albums' ? (p.pages > 0 ? `Reading albums… ${p.page.toLocaleString()} of ${p.pages.toLocaleString()}` : 'Reading albums…')
    : p && p.pages > 0
    ? `Reading photos… ${p.photos.toLocaleString()}${p.total ? ` of ${p.total.toLocaleString()}` : ''}`
    : 'Starting…'
  return (
    <div style={styles.center}>
      <div style={styles.progressCard}>
        <div style={styles.cardTitle}>{progress?.mode === 'refresh' ? 'Updating your library list' : 'Building your library list'}</div>
        <div style={styles.barTrack}><div style={{ ...styles.barFill, width: `${pct}%` }} /></div>
        <div style={styles.muted}>{label}</div>
        <button style={styles.secondaryBtn} onClick={() => window.flickrAPI.cancelTagScan()}>Cancel</button>
      </div>
    </div>
  )
}

// Cleanup's one data control: how fresh the library list is, and what to do about it. Layout C from Clara's mock-up (3.34 UAT, the owner's pick):
// today's news first in a soft band, one short line per button, and the Rebuild details in the Rebuild question where the decision is made.
// The button reads as a menu (no refresh icon, named for the list).
export function LibraryDataChip({ status: given, onUpdate, onRebuild, compact }: { status: TagIndexStatus; onUpdate: () => void; onRebuild: () => void; compact?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [fresh, setFresh] = useState<TagIndexStatus | null>(null)   // read again each time the panel opens, so "today" is today
  const [, setTick] = useState(0)
  const box = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const status = open && fresh ? fresh : given
  useEffect(() => { const t = setInterval(() => setTick(n => n + 1), 60000); return () => clearInterval(t) }, [])   // "2 min ago" keeps up
  useEffect(() => {
    if (!open) return
    void window.flickrAPI.getTagIndexStatus().then(setFresh).catch(() => undefined)
    panel.current?.focus()   // focus moves into the panel, so the news is read out before the buttons
    const away = (e: MouseEvent): void => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    // Heard first (capture) and marked handled, so the same Esc doesn't also clear rows ticked in the list behind (as the Plan box, 3.30)
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !document.querySelector('[data-ff-viewer], [data-dialog]')) { e.preventDefault(); e.stopPropagation(); setOpen(false); button.current?.focus() } }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc, true) }
  }, [open])
  const old = !status.lastScanAt || Date.now() - status.lastScanAt > 7 * 24 * 3600 * 1000
  const days = status.lastScanAt ? Math.floor((Date.now() - status.lastScanAt) / 86400000) : null
  const dotNote = !status.lastScanAt ? 'Your library list has not been read yet. Open this menu to build it.'
    : old ? `Your library list was last updated ${countOf(days ?? 0, 'day')} ago, so search and Health Check may miss recent changes. Press here and choose Update now.`
    : `FlickrFetch's saved list of all your Flickr photos, used for search and Health Check. Last updated ${formatWhen(status.lastScanAt)}. Press here to update it or see what changed today.`   // Paige, 3.37 cold read
  // Out of date is said in words and with the warning icon, not by color alone (Clara C5, 3.37)
  const label = old && status.lastScanAt
    ? `Library · ${formatWhen(status.lastScanAt, true)}`   // out of date: the warning icon and amber say so (a shape, not only a color); the words stay short (3.37 UAT)
    : `Library · ${formatWhen(status.lastScanAt, true)}`   // "Library": the name the app's instructions use, without the extra width of "Library list" (3.37 UAT)
  const news = todayNews(status)
  const updatedToday = !!status.lastScanAt && calendarDaysAgo(status.lastScanAt) === 0
  const time = (t: number): string => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const lastUpdated = (t: number): string => { const d = calendarDaysAgo(t); return d === 0 ? `today at ${time(t)}` : d === 1 ? `yesterday at ${time(t)}` : `${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} at ${time(t)}` }
  const ago = status.lastFullScanAt ? calendarDaysAgo(status.lastFullScanAt) : 0
  const rebuilt = status.lastFullScanAt ? `Rebuilt ${new Date(status.lastFullScanAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} (${ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `${ago} days ago`})` : 'Never rebuilt'
  const auto = status.autoUpdate === 'open' ? 'FlickrFetch also updates your list each time you open the app.'
    : status.autoUpdate === 'off' ? 'FlickrFetch doesn’t update it on its own; you can change that in Settings › General.'
    : 'FlickrFetch also updates your list once a day while it’s open.'
  return (
    <span ref={box} style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        ref={button}
        style={{ ...quietBtn, display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 12px', ...(old ? { border: '1px solid var(--ff-warning)', background: 'var(--ff-warning-bg)' } : {}) }}
        onClick={() => { setOpen(o => !o); setFresh(null) }} aria-expanded={open} aria-haspopup="dialog"
        aria-label={`Library, last updated ${formatWhen(status.lastScanAt)}${old && status.lastScanAt ? ', out of date' : ''}. Opens a menu: What changed today, Update now and Rebuild from scratch.`}
        title={[dotNote, news.length ? `Changes found today: ${news.join(', ')}` : ''].filter(Boolean).join('\n')}
      >
        {/* Quiet when all is well: only an out-of-date list gets a mark, the warning icon on the left (3.37 UAT: the green dot added nothing) */}
        {old && <Icon name="warning" size={16} style={{ color: 'var(--ff-warning)' }} />}
        {label}
        <Icon name="chevronDown" size={10} style={{ opacity: 0.6 }} />
      </button>
      {open && (
        <div ref={panel} tabIndex={-1} data-ff-panel="" style={styles.dataPanel} role="dialog" aria-label="Your library list">
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ff-navy)' }}>Your library list</div>
          <div style={{ ...styles.muted, fontSize: 12, marginTop: 2 }}>{countOf(status.indexedPhotos, 'photo')} · {status.tagCount.toLocaleString()} different {status.tagCount === 1 ? 'tag' : 'tags'}. FlickrFetch’s copy of your photo details, kept on this Mac.</div>
          <div style={styles.newsBand} role="status">
            {!updatedToday ? <span>Not checked yet today.</span>
              : news.length === 0 ? <span>Nothing changed today.</span>
              : (<>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ff-navy)' }}>Changes found today</div>
                  <ul style={{ listStyle: 'none', margin: '4px 0', padding: 0 }}>{news.map(n => <li key={n} style={{ padding: '2px 0' }}>{n}</li>)}</ul>
                  <div style={{ ...styles.muted, fontSize: 12 }}>Your list already has these changes.</div>
                </>)}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
            <button style={styles.updateBtn} onClick={() => { setOpen(false); onUpdate() }}><Icon name="refresh" /> Update now</button>
            <span style={{ ...styles.muted, fontSize: 12 }}>Gets new and edited photos in a few seconds.</span>
          </div>
          <div style={{ ...styles.muted, fontSize: 12, marginTop: 6 }}>{status.lastScanAt ? `Last updated ${lastUpdated(status.lastScanAt)}. ` : ''}{auto} Photos deleted on Flickr leave your list at the first update each day.</div>
          <div style={{ height: 1, background: 'var(--ff-border)', margin: '12px 0' }} />
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
            <button style={{ ...styles.linkBtn, whiteSpace: 'nowrap', padding: 0, fontSize: 13 }} onClick={() => { setOpen(false); onRebuild() }}>Rebuild from scratch…</button>
            <span style={{ flex: 1 }} />
            <span style={{ ...styles.muted, fontSize: 12, whiteSpace: 'nowrap' }}>{rebuilt}</span>
          </div>
          <div style={{ ...styles.muted, fontSize: 12, marginTop: 4 }}>Try this if the photo count above doesn’t match the count on Flickr.</div>
        </div>
      )}
    </span>
  )
}

// Today's library history (#579), one item each: what left, what changed on Flickr outside FlickrFetch, what arrived. Empty on a quiet day.
export function todayNews(status: TagIndexStatus): string[] {
  const t = status.historyToday
  if (!t) return []
  return [
    t.gone ? `${countOf(t.gone, 'photo')} deleted on Flickr` : '',
    t.changed ? `${countOf(t.changed, 'photo')} edited on Flickr` : '',
    t.new ? `${countOf(t.new, 'photo')} added on Flickr` : '',
  ].filter(Boolean)
}

// Whole calendar days between then and today (Dec 13 seen on Dec 15 is 2 days ago, whatever the hour)
export function calendarDaysAgo(t: number, now = Date.now()): number {
  const day = (x: number): number => { const d = new Date(x); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000 }
  return Math.max(0, Math.round(day(now) - day(t)))
}


// "Not now" on the upgrade notice hides it until the app is opened again (a Rebuild is what makes it go for good)
let upgradeNoticeHidden = false
const noticeListeners = new Set<() => void>()   // every notice on screen follows the same flag
const hideUpgradeNotice = (): void => { upgradeNoticeHidden = true; noticeListeners.forEach(l => l()) }
const watchUpgradeNotice = (l: () => void): (() => void) => { noticeListeners.add(l); return () => { noticeListeners.delete(l) } }

// The "numbers differ" notice can be dismissed. It stays dismissed for those two numbers and comes back when either one changes (the remembered pair is kept on this computer).
const GAP_KEY = 'ff-dismissed-count-gap'
const readGap = (): string => { try { return localStorage.getItem(GAP_KEY) ?? '' } catch { return '' } }
let dismissedGap = readGap()
const dismissGap = (pair: string): void => { dismissedGap = pair; try { localStorage.setItem(GAP_KEY, pair) } catch { /* it just comes back next time */ } noticeListeners.forEach(l => l()) }

// Warnings under the data line: the library list and Flickr disagree, or the last scan failed
export function ScanNotices({ status, scanError, onRebuild }: { status: TagIndexStatus; scanError: string | null; onRebuild: () => void }): React.JSX.Element {
  const libraryGap = status.flickrTotal !== null ? status.flickrTotal - status.indexedPhotos : 0
  const hidden = useSyncExternalStore(watchUpgradeNotice, () => upgradeNoticeHidden)
  const gapDismissed = useSyncExternalStore(watchUpgradeNotice, () => dismissedGap)
  const pair = `${status.flickrTotal}|${status.indexedPhotos}`
  return (
    <>
      {(libraryGap < 0 || libraryGap > 10) && gapDismissed !== pair && (
        <div style={{ ...styles.notice, display: 'flex', gap: 12, alignItems: 'flex-start' }} role="status">
          <span style={styles.alertIcon}><Icon name="warning" size={18} /></span>
          <span style={{ flex: 1, minWidth: 0 }}>Flickr has {countOf(status.flickrTotal ?? 0, 'photo')}, but your library list has {status.indexedPhotos.toLocaleString()}. Click Rebuild… to read every photo again so the two match. It takes three to five minutes.</span>
          <button style={styles.secondaryBtn} onClick={onRebuild}>Rebuild…</button>
          <button style={styles.dismiss} onClick={() => dismissGap(pair)} aria-label="Dismiss this notice" title="Dismiss until the numbers change"><Icon name="close" /></button>
        </div>
      )}
      {status.hasIndex && (!status.hasCatalogV3 || !status.hasAlbums) && !hidden && (
        <div style={{ ...styles.notice, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 260 }}>This version of FlickrFetch checks a few more details about your photos and albums, so some checks stay empty until you rebuild your library list. Press Rebuild once; it takes a few minutes.</span>
          <button style={styles.secondaryBtn} onClick={onRebuild}>Rebuild…</button>
          <button style={styles.linkBtn} onClick={hideUpgradeNotice} title="Hide this until you next open FlickrFetch">Not now</button>
        </div>
      )}
      {status.albumsPartial && !scanError && (
        <div style={styles.notice} role="status">Flickr sent only part of your album list at the last update, so FlickrFetch kept the albums it already had. Some you deleted on Flickr may still show here. Press Update to try again.</div>
      )}
      {scanError && <div style={{ ...styles.notice, color: 'var(--ff-error)' }}>{scanError}</div>}
    </>
  )
}

// A short line for a toolbar: sizes and age, with an (i) that explains the report
// The data line: how big the library list is, when it was last updated, Update and Rebuild, plus any warnings
export function ScanLine({ status, scanError, onRefresh, onFullRescan }: {
  status: TagIndexStatus
  scanError: string | null
  onRefresh: () => void
  onFullRescan: () => void
}): React.JSX.Element {
  return (
    <>
      <div style={styles.header}>
        <div style={styles.headline}>
          Tags on your <strong>{status.indexedPhotos.toLocaleString()}</strong> photos   {/* the tag total is given once, above the list, where it matches what is shown (Clara, 3.31 UAT) */}
        </div>
        <div style={{ flex: 1 }} />
        <LibraryDataChip status={status} onUpdate={onRefresh} onRebuild={onFullRescan} />
      </div>
      <ScanNotices status={status} scanError={scanError} onRebuild={onFullRescan} />
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  center: { height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--ff-cream)' },
  header: { display: 'flex', alignItems: 'center', gap: '8px', padding: '12px 24px 6px', fontSize: '13px', color: 'var(--ff-text)' },
  headline: { fontSize: '14px' },
  muted: { color: 'var(--ff-text-secondary)', fontSize: '13px' },
  notice: { margin: '0 24px 6px', padding: '8px 12px', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: '8px', fontSize: '13px', color: 'var(--ff-text-secondary)' },
  secondaryBtn: { ...quietBtn, padding: '4px 12px' },
  newsBand: { marginTop: 12, padding: '8px 12px', background: 'var(--ff-warm)', borderRadius: 8, fontSize: 13, color: 'var(--ff-text)', lineHeight: 1.4 },
  alertIcon: { color: 'var(--ff-warning)', display: 'inline-flex', flex: 'none', marginTop: 2 },
  dismiss: { background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: 'var(--ff-text-secondary)', display: 'inline-flex', flex: 'none', borderRadius: 6 },
  linkBtn: { ...linkBtn, fontSize: '13px' },
  progressCard: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', width: '360px', padding: '24px', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: '12px' },
  cardTitle: { ...headingCard },
  barTrack: { width: '100%', height: '8px', background: 'var(--ff-border)', borderRadius: '4px', overflow: 'hidden' },
  barFill: { height: '100%', background: 'var(--ff-pink)', transition: 'width 0.3s' },
  updateBtn: { ...primaryBtn, whiteSpace: 'nowrap' },
  dataPanel: { position: 'absolute', top: 'calc(100% + 6px)', right: 0, width: 370, background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: 12, boxShadow: '0 10px 30px var(--ff-shadow-mid)', padding: '12px 16px', zIndex: 'var(--ff-z-menu)' }
}
