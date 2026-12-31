import { countOf } from '../../shared/counts'
import { localDay } from '../../shared/localDay'
import { retitled, useTextNews } from '../ui/textBus'
import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react'
import Icon from '../ui/Icon'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { DEBOUNCE, useDebouncedEffect } from '../ui/useDebounce'
import type { FlickrPhoto, PhotoPage, SearchOperator, DateRangeField, TagMode, LicenseFilter } from '../../shared/types'
import { TitleSearchBox, TagsSearchBox, tagCount, LoadMoreRow, oncePerPhoto } from './PhotoGridShared'
import { searchChip, titleMatcher } from '../../shared/titleSearch'
import { MediaFilter, DownloadFilter, PrivacyFilter, PrivacyLevel, PRIVACY_OPTIONS, PRIVACY_LABELS, JustifiedIcon, GridIcon, ListIcon, PrivacyIcon, Chip, PhotoListRow, tileKeys, DownloadFilterSelect, LicenseFilterSelect, matchesLicenseFilter, LICENSE_FILTER_LABEL, getPrivacyLevel, sharedStyles, DateMode, getPresetDates, formatDateChip, loadRowHeight, saveRowHeight, computeJustifiedRows, DOWNLOAD_FILTER_LABEL } from './PhotoGridShared'
import { cleanTag } from '../../shared/tags'
import EmptyState from './EmptyState'
import BackToTop from '../ui/BackToTop'
import DateInput from '../ui/DateInput'
import { useDownloadMarks } from '../hooks/useDownloadMarks'
import { DownloadDot, DotRoom } from '../ui/DownloadDot'

type AlbumPhotoViewMode = 'list' | 'grid' | 'justified'

const ALBUM_PHOTO_VIEW_KEY = 'ff-album-photo-view'
function loadAlbumPhotoViewMode(): AlbumPhotoViewMode {
  try {
    const v = localStorage.getItem(ALBUM_PHOTO_VIEW_KEY)
    if (v === 'list') return 'list'
    if (v === 'grid') return 'grid'
  } catch { /* ignore */ }
  return 'justified'
}
function saveAlbumPhotoViewMode(m: AlbumPhotoViewMode): void {
  try { localStorage.setItem(ALBUM_PHOTO_VIEW_KEY, m) } catch { /* ignore */ }
}

type SortOrder = 'album-order' | 'newest-posted' | 'oldest-posted' | 'date-desc' | 'date-asc'

interface AlbumPhotoGridProps {
  albumId: string
  onTagFilterChange?: (tags: string[]) => void   // the tags the grid is filtered to (#560)
  findActive?: boolean   // this album is the screen being shown, so Cmd+F goes to its title search
  onPhotoSelect: (photo: FlickrPhoto) => void
  selectMode?: boolean
  selectedIds?: ReadonlySet<string>
  onAskedChange?: (asked: string) => void   // the search and filters as one string: a change clears a Select all (#621)
  onToggleSelect?: (photo: FlickrPhoto, shiftKey: boolean) => void
  loadMoreRef?: React.MutableRefObject<(() => Promise<void>) | null>   // loads the next photos from outside: Next on the last photo shown (#823)
  onFinding?: (finding: boolean) => void   // a filter is on and the rest of the album is still being looked through (#385)
  onPageInfo?: (page: number, pages: number) => void
  onFirstPage?: (total: number, videos: number) => void   // the album's count from Flickr, and the videos on its first page (#544)
  onFilteredPhotosChange?: (photos: FlickrPhoto[]) => void
  onMediaFilterChange?: (filter: 'all' | 'photo' | 'video') => void
  onPrivacyFilterChange?: (filter: PrivacyFilter) => void
  // True when any filter other than media/privacy is on (those two are applied server-side by the album download)
  onExtraFiltersChange?: (active: boolean) => void
  // From a tag clicked in the photo detail panel: filter this album to that tag (replaces other filters)
  tagFilterRequest?: { tag: string; nonce: number } | null
  // Lets the tag chip offer 'Search whole photostream' for the same tag
  onSearchWholePhotostream?: (tag: string) => void
  // Remembers which request was already applied, so opening another album doesn't replay it
  handledTagRequest?: React.MutableRefObject<number>
}

