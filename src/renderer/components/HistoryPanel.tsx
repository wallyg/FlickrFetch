import { localDay } from '../../shared/localDay'
import React, { useEffect, useState, useMemo, useRef } from 'react'
import { videoParts } from '../../shared/batchSummary'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import ChangesList from './ChangesList'
import Icon from '../ui/Icon'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { quietBtn, dangerBtn, putAsideBtn, smallBtn, headingDialog, linkBtn, segBtn, segGroup, selectedOn } from '../ui/kit'
import PhotoPeek from './PhotoPeek'
import { isGoneFromFlickr } from '../../shared/goneFromFlickr'
import type { BatchLogEntry, PhotoDownloadRecord, DiscoverDownloadRecord, FlickrAlbum, FailedPhoto, AlbumFitPhoto } from '../../shared/types'
import EmptyState from './EmptyState'
import { sizeTag } from '../../shared/downloadLimits'
import DateInput from '../ui/DateInput'

interface HistoryPanelProps {
  onClose: () => void
}

type Tab = 'batches' | 'photos' | 'discover'
const DOWNLOADS: readonly [Tab, string][] = [['batches', 'Batches'], ['photos', 'Photos'], ['discover', 'Discover']]

type DatePreset = 'all' | 'last24h' | 'last7d' | 'last30d' | 'last60d' | 'custom'
type ClearMode = 'idle' | 'choose' | 'confirm-preset' | 'confirm-before' | 'confirm-after' | 'confirm-all'

// ── Shared formatters ────────────────────────────────────────────────────────

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit'
  })
}

function formatDateShort(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric'
  })
}

// Semantic aliases onto the brand tokens defined in index.html
const C = {
  downloaded:  'var(--ff-success)',
  error:       'var(--ff-error)',
  skipped:     'var(--ff-text-secondary)',
  partial:     'var(--ff-warning)',
  complete:    'var(--ff-success)',
  cancelled:   'var(--ff-slate)',
  errorDot:    'var(--ff-error)',
  text:        'var(--ff-text)',
  muted:       'var(--ff-text-muted)',
  subtle:      'var(--ff-text-secondary)',
} as const

// ── Batches tab ──────────────────────────────────────────────────────────────

function sourceLabel(entry: BatchLogEntry): string {
  if (entry.sourceType === 'photostream') return 'Photostream'
  if (entry.sourceType === 'selected') return `Selected — ${entry.source}`
  if (entry.sourceType === 'discover_people') return `User — ${entry.source}`
  if (entry.sourceType === 'discover_groups') return `Groups — ${entry.source}`
  if (entry.sourceType === 'discover') return `Explore — ${entry.source}`
  return entry.source
}

function statusCircleColor(status: BatchLogEntry['status']): string {
  switch (status) {
    case 'complete':  return C.complete
    case 'partial':   return C.partial
    case 'cancelled': return C.cancelled
    case 'error':     return C.errorDot
  }
}

// Each download's mark says how it went by its shape as well as its color, with a name for screen readers: a check, a warning triangle, a cross or a
// dash, the same icons the download bar's list uses (Clara C6, 3.37)
const STATUS_MARK: Record<BatchLogEntry['status'], { icon: 'check' | 'warning' | 'close' | 'minus'; name: string }> = {
  complete: { icon: 'check', name: 'Complete' }, partial: { icon: 'warning', name: 'Partly downloaded' }, error: { icon: 'close', name: 'Failed' }, cancelled: { icon: 'minus', name: 'Canceled' }
}
function StatusCircle({ status }: { status: BatchLogEntry['status'] }): React.JSX.Element {
  const mark = STATUS_MARK[status]
  return (
    <span role="img" aria-label={mark.name} title={mark.name} style={{ display: 'inline-flex', flexShrink: 0, color: statusCircleColor(status) }}>
      <Icon name={mark.icon} size={13} />
    </span>
  )
}

