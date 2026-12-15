import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import PhotoPeek, { type TheirDrill } from './PhotoPeek'
import BatchEditButton from './BatchEditButton'
import { openTitle, rangeOpts, type RangeOpts } from './DateFilterBar'
import type { AlbumFitPhoto, CameraRollDay, DayPhoto, PrivacyScope, DateExtra } from '../../shared/types'
import { PhotoTile } from './DateViewParts'
import LoadFailed from './LoadFailed'
import { itemsLabel, countOf } from '../../shared/counts'
import { quietBtn, primaryBtn, linkBtn, segGroup, selectedOn, segBtn as segBtnBase } from '../ui/kit'
import ScreenTop from '../ui/ScreenTop'
import MoreMenu from '../ui/MoreMenu'

// Camera roll: the photos of one month or one day in calendar order, grouped by day, like the camera roll in
// the Photos app. Built from the local photo list, so it opens instantly. Shown inside the Timeline.

interface Props {
  mine?: boolean                // false for someone else's photos (#415): no Photostream or organizer, which are yours
  from: string                  // YYYY-MM-DD
  to: string
  title: string                 // "November 2018" or "November 22, 2018"
  scope: PrivacyScope
  extra?: DateExtra             // the Photos / Videos switch and the album choice of the Timeline
  extraText?: string            // the same, in words, for counts and download notes
  onOpenRange: (from: string, to: string, opts: RangeOpts) => void
  onDownload: (photos: { id: string; title: string }[], title: string, note: string) => void
  onSeeOnThisDay: (() => void) | null   // for a single day: the same date across the years
  heading?: React.ReactNode             // replaces the plain title (the Timeline puts its back button and arrows here)
  filters: React.ReactNode              // the media switch and Filters button (row 2 of the shared top)
  info?: React.ReactNode                // the count line on the right of row 2
  whose?: string                        // "your", or "Ana’s" for someone else's photos (#415)
  leaveSelect?: number                  // goes up when Esc should leave Select photos (the Timeline owns the Esc key)
  onSelectingChange?: (on: boolean) => void
  onTheirDrill?: (d: TheirDrill) => void   // someone else's photos: a tag or date clicked in the viewer opens their Photos tab
}

const PAGE_DAYS = 14

function dayHeading(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
}

