import { retitled, useTextNews } from '../ui/textBus'
import { countOf } from '../../shared/counts'
import { ALL_TIME } from '../../shared/dashboardInsights'
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import Icon from '../ui/Icon'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { quietBtn, primaryBtn } from '../ui/kit'
import { DEBOUNCE, useDebouncedEffect } from '../ui/useDebounce'
import type { AlbumFitPhoto, FlickrPhoto, PhotoSearchParams, SearchOperator, DateRangeField, TagMode, LicenseFilter } from '../../shared/types'
import { MediaFilter, PhotoViewMode, DownloadFilter, PrivacyFilter, PrivacyLevel, PRIVACY_OPTIONS, PRIVACY_LABELS, GRID_COLUMNS, JustifiedIcon, GridIcon, ListIcon, PrivacyIcon, Chip, PhotoListRow, tileKeys, DownloadFilterSelect, LicenseFilterSelect, matchesLicenseFilter, LICENSE_FILTER_LABEL, sameSearchParams, getPrivacyLevel, sharedStyles, DateMode, getPresetDates, formatDateChip, loadPhotoViewMode, savePhotoViewMode, loadRowHeight, saveRowHeight, computeJustifiedRows, DOWNLOAD_FILTER_LABEL } from './PhotoGridShared'
import InfoTip from '../ui/InfoTip'
import EmptyState from './EmptyState'
import BackToTop from '../ui/BackToTop'
import DateInput from '../ui/DateInput'
import { TagQueryBox } from '../ui/TagBox'
import { useDownloadMarks } from '../hooks/useDownloadMarks'
import { DownloadDot, DotRoom } from '../ui/DownloadDot'
import PhotoPeek from './PhotoPeek'
import { useTagPeek, libraryPhotoIds } from './useTagPeek'
import { listNames } from '../../shared/tags'

type SortOrder = 'date-posted-desc' | 'date-posted-asc' | 'date-taken-desc' | 'date-taken-asc' | 'interestingness-desc'


interface PhotoGridProps {
  onPhotoSelect: (photo: FlickrPhoto) => void
  selectMode?: boolean
  selectedIds?: Set<string>
  onToggleSelect?: (photo: FlickrPhoto, shiftKey: boolean) => void
  onPhotosLoaded?: (photos: FlickrPhoto[]) => void
  onPageInfo?: (page: number, pages: number) => void
  onSortChange?: (sort: string) => void
  onFilteredPhotosChange?: (photos: FlickrPhoto[]) => void
  onFiltersActiveChange?: (active: boolean) => void
  // From the Tags tab: show only photos with these tags (replaces any search or filters in place)
  tagSearchRequest?: { tags: string[]; mode: TagMode; nonce: number } | null
  // Shown next to the tag chip while viewing the result of a Tags tab search
  onBackToTags?: () => void
  backToTagsLabel?: string   // where 'Back' goes: Tags (default) or Cleanup
  // Remembers which request was already applied, so remounting this grid (Refresh) doesn't replay it
  handledTagRequest?: React.MutableRefObject<number>
  // From On This Day or the Timeline: show the photos taken between two dates (replaces any search or filters in place)
  dateSearchRequest?: { from: string; to: string; privacy?: PrivacyFilter; media?: 'photo' | 'video'; tag?: string; backLabel?: string; dateField?: 'taken' | 'posted'; nonce: number } | null   // dateField: an Uploaded date clicked in the viewer (#542)
  handledDateRequest?: React.MutableRefObject<number>
  onBackToDates?: () => void
  active?: boolean   // this tab is showing (Cmd+F then jumps to the search box)
}

/** The tags of a tag search as library names (most exact first), for reading their photos from the library list. */
function librarySearch(search: PhotoSearchParams): { groups: string[][]; mode: TagMode } {
  const groups = (search.tagQuery ?? '').split(',').map(t => t.trim()).filter(Boolean).map(listNames)
  return { groups, mode: search.tagMode ?? 'any' }
}