function CountPill({ label, color, tip }: { label: React.ReactNode; color: string; tip?: string }): React.JSX.Element {
  return (
    <span title={tip} style={{ ...styles.pill, color, border: `1px solid ${color}`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
      {label}
    </span>
  )
}

function ExpandableSection({ label, color, defaultExpanded, children }: {
  label: string; color: string; defaultExpanded: boolean; children: React.ReactNode
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(defaultExpanded)
  return (
    <div style={styles.expandableWrap}>
      <button style={{ ...styles.expandableToggle, color }} onClick={() => setExpanded(e => !e)}>
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} /> {label}
      </button>
      {expanded && <div style={styles.expandableBody}>{children}</div>}
    </div>
  )
}

// Shown when a read of the download records fails, instead of waiting on Loading forever
function LoadFailed({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  return <p style={styles.empty}>Couldn't load this. <button style={{ background: 'none', border: 'none', color: 'var(--ff-blue)', cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline', padding: 0 }} onClick={onRetry}>Try again</button></p>
}

/** One photo a download couldn't save: its name, why (recorded from 3.26 on), and ways to look into it (3.26) */
function FailedItem({ photo, onOpen }: { photo: FailedPhoto; onOpen: (p: AlbumFitPhoto) => void }): React.JSX.Element {
  const [note, setNote] = useState('')
  const flickrUrl = `https://www.flickr.com/photo.gne?id=${photo.id}`
  const openHere = async (): Promise<void> => {
    setNote('Opening…')
    try {
      const { sizes, info } = await window.flickrAPI.getPhotoDetail(photo.id)
      const thumb = sizes.find(s => s.label === 'Square') ?? sizes[0]
      onOpen({ photoId: photo.id, title: info.title, thumbUrl: thumb?.source ?? '', flickrUrl, dateTaken: info.dateTaken ?? undefined })
      setNote('')
    } catch (err) {
      // Only Flickr's "not found" means the photo may be gone; being offline or Flickr being busy is said as such (code review, 8 Dec)
      setNote(isGoneFromFlickr(err) ? 'Flickr couldn\u2019t find this photo. It may have been deleted, or made private by someone else.' : 'Couldn\u2019t open it right now. Check your connection, then try again.')
    }
  }
  return (
    <li style={styles.failedItem}>
      <span style={styles.failedTitle}>{photo.title || `Photo ${photo.id}`}</span>
      {photo.reason && <span style={styles.failedReason}>{photo.reason}</span>}
      <span style={styles.failedLinks}>
        <button style={styles.failedLink} onClick={() => void openHere()}>Open in FlickrFetch</button>
        <button style={styles.failedLink} onClick={() => window.flickrAPI.openExternal(flickrUrl)}>Open on Flickr <Icon name="external" /></button>
      </span>
      {note && <span style={styles.failedReason} role="status">{note}</span>}
    </li>
  )
}

function BatchesTab({ onClear }: { onClear: () => void }) {
  const [peek, setPeek] = useState<AlbumFitPhoto | null>(null)
  const [entries, setEntries] = useState<BatchLogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    setLoading(true); setFailed(false)
    window.flickrAPI.getBatchLog().then(log => {
      setEntries(log.filter(e => !['discover', 'discover_people', 'discover_groups'].includes(e.sourceType)))
      setLoading(false)
    }).catch(() => { setFailed(true); setLoading(false) })
  }, [attempt])

  async function handleClear() {
    if (!confirming) { setConfirming(true); return }
    await window.flickrAPI.clearBatchHistory()
    setConfirming(false)
    setEntries([])
    onClear()
  }

  if (loading) return <p style={styles.empty}>Loading…</p>
  if (failed) return <LoadFailed onRetry={() => setAttempt(n => n + 1)} />

  if (entries.length === 0) return (
    <EmptyState title="Your history starts here" body="Every download shows up here, with what was saved and what was skipped. Each is kept for 90 days." />
  )

  return (
    <>
      <div style={styles.tabBody}>
        {entries.map(entry => {
          // smartFiltered is only meaningful on batches that ran to the end (complete or partial);
          // on cancelled/error the residual just means "not yet processed".
          const smartFiltered = entry.status === 'complete' || entry.status === 'partial'
            ? entry.total - entry.downloaded - entry.skippedCollision - (entry.keptLarger ?? 0) - (entry.unavailable ?? 0) - entry.failed - (entry.gonePhotos?.length ?? 0)   // (no longer on Flickr is not "already downloaded", #425)
            : 0
          const isPartial = entry.downloaded > 0 && entry.failed > 0
          const canceled = entry.status === 'cancelled'
          const hasNoPills = !canceled && entry.downloaded === 0 && entry.failed === 0 && entry.skippedCollision === 0 && smartFiltered === 0 && !entry.keptLarger && !entry.unavailable && !(entry.status === 'error' && entry.notTried) && !(entry.gonePhotos?.length) && !entry.videosLeft
          return (
            <div key={entry.id} style={styles.row}>
              <div style={styles.rowTop}>
                <StatusCircle status={entry.status} />
                <span style={styles.source}>{sourceLabel(entry)}</span>
                <span style={styles.date}>{formatDate(entry.createdAt)}</span>
              </div>
              <div style={styles.rowCounts}>
                {entry.downloaded > 0 && (
                  <CountPill label={<><Icon name="check" /> {entry.downloaded} downloaded</>} color={C.downloaded} />
                )}
                {entry.failed > 0 && (
                  <CountPill label={<><Icon name="close" /> {entry.failed} failed</>} color={C.error} />
                )}
                {entry.skippedCollision > 0 && (
                  <CountPill label={`— ${entry.skippedCollision} already in the folder`} color={C.skipped} />
                )}
                {!!entry.unavailable && (
                  <CountPill label={`— ${entry.unavailable} not available from Flickr`} color={C.skipped} />
                )}
                {entry.status === 'error' && !!entry.notTried && (
                  <CountPill label={`— Stopped · ${entry.notTried} not tried`} color={C.skipped} />
                )}
                {!!entry.keptLarger && (
                  <CountPill label={`— ${entry.keptLarger} left out: your copy is larger`} color={C.skipped} />
                )}
                {smartFiltered > 0 && (
                  <CountPill label={`— ${smartFiltered} already downloaded`} color={C.skipped} />
                )}
                {/* A canceled download always says so, and how many weren't tried, so it can't look finished (#473) */}
                {canceled && (
                  <CountPill label={entry.notTried ? `— Canceled · ${entry.notTried} not tried` : '— Canceled'} color={C.skipped} />
                )}
                {/* Videos the Videos choice left out of this download (#473), worded as on the bar: ones stopped in the save window before their
                    original was saved say "not saved yet", not "saved separately" */}
                {videoParts(entry).map(part => (
                  <CountPill
                    key={part}
                    label={`— ${part}`}
                    tip={part.endsWith('skipped') ? 'You chose Skip for videos in Confirm download, so this download took the photos only.'
                      : part.endsWith('not saved yet') ? (part.startsWith('1 ') ? 'This video\u2019s original hadn\u2019t been saved when this download ended. To save it,' : 'These videos\u2019 originals hadn\u2019t been saved when this download ended. To save them,') + ' go to Health Check \u203a Backup \u203a Video originals.'
                      : 'You chose Save originals for videos in Confirm download: they were saved one at a time from Flickr in the save window, not in this download.'}
                    color={C.skipped}
                  />
                ))}
                {hasNoPills && (
                  <CountPill label="— nothing downloaded" color={C.skipped} />
                )}
              </div>
              {/* Why it couldn't start, stopped, or kept nothing (#350, #809) */}
              {entry.problem && <p style={styles.problem}>{entry.problem}</p>}
              {entry.gonePhotos && entry.gonePhotos.length > 0 && (
                <ExpandableSection label={`${entry.gonePhotos.length} no longer on Flickr — show details`} color={C.skipped} defaultExpanded={false}>
                  <ul style={styles.expandableList}>
                    {entry.gonePhotos.map(p => <FailedItem key={p.id} photo={p} onOpen={setPeek} />)}
                  </ul>
                </ExpandableSection>
              )}
              {entry.failedPhotos && entry.failedPhotos.length > 0 && (
                <ExpandableSection
                  label={`${entry.failed} failed — show details`}
                  color={C.error}
                  defaultExpanded={isPartial}
                >
                  <ul style={styles.expandableList}>
                    {entry.failedPhotos.map(p => <FailedItem key={p.id} photo={p} onOpen={setPeek} />)}
                  </ul>
                </ExpandableSection>
              )}
              {entry.skippedCollision > 0 && (
                <ExpandableSection
                  label={`${entry.skippedCollision} already in the folder — show details`}
                  color={C.skipped}
                  defaultExpanded={false}
                >
                  <ul style={styles.expandableList}>
                    <li style={styles.expandableItem}>These files were not downloaded because they are already in your download folder. To replace them or save a second copy, change &ldquo;If file already exists&rdquo; in Settings.</li>
                  </ul>
                </ExpandableSection>
              )}
            </div>
          )
        })}
      </div>
      <div style={styles.footer}>
        <button
          style={confirming ? styles.confirmBtn : styles.clearBtn}
          onClick={handleClear}
        >
          {confirming ? 'Click again to clear the download list' : 'Clear the download list'}
        </button>
        {confirming && (
          <button style={styles.cancelConfirm} onClick={() => setConfirming(false)}>Cancel</button>
        )}
      </div>
      {peek && <PhotoPeek photos={[peek]} start={0} sourceName="History" onClose={() => setPeek(null)} />}
    </>
  )
}