export default function AlbumPhotoGrid({ albumId, onTagFilterChange, findActive, onPhotoSelect, selectMode, selectedIds, onToggleSelect, loadMoreRef, onFinding, onPageInfo, onFirstPage, onAskedChange, onFilteredPhotosChange, onMediaFilterChange, onPrivacyFilterChange, onExtraFiltersChange, tagFilterRequest, onSearchWholePhotostream, handledTagRequest }: AlbumPhotoGridProps): React.JSX.Element {
  const [photos, setPhotos] = useState<FlickrPhoto[]>([])
  useTextNews(n => setPhotos(prev => retitled(prev, n)))   // a title changed here shows at once (#337)
  const [pageInfo, setPageInfo] = useState<Pick<PhotoPage, 'page' | 'pages' | 'total'> | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A page that would not load: the filters' auto-loading stops there (instead of asking again in a loop) until "Load more" is pressed
  const [moreError, setMoreError] = useState<string | null>(null)
  const [openTry, setOpenTry] = useState(0)   // Try again on an album that wouldn't open (Clara H4)
  const albumReq = useRef(0)   // each album opened (and each page asked for) gets a number, so a slow answer for an album you left is ignored
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  const [sort, setSort] = useState<SortOrder>('album-order')
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all')
  const [viewMode, setViewMode] = useState<AlbumPhotoViewMode>(loadAlbumPhotoViewMode)
  const [privacyFilter, setPrivacyFilter] = useState<PrivacyFilter>('all')
  const [downloadFilter, setDownloadFilter] = useState<DownloadFilter>('all')
  const [licenseFilter, setLicenseFilter] = useState<LicenseFilter>('all')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [rowHeight, setRowHeight] = useState<number>(loadRowHeight)
  const [containerWidth, setContainerWidth] = useState(0)
  const gridContainerRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(findActive === true, searchRef)

  // All filters are client-side — album API doesn't support server-side search
  const [titleQuery, setTitleQuery] = useState('')
  const [titleOperator, setTitleOperator] = useState<SearchOperator>('contains')
  const [activeTitleQuery, setActiveTitleQuery] = useState('')
  const [activeTitleOperator, setActiveTitleOperator] = useState<SearchOperator>('contains')

  const [tagQuery, setTagQuery] = useState('')
  const [tagMode, setTagMode] = useState<TagMode>('any')
  const [activeTagQuery, setActiveTagQuery] = useState('')
  useEffect(() => { onTagFilterChange?.(activeTagQuery.split(',').map(t => t.trim()).filter(Boolean)) }, [activeTagQuery, onTagFilterChange])
  const [activeTagMode, setActiveTagMode] = useState<TagMode>('any')

  const [dateField, setDateField] = useState<DateRangeField>('taken')
  const [dateMode, setDateMode] = useState<DateMode>('all')
  const [dateCustomMin, setDateCustomMin] = useState('')
  const [dateCustomMax, setDateCustomMax] = useState('')
  const [activeDateMin, setActiveDateMin] = useState('')
  const [activeDateMax, setActiveDateMax] = useState('')
  const [activeDateField, setActiveDateField] = useState<DateRangeField>('taken')

  const loadPage = useCallback(async (page: number) => {
    return window.flickrAPI.getAlbumPhotos(albumId, page)
  }, [albumId])

  useEffect(() => {
    const req = ++albumReq.current
    setLoading(true)
    setLoadingMore(false)
    setError(null)
    setMoreError(null)
    setPhotos([])
    loadPage(1)
      .then((data) => {
        if (req !== albumReq.current) return
        setPhotos(oncePerPhoto(data.photos))
        setPageInfo({ page: data.page, pages: data.pages, total: data.total })
        onPageInfo?.(data.page, data.pages)
        onFirstPage?.(data.total, data.photos.filter(p => p.media === 'video').length)
      })
      .catch((err: unknown) => { if (req === albumReq.current) setError(err instanceof Error ? err.message : 'Couldn\'t load photos.') })
      .finally(() => { if (req === albumReq.current) setLoading(false) })
  }, [loadPage, openTry])

  const handleLoadMore = useCallback(async (): Promise<void> => {
    if (!pageInfo || pageInfo.page >= pageInfo.pages || loadingMore) return
    const req = albumReq.current
    setLoadingMore(true)
    setMoreError(null)
    try {
      const data = await loadPage(pageInfo.page + 1)
      if (req !== albumReq.current) return
      setPhotos(prev => oncePerPhoto(prev, data.photos))
      setPageInfo({ page: data.page, pages: data.pages, total: data.total })
      onPageInfo?.(data.page, data.pages)
    } catch (err) {
      if (req === albumReq.current) setMoreError(err instanceof Error ? err.message : 'Couldn\'t load more photos.')
    } finally {
      if (req === albumReq.current) setLoadingMore(false)
    }
  }, [pageInfo, loadPage, loadingMore, onPageInfo])
  useEffect(() => { if (loadMoreRef) loadMoreRef.current = handleLoadMore }, [loadMoreRef, handleLoadMore])

  const applyTitleSearch = (): void => {
    setActiveTitleQuery(titleQuery)
    setActiveTitleOperator(titleOperator)
  }
  const dismissTitleSearch = (): void => { setTitleQuery(''); setActiveTitleQuery('') }

  const applyTagSearch = (): void => {
    setActiveTagQuery(tagQuery)
    setActiveTagMode(tagMode)
  }
  const dismissTagSearch = (): void => { setTagQuery(''); setActiveTagQuery('') }

  const handleDateModeChange = (mode: DateMode): void => {
    setDateMode(mode)
    if (mode === 'all') {
      setDateCustomMin(''); setDateCustomMax('')
      setActiveDateMin(''); setActiveDateMax('')
    } else if (mode === 'since' || mode === 'between') {
      setDateCustomMin(''); setDateCustomMax('')
    } else {
      const { min, max } = getPresetDates(mode)
      setDateCustomMin(min); setDateCustomMax(max)
      setActiveDateMin(min); setActiveDateMax(max); setActiveDateField(dateField)
    }
  }
  const applyDateFilter = (): void => {
    setActiveDateMin(dateCustomMin); setActiveDateMax(dateCustomMax); setActiveDateField(dateField)
  }
  const dismissDateFilter = (): void => {
    setDateMode('all'); setDateCustomMin(''); setDateCustomMax('')
    setActiveDateMin(''); setActiveDateMax('')
  }

  // Filters apply as you go. Albums are filtered on the photos already loaded, so a short
  // pause after typing is enough — no Apply button needed.
  useDebouncedEffect(() => { setActiveTitleQuery(titleQuery.trim()); setActiveTitleOperator(titleOperator) }, [titleQuery, titleOperator], DEBOUNCE.tags)
  useDebouncedEffect(() => { setActiveTagQuery(tagQuery.trim()); setActiveTagMode(tagMode) }, [tagQuery, tagMode], DEBOUNCE.tags)
  useDebouncedEffect(() => {
    if (dateMode === 'all') { setActiveDateMin(''); setActiveDateMax(''); return }
    setActiveDateMin(dateCustomMin); setActiveDateMax(dateCustomMax); setActiveDateField(dateField)
  }, [dateMode, dateField, dateCustomMin, dateCustomMax], DEBOUNCE.dates)

  // A tag clicked in the detail panel: start over with just that tag
  useEffect(() => {
    if (!tagFilterRequest || handledTagRequest?.current === tagFilterRequest.nonce) return
    if (handledTagRequest) handledTagRequest.current = tagFilterRequest.nonce
    setMediaFilter('all'); setPrivacyFilter('all'); setDownloadFilter('all'); setLicenseFilter('all')
    setTitleQuery(''); setActiveTitleQuery('')
    setDateMode('all'); setDateCustomMin(''); setDateCustomMax('')
    setActiveDateMin(''); setActiveDateMax('')
    setTagMode('any'); setTagQuery(tagFilterRequest.tag)
    setActiveTagQuery(tagFilterRequest.tag); setActiveTagMode('any')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagFilterRequest?.nonce])

  const clearAllFilters = (): void => {
    setMediaFilter('all'); setPrivacyFilter('all'); setDownloadFilter('all'); setLicenseFilter('all')
    setTitleQuery(''); setActiveTitleQuery('')
    setTagQuery(''); setActiveTagQuery('')
    setDateMode('all'); setDateCustomMin(''); setDateCustomMax('')
    setActiveDateMin(''); setActiveDateMax('')
  }

  // Any order but the album's own needs every photo: the oldest one may not have loaded yet (#822). The rest load first, and the photos stay in the
  // album's order until they're here. If loading stops, the ones that are here are sorted, and the line above them says so.
  const hasMore = pageInfo ? pageInfo.page < pageInfo.pages : false
  const sortWaits = sort !== 'album-order' && hasMore && !moreError
  const order: SortOrder = sortWaits ? 'album-order' : sort
  const sortedPhotos = useMemo(() => {
    const sort = order
    if (sort === 'album-order') return photos
    return [...photos].sort((a, b) => {
      if (sort === 'date-asc' || sort === 'date-desc') {
        const da = a.dateTaken || ''
        const db = b.dateTaken || ''
        return sort === 'date-asc' ? da.localeCompare(db) : db.localeCompare(da)
      }
      const pa = parseInt(a.datePosted || '0')
      const pb = parseInt(b.datePosted || '0')
      return sort === 'oldest-posted' ? pa - pb : pb - pa
    })
  }, [photos, order])

  // Downloaded marks, refreshed whenever the records change (#471, #474)
  const downloadRecords = useDownloadMarks(photos)
  const filteredPhotos = useMemo(() => {
    // Flickr's own tag form (lower case, no spaces or punctuation), so "New York" matches "newyork"
    const tagList = activeTagQuery ? activeTagQuery.split(',').map(cleanTag).filter(Boolean) : []
    const titleMatches = titleMatcher(activeTitleOperator, activeTitleQuery)   // titles only, or titles and descriptions; curly marks and accents fold (3.37)
    let result = sortedPhotos
      .filter(p => titleMatches(p.title, p.description))
      .filter(p => {
        if (!tagList.length) return true
        const photoTags = (p.tags ?? []).map(cleanTag)
        return activeTagMode === 'all'
          ? tagList.every(t => photoTags.includes(t))
          : tagList.some(t => photoTags.includes(t))
      })
      .filter(p => {
        if (!activeDateMin && !activeDateMax) return true
        const photoDate = activeDateField === 'posted'
          ? (p.datePosted ? localDay(parseInt(p.datePosted) * 1000) : '')
          : (p.dateTaken ? p.dateTaken.slice(0, 10) : '')
        if (!photoDate) return true
        if (activeDateMin && photoDate < activeDateMin) return false
        if (activeDateMax && photoDate > activeDateMax) return false
        return true
      })
      .filter(p => mediaFilter === 'all' || p.media === mediaFilter)
      .filter(p => privacyFilter === 'all' || getPrivacyLevel(p) === privacyFilter)
    if (downloadFilter !== 'all') {
      result = result.filter(p => downloadFilter === 'downloaded' ? !!downloadRecords[p.id] : !downloadRecords[p.id])
    }
    if (licenseFilter !== 'all') {
      result = result.filter(p => matchesLicenseFilter(p.license, licenseFilter))
    }
    return result
  }, [licenseFilter, sortedPhotos, activeTitleQuery, activeTitleOperator, activeTagQuery, activeTagMode, activeDateMin, activeDateMax, activeDateField, mediaFilter, privacyFilter, downloadFilter, downloadRecords])

  useEffect(() => { onFilteredPhotosChange?.(filteredPhotos) }, [filteredPhotos, onFilteredPhotosChange])
  const asked = JSON.stringify([activeTitleQuery, activeTitleQuery && activeTitleOperator, activeTagQuery, activeTagQuery && activeTagMode, activeDateMin, activeDateMax, (activeDateMin || activeDateMax) && activeDateField, mediaFilter, privacyFilter, downloadFilter, licenseFilter])
  useEffect(() => { onAskedChange?.(asked) }, [asked, onAskedChange])
  useEffect(() => { onMediaFilterChange?.(mediaFilter) }, [mediaFilter, onMediaFilterChange])
  useEffect(() => { onPrivacyFilterChange?.(privacyFilter) }, [privacyFilter, onPrivacyFilterChange])


  // Auto-load remaining pages when any filter is active, or an order that needs them all (albums are finite — no page cap)
  useEffect(() => {
    const filterActive = sort !== 'album-order' || mediaFilter !== 'all' || privacyFilter !== 'all' || downloadFilter !== 'all' || licenseFilter !== 'all' || !!activeTitleQuery || !!activeTagQuery || !!activeDateMin || !!activeDateMax
    if (filterActive && photos.length > 0 && pageInfo && pageInfo.page < pageInfo.pages && !loadingMore && !loading && !moreError) {
      handleLoadMore()
    }
  }, [sort, mediaFilter, privacyFilter, downloadFilter, licenseFilter, activeTitleQuery, activeTagQuery, activeDateMin, activeDateMax, photos.length, pageInfo?.page, pageInfo?.pages, loadingMore, loading, moreError, handleLoadMore])

  useLayoutEffect(() => {
    if (loading) return
    if (gridContainerRef.current) {
      setContainerWidth(Math.round(gridContainerRef.current.getBoundingClientRect().width))
    }
  }, [loading, viewMode])

  useEffect(() => {
    if (loading) return
    const el = gridContainerRef.current
    if (!el) return
    const obs = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setContainerWidth(Math.round(entry.contentRect.width))   // 0 while another screen shows: the rows stay, so your place does too
    })
    obs.observe(el)
    return () => obs.disconnect()
  }, [loading, viewMode])

  const justifiedRows = useMemo(() => {
    if (viewMode !== 'justified' || containerWidth === 0) return null
    return computeJustifiedRows(filteredPhotos, containerWidth, rowHeight)
  }, [filteredPhotos, containerWidth, rowHeight, viewMode])

  const hasAnyFilter = mediaFilter !== 'all' || privacyFilter !== 'all' || downloadFilter !== 'all' || licenseFilter !== 'all' || !!activeTitleQuery || !!activeTagQuery || !!activeDateMin || !!activeDateMax
  const drawerBadgeCount = (privacyFilter !== 'all' ? 1 : 0) + ((activeDateMin || activeDateMax) ? 1 : 0) + (downloadFilter !== 'all' ? 1 : 0) + (licenseFilter !== 'all' ? 1 : 0)
  const extraFiltersActive = downloadFilter !== 'all' || licenseFilter !== 'all' || !!activeTitleQuery || !!activeTagQuery || !!activeDateMin || !!activeDateMax
  useEffect(() => { onExtraFiltersChange?.(extraFiltersActive) }, [extraFiltersActive, onExtraFiltersChange])
  const showDateInputs = dateMode === 'since' || dateMode === 'between'
  const finding = hasAnyFilter && hasMore && !moreError
  useEffect(() => { onFinding?.(finding) }, [finding, onFinding])
  const sortLine = sort === 'album-order' || !hasMore ? null
    : sortWaits ? `Loading the rest to sort them… ${photos.length.toLocaleString()} of ${pageInfo?.total.toLocaleString() ?? '?'}`
      : `Couldn’t load the rest, so only ${photos.length.toLocaleString()} of ${countOf(pageInfo?.total ?? photos.length, 'photo')} are sorted.`

  if (loading) return <div style={styles.centered}><p style={styles.mutedText}>Loading photos…</p></div>
  if (error) return <div style={styles.centered}><p style={styles.mutedText}>{error}</p><button style={styles.clearFiltersBtn} onClick={() => setOpenTry(n => n + 1)}>Try again</button></div>
  if (photos.length === 0) return <EmptyState title="This album is empty" body="Photos added to it on Flickr will show up here." />

  return (
    <div style={styles.container}>
      <style>{`@keyframes ff-pop { 0% { transform: scale(0.5); opacity: 0 } 65% { transform: scale(1.2) } 100% { transform: scale(1); opacity: 1 } }`}</style>
        <div style={styles.toolbarWrap}>

          {/* Two lines, as on the Photostream (3.37 UAT, layout C): Show, then Find with Filters above its drawer */}
          <div style={styles.showRow}>
            <div style={styles.segGroup} role="group" aria-label="Photos or videos">
              {(['all', 'photo', 'video'] as MediaFilter[]).map(v => (
                <button key={v} aria-pressed={mediaFilter === v} style={{ ...styles.seg, ...(mediaFilter === v ? styles.segActive : {}) }} onClick={() => setMediaFilter(v)}>
                  {v === 'all' ? 'All' : v === 'photo' ? 'Photos' : 'Videos'}
                </button>
              ))}
            </div>
            <div style={styles.toolbarRight}>
            <div style={{ ...styles.segGroupDensity, marginLeft: 0 }} role="group" aria-label="View">
              <button aria-label="List" title="List" aria-pressed={viewMode === 'list'} style={{ ...styles.densityBtn, ...(viewMode === 'list' ? styles.densityBtnActive : {}) }} onClick={() => { const m: AlbumPhotoViewMode = 'list'; setViewMode(m); saveAlbumPhotoViewMode(m) }}>
                <ListIcon />
              </button>
              <button aria-label="Grid" title="Grid" aria-pressed={viewMode === 'grid'} style={{ ...styles.densityBtn, ...(viewMode === 'grid' ? styles.densityBtnActive : {}) }} onClick={() => { const m: AlbumPhotoViewMode = 'grid'; setViewMode(m); saveAlbumPhotoViewMode(m) }}>
                <GridIcon size="medium" />
              </button>
              <button aria-label="Rows" title="Rows" aria-pressed={viewMode === 'justified'} style={{ ...styles.densityBtn, ...(viewMode === 'justified' ? styles.densityBtnActive : {}) }} onClick={() => { const m: AlbumPhotoViewMode = 'justified'; setViewMode(m); saveAlbumPhotoViewMode(m) }}>
                <JustifiedIcon />
              </button>
              {viewMode !== 'list' && (
                <input
                  type="range" min={100} max={300} step={5}
                  value={rowHeight}
                  onChange={e => { const v = Number(e.target.value); setRowHeight(v); saveRowHeight(v) }}
                  style={styles.rowHeightSlider}
                  aria-label="Photo size"
                  title={viewMode === 'justified' ? `Row height: ${rowHeight}px` : `Tile size: ${rowHeight}px`}
                />
              )}
            </div>
            <select style={styles.sortSelect} value={sort} aria-label="Sort" onChange={e => setSort(e.target.value as SortOrder)}>
              <option value="album-order">Default album order</option>
              <option value="newest-posted">Date uploaded (newest)</option>
              <option value="oldest-posted">Date uploaded (oldest)</option>
              <option value="date-desc">Date taken (newest)</option>
              <option value="date-asc">Date taken (oldest)</option>
            </select>
            </div>
          </div>
          <div style={styles.findRow}>
            <button
              style={{ ...styles.moreFiltersBtn, ...(drawerOpen ? styles.moreFiltersBtnActive : {}) }}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(o => !o)}
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" style={{ flexShrink: 0 }}><path d="M1 2h10L7 6v4l-2-1V6L1 2z"/></svg>
              Filters
              <span aria-hidden="true" style={{ display: 'inline-flex', transform: drawerOpen ? 'rotate(180deg)' : 'none' }}><Icon name="chevronDown" /></span>
              {drawerBadgeCount > 0 && (   /* pink means open, the badge always counts the filters on (Clara, 3.37 UAT) */
                <span style={styles.drawerBadge}>{drawerBadgeCount}</span>
              )}
            </button>
            <TitleSearchBox
              op={titleOperator} onOp={v => { if (v !== 'id') setTitleOperator(v) }}
              inputRef={searchRef}
              value={titleQuery} onChange={setTitleQuery} onSubmit={applyTitleSearch}
              onClear={() => { if (activeTitleQuery) dismissTitleSearch(); else setTitleQuery('') }}
            />
            <TagsSearchBox
              value={tagQuery} onChange={setTagQuery} onSubmit={applyTagSearch}
              onClear={() => { if (activeTagQuery) dismissTagSearch(); else setTagQuery('') }}
              mode={tagMode} onMode={setTagMode}
            />
          </div>

          {/* ── More filters drawer ── */}
          {drawerOpen && (
            <div style={styles.drawer}>

              {/* Downloaded */}
              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>Downloaded</span>
                <DownloadFilterSelect value={downloadFilter} onChange={setDownloadFilter} />
              </div>

              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>License</span>
                <LicenseFilterSelect value={licenseFilter} onChange={setLicenseFilter} />
              </div>

              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>Privacy</span>
                <div style={styles.segGroup}>
                  {PRIVACY_OPTIONS.map(v => (
                    <button key={v} style={{ ...styles.seg, ...(privacyFilter === v ? styles.segActive : {}) }} onClick={() => setPrivacyFilter(v)}>
                      {PRIVACY_LABELS[v]}
                    </button>
                  ))}
                </div>
              </div>

              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>Date</span>
                <div style={styles.segGroup}>
                  {(['taken', 'posted'] as DateRangeField[]).map(f => (
                    <button key={f} style={{ ...styles.seg, ...(dateField === f ? styles.segActive : {}) }} onClick={() => setDateField(f)}>
                      {f === 'taken' ? 'Taken' : 'Uploaded'}
                    </button>
                  ))}
                </div>
                <select style={styles.dateModeSelect} value={dateMode} onChange={e => handleDateModeChange(e.target.value as DateMode)}>
                  <option value="all">All dates</option>
                  <optgroup label="Quick ranges">
                    <option value="last7">Last 7 days</option>
                    <option value="last30">Last 30 days</option>
                    <option value="thisYear">This year</option>
                    <option value="lastYear">Last year</option>
                  </optgroup>
                  <optgroup label="Custom">
                    <option value="since">Since a date…</option>
                    <option value="between">Between two dates…</option>
                  </optgroup>
                </select>
                {showDateInputs && (
                  <div style={styles.dateInputsInline}>
                    <DateInput style={styles.dateInput} value={dateCustomMin} onChange={e => setDateCustomMin(e.target.value)} onKeyDown={e => e.key === 'Enter' && applyDateFilter()} />
                    {dateMode === 'between' && (
                      <><span style={styles.dateToLabel}>to</span>
                      <DateInput style={styles.dateInput} value={dateCustomMax} onChange={e => setDateCustomMax(e.target.value)} onKeyDown={e => e.key === 'Enter' && applyDateFilter()} /></>
                    )}
                  </div>
                )}
              </div>

            </div>
          )}

          {/* ── Active filter chips, with the count at the right end. Tags show in the Tags box, not here; "N in this album" said what the count
              says, so it went (3.37 UAT, layout C) ── */}
          <div style={styles.chipRow}>
              {activeTitleQuery && (
                <Chip label={searchChip(activeTitleOperator, activeTitleQuery)} onDismiss={dismissTitleSearch} />
              )}
              {activeTagQuery && onSearchWholePhotostream && (
                // A quiet button of its own, set apart from Clear all so the two don't read as one link (3.37 UAT)
                <button style={{ ...styles.clearFiltersBtn, marginRight: 8 }} onClick={() => onSearchWholePhotostream(activeTagQuery)}>Search the whole Photostream for {tagCount(activeTagQuery) === 1 ? 'this tag' : 'these tags'}</button>
              )}
              {(activeDateMin || activeDateMax) && (
                <Chip label={formatDateChip(activeDateMin, activeDateMax, activeDateField)} onDismiss={dismissDateFilter} />
              )}
              {mediaFilter !== 'all' && (
                <Chip label={mediaFilter === 'photo' ? 'Photos only' : 'Videos only'} onDismiss={() => setMediaFilter('all')} />
              )}
              {privacyFilter !== 'all' && (
                <Chip label={`Privacy: ${PRIVACY_LABELS[privacyFilter]}`} onDismiss={() => setPrivacyFilter('all')} />
              )}
              {downloadFilter !== 'all' && (
                <Chip label={DOWNLOAD_FILTER_LABEL[downloadFilter]} onDismiss={() => setDownloadFilter('all')} />
              )}
              {licenseFilter !== 'all' && (
                <Chip label={LICENSE_FILTER_LABEL[licenseFilter]} onDismiss={() => setLicenseFilter('all')} />
              )}
              {hasAnyFilter && <button style={styles.clearFiltersLink} onClick={clearAllFilters}>Clear all</button>}
              {photos.length > 0 && <span style={styles.countRight} role="status">
                {sortLine ? <>{hasAnyFilter ? `${filteredPhotos.length.toLocaleString()} matching · ` : ''}{sortLine}{!sortWaits && <> <button style={styles.clearFiltersLink} onClick={() => void handleLoadMore()}>Try again</button></>}</> : hasAnyFilter
                  ? `${filteredPhotos.length.toLocaleString()} matching · ${photos.length.toLocaleString()} of ${pageInfo?.total.toLocaleString() ?? '?'} photos loaded${hasMore ? (loadingMore ? ' · loading…' : ' · Load more at the bottom') : ''}`
                  : `${photos.length.toLocaleString()} of ${pageInfo?.total.toLocaleString() ?? '?'} photos loaded${hasMore ? ' · Load more at the bottom' : ''}`
                }
              </span>}
          </div>

        </div>

      {filteredPhotos.length === 0 && photos.length > 0 && !loadingMore && !loading && (
        <EmptyState title="No photos match these filters" body="Try removing a filter.">
          <button style={styles.clearFiltersBtn} onClick={clearAllFilters}>Clear filters</button>
        </EmptyState>
      )}

      {viewMode === 'list' ? (
        <div style={styles.listContainer}>
          {filteredPhotos.map(photo => (
            <PhotoListRow
              key={photo.id}
              photo={photo}
              isDownloaded={downloadRecords[photo.id]}
              isSelected={selectMode ? (selectedIds?.has(photo.id) ?? false) : undefined}
              selectMode={selectMode}
              onClick={(e) => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo)}
              onContextMenu={() => window.flickrAPI.showPhotoMenu(photo.id, photo.media)}
            />
          ))}
        </div>
      ) : viewMode === 'grid' ? (
        <div style={{ ...styles.gridContainer, gridTemplateColumns: `repeat(auto-fill, minmax(${rowHeight}px, 1fr))` }}>
          {filteredPhotos.map(photo => {
            const isSelected = selectMode && (selectedIds?.has(photo.id) ?? false)
            const privacyLevel = getPrivacyLevel(photo)
            return (
              <div
                key={photo.id}
                style={{
                  position: 'relative',
                  aspectRatio: '1',
                  overflow: 'hidden',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  backgroundColor: 'var(--ff-border)',
                  transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                  ...(isSelected ? { outline: '3px solid var(--ff-pink)', outlineOffset: '-3px', zIndex: 1 } : {}),
                  ...(selectMode && !isSelected ? { opacity: 0.75 } : {}),
                  ...(!selectMode && hoveredId === photo.id ? { transform: 'scale(1.015)', boxShadow: '0 4px 16px var(--ff-shadow-mid)', zIndex: 2 } : {})
                }}
                onClick={(e) => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo)}
                {...tileKeys(e => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo), photo.title, selectMode ? isSelected : undefined)}
                onContextMenu={() => window.flickrAPI.showPhotoMenu(photo.id, photo.media)}
                onMouseEnter={() => setHoveredId(photo.id)}
                onMouseLeave={() => setHoveredId(null)}
              >
                <img
                  src={photo.url_m || photo.thumbnailUrl}
                  alt={photo.title}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  loading="lazy"
                />
                {photo.media === 'video' && (
                  <div style={styles.videoOverlay}>
                    <svg width="30" height="30" viewBox="0 0 30 30" fill="none">
                      <circle cx="15" cy="15" r="15" fill="var(--ff-badge-bg)"/>
                      <polygon points="12,9 23,15 12,21" fill="white"/>
                    </svg>
                  </div>
                )}
                {privacyLevel !== 'public' && (
                  <div style={styles.privacyBadge}>
                    <PrivacyIcon level={privacyLevel} />
                  </div>
                )}
                {downloadRecords[photo.id] && <DownloadDot mark={downloadRecords[photo.id]} />}
                {!selectMode && (
                  <div style={{ ...styles.overlay, opacity: hoveredId === photo.id ? 1 : 0, background: hoveredId === photo.id ? 'var(--ff-shadow-strong)' : 'transparent' }}>
                    <span style={styles.overlayTitle}>{photo.title}{downloadRecords[photo.id] && <DotRoom />}</span>
                  </div>
                )}
                {selectMode && (
                  <div style={{
                    ...styles.selectBadge,
                    backgroundColor: isSelected ? 'var(--ff-pink)' : 'var(--ff-glass-soft)',
                    border: isSelected ? '2px solid var(--ff-pink)' : '2px solid var(--ff-glass)'
                  }}>
                    {isSelected && <span style={{ ...styles.selectCheck, animation: 'ff-pop 0.18s ease-out' }}><Icon name="check" /></span>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div ref={gridContainerRef} style={styles.justifiedContainer}>
          {justifiedRows && justifiedRows.map((row, ri) => (
            <div key={ri} style={{ display: 'flex', gap: '4px', marginBottom: '4px' }}>
              {row.photos.map((photo, pi) => {
                const isSelected = selectMode && (selectedIds?.has(photo.id) ?? false)
                const privacyLevel = getPrivacyLevel(photo)
                return (
                  <div
                    key={photo.id}
                    style={{
                      position: 'relative',
                      width: `${row.widths[pi]}px`,
                      height: `${row.height}px`,
                      flexShrink: 0,
                      overflow: 'hidden',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                      ...(isSelected ? { outline: '3px solid var(--ff-pink)', outlineOffset: '-3px', zIndex: 1 } : {}),
                      ...(selectMode && !isSelected ? { opacity: 0.75 } : {}),
                      ...(!selectMode && hoveredId === photo.id ? { transform: 'scale(1.015)', boxShadow: '0 4px 16px var(--ff-shadow-mid)', zIndex: 2 } : {})
                    }}
                    onClick={(e) => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo)}
                    {...tileKeys(e => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo), photo.title, selectMode ? isSelected : undefined)}
                    onContextMenu={() => window.flickrAPI.showPhotoMenu(photo.id, photo.media)}
                    onMouseEnter={() => setHoveredId(photo.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  >
                    <img
                      src={photo.url_m || photo.thumbnailUrl}
                      alt={photo.title}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      loading="lazy"
                    />
                    {photo.media === 'video' && (
                      <div style={styles.videoOverlay}>
                        <svg width="30" height="30" viewBox="0 0 30 30" fill="none">
                          <circle cx="15" cy="15" r="15" fill="var(--ff-badge-bg)"/>
                          <polygon points="12,9 23,15 12,21" fill="white"/>
                        </svg>
                      </div>
                    )}
                    {privacyLevel !== 'public' && (
                      <div style={styles.privacyBadge}>
                        <PrivacyIcon level={privacyLevel} />
                      </div>
                    )}
                    {downloadRecords[photo.id] && <DownloadDot mark={downloadRecords[photo.id]} />}
                    {!selectMode && (
                      <div style={{ ...styles.overlay, opacity: hoveredId === photo.id ? 1 : 0, background: hoveredId === photo.id ? 'var(--ff-shadow-strong)' : 'transparent' }}>
                        <span style={styles.overlayTitle}>{photo.title}{downloadRecords[photo.id] && <DotRoom />}</span>
                      </div>
                    )}
                    {selectMode && (
                      <div style={{
                        ...styles.selectBadge,
                        backgroundColor: isSelected ? 'var(--ff-pink)' : 'var(--ff-glass-soft)',
                        border: isSelected ? '2px solid var(--ff-pink)' : '2px solid var(--ff-glass)'
                      }}>
                        {isSelected && <span style={{ ...styles.selectCheck, animation: 'ff-pop 0.18s ease-out' }}><Icon name="check" /></span>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}

      {hasMore && (
        <LoadMoreRow failed={!!moreError} loading={loadingMore} left={(pageInfo?.total ?? 0) - photos.length} onLoad={() => void handleLoadMore()} />
      )}
      <BackToTop />   {/* last in what scrolls, in all three views; inside the squares it never showed (3.47) */}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  ...sharedStyles,
  // Album-specific
  container: { height: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column' },
  grid: { display: 'grid', gap: '4px', padding: '4px' },
  justifiedContainer: { padding: '4px' },
  gridContainer: { display: 'grid', gap: '4px', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', padding: '4px' },
  // Album tile uses opacity transition for hover overlay; PhotoGrid conditionally renders its overlay instead
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', alignItems: 'flex-end', padding: '8px', opacity: 0, transition: 'opacity 0.15s' },
  overlayTitle: { color: 'var(--ff-white)', fontSize: '12px', fontWeight: '400', textShadow: '0 1px 3px var(--ff-scrim-strong)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', width: '100%' } as React.CSSProperties,
  loadMore: { padding: '16px', textAlign: 'center' },
  loadMoreBtn: { background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '8px 16px', fontSize: '13px', color: 'var(--ff-text)', cursor: 'pointer' },
}