export default function PhotoGrid({ onPhotoSelect, selectMode, selectedIds, onToggleSelect, onPhotosLoaded, onPageInfo, onSortChange, onFilteredPhotosChange, onFiltersActiveChange, tagSearchRequest, onBackToTags, backToTagsLabel, handledTagRequest, dateSearchRequest, handledDateRequest, onBackToDates , active = true}: PhotoGridProps): React.JSX.Element {
  const [photos, setPhotos] = useState<FlickrPhoto[]>([])
  useTextNews(n => setPhotos(prev => retitled(prev, n)))   // a title changed here shows at once (#337)
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  // Display state
  const [sort, setSort] = useState<SortOrder>('date-posted-desc')
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all')
  const [viewMode, setViewMode] = useState<PhotoViewMode>(loadPhotoViewMode)
  const [privacyFilter, setPrivacyFilter] = useState<PrivacyFilter>('all')
  const [downloadFilter, setDownloadFilter] = useState<DownloadFilter>('all')
  const [licenseFilter, setLicenseFilter] = useState<LicenseFilter>('all')

  const [rowHeight, setRowHeight] = useState<number>(loadRowHeight)
  const [containerWidth, setContainerWidth] = useState(0)
  const gridContainerRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(active, searchRef)
  const autoLoadCountRef = useRef(0)
  const [autoLoadCapped, setAutoLoadCapped] = useState(false)
  const [scanAllMode, setScanAllMode] = useState(false)
  const [autoLoadError, setAutoLoadError] = useState(false)

  // Search input state (uncommitted until triggered)
  const [searchMode, setSearchMode] = useState<'title' | 'id'>('title')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOperator, setSearchOperator] = useState<SearchOperator>('contains')
  const [photoIdQuery, setPhotoIdQuery] = useState('')
  const [photoIdStatus, setPhotoIdStatus] = useState<'idle' | 'searching' | 'not-found'>('idle')
  const [idPeek, setIdPeek] = useState<AlbumFitPhoto | null>(null)   // a photo found by its ID that is not among the photos loaded so far (#418)
  const [idPeekNotMine, setIdPeekNotMine] = useState(false)   // someone else's photo: it opens as Discover shows it (#435)
  const [idPeekOwner, setIdPeekOwner] = useState('')
  const idLookup = useRef(0)   // a slow lookup that finishes after you typed a new ID is ignored (#435)
  const [tagQuery, setTagQuery] = useState('')
  const [tagMode, setTagMode] = useState<TagMode>('any')
  const [dateField, setDateField] = useState<DateRangeField>('taken')
  const [dateMode, setDateMode] = useState<DateMode>('all')
  const [dateCustomMin, setDateCustomMin] = useState('')
  const [dateCustomMax, setDateCustomMax] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)

  // Committed search (what was actually sent to the API)
  const [activeSearch, setActiveSearch] = useState<PhotoSearchParams>({})
  const activeSearchRef = useRef<PhotoSearchParams>({})
  // A tag search that Flickr answers with nothing, though the library list has photos with the tag (Flickr's search misses some tags with accents or
  // unusual characters, 3.36): the empty screen offers those photos, opened from the library list
  const { show: showFromLibrary, peekNode: libraryPeek } = useTagPeek()
  const [libraryHas, setLibraryHas] = useState<{ query: string; n: number } | null>(null)
  const emptyTagSearch = photos.length === 0 && !loading && !!activeSearch.tagQuery && !activeSearch.query && !activeSearch.dateMin && !activeSearch.dateMax
  useEffect(() => {
    if (!emptyTagSearch) { setLibraryHas(null); return }
    let live = true
    const query = activeSearch.tagQuery ?? ''
    const { groups, mode } = librarySearch(activeSearch)
    void libraryPhotoIds(groups, mode).then(ids => { if (live) setLibraryHas({ query, n: ids.length }) }).catch(() => undefined)
    return () => { live = false }
  }, [emptyTagSearch, activeSearch])

  // Each load gets a number; if a newer search starts while an older one is still in flight,
  // the older answer is thrown away so it can't overwrite the newer results.
  const loadReqRef = useRef(0)
  const loadedOnceRef = useRef(false)

  const loadPage = async (pageNum: number, currentSort: SortOrder = sort, searchParams: PhotoSearchParams = activeSearchRef.current): Promise<void> => {
    const reqId = ++loadReqRef.current
    // Page 1 keeps whatever is on screen until the new results arrive (dimmed), so a search or
    // filter change never flashes to an empty skeleton.
    if (pageNum === 1) { setLoading(true) }
    else setLoadingMore(true)
    setError(null)
    try {
      const result = await window.flickrAPI.getPhotos(pageNum, currentSort, searchParams)
      if (reqId !== loadReqRef.current) return
      setPhotos(prev => pageNum === 1 ? result.photos : [...prev, ...result.photos])
      setPage(result.page)
      setPages(result.pages)
      setTotal(result.total)
      onPhotosLoaded?.(pageNum === 1 ? result.photos : [...photos, ...result.photos])
      onPageInfo?.(result.page, result.pages)
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Couldn\'t load photos.'
      if (reqId !== loadReqRef.current) return
      setError(raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      if (reqId === loadReqRef.current) {
        loadedOnceRef.current = true
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => { loadPage(1) }, [])

  const applySearch = (params: PhotoSearchParams): void => {
    activeSearchRef.current = params
    setActiveSearch(params)
    autoLoadCountRef.current = 0
    setAutoLoadCapped(false)
    loadPage(1, sort, params)
  }

  const buildSearchParams = (overrides: Partial<PhotoSearchParams & { dateMin: string; dateMax: string }> = {}): PhotoSearchParams => {
    const params: PhotoSearchParams = {}
    const q = (overrides.query !== undefined ? overrides.query : searchQuery).trim()
    const op = overrides.operator !== undefined ? overrides.operator : searchOperator
    const tq = (overrides.tagQuery !== undefined ? overrides.tagQuery : tagQuery).trim()
    const tm = overrides.tagMode !== undefined ? overrides.tagMode : tagMode
    const df = overrides.dateField !== undefined ? overrides.dateField : dateField
    const dmin = overrides.dateMin !== undefined ? overrides.dateMin : dateCustomMin
    const dmax = overrides.dateMax !== undefined ? overrides.dateMax : dateCustomMax
    if (q) { params.query = q; params.operator = op }
    if (tq) { params.tagQuery = tq; params.tagMode = tm }
    if (dmin || dmax) { params.dateField = df; if (dmin) params.dateMin = dmin; if (dmax) params.dateMax = dmax }
    return params
  }

  const triggerSearch = (): void => {
    const next = buildSearchParams()
    if (sameSearchParams(next, activeSearchRef.current)) return
    applySearch(next)
  }

  // Searches go to Flickr (one request each), so they run shortly after you stop typing
  // rather than on every keystroke. Enter runs the search immediately. Dropdowns and
  // buttons apply right away; this also covers custom dates once they're entered.
  useDebouncedEffect(triggerSearch, [searchQuery, searchOperator, tagQuery, tagMode, dateField, dateMode, dateCustomMin, dateCustomMax], DEBOUNCE.flickrSearch)

  // 'View photos' in the Tags tab: start over with just that tag search
  useEffect(() => {
    if (!tagSearchRequest || handledTagRequest?.current === tagSearchRequest.nonce) return
    if (handledTagRequest) handledTagRequest.current = tagSearchRequest.nonce
    const tq = tagSearchRequest.tags.join(', ')
    setMediaFilter('all'); setPrivacyFilter('all'); setDownloadFilter('all'); setLicenseFilter('all')
    setSearchQuery(''); setDateMode('all'); setDateCustomMin(''); setDateCustomMax('')
    setTagQuery(tq); setTagMode(tagSearchRequest.mode)
    applySearch({ tagQuery: tq, tagMode: tagSearchRequest.mode })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagSearchRequest?.nonce])

  // 'Open in Photostream' from On This Day or the Timeline: start over with just that date range
  useEffect(() => {
    if (!dateSearchRequest || handledDateRequest?.current === dateSearchRequest.nonce) return
    if (handledDateRequest) handledDateRequest.current = dateSearchRequest.nonce
    setMediaFilter(dateSearchRequest.media ?? 'all'); setPrivacyFilter(dateSearchRequest.privacy ?? 'all'); setDownloadFilter('all'); setLicenseFilter('all')
    // A tag chosen on the On This Day page narrows the Photostream too (commas would split it into several tags)
    const tq = (dateSearchRequest.tag ?? '').replace(/,/g, ' ').trim()
    setSearchQuery(''); setTagQuery(tq)
    // The dashboard's "every date" range (only privacy or photo or video narrows) is no date filter at all, so there is no date chip to read
    const everyDate = dateSearchRequest.from === ALL_TIME.from && dateSearchRequest.to === ALL_TIME.to
    const field = dateSearchRequest.dateField ?? 'taken'
    setDateField(field); setDateMode(everyDate ? 'all' : 'between'); setDateCustomMin(everyDate ? '' : dateSearchRequest.from); setDateCustomMax(everyDate ? '' : dateSearchRequest.to)
    applySearch({ query: '', tagQuery: tq, tagMode: 'all', dateField: field, ...(everyDate ? {} : { dateMin: dateSearchRequest.from, dateMax: dateSearchRequest.to }) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateSearchRequest?.nonce])

  const handleSortChange = (newSort: SortOrder): void => {
    setSort(newSort)
    onSortChange?.(newSort)
    loadPage(1, newSort, activeSearchRef.current)
  }

  const handleDateModeChange = (mode: DateMode): void => {
    setDateMode(mode)
    if (mode === 'all') {
      setDateCustomMin(''); setDateCustomMax('')
      const params = { ...activeSearchRef.current }
      delete params.dateMin; delete params.dateMax; delete params.dateField
      applySearch(params)
    } else if (mode === 'since' || mode === 'between') {
      // Keep the dates already applied so switching to a custom range doesn't drop the filter
      // (and trigger an unfiltered reload) before the user has picked new dates.
      if (mode === 'since') setDateCustomMax('')
    } else {
      const { min, max } = getPresetDates(mode)
      setDateCustomMin(min); setDateCustomMax(max)
      applySearch(buildSearchParams({ dateMin: min, dateMax: max, dateField }))
    }
  }

  const applyDateFilter = (): void => {
    applySearch(buildSearchParams({ dateMin: dateCustomMin, dateMax: dateCustomMax, dateField }))
  }

  const dismissSearchQuery = (): void => {
    setSearchQuery('')
    const params = { ...activeSearchRef.current }; delete params.query; delete params.operator
    applySearch(params)
  }

  const dismissTagQuery = (): void => {
    setTagQuery('')
    const params = { ...activeSearchRef.current }; delete params.tagQuery; delete params.tagMode
    applySearch(params)
  }

  const dismissDateRange = (): void => {
    setDateMode('all'); setDateCustomMin(''); setDateCustomMax('')
    const params = { ...activeSearchRef.current }
    delete params.dateMin; delete params.dateMax; delete params.dateField
    applySearch(params)
  }

  const clearAllFilters = (): void => {
    setMediaFilter('all'); setPrivacyFilter('all'); setDownloadFilter('all'); setLicenseFilter('all')
    setSearchQuery(''); setTagQuery('')
    setDateMode('all'); setDateCustomMin(''); setDateCustomMax('')
    applySearch({})
  }

  const handlePhotoIdLookup = async (id: string): Promise<void> => {
    const trimmed = id.trim()
    if (!trimmed) return
    setPhotoIdStatus('searching')
    // Check loaded photos first
    const existing = photos.find(p => p.id === trimmed)
    if (existing) { onPhotoSelect(existing); setPhotoIdStatus('idle'); return }
    // Fetch from Flickr
    const ask = ++idLookup.current
    try {
      const { sizes, info } = await window.flickrAPI.getPhotoDetail(trimmed)
      if (ask !== idLookup.current) return
      const thumb = sizes.find(s => s.label === 'Square') ?? sizes[0]
      const me = (await window.flickrAPI.getAuthState().catch(() => ({ user: null }))).user?.nsid
      if (ask !== idLookup.current) return
      // Not among the photos loaded so far, so the Photostream's own view cannot show it: open it in the one-photo view instead (#418).
      // Someone else's photo opens without your editing, right-click menu or download records, and a video keeps its play button (#435)
      setIdPeekNotMine(!(info.ownerNsid && me && info.ownerNsid === me))   // yours only when FlickrFetch is sure (#556)
      setIdPeekOwner(info.ownerName || '')
      setIdPeek({ photoId: trimmed, title: info.title, thumbUrl: thumb?.source ?? '', flickrUrl: `https://www.flickr.com/photo.gne?id=${trimmed}`, dateTaken: info.dateTaken ?? undefined, ...(info.media ? { media: info.media } : {}) } as AlbumFitPhoto)
      setPhotoIdStatus('idle')
    } catch {
      if (ask === idLookup.current) setPhotoIdStatus('not-found')
    }
  }

  // Downloaded marks, refreshed whenever the records change (#471, #474)
  const downloadRecords = useDownloadMarks(photos)
  const filteredPhotos = useMemo(() => {
    let result = photos
      .filter(p => mediaFilter === 'all' || p.media === mediaFilter)
      .filter(p => privacyFilter === 'all' || getPrivacyLevel(p) === privacyFilter)
    if (downloadFilter !== 'all') {
      result = result.filter(p => downloadFilter === 'downloaded' ? !!downloadRecords[p.id] : !downloadRecords[p.id])
    }
    if (licenseFilter !== 'all') {
      result = result.filter(p => matchesLicenseFilter(p.license, licenseFilter))
    }
    if (searchMode === 'id' && photoIdQuery.trim()) {
      result = result.filter(p => p.id === photoIdQuery.trim())
    }
    return result
  }, [photos, mediaFilter, privacyFilter, downloadFilter, licenseFilter, downloadRecords, searchMode, photoIdQuery])

  // While a new search loads, nothing counts as shown yet: the old list would read "Download 100 shown" for a moment (#365)
  useEffect(() => { onFilteredPhotosChange?.(loading ? [] : filteredPhotos) }, [filteredPhotos, loading, onFilteredPhotosChange])

  useEffect(() => {
    autoLoadCountRef.current = 0
    setAutoLoadCapped(false)
    setScanAllMode(false)
    setAutoLoadError(false)
  }, [mediaFilter, privacyFilter, licenseFilter])

  useEffect(() => {
    const filterActive = mediaFilter !== 'all' || privacyFilter !== 'all' || licenseFilter !== 'all'
    if (filterActive && photos.length > 0 && page < pages && !loadingMore && !loading && !autoLoadError) {
      if (scanAllMode || autoLoadCountRef.current < 10) {
        autoLoadCountRef.current++
        const nextPage = page + 1
        const reqId = loadReqRef.current
        setLoadingMore(true)
        window.flickrAPI.getPhotos(nextPage, sort, activeSearchRef.current)
          .then(result => {
            if (reqId !== loadReqRef.current) return
            const updated = [...photos, ...result.photos]
            setPhotos(updated); setPage(result.page); setPages(result.pages); setTotal(result.total)
            onPhotosLoaded?.(updated); onPageInfo?.(result.page, result.pages)
          })
          .catch(() => { if (reqId === loadReqRef.current) setAutoLoadError(true) })
          .finally(() => { if (reqId === loadReqRef.current) setLoadingMore(false) })
      } else {
        setAutoLoadCapped(true)
      }
    }
  }, [mediaFilter, privacyFilter, licenseFilter, photos.length, page, pages, loadingMore, loading, sort, scanAllMode, autoLoadError])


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
      setContainerWidth(Math.round(entry.contentRect.width))
    })
    obs.observe(el)
    return () => obs.disconnect()
  }, [loading, viewMode])

  const justifiedRows = useMemo(() => {
    if (viewMode !== 'justified' || containerWidth === 0) return null
    return computeJustifiedRows(filteredPhotos, containerWidth, rowHeight)
  }, [filteredPhotos, containerWidth, rowHeight, viewMode])


  const hasServerSearch = !!(activeSearch.query || activeSearch.tagQuery || activeSearch.dateMin || activeSearch.dateMax)
  const hasClientFilter = mediaFilter !== 'all' || privacyFilter !== 'all' || downloadFilter !== 'all' || licenseFilter !== 'all'
  const hasAnyFilter = hasServerSearch || hasClientFilter
  useEffect(() => { onFiltersActiveChange?.(hasAnyFilter) }, [hasAnyFilter, onFiltersActiveChange])
  const drawerBadgeCount =
    (privacyFilter !== 'all' ? 1 : 0) +
    (activeSearch.tagQuery ? 1 : 0) +
    ((activeSearch.dateMin || activeSearch.dateMax) ? 1 : 0) +
    (downloadFilter !== 'all' ? 1 : 0) +
    (licenseFilter !== 'all' ? 1 : 0)

  const showDateInputs = dateMode === 'since' || dateMode === 'between'

  if (loading && !loadedOnceRef.current) return (
    <div style={styles.wrapper}>
      <style>{`@keyframes ff-shimmer { 0%,100% { opacity: 0.55; } 50% { opacity: 1; } }`}</style>
      <div style={{ ...styles.grid, gridTemplateColumns: GRID_COLUMNS['medium'], padding: '16px' }}>
        {Array.from({ length: 24 }, (_, i) => (
          <div key={i} style={{ ...styles.tile, background: 'var(--ff-border)', animation: `ff-shimmer 1.4s ease-in-out infinite`, animationDelay: `${(i % 6) * 0.08}s` }} />
        ))}
      </div>
    </div>
  )
  if (error) return (
    <div style={styles.centered}>
      <p style={styles.errorText}><Icon name="warning" />️ {error}</p>
      <button style={styles.retryButton} onClick={() => loadPage(1)}>Try again</button>
    </div>
  )
  if (photos.length === 0 && !hasServerSearch && !loading) return <EmptyState title="Your photostream is empty" body="Photos and videos you upload to Flickr will show up here." />

  return (
    <div style={styles.wrapper}>
      {libraryPeek}
      {idPeek && <PhotoPeek notMine={idPeekNotMine} photos={[idPeek]} start={0} sourceName={idPeekNotMine ? `${idPeekOwner ? `${idPeekOwner}’s` : 'Someone else’s'} photo (found by its ID)` : 'Photostream'} onClose={() => setIdPeek(null)} />}
      <style>{`@keyframes ff-pop { 0% { transform: scale(0.5); opacity: 0 } 65% { transform: scale(1.2) } 100% { transform: scale(1); opacity: 1 } } @keyframes ff-shimmer { 0%,100% { opacity: 0.55; } 50% { opacity: 1; } }`}</style>
      {selectMode && hasClientFilter && (
        <div style={styles.selectModeCount}>
          {/* Only the photos loaded so far are checked, so it says which ones (Paige, 3.32 cold read) */}
          {page < pages ? `${filteredPhotos.length.toLocaleString()} of the first ${photos.length.toLocaleString()} photos match · ${countOf(total, 'photo')} in all` : `${filteredPhotos.length.toLocaleString()} of ${countOf(photos.length, 'photo')} match`}
        </div>
      )}

      {!selectMode && (
        <div style={styles.toolbarWrap}>

          {/* ── Main row: Media + Title search + display controls ── */}
          <div style={styles.toolbar}>

            <div style={styles.segGroup} role="group" aria-label="Photos or videos">
              {(['all', 'photo', 'video'] as MediaFilter[]).map(v => (
                <button key={v} aria-pressed={mediaFilter === v} style={{ ...styles.seg, ...(mediaFilter === v ? styles.segActive : {}) }} onClick={() => setMediaFilter(v)}>
                  {v === 'all' ? 'All' : v === 'photo' ? 'Photos' : 'Videos'}
                </button>
              ))}
            </div>

            <div className="ff-search" style={styles.searchGroup}>
              <span style={styles.searchIcon}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.77" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
              </span>
              {searchMode === 'title' ? (
                <>
                  <select
                    style={styles.operatorSelect}
                    value={searchOperator}
                    onChange={e => {
                      if (e.target.value === '__id__') { setSearchMode('id'); if (activeSearch.query) dismissSearchQuery() }
                      else setSearchOperator(e.target.value as SearchOperator)
                    }}
                  >
                    <option value="contains">Title contains</option>
                    <option value="starts">Starts with</option>
                    <option value="ends">Ends with</option>
                    <option value="exact">Exact match</option>
                    <option value="__id__">Photo ID…</option>
                  </select>
                  <input
                    ref={searchRef}
                    style={styles.searchInput}
                    type="text"
                    placeholder="Search…"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && triggerSearch()}
                  />
                  {searchQuery && (
                    <button style={styles.searchClearBtn} aria-label="Clear title search" title="Clear title search" onClick={() => { if (activeSearch.query) dismissSearchQuery(); else setSearchQuery('') }}><Icon name="close" /></button>
                  )}
                </>
              ) : (
                <>
                  <select
                    style={styles.operatorSelect}
                    value="__id__"
                    onChange={e => { if (e.target.value !== '__id__') { setSearchMode('title'); setSearchOperator(e.target.value as SearchOperator); setPhotoIdQuery(''); setPhotoIdStatus('idle') } }}
                  >
                    <option value="contains">Title contains</option>
                    <option value="starts">Starts with</option>
                    <option value="ends">Ends with</option>
                    <option value="exact">Exact match</option>
                    <option value="__id__">Photo ID…</option>
                  </select>
                  <input
                    ref={searchRef}
                    style={styles.searchInput}
                    type="text"
                    placeholder="Enter photo ID…"
                    value={photoIdQuery}
                    onChange={e => { setPhotoIdQuery(e.target.value); setPhotoIdStatus('idle') }}
                    onKeyDown={e => { if (e.key === 'Enter' && photoIdQuery.trim()) void handlePhotoIdLookup(photoIdQuery) }}   // Return does what Open does (#418)
                  />
                  {photoIdQuery.trim() && filteredPhotos.length === 0 && photoIdStatus !== 'searching' && (
                    photoIdStatus === 'not-found'
                      ? <span style={styles.idStatusErr}>Not on Flickr</span>
                      : <button style={styles.idOpenDetailBtn} onClick={() => handlePhotoIdLookup(photoIdQuery)}>Open <Icon name="arrowRight" /></button>
                  )}
                  {photoIdStatus === 'searching' && <span style={styles.idStatus}>…</span>}
                  {photoIdQuery && (
                    <button style={styles.searchClearBtn} aria-label="Clear photo ID search" title="Clear photo ID search" onClick={() => { setPhotoIdQuery(''); setPhotoIdStatus('idle') }}><Icon name="close" /></button>
                  )}
                </>
              )}
            </div>

            <button
              style={{ ...styles.moreFiltersBtn, ...(drawerOpen ? styles.moreFiltersBtnActive : {}) }}
              onClick={() => setDrawerOpen(o => !o)}
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" style={{ flexShrink: 0 }}><path d="M1 2h10L7 6v4l-2-1V6L1 2z"/></svg>
              Filters
              {drawerBadgeCount > 0 && !drawerOpen && (
                <span style={styles.drawerBadge}>{drawerBadgeCount}</span>
              )}
            </button>

            <div style={styles.segGroupDensity} role="group" aria-label="View">
              <button aria-label="List" title="List" aria-pressed={viewMode === 'list'} style={{ ...styles.densityBtn, ...(viewMode === 'list' ? styles.densityBtnActive : {}) }} onClick={() => { const m: PhotoViewMode = 'list'; setViewMode(m); savePhotoViewMode(m) }}>
                <ListIcon />
              </button>
              <button aria-label="Grid" title="Grid" aria-pressed={viewMode === 'grid'} style={{ ...styles.densityBtn, ...(viewMode === 'grid' ? styles.densityBtnActive : {}) }} onClick={() => { const m: PhotoViewMode = 'grid'; setViewMode(m); savePhotoViewMode(m) }}>
                <GridIcon size="medium" />
              </button>
              <button aria-label="Rows" title="Rows" aria-pressed={viewMode === 'justified'} style={{ ...styles.densityBtn, ...(viewMode === 'justified' ? styles.densityBtnActive : {}) }} onClick={() => { const m: PhotoViewMode = 'justified'; setViewMode(m); savePhotoViewMode(m) }}>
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

            <select style={styles.sortSelect} value={sort} onChange={e => handleSortChange(e.target.value as SortOrder)}>
              <option value="date-posted-desc">Date uploaded (newest)</option>
              <option value="date-posted-asc">Date uploaded (oldest)</option>
              <option value="date-taken-desc">Date taken (newest)</option>
              <option value="date-taken-asc">Date taken (oldest)</option>
              <option value="interestingness-desc">Most interesting (Flickr’s ranking)</option>
            </select>

          </div>

          {/* ── More filters drawer ── */}
          {drawerOpen && (
            <div style={styles.drawer}>

              {/* Downloaded */}
              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>Downloaded</span>
                <DownloadFilterSelect value={downloadFilter} onChange={setDownloadFilter} />
              </div>

              {/* License */}
              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>License</span>
                <LicenseFilterSelect value={licenseFilter} onChange={setLicenseFilter} />
              </div>

              {/* Privacy */}
              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>Privacy</span>
                <div style={styles.segGroup} role="group" aria-label="Privacy">
                  {PRIVACY_OPTIONS.map(v => (
                    <button key={v} aria-pressed={privacyFilter === v} style={{ ...styles.seg, ...(privacyFilter === v ? styles.segActive : {}) }} onClick={() => setPrivacyFilter(v)}>
                      {PRIVACY_LABELS[v]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tags */}
              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>Tags</span>
                <div className="ff-search" style={styles.searchGroup}>
                  <TagQueryBox value={tagQuery} onChange={setTagQuery} onSubmit={triggerSearch} placeholder="paris, travel…" />
                  {tagQuery && (
                    <button style={styles.searchClearBtn} aria-label="Clear tag search" title="Clear tag search" onClick={() => { if (activeSearch.tagQuery) dismissTagQuery(); else setTagQuery('') }}><Icon name="close" /></button>
                  )}
                </div>
                <div style={styles.segGroup} role="group" aria-label="Match any or all tags">
                  {(['any', 'all'] as TagMode[]).map(v => (
                    <button key={v} aria-pressed={tagMode === v} style={{ ...styles.seg, ...(tagMode === v ? styles.segActive : {}) }} onClick={() => setTagMode(v)}>
                      {v}
                    </button>
                  ))}
                </div>
                <InfoTip text={"Separate multiple tags with commas.\n\nAny: photos with at least one of the tags.\nAll: photos with every tag."} />
              </div>

              {/* Date */}
              <div style={styles.drawerRow}>
                <span style={styles.drawerLabel}>Date</span>
                <div style={styles.segGroup} role="group" aria-label="Date taken or uploaded">
                  {(['taken', 'posted'] as DateRangeField[]).map(f => (
                    <button
                      key={f}
                      aria-pressed={dateField === f}
                      style={{ ...styles.seg, ...(dateField === f ? styles.segActive : {}) }}
                      onClick={() => setDateField(f)}
                    >
                      {f === 'taken' ? 'Taken' : 'Uploaded'}
                    </button>
                  ))}
                </div>
                <select
                  style={styles.dateModeSelect}
                  value={dateMode}
                  onChange={e => handleDateModeChange(e.target.value as DateMode)}
                >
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
                    <DateInput style={styles.dateInput}
                      value={dateCustomMin}
                      onChange={e => setDateCustomMin(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && applyDateFilter()}
                    />
                    {dateMode === 'between' && (
                      <>
                        <span style={styles.dateToLabel}>to</span>
                        <DateInput style={styles.dateInput}
                          value={dateCustomMax}
                          onChange={e => setDateCustomMax(e.target.value)}
                          onKeyDown={e => e.key === 'Enter' && applyDateFilter()}
                        />
                      </>
                    )}
                  </div>
                )}
              </div>

            </div>
          )}

          {/* ── Active filter chips ── */}
          {hasAnyFilter && (
            <div style={styles.chipRow}>
              {activeSearch.query && (
                <Chip label={`"${activeSearch.query}"`} onDismiss={dismissSearchQuery} />
              )}
              {activeSearch.tagQuery && (
                <Chip
                  label={`Tags (${activeSearch.tagMode ?? 'any'}): ${activeSearch.tagQuery}`}
                  onDismiss={dismissTagQuery}
                />
              )}
              {/* The way back stays while you stay on the Photostream, even after you change a filter, as on the Map (#351) */}
              {onBackToDates && dateSearchRequest && (
                <button style={styles.clearFiltersLink} onClick={onBackToDates}><Icon name="arrowLeft" /> Back to {dateSearchRequest.backLabel ?? 'On This Day'}</button>
              )}
              {onBackToTags && tagSearchRequest && (
                <button style={styles.clearFiltersLink} onClick={onBackToTags}><Icon name="arrowLeft" /> Back to {backToTagsLabel ?? 'Tags'}</button>
              )}
              {(activeSearch.dateMin || activeSearch.dateMax) && (
                <Chip
                  label={formatDateChip(activeSearch.dateMin ?? '', activeSearch.dateMax ?? '', activeSearch.dateField ?? 'taken')}
                  onDismiss={dismissDateRange}
                />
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
              <button style={styles.clearFiltersLink} onClick={clearAllFilters}>Clear all</button>
            </div>
          )}

          <p style={styles.countLabel}>
            {loading && photos.length > 0 ? 'Updating…' : hasClientFilter
              ? `${filteredPhotos.length.toLocaleString()} matching · ${photos.length.toLocaleString()} of ${countOf(total, 'photo')} scanned${page < pages ? (loadingMore ? '' : ' · Scroll for more') : ''}`
              : `${photos.length.toLocaleString()} of ${countOf(total, 'photo')} loaded${page < pages ? ' · Scroll for more' : ''}${sort === 'interestingness-desc' ? ' · Flickr ranks about 4,000 photos at most' : ''}`
            }
          </p>
          {hasClientFilter && loadingMore && (
            <div style={styles.scanProgressBar}>
              <div style={{ ...styles.scanProgressFill, width: `${Math.min((page / pages) * 100, 99)}%` }} />
            </div>
          )}

        </div>
      )}

      {loading && photos.length === 0 && (
        <div style={{ ...styles.grid, gridTemplateColumns: GRID_COLUMNS['medium'], padding: '16px' }}>
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} style={{ ...styles.tile, background: 'var(--ff-border)', animation: `ff-shimmer 1.4s ease-in-out infinite`, animationDelay: `${(i % 6) * 0.08}s` }} />
          ))}
        </div>
      )}

      {filteredPhotos.length === 0 && photos.length > 0 && !loadingMore && !loading && (
        <EmptyState
          title="No photos match these filters"
          body={`Nothing in the ${countOf(photos.length, 'photo')} scanned so far. Try removing a filter${autoLoadCapped && page < pages ? ' or scan further.' : '.'}`}
        >
          {autoLoadCapped && page < pages && (
            <>
              <button style={styles.keepSearchingBtn} onClick={() => { autoLoadCountRef.current = 0; setAutoLoadCapped(false) }}>
                Scan next 1,000
              </button>
              <button style={styles.keepSearchingBtn} onClick={() => { autoLoadCountRef.current = 0; setAutoLoadCapped(false); setScanAllMode(true) }}>
                {(() => { const mins = Math.ceil((pages - page) / 60); return `Scan the rest (about ${mins < 1 ? '< 1' : mins} min)` })()}
              </button>
            </>
          )}
          <button style={styles.clearFiltersBtn} onClick={clearAllFilters}>Clear filters</button>
        </EmptyState>
      )}

      {photos.length === 0 && hasServerSearch && !loading && (
        libraryHas && libraryHas.n > 0 && libraryHas.query === activeSearch.tagQuery ? (
          <EmptyState title="Flickr's search found no photos with this tag" body={`Your library list has ${countOf(libraryHas.n, 'photo')} with it. Flickr's search can miss tags with accents or unusual characters.`}>
            <button style={styles.keepSearchingBtn} onClick={() => { const { groups, mode } = librarySearch(activeSearch); showFromLibrary(groups, mode, `Tags: ${activeSearch.tagQuery ?? ''}`, () => undefined) }}>Show the {countOf(libraryHas.n, 'photo')}</button>
            <button style={styles.clearFiltersBtn} onClick={clearAllFilters}>Clear search</button>
          </EmptyState>
        ) : (
          <EmptyState title="No photos match your search" body="Try different words, or remove a filter.">
            <button style={styles.clearFiltersBtn} onClick={clearAllFilters}>Clear search</button>
          </EmptyState>
        )
      )}

      <div style={loading && photos.length > 0 ? { opacity: 0.45, pointerEvents: 'none', transition: 'opacity 0.15s' } : { transition: 'opacity 0.15s' }}>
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
                onMouseEnter={() => setHoveredId(photo.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={(e) => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo)}
                {...tileKeys(e => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo), photo.title, selectMode ? isSelected : undefined)}
                onContextMenu={() => window.flickrAPI.showPhotoMenu(photo.id, photo.media)}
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
                  <div style={{ ...styles.overlay, opacity: hoveredId === photo.id ? 1 : 0 }}>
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
                    onMouseEnter={() => setHoveredId(photo.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={(e) => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo)}
                    {...tileKeys(e => selectMode ? onToggleSelect?.(photo, e.shiftKey) : onPhotoSelect(photo), photo.title, selectMode ? isSelected : undefined)}
                    onContextMenu={() => window.flickrAPI.showPhotoMenu(photo.id, photo.media)}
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
                      <div style={{ ...styles.overlay, opacity: hoveredId === photo.id ? 1 : 0 }}>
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

      </div>

      {!loading && page < pages && (
        <div style={styles.loadMoreRow}>
          <button
            style={{ ...styles.loadMoreButton, ...(loadingMore ? styles.disabled : {}) }}
            onClick={() => loadPage(page + 1)}
            disabled={loadingMore}
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
      <BackToTop />
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  ...sharedStyles,
  // Photostream-specific
  wrapper: { padding: '0', overflowY: 'auto', height: '100%', boxSizing: 'border-box' },
  grid: { display: 'grid', gap: '4px', padding: '4px 16px 16px' },
  justifiedContainer: { padding: '4px 16px 16px' },
  gridContainer: { display: 'grid', gap: '4px', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', padding: '4px 16px 16px' },
  thumbPlaceholder: { width: '100%', height: '100%', backgroundColor: 'var(--ff-line-strong)' },
  overlay: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'var(--ff-scrim-strong)', padding: '6px 8px', display: 'flex', alignItems: 'flex-start', gap: '6px', opacity: 0, transition: 'opacity 0.15s ease' },
  overlayTitle: { flex: 1, color: 'var(--ff-white)', fontSize: '12px', lineHeight: '1.3', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } as React.CSSProperties,
  errorText: { color: 'var(--ff-error-ink)', fontSize: '14px', margin: 0 },
  retryButton: { ...primaryBtn },
  loadMoreRow: { display: 'flex', justifyContent: 'center', padding: '24px 16px' },
  loadMoreButton: { backgroundColor: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '8px 24px', fontSize: '14px', color: 'var(--ff-text)', cursor: 'pointer' },
  disabled: { opacity: 0.6, cursor: 'not-allowed' },
  keepSearchingBtn: { ...quietBtn, padding: '6px 16px' },
  scanProgressBar: { height: '3px', background: 'var(--ff-border)', borderRadius: '4px', overflow: 'hidden', margin: '4px 0 2px' },
  scanProgressFill: { height: '100%', background: 'var(--ff-blue)', borderRadius: '4px', transition: 'width 0.4s ease' },
}