// ── Photos tab ───────────────────────────────────────────────────────────────

const DAY = 86400000

function presetRange(preset: DatePreset): { min?: number; max?: number } {
  const now = Date.now()
  switch (preset) {
    case 'last24h': return { min: now - DAY }
    case 'last7d':  return { min: now - 7  * DAY }
    case 'last30d': return { min: now - 30 * DAY }
    case 'last60d': return { min: now - 60 * DAY }
    default: return {}
  }
}

function PhotosTab() {
  const searchRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(true, searchRef)   // this tab is only mounted while it is showing
  const [allRecords, setAllRecords]       = useState<PhotoDownloadRecord[]>([])
  const [loading, setLoading]             = useState(true)
  const [searchMode, setSearchMode]       = useState<'title' | 'id'>('title')
  const [titleFilter, setTitleFilter]     = useState('')
  const [photoIdQuery, setPhotoIdQuery]   = useState('')

  // Date filter
  const [datePreset, setDatePreset]           = useState<DatePreset>('all')
  const [customDateMin, setCustomDateMin]     = useState('')
  const [customDateMax, setCustomDateMax]     = useState('')
  const [appliedDateMin, setAppliedDateMin]   = useState<number | undefined>()
  const [appliedDateMax, setAppliedDateMax]   = useState<number | undefined>()

  // Album filter
  const [albums, setAlbums]                     = useState<FlickrAlbum[]>([])
  const [albumsLoaded, setAlbumsLoaded]         = useState(false)
  const [albumsLoading, setAlbumsLoading]       = useState(false)
  const [selectedAlbum, setSelectedAlbum]       = useState<FlickrAlbum | null>(null)
  const [albumPhotoIds, setAlbumPhotoIds]       = useState<Set<string> | null>(null)
  const [albumFilterLoading, setAlbumFilterLoading] = useState(false)
  const [albumError, setAlbumError] = useState<string | null>(null)
  const albumRequest = useRef(0)   // which album choice is the latest, so a slow answer for an earlier one is dropped

  // Delete confirmation
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)

  // Clear records
  const [clearMode, setClearMode]           = useState<ClearMode>('idle')
  const [clearPresetMs, setClearPresetMs]   = useState<number | null>(null)
  const [clearPresetLabel, setClearPresetLabel] = useState('')
  const [clearDate, setClearDate]           = useState('')

  // Load all records on mount
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    setLoading(true); setFailed(false)
    window.flickrAPI.searchPhotoRecords({}).then(results => {
      setAllRecords(results)
      setLoading(false)
    }).catch(() => { setFailed(true); setLoading(false) })
  }, [attempt])

  // ── Date filter ──

  function handlePresetChange(preset: DatePreset) {
    setDatePreset(preset)
    if (preset === 'custom') {
      // Default end date to today when opening custom range
      if (!customDateMax) setCustomDateMax(localDay())
    } else {
      const { min, max } = presetRange(preset)
      setAppliedDateMin(min)
      setAppliedDateMax(max)
    }
  }

  function handleApplyCustomDate() {
    setAppliedDateMin(customDateMin ? new Date(customDateMin + 'T00:00:00').getTime() : undefined)
    setAppliedDateMax(customDateMax ? new Date(customDateMax + 'T23:59:59').getTime() : undefined)
  }

  function handleClearDateFilter() {
    setDatePreset('all')
    setCustomDateMin('')
    setCustomDateMax('')
    setAppliedDateMin(undefined)
    setAppliedDateMax(undefined)
  }

  function handleClearAllPhotoFilters() {
    setTitleFilter('')
    setPhotoIdQuery('')
    handleClearDateFilter()
    handleAlbumSelect('')
  }

  // ── Album filter ──

  async function handleLoadAlbums() {
    if (albumsLoaded) return
    setAlbumsLoading(true)
    setAlbumError(null)
    try {
      // Every page of albums (Flickr gives 500 at a time), one after another
      const all: FlickrAlbum[] = []
      let page = 1
      let pages = 1
      do {
        const result = await window.flickrAPI.getAlbums(page)
        all.push(...result.albums)
        pages = result.pages
        page++
      } while (page <= pages)
      setAlbums(all)
      setAlbumsLoaded(true)
    } catch {
      setAlbumError('Couldn\'t load your albums. Try again.')
    } finally {
      setAlbumsLoading(false)
    }
  }

  async function handleAlbumSelect(albumId: string) {
    const mine = ++albumRequest.current
    setAlbumError(null)
    if (!albumId) {
      setSelectedAlbum(null)
      setAlbumPhotoIds(null)
      setAlbumFilterLoading(false)
      return
    }
    const album = albums.find(a => a.id === albumId) ?? null
    setSelectedAlbum(album)
    if (!album) return

    setAlbumFilterLoading(true)
    setAlbumPhotoIds(null)
    try {
      // One page after another (a big album would otherwise send dozens of requests at once)
      const photoIds = new Set<string>()
      let page = 1
      let pages = 1
      do {
        const result = await window.flickrAPI.getAlbumPhotos(album.id, page)
        result.photos.forEach(p => photoIds.add(p.id))
        pages = result.pages
        page++
        if (mine !== albumRequest.current) return
      } while (page <= pages)
      setAlbumPhotoIds(photoIds)
    } catch {
      if (mine !== albumRequest.current) return
      setSelectedAlbum(null)
      setAlbumError('Couldn\'t load that album\'s photos. Try again.')
    } finally {
      if (mine === albumRequest.current) setAlbumFilterLoading(false)
    }
  }

  // ── Delete record ──

  async function handleDeleteRecord(photoId: string) {
    await window.flickrAPI.deletePhotoRecord(photoId)
    setAllRecords(prev => prev.filter(r => r.photoId !== photoId))
  }

  // ── Clear records ──

  function handlePresetClear(afterMs: number, label: string) {
    setClearPresetMs(afterMs)
    setClearPresetLabel(label)
    setClearMode('confirm-preset')
  }

  async function handleConfirmPresetClear() {
    if (clearPresetMs === null) return
    await window.flickrAPI.clearPhotoRecords(undefined, clearPresetMs)
    setAllRecords(prev => prev.filter(r => r.lastDownloadedAt <= clearPresetMs))
    setClearMode('idle')
    setClearPresetMs(null)
  }

  async function handleConfirmClearBefore() {
    if (!clearDate) return
    const beforeMs = new Date(clearDate + 'T23:59:59').getTime()
    await window.flickrAPI.clearPhotoRecords(beforeMs)
    setAllRecords(prev => prev.filter(r => r.lastDownloadedAt >= beforeMs))
    setClearMode('idle')
    setClearDate('')
  }

  async function handleConfirmClearAfter() {
    if (!clearDate) return
    const afterMs = new Date(clearDate + 'T00:00:00').getTime()
    await window.flickrAPI.clearPhotoRecords(undefined, afterMs)
    setAllRecords(prev => prev.filter(r => r.lastDownloadedAt <= afterMs))
    setClearMode('idle')
    setClearDate('')
  }

  async function handleConfirmClearAll() {
    await window.flickrAPI.clearPhotoRecords()
    setAllRecords([])
    setClearMode('idle')
  }

  // ── Filtered records ──

  const filteredRecords = useMemo(() => {
    let result = allRecords

    if (searchMode === 'id') {
      const q = photoIdQuery.trim()
      return q ? result.filter(r => r.photoId === q) : result
    }

    if (titleFilter.trim()) {
      const q = titleFilter.toLowerCase()
      result = result.filter(r => r.title.toLowerCase().includes(q))
    }
    if (appliedDateMin !== undefined) result = result.filter(r => r.lastDownloadedAt >= appliedDateMin)
    if (appliedDateMax !== undefined) result = result.filter(r => r.lastDownloadedAt <= appliedDateMax)
    if (albumPhotoIds) result = result.filter(r => albumPhotoIds.has(r.photoId))

    return result
  }, [allRecords, titleFilter, searchMode, photoIdQuery, appliedDateMin, appliedDateMax, albumPhotoIds])

  const isStale = (r: PhotoDownloadRecord) =>
    r.flickrLastUpdate > 0 && r.flickrLastUpdate * 1000 > r.lastDownloadedAt

  const hasDateFilter = datePreset !== 'all'

  // ── Render ──

  return (
    <>
      {/* Search + filter bar */}
      <div style={styles.photoSearchBar}>
        {/* Mode toggle */}
        <div style={styles.searchModeRow}>
          <button
            style={searchMode === 'title' ? styles.modeTabActive : styles.modeTab}
            onClick={() => { setSearchMode('title'); setPhotoIdQuery('') }}
          >By title</button>
          <button
            style={searchMode === 'id' ? styles.modeTabActive : styles.modeTab}
            onClick={() => { setSearchMode('id'); setTitleFilter('') }}
          >By photo ID</button>
        </div>

        {/* Search input */}
        <div style={styles.searchInputWrap}>
          <input
            ref={searchRef}
            style={styles.searchInput}
            placeholder={searchMode === 'title' ? 'Search by title…' : 'Enter photo ID…'}
            value={searchMode === 'title' ? titleFilter : photoIdQuery}
            onChange={e => searchMode === 'title'
              ? setTitleFilter(e.target.value)
              : setPhotoIdQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape' && (titleFilter || photoIdQuery)) { e.preventDefault(); e.stopPropagation(); setTitleFilter(''); setPhotoIdQuery('') } }}   // Esc clears it first, as on Changes on Flickr (Tess, 3.45)
          />
          {(titleFilter || photoIdQuery) && (
            <button
              style={styles.searchClearBtn}
              onClick={() => searchMode === 'title' ? setTitleFilter('') : setPhotoIdQuery('')}
              title="Clear search"
            ><Icon name="close" /></button>
          )}
        </div>

        {/* Date filter */}
        <div style={styles.filterRow}>
          <span style={styles.filterLabel}>Downloaded</span>
          <select
            style={styles.presetSelect}
            value={datePreset}
            onChange={e => handlePresetChange(e.target.value as DatePreset)}
          >
            <option value="all">All time</option>
            <option value="last24h">Last 24 hours</option>
            <option value="last7d">Last 7 days</option>
            <option value="last30d">Last 30 days</option>
            <option value="last60d">Last 60 days</option>
            <option value="custom">Custom range…</option>
          </select>
          {hasDateFilter && (
            <button style={styles.clearFilterX} onClick={handleClearDateFilter} title="Clear date filter"><Icon name="close" /></button>
          )}
        </div>

        {/* Custom date range */}
        {datePreset === 'custom' && (
          <div style={styles.filterRow}>
            <div style={styles.dateFieldWrap}>
              <DateInput style={styles.dateInput} value={customDateMin} onChange={e => setCustomDateMin(e.target.value)} />
              {customDateMin && (
                <button style={styles.dateFieldClear} onClick={() => setCustomDateMin('')} title="Clear start date"><Icon name="close" /></button>
              )}
            </div>
            <span style={styles.filterLabel}>–</span>
            <div style={styles.dateFieldWrap}>
              <DateInput style={styles.dateInput} value={customDateMax} onChange={e => setCustomDateMax(e.target.value)} />
              {customDateMax && (
                <button style={styles.dateFieldClear} onClick={() => setCustomDateMax('')} title="Clear end date"><Icon name="close" /></button>
              )}
            </div>
            <button style={styles.applyBtn} onClick={handleApplyCustomDate}>Apply</button>
            <button style={styles.cancelConfirm} onClick={handleClearDateFilter}>All time</button>
          </div>
        )}

        {/* Album filter */}
        <div style={styles.filterRow}>
          <span style={styles.filterLabel}>Album</span>
          {!albumsLoaded ? (
            <>
              <button style={styles.loadAlbumsBtn} onClick={handleLoadAlbums} disabled={albumsLoading}>
                {albumsLoading ? 'Loading…' : 'Load albums'}
              </button>
              {albumError && <span style={{ ...styles.filterLabel, color: 'var(--ff-error-ink)' }} role="alert">{albumError}</span>}
            </>
          ) : (
            <>
              <select
                style={{ ...styles.presetSelect, flex: 1, maxWidth: 220 }}
                value={selectedAlbum?.id ?? ''}
                onChange={e => handleAlbumSelect(e.target.value)}
              >
                <option value="">All</option>
                {albums.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
              </select>
              {albumFilterLoading && <span style={styles.filterLabel}>Loading…</span>}
              {albumError && <span style={{ ...styles.filterLabel, color: 'var(--ff-error-ink)' }} role="alert">{albumError}</span>}
              {selectedAlbum && !albumFilterLoading && (
                <button style={styles.clearFilterX} onClick={() => handleAlbumSelect('')} title="Clear album filter"><Icon name="close" /></button>
              )}
            </>
          )}
        </div>

        {/* Result count */}
        {!loading && allRecords.length > 0 && (
          <p style={styles.resultCount}>
            {filteredRecords.length === allRecords.length
              ? `${allRecords.length} records`
              : `${filteredRecords.length} of ${allRecords.length} records`}
          </p>
        )}
      </div>

      {/* Results */}
      <div style={styles.tabBody}>
        {loading ? (
          <p style={styles.empty}>Loading records…</p>
        ) : failed ? (
          <LoadFailed onRetry={() => setAttempt(n => n + 1)} />
        ) : allRecords.length === 0 ? (
          <EmptyState title="No downloads recorded yet" body="Photos are tracked here as you download them." />
        ) : albumFilterLoading ? (
          <p style={styles.empty}>Loading album photos…</p>
        ) : filteredRecords.length === 0 ? (
          <EmptyState title="No records match these filters" body="Try removing a filter.">
            <button style={styles.clearFiltersBtn} onClick={handleClearAllPhotoFilters}>Clear filters</button>
          </EmptyState>
        ) : (
          filteredRecords.map(r => (
            <div key={r.photoId} style={styles.photoRow}>
              {r.thumbnailUrl
                ? <img src={r.thumbnailUrl} alt="" style={styles.thumb} />
                : <div style={styles.thumbPlaceholder} />
              }
              <div style={styles.photoMeta}>
                <div style={styles.photoTitle}>
                  {r.title || <span style={styles.untitled}>Untitled</span>}
                </div>
                <div style={styles.photoSub}>
                  {isStale(r) && (
                    <span style={styles.staleIcon} title="Updated on Flickr since last download"><Icon name="warning" /></span>
                  )}
                  <span style={styles.photoDate}>{formatDateShort(r.lastDownloadedAt)}</span>
                  {sizeTag(r) && <span style={sizeTag(r) === 'Smaller size' ? styles.sizeTagSmaller : styles.sizeTag} title={sizeTag(r) === 'Smaller size' ? 'The Original was asked for and Flickr gave a smaller size' : 'Saved at the Original size'}>{sizeTag(r)}</span>}
                  <span style={styles.photoId}>{r.photoId}</span>
                </div>
              </div>
              {pendingDeleteId === r.photoId ? (
                <div style={styles.deleteConfirm}>
                  <span style={styles.deleteConfirmLabel}>Remove download record?</span>
                  <button
                    style={styles.deleteConfirmYes}
                    onClick={() => { setPendingDeleteId(null); handleDeleteRecord(r.photoId) }}
                    title="Confirm removal"
                  ><Icon name="check" /></button>
                  <button
                    style={styles.deleteConfirmNo}
                    onClick={() => setPendingDeleteId(null)}
                    title="Cancel"
                  ><Icon name="close" /></button>
                </div>
              ) : (
                <button
                  style={styles.deleteRecordBtn}
                  onClick={() => setPendingDeleteId(r.photoId)}
                  title="Remove this download record"
                ><Icon name="close" /></button>
              )}
            </div>
          ))
        )}
      </div>

      {/* Footer / clear records */}
      <div style={styles.footer}>
        {clearMode === 'idle' && (
          <button style={styles.clearBtn} onClick={() => setClearMode('choose')}>Clear photo download records</button>
        )}

        {clearMode === 'choose' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
            <div style={styles.clearChoiceRow}>
              <span style={styles.clearLabel}>From the last:</span>
              <button style={styles.clearChoiceBtn} onClick={() => handlePresetClear(Date.now() - DAY, 'last 24 hours')}>24 hours</button>
              <button style={styles.clearChoiceBtn} onClick={() => handlePresetClear(Date.now() - 7 * DAY, 'last 7 days')}>7 days</button>
              <button style={styles.clearChoiceBtn} onClick={() => handlePresetClear(Date.now() - 30 * DAY, 'last 30 days')}>30 days</button>
              <button style={styles.clearChoiceBtn} onClick={() => handlePresetClear(Date.now() - 60 * DAY, 'last 60 days')}>60 days</button>
            </div>
            <div style={styles.clearChoiceRow}>
              <button style={styles.clearChoiceBtn} onClick={() => { setClearDate(''); setClearMode('confirm-before') }}>Before a date…</button>
              <button style={styles.clearChoiceBtn} onClick={() => { setClearDate(''); setClearMode('confirm-after') }}>After a date…</button>
              <button style={styles.clearChoiceBtnDanger} onClick={() => setClearMode('confirm-all')}>Clear all</button>
              <button style={styles.cancelConfirm} onClick={() => setClearMode('idle')}>Cancel</button>
            </div>
          </div>
        )}

        {clearMode === 'confirm-preset' && (
          <div style={styles.clearChoiceRow}>
            <span style={styles.clearWarning}>Clear download records from the {clearPresetLabel}?<span style={styles.clearNote}>Your files are not deleted. Smart Download will treat these photos as never downloaded. Videos will show as not saved in Video originals.</span></span>
            <button style={styles.confirmBtn} onClick={handleConfirmPresetClear}>Clear records</button>
            <button style={styles.cancelConfirm} onClick={() => setClearMode('idle')}>Cancel</button>
          </div>
        )}

        {clearMode === 'confirm-before' && (
          <div style={{ ...styles.clearChoiceRow, flexWrap: 'wrap' as const, gap: 6 }}>
            <span style={styles.clearWarning}>Clear download records before this date:<span style={styles.clearNote}>Your files are not deleted. Smart Download will treat these photos as never downloaded. Videos will show as not saved in Video originals.</span></span>
            <DateInput style={styles.dateInput} value={clearDate} onChange={e => setClearDate(e.target.value)} />
            <button style={styles.confirmBtn} onClick={handleConfirmClearBefore} disabled={!clearDate}>Clear records</button>
            <button style={styles.cancelConfirm} onClick={() => setClearMode('idle')}>Cancel</button>
          </div>
        )}

        {clearMode === 'confirm-after' && (
          <div style={{ ...styles.clearChoiceRow, flexWrap: 'wrap' as const, gap: 6 }}>
            <span style={styles.clearWarning}>Clear download records after this date:<span style={styles.clearNote}>Your files are not deleted. Smart Download will treat these photos as never downloaded. Videos will show as not saved in Video originals.</span></span>
            <DateInput style={styles.dateInput} value={clearDate} onChange={e => setClearDate(e.target.value)} />
            <button style={styles.confirmBtn} onClick={handleConfirmClearAfter} disabled={!clearDate}>Clear records</button>
            <button style={styles.cancelConfirm} onClick={() => setClearMode('idle')}>Cancel</button>
          </div>
        )}

        {clearMode === 'confirm-all' && (
          <div style={styles.clearChoiceRow}>
            <span style={styles.clearWarning}>Clear all photo download records?<span style={styles.clearNote}>Your files are not deleted. Smart Download will treat these photos as never downloaded. Videos will show as not saved in Video originals.</span></span>
            <button style={styles.confirmBtn} onClick={handleConfirmClearAll}>Clear all records</button>
            <button style={styles.cancelConfirm} onClick={() => setClearMode('idle')}>Cancel</button>
          </div>
        )}
      </div>
    </>
  )
}

