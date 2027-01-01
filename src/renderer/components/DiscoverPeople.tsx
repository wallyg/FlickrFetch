import { localDay } from '../../shared/localDay'
import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react'
import { tabMark, linkBtn, quietBtn, primaryBtn, chipLabel, headingScreen, selectedOn } from '../ui/kit'
import Icon from '../ui/Icon'
import { plainError } from '../ui/errorDetails'
import { allPages } from '../../shared/pages'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { DEBOUNCE, useDebouncedEffect } from '../ui/useDebounce'
import type { FlickrPhoto, FlickrAlbum, FlickrCollection, DiscoverUser, DiscoverContact, PhotoSearchParams, SearchOperator, DateRangeField, TagMode, FollowerPerson, TagListQuery, TagTextOperator } from '../../shared/types'
import { FOLLOWERS_ON } from '../../shared/flickrRules'
import { countOf } from '../../shared/counts'
import { foldAccents } from '../../shared/tags'
import PhotoDetail from './PhotoDetail'
import { AttributionNotice, DiscoverTile, DiscoverSelectBar } from './DiscoverExplore'
import SmartDownloadButton from './SmartDownloadButton'
import { GridIcon, ListIcon, JustifiedIcon, ChevronLeftIcon, sharedStyles as ss, NameSearch, TilePrivacyBadge, type NameOp, type MediaFilter, type GridSize, type AlbumViewMode, type PhotoViewMode, type DownloadFilter, type LicenseFilter, type DateMode, getPresetDates, formatDateChip, Chip, PhotoListRow, DownloadFilterSelect, LicenseFilterSelect, matchesLicenseFilter, sameSearchParams, loadAlbumViewMode, saveAlbumViewMode, loadPhotoViewMode, savePhotoViewMode, loadRowHeight, saveRowHeight, computeJustifiedRows } from './PhotoGridShared'
import EmptyState from './EmptyState'
import { TitleSearchBox, TagsSearchBox, LoadMoreRow, oncePerPhoto, type SearchMenuValue } from './PhotoGridShared'
import { searchChip, searchEmptyText, searchCountLine, titleMatcher, type SearchAnswer } from '../../shared/titleSearch'
import WaveHeader, { DISCOVER_GUTTER } from './WaveHeader'
import DateInput from '../ui/DateInput'
import { OPERATOR_LABELS, TAG_SORTS, tagMatches } from './tagListShared'
import { tagsAsText } from '../../shared/tagText'
import KeptPane, { useKeptPeople, PeopleYouKeep } from './KeptTabs'
import type { TheirDrill } from './PhotoPeek'

const ALBUM_COLUMNS: Record<GridSize, string> = {
  small: 'repeat(auto-fill, minmax(130px, 1fr))',
  medium: 'repeat(auto-fill, minmax(180px, 1fr))',
  large: 'repeat(auto-fill, minmax(240px, 1fr))',
}

type PeopleView = 'home' | 'user-photos' | 'user-albums' | 'album-photos' | 'photo-detail'
type UserTab = 'photos' | 'albums' | 'collections' | 'tags' | 'onthisday' | 'timeline'   // the last two: someone's kept photos (3.32 UAT)
// The count tiles above the faces (#302, #447): each one chooses what the grid below shows
type FollowTile = 'following' | 'back' | 'notBack' | 'fans'
const TILE_HEADINGS: Record<FollowTile, string> = { following: 'People you follow', back: 'Follow you back', notBack: "Don't follow you back", fans: "You don't follow back" }
// For a search: "4 people you don't follow back match “mar”" (Paige, 3.31 fix pass)
const TILE_ONE: Record<FollowTile, string> = { following: 'person you follow', back: 'person who follows you back', notBack: "person who doesn't follow you back", fans: "person you don't follow back" }
const TILE_MANY: Record<FollowTile, string> = { following: 'people you follow', back: 'people who follow you back', notBack: "people who don't follow you back", fans: "people you don't follow back" }
/** The same name search as My Flickr's Albums and Collections (#533). */
const nameMatches = (name: string | undefined, q: string, op: NameOp): boolean => {
  const w = q.trim().toLowerCase()
  if (!w) return true
  const t = (name ?? '').toLowerCase()   // an album or collection can come back with no title
  return op === 'starts' ? t.startsWith(w) : op === 'ends' ? t.endsWith(w) : op === 'exact' ? t === w : t.includes(w)
}
/** The letter a tag files under on the letter strip: a to z (accents folded), # for digits, Other for the rest. */
const letterOf = (tag: string): string => { const c = foldAccents((tag ?? '').trim().charAt(0)).toLowerCase(); return /[a-z]/.test(c) ? c : /\d/.test(c) ? '#' : 'other' }
const FANS_STEP = 50   // the newest 50 followers you don't follow, then 50 more with Show more (owner's choice, 13 Dec)
const agoLabel = (at: number | null, now: number): string => {
  if (at === null) return ''
  const min = Math.round((now - at) / 60000)
  return min < 1 ? 'Updated just now' : min < 60 ? `Updated ${countOf(min, 'minute')} ago` : `Updated ${countOf(Math.round(min / 60), 'hour')} ago`
}

