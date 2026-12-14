import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { countOf } from '../../shared/counts'
import TagEditPill from './TagEditPill'
import Icon from '../ui/Icon'
import type { TagIndexStatus, TagScanProgress } from '../../shared/types'
import { quietBtn, linkBtn, primaryBtn, headingCard } from '../ui/kit'
import RichNote from '../ui/RichNote'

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

// Cleanup's one data control: how fresh the library list is, and what to do about it. Opens a small panel with the
// counts, a main Update button and a quieter Rebuild.
export function LibraryDataChip({ status, info, onUpdate, onRebuild, compact }: { status: TagIndexStatus; info?: string; onUpdate: () => void; onRebuild: () => void; compact?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent): void => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  const old = !status.lastScanAt || Date.now() - status.lastScanAt > 7 * 24 * 3600 * 1000
  // What the dot means, on hover: green while the list was read in the last 7 days, amber after that
  const days = status.lastScanAt ? Math.floor((Date.now() - status.lastScanAt) / 86400000) : null
  const dotNote = !status.lastScanAt ? 'Your library list has not been read yet. Open this menu to build it.'
    : old ? `Out of date: your library list was last read ${countOf(days ?? 0, 'day')} ago. Open this menu and choose Update now.`
    : 'Up to date: read within the last 7 days. This shows only how old the list is; it does not check Flickr.'
  const when = status.lastScanAt ? new Date(status.lastScanAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never'
  return (
    <span ref={box} style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        style={{ ...quietBtn, display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 12px', ...(old ? { border: '1px solid var(--ff-warning)', background: 'var(--ff-warning-bg)' } : {}) }}
        onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label="Library data: update or rebuild"
      >
        <span title={dotNote} style={{ width: 8, height: 8, borderRadius: '50%', background: old ? 'var(--ff-warning)' : 'var(--ff-success)' }} />
        <Icon name="refresh" size={15} />
        {compact ? '' : 'Updated '}{formatWhen(status.lastScanAt, compact)}
        <Icon name="chevronDown" size={10} style={{ opacity: 0.6 }} />
      </button>
      {open && (
        <div style={styles.dataPanel} role="dialog" aria-label="Your library list">
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ff-navy)' }}>Your library list</div>
          <div style={{ ...styles.muted, fontSize: 12, marginTop: 2 }}>{countOf(status.tagCount, 'tag')} · {countOf(status.indexedPhotos, 'photo')} · updated {when}</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 12 }}>
            <button style={styles.updateBtn} onClick={() => { setOpen(false); onUpdate() }}><Icon name="refresh" /> Update now</button>
            <span style={{ ...styles.muted, fontSize: 12 }}>Looks for new and edited photos, usually a few seconds. It does not notice deleted photos.</span>
          </div>
          <div style={{ height: 1, background: 'var(--ff-border)', margin: '12px 0 8px' }} />
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <button style={{ ...styles.linkBtn, whiteSpace: 'nowrap', padding: 0, fontSize: 13 }} onClick={() => { setOpen(false); onRebuild() }}>Rebuild from scratch…</button>
            <span style={{ ...styles.muted, fontSize: 12 }}>Reads every photo again, three to five minutes. Use it after deleting photos, or if the counts look wrong.</span>
          </div>
          {info && <div style={{ ...styles.muted, fontSize: 12, marginTop: 8 }}><RichNote text={info} /></div>}
        </div>
      )}
    </span>
  )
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
          <span style={{ flex: 1, minWidth: 0 }}>Flickr reports {countOf(status.flickrTotal ?? 0, 'photo')} but {status.indexedPhotos.toLocaleString()} are in your library list. Photos may have been added or removed. Update picks up new and changed photos, but only a Rebuild drops deleted ones.</span>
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
        <TagEditPill />
        <LibraryDataChip status={status} info={'Tags are read from your photos once and kept on this computer.\n\nReading and updating this list change nothing on Flickr or your files. Edit tag changes your tags on Flickr, only when you choose to.'} onUpdate={onRefresh} onRebuild={onFullRescan} />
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