// ── Discover tab ─────────────────────────────────────────────────────────────

function DiscoverTab() {
  const [records, setRecords] = useState<DiscoverDownloadRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    setLoading(true); setFailed(false)
    window.flickrAPI.searchDiscoverRecords({}).then(results => {
      setRecords(results)
      setLoading(false)
    }).catch(() => { setFailed(true); setLoading(false) })
  }, [attempt])

  async function handleClear() {
    if (!confirming) { setConfirming(true); return }
    await window.flickrAPI.clearDiscoverRecords()
    setConfirming(false)
    setRecords([])
  }

  if (loading) return <p style={styles.empty}>Loading…</p>
  if (failed) return <LoadFailed onRetry={() => setAttempt(n => n + 1)} />

  if (records.length === 0) return (
    <EmptyState title="No Discover downloads yet" body="Photos you download from People, Groups, and Explore will appear here." />
  )

  return (
    <>
      <div style={styles.tabBody}>
        {records.map(record => (
          <div key={record.photoId} style={styles.row}>
            <div style={styles.rowTop}>
              {record.thumbnailUrl && (
                <img src={record.thumbnailUrl} alt="" style={styles.discoverThumb} />
              )}
              <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                <span style={styles.source}>{record.title || record.photoId}</span>
                {record.source && <span style={styles.discoverSource}>{record.source}</span>}
              </div>
              <span style={styles.date}>{formatDate(record.lastDownloadedAt)}</span>
            </div>
          </div>
        ))}
      </div>
      <div style={styles.footer}>
        <button
          style={confirming ? styles.confirmBtn : styles.clearBtn}
          onClick={handleClear}
        >
          {confirming ? 'Click again to clear Discover download records' : 'Clear Discover download history'}
        </button>
        {confirming && (
          <button style={styles.cancelConfirm} onClick={() => setConfirming(false)}>Cancel</button>
        )}
      </div>
    </>
  )
}