export default function CameraRoll({ from, to, title, scope, extra, extraText, onOpenRange, onDownload, onSeeOnThisDay, heading, filters, info, mine = true, whose = 'your', leaveSelect = 0, onSelectingChange, onTheirDrill }: Props): React.JSX.Element {
  const [order, setOrder] = useState<'asc' | 'desc'>('asc')
  const xk = JSON.stringify(extra ?? null)   // a stable key, so a new but equal choice does not reload the roll
  const extraOf = (): DateExtra => (JSON.parse(xk) as DateExtra | null) ?? {}
  const [days, setDays] = useState<CameraRollDay[]>([])
  const [totalDays, setTotalDays] = useState(0)
  const [totalPhotos, setTotalPhotos] = useState(0)
  const [totalVideos, setTotalVideos] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState<Map<string, DayPhoto>>(new Map())
  const [selectMode, setSelectMode] = useState(false)   // Select photos: a click ticks a photo; otherwise a click opens it
  const [peek, setPeek] = useState<string | null>(null)   // the photo open in the viewer, by id
  const reqRef = useRef(0)

  const load = useCallback(async (offset: number): Promise<void> => {
    const req = ++reqRef.current
    if (offset === 0) setLoading(true)
    setFailed(false)
    try {
      const v = await window.flickrAPI.getCameraRoll({ from, to, scope, order, offset, limit: PAGE_DAYS, ...extraOf() })
      if (req !== reqRef.current) return
      setDays(prev => (offset === 0 ? v.days : [...prev, ...v.days]))
      setTotalDays(v.totalDays); setTotalPhotos(v.totalPhotos); setTotalVideos(v.totalVideos)
      setLoading(false)
    } catch {
      if (req !== reqRef.current) return
      setFailed(true); setLoading(false)
    }
  }, [from, to, scope, order, xk]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setSelected(new Map()); setSelectMode(false); setPeek(null); void load(0) }, [load])
  // Esc in Select photos does what Done does and keeps the day open, rather than closing the day (Clara, 3.32 review). Done clears the
  // selection, as on the Photostream and in Health Check, so Esc means the same everywhere
  useEffect(() => { if (leaveSelect > 0) { setSelectMode(false); setSelected(new Map()) } }, [leaveSelect])
  useEffect(() => { onSelectingChange?.(selectMode) }, [selectMode, onSelectingChange])
  useEffect(() => () => onSelectingChange?.(false), [onSelectingChange])
  // The photos the viewer steps through: every photo on the page, in the order shown
  const peekList = useMemo<AlbumFitPhoto[]>(() => days.flatMap(d => d.photos).map(p => ({ photoId: p.id, title: p.title, thumbUrl: p.thumbUrl, flickrUrl: '', privacy: p.privacy, dateTaken: p.dateTaken, media: p.media })), [days])

  const scopeNote = (scope === 'public' ? ' (public only)' : scope === 'notpublic' ? ' (not public only)' : '') + (extraText ?? '')
  const toggle = (p: DayPhoto): void => setSelected(prev => { const n = new Map(prev); if (n.has(p.id)) n.delete(p.id); else n.set(p.id, p); return n })
  const downloadDay = async (date: string, label: string): Promise<void> => {
    const photos = await window.flickrAPI.getDatePhotoIds({ kind: 'range', from: date, to: date, scope, ...extraOf() })
    if (photos.length) onDownload(photos, `Camera roll, ${label}`, `Photos taken on ${label}${scopeNote}`)
  }
  const downloadAll = async (): Promise<void> => {
    const photos = await window.flickrAPI.getDatePhotoIds({ kind: 'range', from, to, scope, ...extraOf() })
    if (photos.length) onDownload(photos, `Camera roll, ${title}`, `Photos taken in ${title}${scopeNote}`)
  }

  return (
    <div>
      <ScreenTop
        context={<>
          {heading ?? <b style={{ color: 'var(--ff-navy)', fontSize: 14 }}>{title}</b>}
          <span style={styles.muted}>{itemsLabel(totalPhotos, totalVideos)} on {totalDays.toLocaleString()} day{totalDays === 1 ? '' : 's'}{scopeNote}</span>
        </>}
        actions={<>
          {/* The album's order on every photo screen: Download first and pink, then Select photos (Clara, 3.32; owner confirmed) */}
          <button style={styles.primary} disabled={totalPhotos === 0} onClick={() => void downloadAll()}>Download all {totalPhotos.toLocaleString()}</button>
          {!selectMode && <button style={{ ...styles.btn, display: 'inline-flex', alignItems: 'center', gap: 6 }} disabled={totalPhotos === 0} onClick={() => setSelectMode(true)}><Icon name="check" /> Select photos</button>}
          <MoreMenu items={[
            ...(onSeeOnThisDay ? [{ key: 'otd', label: 'See in On This Day', title: 'This date in every year', onClick: onSeeOnThisDay }] : []),
            ...(mine ? [{ key: 'stream', label: 'Open in Photostream', title: extra?.albumIds?.length ? openTitle(extra, 'that period') : undefined, onClick: () => onOpenRange(from, to, rangeOpts(extra)) }] : [])
          ]}>
            {mine && <BatchEditButton style={styles.menuBtn} getIds={async () => (await window.flickrAPI.getDatePhotoIds({ kind: 'range', from, to, scope, ...extraOf() })).map(p => p.id)} />}
          </MoreMenu>
        </>}
        filters={filters}
        info={<>
          {info}
          <div style={styles.seg} role="group" aria-label="Order">
            {(['asc', 'desc'] as const).map(o => (
              <button key={o} aria-pressed={order === o} style={{ ...styles.segBtn, ...(order === o ? styles.segOn : {}) }} onClick={() => setOrder(o)}>{o === 'asc' ? 'Oldest first' : 'Newest first'}</button>
            ))}
          </div>
        </>}
      />
      <div style={{ height: 8 }} />

      {selectMode && (
        <div style={{ ...styles.bar, background: 'var(--ff-tint)', border: '1px solid #ffc2de', borderRadius: 8, padding: '6px 8px' }}>
          {/* The same words on every select row (Paige, 3.32 copy review) */}
          <span style={styles.muted} role="status">{selected.size > 0 ? `${countOf(selected.size, 'photo')} selected` : 'Click photos to select them.'}{selected.size > 0 && from === to ? '. Moving to another day clears your selection.' : ''}</span>
          {/* Select all, as on the Photostream and in albums (3.32 UAT): the photos on screen, not every photo of the period */}
          {peekList.length > 0 && selected.size < peekList.length && <button style={styles.btn} title={`Select the ${countOf(peekList.length, 'photo')} shown below.`} onClick={() => setSelected(new Map(days.flatMap(d => d.photos).map(p => [p.id, p] as const)))}>Select all {peekList.length.toLocaleString()} shown</button>}
          <button style={styles.btn} disabled={selected.size === 0} onClick={() => onDownload([...selected.values()].map(p => ({ id: p.id, title: p.title })), `Camera roll, ${title} (selected)`, 'Only the photos you selected')}>{selected.size > 0 ? `Download ${countOf(selected.size, 'photo')}` : 'Download selected'}</button>
          {mine && <BatchEditButton inline style={styles.btn} getIds={async () => [...selected.values()].map(p => p.id)} />}
          {selected.size > 0 && <button style={styles.link} onClick={() => setSelected(new Map())}>Clear selection</button>}
          <button style={styles.btn} onClick={() => { setSelectMode(false); setSelected(new Map()) }}>Done</button>
        </div>
      )}

      {failed && days.length === 0 ? <LoadFailed what={`${whose} photos`} onRetry={() => void load(0)} />
        : loading && days.length === 0 ? <div style={styles.muted}>Loading {whose} photos…</div>
        : days.length === 0 ? <div style={styles.muted}>No photos here{scopeNote}.</div>
        : days.map(d => (
          <div key={d.date} style={{ margin: '12px 0 4px' }}>
            <div style={styles.dayHead}>
              <b style={{ fontSize: 14, color: 'var(--ff-navy)' }}>{dayHeading(d.date)}</b>
              {from !== to && <span style={styles.muted}>{itemsLabel(d.count, d.videos)}</span>}
              {from !== to && (
                <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 12 }}>
                  {mine && <button style={styles.link} onClick={() => onOpenRange(d.date, d.date, rangeOpts(extra))}>Open in Photostream</button>}
                  <button style={styles.link} onClick={() => void downloadDay(d.date, dayHeading(d.date))}>Download this day</button>
                </span>
              )}
            </div>
            <div style={styles.tiles}>{d.photos.map(p => <PhotoTile key={p.id} mine={mine} photo={p} selected={selectMode && selected.has(p.id)} selectMode={selectMode} onClick={() => (selectMode ? toggle(p) : setPeek(p.id))} />)}</div>
            {d.count > d.photos.length && <div style={styles.muted}>Showing the first {d.photos.length} of {countOf(d.count, 'photo')}. {mine ? `To see all ${d.count.toLocaleString()}, click Open in Photostream. To download them, click Download this day.` : `To get all ${d.count.toLocaleString()}, click Download this day.`}</div>}
          </div>
        ))}

      {failed && days.length > 0 && <LoadFailed what="more days" onRetry={() => void load(days.length)} />}
      {days.length < totalDays && (
        <button style={styles.more} onClick={() => void load(days.length)}>Show more days ({(totalDays - days.length).toLocaleString()} left)</button>
      )}
      {peek && peekList.length > 0 && <PhotoPeek inPane notMine={!mine} onTheirDrill={mine ? undefined : onTheirDrill} photos={peekList} start={Math.max(0, peekList.findIndex(p => p.photoId === peek))} sourceName={`Timeline, ${title}`} onClose={() => setPeek(null)} />}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  bar: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '0 0 8px' },
  muted: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  seg: { ...segGroup },
  segBtn: { ...segBtnBase },
  segOn: { ...selectedOn },
  btn: { ...quietBtn },
  primary: { ...primaryBtn },
  link: { ...linkBtn },
  menuBtn: { background: 'none', border: 'none', padding: '6px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer', textAlign: 'left', width: '100%' },
  dayHead: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8 },
  more: { width: '100%', margin: '16px 0 8px', padding: 8, background: 'none', border: '1px dashed var(--ff-line-strong)', borderRadius: 8, color: 'var(--ff-text-secondary)', fontSize: 13, cursor: 'pointer' }
}
