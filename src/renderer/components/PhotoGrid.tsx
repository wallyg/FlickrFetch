import { retitled, useTextNews } from '../ui/textBus'
import { countOf } from '../../shared/counts'
import { isGoneFromFlickr } from '../../shared/goneFromFlickr'
import { useLibraryUpdate } from '../ui/libraryUpdate'
import { ALL_TIME } from '../../shared/dashboardInsights'
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import Icon from '../ui/Icon'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { quietBtn, primaryBtn } from '../ui/kit'
import { DEBOUNCE, useDebouncedEffect } from '../ui/useDebounce'
import type { AlbumFitPhoto, FlickrPhoto, PhotoPage, PhotoSearchParams, SearchOperator, DateRangeField, TagMode, LicenseFilter, PickFilters, MatchCount } from '../../shared/types'
import { TitleSearchBox, TagsSearchBox, LoadMoreRow, oncePerPhoto, type SearchMenuValue } from './PhotoGridShared'
import { searchChip, searchEmptyText, searchCountLine } from '../../shared/titleSearch'
import { keptAfter, furtherDown, MediaFilter, PhotoViewMode, DownloadFilter, PrivacyFilter, PrivacyLevel, PRIVACY_OPTIONS, PRIVACY_LABELS, GRID_COLUMNS, JustifiedIcon, GridIcon, ListIcon, PrivacyIcon, Chip, PhotoListRow, tileKeys, DownloadFilterSelect, LicenseFilterSelect, matchesLicenseFilter, LICENSE_FILTER_LABEL, sameSearchParams, getPrivacyLevel, sharedStyles, DateMode, getPresetDates, formatDateChip, loadPhotoViewMode, savePhotoViewMode, loadRowHeight, saveRowHeight, computeJustifiedRows, DOWNLOAD_FILTER_LABEL } from './PhotoGridShared'
import EmptyState from './EmptyState'
import BackToTop from '../ui/BackToTop'
import DateInput from '../ui/DateInput'
import { useDownloadMarks } from '../hooks/useDownloadMarks'
import { DownloadDot, DotRoom } from '../ui/DownloadDot'
import PhotoPeek from './PhotoPeek'
import { useTagPeek, libraryPhotoIds } from './useTagPeek'
import { listNames } from '../../shared/tags'

type SortOrder = 'date-posted-desc' | 'date-posted-asc' | 'date-taken-desc' | 'date-taken-asc' | 'interestingness-desc'


const REFRESH_PAGES = 20   // 2,000 photos: what a Refresh reads again from Flickr at most

interface PhotoGridProps {
  onPhotoSelect: (photo: FlickrPhoto) => void
  selectMode?: boolean
  selectedIds?: ReadonlySet<string>
  onToggleSelect?: (photo: FlickrPhoto, shiftKey: boolean) => void
  onPhotosLoaded?: (photos: FlickrPhoto[]) => void
  onPageInfo?: (page: number, pages: number) => void
  onSortChange?: (sort: string) => void
  onFilteredPhotosChange?: (photos: FlickrPhoto[]) => void
  onFiltersActiveChange?: (active: boolean) => void
  onTagFilterChange?: (tags: string[]) => void   // the tags the grid is filtered to, so Select photos can name the one it removes (#560)
  // From the Tags tab: show only photos with these tags (replaces any search or filters in place)
  tagSearchRequest?: { tags: string[]; mode: TagMode; nonce: number } | null
  // Shown next to the tag chip while viewing the result of a Tags tab search
  onBackToTags?: () => void
  backToTagsLabel?: string   // where 'Back' goes: Tags (default) or Cleanup
  // Remembers which request was already applied, so a grid made anew doesn't replay it
  handledTagRequest?: React.MutableRefObject<number>
  // From On This Day or the Timeline: show the photos taken between two dates (replaces any search or filters in place)
  dateSearchRequest?: { from: string; to: string; privacy?: PrivacyFilter; media?: 'photo' | 'video'; tag?: string; backLabel?: string; dateField?: 'taken' | 'posted'; nonce: number } | null   // dateField: an Uploaded date clicked in the viewer (#542)
  handledDateRequest?: React.MutableRefObject<number>
  onBackToDates?: () => void
  onSearchChange?: (search: PhotoSearchParams) => void   // what the photos were asked for with, so the photo page steps on through the same ones
  refreshSignal?: number     // goes up when Refresh is pressed (#748)
  holdRefresh?: boolean      // another screen is showing, or photos are selected: the photos reload when that's over
  onRefreshing?: (going: boolean) => void
  onFiltersChange?: (filters: PickFilters) => void   // the filters beside the search, for Select all (#622)
  onLoadingChange?: (loading: boolean) => void
  matches?: MatchCount | null   // while selecting, or when none of the loaded photos match: how many the library list has for this search
  allPicked?: boolean           // Select all took everything this search finds
  active?: boolean   // this tab is showing (Cmd+F then jumps to the search box)
}