// ── Main panel ───────────────────────────────────────────────────────────────

/** History (#783, 3.45): what FlickrFetch changed on Flickr, and beside it the downloads, whose three lists are as they were. */
export default function HistoryPanel({ onClose }: HistoryPanelProps) {
  const [on, setOn] = useState<'changes' | 'downloads'>('changes')
  const [tab, setTab] = useState<Tab>('batches')
  return (
    <Dialog label="History" side width={440} onClose={onClose}>
      <div style={styles.header}><h2 style={styles.title}>History</h2><CloseButton onClick={onClose} /></div>
      <div style={styles.tabs}>
        {([['changes', 'Changes on Flickr'], ['downloads', 'Downloads']] as const).map(([k, name]) => <button key={k} style={on === k ? styles.tabActive : styles.tab} aria-pressed={on === k} onClick={() => setOn(k)}>{name}</button>)}
      </div>
      {on === 'downloads' && <div style={styles.inner}><div style={segGroup} role="group" aria-label="Downloads">
        {DOWNLOADS.map(([k, name]) => <button key={k} style={{ ...segBtn, ...(tab === k ? selectedOn : {}) }} aria-pressed={tab === k} onClick={() => setTab(k)}>{name}</button>)}
      </div></div>}
      {on === 'changes' && <ChangesList />}
      {on === 'downloads' && tab === 'batches' && <BatchesTab onClear={() => {}} />}
      {on === 'downloads' && tab === 'photos' && <PhotosTab />}
      {on === 'downloads' && tab === 'discover' && <DiscoverTab />}
    </Dialog>
  )
}