export default function DiscoverPeople({ isActive, findActive = true }: { isActive: boolean; findActive?: boolean }): React.JSX.Element {
  const findRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(findActive, findRef)   // Cmd+F goes to the contacts box on the People list
  const albumFindRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(findActive, albumFindRef)   // ...and to the title search inside a person's album (the box exists only while that album is open)
  const photoFindRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(findActive, photoFindRef)   // ...and to the search box on their Photos tab (Clara G4, 3.37)
  const [view, setView] = useState<PeopleView>('home')
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [foundUser, setFoundUser] = useState<DiscoverUser | null>(null)
  const [contacts, setContacts] = useState<DiscoverContact[]>([])
  const [contactsLoading, setContactsLoading] = useState(true)
  const [userTab, setUserTab] = useState<UserTab>('photos')
  // Someone's kept photos (#414): their On This Day and Timeline tabs stay drawn once opened, so switching tabs keeps your place (Clara, 3.32 UAT)
  const keptPeople = useKeptPeople()
  const [keptSeen, setKeptSeen] = useState<{ nsid: string; onthisday: boolean; timeline: boolean }>({ nsid: '', onthisday: false, timeline: false })
  const [otdJump, setOtdJump] = useState<{ month: number; day: number; year?: number; nonce: number } | null>(null)
  useEffect(() => {
    const who = foundUser?.nsid ?? ''
    setKeptSeen(cur => {
      const base = cur.nsid === who ? cur : { nsid: who, onthisday: false, timeline: false }
      return userTab === 'onthisday' || userTab === 'timeline' ? { ...base, [userTab]: true } : base
    })
  }, [userTab, foundUser?.nsid]) // eslint-disable-line react-hooks/exhaustive-deps
  // Someone's tags (#413): their tags with counts, a box to filter the list, and the way back to it from their photos
  const [userTags, setUserTags] = useState<{ tag: string; count: number }[] | null>(null)
  const [tagsLoading, setTagsLoading] = useState(false)
  const [tagsError, setTagsError] = useState<string | null>(null)
  const [tagsFilter, setTagsFilter] = useState('')
  const [fromTags, setFromTags] = useState(false)
  const [tagsSort, setTagsSort] = useState<NonNullable<TagListQuery['sort']>>('count')   // the same sorts and words as My Flickr's Tags, starting with Most photos first (Clara, 3.31 UAT)
  const [tagsOp, setTagsOp] = useState<TagTextOperator>('contains')
  const [tagsCopied, setTagsCopied] = useState<string | null>(null)   // the note after Copy all: copied, or couldn't
  const tagsCopiedTimer = useRef<number | undefined>(undefined)
  const [tagsLetter, setTagsLetter] = useState<string | null>(null)
  const [albumsQuery, setAlbumsQuery] = useState('')
  const [albumsOp, setAlbumsOp] = useState<NameOp>('contains')
  const [collQuery, setCollQuery] = useState('')
  const [collOp, setCollOp] = useState<NameOp>('contains')

  // Photos state
  const [userPhotos, setUserPhotos] = useState<FlickrPhoto[]>([])
  const [photosPage, setPhotosPage] = useState(1)
  const [photosPages, setPhotosPages] = useState(1)
  const [photosLoading, setPhotosLoading] = useState(false)
  const [photosLoadingMore, setPhotosLoadingMore] = useState(false)
  const [photosError, setPhotosError] = useState<string | null>(null)

  // Albums state
  const [userAlbums, setUserAlbums] = useState<FlickrAlbum[]>([])
  const [albumsLoading, setAlbumsLoading] = useState(false)
  const [albumsError, setAlbumsError] = useState<string | null>(null)
  const [activeAlbum, setActiveAlbum] = useState<FlickrAlbum | null>(null)

  // Album photos state
  const [albumPhotos, setAlbumPhotos] = useState<FlickrPhoto[]>([])
  const [albumPhotosPage, setAlbumPhotosPage] = useState(1)
  const [albumPhotosPages, setAlbumPhotosPages] = useState(1)
  const [albumPhotosLoading, setAlbumPhotosLoading] = useState(false)
  const [albumPhotosLoadingMore, setAlbumPhotosLoadingMore] = useState(false)
  const [albumPhotosError, setAlbumPhotosError] = useState<string | null>(null)

  // Detail view
  const [detailIndex, setDetailIndex] = useState<number | null>(null)

  // Collections state
  const [userCollections, setUserCollections] = useState<FlickrCollection[]>([])
  const [collectionsLoading, setCollectionsLoading] = useState(false)
  const [collectionsError, setCollectionsError] = useState<string | null>(null)
  const [collectionsLoaded, setCollectionsLoaded] = useState(false)
  const [activeDiscoverCollection, setActiveDiscoverCollection] = useState<FlickrCollection | null>(null)
  const [collectionNavStack, setCollectionNavStack] = useState<FlickrCollection[]>([])

  // Multi-select for user photos
  const [userSelectMode, setUserSelectMode] = useState(false)
  const [userSelectedIds, setUserSelectedIds] = useState<Set<string>>(new Set())
  const [userDownloading, setUserDownloading] = useState(false)

  // Multi-select for album photos
  const [albumSelectMode, setAlbumSelectMode] = useState(false)
  const [albumSelectedIds, setAlbumSelectedIds] = useState<Set<string>>(new Set())
  const [albumDownloading, setAlbumDownloading] = useState(false)

  // Toolbar state (user photos view)
  const [userPhotosViewMode, setUserPhotosViewMode] = useState<PhotoViewMode>(loadPhotoViewMode)
  const [userDownloadFilter, setUserDownloadFilter] = useState<DownloadFilter>('all')
  const [userLicenseFilter, setUserLicenseFilter] = useState<LicenseFilter>('all')
  const [userDownloadRecords, setUserDownloadRecords] = useState<Record<string, true>>({})
  const [sort, setSort] = useState('date-posted-desc')
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all')
  const [searchOperator, setSearchOperator] = useState<string>('contains')
  const [photoSearchInput, setPhotoSearchInput] = useState('')
  const [tagInput, setTagInput] = useState('')
  const [tagMode, setTagMode] = useState<TagMode>('any')
  const [dateField, setDateField] = useState<DateRangeField>('taken')
  const [dateMode, setDateMode] = useState<DateMode>('all')
  const [dateCustomMin, setDateCustomMin] = useState('')
  const [dateCustomMax, setDateCustomMax] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [activeSearch, setActiveSearch] = useState<PhotoSearchParams>({})
  const [moreFailed, setMoreFailed] = useState(false)   // a later page of their photos wouldn't load (#552, Clara H3)
  const [searchAnswer, setSearchAnswer] = useState<SearchAnswer>({})   // how far a title search got through Flickr's results (3.37)

  // Toolbar state (albums tab)
  const [albumsViewMode, setAlbumsViewMode] = useState<AlbumViewMode>(loadAlbumViewMode)

  // Toolbar state (album photos view)
  const [albumPhotosViewMode, setAlbumPhotosViewMode] = useState<PhotoViewMode>(loadPhotoViewMode)
  const [albumPhotosDownloadFilter, setAlbumPhotosDownloadFilter] = useState<DownloadFilter>('all')
  const [albumPhotosLicenseFilter, setAlbumPhotosLicenseFilter] = useState<LicenseFilter>('all')
  const [albumPhotosDownloadRecords, setAlbumPhotosDownloadRecords] = useState<Record<string, true>>({})
  const [albumPhotosMediaFilter, setAlbumPhotosMediaFilter] = useState<MediaFilter>('all')
  const [albumPhotosSearchInput, setAlbumPhotosSearchInput] = useState('')
  const [albumPhotosSearchOperator, setAlbumPhotosSearchOperator] = useState('contains')
  const [albumPhotosSort, setAlbumPhotosSort] = useState('default')
  const [albumPhotosDrawerOpen, setAlbumPhotosDrawerOpen] = useState(false)
  const [albumPhotosDateField, setAlbumPhotosDateField] = useState<DateRangeField>('taken')
  const [albumPhotosDateMin, setAlbumPhotosDateMin] = useState('')
  const [albumPhotosDateMax, setAlbumPhotosDateMax] = useState('')
  const [albumPhotosActiveDateMin, setAlbumPhotosActiveDateMin] = useState('')
  const [albumPhotosActiveDateMax, setAlbumPhotosActiveDateMax] = useState('')
  const [albumPhotosActiveDateField, setAlbumPhotosActiveDateField] = useState<DateRangeField>('taken')

  const [rowHeight, setRowHeight] = useState<number>(loadRowHeight)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [userPhotosContainerWidth, setUserPhotosContainerWidth] = useState(0)
  const [albumPhotosContainerWidth, setAlbumPhotosContainerWidth] = useState(0)
  const userPhotosGridRef = useRef<HTMLDivElement>(null)
  const albumPhotosGridRef = useRef<HTMLDivElement>(null)

  const loadedContactsRef = useRef(false)
  const pagingRef = useRef(false)   // a "load the next page" from the photo detail is running

  const [contactsFailed, setContactsFailed] = useState(false)
  const [contactsTry, setContactsTry] = useState(0)   // goes up on Try again or Refresh, so the lists are asked for again
  // Who follows you (#447), from Flickr's followers page: null while counting. Not ok (signed out of flickr.com, or the page changed): the
  // follower tiles are left out rather than showing 0 or a guess. While FOLLOWERS_ON is off (#632) it is 'off' from the start, and nothing is asked.
  const [mutual, setMutual] = useState<{ ok: true; ids: Set<string>; oneWay: number; at: number } | { ok: false; reason: 'signedOut' | 'unreadable' | 'off' } | null>(FOLLOWERS_ON ? null : { ok: false, reason: 'off' })
  const [fans, setFans] = useState<{ people: FollowerPerson[]; page: number; pages: number; loading: boolean; failed: boolean }>({ people: [], page: 0, pages: 1, loading: false, failed: false })
  const [fansShown, setFansShown] = useState(FANS_STEP)
  const followLoad = useRef(0)   // goes up on each load, Refresh and web sign-out: an answer from an older one is thrown away (code review, 3.31)
  const [tile, setTile] = useState<FollowTile>('following')
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setClock(Date.now()), 60000); return () => clearInterval(t) }, [])
  useEffect(() => {
    if (!isActive || loadedContactsRef.current) return
    loadedContactsRef.current = true
    const load = ++followLoad.current
    setContactsLoading(true); setContactsFailed(false); if (FOLLOWERS_ON) setMutual(null)
    setFans({ people: [], page: 0, pages: 1, loading: false, failed: false }); setFansShown(FANS_STEP)
    window.flickrAPI.discoverGetContacts()
      .then(c => { setContacts(c); setContactsLoading(false); setUpdatedAt(Date.now()) })
      .catch(() => { loadedContactsRef.current = false; setContactsLoading(false); setContactsFailed(true) })   // a failed load can be tried again
    if (!FOLLOWERS_ON) return
    window.flickrAPI.discoverFollowersMutual()   // the counts fill in when they arrive; the faces never wait for them
      .then(r => { if (load === followLoad.current) setMutual(r.ok ? { ok: true, ids: new Set(r.people.map(p => p.nsid)), oneWay: r.counts.oneWay, at: Date.now() } : { ok: false, reason: r.reason }) })
      .catch(() => { if (load === followLoad.current) setMutual({ ok: false, reason: 'unreadable' }) })
  }, [isActive, contactsTry])
  const refreshLists = (): void => { loadedContactsRef.current = false; setContactsTry(n => n + 1) }
  // Signing out of flickr.com drops the follower lists read with it (#534, from the 3.31 security review)
  useEffect(() => window.flickrAPI.onFlickrWebSignedOut(() => {
    if (!FOLLOWERS_ON) return
    followLoad.current++
    setMutual({ ok: false, reason: 'signedOut' }); setFans({ people: [], page: 0, pages: 1, loading: false, failed: false }); setTile('following')
  }), [])
  // The newest followers you don't follow, read only when that tile is chosen, a page of 15 at a time until there are enough to show
  useEffect(() => {
    if (tile !== 'fans' || !mutual?.ok || fans.loading || fans.failed) return
    if (fans.people.length >= fansShown || fans.page >= fans.pages) return
    setFans(f => ({ ...f, loading: true }))
    const load = followLoad.current
    void window.flickrAPI.discoverFollowers('one-way', fans.page + 1).then(r => {
      if (load !== followLoad.current) return
      setFans(f => (r.ok ? { people: [...f.people, ...r.people.filter(p => !f.people.some(q => q.nsid === p.nsid))], page: r.page, pages: r.pages, loading: false, failed: false } : { ...f, loading: false, failed: true }))
    }).catch(() => { if (load === followLoad.current) setFans(f => ({ ...f, loading: false, failed: true })) })
  }, [tile, mutual, fans, fansShown])

  const followingIds = useMemo(() => new Set(contacts.map(c => c.nsid)), [contacts])
  const backList = mutual?.ok ? contacts.filter(c => mutual.ids.has(c.nsid)) : []
  const notBackList = mutual?.ok ? contacts.filter(c => !mutual.ids.has(c.nsid)) : []
  const counting = contactsLoading || mutual === null   // the tiles still say Counting…, so the line beside them does too (3.31 walk)
  const fansAsContacts: DiscoverContact[] = fans.people.slice(0, fansShown).map(p => ({ nsid: p.nsid, username: p.username, realname: p.realname, avatarUrl: p.avatarUrl || 'https://www.flickr.com/images/buddyicon.gif' }))
  const shownTile: FollowTile = mutual?.ok ? tile : 'following'
  const tileList = shownTile === 'back' ? backList : shownTile === 'notBack' ? notBackList : shownTile === 'fans' ? fansAsContacts : contacts
  const tileTotal = shownTile === 'fans' && mutual?.ok ? mutual.oneWay : tileList.length

  // The search box filters whichever list is showing
  const filteredContacts = searchQuery.trim()
    ? tileList.filter(c =>
        c.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (c.realname ?? '').toLowerCase().includes(searchQuery.toLowerCase())
      )
    : tileList

  const handleSearch = useCallback(async (e?: React.FormEvent): Promise<void> => {
    if (e) e.preventDefault()
    const q = searchQuery.trim()
    if (!q) return
    setSearching(true)
    setSearchError(null)
    setFoundUser(null)
    try {
      const user = await window.flickrAPI.discoverFindUser(q)
      setFoundUser(user)
      await openUser(user)
    } catch (err) {
      setSearchError(plainError(err, 'No one on Flickr has that username. Check the spelling and try again.'))
      setSearching(false)
    }
  }, [searchQuery]) // eslint-disable-line react-hooks/exhaustive-deps

  // Numbered so a slow earlier search can't overwrite the results of a newer one.
  const searchReqRef = useRef(0)

  const openUser = useCallback(async (user: DiscoverUser): Promise<void> => {
    setFoundUser(user)
    setView('user-photos')
    setUserTab('photos')
    setUserTags(null); setTagsError(null); setTagsLoading(false); setTagsFilter(''); setFromTags(false); setTagsLetter(null); setTagsSort('count')
    setAlbumsQuery(''); setCollQuery('')
    setAlbumsError(null); setAlbumsLoading(false)   // nothing carries over from the last person's albums (fresh-eyes check of the review fixes, 3.31)
    // Someone clicked from the list comes without a photo count: ask for it, so the count shows every time (#302)
    if (user.photoCount == null) {
      void window.flickrAPI.discoverFindUser(user.nsid).then(full => setFoundUser(cur => (cur && cur.nsid === user.nsid ? { ...cur, photoCount: full.photoCount } : cur))).catch(() => undefined)
    }
    setUserPhotos([])
    setUserAlbums([])
    setUserCollections([])
    setCollectionsLoading(false)
    setCollectionsError(null)
    setCollectionsLoaded(false)
    setActiveDiscoverCollection(null)
    setCollectionNavStack([])
    setPhotosPage(1)
    setPhotosPages(1)
    setPhotosError(null)
    setAlbumPhotos([])
    setActiveAlbum(null)
    setDetailIndex(null)
    setPhotosLoading(true)
    setSearching(false)
    setUserSelectMode(false)
    setUserSelectedIds(new Set())
    // Reset toolbar state for new user
    setSort('date-posted-desc')
    setMediaFilter('all')
    setUserDownloadFilter('all')
    setUserLicenseFilter('all')
    setUserDownloadRecords({})
    setSearchOperator('contains')
    setPhotoSearchInput('')
    setTagInput('')
    setTagMode('any')
    setDateField('taken')
    setDateMode('all')
    setDateCustomMin('')
    setDateCustomMax('')
    setDrawerOpen(false)
    setActiveSearch({})
    // Invalidates any search still in flight for the previous person
    const reqId = ++searchReqRef.current
    try {
      const result = await window.flickrAPI.discoverGetPublicPhotos(user.nsid, 1, 'date-posted-desc', {})
      if (reqId !== searchReqRef.current) return
      setUserPhotos(oncePerPhoto(result.photos))
      setPhotosPage(result.page)
      setPhotosPages(result.pages)
    } catch (e) {
      if (reqId !== searchReqRef.current) return
      setPhotosError(plainError(e, `Couldn't load ${user.realname || user.username}'s photos. Check your internet connection, then click Try again.`))
    } finally {
      if (reqId === searchReqRef.current) setPhotosLoading(false)
    }
  }, [])

  const openContact = useCallback((contact: DiscoverContact): void => {
    const user: DiscoverUser = {
      nsid: contact.nsid,
      username: contact.username,
      realname: contact.realname,
      avatarUrl: contact.avatarUrl,
    }
    openUser(user)
  }, [openUser])

  const applySearch = useCallback(async (newSort?: string, newSearch?: PhotoSearchParams): Promise<void> => {
    if (!foundUser) return
    const reqId = ++searchReqRef.current
    const effectiveSort = newSort !== undefined ? newSort : sort
    const effectiveSearch = newSearch !== undefined ? newSearch : activeSearch
    if (newSort !== undefined) setSort(newSort)
    if (newSearch !== undefined) setActiveSearch(newSearch)
    setPhotosLoading(true)
    setPhotosPage(1)
    setPhotosPages(1)
    setPhotosError(null)
    try {
      const result = await window.flickrAPI.discoverGetPublicPhotos(foundUser.nsid, 1, effectiveSort, effectiveSearch)
      if (reqId !== searchReqRef.current) return
      setUserPhotos(oncePerPhoto(result.photos))
      setSearchAnswer({ checked: result.checked, capped: result.capped })
      setPhotosPage(result.page)
      setPhotosPages(result.pages)
    } catch (e) {
      if (reqId !== searchReqRef.current) return
      // Don't leave the previous (unfiltered) photos on screen looking like the search result
      setUserPhotos([])
      setPhotosError(plainError(e, `Couldn't load ${foundUser.realname || foundUser.username}'s photos. Check your internet connection, then click Try again.`))
    } finally {
      if (reqId === searchReqRef.current) setPhotosLoading(false)
    }
  }, [foundUser, sort, activeSearch])

  const loadMorePhotos = useCallback(async (): Promise<void> => {
    if (!foundUser || photosLoadingMore || photosPage >= photosPages) return
    setPhotosLoadingMore(true)
    const reqId = searchReqRef.current
    try {
      setMoreFailed(false)
      const result = await window.flickrAPI.discoverGetPublicPhotos(foundUser.nsid, photosPage + 1, sort, activeSearch)
      if (reqId !== searchReqRef.current) return
      setUserPhotos(prev => oncePerPhoto(prev, result.photos))
      setPhotosPage(result.page)
    } catch (e) {
      // Said at the bottom of the grid, and passed on so the photo viewer stays on the last photo instead of stepping past the end
      if (reqId === searchReqRef.current) setMoreFailed(true)
      throw e
    }
    finally { setPhotosLoadingMore(false) }
  }, [foundUser, photosLoadingMore, photosPage, photosPages, sort, activeSearch])

  const foundUserRef = useRef(foundUser); foundUserRef.current = foundUser   // who is on screen now, for answers that arrive late
  const loadAlbums = useCallback(async (): Promise<void> => {
    if (!foundUser || albumsLoading) return
    const nsid = foundUser.nsid
    const still = (): boolean => foundUserRef.current?.nsid === nsid   // an answer for someone you have since left is thrown away
    setAlbumsLoading(true)
    setAlbumsError(null)
    try {
      // Every page of albums (Flickr gives 50 at a time), not only the first
      const albums = await allPages(async page => { const r = await window.flickrAPI.discoverGetUserAlbums(nsid, page); return { items: r.albums, pages: r.pages } })
      if (still()) setUserAlbums(albums)
    } catch (e) {
      if (still()) setAlbumsError(plainError(e, 'Couldn\'t load the albums. Check your internet connection, then click Try again.'))
    } finally {
      if (still()) setAlbumsLoading(false)
    }
  }, [foundUser, albumsLoading])

  const loadTags = useCallback(async (): Promise<void> => {
    if (!foundUser || userTags !== null || tagsLoading) return
    const nsid = foundUser.nsid
    setTagsLoading(true); setTagsError(null)
    try {
      const tags = await window.flickrAPI.discoverUserTags(nsid)
      setFoundUser(cur => { if (cur && cur.nsid === nsid) setUserTags(tags); return cur })
    } catch (e) {
      setTagsError(plainError(e, "Couldn't load the tags. Check your internet connection, then click Try again."))
    } finally { setTagsLoading(false) }
  }, [foundUser, userTags, tagsLoading])

  const loadCollections = useCallback(async (): Promise<void> => {
    if (!foundUser || collectionsLoading || collectionsLoaded) return
    const nsid = foundUser.nsid
    const still = (): boolean => foundUserRef.current?.nsid === nsid
    setCollectionsLoading(true)
    setCollectionsError(null)
    try {
      const result = await window.flickrAPI.discoverGetCollectionTree(nsid)
      if (!still()) return
      setUserCollections(result)
      setCollectionsLoaded(true)
    } catch (e) {
      if (still()) setCollectionsError(plainError(e, 'Couldn\'t load the collections. Check your internet connection, then click Try again.'))
    } finally {
      if (still()) setCollectionsLoading(false)
    }
  }, [foundUser, collectionsLoading, collectionsLoaded])

  // Whichever tab is showing loads itself, however you got there. The tab row inside one of their albums switched tabs without loading,
  // so Collections came up blank (3.31 UAT).
  useEffect(() => {
    if (!foundUser) return
    if (userTab === 'albums' && userAlbums.length === 0 && !albumsError) void loadAlbums()
    else if (userTab === 'collections' && !collectionsError) void loadCollections()
    else if (userTab === 'tags' && !tagsError) void loadTags()
  }, [userTab, foundUser]) // eslint-disable-line react-hooks/exhaustive-deps

  const albumReqRef = useRef(0)
  const openAlbum = useCallback(async (album: FlickrAlbum): Promise<void> => {
    const req = ++albumReqRef.current   // an answer for an album you have since left is thrown away
    setActiveAlbum(album)
    setView('album-photos')
    setAlbumPhotos([])
    setAlbumPhotosPage(1)
    setAlbumPhotosPages(1)
    setAlbumPhotosError(null)
    setDetailIndex(null)
    setAlbumSelectMode(false)
    setAlbumSelectedIds(new Set())
    setAlbumPhotosMediaFilter('all')
    setAlbumPhotosDownloadFilter('all')
    setAlbumPhotosLicenseFilter('all')
    setAlbumPhotosDownloadRecords({})
    setAlbumPhotosSearchInput('')
    setAlbumPhotosSearchOperator('contains')
    setAlbumPhotosSort('default')
    setAlbumPhotosDrawerOpen(false)
    setAlbumPhotosDateField('taken')
    setAlbumPhotosDateMin('')
    setAlbumPhotosDateMax('')
    setAlbumPhotosActiveDateMin('')
    setAlbumPhotosActiveDateMax('')
    setAlbumPhotosActiveDateField('taken')
    setAlbumPhotosLoading(true)
    try {
      const albumResult = await window.flickrAPI.discoverGetAlbumPhotos(foundUser!.nsid, album.id, 1)
      if (req !== albumReqRef.current) return
      setAlbumPhotos(oncePerPhoto(albumResult.photos))
      setAlbumPhotosPage(albumResult.page)
      setAlbumPhotosPages(albumResult.pages)
      // An album opened from a collection arrives with no count (#544): take Flickr's total once the first page is in
      if (album.photoCount + album.videoCount === 0 && typeof albumResult.total === 'number' && albumResult.total > 0) setActiveAlbum(cur => (cur && cur.id === album.id ? { ...cur, photoCount: albumResult.total as number } : cur))
    } catch (e) {
      if (req !== albumReqRef.current) return
      setAlbumPhotosError(plainError(e, 'Couldn\'t load the album. Check your internet connection, then click Try again.'))
    } finally {
      if (req === albumReqRef.current) setAlbumPhotosLoading(false)
    }
  }, [foundUser])

  const loadMoreAlbumPhotos = useCallback(async (): Promise<void> => {
    if (!activeAlbum || albumPhotosLoadingMore || albumPhotosPage >= albumPhotosPages) return
    setAlbumPhotosLoadingMore(true)
    const req = albumReqRef.current
    try {
      const result = await window.flickrAPI.discoverGetAlbumPhotos(foundUser!.nsid, activeAlbum.id, albumPhotosPage + 1)
      if (req !== albumReqRef.current) return
      setAlbumPhotos(prev => oncePerPhoto(prev, result.photos))
      setAlbumPhotosPage(result.page)
    } finally { setAlbumPhotosLoadingMore(false) }   // a failure is passed on, so the photo viewer stays on the last photo (Clara H3)
  }, [foundUser, activeAlbum, albumPhotosLoadingMore, albumPhotosPage, albumPhotosPages])

  const toggleUserSelect = (id: string): void => {
    setUserSelectedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  }
  const toggleAlbumSelect = (id: string): void => {
    setAlbumSelectedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  }

  const handleUserDownloadSelected = async (): Promise<void> => {
    if (!foundUser) return
    const selected = filteredPhotos.filter(p => userSelectedIds.has(p.id)).map(p => ({ id: p.id, title: p.title }))
    if (!selected.length) return
    setUserDownloading(true)
    try {
      await window.flickrAPI.startDiscoverSelectedBatch(selected, `Selected from ${foundUser.realname || foundUser.username}`, ['Users', foundUser.username])
    } finally {
      setUserDownloading(false)
      setUserSelectMode(false)
      setUserSelectedIds(new Set())
    }
  }

  const handleAlbumDownloadSelected = async (): Promise<void> => {
    if (!foundUser || !activeAlbum) return
    const selected = albumPhotos.filter(p => albumSelectedIds.has(p.id)).map(p => ({ id: p.id, title: p.title }))
    if (!selected.length) return
    setAlbumDownloading(true)
    try {
      await window.flickrAPI.startDiscoverSelectedBatch(selected, `Selected from ${activeAlbum.title}`, ['Users', foundUser.username, activeAlbum.title])
    } finally {
      setAlbumDownloading(false)
      setAlbumSelectMode(false)
      setAlbumSelectedIds(new Set())
    }
  }

  // Builds the Flickr search from everything the user has typed or picked.
  const buildPeopleSearch = (): PhotoSearchParams => {
    const next: PhotoSearchParams = {}
    const q = photoSearchInput.trim()
    if (q && searchOperator !== 'photo-id') {
      next.query = q
      next.operator = searchOperator as SearchOperator
    }
    if (tagInput.trim()) {
      next.tagQuery = tagInput.trim()
      next.tagMode = tagMode
    }
    if (dateMode !== 'all') {
      const dates = dateMode === 'between' ? { min: dateCustomMin, max: dateCustomMax } : getPresetDates(dateMode)
      if (dates.min || dates.max) {
        next.dateField = dateField
        if (dates.min) next.dateMin = dates.min
        if (dates.max) next.dateMax = dates.max
      }
    }
    return next
  }

  // Runs the search if anything that affects it has changed. Called as you go — straight away
  // for dropdowns and buttons, after a short typing pause for text — and when you press Enter.
  const syncSearch = (): void => {
    if (!foundUser) return
    const next = buildPeopleSearch()
    if (sameSearchParams(next, activeSearch)) return
    void applySearch(undefined, next)
  }
  const syncSearchRef = useRef(syncSearch)
  syncSearchRef.current = syncSearch

  useEffect(() => { syncSearchRef.current() }, [searchOperator, tagMode, dateField, dateMode, dateCustomMin, dateCustomMax])
  useDebouncedEffect(() => syncSearchRef.current(), [photoSearchInput, tagInput], DEBOUNCE.flickrSearch)

  const handleTitleSearch = (): void => { syncSearch() }

  const handleClearFilters = (): void => {
    const newSearch: PhotoSearchParams = {}
    if (activeSearch.query) newSearch.query = activeSearch.query
    if (activeSearch.operator) newSearch.operator = activeSearch.operator
    setTagInput('')
    setTagMode('any')
    setDateField('taken')
    setDateMode('all')
    setDateCustomMin('')
    setDateCustomMax('')
    setUserDownloadFilter('all')
    setUserLicenseFilter('all')
    if (!sameSearchParams(newSearch, activeSearch)) void applySearch(undefined, newSearch)
  }
  // Clear all, as on your own Photostream (3.37 UAT): the search too, and photos or videos
  const handleClearAll = (): void => {
    setPhotoSearchInput(''); setFromTags(false); setMediaFilter('all')
    setTagInput(''); setTagMode('any'); setDateField('taken'); setDateMode('all'); setDateCustomMin(''); setDateCustomMax('')
    setUserDownloadFilter('all'); setUserLicenseFilter('all')
    if (!sameSearchParams({}, activeSearch)) void applySearch(undefined, {})
  }

  // Client-side filters: media type and photo ID
  const filteredPhotos = useMemo(() => {
    let result = userPhotos
    if (mediaFilter !== 'all') result = result.filter(p => p.media === mediaFilter)
    if (searchOperator === 'photo-id' && photoSearchInput.trim()) {
      result = result.filter(p => p.id === photoSearchInput.trim())
    }
    if (userDownloadFilter !== 'all') {
      result = result.filter(p => userDownloadFilter === 'downloaded' ? !!userDownloadRecords[p.id] : !userDownloadRecords[p.id])
    }
    if (userLicenseFilter !== 'all') {
      result = result.filter(p => matchesLicenseFilter(p.license, userLicenseFilter))
    }
    return result
  }, [userPhotos, mediaFilter, searchOperator, photoSearchInput, userDownloadFilter, userLicenseFilter, userDownloadRecords])

  const activeFilterCount = useMemo(() => {
    let count = 0
    if (activeSearch.dateMin || activeSearch.dateMax) count++
    if (userDownloadFilter !== 'all') count++
    if (userLicenseFilter !== 'all') count++
    return count
  }, [activeSearch, userDownloadFilter, userLicenseFilter])

  // Album date filter applies as soon as the dates change (it only filters photos already loaded)
  useEffect(() => {
    setAlbumPhotosActiveDateMin(albumPhotosDateMin)
    setAlbumPhotosActiveDateMax(albumPhotosDateMax)
    setAlbumPhotosActiveDateField(albumPhotosDateField)
  }, [albumPhotosDateMin, albumPhotosDateMax, albumPhotosDateField])

  const filteredAlbumPhotos = useMemo(() => {
    let result = albumPhotos
    if (albumPhotosMediaFilter !== 'all') result = result.filter(p => p.media === albumPhotosMediaFilter)
    if (albumPhotosSearchOperator === 'photo-id' && albumPhotosSearchInput.trim()) {
      return result.filter(p => p.id === albumPhotosSearchInput.trim())
    }
    if (albumPhotosSearchInput.trim()) {
      const matches = titleMatcher(albumPhotosSearchOperator as SearchOperator, albumPhotosSearchInput)   // the shared rule (3.37)
      result = result.filter(p => matches(p.title, p.description))
    }
    if (albumPhotosActiveDateMin || albumPhotosActiveDateMax) {
      result = result.filter(p => {
        const dateStr = albumPhotosActiveDateField === 'taken'
          ? (p.dateTaken ?? '').substring(0, 10)
          : p.datePosted ? localDay(Number(p.datePosted) * 1000) : ''
        if (!dateStr) return true
        if (albumPhotosActiveDateMin && dateStr < albumPhotosActiveDateMin) return false
        if (albumPhotosActiveDateMax && dateStr > albumPhotosActiveDateMax) return false
        return true
      })
    }
    if (albumPhotosSort === 'date-taken-asc') result = [...result].sort((a, b) => (a.dateTaken ?? '').localeCompare(b.dateTaken ?? ''))
    if (albumPhotosSort === 'date-taken-desc') result = [...result].sort((a, b) => (b.dateTaken ?? '').localeCompare(a.dateTaken ?? ''))
    if (albumPhotosDownloadFilter !== 'all') {
      result = result.filter(p => albumPhotosDownloadFilter === 'downloaded' ? !!albumPhotosDownloadRecords[p.id] : !albumPhotosDownloadRecords[p.id])
    }
    if (albumPhotosLicenseFilter !== 'all') {
      result = result.filter(p => matchesLicenseFilter(p.license, albumPhotosLicenseFilter))
    }
    return result
  }, [albumPhotosLicenseFilter, albumPhotos, albumPhotosMediaFilter, albumPhotosSearchInput, albumPhotosSearchOperator, albumPhotosSort, albumPhotosActiveDateMin, albumPhotosActiveDateMax, albumPhotosActiveDateField, albumPhotosDownloadFilter, albumPhotosDownloadRecords])

  const albumPhotosActiveFilterCount = useMemo(() => {
    return (albumPhotosActiveDateMin || albumPhotosActiveDateMax ? 1 : 0) + (albumPhotosDownloadFilter !== 'all' ? 1 : 0) + (albumPhotosLicenseFilter !== 'all' ? 1 : 0)
  }, [albumPhotosActiveDateMin, albumPhotosActiveDateMax, albumPhotosDownloadFilter, albumPhotosLicenseFilter])

  const userPhotosJustifiedRows = useMemo(() => {
    if (userPhotosViewMode !== 'justified' || userPhotosContainerWidth === 0) return null
    return computeJustifiedRows(filteredPhotos, userPhotosContainerWidth, rowHeight)
  }, [filteredPhotos, userPhotosViewMode, userPhotosContainerWidth, rowHeight])

  const albumPhotosJustifiedRows = useMemo(() => {
    if (albumPhotosViewMode !== 'justified' || albumPhotosContainerWidth === 0) return null
    return computeJustifiedRows(filteredAlbumPhotos, albumPhotosContainerWidth, rowHeight)
  }, [filteredAlbumPhotos, albumPhotosViewMode, albumPhotosContainerWidth, rowHeight])

  useEffect(() => {
    if (userPhotos.length === 0) return
    window.flickrAPI.getDiscoverRecordsBatch(userPhotos.map(p => p.id))
      .then(records => {
        const map: Record<string, true> = {}
        Object.keys(records).forEach(id => { map[id] = true })
        setUserDownloadRecords(map)
      })
      .catch(() => {})
  }, [userPhotos])

  useEffect(() => {
    if (albumPhotos.length === 0) return
    window.flickrAPI.getDiscoverRecordsBatch(albumPhotos.map(p => p.id))
      .then(records => {
        const map: Record<string, true> = {}
        Object.keys(records).forEach(id => { map[id] = true })
        setAlbumPhotosDownloadRecords(map)
      })
      .catch(() => {})
  }, [albumPhotos])

  useLayoutEffect(() => {
    if (photosLoading) return
    if (userPhotosGridRef.current) {
      setUserPhotosContainerWidth(Math.round(userPhotosGridRef.current.getBoundingClientRect().width))
    }
  }, [photosLoading, userPhotosViewMode])

  useEffect(() => {
    if (photosLoading) return
    const el = userPhotosGridRef.current
    if (!el) return
    const obs = new ResizeObserver(([entry]) => setUserPhotosContainerWidth(Math.round(entry.contentRect.width)))
    obs.observe(el)   // (it reports the size straight away, so the rows draw as soon as the photo area appears)
    return () => obs.disconnect()
    // Watched again whenever the photo area appears: photos arriving, the Photos tab chosen again, or the first photo passing the filters.
    // Without that, the Rows view could stay blank above "Load more" until the window changed size (seen in 3.31 testing).
  }, [photosLoading, userPhotosViewMode, userTab, filteredPhotos.length > 0])

  useLayoutEffect(() => {
    if (albumPhotosLoading) return
    if (albumPhotosGridRef.current) {
      setAlbumPhotosContainerWidth(Math.round(albumPhotosGridRef.current.getBoundingClientRect().width))
    }
  }, [albumPhotosLoading, albumPhotosViewMode])

  useEffect(() => {
    if (albumPhotosLoading) return
    const el = albumPhotosGridRef.current
    if (!el) return
    const obs = new ResizeObserver(([entry]) => setAlbumPhotosContainerWidth(Math.round(entry.contentRect.width)))
    obs.observe(el)
    return () => obs.disconnect()
  }, [albumPhotosLoading, albumPhotosViewMode, filteredAlbumPhotos.length > 0])   // watched again whenever the photo area appears (see the person's Photos above)

  // ── Photo detail view
  if (detailIndex !== null) {
    const currentPhotos = view === 'album-photos' ? filteredAlbumPhotos : filteredPhotos
    if (!currentPhotos[detailIndex]) { setDetailIndex(currentPhotos.length > 0 ? currentPhotos.length - 1 : null); return <></> }
    const hasMore = view === 'album-photos' ? albumPhotosPage < albumPhotosPages : photosPage < photosPages
    const sourceName = view === 'album-photos' ? (activeAlbum?.title ?? '') : (foundUser ? (foundUser.realname || foundUser.username) : '')
    return (
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
        <PhotoDetail
          photo={currentPhotos[detailIndex]}
          nextPhoto={currentPhotos[detailIndex + 1]}
          index={detailIndex}
          total={currentPhotos.length}
          hasMore={hasMore}
          canGoPrev={detailIndex > 0}
          canGoNext={detailIndex < currentPhotos.length - 1 || hasMore}
          onPrev={() => setDetailIndex(d => (d !== null && d > 0 ? d - 1 : d))}
          onNext={() => {
            if (detailIndex < currentPhotos.length - 1) {
              setDetailIndex(detailIndex + 1)
            } else if (!pagingRef.current) {
              // One page at a time: a second Next while the page is loading is ignored, and a failed load leaves you where you were
              pagingRef.current = true
              const more = view === 'album-photos' ? loadMoreAlbumPhotos() : loadMorePhotos()
              more.then(() => setDetailIndex(di => di !== null ? di + 1 : di)).catch(() => { /* stays on this photo */ }).finally(() => { pagingRef.current = false })
            }
          }}
          onClose={() => setDetailIndex(null)}
          sourceName={sourceName}
          discoverMode
          // Someone else's photo (#542): a tag or date shows their photos with it, on their Photos tab, with a chip to take it off
          onTagClick={foundUser ? tag => { setDetailIndex(null); setView('user-photos'); setUserTab('photos'); setTagInput(tag); setTagMode('any'); void applySearch(undefined, { ...activeSearch, tagQuery: tag, tagMode: 'any' }) } : undefined}
          onDateClick={foundUser ? (field, day) => { setDetailIndex(null); setView('user-photos'); setUserTab('photos'); setDateField(field); setDateMode('between'); setDateCustomMin(day); setDateCustomMax(day); void applySearch(undefined, { ...activeSearch, dateField: field, dateMin: day, dateMax: day }) } : undefined}
        />
      </div>
    )
  }

  // ── Album photo grid
  if (view === 'album-photos' && activeAlbum && foundUser) {
    return (
      <div style={s.container}>
        <div style={s.stickyHeader}>
          {/* User profile row */}
          <div style={s.headerRow}>
            {/* One way back from an album: ‹ Albums below goes back one step (the Back here used to jump to the People list, #510) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1 }}>
              <img src={foundUser.avatarUrl} alt={foundUser.username} style={s.userAvatar}
                onError={(e) => { e.currentTarget.src = 'https://www.flickr.com/images/buddyicon.gif' }} />
              <div>
                <span style={s.userName}>{foundUser.realname || foundUser.username}</span>
                {foundUser.realname && <div style={s.userHandle}>@{foundUser.username}</div>}
              </div>
            </div>
          </div>
          {/* Tab bar */}
          <div style={s.userTabBar} role="tablist" aria-label="What to show">
            <button role="tab" aria-selected={false} style={s.userTabBtn} onClick={() => { setView('user-photos'); setUserTab('photos'); setActiveAlbum(null) }}>Photos</button>
            <button role="tab" aria-selected={activeDiscoverCollection === null} style={{ ...s.userTabBtn, ...(activeDiscoverCollection === null ? s.userTabActive : {}) }}
              onClick={() => { setView('user-photos'); setUserTab('albums'); setActiveAlbum(null) }}>Albums</button>
            <button role="tab" aria-selected={activeDiscoverCollection !== null} style={{ ...s.userTabBtn, ...(activeDiscoverCollection !== null ? s.userTabActive : {}) }}
              onClick={() => { setView('user-photos'); setUserTab('collections'); setActiveAlbum(null) }}>Collections</button>
            <button role="tab" aria-selected={false} style={s.userTabBtn} onClick={() => { setView('user-photos'); setUserTab('tags'); setActiveAlbum(null) }}>Tags</button>
            <button role="tab" aria-selected={false} style={s.userTabBtn} onClick={() => { setView('user-photos'); setUserTab('onthisday'); setActiveAlbum(null) }}>On This Day</button>
            <button role="tab" aria-selected={false} style={s.userTabBtn} onClick={() => { setView('user-photos'); setUserTab('timeline'); setActiveAlbum(null) }}>Timeline</button>
          </div>
          {/* Album header */}
          <div style={s.headerRow}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <button style={s.backBtn} onClick={() => { setView('user-photos'); setUserTab(activeDiscoverCollection !== null ? 'collections' : 'albums'); setActiveAlbum(null) }}>
                <ChevronLeftIcon />{activeDiscoverCollection !== null ? 'Collections' : 'Albums'}
              </button>
              <div>
                <h2 style={s.heading}>{activeAlbum.title}</h2>
                {activeAlbum.photoCount > 0 && <p style={s.subheading}>{countOf(activeAlbum.photoCount, 'photo')}</p>}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              {!albumSelectMode && (
                <SmartDownloadButton
                  label="Download album"
                  disabled={activeAlbum.photoCount + activeAlbum.videoCount === 0}   // until the count is known, Download would say "No items" (#544)
                  onDownload={() => {
                    void window.flickrAPI.startDiscoverSelectedBatch(
                      albumPhotos.map(p => ({ id: p.id, title: p.title })),
                      activeAlbum.title,
                      ['Users', foundUser.username, activeAlbum.title]
                    )
                  }}
                />
              )}
              {albumPhotos.length > 0 && !albumSelectMode && (
                <button style={s.selectBtn} onClick={() => setAlbumSelectMode(true)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.57" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                    <rect x="2" y="3" width="7" height="7" rx="1"/><rect x="13" y="3" width="7" height="7" rx="1"/><rect x="2" y="14" width="7" height="7" rx="1"/><path d="M14 17l2 2 4-4"/>
                  </svg>
                  Select photos
                </button>
              )}
              {albumSelectMode && (
                <button style={s.selectBtn} onClick={() => { setAlbumSelectMode(false); setAlbumSelectedIds(new Set()) }}>Cancel</button>
              )}
            </div>
          </div>
          {albumSelectMode && (
            <DiscoverSelectBar
              count={albumSelectedIds.size}
              total={filteredAlbumPhotos.length}
              onDownload={handleAlbumDownloadSelected}
              onClearSelection={() => setAlbumSelectedIds(new Set())}
              onCancel={() => { setAlbumSelectMode(false); setAlbumSelectedIds(new Set()) }}
              downloading={albumDownloading}
            />
          )}
          {/* Album photos toolbar */}
          <div style={s.toolbarArea}>
            <div style={ss.segGroup}>
              {(['all', 'photo', 'video'] as MediaFilter[]).map(f => (
                <button key={f} style={{ ...ss.seg, ...(albumPhotosMediaFilter === f ? ss.segActive : {}) }} aria-pressed={albumPhotosMediaFilter === f} onClick={() => setAlbumPhotosMediaFilter(f)}>
                  {f === 'all' ? 'All' : f === 'photo' ? 'Photos' : 'Videos'}
                </button>
              ))}
            </div>
            <TitleSearchBox
              op={(albumPhotosSearchOperator === 'photo-id' ? 'id' : albumPhotosSearchOperator) as SearchMenuValue}
              onOp={v => { setAlbumPhotosSearchOperator(v === 'id' ? 'photo-id' : v); setAlbumPhotosSearchInput('') }}
              withId
              inputRef={albumFindRef}
              value={albumPhotosSearchInput} onChange={setAlbumPhotosSearchInput}
              onSubmit={() => undefined}
              onClear={() => setAlbumPhotosSearchInput('')}
            />
            <button
              style={{ ...ss.moreFiltersBtn, ...(albumPhotosDrawerOpen || albumPhotosActiveFilterCount > 0 ? ss.moreFiltersBtnActive : {}) }}
              onClick={() => setAlbumPhotosDrawerOpen(d => !d)}
            >
              Filters{albumPhotosActiveFilterCount > 0 && <span style={ss.drawerBadge}>{albumPhotosActiveFilterCount}</span>}
            </button>
            <div style={{ flex: 1 }} />
            <div style={ss.segGroupDensity}>
              <button style={{ ...ss.densityBtn, ...(albumPhotosViewMode === 'list' ? ss.densityBtnActive : {}) }} aria-label="List view" title="List view" aria-pressed={albumPhotosViewMode === 'list'} onClick={() => { setAlbumPhotosViewMode('list'); savePhotoViewMode('list') }}>
                <ListIcon />
              </button>
              <button style={{ ...ss.densityBtn, ...(albumPhotosViewMode === 'grid' ? ss.densityBtnActive : {}) }} aria-label="Grid view" title="Grid view" aria-pressed={albumPhotosViewMode === 'grid'} onClick={() => { setAlbumPhotosViewMode('grid'); savePhotoViewMode('grid') }}>
                <GridIcon />
              </button>
              <button style={{ ...ss.densityBtn, ...(albumPhotosViewMode === 'justified' ? ss.densityBtnActive : {}) }} aria-label="Rows view" title="Rows view" aria-pressed={albumPhotosViewMode === 'justified'} onClick={() => { setAlbumPhotosViewMode('justified'); savePhotoViewMode('justified') }}>
                <JustifiedIcon />
              </button>
              {albumPhotosViewMode !== 'list' && (
                <input type="range" min={80} max={300} value={rowHeight} style={ss.rowHeightSlider} aria-label="Photo size" title="Photo size"
                  onChange={e => { const v = Number(e.target.value); setRowHeight(v); saveRowHeight(v) }} />
              )}
            </div>
            <select style={ss.sortSelect} value={albumPhotosSort} onChange={e => setAlbumPhotosSort(e.target.value)}>
              <option value="default">Album order</option>
              <option value="date-taken-desc">Date taken (newest)</option>
              <option value="date-taken-asc">Date taken (oldest)</option>
            </select>
          </div>

          {/* More filters drawer */}
          {albumPhotosDrawerOpen && (
            <div style={{ ...ss.drawer, marginLeft: '-16px', marginRight: '-16px', paddingLeft: '16px', paddingRight: '16px' }}>
              <div style={ss.drawerRow}>
                <span style={ss.drawerLabel}>Downloaded</span>
                <DownloadFilterSelect value={albumPhotosDownloadFilter} onChange={setAlbumPhotosDownloadFilter} />
              </div>
              <div style={ss.drawerRow}>
                <span style={ss.drawerLabel}>License</span>
                <LicenseFilterSelect value={albumPhotosLicenseFilter} onChange={setAlbumPhotosLicenseFilter} />
              </div>
              <div style={ss.drawerRow}>
                <span style={ss.drawerLabel}>Date</span>
                <div style={ss.segGroup}>
                  {(['taken', 'posted'] as DateRangeField[]).map(f => (
                    <button key={f} style={{ ...ss.seg, ...(albumPhotosDateField === f ? ss.segActive : {}) }} aria-pressed={albumPhotosDateField === f} onClick={() => setAlbumPhotosDateField(f)}>
                      {f === 'taken' ? 'Taken' : 'Uploaded'}
                    </button>
                  ))}
                </div>
                <DateInput style={ss.dateInput} value={albumPhotosDateMin} onChange={e => setAlbumPhotosDateMin(e.target.value)} />
                <span style={ss.dateSep}>–</span>
                <DateInput style={ss.dateInput} value={albumPhotosDateMax} onChange={e => setAlbumPhotosDateMax(e.target.value)} />
                {(albumPhotosActiveDateMin || albumPhotosActiveDateMax) && (
                  <button style={ss.clearFiltersLink} onClick={() => {
                    setAlbumPhotosDateMin(''); setAlbumPhotosDateMax('')
                    setAlbumPhotosActiveDateMin(''); setAlbumPhotosActiveDateMax('')
                  }}>Clear</button>
                )}
              </div>
            </div>
          )}
        </div>
        <AttributionNotice />
        {albumPhotosLoading && <div style={s.loadingState}>Loading album…</div>}
        {albumPhotosError && <div style={s.errorState}>{albumPhotosError}</div>}
        {!albumPhotosLoading && !albumPhotosError && albumPhotos.length === 0 && <EmptyState title="No photos to show" body="This album has no photos you can see." />}
        {!albumPhotosLoading && !albumPhotosError && albumPhotos.length > 0 && filteredAlbumPhotos.length === 0 && <EmptyState title="No photos match these filters" body="Try removing a filter." />}
        {filteredAlbumPhotos.length > 0 && (
          <>
            {albumPhotosViewMode === 'list' ? (
              <div style={ss.listContainer}>
                {filteredAlbumPhotos.map((photo, idx) => (
                  <PhotoListRow
                    key={photo.id}
                    photo={photo}
                    isDownloaded={!!albumPhotosDownloadRecords[photo.id]}
                    isSelected={albumSelectMode ? albumSelectedIds.has(photo.id) : undefined}
                    selectMode={albumSelectMode}
                    onClick={() => albumSelectMode ? toggleAlbumSelect(photo.id) : setDetailIndex(idx)}
                  />
                ))}
              </div>
            ) : albumPhotosViewMode === 'grid' ? (
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${rowHeight}px, 1fr))`, gap: '4px', padding: '0' }}>
                {filteredAlbumPhotos.map((photo, idx) => (
                  <DiscoverTile
                    key={photo.id}
                    photo={photo}
                    onClick={() => !albumSelectMode && setDetailIndex(idx)}
                    selectMode={albumSelectMode}
                    selected={albumSelectedIds.has(photo.id)}
                    onSelect={() => toggleAlbumSelect(photo.id)}
                  />
                ))}
              </div>
            ) : (
              <div ref={albumPhotosGridRef} style={{ padding: '0' }}>
                {albumPhotosJustifiedRows && (() => {
                  let gIdx = 0
                  return albumPhotosJustifiedRows.map((row, ri) => (
                    <div key={ri} style={{ display: 'flex', gap: '4px', marginBottom: '4px', height: `${row.height}px` }}>
                      {row.photos.map((photo, pi) => {
                        const photoIdx = gIdx++
                        const isSelected = albumSelectMode ? albumSelectedIds.has(photo.id) : false
                        return (
                          <div key={photo.id} style={{ position: 'relative', width: `${row.widths[pi]}px`, flexShrink: 0, cursor: 'pointer', overflow: 'hidden', borderRadius: '4px' }}
                            onClick={() => albumSelectMode ? toggleAlbumSelect(photo.id) : setDetailIndex(photoIdx)}
                            onMouseEnter={() => setHoveredId(photo.id)}
                            onMouseLeave={() => setHoveredId(null)}>
                            <img src={photo.url_m || photo.thumbnailUrl} alt={photo.title}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                            <TilePrivacyBadge photo={photo} />
                            {photo.media === 'video' && (
                              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                                <div style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--ff-badge-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <svg width="10" height="12" viewBox="0 0 10 12" fill="white"><path d="M1 1l8 5-8 5V1z"/></svg>
                                </div>
                              </div>
                            )}
                            {hoveredId === photo.id && (
                              <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'linear-gradient(transparent, var(--ff-badge-bg))', padding: '12px 6px 4px', pointerEvents: 'none' }}>
                                <div style={{ color: 'var(--ff-white)', fontSize: '11px', fontWeight: 400, lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{photo.title}</div>
                              </div>
                            )}
                            {albumSelectMode && (
                              <div style={{ position: 'absolute', top: 4, right: 4, width: 18, height: 18, borderRadius: '50%', border: '2px solid var(--ff-white)', background: isSelected ? 'var(--ff-blue)' : 'var(--ff-shadow-strong)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                {isSelected && <svg width="10" height="8" viewBox="0 0 10 8" fill="none"><path d="M1 4l3 3 5-6" stroke="var(--ff-white)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                              </div>
                            )}
                            {albumPhotosDownloadRecords[photo.id] && !albumSelectMode && (
                              <div style={{ position: 'absolute', bottom: 4, left: 4, width: 16, height: 16, borderRadius: '50%', background: 'var(--ff-blue)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                <svg width="8" height="6" viewBox="0 0 8 6" fill="none"><path d="M1 3l2 2 4-4" stroke="var(--ff-white)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  ))
                })()}
              </div>
            )}
            {albumPhotosPage < albumPhotosPages && (
              <div style={s.loadMoreRow}>
                <button style={s.loadMoreBtn} disabled={albumPhotosLoadingMore} onClick={() => void loadMoreAlbumPhotos().catch(() => undefined)}>
                  {albumPhotosLoadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    )
  }

  // A tag or date clicked on one of their photos in their On This Day or Timeline: their Photos tab, filtered to it (3.32 UAT)
  const theirDrill = (d: TheirDrill): void => {
    setView('user-photos'); setUserTab('photos')
    if (d.kind === 'tag') { setTagInput(d.tag); setTagMode('any'); void applySearch(undefined, { ...activeSearch, tagQuery: d.tag, tagMode: 'any' }) }
    else { setDateField(d.field); setDateMode('between'); setDateCustomMin(d.day); setDateCustomMax(d.day); void applySearch(undefined, { ...activeSearch, dateField: d.field, dateMin: d.day, dateMax: d.day }) }
  }
  const keptNow = foundUser ? keptPeople.find(k => k.nsid === foundUser.nsid) ?? null : null

  // ── User profile view (photos + albums tabs)
  if (view === 'user-photos' && foundUser) {
    return (
      <div style={s.container}>
        <div style={s.stickyHeader}>
          <div style={s.headerRow}>
            <button style={s.backBtn} onClick={() => { setView('home'); setFoundUser(null) }}><ChevronLeftIcon />People</button>   {/* names where it goes, apart from the Timeline's own back buttons below (Clara, 3.32 UAT) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1 }}>
              <img
                src={foundUser.avatarUrl}
                alt={foundUser.username}
                style={s.userAvatar}
                onError={(e) => { e.currentTarget.src = 'https://www.flickr.com/images/buddyicon.gif' }}
              />
              <div>
                <span style={s.userName}>{foundUser.realname || foundUser.username}</span>
                {foundUser.realname && <div style={s.userHandle}>@{foundUser.username}</div>}
                {foundUser.photoCount != null && (
                  <div style={s.userHandle}>{countOf(foundUser.photoCount, 'photo')}</div>
                )}
                {(() => {
                  // Who follows whom, only when it is known for sure (#302, #447)
                  const youFollow = followingIds.has(foundUser.nsid)
                  const followsYou = mutual?.ok ? (youFollow ? mutual.ids.has(foundUser.nsid) : fans.people.some(p => p.nsid === foundUser.nsid) ? true : null) : null
                  const label = youFollow ? (followsYou === true ? 'You follow each other' : 'You follow them') : followsYou === true ? 'Follows you' : ''
                  return label ? <div style={s.followLabel}>{label}</div> : null
                })()}
              </div>
            </div>
            {userTab === 'photos' && (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {!userSelectMode && (
                  <SmartDownloadButton
                    label="Download all"
                    onDownload={(mode) => {
                      const smartMode = mode === 'all' ? undefined : mode
                      void window.flickrAPI.startDiscoverUserBatch(foundUser.nsid, foundUser.username, `${foundUser.realname || foundUser.username}'s photos`, true, smartMode)
                    }}
                  />
                )}
                {filteredPhotos.length > 0 && !userSelectMode && (
                  <button style={s.selectBtn} onClick={() => setUserSelectMode(true)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.57" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                      <rect x="2" y="3" width="7" height="7" rx="1"/><rect x="13" y="3" width="7" height="7" rx="1"/><rect x="2" y="14" width="7" height="7" rx="1"/><path d="M14 17l2 2 4-4"/>
                    </svg>
                    Select photos
                  </button>
                )}
                {userSelectMode && (
                  <button style={s.selectBtn} onClick={() => { setUserSelectMode(false); setUserSelectedIds(new Set()) }}>Cancel</button>
                )}
              </div>
            )}
          </div>

          <div style={s.userTabBar} role="tablist" aria-label="What to show">
            <button role="tab" aria-selected={userTab === 'photos'}
              style={{ ...s.userTabBtn, ...(userTab === 'photos' ? s.userTabActive : {}) }}
              onClick={() => setUserTab('photos')}
            >Photos</button>
            <button role="tab" aria-selected={userTab === 'albums'}
              style={{ ...s.userTabBtn, ...(userTab === 'albums' ? s.userTabActive : {}) }}
              onClick={() => setUserTab('albums')}
            >Albums</button>
            <button role="tab" aria-selected={userTab === 'collections'}
              style={{ ...s.userTabBtn, ...(userTab === 'collections' ? s.userTabActive : {}) }}
              onClick={() => setUserTab('collections')}
            >Collections</button>
            <button role="tab" aria-selected={userTab === 'tags'}
              style={{ ...s.userTabBtn, ...(userTab === 'tags' ? s.userTabActive : {}) }}
              onClick={() => setUserTab('tags')}
            >Tags</button>
            <button role="tab" aria-selected={userTab === 'onthisday'}
              style={{ ...s.userTabBtn, ...(userTab === 'onthisday' ? s.userTabActive : {}) }}
              onClick={() => setUserTab('onthisday')}
            >On This Day</button>
            <button role="tab" aria-selected={userTab === 'timeline'}
              style={{ ...s.userTabBtn, ...(userTab === 'timeline' ? s.userTabActive : {}) }}
              onClick={() => setUserTab('timeline')}
            >Timeline</button>
          </div>

          {/* Photo toolbar — only in Photos tab */}
          {userTab === 'photos' && (
            <div>
              {/* Two lines, as on your own Photostream (3.37 UAT, layout C): Show, then Find with Filters above its drawer */}
              <div style={{ ...s.toolbarArea, display: 'block', padding: 0 }}>
                <div style={ss.showRow}>
                <div style={ss.segGroup} role="group" aria-label="Photos or videos">
                  {(['all', 'photo', 'video'] as MediaFilter[]).map(f => (
                    <button
                      key={f}
                      style={{ ...ss.seg, ...(mediaFilter === f ? ss.segActive : {}) }}
                      aria-pressed={mediaFilter === f}
                      onClick={() => setMediaFilter(f)}
                    >
                      {f === 'all' ? 'All' : f === 'photo' ? 'Photos' : 'Videos'}
                    </button>
                  ))}
                </div>
                <div style={ss.toolbarRight}>
                <div style={{ ...ss.segGroupDensity, marginLeft: 0 }} role="group" aria-label="View">
                  <button style={{ ...ss.densityBtn, ...(userPhotosViewMode === 'list' ? ss.densityBtnActive : {}) }} aria-label="List view" title="List view" aria-pressed={userPhotosViewMode === 'list'} onClick={() => { setUserPhotosViewMode('list'); savePhotoViewMode('list') }}>
                    <ListIcon />
                  </button>
                  <button style={{ ...ss.densityBtn, ...(userPhotosViewMode === 'grid' ? ss.densityBtnActive : {}) }} aria-label="Grid view" title="Grid view" aria-pressed={userPhotosViewMode === 'grid'} onClick={() => { setUserPhotosViewMode('grid'); savePhotoViewMode('grid') }}>
                    <GridIcon />
                  </button>
                  <button style={{ ...ss.densityBtn, ...(userPhotosViewMode === 'justified' ? ss.densityBtnActive : {}) }} aria-label="Rows view" title="Rows view" aria-pressed={userPhotosViewMode === 'justified'} onClick={() => { setUserPhotosViewMode('justified'); savePhotoViewMode('justified') }}>
                    <JustifiedIcon />
                  </button>
                  {userPhotosViewMode !== 'list' && (
                    <input type="range" min={80} max={300} value={rowHeight} style={ss.rowHeightSlider} aria-label="Photo size" title="Photo size"
                      onChange={e => { const v = Number(e.target.value); setRowHeight(v); saveRowHeight(v) }} />
                  )}
                </div>
                <select
                  style={ss.sortSelect}
                  value={sort}
                  aria-label="Sort"
                  onChange={e => { void applySearch(e.target.value, undefined) }}
                >
                  <option value="date-posted-desc">Date uploaded (newest)</option>
                  <option value="date-posted-asc">Date uploaded (oldest)</option>
                  <option value="date-taken-desc">Date taken (newest)</option>
                  <option value="date-taken-asc">Date taken (oldest)</option>
                  <option value="interestingness-desc">Most interesting</option>
                </select>
                </div>
                </div>
                <div style={ss.findRow}>
                <button
                  style={{ ...ss.moreFiltersBtn, ...(drawerOpen ? ss.moreFiltersBtnActive : {}) }}
                  aria-expanded={drawerOpen}
                  onClick={() => setDrawerOpen(d => !d)}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" style={{ flexShrink: 0 }} aria-hidden="true"><path d="M1 2h10L7 6v4l-2-1V6L1 2z"/></svg>
                  Filters
                  <span aria-hidden="true" style={{ display: 'inline-flex', transform: drawerOpen ? 'rotate(180deg)' : 'none' }}><Icon name="chevronDown" /></span>
                  {activeFilterCount > 0 && <span style={ss.drawerBadge}>{activeFilterCount}</span>}
                </button>
                <TitleSearchBox
                  op={(searchOperator === 'photo-id' ? 'id' : searchOperator) as SearchMenuValue}
                  onOp={v => { setSearchOperator(v === 'id' ? 'photo-id' : v); setPhotoSearchInput('') }}
                  withId
                  inputRef={photoFindRef}
                  value={photoSearchInput}
                  onChange={setPhotoSearchInput}
                  onSubmit={() => { if (searchOperator !== 'photo-id') handleTitleSearch() }}
                  onClear={() => {
                    setPhotoSearchInput('')
                    if (searchOperator !== 'photo-id' && activeSearch.query) {
                      const newSearch = { ...activeSearch }
                      delete newSearch.query
                      delete newSearch.operator
                      void applySearch(undefined, newSearch)
                    }
                  }}
                />
                <TagsSearchBox
                  value={tagInput} onChange={setTagInput} onSubmit={handleTitleSearch}
                  onClear={() => {
                    setTagInput(''); setFromTags(false)
                    if (activeSearch.tagQuery) { const newSearch = { ...activeSearch }; delete newSearch.tagQuery; delete newSearch.tagMode; void applySearch(undefined, newSearch) }
                  }}
                  mode={tagMode} onMode={setTagMode}
                />
                </div>
              </div>

              {/* More filters drawer */}
              {drawerOpen && (
                <div style={ss.drawer}>
                  {/* Downloaded */}
                  <div style={ss.drawerRow}>
                    <span style={ss.drawerLabel}>Downloaded</span>
                    <DownloadFilterSelect value={userDownloadFilter} onChange={setUserDownloadFilter} />
                  </div>
                  {/* License */}
                  <div style={ss.drawerRow}>
                    <span style={ss.drawerLabel}>License</span>
                    <LicenseFilterSelect value={userLicenseFilter} onChange={setUserLicenseFilter} />
                  </div>
                  {/* Date row */}
                  <div style={ss.drawerRow}>
                    <span style={ss.drawerLabel}>Date</span>
                    <div style={ss.segGroup}>
                      {(['taken', 'posted'] as DateRangeField[]).map(f => (
                        <button
                          key={f}
                          style={{ ...ss.seg, ...(dateField === f ? ss.segActive : {}) }}
                          onClick={() => setDateField(f)}
                          aria-pressed={dateField === f}
                        >
                          {f === 'taken' ? 'Taken' : 'Uploaded'}
                        </button>
                      ))}
                    </div>
                    <select
                      style={ss.sortSelect}
                      value={dateMode}
                      onChange={e => {
                        const next = e.target.value as DateMode
                        // Switching a preset to a custom range starts from that preset's dates instead of dropping the filter
                        if (next === 'between' && dateMode !== 'between' && dateMode !== 'all') {
                          const { min, max } = getPresetDates(dateMode)
                          setDateCustomMin(min); setDateCustomMax(max)
                        }
                        setDateMode(next)
                      }}
                    >
                      <option value="all">All dates</option>
                      <option value="last7">Last 7 days</option>
                      <option value="last30">Last 30 days</option>
                      <option value="thisYear">This year</option>
                      <option value="lastYear">Last year</option>
                      <option value="between">Between two dates…</option>
                    </select>
                    {dateMode === 'between' && (
                      <>
                        <DateInput style={s.dateInput}
                          value={dateCustomMin}
                          onChange={e => setDateCustomMin(e.target.value)}
                        />
                        <span style={s.dateSep}>–</span>
                        <DateInput style={s.dateInput}
                          value={dateCustomMax}
                          onChange={e => setDateCustomMax(e.target.value)}
                        />
                      </>
                    )}
                  </div>

                  {/* Drawer actions row */}
                  {(activeFilterCount > 0 || tagInput.trim() !== '') && (
                    <div style={{ ...ss.drawerRow, justifyContent: 'flex-end', gap: '12px' }}>
                      <button style={ss.clearFiltersLink} onClick={handleClearFilters}>Clear all</button>
                    </div>
                  )}
                </div>
              )}

              {/* Active filter chips */}
              {/* Filter chips with the count at the right end; tags show in the Tags box, and ‹ Tags leads the line (3.37 UAT, layout C) */}
              {(activeSearch.query || activeSearch.tagQuery || activeSearch.dateMin || activeSearch.dateMax) && (
                <div style={ss.chipRow}>
                  {activeSearch.tagQuery && fromTags && (
                    <button style={ss.clearFiltersLink} onClick={() => setUserTab('tags')}>‹ Tags</button>
                  )}
                  {activeSearch.query && (
                    <Chip
                      label={searchChip(activeSearch.operator, activeSearch.query)}
                      onDismiss={() => {
                        setPhotoSearchInput('')
                        const newSearch = { ...activeSearch }
                        delete newSearch.query
                        delete newSearch.operator
                        void applySearch(undefined, newSearch)
                      }}
                    />
                  )}
                  {(activeSearch.dateMin || activeSearch.dateMax) && (
                    <Chip
                      label={formatDateChip(activeSearch.dateMin ?? '', activeSearch.dateMax ?? '', activeSearch.dateField ?? 'taken')}
                      onDismiss={() => {
                        setDateMode('all')
                        setDateCustomMin('')
                        setDateCustomMax('')
                        const newSearch = { ...activeSearch }
                        delete newSearch.dateField
                        delete newSearch.dateMin
                        delete newSearch.dateMax
                        void applySearch(undefined, newSearch)
                      }}
                    />
                  )}
                  <button style={ss.clearFiltersLink} onClick={handleClearAll}>Clear all</button>
                  {activeSearch.query && !photosLoading && !photosError && userPhotos.length > 0 && (
                    <span style={ss.countRight} role="status">{searchCountLine(activeSearch, userPhotos.length, userPhotos.length, searchAnswer)}</span>
                  )}
                </div>
              )}
            </div>
          )}

          {userTab === 'photos' && userSelectMode && (
            <DiscoverSelectBar
              count={userSelectedIds.size}
              total={filteredPhotos.length}
              onDownload={handleUserDownloadSelected}
              onClearSelection={() => setUserSelectedIds(new Set())}
              onCancel={() => { setUserSelectMode(false); setUserSelectedIds(new Set()) }}
              downloading={userDownloading}
            />
          )}
        </div>

        <AttributionNotice />

        {userTab === 'photos' && (
          <div style={photosLoading && userPhotos.length > 0 ? { opacity: 0.45, pointerEvents: 'none', transition: 'opacity 0.15s' } : { transition: 'opacity 0.15s' }}>
            {photosLoading && userPhotos.length === 0 && <div style={s.loadingState}>Loading photos…</div>}
            {photosError && <div style={s.errorState}>{photosError} <button style={{ ...linkBtn, fontSize: 'inherit' }} onClick={() => void applySearch()}>Try again</button></div>}
            {!photosLoading && !photosError && filteredPhotos.length === 0 && userPhotos.length === 0 && (
              activeSearch.query || activeSearch.tagQuery || activeSearch.dateMin || activeSearch.dateMax
                ? <EmptyState {...searchEmptyText(activeSearch, searchAnswer)}><button style={ss.clearFiltersBtn} onClick={handleClearAll}>Clear all filters</button></EmptyState>   // they have photos, and none match (Paige C, 3.37)
                : <EmptyState title="No public photos" body="This person hasn't shared any photos publicly." />
            )}
            {!photosLoading && !photosError && filteredPhotos.length === 0 && userPhotos.length > 0 && (
              <EmptyState title="No photos match these filters" body="Try removing a filter."><button style={ss.clearFiltersBtn} onClick={handleClearAll}>Clear all filters</button></EmptyState>
            )}
            {filteredPhotos.length > 0 && (
              <>
                {userPhotosViewMode === 'list' ? (
                  <div style={ss.listContainer}>
                    {filteredPhotos.map((photo, idx) => (
                      <PhotoListRow
                        key={photo.id}
                        photo={photo}
                        isDownloaded={!!userDownloadRecords[photo.id]}
                        isSelected={userSelectMode ? userSelectedIds.has(photo.id) : undefined}
                        selectMode={userSelectMode}
                        onClick={() => userSelectMode ? toggleUserSelect(photo.id) : setDetailIndex(idx)}
                      />
                    ))}
                  </div>
                ) : userPhotosViewMode === 'grid' ? (
                  <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${rowHeight}px, 1fr))`, gap: '4px', padding: '0' }}>
                    {filteredPhotos.map((photo, idx) => (
                      <DiscoverTile
                        key={photo.id}
                        photo={photo}
                        onClick={() => !userSelectMode && setDetailIndex(idx)}
                        selectMode={userSelectMode}
                        selected={userSelectedIds.has(photo.id)}
                        onSelect={() => toggleUserSelect(photo.id)}
                      />
                    ))}
                  </div>
                ) : (
                  <div ref={userPhotosGridRef} style={{ padding: '0' }}>
                    {userPhotosJustifiedRows && (() => {
                      let gIdx = 0
                      return userPhotosJustifiedRows.map((row, ri) => (
                        <div key={ri} style={{ display: 'flex', gap: '4px', marginBottom: '4px', height: `${row.height}px` }}>
                          {row.photos.map((photo, pi) => {
                            const photoIdx = gIdx++
                            const isSelected = userSelectMode ? userSelectedIds.has(photo.id) : false
                            return (
                              <div key={photo.id} style={{ position: 'relative', width: `${row.widths[pi]}px`, flexShrink: 0, cursor: 'pointer', overflow: 'hidden', borderRadius: '4px' }}
                                onClick={() => userSelectMode ? toggleUserSelect(photo.id) : setDetailIndex(photoIdx)}
                                onMouseEnter={() => setHoveredId(photo.id)}
                                onMouseLeave={() => setHoveredId(null)}>
                                <img src={photo.url_m || photo.thumbnailUrl} alt={photo.title}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                                <TilePrivacyBadge photo={photo} />
                                {photo.media === 'video' && (
                                  <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                                    <div style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--ff-badge-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                      <svg width="10" height="12" viewBox="0 0 10 12" fill="white"><path d="M1 1l8 5-8 5V1z"/></svg>
                                    </div>
                                  </div>
                                )}
                                {hoveredId === photo.id && (
                                  <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'linear-gradient(transparent, var(--ff-badge-bg))', padding: '12px 6px 4px', pointerEvents: 'none' }}>
                                    <div style={{ color: 'var(--ff-white)', fontSize: '11px', fontWeight: 400, lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{photo.title}</div>
                                  </div>
                                )}
                                {userSelectMode && (
                                  <div style={{ position: 'absolute', top: 4, right: 4, width: 18, height: 18, borderRadius: '50%', border: '2px solid var(--ff-white)', background: isSelected ? 'var(--ff-blue)' : 'var(--ff-shadow-strong)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    {isSelected && <svg width="10" height="8" viewBox="0 0 10 8" fill="none"><path d="M1 4l3 3 5-6" stroke="var(--ff-white)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                                  </div>
                                )}
                                {userDownloadRecords[photo.id] && !userSelectMode && (
                                  <div style={{ position: 'absolute', bottom: 4, left: 4, width: 16, height: 16, borderRadius: '50%', background: 'var(--ff-blue)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <svg width="8" height="6" viewBox="0 0 8 6" fill="none"><path d="M1 3l2 2 4-4" stroke="var(--ff-white)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      ))
                    })()}
                  </div>
                )}
                {photosPage < photosPages && searchOperator !== 'photo-id' && (
                  <LoadMoreRow failed={moreFailed} loading={photosLoadingMore} onLoad={() => void loadMorePhotos().catch(() => undefined)} />
                )}
              </>
            )}
          </div>
        )}

        {userTab === 'albums' && (
          <>
            {/* Albums toolbar: the same name search and count as My Flickr's Albums (#533), then grid/list density */}
            <div style={s.toolbarArea}>
              <NameSearch value={albumsQuery} onChange={setAlbumsQuery} op={albumsOp} onOp={setAlbumsOp} placeholder="Search albums…" label="Search albums" />
              <span style={s.listCount}>{albumsQuery.trim() ? `${userAlbums.filter(a => nameMatches(a.title, albumsQuery, albumsOp)).length.toLocaleString()} of ${countOf(userAlbums.length, 'album')}` : countOf(userAlbums.length, 'album')}</span>
              <div style={{ flex: 1 }} />
              <div style={ss.segGroupDensity}>
                <button
                  style={{ ...ss.densityBtn, ...(albumsViewMode === 'list' ? ss.densityBtnActive : {}) }}
                  aria-pressed={albumsViewMode === 'list'} aria-label="List view"
                  onClick={() => { setAlbumsViewMode('list'); saveAlbumViewMode('list') }}
                  title="List view"
                >
                  <ListIcon />
                </button>
                {(['small', 'medium', 'large'] as GridSize[]).map(g => (
                  <button
                    key={g}
                    style={{ ...ss.densityBtn, ...(albumsViewMode === g ? ss.densityBtnActive : {}) }}
                    aria-pressed={albumsViewMode === g} aria-label={g === 'small' ? 'Small grid' : g === 'medium' ? 'Medium grid' : 'Large grid'}
                    onClick={() => { setAlbumsViewMode(g); saveAlbumViewMode(g) }}
                    title={g === 'small' ? 'Small grid' : g === 'medium' ? 'Medium grid' : 'Large grid'}
                  >
                    <GridIcon size={g} />
                  </button>
                ))}
              </div>
            </div>

            {albumsLoading && <div style={s.loadingState}>Loading albums…</div>}
            {albumsError && <div style={s.errorState}>{albumsError} <button style={{ ...linkBtn, fontSize: 'inherit' }} onClick={() => void loadAlbums()}>Try again</button></div>}
            {!albumsLoading && !albumsError && userAlbums.length > 0 && albumsQuery.trim() && !userAlbums.some(a => nameMatches(a.title, albumsQuery, albumsOp)) && (
              <div style={s.emptyState}>No albums match "{albumsQuery}".</div>
            )}
            {!albumsLoading && !albumsError && userAlbums.length === 0 && (
              <EmptyState title="No public albums" body="This person hasn't shared any albums publicly." />
            )}
            {userAlbums.length > 0 && (
              albumsViewMode === 'list' ? (
                <div style={s.albumListContainer}>
                  {userAlbums.filter(a => nameMatches(a.title, albumsQuery, albumsOp)).map(album => (
                    <button key={album.id} style={s.albumListRow} onClick={() => openAlbum(album)}>
                      <div style={s.albumListThumb}>
                        {album.coverPhotoUrl
                          ? <img src={album.coverPhotoUrl} alt="" style={s.albumListThumbImg} loading="lazy" />
                          : <div style={s.albumCoverPlaceholder} />
                        }
                      </div>
                      <div style={s.albumListInfo}>
                        <span style={s.albumTitle}>{album.title}</span>
                        <span style={s.albumMeta}>{countOf(album.photoCount, 'photo')}</span>
                      </div>
                      <span style={s.albumListChevron}>›</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div style={{ ...s.albumGrid, gridTemplateColumns: ALBUM_COLUMNS[albumsViewMode as GridSize] }}>
                  {userAlbums.filter(a => nameMatches(a.title, albumsQuery, albumsOp)).map(album => (
                    <div key={album.id} style={s.albumCard} onClick={() => openAlbum(album)}>
                      <div style={s.albumCover}>
                        {album.coverPhotoUrl
                          ? <img src={album.coverPhotoUrl} alt="" style={s.albumCoverImg} loading="lazy" />
                          : <div style={s.albumCoverPlaceholder} />
                        }
                      </div>
                      <div style={s.albumInfo}>
                        <span style={s.albumTitle}>{album.title}</span>
                        <span style={s.albumMeta}>{countOf(album.photoCount, 'photo')}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </>
        )}

        {userTab === 'tags' && (
          // Someone's tags (#413), laid out like My Flickr's Tags (Clara, 3.31 UAT): the same search, sorts, letter buttons with counts and count line,
          // in one column of rows. A row ends in › because a click opens their photos with that tag (on My Flickr a click ticks the row).
          <div style={s.tagsTab}>
            <div style={s.tagsControls}>
              <div className="ff-search" style={s.tagsSearch}>
                <select style={ss.sortSelect} aria-label="How to match" value={tagsOp} onChange={e => setTagsOp(e.target.value as TagTextOperator)}>
                  {(Object.keys(OPERATOR_LABELS) as TagTextOperator[]).map(op => <option key={op} value={op}>{OPERATOR_LABELS[op]}</option>)}
                </select>
                <input style={{ ...ss.searchInput, ...s.tagsFilter }} placeholder="Find tags (spaces don't matter)" aria-label="Find tags" value={tagsFilter}
                  onChange={e => setTagsFilter(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { setTagsFilter(''); e.currentTarget.blur() } }} />
                {tagsFilter && <button style={s.clearX} onClick={() => setTagsFilter('')} aria-label="Clear the search"><Icon name="close" /></button>}
              </div>
              <select style={ss.sortSelect} value={tagsSort} onChange={e => setTagsSort(e.target.value as NonNullable<TagListQuery['sort']>)} aria-label="Sort">
                {TAG_SORTS.filter(o => o.value !== 'recent').map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            {userTags && userTags.length > 0 && (() => {
              const counts = new Map<string, number>()
              for (const t of userTags) { const l = letterOf(t.tag); counts.set(l, (counts.get(l) ?? 0) + 1) }
              const letters = ['#', ...'abcdefghijklmnopqrstuvwxyz'.split(''), 'other'].filter(l => counts.has(l))
              return (
                <div style={s.letterStrip} role="group" aria-label="Show tags starting with a letter">
                  <button style={{ ...s.letterBtn, ...(tagsLetter === null ? selectedOn : {}) }} aria-pressed={tagsLetter === null} onClick={() => setTagsLetter(null)}>All</button>
                  {letters.map(l => (
                    <button key={l} style={{ ...s.letterBtn, ...(tagsLetter === l ? selectedOn : {}) }} aria-pressed={tagsLetter === l} onClick={() => setTagsLetter(l)}>
                      {l === 'other' ? 'Other' : l.toUpperCase()}<span style={s.letterCount}>{(counts.get(l) ?? 0).toLocaleString()}</span>
                    </button>
                  ))}
                </div>
              )
            })()}
            {tagsLoading && <div style={s.loadingState}>Loading the tags…</div>}
            {tagsError && <div style={s.errorState}>{tagsError} <button style={{ ...linkBtn, fontSize: 'inherit' }} onClick={() => { setTagsError(null); setUserTags(null); void loadTags() }}>Try again</button></div>}
            {userTags && userTags.length === 0 && <EmptyState title="No tags" body="This person hasn't tagged any photos you can see." />}
            {userTags && userTags.length > 0 && (() => {
              const picked = userTags.filter(t => tagMatches(t.tag, tagsFilter, tagsOp) && (tagsLetter === null || letterOf(t.tag) === tagsLetter))
              const byName = (a: { tag: string }, b: { tag: string }): number => foldAccents(a.tag).localeCompare(foldAccents(b.tag))
              const shown = tagsSort === 'alpha' ? [...picked].sort(byName) : tagsSort === 'alphaDesc' ? [...picked].sort((a, b) => byName(b, a))
                : tagsSort === 'countAsc' ? [...picked].sort((a, b) => a.count - b.count || byName(a, b)) : picked
              // Flickr gives at most a person's 500 most-used tags, so the count line says so, where people will see it
              const whole = userTags.length >= 500 ? 'their 500 most-used tags' : `their ${countOf(userTags.length, 'tag')}`
              const filtered = tagsFilter.trim() !== '' || tagsLetter !== null
              return <>
                <div style={s.tagsCountLine}>
                  <span>{filtered ? `${shown.length.toLocaleString()} of ${whole}` : whole.replace(/^t/, 'T')}</span>
                  {shown.length > 0 && (
                    <button style={{ ...linkBtn, fontSize: 'inherit' }} title={"Copies the names of these tags, separated by commas.\nNothing needs to be selected."}
                      onClick={() => void navigator.clipboard.writeText(tagsAsText(shown.map(t => t.tag))).then(() => 'Copied.', () => 'Couldn’t copy. Try again.').then(note => { setTagsCopied(note); window.clearTimeout(tagsCopiedTimer.current); tagsCopiedTimer.current = window.setTimeout(() => setTagsCopied(null), 2500) })}>   {/* the same text My Flickr's Copy all gives (code review, 3.31) */}
                      {shown.length === 1 ? 'Copy this tag' : `Copy all ${shown.length.toLocaleString()}`}
                    </button>
                  )}
                  {tagsCopied && <span role="status">{tagsCopied}</span>}
                </div>
                {shown.length === 0 ? <div style={s.emptyState}>{tagsFilter.trim() ? `No tags match "${tagsFilter}".` : 'No tags start with that letter.'}</div> : (
                  <div style={s.tagsList}>
                    {shown.map(t => (
                      <button key={t.tag} style={s.tagRow} title={`Show ${foundUser.realname || foundUser.username}'s photos tagged ${t.tag}`}
                        onClick={() => { setTagInput(t.tag); setTagMode('any'); setFromTags(true); setUserTab('photos'); void applySearch(undefined, { ...activeSearch, tagQuery: t.tag, tagMode: 'any' }) }}>
                        <span style={{ fontWeight: 700, minWidth: 0, overflowWrap: 'anywhere', flex: 1 }}>{t.tag}</span>
                        <span style={s.tagCount}>{countOf(t.count, 'photo')}</span>
                        <span aria-hidden="true" style={s.tagGo}>›</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            })()}
          </div>
        )}

        {userTab === 'collections' && (
          <>
            {activeDiscoverCollection !== null && (
              <div style={s.collectionBreadcrumb}>
                <button style={s.backBtn} onClick={() => {
                  if (collectionNavStack.length === 0) {
                    setActiveDiscoverCollection(null)
                  } else {
                    const prev = collectionNavStack[collectionNavStack.length - 1]
                    setCollectionNavStack(st => st.slice(0, -1))
                    setActiveDiscoverCollection(prev)
                  }
                }}>
                  <ChevronLeftIcon />{collectionNavStack.length === 0 ? 'Collections' : collectionNavStack[collectionNavStack.length - 1].title}
                </button>
                <span style={s.collectionBreadcrumbTitle}>{activeDiscoverCollection.title}</span>
              </div>
            )}
            {collectionsLoading && <div style={s.loadingState}>Loading collections…</div>}
            {collectionsError && <div style={s.errorState}>{collectionsError} <button style={{ ...linkBtn, fontSize: 'inherit' }} onClick={() => { setCollectionsError(null); void loadCollections() }}>Try again</button></div>}   {/* the tab no longer reloads on a second click (code review, 3.31) */}
            {!collectionsLoading && !collectionsError && collectionsLoaded && userCollections.length === 0 && activeDiscoverCollection === null && (
              <EmptyState title="No public collections" body="This person hasn't shared any collections publicly." />
            )}
            {activeDiscoverCollection === null && userCollections.length > 0 && (
              <div style={s.toolbarArea}>
                <NameSearch value={collQuery} onChange={setCollQuery} op={collOp} onOp={setCollOp} placeholder="Search collections…" label="Search collections" />
                <span style={s.listCount}>{collQuery.trim() ? `${userCollections.filter(c => nameMatches(c.title, collQuery, collOp)).length.toLocaleString()} of ${countOf(userCollections.length, 'collection')}` : countOf(userCollections.length, 'collection')}</span>
              </div>
            )}
            {activeDiscoverCollection === null && userCollections.length > 0 && collQuery.trim() && !userCollections.some(c => nameMatches(c.title, collQuery, collOp)) && (
              <div style={s.emptyState}>No collections match "{collQuery}".</div>
            )}
            {activeDiscoverCollection === null && userCollections.length > 0 && (
              <div style={s.collectionGrid}>
                {userCollections.filter(c => nameMatches(c.title, collQuery, collOp)).map(col => (
                  <DiscoverCollCard key={col.id} col={col} onClick={() => setActiveDiscoverCollection(col)} />
                ))}
              </div>
            )}
            {activeDiscoverCollection !== null && (() => {
              const col = activeDiscoverCollection
              const hasSubColls = col.collections.length > 0
              const hasSets = col.sets.length > 0
              if (!hasSubColls && !hasSets) {
                return <EmptyState title="This collection is empty" body="Albums added to it on Flickr will show up here." />
              }
              return (
                <>
                  {hasSubColls && (
                    <section>
                      {hasSets && <p style={s.collectionSectionLabel}>Sub-collections</p>}
                      <div style={s.collectionGrid}>
                        {col.collections.map(sub => (
                          <DiscoverCollCard key={sub.id} col={sub} onClick={() => {
                            setCollectionNavStack(prev => [...prev, col])
                            setActiveDiscoverCollection(sub)
                          }} />
                        ))}
                      </div>
                    </section>
                  )}
                  {hasSets && (
                    <section>
                      <div style={s.collectionAlbumsHeader}>
                        {hasSubColls && <p style={{ ...s.collectionSectionLabel, margin: 0 }}>Albums</p>}
                        <div style={s.collectionSizerGroup}>
                          <button
                            style={{ ...ss.densityBtn, ...(albumsViewMode === 'list' ? ss.densityBtnActive : {}) }}
                            aria-pressed={albumsViewMode === 'list'} aria-label="List view"
                            onClick={() => { setAlbumsViewMode('list'); saveAlbumViewMode('list') }}
                            title="List view"
                          ><ListIcon /></button>
                          {(['small', 'medium', 'large'] as GridSize[]).map(v => (
                            <button key={v}
                              style={{ ...ss.densityBtn, ...(albumsViewMode === v ? ss.densityBtnActive : {}) }}
                              aria-pressed={albumsViewMode === v} aria-label={v === 'small' ? 'Small grid' : v === 'medium' ? 'Medium grid' : 'Large grid'}
                              onClick={() => { setAlbumsViewMode(v as AlbumViewMode); saveAlbumViewMode(v as AlbumViewMode) }}
                              title={v === 'small' ? 'Small grid' : v === 'medium' ? 'Medium grid' : 'Large grid'}
                            ><GridIcon size={v as GridSize} /></button>
                          ))}
                        </div>
                      </div>
                      {albumsViewMode === 'list' ? (
                        <div style={s.albumListContainer}>
                          {col.sets.map(set => (
                            <button key={set.id} style={s.albumListRow}
                              onClick={() => openAlbum({ id: set.id, title: set.title, description: set.description, photoCount: 0, videoCount: 0, coverPhotoUrl: set.coverPhotoUrl ?? '' })}
                            >
                              <div style={s.albumListThumb}>
                                {set.coverPhotoUrl
                                  ? <img src={set.coverPhotoUrl} alt="" style={s.albumListThumbImg} loading="lazy" />
                                  : <div style={s.albumCoverPlaceholder} />
                                }
                              </div>
                              <div style={s.albumListInfo}>
                                <span style={s.albumTitle}>{set.title}</span>
                              </div>
                              <span style={s.albumListChevron}>›</span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div style={{ ...s.albumGrid, gridTemplateColumns: ALBUM_COLUMNS[albumsViewMode as GridSize] }}>
                          {col.sets.map(set => (
                            <div key={set.id} style={s.albumCard}
                              onClick={() => openAlbum({ id: set.id, title: set.title, description: set.description, photoCount: 0, videoCount: 0, coverPhotoUrl: set.coverPhotoUrl ?? '' })}
                            >
                              <div style={s.albumCover}>
                                {set.coverPhotoUrl
                                  ? <img src={set.coverPhotoUrl} alt="" style={s.albumCoverImg} loading="lazy" />
                                  : <div style={s.albumCoverPlaceholder} />
                                }
                              </div>
                              <div style={s.albumInfo}>
                                <span style={s.albumTitle}>{set.title}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </>
              )
            })()}
          </>
        )}
        {/* Their On This Day and Timeline: drawn once opened and kept, hidden on the other tabs, so an open month or day stays put */}
        {keptSeen.nsid === foundUser.nsid && keptSeen.onthisday && (
          <div style={userTab === 'onthisday' ? undefined : { display: 'none' }}>
            <KeptPane person={foundUser} kept={keptNow} tab="onthisday" active={findActive && userTab === 'onthisday'} jumpTo={otdJump} onOpenDay={() => undefined} onTheirDrill={theirDrill} />
          </div>
        )}
        {keptSeen.nsid === foundUser.nsid && keptSeen.timeline && (
          <div style={userTab === 'timeline' ? undefined : { display: 'none' }}>
            <KeptPane person={foundUser} kept={keptNow} tab="timeline" active={findActive && userTab === 'timeline'} jumpTo={null}
              onOpenDay={(month, day, year) => { setOtdJump({ month, day, year, nonce: Date.now() }); setUserTab('onthisday') }} onTheirDrill={theirDrill} />
          </div>
        )}
      </div>
    )
  }

  // ── Home: search + contacts
  return (
    <div style={s.container}>
      <WaveHeader>
      <div style={s.headerRow}>
        <div>
          <h2 style={s.heading}>People</h2>
          <p style={s.subheading}>Browse photos from anyone on Flickr</p>
        </div>
      </div>

      <form onSubmit={handleSearch} style={s.searchForm}>
        <input
          ref={findRef}
          style={s.searchInput}
          type="text"
          placeholder="Search people you follow, or find anyone on Flickr by username…"
          aria-label="Search people you follow, or find anyone on Flickr by username"
          value={searchQuery}
          onChange={e => { setSearchQuery(e.target.value); setSearchError(null) }}
          disabled={searching}
        />
        <button type="submit" style={s.searchBtn} disabled={searching || !searchQuery.trim()}>
          {searching ? 'Finding…' : 'Find on Flickr'}
        </button>
      </form>
      </WaveHeader>

      {searchError && <div style={s.searchError}>{searchError}</div>}

      <PeopleYouKeep people={keptPeople} onOpen={p => void openUser({ nsid: p.nsid, username: p.username, realname: p.realname, avatarUrl: p.avatarUrl })} />

      {/* The count tiles (#302, #447): each one chooses what the grid below shows. The follower tiles show only when Flickr's followers page could be read */}
      <div style={s.tilesRow}>
        {/* With followers off there is one count and nothing to choose, so it isn't a button */}
        {!FOLLOWERS_ON && !contactsFailed && <div style={{ ...s.tile, cursor: 'default' }}><span style={s.tileValue}>{contactsLoading ? 'Counting…' : contacts.length.toLocaleString()}</span><span style={s.tileLabel}>Following</span></div>}
        {FOLLOWERS_ON && <div style={s.tiles} role="group" aria-label="Choose which people to show">
          {([
            { key: 'following' as const, label: 'Following', n: contactsLoading ? null : contacts.length, show: true },
            { key: 'back' as const, label: 'Follow you back', n: mutual?.ok && !contactsLoading ? backList.length : null, show: mutual?.ok !== false },
            { key: 'notBack' as const, label: "Don't follow you back", n: mutual?.ok && !contactsLoading ? notBackList.length : null, show: mutual?.ok !== false },
            { key: 'fans' as const, label: "You don't follow back", n: mutual?.ok ? mutual.oneWay : null, show: mutual?.ok !== false }
          ]).filter(t => t.show).map(t => (
            <button key={t.key} style={{ ...s.tile, ...(shownTile === t.key ? selectedOn : {}) }} aria-pressed={shownTile === t.key} disabled={t.n === null} onClick={() => { setTile(t.key); setFansShown(FANS_STEP) }}>
              <span style={s.tileValue}>{t.n === null ? 'Counting…' : t.n.toLocaleString()}</span>
              <span style={s.tileLabel}>{t.label}</span>
            </button>
          ))}
        </div>}
        <span style={s.updated}>{counting ? 'Counting…' : <>{agoLabel(updatedAt, clock)}{updatedAt !== null && ' · '}<button style={{ ...linkBtn, fontSize: 12 }} onClick={refreshLists} disabled={contactsLoading}>Refresh</button></>}</span>
      </div>
      {mutual?.ok === false && mutual.reason !== 'off' && (
        <div style={s.followNote}>{mutual.reason === 'signedOut'
          ? 'To see who follows you, sign in to flickr.com in Settings › Flickr access.'
          : "Couldn't read who follows you from Flickr, so those counts are left out. Click Refresh to try again."}</div>
      )}

      <div style={s.contactsSection}>
        <div style={s.contactsLabel}>
          {searchQuery.trim() ? `${countOf(filteredContacts.length, TILE_ONE[shownTile], TILE_MANY[shownTile])} ${filteredContacts.length === 1 ? 'matches' : 'match'} “${searchQuery.trim()}”` : `${TILE_HEADINGS[shownTile]}${shownTile === 'following' && (contactsLoading || contactsFailed) ? '' : ` · ${tileTotal.toLocaleString()}`}`}
        </div>
        {/* The long follower list loads 50 at a time, so a search covers only those loaded; say so instead of seeming to search everyone (3.31 walk) */}
        {searchQuery.trim() && shownTile === 'fans' && fansAsContacts.length < tileTotal && (
          <div style={s.followNote}>Only the first {fansAsContacts.length.toLocaleString()} of {countOf(tileTotal, 'person', 'people')} were searched. To search more of them, clear the search and click Show more, then search again.</div>
        )}
        {contactsLoading && <div style={s.loadingState}>Loading the people you follow…</div>}
        {!contactsLoading && contactsFailed && (
          <div style={s.emptyState}>Couldn't load the people you follow. Check your internet connection, then click <button style={{ background: 'none', border: 'none', color: 'var(--ff-blue)', cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline', padding: 0 }} onClick={() => setContactsTry(n => n + 1)}>Try again</button>.</div>
        )}
        {!contactsLoading && !contactsFailed && shownTile === 'following' && contacts.length === 0 && (
          <EmptyState title="You're not following anyone yet" body="People you follow on Flickr will show up here. You can also find someone by username above." />
        )}
        {!contactsLoading && filteredContacts.length === 0 && tileList.length > 0 && searchQuery.trim() && (
          <div style={s.emptyState}>{shownTile === 'following' ? `No one you follow matches "${searchQuery}". Click Find on Flickr to search everyone.` : `No one here matches "${searchQuery}".`}</div>
        )}
        {filteredContacts.length > 0 && (
          <div style={s.contactsGrid}>
            {filteredContacts.map(c => (
              <ContactCard key={c.nsid} contact={c} onClick={() => openContact(c)} />
            ))}
          </div>
        )}
        {shownTile === 'fans' && fans.loading && <div style={s.followNote}>Loading…</div>}
        {shownTile === 'fans' && fans.failed && <div style={s.followNote}>Couldn't read more of your followers from Flickr. <button style={{ ...linkBtn, fontSize: 12 }} onClick={() => setFans(f => ({ ...f, failed: false }))}>Try again</button></div>}
        {shownTile === 'fans' && !fans.loading && !fans.failed && mutual?.ok && fansShown < mutual.oneWay && fans.people.length >= fansShown && !searchQuery.trim() && (
          <button style={{ ...quietBtn, alignSelf: 'center' }} onClick={() => setFansShown(n => n + FANS_STEP)}>Show more</button>
        )}
        {(shownTile === 'back' || shownTile === 'notBack' || shownTile === 'fans') && mutual?.ok && (
          <div style={s.followNote}>{shownTile === 'fans' ? 'Newest first. ' : ''}From your followers page on Flickr. To follow or unfollow someone, open their page on Flickr.</div>
        )}
      </div>
    </div>
  )
}

/** The search box of My Flickr's Albums and Collections: how to match, the text, and a clear button (#533). */

function ContactCard({ contact, onClick }: { contact: DiscoverContact; onClick: () => void }): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  // A real button, so Tab reaches it and screen readers say what it opens (#302)
  return (
    <button
      type="button"
      aria-label={`Open ${contact.realname || contact.username}`}
      style={{ ...s.contactCard, ...(hovered ? s.contactCardHover : {}) }}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <img
        src={contact.avatarUrl}
        alt={contact.username}
        style={s.contactAvatar}
        onError={(e) => { e.currentTarget.src = 'https://www.flickr.com/images/buddyicon.gif' }}
      />
      <span style={s.contactName}>{contact.realname || contact.username}</span>
      {contact.realname && <span style={s.contactHandle}>@{contact.username}</span>}
    </button>
  )
}

function CollectionStackIcon(): React.JSX.Element {
  return (
    <svg width="54" height="44" viewBox="0 0 54 44" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="14" y="14" width="38" height="28" rx="5" fill="var(--ff-text-muted)" stroke="var(--ff-shadow-soft)" strokeWidth="1.5"/>
      <rect x="8"  y="8"  width="38" height="28" rx="5" fill="var(--ff-text-muted)" stroke="var(--ff-shadow-soft)" strokeWidth="1.5"/>
      <rect x="2"  y="2"  width="38" height="28" rx="5" fill="var(--ff-white)" stroke="var(--ff-shadow-soft)" strokeWidth="1.5"/>
    </svg>
  )
}

function DiscoverCollCard({ col, onClick }: { col: FlickrCollection; onClick: () => void }): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  const albumCount = col.sets.length
  const subCount = col.collections.length
  const hasCover = col.coverUrls && col.coverUrls.length > 0
  return (
    <button
      style={{ ...s.collectionCard, ...(hovered ? s.collectionCardHover : {}) }}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div style={s.collectionIconArea}>
        {hasCover ? (
          <div style={s.collectionCollage}>
            {[0, 1, 2, 3].map(i => col.coverUrls[i % col.coverUrls.length]).map((url, i) => (
              <img key={i} src={url} alt="" style={s.collectionCollageCell} />
            ))}
          </div>
        ) : (
          <CollectionStackIcon />
        )}
      </div>
      <div style={s.collectionCardInfo}>
        <span style={s.collectionCardTitle}>{col.title}</span>
        <div style={s.collectionChips}>
          {albumCount > 0 && <span style={s.collectionChip}>{albumCount} album{albumCount !== 1 ? 's' : ''}</span>}
          {subCount > 0 && <span style={s.collectionChip}>{subCount} sub-collection{subCount !== 1 ? 's' : ''}</span>}
        </div>
      </div>
    </button>
  )
}

const s: Record<string, React.CSSProperties> = {
  container: { display: 'flex', flexDirection: 'column', gap: '16px', padding: `0 ${DISCOVER_GUTTER}px 32px` },
  stickyHeader: { position: 'sticky' as const, top: 0, zIndex: 'var(--ff-z-sticky)', background: 'var(--ff-surface)', display: 'flex', flexDirection: 'column' as const },
  headerRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', paddingTop: '16px', paddingBottom: '8px' },
  heading: { ...headingScreen },
  subheading: { margin: '4px 0 0', fontSize: '13px', color: 'var(--ff-text-secondary)' },
  backBtn: { ...linkBtn, fontSize: '14px', flexShrink: 0, display: 'flex', alignItems: 'center', gap: '4px' },
  selectBtn: { ...quietBtn, flexShrink: 0, display: 'flex', alignItems: 'center', gap: '6px' },
  searchForm: { display: 'flex', gap: '8px' },
  searchInput: {
    flex: 1, height: '36px', borderRadius: '8px', border: '1px solid var(--ff-line-strong)',
    padding: '0 12px', fontSize: '14px', outline: 'none',
  },
  searchBtn: { ...primaryBtn, height: '36px', padding: '0 16px', borderRadius: '8px', fontSize: '14px', flexShrink: 0 },
  searchError: { color: 'var(--ff-error)', fontSize: '13px' },
  contactsSection: { display: 'flex', flexDirection: 'column', gap: '12px' },
  followLabel: { fontSize: '12px', color: 'var(--ff-navy)', fontWeight: 700 },
  tagsTab: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px 0' },
  tagsControls: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' },
  letterStrip: { display: 'flex', gap: '4px', flexWrap: 'wrap' },
  letterBtn: { ...chipLabel, minWidth: '28px', padding: '2px 8px', fontSize: '12px', cursor: 'pointer', border: 'none', background: 'var(--ff-grey-100)', borderRadius: '6px' },
  listCount: { fontSize: '13px', color: 'var(--ff-text-secondary)' },
  tagsFilter: { flex: 1, minWidth: 0, border: '1px solid var(--ff-border)', borderRadius: '8px', padding: '6px 12px' },
  tagsSearch: { display: 'flex', gap: '8px', alignItems: 'center', flex: '1 1 360px', maxWidth: '640px', position: 'relative' },
  clearX: { border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ff-text-secondary)', padding: '4px' },
  letterCount: { marginLeft: '4px', color: 'var(--ff-text-secondary)', fontVariantNumeric: 'tabular-nums' },
  tagsCountLine: { display: 'flex', gap: '12px', alignItems: 'baseline', fontSize: '13px', color: 'var(--ff-text-secondary)' },
  tagGo: { flex: 'none', color: 'var(--ff-text-secondary)' },
  tagsList: { display: 'flex', flexDirection: 'column', gap: '4px' },   // one column of rows, like My Flickr's Tags: tiles zigzagged when sorted
  tagRow: { ...quietBtn, display: 'flex', alignItems: 'baseline', gap: '12px', padding: '6px 12px', fontSize: '13px', textAlign: 'left' },
  tagCount: { flex: 'none', color: 'var(--ff-text-secondary)', fontVariantNumeric: 'tabular-nums' },   // never squeezed by a long tag, which wraps instead
  tilesRow: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', margin: '0 0 12px' },
  tiles: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
  tile: { ...quietBtn, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', minWidth: '120px', padding: '8px 12px', textAlign: 'left' },
  tileValue: { fontSize: '18px', fontWeight: 700, color: 'var(--ff-navy)', lineHeight: 1.1 },
  tileLabel: { fontSize: '12px', color: 'var(--ff-text-secondary)' },
  updated: { fontSize: '12px', color: 'var(--ff-text-secondary)' },
  followNote: { fontSize: '12px', color: 'var(--ff-text-secondary)', margin: '0 0 8px' },
  contactsLabel: { fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ff-text-secondary)' },
  contactsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))',
    gap: '12px',
  },
  contactCard: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px',
    padding: '12px 8px', borderRadius: '8px', cursor: 'pointer',
    border: '1px solid transparent', background: 'transparent', font: 'inherit', color: 'inherit',
  },
  contactCardHover: { background: 'var(--ff-cream)', border: '1px solid var(--ff-border)' },
  contactAvatar: { width: '52px', height: '52px', borderRadius: '50%', objectFit: 'cover' },
  contactName: { fontSize: '12px', fontWeight: 400, color: 'var(--ff-text)', textAlign: 'center', lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' },
  contactHandle: { fontSize: '11px', color: 'var(--ff-text-secondary)', textAlign: 'center', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' },
  userTabBar: { display: 'flex', gap: '0', borderBottom: '1px solid var(--ff-border)', marginBottom: '0' },
  userTabBtn: {
    ...tabMark,
    background: 'none', border: 'none', borderBottom: '2px solid transparent',
    padding: '8px 16px', cursor: 'pointer', fontSize: '14px', fontWeight: 400,
    color: 'var(--ff-text-secondary)', marginBottom: '0px', outline: 'none',
  },
  userTabActive: { borderBottom: '2px solid var(--ff-pink)', color: 'var(--ff-pink)' },
  userAvatar: { width: '48px', height: '48px', borderRadius: '50%', objectFit: 'cover', flexShrink: 0 },
  userName: { fontSize: '16px', fontWeight: 700, color: 'var(--ff-text)' },
  userHandle: { fontSize: '12px', color: 'var(--ff-text-secondary)' },
  toolbarArea: {
    display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' as const,
    padding: '8px 0 6px', backgroundColor: 'var(--ff-grey-100)',
    borderBottom: '1px solid var(--ff-border)',
    marginLeft: '-16px', marginRight: '-16px',
    paddingLeft: '16px', paddingRight: '16px',
  },
  drawerInput: {
    border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '4px 8px',
    fontSize: '12px', outline: 'none', minWidth: '140px',
  },
  dateInput: {
    border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '4px 8px',
    fontSize: '12px', outline: 'none', cursor: 'pointer',
  },
  dateSep: { fontSize: '12px', color: 'var(--ff-text-secondary)' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '4px' },
  albumGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
    gap: '16px',
  },
  albumCard: { cursor: 'pointer', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--ff-border)' },
  albumCover: { aspectRatio: '1', overflow: 'hidden', background: 'var(--ff-grey-100)' },
  albumCoverImg: { width: '100%', height: '100%', objectFit: 'cover' },
  albumCoverPlaceholder: { width: '100%', height: '100%', background: 'var(--ff-border)' },
  albumInfo: { padding: '8px 8px', display: 'flex', flexDirection: 'column', gap: '2px' },
  albumTitle: { fontSize: '13px', fontWeight: 400, color: 'var(--ff-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  albumMeta: { fontSize: '11px', color: 'var(--ff-text-secondary)' },
  albumListContainer: { display: 'flex', flexDirection: 'column' },
  albumListRow: { display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 16px', background: 'var(--ff-surface)', border: 'none', borderBottom: '1px solid var(--ff-warm)', cursor: 'pointer', textAlign: 'left', width: '100%' },
  albumListThumb: { width: '44px', height: '44px', borderRadius: '6px', overflow: 'hidden', background: 'var(--ff-grey-100)', flexShrink: 0 },
  albumListThumbImg: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  albumListInfo: { flex: 1, display: 'flex', flexDirection: 'column', gap: '2px', overflow: 'hidden', minWidth: 0 },
  albumListChevron: { fontSize: '18px', color: 'var(--ff-text-muted)', flexShrink: 0, lineHeight: 1 },
  loadMoreRow: { display: 'flex', justifyContent: 'center', paddingTop: '8px' },
  loadMoreBtn: { padding: '8px 24px', borderRadius: '8px', border: '1px solid var(--ff-line-strong)', background: 'var(--ff-surface)', cursor: 'pointer', fontSize: '13px', color: 'var(--ff-text)' },
  loadingState: { textAlign: 'center', color: 'var(--ff-text-secondary)', fontSize: '14px', paddingTop: '48px' },
  errorState: { textAlign: 'center', color: 'var(--ff-error)', fontSize: '14px', paddingTop: '48px' },
  emptyState: { textAlign: 'center', color: 'var(--ff-text-secondary)', fontSize: '14px', paddingTop: '48px' },
  // Collections tab
  collectionGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '16px', marginBottom: '16px' },
  collectionCard: { display: 'block', width: '100%', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: '12px', overflow: 'hidden', cursor: 'pointer', textAlign: 'left' as const, padding: 0 },
  collectionCardHover: { background: 'var(--ff-cream)' },
  collectionIconArea: { width: '100%', aspectRatio: '1', background: 'var(--ff-grey-100)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' as const },
  collectionCollage: { position: 'absolute' as const, inset: 0, display: 'grid', gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr 1fr' },
  collectionCollageCell: { width: '100%', height: '100%', objectFit: 'cover' as const, display: 'block' },
  collectionCardInfo: { padding: '8px 12px', display: 'flex', flexDirection: 'column' as const, gap: '4px' },
  collectionCardTitle: { fontSize: '13px', fontWeight: 700, color: 'var(--ff-text)', whiteSpace: 'nowrap' as const, overflow: 'hidden', textOverflow: 'ellipsis' },
  collectionChips: { display: 'flex', gap: '4px', flexWrap: 'wrap' as const },
  collectionChip: { ...chipLabel },
  collectionSectionLabel: { fontSize: '11px', fontWeight: 700, color: 'var(--ff-text-secondary)', textTransform: 'uppercase' as const, letterSpacing: '0.06em', margin: '0 0 12px 0' },
  collectionAlbumsHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' },
  collectionSizerGroup: { display: 'flex', gap: '2px', marginLeft: 'auto' },
  collectionBreadcrumb: { display: 'flex', alignItems: 'center', gap: '8px', paddingBottom: '4px' },
  collectionBreadcrumbTitle: { fontSize: '14px', color: 'var(--ff-text-secondary)' },
}