/** The tags of a tag search as library names (most exact first), for reading their photos from the library list. */
function librarySearch(search: PhotoSearchParams): { groups: string[][]; mode: TagMode } {
  const groups = (search.tagQuery ?? '').split(',').map(t => t.trim()).filter(Boolean).map(listNames)
  return { groups, mode: search.tagMode ?? 'any' }
}

export default function PhotoGrid({ onPhotoSelect, selectMode, selectedIds, onToggleSelect, onPhotosLoaded, onPageInfo, onSortChange, onFilteredPhotosChange, onFiltersActiveChange, onTagFilterChange, tagSearchRequest, onBackToTags, backToTagsLabel, handledTagRequest, dateSearchRequest, handledDateRequest, onBackToDates, onSearchChange, refreshSignal = 0, holdRefresh = false, onRefreshing, onFiltersChange, onLoadingChange, matches, allPicked, active = true }: PhotoGridProps): React.JSX.Element {
  const [photos, setPhotos] = useState<FlickrPhoto[]>([])
  useTextNews(n => setPhotos(prev => retitled(prev, n)))   // a title changed here shows at once (#337)
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [moreFailed, setMoreFailed] = useState(false)   // a later page wouldn't load: the grid stays, and the bottom row says so (#552)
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
  // How the last title search was answered: from the library list (complete) or from Flickr's results, and how far that got (3.37)
  const [searchInfo, setSearchInfo] = useState<{ fromLibrary: boolean; checked?: number; capped: boolean; needsRebuild?: boolean; libraryAt?: number | null }>({ fromLibrary: false, capped: false })

  // Search input state (uncommitted until triggered)
  const [searchMode, setSearchMode] = useState<'title' | 'id'>('title')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOperator, setSearchOperator] = useState<SearchOperator>('contains')
  const [photoIdQuery, setPhotoIdQuery] = useState('')
  const [photoIdStatus, setPhotoIdStatus] = useState<'idle' | 'searching' | 'not-found' | 'failed'>('idle')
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

  const topRef = useRef<HTMLDivElement | null>(null)
  /** A new search or sort shows its first photos. Refresh doesn't come this way, so it keeps your place. */
  const toTop = (): void => { for (let el = topRef.current?.parentElement; el; el = el.parentElement) if (el.scrollTop > 0) { el.scrollTop = 0; return } }

  const loadPage = async (pageNum: number, currentSort: SortOrder = sort, searchParams: PhotoSearchParams = activeSearchRef.current): Promise<void> => {
    const reqId = ++loadReqRef.current
    // Page 1 keeps whatever is on screen until the new results arrive (dimmed), so a search or
    // filter change never flashes to an empty skeleton.
    if (pageNum === 1) { setLoading(true) }
    else setLoadingMore(true)
    setError(null)
    setMoreFailed(false)
    setRefreshFailed(false)
    try {
      const result = await window.flickrAPI.getPhotos(pageNum, currentSort, searchParams)
      if (reqId !== loadReqRef.current) return
      setPhotos(prev => pageNum === 1 ? oncePerPhoto(result.photos) : oncePerPhoto(prev, result.photos))
      if (pageNum === 1) setSearchInfo({ fromLibrary: !!result.fromLibrary, libraryAt: result.libraryAt, checked: result.checked, capped: !!result.capped, needsRebuild: !!result.needsRebuild })
      if (pageNum === 1 && loadedOnceRef.current) toTop()
      setPage(result.page)
      setPages(result.pages)
      setTotal(result.total)
      onPhotosLoaded?.(pageNum === 1 ? oncePerPhoto(result.photos) : oncePerPhoto(photos, result.photos))
      onPageInfo?.(result.page, result.pages)
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Couldn\'t load photos.'
      if (reqId !== loadReqRef.current) return
      if (pageNum > 1) { setMoreFailed(true); return }   // only the first page replaces the grid with an error (#552)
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

  // Refresh (#748): the photos load again behind the ones on screen and take their place in one step, so the search, filters, sort, place and selection all
  // stay. As many as were showing, up to REFRESH_PAGES pages from Flickr; further down, the ones already here stay (a Refresh of a whole big photostream
  // would use up Flickr's hourly limit). Asked for while another screen is showing, or while photos are selected, it waits until they aren't.
  const [refreshing, setRefreshing] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const stale = useRef(false)
  const refresh = async (): Promise<void> => {
    if (loading || refreshing) return   // already loading: they're fresh
    if (error || photos.length === 0) { void loadPage(1); return }
    const reqId = ++loadReqRef.current   // a new search meanwhile makes this one's answer count for nothing
    const mine = (): boolean => reqId === loadReqRef.current
    const params = activeSearchRef.current, want = Math.min(page, REFRESH_PAGES), before = photos
    setRefreshing(true); setRefreshFailed(false); setLoadingMore(false); setMoreFailed(false)
    try {
      const first = await window.flickrAPI.getPhotos(1, sort, params)
      const rest: PhotoPage[] = []
      for (let n = 2; n <= Math.min(want, first.pages) && mine(); n += 4) {
        const few = Array.from({ length: Math.min(4, Math.min(want, first.pages) - n + 1) }, (_, i) => n + i)
        rest.push(...await Promise.all(few.map(p => window.flickrAPI.getPhotos(p, sort, params))))
      }
      if (!mine()) return
      const last = rest[rest.length - 1] ?? first
      const kept = page > want ? keptAfter(before, [first, ...rest].flatMap(r => r.photos), want * Math.max(1, first.photos.length)) : []
      const list = oncePerPhoto(first.photos, ...rest.map(r => r.photos), kept)
      const at = kept.length ? Math.min(page, last.pages) : last.page
      setPhotos(list); setPage(at); setPages(last.pages); setTotal(last.total)
      setSearchInfo({ fromLibrary: !!first.fromLibrary, libraryAt: first.libraryAt, checked: first.checked, capped: !!first.capped, needsRebuild: !!first.needsRebuild })
      onPhotosLoaded?.(list); onPageInfo?.(at, last.pages)
    } catch { if (mine()) setRefreshFailed(true) } finally { setRefreshing(false) }
  }
  useEffect(() => { onRefreshing?.(refreshing) }, [refreshing])
  useEffect(() => { onLoadingChange?.(loading) }, [loading])
  useEffect(() => { onFiltersChange?.({ media: mediaFilter, privacy: privacyFilter, downloaded: downloadFilter, license: licenseFilter }) }, [mediaFilter, privacyFilter, downloadFilter, licenseFilter])
  useEffect(() => { onSearchChange?.(activeSearch) }, [activeSearch])
  const lib = useLibraryUpdate()
  useEffect(() => { if (refreshSignal > 0 && !refreshing) stale.current = true }, [refreshSignal])   // ⌘R held down doesn't line up one after another
  useEffect(() => { if (lib.state === 'done' && searchInfo.fromLibrary) stale.current = true }, [lib.state])   // this search is answered from the library list, which has just changed
  useEffect(() => {
    if (!stale.current || holdRefresh || loading || refreshing) return
    stale.current = false
    void refresh()
  }, [refreshSignal, holdRefresh, lib.state, loading, refreshing])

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
    if (q) { params.query = q; params.operator = op; if (licenseFilter !== 'all') params.needLicense = true }
    if (tq) { params.tagQuery = tq; params.tagMode = tm }
    if (dmin || dmax) { params.dateField = df; if (dmin) params.dateMin = dmin; if (dmax) params.dateMax = dmax }
    return params
  }

  /** An empty ID box, back on the title search: Clear all, or a tag or date you came here with (#673). A lookup still going is forgotten. */
  const clearPhotoId = (): void => { idLookup.current++; setPhotoIdQuery(''); setPhotoIdStatus('idle'); setSearchMode('title') }

  const triggerSearch = (): void => {
    const next = buildSearchParams()
    if (sameSearchParams(next, activeSearchRef.current)) return
    applySearch(next)
  }

  // Searches can go to Flickr (a title search there reads up to 10 pages), so they run shortly after you stop typing
  // rather than on every keystroke. Enter runs the search immediately. Dropdowns and
  // buttons apply right away; this also covers custom dates once they're entered.
  useDebouncedEffect(triggerSearch, [searchQuery, searchOperator, tagQuery, tagMode, dateField, dateMode, dateCustomMin, dateCustomMax], DEBOUNCE.flickrSearch)

  // 'View photos' in the Tags tab: start over with just that tag search
  useEffect(() => {
    if (!tagSearchRequest || handledTagRequest?.current === tagSearchRequest.nonce) return
    if (handledTagRequest) handledTagRequest.current = tagSearchRequest.nonce
    const tq = tagSearchRequest.tags.join(', ')
    setMediaFilter('all'); setPrivacyFilter('all'); setDownloadFilter('all'); setLicenseFilter('all')
    setSearchQuery(''); clearPhotoId(); setDateMode('all'); setDateCustomMin(''); setDateCustomMax('')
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
    setSearchQuery(''); clearPhotoId(); setTagQuery(tq)
    // The dashboard's "every date" range (only privacy or photo or video narrows) is no date filter at all, so there is no date chip to read
    const everyDate = dateSearchRequest.from === ALL_TIME.from && dateSearchRequest.to === ALL_TIME.to
    const field = dateSearchRequest.dateField ?? 'taken'
    setDateField(field); setDateMode(everyDate ? 'all' : 'between'); setDateCustomMin(everyDate ? '' : dateSearchRequest.from); setDateCustomMax(everyDate ? '' : dateSearchRequest.to)
    applySearch({ query: '', tagQuery: tq, tagMode: 'all', dateField: field, ...(everyDate ? {} : { dateMin: dateSearchRequest.from, dateMax: dateSearchRequest.to }) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateSearchRequest?.nonce])

  // A title search read from the library list needs each photo's license once the License filter is on, so it's asked again then (3.37)
  useEffect(() => {
    const cur = activeSearchRef.current
    if (!cur.query || !!cur.needLicense === (licenseFilter !== 'all')) return
    const next = { ...cur }
    if (licenseFilter !== 'all') next.needLicense = true; else delete next.needLicense
    applySearch(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [licenseFilter])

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
    setSearchQuery(''); setTagQuery(''); clearPhotoId()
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
    } catch (err) {
      if (ask === idLookup.current) setPhotoIdStatus(isGoneFromFlickr(err) ? 'not-found' : 'failed')   // "Not on Flickr" only when Flickr says so (#673)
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
    return result   // a photo ID opens one photo and never narrows the list (#673)
  }, [photos, mediaFilter, privacyFilter, downloadFilter, licenseFilter, downloadRecords])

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
    if (filterActive && photos.length > 0 && page < pages && !loadingMore && !loading && !refreshing && !autoLoadError) {
      if (scanAllMode || autoLoadCountRef.current < 10) {
        autoLoadCountRef.current++
        const nextPage = page + 1
        const reqId = loadReqRef.current
        setLoadingMore(true)
        window.flickrAPI.getPhotos(nextPage, sort, activeSearchRef.current)
          .then(result => {
            if (reqId !== loadReqRef.current) return
            const updated = oncePerPhoto(photos, result.photos)
            setPhotos(updated); setPage(result.page); setPages(result.pages); setTotal(result.total)
            onPhotosLoaded?.(updated); onPageInfo?.(result.page, result.pages)
          })
          .catch(() => { if (reqId === loadReqRef.current) setAutoLoadError(true) })
          .finally(() => { if (reqId === loadReqRef.current) setLoadingMore(false) })
      } else {
        setAutoLoadCapped(true)
      }
    }
  }, [mediaFilter, privacyFilter, licenseFilter, photos.length, page, pages, loadingMore, loading, refreshing, sort, scanAllMode, autoLoadError])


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


  const hasServerSearch = !!(activeSearch.query || activeSearch.tagQuery || activeSearch.dateMin || activeSearch.dateMax)
  const hasClientFilter = mediaFilter !== 'all' || privacyFilter !== 'all' || downloadFilter !== 'all' || licenseFilter !== 'all'
  const hasAnyFilter = hasServerSearch || hasClientFilter
  const showCount = loading || photos.length > 0
  useEffect(() => { onFiltersActiveChange?.(hasAnyFilter) }, [hasAnyFilter, onFiltersActiveChange])
  useEffect(() => { onTagFilterChange?.((activeSearch.tagQuery ?? '').split(',').map(t => t.trim()).filter(Boolean)) }, [activeSearch.tagQuery, onTagFilterChange])
  const drawerBadgeCount =
    (privacyFilter !== 'all' ? 1 : 0) +
    ((activeSearch.dateMin || activeSearch.dateMax) ? 1 : 0) +
    (downloadFilter !== 'all' ? 1 : 0) +
    (licenseFilter !== 'all' ? 1 : 0)

  // Select all counts from the library list, and this row from Flickr's search. When the two differ, it says why (#622)
  const apart = selectMode && matches?.ok && !loading && !hasClientFilter && !searchInfo.fromLibrary && !searchInfo.capped ? total - matches.count : 0
  // Flickr's search can miss some, and an update doesn't change that, so ⌘R is offered only when the list is the one that's short
  const notInList = apart > 0 ? ` · Select all finds ${apart.toLocaleString()} fewer. Press ⌘R to update your library list` : apart < 0 ? ` · Select all includes ${(-apart).toLocaleString()} more from your library list` : ''
  const further = matches?.ok && hasClientFilter ? matches.count : 0   // filters look only at the photos loaded; Select all looks at the whole list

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
  const below = further > 0 ? furtherDown(further, !selectMode ? 'looking' : allPicked ? 'selected' : 'selecting', autoLoadCapped && page < pages, photos.length) : null
  if (photos.length === 0 && !hasServerSearch && !loading) return <EmptyState title="Your photostream is empty" body="Photos and videos you upload to Flickr will show up here." />

  return (
    <div style={styles.wrapper}>
      {libraryPeek}
      {idPeek && <PhotoPeek notMine={idPeekNotMine} photos={[idPeek]} start={0} sourceName={idPeekNotMine ? `${idPeekOwner ? `${idPeekOwner}’s` : 'Someone else’s'} photo (found by its ID)` : 'Photostream'} onClose={() => setIdPeek(null)} />}
      <style>{`@keyframes ff-pop { 0% { transform: scale(0.5); opacity: 0 } 65% { transform: scale(1.2) } 100% { transform: scale(1); opacity: 1 } } @keyframes ff-shimmer { 0%,100% { opacity: 0.55; } 50% { opacity: 1; } }`}</style>
        <div ref={topRef} style={styles.toolbarWrap}>

          {/* Two lines (3.37 UAT, layout C, Clara): Show (photos or videos, view, size, sort) and Find (search, tags, Filters above its drawer).
              The lines stay put as the window changes; only the Tags box grows or shrinks, dropping to a line of its own when narrow. */}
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
            <select style={styles.sortSelect} value={sort} aria-label="Sort" onChange={e => handleSortChange(e.target.value as SortOrder)}>
              <option value="date-posted-desc">Date uploaded (newest)</option>
              <option value="date-posted-asc">Date uploaded (oldest)</option>
              <option value="date-taken-desc">Date taken (newest)</option>
              <option value="date-taken-asc">Date taken (oldest)</option>
              <option value="interestingness-desc">Most interesting</option>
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
              {drawerBadgeCount > 0 && (   /* one rule everywhere: pink means open, the badge always counts the filters on (Clara, 3.37 UAT) */
                <span style={styles.drawerBadge}>{drawerBadgeCount}</span>
              )}
            </button>
            <TitleSearchBox
              op={(searchMode === 'id' ? 'id' : searchOperator) as SearchMenuValue}
              onOp={v => {
                if (v === 'id') { setSearchMode('id'); if (activeSearch.query) dismissSearchQuery() }
                else { setSearchMode('title'); setSearchOperator(v); setPhotoIdQuery(''); setPhotoIdStatus('idle') }
              }}
              withId
              inputRef={searchRef}
              value={searchMode === 'id' ? photoIdQuery : searchQuery}
              onChange={v => { if (searchMode === 'id') { setPhotoIdQuery(v); setPhotoIdStatus('idle') } else setSearchQuery(v) }}
              onSubmit={() => { if (searchMode === 'id') { if (photoIdQuery.trim()) void handlePhotoIdLookup(photoIdQuery) } else triggerSearch() }}   // Return does what Open does (#418)
              onClear={() => { if (searchMode === 'id') { setPhotoIdQuery(''); setPhotoIdStatus('idle') } else if (activeSearch.query) dismissSearchQuery(); else setSearchQuery('') }}
              trailing={searchMode === 'id' ? (
                <>
                  {photoIdQuery.trim() && photoIdStatus !== 'searching' && (
                    photoIdStatus === 'not-found'
                      ? <span style={styles.idStatusErr}>Not on Flickr</span>
                      : <button style={styles.idOpenDetailBtn} onClick={() => handlePhotoIdLookup(photoIdQuery)}>Open <Icon name="arrowRight" /></button>
                  )}
                  {photoIdStatus === 'searching' && <span style={styles.idStatus}>…</span>}
                </>
              ) : undefined}
            />
            <TagsSearchBox
              value={tagQuery} onChange={setTagQuery} onSubmit={triggerSearch}
              onClear={() => { if (activeSearch.tagQuery) dismissTagQuery(); else setTagQuery('') }}
              mode={tagMode} onMode={setTagMode}
            />
          </div>
          {refreshFailed && <div style={styles.idFailed} role="alert">Couldn’t refresh your photos. Check your internet connection, then press Refresh again.</div>}
          {photoIdStatus === 'failed' && <div style={styles.idFailed} role="alert">Couldn’t look up this photo ID. Check your internet connection, then press Open again.</div>}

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

          {/* ── Active filter chips, with the count at the right end (3.37 UAT, layout C). Tags aren't repeated here: they show in the Tags box ── */}
          {(hasAnyFilter || showCount) && (
            <div style={styles.chipRow}>
              {activeSearch.query && (
                <Chip label={searchChip(activeSearch.operator, activeSearch.query)} onDismiss={dismissSearchQuery} />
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
              {hasAnyFilter && <button style={styles.clearFiltersLink} onClick={clearAllFilters}>Clear all</button>}
              {/* Not shown over the "No photos match" message: "0 of 0 photos loaded" said nothing (3.37 UAT) */}
              {showCount && <span style={styles.countRight} role="status">
            {loading && photos.length > 0 ? 'Updating…' : hasClientFilter
              ? `${filteredPhotos.length.toLocaleString()} matching · ${photos.length.toLocaleString()} of ${countOf(total, 'photo')} scanned${page < pages ? (loadingMore ? '' : ' · Load more at the bottom') : ''}`
              : activeSearch.query
                ? searchCountLine(activeSearch, total, photos.length, searchInfo)
                : `${photos.length.toLocaleString()} of ${countOf(total, 'photo')} loaded${page < pages ? ' · Load more at the bottom' : ''}${sort === 'interestingness-desc' ? ' · Flickr ranks about 4,000 photos at most' : ''}`
            }{notInList}
              </span>}
            </div>
          )}
          {hasClientFilter && loadingMore && (
            <div style={styles.scanProgressBar}>
              <div style={{ ...styles.scanProgressFill, width: `${Math.min((page / pages) * 100, 99)}%` }} />
            </div>
          )}

        </div>

      {loading && photos.length === 0 && (
        <div style={{ ...styles.grid, gridTemplateColumns: GRID_COLUMNS['medium'], padding: '16px' }}>
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} style={{ ...styles.tile, background: 'var(--ff-border)', animation: `ff-shimmer 1.4s ease-in-out infinite`, animationDelay: `${(i % 6) * 0.08}s` }} />
          ))}
        </div>
      )}

      {filteredPhotos.length === 0 && photos.length > 0 && !loadingMore && !loading && (
        <EmptyState
          title={below?.title ?? 'No photos match these filters'}
          body={autoLoadError ? `Couldn't load more photos. Check your internet connection, then press Try again below. None of the ${countOf(photos.length, 'photo')} scanned so far match.` : below ? below.body
            : `None of the ${countOf(photos.length, 'photo')} scanned so far match. Remove a filter${autoLoadCapped && page < pages ? ', or press Scan next 1,000.' : '.'}`}
        >
          {autoLoadCapped && page < pages && (
            <>
              <button style={styles.keepSearchingBtn} onClick={() => { autoLoadCountRef.current = 0; setAutoLoadCapped(false) }}>
                Scan next 1,000
              </button>
              <button style={styles.keepSearchingBtn} onClick={() => { autoLoadCountRef.current = 0; setAutoLoadCapped(false); setScanAllMode(true) }}>
                {(() => { const mins = Math.ceil((pages - page) / 60); return mins <= 1 ? 'Scan the rest (under a minute)' : `Scan the rest (about ${mins} minutes)` })()}
              </button>
            </>
          )}
          <button style={styles.clearFiltersBtn} onClick={clearAllFilters}>Clear all filters</button>
        </EmptyState>
      )}

      {photos.length === 0 && hasServerSearch && !loading && (
        libraryHas && libraryHas.n > 0 && libraryHas.query === activeSearch.tagQuery ? (
          <EmptyState title="Flickr's search found no photos with this tag" body={`Your library list has ${countOf(libraryHas.n, 'photo')} with it. Flickr's search can miss tags with accents or unusual characters.`}>
            <button style={styles.keepSearchingBtn} onClick={() => { const { groups, mode } = librarySearch(activeSearch); showFromLibrary(groups, mode, `Tags: ${activeSearch.tagQuery ?? ''}`, () => undefined) }}>Show the {countOf(libraryHas.n, 'photo')}</button>
            <button style={styles.clearFiltersBtn} onClick={clearAllFilters}>Clear all filters</button>
          </EmptyState>
        ) : (
          <EmptyState {...searchEmptyText(activeSearch, searchInfo)}>
            <button style={styles.clearFiltersBtn} onClick={clearAllFilters}>Clear all filters</button>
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
        <LoadMoreRow
          failed={moreFailed || autoLoadError} loading={loadingMore || refreshing} left={total - photos.length}
          onLoad={() => { if (autoLoadError) setAutoLoadError(false); else loadPage(page + 1) }}   // a stopped scan picks up where it stopped (H2)
        />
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
  idFailed: { padding: '4px 16px 0', fontSize: '12px', color: 'var(--ff-error-ink)' },   // under the search row, in full: beside Open there's no room for it
  errorText: { color: 'var(--ff-error-ink)', fontSize: '14px', margin: 0 },
  retryButton: { ...primaryBtn },
  loadMoreRow: { display: 'flex', justifyContent: 'center', padding: '24px 16px' },
  loadMoreButton: { backgroundColor: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '8px 24px', fontSize: '14px', color: 'var(--ff-text)', cursor: 'pointer' },
  disabled: { opacity: 0.6, cursor: 'not-allowed' },
  keepSearchingBtn: { ...quietBtn, padding: '6px 16px' },
  scanProgressBar: { height: '3px', background: 'var(--ff-border)', borderRadius: '4px', overflow: 'hidden', margin: '4px 0 2px' },
  scanProgressFill: { height: '100%', background: 'var(--ff-blue)', borderRadius: '4px', transition: 'width 0.4s ease' },
}