// ── Styles ───────────────────────────────────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '16px 16px 0',
  },
  title: { ...headingDialog },
  inner: { padding: '12px 16px 0' },
  tabs: {
    display: 'flex', gap: 0,
    padding: '12px 16px 0',
    borderBottom: '1px solid var(--ff-border)',
  },
  tab: {
    background: 'none', border: 'none', borderBottom: '2px solid transparent',
    padding: '6px 12px 8px', fontSize: 13, color: 'var(--ff-text-secondary)',
    cursor: 'pointer', fontWeight: 400,
  },
  tabActive: {
    background: 'none', border: 'none', borderBottom: '2px solid var(--ff-pink)',
    padding: '6px 12px 8px', fontSize: 13, color: 'var(--ff-pink)',
    cursor: 'pointer', fontWeight: 700,
  },
  tabBody: {
    flex: 1, overflowY: 'auto',
  },
  empty: {
    padding: '24px 16px', color: 'var(--ff-text-muted)', fontSize: 13, lineHeight: 1.5, margin: 0,
  },
  clearFiltersBtn: { ...quietBtn },
  // Batch tab rows
  row: {
    padding: '8px 16px',
    borderBottom: '1px solid var(--ff-grey-100)',
  },
  rowTop: {
    display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4,
  },
  source: {
    flex: 1, fontSize: 13, fontWeight: 400, color: C.text,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  date: {
    fontSize: 11, color: C.muted, flexShrink: 0,
  },
  rowCounts: {
    display: 'flex', flexWrap: 'wrap' as const, gap: 6, paddingLeft: 16, marginTop: 4,
  },
  pill: {
    display: 'inline-flex', alignItems: 'center',
    fontSize: 11, fontWeight: 400,
    padding: '2px 6px', borderRadius: 50,
    border: '1px solid',
  },
  expandableWrap: { marginTop: 6, paddingLeft: 16 },
  expandableToggle: {
    background: 'none', border: 'none', cursor: 'pointer',
    fontSize: 12, padding: 0,
  },
  expandableBody: { marginTop: 4, paddingLeft: 12 },
  expandableList: {
    margin: '2px 0 0 0', padding: 0,
    listStyle: 'disc', listStylePosition: 'inside' as const,
  },
  failedItem: { display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12, color: C.subtle, padding: '4px 0' },
  failedTitle: { color: 'var(--ff-text)' },
  failedReason: { fontSize: 11, color: C.subtle, lineHeight: 1.4 },
  failedLinks: { display: 'flex', gap: 12, flexWrap: 'wrap' },
  failedLink: { ...linkBtn, fontSize: 11, padding: 0, display: 'inline-flex', alignItems: 'center', gap: 4 },
  problem: { fontSize: 12, color: C.subtle, margin: '4px 0 0' },
  expandableItem: { fontSize: 12, color: C.subtle, padding: '0px 0' },
  // Photos tab search bar
  photoSearchBar: {
    padding: '12px 16px 8px',
    borderBottom: '1px solid var(--ff-border)',
    display: 'flex', flexDirection: 'column', gap: 8,
  },
  searchModeRow: {
    display: 'flex', gap: 4,
  },
  modeTab: {
    background: 'none', border: '1px solid var(--ff-line-strong)', borderRadius: 4,
    padding: '2px 8px', fontSize: 11, color: 'var(--ff-text-secondary)', cursor: 'pointer',
  },
  modeTabActive: {
    background: 'var(--ff-info-bg)', border: '1px solid var(--ff-info-line)', borderRadius: 4,
    padding: '2px 8px', fontSize: 11, color: 'var(--ff-blue)', cursor: 'pointer', fontWeight: 700,
  },
  searchInputWrap: {
    position: 'relative' as const, display: 'flex', alignItems: 'center',
  },
  searchInput: {
    flex: 1, width: '100%', boxSizing: 'border-box' as const,
    border: '1px solid var(--ff-line-strong)', borderRadius: 6,
    padding: '6px 24px 6px 8px', fontSize: 13, outline: 'none',
  },
  searchClearBtn: {
    position: 'absolute' as const, right: 6,
    background: 'none', border: 'none', cursor: 'pointer',
    fontSize: 11, color: 'var(--ff-text-muted)', padding: '2px 4px', lineHeight: 1,
  },
  filterRow: {
    display: 'flex', alignItems: 'center', gap: 6,
  },
  filterLabel: {
    fontSize: 11, color: 'var(--ff-text-muted)', flexShrink: 0,
  },
  presetSelect: {
    border: '1px solid var(--ff-line-strong)', borderRadius: 4,
    padding: '4px 6px', fontSize: 11, color: 'var(--ff-text)', background: 'var(--ff-surface)', cursor: 'pointer',
  },
  clearFilterX: {
    background: 'none', border: 'none', cursor: 'pointer',
    fontSize: 11, color: 'var(--ff-text-muted)', padding: '2px 4px',
  },
  dateFieldWrap: {
    display: 'flex', alignItems: 'center', gap: 2,
  },
  dateInput: {
    border: '1px solid var(--ff-line-strong)', borderRadius: 4,
    padding: '4px 6px', fontSize: 11,
  },
  dateFieldClear: {
    background: 'none', border: 'none', cursor: 'pointer',
    fontSize: 11, color: 'var(--ff-text-muted)', padding: '2px 2px', lineHeight: 1, flexShrink: 0,
  },
  applyBtn: {
    ...quietBtn, borderRadius: 6, padding: '4px 8px', fontSize: 11, flexShrink: 0,
  },
  loadAlbumsBtn: {
    ...quietBtn, borderRadius: 6, padding: '2px 8px', fontSize: 11,
  },
  resultCount: {
    margin: 0, fontSize: 11, color: 'var(--ff-text-muted)',
  },
  // Photo record rows
  photoRow: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '8px 16px',
    borderBottom: '1px solid var(--ff-grey-100)',
  },
  thumb: {
    width: 44, height: 44, borderRadius: 4,
    objectFit: 'cover', flexShrink: 0,
    background: 'var(--ff-grey-100)',
  },
  discoverThumb: {
    width: 44, height: 44, borderRadius: 4,
    objectFit: 'cover', flexShrink: 0,
    background: 'var(--ff-grey-100)',
  },
  discoverSource: {
    fontSize: 11, color: 'var(--ff-text-secondary)', marginTop: 2,
    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
  },
  thumbPlaceholder: {
    width: 44, height: 44, borderRadius: 4, flexShrink: 0,
    background: 'var(--ff-grey-100)',
  },
  photoMeta: {
    flex: 1, minWidth: 0,
  },
  photoTitle: {
    fontSize: 13, fontWeight: 400, color: 'var(--ff-text)',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  untitled: {
    color: 'var(--ff-text-muted)',
  },
  photoSub: {
    display: 'flex', alignItems: 'center', gap: 6, marginTop: 2,
  },
  staleIcon: {
    fontSize: 11, color: 'var(--ff-warning-text)', cursor: 'default',
  },
  photoDate: {
    fontSize: 11, color: 'var(--ff-text-muted)',
  },
  sizeTag: {
    fontSize: 11, color: 'var(--ff-text-secondary)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: '0 6px',
  },
  sizeTagSmaller: {
    fontSize: 11, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 8, padding: '0 6px',
  },
  photoId: {
    fontSize: 11, color: 'var(--ff-text-muted)',
  },
  deleteRecordBtn: {
    background: 'none', border: 'none', cursor: 'pointer',
    fontSize: 12, color: 'var(--ff-text-muted)', padding: '4px',
    flexShrink: 0,
  },
  deleteConfirm: {
    display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0,
  },
  deleteConfirmLabel: {
    fontSize: 11, color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap' as const,
  },
  deleteConfirmYes: {
    background: 'none', border: '1px solid var(--ff-error)', borderRadius: 4,
    padding: '2px 6px', fontSize: 11, color: 'var(--ff-error)', cursor: 'pointer',
  },
  deleteConfirmNo: { ...smallBtn },
  // Footer
  footer: {
    padding: '12px 16px', borderTop: '1px solid var(--ff-border)',
    display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap',
  },
  clearBtn: {
    ...quietBtn, padding: '6px 12px', fontSize: 12,
  },
  confirmBtn: {
    ...dangerBtn, padding: '6px 12px', fontSize: 12,
  },
  cancelConfirm: {
    ...putAsideBtn,
  },
  clearLabel: {
    fontSize: 11, color: 'var(--ff-text-muted)', flexShrink: 0,
  },
  clearChoiceRow: {
    display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
  },
  clearChoiceBtn: {
    ...quietBtn, padding: '4px 8px', fontSize: 11,
  },
  clearChoiceBtnDanger: {
    ...dangerBtn, padding: '4px 8px', fontSize: 11,
  },
  clearNote: { display: 'block', marginTop: 2, fontSize: 11, fontWeight: 400, color: 'var(--ff-text-secondary)' },
  clearWarning: {
    fontSize: 12, color: 'var(--ff-text-secondary)',
  },
}
