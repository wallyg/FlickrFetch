import { SR_ONLY } from '../ui/StatusDot'
import React, { useState, useEffect, useCallback, useRef } from 'react'
import { countOf } from '../../shared/counts'
import ErrorBoundary from '../ui/ErrorBoundary'
import Dialog from '../ui/Dialog'
import ScreenTop from '../ui/ScreenTop'
import MoreMenu from '../ui/MoreMenu'
import { tabMark, linkBtn, primaryBtn, quietBtn, smallBtn, toolbarBtn, headingCard, headingDialog } from '../ui/kit'
import Icon from '../ui/Icon'
import { useRememberScroll } from '../hooks/useRememberScroll'
import MapPanel from '../components/MapPanel'
import type { RangeOpts } from '../components/DateFilterBar'
import type { PrivacyFilter } from '../components/PhotoGridShared'
import BatchEditButton from '../components/BatchEditButton'
import AddTagCard from '../components/AddTagCard'
import EditTagCard, { type PhotoSelection } from '../components/EditTagCard'
import { OPEN_TAG_CHECK, type TagCheckAsk } from '../ui/openTagCheck'
import { collectionAlbums } from '../../shared/collections'
import type { FlickrUser, FlickrPhoto, FlickrAlbum, FlickrCollection, FlickrSet, BatchProgress, TagMode, MapArrival, AlbumFitPhoto, AuditCategory } from '../../shared/types'
import PhotoGrid from '../components/PhotoGrid'
import PhotoDetail from '../components/PhotoDetail'
import { retitled, useTextNews } from '../ui/textBus'
import SettingsModal from '../components/SettingsModal'
import type { SettingsTab } from '../components/SettingsModal'
import AlbumList from '../components/AlbumList'
import AlbumPhotoGrid from '../components/AlbumPhotoGrid'
import CollectionList from '../components/CollectionList'
import CollectionDetail from '../components/CollectionDetail'
import TagsPanel from '../components/TagsPanel'
import CleanupPanel from '../components/CleanupPanel'
import OnThisDayPanel from '../components/OnThisDayPanel'
import TimelinePanel from '../components/TimelinePanel'
import OnThisDayCard from '../components/OnThisDayCard'
import DownloadQueueBar from '../components/DownloadQueueBar'
import AboutModal from '../components/AboutModal'
import AppHealthModal from '../components/AppHealthModal'
import FreeAccountBanner from '../components/FreeAccountBanner'
import DownloadConfirmModal, { type PendingDownload, type DownloadChoices } from '../components/DownloadConfirmModal'
import HistoryPanel from '../components/HistoryPanel'
import { onHistoryAsked } from '../ui/historyBus'
import EditQueueButton from '../components/EditQueue'
import SmartDownloadButton from '../components/SmartDownloadButton'
import DiscoverPage from './DiscoverPage'
import { electronSupport } from '../../shared/electronSupport'
import PhotoPeek, { DRILL_EVENT, type DrillRequest } from '../components/PhotoPeek'
import SignOutDialog, { OPEN_REMOVE_DATA } from '../components/SignOutDialog'
import { BackupDialog, RestoreDialog, OPEN_BACKUP, OPEN_RESTORE } from '../components/DataBackupDialogs'


// A dot on the button says something is waiting; its words go into the button's name and hover text, so the dot isn't the only sign (Clara C10, 3.37)
function IconBtn({ label, onClick, children, badge, badgeNote, showLabel }: { label: string; onClick: () => void; children: React.ReactNode; badge?: boolean; badgeNote?: string; showLabel?: boolean }) {
  const [hovered, setHovered] = React.useState(false)
  const named = badge && badgeNote ? `${label} · ${badgeNote}` : label
  return (
    <div style={{ position: 'relative', flexShrink: 0 }}>
      <button
        style={{ ...styles.iconButton, ...(showLabel ? styles.iconButtonLabeled : {}) }}
        aria-label={named}
        title={showLabel && badge && badgeNote ? named : undefined}
        onClick={onClick}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        {children}
        {showLabel && <span style={styles.iconButtonLabel}>{label}</span>}
      </button>
      {badge && <span style={styles.updateBadge} />}
      {hovered && !showLabel && (
        <div style={styles.iconTooltip}>{named}</div>
      )}
    </div>
  )
}

type Room = 'small' | 'middle' | 'wide'
const roomFor = (width: number): Room => (width < 660 ? 'small' : width < 960 ? 'middle' : 'wide')   // changes only at the steps, so resizing the window doesn't redraw the page each time

type MainView = 'photostream' | 'tags' | 'cleanup' | 'onthisday' | 'timeline' | 'map' | 'albums' | 'album-detail' | 'collections' | 'collection-detail' | 'photo-detail'

interface MainPageProps {
  user: FlickrUser
  onSignOut: (removeData?: boolean) => Promise<void>
}

export default function MainPage({ user, onSignOut }: MainPageProps): React.JSX.Element {
  const displayName = user.realname || user.username
  const [appMode, setAppMode] = useState<'you' | 'discover'>('you')
  const [showAvatarPopover, setShowAvatarPopover] = useState(false)
  // Esc closes the account menu and nothing behind it, and the keyboard goes back to its button, as on every other menu (Tess, 3.44)
  useEffect(() => {
    if (!showAvatarPopover) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault(); e.stopPropagation(); setShowAvatarPopover(false)
      document.querySelector<HTMLElement>('[data-focus-account]')?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [showAvatarPopover])
  const [view, setView] = useState<MainView>('photostream')
  // Each tab keeps how far you had scrolled when you click away and come back
  const youMainRef = useRef<HTMLElement | null>(null)
  const discoverMainRef = useRef<HTMLElement | null>(null)
  useRememberScroll(youMainRef, `${appMode}|${view}`)
  useRememberScroll(discoverMainRef, appMode)
  const [selectedAlbum, setSelectedAlbum] = useState<FlickrAlbum | null>(null)
  const [photoDetailIndex, setPhotoDetailIndex] = useState<number | null>(null)
  const [photoDetailSource, setPhotoDetailSource] = useState<'photostream' | 'album'>('photostream')
  const [photoDetailReturnView, setPhotoDetailReturnView] = useState<MainView>('photostream')
  const [detailSnapshot, setDetailSnapshot] = useState<{ photos: FlickrPhoto[]; name: string } | null>(null)   // set by Back to the photo (3.32 UAT)
  const [photostreamPageInfo, setPhotostreamPageInfo] = useState<{ page: number; pages: number } | null>(null)
  const [albumPageInfo, setAlbumPageInfo] = useState<{ page: number; pages: number } | null>(null)
  const [photostreamSort, setPhotostreamSort] = useState('date-posted-desc')
  const [fetchingMoreDetail, setFetchingMoreDetail] = useState(false)
  const waitingToAdvanceRef = useRef(false)
  const [showSettings, setShowSettings] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab | undefined>(undefined)   // which tab Settings opens on
  const openSettings = (tab?: SettingsTab): void => { setSettingsTab(tab); setShowSettings(true) }
  const [showHistory, setShowHistory] = useState(false)
  const [updateVersion, setUpdateVersion] = useState<string | null>(null)
  const [albumsVisited, setAlbumsVisited] = useState(false)
  const [collectionsVisited, setCollectionsVisited] = useState(false)
  const [tagsVisited, setTagsVisited] = useState(false)
  const [cleanupVisited, setCleanupVisited] = useState(false)
  // Which tab a 'View photos' search came from, so the Photostream's back link returns there
  const [tagBackView, setTagBackView] = useState<'tags' | 'cleanup' | 'photo'>('tags')
  const [onThisDayVisited, setOnThisDayVisited] = useState(false)
  const [timelineVisited, setTimelineVisited] = useState(false)
  const [mapVisited, setMapVisited] = useState(false)
  // Every screen that opens the Map does it one way (#305): its filters replace the Map's, the map fits the photos (or goes to the mark),
  // and "Back to …" stays while you stay on the Map. Leaving the Map any other way drops the way back.
  const [mapArrival, setMapArrival] = useState<MapArrival | null>(null)
  const [mapBack, setMapBack] = useState<{ label: string; view: MainView } | null>(null)
  const openMap = (a: Omit<MapArrival, 'nonce'>, back: { label: string; view: MainView }): void => { setMapArrival({ ...a, nonce: Date.now() }); setMapVisited(true); setMapBack(back); setView('map') }
  const showOnMap = (lat: number, lon: number): void => openMap({ from: 'Health Check', filter: {}, mark: { lat, lon } }, { label: 'Health Check', view: 'cleanup' })
  useEffect(() => { if (view !== 'map') setMapBack(null) }, [view])
  // A finished download that came down smaller than the Original: open Health Check > Backup > Saved smaller than the original (#126)
  const [backupRequest, setBackupRequest] = useState<{ list: 'smaller' | 'videos'; nonce: number } | null>(null)
  const showSmaller = (): void => { setBackupRequest({ list: 'smaller', nonce: Date.now() }); setCleanupVisited(true); setView('cleanup') }
  // The save window's Go to Video originals (#453)
  useEffect(() => window.flickrAPI.onOpenVideoOriginals(() => { setAppMode('you'); setBackupRequest({ list: 'videos', nonce: Date.now() }); setCleanupVisited(true); setView('cleanup') }), [])
  // Set by 'Open in Photostream' in On This Day or the Timeline; the photostream applies it as a date range
  const [dateSearchRequest, setDateSearchRequest] = useState<{ from: string; to: string; privacy?: PrivacyFilter; media?: 'photo' | 'video'; tag?: string; backLabel?: string; dateField?: 'taken' | 'posted'; nonce: number } | null>(null)
  const handledDateSearch = useRef(0)
  const [dateBackView, setDateBackView] = useState<'onthisday' | 'timeline' | 'cleanup' | 'photo'>('onthisday')
  const [otdJump, setOtdJump] = useState<{ month: number; day: number; year?: number; nonce: number } | null>(null)
  // In a narrow window the sub-tab row tightens (smaller text and gaps) so all eight labels still fit on one line
  const [tight, setTight] = useState(typeof window !== 'undefined' && window.innerWidth < 860)
  // Under 660 px the top bar is full: History and Settings show only their icons (the name appears on hover) so the account button stays on screen.
  // With the words the bar needs about 630 to 650 px (measured from the owner's screenshots at 564 and 764 pt).
  // With the tag-edit button there too it needs about 300 px more, so they go to icons sooner (Clara, 3.40)
  const [room, setRoom] = useState<Room>(typeof window !== 'undefined' ? roomFor(window.innerWidth) : 'wide')
  const [pillShown, setPillShown] = useState(false)
  const compactHeader = room === 'small' || (room === 'middle' && pillShown)
  const snug = room === 'small' && pillShown ? { padding: '0 8px' } : {}   // the narrowest window: less space around the name and the two tabs, so the button keeps a few words
  useEffect(() => {
    const watch = (): void => { setTight(window.innerWidth < 860); setRoom(roomFor(window.innerWidth)) }
    window.addEventListener('resize', watch)
    return () => window.removeEventListener('resize', watch)
  }, [])
  const tabStyle: React.CSSProperties = tight ? { ...styles.tab, padding: '8px 8px', fontSize: '13px' } : styles.tab
  const [dataKey, setDataKey] = useState(0)   // changes when a scan finishes, so On This Day, the Timeline and the card look again
  // Set when a tag is clicked in the photo detail while viewing an album; the album grid filters itself to it
  const [albumTagRequest, setAlbumTagRequest] = useState<{ tag: string; nonce: number } | null>(null)
  // Which of those requests the grids have already applied (a grid that remounts must not replay an old one)
  const handledTagSearch = useRef(0)
  const handledAlbumTag = useRef(0)
  // Set when 'View photos' is pressed in the Tags tab; the photostream applies it as a tag search
  const [tagSearchRequest, setTagSearchRequest] = useState<{ tags: string[]; mode: TagMode; nonce: number } | null>(null)
  const [collectionPath, setCollectionPath] = useState<FlickrCollection[]>([])
  const [albumDetailOrigin, setAlbumDetailOrigin] = useState<'albums' | 'collections' | 'cleanup'>('albums')
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null)
  const [completedBatches, setCompletedBatches] = useState<BatchProgress[]>([])
  const prevProgressRef = useRef<BatchProgress | null>(null)
  const dismissedRef = useRef(false)   // the ended download was closed with ×, so it isn't put back into the list when the next one starts
  const [aboutVersion, setAboutVersion] = useState<string | null>(null)
  const [isAppOwner, setIsAppOwner] = useState(false)   // the App health screen is for the app's owner only (#314); the main process decides
  const [showAppHealth, setShowAppHealth] = useState(false)
  useEffect(() => { void window.flickrAPI.isAppOwner().then(setIsAppOwner).catch(() => setIsAppOwner(false)) }, [user.nsid])
  // App health has a note when the Electron the app is built on stops getting security fixes soon, or has (#419): a dot on the avatar says so
  const [upkeepNote, setUpkeepNote] = useState(false)
  useEffect(() => {
    if (!isAppOwner) { setUpkeepNote(false); return }
    void window.flickrAPI.getAppHealth()
      .then(h => setUpkeepNote(!!h && electronSupport(h.electron, new Date()).state !== 'ok'))
      .catch(() => setUpkeepNote(false))
  }, [isAppOwner])
  // Album select state — independent from photostream so tab-switching preserves each
  const [albumSelectMode, setAlbumSelectMode] = useState(false)
  const [albumSelectedIds, setAlbumSelectedIds] = useState<Set<string>>(new Set())
  // Opening an album from Health Check starts it fresh, even when it is the album already open: no ticks or filters left from before (#351)
  // How many of the open album's photos have a location, from the library list: Show on the Map is off when none do (Clara, 3.31 UAT).
  // null while unknown (the album isn't in the library list yet), and then the button stays on
  const [albumLocated, setAlbumLocated] = useState<number | null>(null)
  const [albumFreshOpen, setAlbumFreshOpen] = useState(0)
  // In a narrow window the album header's buttons turn to icons first, as Health Check's toolbar does; wrapping is the last resort (3.31 UAT)
  const [albumHeaderW, setAlbumHeaderW] = useState(10000)
  const albumHeaderObs = useRef<ResizeObserver | null>(null)
  const albumHeaderRef = useCallback((el: HTMLDivElement | null) => {
    albumHeaderObs.current?.disconnect(); albumHeaderObs.current = null
    if (!el) return
    setAlbumHeaderW(el.clientWidth)
    const ro = new ResizeObserver(() => setAlbumHeaderW(el.clientWidth))
    ro.observe(el); albumHeaderObs.current = ro
  }, [])
  const albumIconsOnly = albumHeaderW < 1000
  const shownAlbumId = selectedAlbum?.id ?? null
  useEffect(() => {
    setAlbumLocated(null)
    if (!shownAlbumId) return
    let live = true
    void window.flickrAPI.getAlbumMediaCounts(shownAlbumId).then(c => {
      if (!live || c.photos + c.videos === 0) return
      setAlbumLocated(c.located)
      // An album opened from a collection arrives with no count, and Download then said "No items" (#544): fill it in from the library list
      setSelectedAlbum(a => (a && a.id === shownAlbumId && a.photoCount + a.videoCount === 0 ? { ...a, photoCount: c.photos, videoCount: c.videos } : a))
    }).catch(() => undefined)
    return () => { live = false }
  }, [shownAlbumId])
  const [albumLastClickedId, setAlbumLastClickedId] = useState<string | null>(null)
  // Photostream select state
  const [photostreamSelectMode, setPhotostreamSelectMode] = useState(false)
  const [removeHint, setRemoveHint] = useState<string | null>(null)   // opened by Remove this tag from some photos…: the select bar says what to do next (Clara C4)
  const [photostreamSelectedIds, setPhotostreamSelectedIds] = useState<Set<string>>(new Set())
  const [photostreamLastClickedId, setPhotostreamLastClickedId] = useState<string | null>(null)
  const [loadedAlbumPhotos, setLoadedAlbumPhotos] = useState<FlickrPhoto[]>([])
  const [loadedPhotostreamPhotos, setLoadedPhotostreamPhotos] = useState<FlickrPhoto[]>([])
  const [pendingDownload, setPendingDownload] = useState<PendingDownload | null>(null)
  const [settingsKey, setSettingsKey] = useState(0)
  const [albumFilteredPhotos, setAlbumFilteredPhotos] = useState<FlickrPhoto[]>([])
  const [photostreamFilteredPhotos, setPhotostreamFilteredPhotos] = useState<FlickrPhoto[]>([])
  // Remove a tag from only the selected photos (#560): the tags each grid is filtered to name the tag on the button, and the card it opens
  const [photostreamTagFilter, setPhotostreamTagFilter] = useState<string[]>([])
  const [albumTagFilter, setAlbumTagFilter] = useState<string[]>([])
  const [removeFrom, setRemoveFrom] = useState<(PhotoSelection & { clear: () => void }) | null>(null)
  const [addTo, setAddTo] = useState<{ ids: string[]; clear: () => void } | null>(null)   // Add a tag to N photos… (#684)
  const addTagButton = (ids: Set<string>, clear: () => void): React.JSX.Element => (
    <button style={styles.selectButton} title="Type a tag and see the photos first. Every other tag stays, and Undo can take it off again." onClick={() => setAddTo({ ids: [...ids], clear })}>{`Add a tag to ${countOf(ids.size, 'photo')}…`}</button>
  )
  // Fix in Health Check, from a tag's menu (#617): goes to Health Check and opens that tag list
  const [tagCheckRequest, setTagCheckRequest] = useState<(TagCheckAsk & { nonce: number }) | null>(null)
  useEffect(() => {
    const open = (e: Event): void => { const ask = (e as CustomEvent<TagCheckAsk>).detail; setCleanupVisited(true); setView('cleanup'); setTagCheckRequest(r => ({ ...ask, nonce: (r?.nonce ?? 0) + 1 })) }
    window.addEventListener(OPEN_TAG_CHECK, open)
    return () => window.removeEventListener(OPEN_TAG_CHECK, open)
  }, [])
  const removeTagButton = (ids: Set<string>, tags: string[], clear: () => void): React.JSX.Element => {
    const tag = tags.length === 1 ? tags[0] : undefined
    const label = tag ? `Remove ${tag} from ${countOf(ids.size, 'photo')}…` : `Remove a tag from ${countOf(ids.size, 'photo')}…`
    return <button style={styles.removeTagButton} title={tag ? `Takes ${tag} off only the selected photos. You see what changes first, and can undo it.` : 'Choose a tag to take off only the selected photos. You see what changes first, and can undo it.'}
      onClick={() => setRemoveFrom({ ids: [...ids], ...(tag ? { tag } : {}), clear })}><span style={styles.removeTagLabel}>{label}</span></button>
  }
  const [albumMediaFilter, setAlbumMediaFilter] = useState<'all' | 'photo' | 'video'>('all')
  const [albumExtraFilters, setAlbumExtraFilters] = useState(false)
  const [photostreamFiltersActive, setPhotostreamFiltersActive] = useState(false)
  const [albumPrivacyFilter, setAlbumPrivacyFilter] = useState<PrivacyFilter>('all')
  const [resetError, setResetError] = useState<string | null>(null)
  const handleResetRecords = useCallback(async () => {
    if (!selectedAlbum) return
    setResetError(null)
    try {
      const allIds: string[] = []
      let page = 1
      let hasMore = true
      while (hasMore) {
        const result = await window.flickrAPI.getAlbumPhotos(selectedAlbum.id, page)
        allIds.push(...result.photos.map((p: { id: string }) => p.id))
        hasMore = page < result.pages
        page++
      }
      if (allIds.length > 0) await window.flickrAPI.deletePhotoRecords(allIds)
      setShowResetConfirm(false)
    } catch {
      // The box stays open and says so, so nothing looks done when it was not
      setResetError('Couldn\u2019t reset the records. Check your connection and try again.')
    }
  }, [selectedAlbum])

  const handleBatchDismiss = useCallback(() => { dismissedRef.current = true; setBatchProgress(null) }, [])
  const handleStackedDismiss = useCallback((idx: number) => setCompletedBatches(prev => prev.filter((_, i) => i !== idx)), [])
  const triedRef = useRef<Set<string>>(new Set())   // the downloads Try again was pressed for, by number: two albums can have the same name
  const handleTriedAgain = useCallback((id: string) => { triedRef.current.add(id); setCompletedBatches(prev => prev.filter(b => !(b.tryAgainId === id && b.status === 'error' && !b.total))) }, [])
  const handleDismissAll = useCallback(() => {
    setCompletedBatches([])
    setBatchProgress(prev => { if (prev && prev.status !== 'running') { dismissedRef.current = true; return null } return prev })
  }, [])
  const [photostreamRefreshKey, setPhotostreamRefreshKey] = useState(0)
  const [showAlbumOverflow, setShowAlbumOverflow] = useState(false)
  const [showResetConfirm, setShowResetConfirm] = useState(false)
  const [showSignOutConfirm, setShowSignOutConfirm] = useState<false | 'choose' | 'remove'>(false)   // the Sign out box, or its remove-data step (#538)
  const [dataBox, setDataBox] = useState<null | 'backup' | 'restore'>(null)   // Back up or Restore your FlickrFetch data (#578)
  const [collectionToDownload, setCollectionToDownload] = useState<FlickrCollection | null>(null)
  const [collectionNote, setCollectionNote] = useState<string | null>(null)   // what the last "Download all albums" did, when it did less than asked
  useEffect(() => window.flickrAPI.onTagScanProgress(p => { if (p.phase === 'done') setDataKey(k => k + 1) }), [])
  useEffect(() => window.flickrAPI.onOpenOnThisDay(() => { setAppMode('you'); setOnThisDayVisited(true); setView('onthisday') }), [])

  useEffect(() => {
    const unsubscribe = window.flickrAPI.onBatchProgress((p) => {
      const prev = prevProgressRef.current
      // A download that ended (finished or canceled) is stamped when it ends, not when the next one starts, and stays in the list (#479)
      // One that couldn't start ends too, and stays there with its Try again (#350). Nothing is sent about a download after its last word, so
      // whatever comes next is another one
      if (p.status !== 'running') p = { ...p, completedAt: Date.now() }
      const sameAgain = prev?.status === 'error' && !prev.total && !!prev.tryAgainId && triedRef.current.has(prev.tryAgainId)   // tried again: the new one takes its place
      if (prev && prev.status !== 'running' && !dismissedRef.current && !sameAgain) setCompletedBatches(old => [prev, ...old])
      dismissedRef.current = false
      prevProgressRef.current = p
      setBatchProgress(p)
    })
    return unsubscribe
  }, [])
  // The queue changed while the next download was still reading its list: only the queue is redrawn
  useEffect(() => window.flickrAPI.onBatchQueue(q => setBatchProgress(prev => (prev ? { ...prev, ...q } : prev))), [])

  // Auto-advance when new photos arrive after fetch-more was triggered at end of list
  useEffect(() => {
    if (!waitingToAdvanceRef.current || photoDetailIndex === null) return
    const photos = photoDetailSource === 'photostream' ? loadedPhotostreamPhotos : loadedAlbumPhotos
    if (photoDetailIndex < photos.length - 1) {
      waitingToAdvanceRef.current = false
      setPhotoDetailIndex(prev => (prev !== null ? prev + 1 : prev))
    }
  }, [loadedPhotostreamPhotos, loadedAlbumPhotos, photoDetailIndex, photoDetailSource])

  useEffect(() => {
    const unsubscribe = window.flickrAPI.onShowAbout((data) => setAboutVersion(data.version))
    return unsubscribe
  }, [])

  useEffect(() => {
    const unsubscribe = window.flickrAPI.onOpenSettings(() => { setSettingsTab(undefined); setShowSettings(true) })
    return unsubscribe
  }, [])

  useEffect(() => {
    const unsubscribe = window.flickrAPI.onOpenHistory(() => setShowHistory(true)), here = onHistoryAsked(() => setShowHistory(true))
    return () => { unsubscribe(); here() }
  }, [])

  // Edit › Find… and ⌘F (3.37, #91): the screen that's showing answers with its own search box (useFindShortcut). A screen with none does nothing:
  // ⌘F never takes you to another tab (3.37 UAT: jumping from Health Check, On This Day or Timeline to the Photostream was jarring). The menu
  // item asks the screen the same way the key does. Nothing happens while a box is open on top.
  useEffect(() => {
    let lastFind = 0
    const find = (): void => {
      if (Date.now() - lastFind < 400) return   // the menu and the key itself can both arrive for one press
      lastFind = Date.now()
      if (document.querySelector('[data-dialog]')) return
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, ctrlKey: !navigator.platform.startsWith('Mac'), cancelable: true }))
    }
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && e.isTrusted) lastFind = Date.now()
    }
    window.addEventListener('keydown', onKey)
    const off = window.flickrAPI.onMenuFind(find)
    return () => { window.removeEventListener('keydown', onKey); off() }
  }, [])

  useEffect(() => {
    // The Mac menu's Sign Out opens the same box as the avatar menu, never signing out straight away (#538)
    const unsubscribe = window.flickrAPI.onMenuSignOut(() => setShowSignOutConfirm('choose'))
    return unsubscribe
  }, [])
  useEffect(() => {
    // Settings › General › Your data on this Mac opens the remove step
    const open = (): void => { setShowSettings(false); setShowSignOutConfirm('remove') }
    window.addEventListener(OPEN_REMOVE_DATA, open)
    return () => window.removeEventListener(OPEN_REMOVE_DATA, open)
  }, [])
  useEffect(() => {
    // Back up (Settings, the remove step) and Restore (Settings, Health Check's first screen) open over whatever is showing (#578)
    const backup = (): void => { setShowSettings(false); setDataBox('backup') }
    const restore = (): void => { setShowSettings(false); setDataBox('restore') }
    window.addEventListener(OPEN_BACKUP, backup); window.addEventListener(OPEN_RESTORE, restore)
    return () => { window.removeEventListener(OPEN_BACKUP, backup); window.removeEventListener(OPEN_RESTORE, restore) }
  }, [])

  useEffect(() => {
    const unsubscribe = window.flickrAPI.onUpdateAvailable(({ version }) => setUpdateVersion(version))
    return unsubscribe
  }, [])

  const exitAlbumSelect = useCallback((): void => {
    setAlbumSelectMode(false); setAlbumSelectedIds(new Set()); setAlbumLastClickedId(null)
  }, [])
  // Another album never inherits ticks from the last one, however it was reached (#351): the grid itself is also new for each album, so its filters are too
  const openAlbumId = selectedAlbum?.id ?? null
  useEffect(() => { exitAlbumSelect() }, [openAlbumId, exitAlbumSelect])

  const exitPhotostreamSelect = useCallback((): void => {
    setPhotostreamSelectMode(false); setPhotostreamSelectedIds(new Set()); setPhotostreamLastClickedId(null); setRemoveHint(null)
  }, [])

  const handleSelectAll = useCallback((): void => {
    // Only what's visible: photos hidden by a filter are never selected
    setAlbumSelectedIds(new Set(albumFilteredPhotos.map((p) => p.id)))
  }, [albumFilteredPhotos])

  // Every photo shown on the Photostream: the Select all button and Cmd-A
  const selectAllPhotostream = useCallback((): void => setPhotostreamSelectedIds(new Set(photostreamFilteredPhotos.map(p => p.id))), [photostreamFilteredPhotos])

  useEffect(() => {
    const handleKey = (e: KeyboardEvent): void => {
      if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) return
      // A box open over the photos has the key: Esc used to drop the whole selection behind it (3.42 smoke test)
      if (e.defaultPrevented || document.querySelector('[data-dialog]')) return
      if (e.key === 'Escape') {
        // The first Esc drops what is selected, the next one leaves select mode (#749)
        if (albumSelectMode) { if (albumSelectedIds.size > 0) { setAlbumSelectedIds(new Set()); setAlbumLastClickedId(null) } else exitAlbumSelect() }
        else if (photostreamSelectMode) { if (photostreamSelectedIds.size > 0) { setPhotostreamSelectedIds(new Set()); setPhotostreamLastClickedId(null); setRemoveHint(null) } else exitPhotostreamSelect() }
      }
      if (e.metaKey && e.key === 'a') {
        if (albumSelectMode) { e.preventDefault(); handleSelectAll() }
        else if (photostreamSelectMode) {
          e.preventDefault()
          selectAllPhotostream()
        }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [albumSelectMode, photostreamSelectMode, albumSelectedIds, photostreamSelectedIds, exitAlbumSelect, exitPhotostreamSelect, handleSelectAll, selectAllPhotostream])

  const handleAlbumToggleSelect = (photo: FlickrPhoto, shiftKey: boolean): void => {
    if (shiftKey && albumLastClickedId) {
      const fromIdx = albumFilteredPhotos.findIndex((p) => p.id === albumLastClickedId)
      const toIdx = albumFilteredPhotos.findIndex((p) => p.id === photo.id)
      if (fromIdx !== -1 && toIdx !== -1) {
        const [start, end] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx]
        const rangeIds = albumFilteredPhotos.slice(start, end + 1).map((p) => p.id)
        setAlbumSelectedIds((prev) => new Set([...prev, ...rangeIds]))
      }
    } else {
      setAlbumSelectedIds((prev) => {
        const next = new Set(prev)
        if (next.has(photo.id)) next.delete(photo.id)
        else next.add(photo.id)
        return next
      })
      setAlbumLastClickedId(photo.id)
    }
  }

  const handlePhotostreamToggleSelect = (photo: FlickrPhoto, shiftKey: boolean): void => {
    if (shiftKey && photostreamLastClickedId) {
      const fromIdx = photostreamFilteredPhotos.findIndex((p) => p.id === photostreamLastClickedId)
      const toIdx = photostreamFilteredPhotos.findIndex((p) => p.id === photo.id)
      if (fromIdx !== -1 && toIdx !== -1) {
        const [start, end] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx]
        const rangeIds = photostreamFilteredPhotos.slice(start, end + 1).map((p) => p.id)
        setPhotostreamSelectedIds((prev) => new Set([...prev, ...rangeIds]))
      }
    } else {
      setPhotostreamSelectedIds((prev) => {
        const next = new Set(prev)
        if (next.has(photo.id)) next.delete(photo.id)
        else next.add(photo.id)
        return next
      })
      setPhotostreamLastClickedId(photo.id)
    }
  }

  // The confirmation can leave out photos downloaded before (#437); a list of photos is cut down here, an album or photostream run uses Smart Download
  const notSkipped = <T extends { id: string }>(photos: T[], choices: DownloadChoices): T[] => {
    if (!choices.skipDownloaded) return photos
    const before = new Set(choices.downloadedIds)
    return photos.filter(p => !before.has(p.id))
  }

  // A download of listed photos, split by the Videos choice (#453): with Save originals the photos download as usual and the save window walks the
  // videos into the same folder; with Skip only the photos download. Each keeps its number in the list, so file numbers match a download of all (#432).
  // The save window opens first, so the photos wait for it from their first photo (3.28: they don't share the flickr.com sign-in at once)
  const startListDownload = async (items: { id: string; title: string; media?: 'photo' | 'video' }[], choices: DownloadChoices, batchTitle: (n: number) => string, folderName: string, track: boolean, zip: boolean): Promise<void> => {
    const numbered = items.map((p, i) => ({ id: p.id, title: p.title, seq: i + 1, video: p.media === 'video' }))
    const videos = choices.videos === 'originals' ? numbered.filter(p => p.video).map(({ id, title, seq }) => ({ id, title, seq })) : []
    if (videos.length > 0) await window.flickrAPI.saveVideoOriginals({ kind: 'list', title: batchTitle(videos.length), folderName, videos, skipSaved: choices.skipSavedOriginals }).catch(() => undefined)
    const photos = choices.videos === 'regular' ? numbered : numbered.filter(p => !p.video)
    const go = notSkipped(photos, choices).map(({ id, title, seq }) => ({ id, title, seq }))
    const leftOut = choices.videos === 'regular' ? [] : items.filter(p => p.media === 'video').map(p => p.id)   // videos left out by the Videos choice, for the history and the bar (#473, #479)
    const videosNote = leftOut.length > 0 ? { how: choices.videos === 'skip' ? 'skipped' as const : 'separately' as const, count: leftOut.length, ids: leftOut } : undefined
    if (go.length > 0) window.flickrAPI.startSelectedBatch(go, batchTitle(go.length), track, zip, folderName, videosNote)
  }

  // Filters are on: download exactly the photos visible in the grid instead of the whole album/photostream
  // Downloads started from On This Day or the Timeline (the photos come from the local list)
  const startDateDownload = (photos: { id: string; title: string }[], title: string, note: string): void => {
    if (photos.length === 0) return
    setPendingDownload({
      title,
      photoCount: photos.length,
      videoCount: 0,
      note,
      scope: { photoIds: photos.map(p => p.id) },
      onConfirm: (track, exportFormat, choices) => {
        const go = notSkipped(photos, choices)
        if (go.length > 0) window.flickrAPI.startSelectedBatch(go, `${title} (${go.length})`, track, exportFormat === 'zip', title)
      },
    })
  }
  const openDateRange = (from: string, to: string, opts: RangeOpts, from_view: 'onthisday' | 'timeline' | 'cleanup'): void => {
    exitPhotostreamSelect()
    setDateBackView(from_view)
    setTagSearchRequest(null)   // one way back at a time
    setDateSearchRequest({ from, to, privacy: opts.privacy, media: opts.media, tag: opts.tag, backLabel: from_view === 'onthisday' ? 'On This Day' : from_view === 'cleanup' ? 'Health Check' : 'Timeline', nonce: Date.now() })
    setView('photostream')
  }

  // isPhotostream says which it is: an album that happens to be called "Photostream" still gets its own folder
  const startShownDownload = (shown: FlickrPhoto[], where: string, displayTitle: string, isPhotostream = false): void => {
    if (shown.length === 0) return
    const photoCount = shown.filter(p => p.media !== 'video').length
    const videoCount = shown.filter(p => p.media === 'video').length
    setPendingDownload({
      title: `Shown in ${where}`,
      photoCount,
      videoCount,
      note: 'Only the photos matching your filters are downloaded',
      scope: { photoIds: shown.map(p => p.id) },
      onConfirm: (track, exportFormat, choices) => {
        void startListDownload(shown, choices, n => `${displayTitle} (${n} shown)`, isPhotostream ? '' : displayTitle, track, exportFormat === 'zip')
      },
    })
  }

  const handleDownloadAlbumSelected = (): void => {
    const selected = albumFilteredPhotos.filter((p) => albumSelectedIds.has(p.id))
    if (selected.length === 0) return
    const albumTitle = selectedAlbum?.title ?? ''
    const photoCount = selected.filter(p => p.media !== 'video').length
    const videoCount = selected.filter(p => p.media === 'video').length
    setPendingDownload({
      title: `Selected from "${albumTitle}"`,
      photoCount,
      videoCount,
      scope: { photoIds: selected.map(p => p.id) },
      onConfirm: (track, exportFormat, choices) => {
        void startListDownload(selected, choices, n => `${albumTitle} (${n} selected)`, albumTitle, track, exportFormat === 'zip')
        exitAlbumSelect()
      },
    })
  }

  const handleDownloadPhotostreamSelected = (): void => {
    const selected = photostreamFilteredPhotos.filter((p) => photostreamSelectedIds.has(p.id))
    if (selected.length === 0) return
    const photoCount = selected.filter(p => p.media !== 'video').length
    const videoCount = selected.filter(p => p.media === 'video').length
    setPendingDownload({
      title: 'Selected from Photostream',
      photoCount,
      videoCount,
      scope: { photoIds: selected.map(p => p.id) },
      onConfirm: (track, exportFormat, choices) => {
        void startListDownload(selected, choices, n => `Photostream (${n} selected)`, '', track, exportFormat === 'zip')
        exitPhotostreamSelect()
      },
    })
  }

  // A title changed here (#337) goes into the photos the viewer steps through, so a download after it takes the new name
  useTextNews(n => { setLoadedPhotostreamPhotos(prev => retitled(prev, n)); setLoadedAlbumPhotos(prev => retitled(prev, n)) })

  const handlePhotostreamPhotoSelect = useCallback((photo: FlickrPhoto): void => {
    const idx = loadedPhotostreamPhotos.findIndex(p => p.id === photo.id)
    if (idx === -1) return
    setPhotoDetailIndex(idx)
    setDetailSnapshot(null)
    setPhotoDetailSource('photostream')
    setPhotoDetailReturnView(view)
    setView('photo-detail')
  }, [loadedPhotostreamPhotos, view])

  const handleAlbumPhotoSelect = useCallback((photo: FlickrPhoto): void => {
    const idx = loadedAlbumPhotos.findIndex(p => p.id === photo.id)
    if (idx === -1) return
    setPhotoDetailIndex(idx)
    setDetailSnapshot(null)
    setPhotoDetailSource('album')
    setPhotoDetailReturnView(view)
    setView('photo-detail')
  }, [loadedAlbumPhotos, view])

  const handleClosePhotoDetail = useCallback((): void => {
    setView(photoDetailReturnView)
    setPhotoDetailIndex(null)
    setDetailSnapshot(null)
  }, [photoDetailReturnView])

  const handlePrevPhoto = useCallback((): void => {
    if (photoDetailIndex === null || photoDetailIndex <= 0) return
    setPhotoDetailIndex(photoDetailIndex - 1)
  }, [photoDetailIndex])

  const fetchMoreForDetail = useCallback(async (): Promise<void> => {
    if (fetchingMoreDetail || detailSnapshot) return   // a photo brought back by Back to the photo steps through the photos as they were
    if (photoDetailSource === 'photostream') {
      if (!photostreamPageInfo || photostreamPageInfo.page >= photostreamPageInfo.pages) return
      setFetchingMoreDetail(true)
      try {
        const result = await window.flickrAPI.getPhotos(photostreamPageInfo.page + 1, photostreamSort)
        setLoadedPhotostreamPhotos(prev => [...prev, ...result.photos])
        setPhotostreamPageInfo({ page: result.page, pages: result.pages })
      } catch (_e) { /* silently ignore — nav buttons stay disabled */ } finally {
        setFetchingMoreDetail(false)
      }
    } else {
      if (!selectedAlbum || !albumPageInfo || albumPageInfo.page >= albumPageInfo.pages) return
      setFetchingMoreDetail(true)
      try {
        const result = await window.flickrAPI.getAlbumPhotos(selectedAlbum.id, albumPageInfo.page + 1)
        setLoadedAlbumPhotos(prev => [...prev, ...result.photos])
        setAlbumPageInfo({ page: result.page, pages: result.pages })
      } catch (_e) { /* silently ignore */ } finally {
        setFetchingMoreDetail(false)
      }
    }
  }, [fetchingMoreDetail, detailSnapshot, photoDetailSource, photostreamPageInfo, albumPageInfo, photostreamSort, selectedAlbum])

  const handleNextPhoto = useCallback((): void => {
    if (photoDetailIndex === null) return
    const photos = detailSnapshot?.photos ?? (photoDetailSource === 'photostream' ? loadedPhotostreamPhotos : loadedAlbumPhotos)
    if (photoDetailIndex < photos.length - 1) {
      setPhotoDetailIndex(photoDetailIndex + 1)
      if (photoDetailIndex >= photos.length - 4) fetchMoreForDetail()
    } else if (!detailSnapshot) {
      waitingToAdvanceRef.current = true
      fetchMoreForDetail()
    }
  }, [photoDetailIndex, photoDetailSource, loadedPhotostreamPhotos, loadedAlbumPhotos, fetchMoreForDetail, detailSnapshot])

  // A tag clicked in the photo detail panel: inside an album it filters that album, otherwise it
  // searches the whole photostream. Commas would split one tag into two in Flickr's search.
  const showPhotostreamTag = useCallback((tag: string): void => {
    exitPhotostreamSelect()
    setDateSearchRequest(null)
    setTagSearchRequest({ tags: [tag.replace(/,/g, ' ').trim()], mode: 'any', nonce: Date.now() })
    setPhotoDetailIndex(null)
    setView('photostream')
  }, [exitPhotostreamSelect])

  // One rule for a tag or date clicked in a photo viewer (#542): the Photostream opens filtered to it, with "‹ Back to the photo". The screen the
  // viewer was on stays underneath with its viewer open; the Photostream's own viewer is opened again on top of where it was
  // detail: the Photostream's or an album's own viewer, brought back whole (its photos as they were, the same place in them) rather than
  // as a one-photo copy that lost its privacy, dates and arrows (3.32 UAT)
  const [photoBack, setPhotoBack] = useState<{ view: MainView; photo: AlbumFitPhoto | null; list?: AlbumFitPhoto[]; at?: number; detail?: { photos: FlickrPhoto[]; index: number; name: string } } | null>(null)
  const [returnPeek, setReturnPeek] = useState<{ photo: AlbumFitPhoto; name: string; list?: AlbumFitPhoto[]; at?: number } | null>(null)
  const drillFromViewer = useCallback((d: DrillRequest, from: MainView, reopen: AlbumFitPhoto | null, detail?: { photos: FlickrPhoto[]; index: number; name: string }): void => {
    exitPhotostreamSelect()
    setShowHistory(false); setReturnPeek(null); setAppMode('you')   // nothing may stay on top of the Photostream it opens
    setPhotoBack({ view: from, photo: detail ? null : reopen, ...(detail ? { detail } : {}), ...(!detail && reopen && d.list ? { list: d.list, at: d.at ?? 0 } : {}) })
    setPhotoDetailIndex(null)
    setDetailSnapshot(null)
    if (d.kind === 'tag') {
      setDateSearchRequest(null); setTagBackView('photo')
      setTagSearchRequest({ tags: [d.tag.replace(/,/g, ' ').trim()], mode: 'any', nonce: Date.now() })
    } else {
      setTagSearchRequest(null); setDateBackView('photo')
      setDateSearchRequest({ from: d.day, to: d.day, dateField: d.field, backLabel: 'the photo', nonce: Date.now() })
    }
    setView('photostream')
  }, [exitPhotostreamSelect])
  const viewRefForDrill = useRef(view); viewRefForDrill.current = view
  const returnViewForDrill = useRef(photoDetailReturnView); returnViewForDrill.current = photoDetailReturnView
  useEffect(() => {
    // A viewer over the whole window closed itself before asking, so going back shows its photo again. A viewer opened on the photo page
    // goes back to the screen under that page, never to an empty photo page
    const on = (e: Event): void => {
      const d = (e as CustomEvent<DrillRequest>).detail
      if (!d) return
      const v = viewRefForDrill.current
      drillFromViewer(d, v === 'photo-detail' ? returnViewForDrill.current : v, d.stays ? null : d.photo)
    }
    window.addEventListener(DRILL_EVENT, on)
    return () => window.removeEventListener(DRILL_EVENT, on)
  }, [drillFromViewer])
  const asPeek = (p: FlickrPhoto): AlbumFitPhoto => ({ photoId: p.id, title: p.title, thumbUrl: p.thumbnailUrl ?? '', dateTaken: p.dateTaken, ...(p.media ? { media: p.media } : {}) } as AlbumFitPhoto)
  // The name of a screen, for a back button that returns to it
  const viewLabel = (v: MainView): string => ({
    photostream: 'Photostream', tags: 'Tags', cleanup: 'Health Check', onthisday: 'On This Day', timeline: 'Timeline', map: 'Map', albums: 'Albums',
    'album-detail': selectedAlbum?.title || 'Album', collections: 'Collections', 'collection-detail': currentCollection?.title || 'Collection', 'photo-detail': 'Photostream'
  } as Record<MainView, string>)[v]
  // Used once: the link goes away (the Photostream keeps its filter), so it never stays behind with nowhere to go
  const backToPhoto = (): void => {
    const b = photoBack
    setPhotoBack(null)
    if (tagBackView === 'photo') { setTagSearchRequest(null); setTagBackView('tags') }
    if (dateBackView === 'photo') { setDateSearchRequest(null); setDateBackView('onthisday') }
    if (!b) return
    if (b.detail) {
      setDetailSnapshot({ photos: b.detail.photos, name: b.detail.name })
      setPhotoDetailIndex(b.detail.index)
      setPhotoDetailReturnView(b.view)
      setView('photo-detail')
      return
    }
    setView(b.view)
    // The one-photo viewer's back button names the screen it closes to, never "Photostream" by default (3.32 UAT)
    if (b.photo) setReturnPeek({ photo: b.photo, name: viewLabel(b.view), ...(b.list ? { list: b.list, at: b.at ?? 0 } : {}) })
  }

  const handleDetailTagClick = useCallback((tag: string): void => {
    if (photoDetailSource === 'album' && selectedAlbum) {
      setAlbumTagRequest({ tag: tag.replace(/,/g, ' ').trim(), nonce: Date.now() })
      setPhotoDetailIndex(null)
      setView(photoDetailReturnView)
    } else {
      showPhotostreamTag(tag)
    }
  }, [photoDetailSource, selectedAlbum, photoDetailReturnView, showPhotostreamTag])

  const handleAlbumSelect = (album: FlickrAlbum): void => {
    setSelectedAlbum(album)
    setAlbumDetailOrigin('albums')
    setView('album-detail')
  }

  const handleSetSelect = (set: FlickrSet): void => {
    setLoadedAlbumPhotos([])
    setSelectedAlbum({ id: set.id, title: set.title, description: set.description, photoCount: 0, videoCount: 0, coverPhotoUrl: '' })
    setAlbumDetailOrigin('collections')
    setView('album-detail')
  }

  const handleCollectionSelect = (collection: FlickrCollection): void => {
    setCollectionPath((prev) => [...prev, collection])
    setView('collection-detail')
  }

  const handleBackFromAlbumDetail = (): void => {
    exitAlbumSelect()
    setLoadedAlbumPhotos([])
    setSelectedAlbum(null)
    if (albumDetailOrigin === 'collections') {
      setView('collection-detail')
    } else if (albumDetailOrigin === 'cleanup') {
      setCleanupVisited(true); setView('cleanup')   // opened from the Health Check dashboard: back goes there
    } else {
      setView('albums')
    }
  }

  const handleBackInCollections = (): void => {
    if (collectionPath.length <= 1) {
      setCollectionPath([])
      setView('collections')
    } else {
      setCollectionPath((prev) => prev.slice(0, -1))
    }
  }

  const currentCollection = collectionPath[collectionPath.length - 1] ?? null

  const detailPhotos = detailSnapshot?.photos ?? (photoDetailSource === 'photostream' ? loadedPhotostreamPhotos : loadedAlbumPhotos)
  const detailPhoto = photoDetailIndex !== null ? (detailPhotos[photoDetailIndex] ?? null) : null
  const detailPageInfo = photoDetailSource === 'photostream' ? photostreamPageInfo : albumPageInfo
  const detailHasMore = !detailSnapshot && detailPageInfo !== null && detailPageInfo.page < detailPageInfo.pages
  const detailSourceName = detailSnapshot?.name ?? (photoDetailSource === 'photostream' ? 'Photostream' : (selectedAlbum?.title ?? 'Album'))

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div style={styles.headerLeft}>
          <span style={{ ...styles.wordmark, ...snug }}>
            <span style={{ color: 'var(--ff-blue)' }}>Flickr</span><span style={{ color: 'var(--ff-pink)' }}>Fetch</span>
          </span>
          <div style={styles.headerDivider} />
          <div style={styles.modeTabs}>
            <button
              style={{ ...styles.modeTab, ...snug, ...(appMode === 'you' ? styles.modeTabActive : {}) }}
              onClick={() => setAppMode('you')}
            >My Flickr</button>
            <button
              style={{ ...styles.modeTab, ...snug, ...(appMode === 'discover' ? styles.modeTabActive : {}) }}
              onClick={() => setAppMode('discover')}
            >Discover</button>
          </div>
        </div>
        <div style={{ ...styles.headerActions, ...snug }}>
          {/* Every edit of titles and tags: going, queued, stuck or just finished, on every screen (#765, 3.44) */}
          <EditQueueButton onShown={setPillShown} />
          <IconBtn label="History" onClick={() => setShowHistory(true)} showLabel={!compactHeader}>
            <Icon name="clock" size={18} />
          </IconBtn>
          <IconBtn label="Settings" onClick={() => openSettings()} badge={!!updateVersion} badgeNote={updateVersion ? `FlickrFetch ${updateVersion} is available` : undefined} showLabel={!compactHeader}>
            <Icon name="cog" size={18} />
          </IconBtn>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <button style={styles.avatarBtn} data-focus-account="" onClick={() => setShowAvatarPopover(o => !o)} aria-label={`Account menu for ${displayName}${upkeepNote ? ' · App health has a note' : ''}`} aria-haspopup="menu" aria-expanded={showAvatarPopover}>
              {upkeepNote && <span style={styles.upkeepDot} title="App health has a note" />}
              <img
                src={user.avatarUrl}
                alt={displayName}
                style={styles.avatarBtnImg}
                onError={(e) => { if (!e.currentTarget.src.endsWith('buddyicon.gif')) e.currentTarget.src = 'https://www.flickr.com/images/buddyicon.gif' }}
              />
              <svg width="9" height="6" viewBox="0 0 9 6" fill="none" style={{ flexShrink: 0 }}>
                <path d="M1 1l3.5 3.5L8 1" stroke="var(--ff-text-muted)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
            {showAvatarPopover && (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--ff-z-menu) - 1)' }} onClick={() => setShowAvatarPopover(false)} />
                <div style={styles.avatarPopover}>
                  <div style={styles.avatarPopoverUser}>
                    <img
                      src={user.avatarUrl}
                      alt={displayName}
                      style={styles.avatarPopoverImg}
                      onError={(e) => { if (!e.currentTarget.src.endsWith('buddyicon.gif')) e.currentTarget.src = 'https://www.flickr.com/images/buddyicon.gif' }}
                    />
                    <div>
                      <div style={styles.avatarPopoverName}>
                        {displayName}
                        {user.isPro && <span style={styles.proBadge}>PRO</span>}
                      </div>
                      <div style={styles.avatarPopoverHandle}>@{user.username}</div>
                      {user.memberSince !== undefined && <div style={styles.avatarPopoverSince}>Flickring since {user.memberSince}</div>}
                    </div>
                  </div>
                  <div style={styles.avatarPopoverDivider} />
                  <button
                    style={styles.avatarPopoverItem}
                    onClick={() => { setShowAvatarPopover(false); window.flickrAPI.openAbout() }}
                  >About FlickrFetch</button>
                  {isAppOwner && (
                    <button
                      style={styles.avatarPopoverItem}
                      onClick={() => { setShowAvatarPopover(false); setShowAppHealth(true) }}
                    >App health{upkeepNote && <><span style={styles.upkeepDotInline} aria-hidden="true" /><span style={SR_ONLY}> has a note</span></>}</button>
                  )}
                  <button
                    style={styles.avatarPopoverSignOut}
                    onClick={() => { setShowAvatarPopover(false); setShowSignOutConfirm('choose') }}
                  >Sign out</button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {appMode === 'you' && <FreeAccountBanner kind="mine" isPro={user.isPro} />}
      {appMode === 'you' && <div style={styles.tabBar}>
        <div style={styles.tabGroup}>
          <button
            aria-current={view === 'photostream' ? 'page' : undefined} style={{ ...tabStyle, ...(view === 'photostream' ? styles.tabActive : {}) }}
            onClick={() => { if (view !== 'photostream') { setDateSearchRequest(null); setTagSearchRequest(null) } setView('photostream') }}   // a visit of its own: no Back link from an earlier trip (#351)
          >
            Photostream
          </button>
          <button
            aria-current={view === 'albums' || view === 'album-detail' && albumDetailOrigin === 'albums' ? 'page' : undefined} style={{ ...tabStyle, ...(view === 'albums' || view === 'album-detail' && albumDetailOrigin === 'albums' ? styles.tabActive : {}) }}
            onClick={() => { setAlbumsVisited(true); setSelectedAlbum(null); setView('albums') }}
          >
            Albums
          </button>
          <button
            aria-current={view === 'collections' || view === 'collection-detail' || view === 'album-detail' && albumDetailOrigin === 'collections' ? 'page' : undefined} style={{ ...tabStyle, ...(view === 'collections' || view === 'collection-detail' || view === 'album-detail' && albumDetailOrigin === 'collections' ? styles.tabActive : {}) }}
            onClick={() => { setCollectionsVisited(true); setCollectionPath([]); setSelectedAlbum(null); setView('collections') }}
          >
            Collections
          </button>
          <button
            aria-current={view === 'tags' ? 'page' : undefined} style={{ ...tabStyle, ...(view === 'tags' ? styles.tabActive : {}) }}
            onClick={() => { setTagsVisited(true); setView('tags') }}
          >
            Tags
          </button>
          <button
            aria-current={view === 'timeline' ? 'page' : undefined} style={{ ...tabStyle, ...(view === 'timeline' ? styles.tabActive : {}) }}
            onClick={() => { setTimelineVisited(true); setView('timeline') }}
          >
            Timeline
          </button>
          <button
            aria-current={view === 'onthisday' ? 'page' : undefined} style={{ ...tabStyle, ...(view === 'onthisday' ? styles.tabActive : {}) }}
            onClick={() => { setOnThisDayVisited(true); setView('onthisday') }}
          >
            On This Day
          </button>
          <button
            aria-current={view === 'map' ? 'page' : undefined} style={{ ...tabStyle, ...(view === 'map' ? styles.tabActive : {}) }}
            onClick={() => { setMapVisited(true); setView('map') }}
          >
            Map
          </button>
          <span style={styles.tabDivider} aria-hidden="true" />   {/* views on the left, tools on the right */}
          <button
            aria-current={view === 'cleanup' || view === 'album-detail' && albumDetailOrigin === 'cleanup' ? 'page' : undefined} style={{ ...tabStyle, ...(view === 'cleanup' || view === 'album-detail' && albumDetailOrigin === 'cleanup' ? styles.tabActive : {}) }}
            onClick={() => { setCleanupVisited(true); setView('cleanup') }}
          >
            Health Check
          </button>
        </div>
      </div>}
      {appMode === 'you' && view !== 'onthisday' && view !== 'photo-detail' && view !== 'map' && !(batchProgress || completedBatches.length > 0) && <OnThisDayCard refreshKey={dataKey} onOpen={() => { setOnThisDayVisited(true); setView('onthisday') }} />}
      {appMode === 'you' && view === 'photostream' && !photostreamSelectMode && (
        <div style={{ padding: '8px 16px 0' }}>
          <ScreenTop
            context={<span style={{ ...headingDialog }}>Photostream</span>}
            actions={<>
              {/* The album's order on every photo screen: Download first and pink, then Select photos (Clara, 3.32; owner confirmed) */}
              {photostreamFiltersActive ? (
              <button
                style={{ ...styles.selectButton, border: '1px solid var(--ff-pink)', color: 'var(--ff-pink-action)' }}
                disabled={photostreamFilteredPhotos.length === 0}
                title={"Filters are on, so only the photos shown below are downloaded.\n\nClear the filters to download the whole photostream."}
                onClick={() => startShownDownload(photostreamFilteredPhotos, 'Photostream', 'Photostream', true)}
              >
                {`Download ${photostreamFilteredPhotos.length.toLocaleString()} shown`}
              </button>
            ) : (
              <SmartDownloadButton
                label="Download all"
                onDownload={(mode) => {
                  const smartMode = mode === 'all' ? undefined : mode
                  const photoCount = loadedPhotostreamPhotos.filter(p => p.media !== 'video').length
                  const videoCount = loadedPhotostreamPhotos.filter(p => p.media === 'video').length
                  const modeTitle = mode === 'updated' ? 'Photostream: updated photos' : mode === 'never-downloaded' ? 'Photostream: never downloaded' : 'Photostream'
                  setPendingDownload({
                    title: modeTitle,
                    photoCount,
                    videoCount,
                    note: `${(photoCount + videoCount).toLocaleString()} loaded so far. The download includes your whole photostream.`,
                    scope: mode === 'all' ? { photostream: true } : undefined,
                    onConfirm: async (track, exportFormat, choices) => {
                      // With Save originals or Skip, the photostream download takes photos only; the save window walks the videos first (#453)
                      const videosApart = videoCount > 0 && choices.videos !== 'regular'
                      if (choices.videos === 'originals') await window.flickrAPI.saveVideoOriginals({ kind: 'photostream', skipSaved: choices.skipSavedOriginals, sort: photostreamSort }).catch(() => undefined)
                      window.flickrAPI.startPhotostreamBatch('Photostream', track, choices.skipDownloaded ? 'never-downloaded' : smartMode, undefined, photostreamSort, exportFormat === 'zip', videosApart ? 'photo' : undefined, videosApart ? { how: choices.videos === 'skip' ? 'skipped' : 'separately' } : undefined)
                    },
                  })
                }}
              />
            )}
              <button style={{ ...styles.selectButton, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setPhotostreamSelectMode(true)}><Icon name="check" /> Select photos</button>
              {/* Refresh is a visible button now, not hidden in ⋯ (#470); ⋯ shows only when it has something in it */}
              <button
                style={toolbarBtn}
                title="Load your photostream again from Flickr, to show photos added or changed there since it last loaded"
                onClick={() => { exitPhotostreamSelect(); setLoadedPhotostreamPhotos([]); setPhotostreamRefreshKey(k => k + 1) }}
              >
                <Icon name="refresh" /> Refresh
              </button>
              {photostreamFiltersActive && photostreamFilteredPhotos.length > 0 && (
                <MoreMenu>
                  <BatchEditButton style={styles.menuLine} label={`Open ${photostreamFilteredPhotos.length.toLocaleString()} shown in Flickr's organizer`} getIds={async () => photostreamFilteredPhotos.map(p => p.id)} />
                </MoreMenu>
              )}
            </>}
          />
        </div>
      )}

      {appMode === 'you' && view === 'album-detail' && selectedAlbum && (
        <div ref={albumHeaderRef} style={styles.albumHeader}>
          <button style={styles.backButton} onClick={handleBackFromAlbumDetail}>
            <Icon name="arrowLeft" /> {albumDetailOrigin === 'collections' ? (currentCollection?.title ?? 'Collection') : albumDetailOrigin === 'cleanup' ? 'Health Check' : 'Albums'}
          </button>
          <span style={styles.albumTitle} title={selectedAlbum.title}>{selectedAlbum.title}</span>
          {!albumSelectMode && selectedAlbum.photoCount + selectedAlbum.videoCount > 0 && (
            <span style={styles.albumCount}>
              {[selectedAlbum.photoCount > 0 ? countOf(selectedAlbum.photoCount, 'photo') : '', selectedAlbum.videoCount > 0 ? countOf(selectedAlbum.videoCount, 'video') : ''].filter(Boolean).join(' · ')}
            </span>
          )}
          <div style={styles.albumActions}>   {/* the buttons wrap as one group: Download album leads the second line in a narrow window (Clara, 3.31 UAT) */}
          {!albumSelectMode ? (
            <>
              {albumExtraFilters ? (
                <button
                  style={{ ...styles.selectButton, border: '1px solid var(--ff-pink)', color: 'var(--ff-pink-action)' }}
                  disabled={albumFilteredPhotos.length === 0}
                  title={"Filters are on, so only the photos shown below are downloaded.\n\nClear the filters to download the whole album."}
                  onClick={() => startShownDownload(albumFilteredPhotos, `"${selectedAlbum.title}"`, selectedAlbum.title)}
                >
                  {`Download ${albumFilteredPhotos.length.toLocaleString()} shown`}
                </button>
              ) : (
                <SmartDownloadButton
                  label="Download album"
                  disabled={selectedAlbum.photoCount + selectedAlbum.videoCount === 0}   // until the count is known, Download would say "No items" (#544)
                  onDownload={(mode) => {
                    const mt = albumMediaFilter !== 'all' ? albumMediaFilter : undefined
                    const pf = albumPrivacyFilter !== 'all' ? albumPrivacyFilter : undefined
                    const photoCount = mt === 'video' ? 0 : selectedAlbum.photoCount
                    const videoCount = mt === 'photo' ? 0 : selectedAlbum.videoCount
                    const chosenMode = mode === 'all' ? undefined : mode
                    const modeTitle = mode === 'updated' ? `Album "${selectedAlbum.title}": updated photos` : mode === 'never-downloaded' ? `Album "${selectedAlbum.title}": never downloaded` : `Album "${selectedAlbum.title}"`
                    setPendingDownload({
                      title: modeTitle,
                      photoCount,
                      videoCount,
                      // The whole album is counted from the library list; with a photo/video or privacy filter on, the count would not match, so it isn't asked
                      scope: mode === 'all' && !mt && !pf ? { albumId: selectedAlbum.id } : undefined,
                      onConfirm: async (track, exportFormat, choices) => {
                        const zipMode = exportFormat === 'zip'
                        const smartMode = choices.skipDownloaded ? 'never-downloaded' as const : chosenMode
                        // With Save originals or Skip, the album download takes its photos only, and the save window walks its videos (#453)
                        const videosApart = videoCount > 0 && choices.videos !== 'regular'
                        if (choices.videos === 'originals' && videoCount > 0) await window.flickrAPI.saveVideoOriginals({ kind: 'album', albumId: selectedAlbum.id, albumTitle: selectedAlbum.title, skipSaved: choices.skipSavedOriginals, privacy: pf }).catch(() => undefined)
                        if (videosApart && photoCount === 0) return   // videos only, and they're being saved (or skipped): no photo download
                        const batchMt = videosApart ? 'photo' as const : mt
                        const videosNote = videosApart ? { how: choices.videos === 'skip' ? 'skipped' as const : 'separately' as const } : undefined   // for the history (#473)
                        const result = await window.flickrAPI.startBatch(selectedAlbum.id, selectedAlbum.title, selectedAlbum.photoCount, selectedAlbum.videoCount, false, batchMt, pf, track, smartMode, zipMode, videosNote)
                        if (result.alreadyQueued) {
                          const ok = await window.flickrAPI.confirm(
                            `"${selectedAlbum.title}" is already downloading or queued.`,
                            'Do you want to add it to the queue again?',
                            'Queue again'
                          )
                          if (ok) window.flickrAPI.startBatch(selectedAlbum.id, selectedAlbum.title, selectedAlbum.photoCount, selectedAlbum.videoCount, true, batchMt, pf, track, smartMode, zipMode, videosNote)
                        }
                      },
                    })
                  }}
                />
              )}
              <button style={styles.selectButton} onClick={() => setAlbumSelectMode(true)} aria-label="Select photos" title={albumIconsOnly ? 'Select photos' : undefined}>
                <svg width={albumIconsOnly ? 20 : 16} height={albumIconsOnly ? 20 : 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                  <rect x="2" y="3" width="7" height="7" rx="1"/><rect x="13" y="3" width="7" height="7" rx="1"/><rect x="2" y="14" width="7" height="7" rx="1"/><path d="M14 17l2 2 4-4"/>
                </svg>
                {albumIconsOnly ? '' : 'Select photos'}
              </button>
              {/* The album on the Map screen, with its photos far from the rest listed beside it (#446). Its own button since 3.31 UAT: in ⋯ it was hard to find. After Select photos, which pairs with Download album (owner and Clara) */}
              <button
                style={{ ...styles.selectButton, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                title={albumLocated === 0 ? "None of this album's photos have a location, so there's nothing to show on the Map" : 'Open the Map with only this album, zoomed to show all its photos'}
                disabled={albumLocated === 0}
                aria-label="Show on the Map"
                onClick={() => openMap({ from: selectedAlbum.title || 'the album', filter: { albumIds: [selectedAlbum.id] }, albums: [{ id: selectedAlbum.id, title: selectedAlbum.title, count: selectedAlbum.photoCount + selectedAlbum.videoCount }] }, { label: selectedAlbum.title || 'the album', view: 'album-detail' })}
              >
                <Icon name="pin" size={albumIconsOnly ? 20 : undefined} />{albumIconsOnly ? '' : ' Show on the Map'}
              </button>
              <div style={{ position: 'relative' }}>
                <button style={styles.overflowBtn} onClick={() => setShowAlbumOverflow(o => !o)} title="More actions">⋯</button>
                {showAlbumOverflow && (
                  <>
                    <div style={{ position: 'fixed', inset: 0, zIndex: 'calc(var(--ff-z-menu) - 1)' }} onClick={() => setShowAlbumOverflow(false)} />
                    <div style={styles.overflowMenu}>
                      <button
                        style={styles.overflowMenuItemDestructive}
                        onClick={() => { setShowAlbumOverflow(false); setResetError(null); setShowResetConfirm(true) }}
                      >
                        Clear download records
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              {/* The same words on every select row (Paige, 3.32 copy review): Select all only takes the photos loaded and shown */}
              <span style={styles.selectedCount} role="status">{albumSelectedIds.size > 0 ? `${countOf(albumSelectedIds.size, 'photo')} selected` : 'Click photos to select them. Shift-click another photo to also select all the photos in between.'}</span>
              <button style={styles.selectButton} onClick={handleSelectAll} title={`Select the ${countOf(albumFilteredPhotos.length, 'photo')} shown below. This doesn’t select every photo in the album.`}>Select all {albumFilteredPhotos.length.toLocaleString()} shown</button>
              {albumSelectedIds.size > 0 && (
                <button style={styles.selectButton} onClick={() => setAlbumSelectedIds(new Set())}>Clear selection</button>
              )}
              {albumSelectedIds.size > 0 && <BatchEditButton inline style={styles.selectButton} getIds={async () => [...albumSelectedIds]} />}
              {albumSelectedIds.size > 0 && addTagButton(albumSelectedIds, () => setAlbumSelectedIds(new Set()))}
              {albumSelectedIds.size > 0 && removeTagButton(albumSelectedIds, albumTagFilter, () => setAlbumSelectedIds(new Set()))}
              <button
                style={{
                  ...styles.downloadAllButton,
                  ...(albumSelectedIds.size === 0 ? styles.downloadAllButtonDisabled : {})
                }}
                disabled={albumSelectedIds.size === 0}
                onClick={handleDownloadAlbumSelected}
              >
                <Icon name="arrowDown" /> {albumSelectedIds.size > 0 ? `Download ${countOf(albumSelectedIds.size, 'photo')}` : 'Download selected'}
              </button>
              <button style={styles.doneButton} title={albumSelectedIds.size > 0 ? 'Stop selecting. Esc clears the selection first, then stops' : 'Stop selecting (Esc)'} onClick={exitAlbumSelect}>{albumSelectedIds.size > 0 ? 'Done' : 'Cancel'}</button>
            </>
          )}
          </div>
        </div>
      )}

      {appMode === 'you' && view === 'photostream' && photostreamSelectMode && (
        <div style={styles.photostreamToolbar}>
          <span style={styles.selectedCount} role="status">{photostreamSelectedIds.size > 0 ? `${countOf(photostreamSelectedIds.size, 'photo')} selected` : removeHint ? `Select the photos that shouldn’t have ${removeHint}. Then press the Remove ${removeHint} button that appears.` : 'Click photos to select them. Shift-click another photo to also select all the photos in between.'}</span>
          <button style={styles.selectButton} onClick={selectAllPhotostream} title={`Select the ${countOf(photostreamFilteredPhotos.length, 'photo')} shown below. This doesn’t select every photo on Flickr.`}>Select all {photostreamFilteredPhotos.length.toLocaleString()} shown</button>
          {photostreamSelectedIds.size > 0 && (
            <button style={styles.selectButton} onClick={() => setPhotostreamSelectedIds(new Set())}>Clear selection</button>
          )}
          <div style={{ flex: 1 }} />
          {photostreamSelectedIds.size > 0 && <BatchEditButton inline style={styles.selectButton} getIds={async () => [...photostreamSelectedIds]} />}
          {photostreamSelectedIds.size > 0 && addTagButton(photostreamSelectedIds, () => setPhotostreamSelectedIds(new Set()))}
          {photostreamSelectedIds.size > 0 && removeTagButton(photostreamSelectedIds, photostreamTagFilter, () => setPhotostreamSelectedIds(new Set()))}
          <button
            style={{ ...styles.downloadAllButton, ...(photostreamSelectedIds.size === 0 ? styles.downloadAllButtonDisabled : {}) }}
            disabled={photostreamSelectedIds.size === 0}
            onClick={handleDownloadPhotostreamSelected}
          >
            <Icon name="arrowDown" /> {photostreamSelectedIds.size > 0 ? `Download ${countOf(photostreamSelectedIds.size, 'photo')}` : 'Download selected'}
          </button>
          <button style={styles.doneButton} title={photostreamSelectedIds.size > 0 ? 'Stop selecting. Esc clears the selection first, then stops' : 'Stop selecting (Esc)'} onClick={exitPhotostreamSelect}>{photostreamSelectedIds.size > 0 ? 'Done' : 'Cancel'}</button>
        </div>
      )}

      {appMode === 'you' && view === 'collection-detail' && currentCollection && (
        <div style={styles.albumHeader}>
          <button style={styles.backButton} onClick={handleBackInCollections}>
            <Icon name="arrowLeft" /> {collectionPath.length > 1 ? collectionPath[collectionPath.length - 2].title : 'Collections'}
          </button>
          <span style={styles.albumTitle}>{currentCollection.title}</span>
          <div style={{ flex: 1 }} />
          <button
            style={styles.downloadAllBtn}
            onClick={() => setCollectionToDownload(currentCollection)}
          >
            <Icon name="arrowDown" /> Download all albums
          </button>
        </div>
      )}
      {appMode === 'you' && view === 'collection-detail' && collectionNote && (
        <p style={{ ...styles.confirmBody, margin: '8px 24px 0' }}>{collectionNote} <button style={styles.confirmCancel} onClick={() => setCollectionNote(null)}>Dismiss</button></p>
      )}

      {removeFrom && <EditTagCard selection={removeFrom} onClose={edited => { if (edited) removeFrom.clear(); setRemoveFrom(null) }} />}
      {addTo && <AddTagCard ids={addTo.ids} onClose={started => { if (started) addTo.clear(); setAddTo(null) }} />}

      <main ref={discoverMainRef} style={{ ...styles.main, display: appMode === 'discover' ? 'flex' : 'none', flexDirection: 'column' }}>
        <DiscoverPage isActive={appMode === 'discover'} isPro={user.isPro} />
      </main>

      <main ref={youMainRef} style={{ ...styles.main, ...(appMode === 'discover' ? { display: 'none' } : {}) }}>
        <ErrorBoundary scope="tab" resetKey={view}>
        <div style={view === 'photostream' ? styles.tabPane : styles.tabPaneHidden}>
          <PhotoGrid
            key={photostreamRefreshKey}
            active={appMode === 'you' && view === 'photostream'}
            onPhotoSelect={handlePhotostreamPhotoSelect}
            selectMode={photostreamSelectMode}
            selectedIds={photostreamSelectedIds}
            onToggleSelect={handlePhotostreamToggleSelect}
            onPhotosLoaded={setLoadedPhotostreamPhotos}
            onPageInfo={(page, pages) => setPhotostreamPageInfo({ page, pages })}
            onSortChange={sort => setPhotostreamSort(sort)}
            onFilteredPhotosChange={setPhotostreamFilteredPhotos}
            onFiltersActiveChange={setPhotostreamFiltersActive}
            onTagFilterChange={setPhotostreamTagFilter}
            tagSearchRequest={tagSearchRequest}
            onBackToTags={() => { if (tagBackView === 'photo') { backToPhoto(); return } if (tagBackView === 'cleanup') setCleanupVisited(true); else setTagsVisited(true); setView(tagBackView) }}
            backToTagsLabel={tagBackView === 'photo' ? 'the photo' : tagBackView === 'cleanup' ? 'Health Check' : 'Tags'}
            handledTagRequest={handledTagSearch}
            dateSearchRequest={dateSearchRequest}
            handledDateRequest={handledDateSearch}
            onBackToDates={() => { if (dateBackView === 'photo') { backToPhoto(); return } if (dateBackView === 'timeline') setTimelineVisited(true); else if (dateBackView === 'cleanup') setCleanupVisited(true); else setOnThisDayVisited(true); setView(dateBackView) }}
          />
        </div>
        {onThisDayVisited && (
          <div style={view === 'onthisday' ? styles.tabPane : styles.tabPaneHidden}>
            <OnThisDayPanel
              refreshKey={dataKey}
              jumpTo={otdJump}
              onOpenRange={(from, to, opts) => openDateRange(from, to, opts, 'onthisday')}
              onDownload={startDateDownload}
              onFullRescan={() => { setCleanupVisited(true); setView('cleanup') }}
              onShowOnMap={(filter, albums) => openMap({ from: 'On This Day', filter, albums }, { label: 'On This Day', view: 'onthisday' })}
            />
          </div>
        )}
        {timelineVisited && (
          <div style={view === 'timeline' ? styles.tabPane : styles.tabPaneHidden}>
            <TimelinePanel
              active={appMode === 'you' && view === 'timeline' && !showSettings && !showHistory && !aboutVersion && !showAppHealth && !pendingDownload && !showResetConfirm && !showSignOutConfirm}
              refreshKey={dataKey}
              onOpenRange={(from, to, opts) => openDateRange(from, to, opts, 'timeline')}
              onDownload={startDateDownload}
              onOpenDay={(month, day, year) => { setOtdJump({ month, day, year, nonce: Date.now() }); setOnThisDayVisited(true); setView('onthisday') }}
              onFullRescan={() => { setCleanupVisited(true); setView('cleanup') }}
            />
          </div>
        )}
        {tagsVisited && (
          <div style={view === 'tags' ? styles.tabPane : styles.tabPaneHidden}>
            <TagsPanel
              active={view === 'tags'}
              onViewPhotos={(tags, mode, select) => {
                exitPhotostreamSelect()
                setTagBackView('tags')
                setDateSearchRequest(null)
                setTagSearchRequest({ tags: tags.map(t => t.replace(/,/g, ' ').trim()), mode, nonce: Date.now() })
                setView('photostream')
                if (select) { setPhotostreamSelectMode(true); setRemoveHint(tags[0] ?? null) }   // Remove this tag from some photos… opens ready to pick, with nothing ticked (#655, Vera)
              }}
              onOpenCleanup={() => { setCleanupVisited(true); setView('cleanup') }}
            />
          </div>
        )}
        {mapVisited && (
          <div style={view === 'map' ? styles.tabPane : styles.tabPaneHidden}>
            <MapPanel
              active={view === 'map'}
              refreshKey={dataKey}
              settingsKey={settingsKey}
              arrival={mapArrival}
              backTo={mapBack ? { label: mapBack.label, onClick: () => {
                if (mapBack.view === 'cleanup') setCleanupVisited(true); else if (mapBack.view === 'onthisday') setOnThisDayVisited(true)
                setView(mapBack.view)
              } } : null}
              onDownload={startDateDownload}
              onFullRescan={() => { setCleanupVisited(true); setView('cleanup') }}
            />
          </div>
        )}
        {cleanupVisited && (
          <div style={view === 'cleanup' ? styles.tabPane : styles.tabPaneHidden}>
            <CleanupPanel
              settingsKey={settingsKey}
              onOpenSettings={() => openSettings('health')}
              onShowOnMap={showOnMap}
              onOpenRange={(from, to, opts) => openDateRange(from, to, opts ?? {}, 'cleanup')}
              onOpenAlbum={(id, title, items) => { exitPhotostreamSelect(); exitAlbumSelect(); setAlbumFreshOpen(n => n + 1); setLoadedAlbumPhotos([]); setSelectedAlbum({ id, title, description: '', photoCount: items, videoCount: 0, coverPhotoUrl: '' }); setAlbumDetailOrigin('cleanup'); setAlbumsVisited(true); setView('album-detail')
                // Health Check knows only the total; count the videos apart so the header doesn't call them photos (3.31 walk)
                void window.flickrAPI.getAlbumMediaCounts(id).then(c => { if (c.photos + c.videos > 0) setSelectedAlbum(a => (a && a.id === id ? { ...a, photoCount: c.photos, videoCount: c.videos } : a)) }).catch(() => undefined) }}
              onGoTab={v => { if (v === 'albums') { setAlbumsVisited(true); setSelectedAlbum(null); setView('albums') } else { setTagsVisited(true); setView('tags') } }}
              backupRequest={backupRequest}
              tagCheckRequest={tagCheckRequest}
              onDownload={startDateDownload}
              onViewPhotos={(tags, mode) => {
                exitPhotostreamSelect()
                setTagBackView('cleanup')
                setDateSearchRequest(null)
                setTagSearchRequest({ tags: tags.map(t => t.replace(/,/g, ' ').trim()), mode, nonce: Date.now() })
                setView('photostream')
              }}
            />
          </div>
        )}
        {albumsVisited && (
          <div style={view === 'albums' ? styles.tabPane : styles.tabPaneHidden}>
            <AlbumList onAlbumSelect={handleAlbumSelect} active={appMode === 'you' && view === 'albums'} />
          </div>
        )}
        {collectionsVisited && (
          <div style={view === 'collections' ? styles.tabPane : styles.tabPaneHidden}>
            <CollectionList onCollectionSelect={handleCollectionSelect} active={appMode === 'you' && view === 'collections'} />
          </div>
        )}
        {currentCollection && (
          <div style={view === 'collection-detail' ? styles.tabPane : styles.tabPaneHidden}>
            <CollectionDetail
              collection={currentCollection}
              onCollectionSelect={handleCollectionSelect}
              onSetSelect={handleSetSelect}
            />
          </div>
        )}
        {selectedAlbum && (
          <div style={view === 'album-detail' ? styles.tabPane : styles.tabPaneHidden}>
            <AlbumPhotoGrid
              key={`${selectedAlbum.id}:${albumFreshOpen}`}
              albumId={selectedAlbum.id}
              onTagFilterChange={setAlbumTagFilter}
              findActive={appMode === 'you' && view === 'album-detail'}
              onPhotoSelect={handleAlbumPhotoSelect}
              selectMode={albumSelectMode}
              selectedIds={albumSelectedIds}
              onToggleSelect={handleAlbumToggleSelect}
              onPhotosLoaded={setLoadedAlbumPhotos}
              onPageInfo={(page, pages) => setAlbumPageInfo({ page, pages })}
              // An album the library doesn't list yet (made since the last Update) still gets a count, so Download album turns on (#544, code review)
              onFirstPage={(total, videos) => { const id = selectedAlbum.id; if (total > 0) setSelectedAlbum(a => (a && a.id === id && a.photoCount + a.videoCount === 0 ? { ...a, photoCount: Math.max(0, total - videos), videoCount: Math.min(videos, total) } : a)) }}
              onFilteredPhotosChange={setAlbumFilteredPhotos}
              onExtraFiltersChange={setAlbumExtraFilters}
              onMediaFilterChange={setAlbumMediaFilter}
              onPrivacyFilterChange={setAlbumPrivacyFilter}
              tagFilterRequest={albumTagRequest}
              onSearchWholePhotostream={showPhotostreamTag}
              handledTagRequest={handledAlbumTag}
            />
          </div>
        )}
        {detailPhoto && (
          <div style={view === 'photo-detail' ? styles.tabPane : styles.tabPaneHidden}>
            <PhotoDetail
              photo={detailPhoto}
              nextPhoto={detailPhotos[photoDetailIndex! + 1]}
              index={photoDetailIndex!}
              total={detailPhotos.length}
              hasMore={detailHasMore}
              canGoPrev={photoDetailIndex! > 0}
              canGoNext={photoDetailIndex! < detailPhotos.length - 1 || detailHasMore}
              onPrev={handlePrevPhoto}
              onNext={handleNextPhoto}
              onClose={handleClosePhotoDetail}
              sourceName={detailSourceName}
              onTagClick={tag => photoDetailSource === 'album' && !detailSnapshot ? handleDetailTagClick(tag) : drillFromViewer({ kind: 'tag', tag, photo: asPeek(detailPhoto) }, photoDetailReturnView, asPeek(detailPhoto), { photos: detailPhotos, index: photoDetailIndex!, name: detailSourceName })}
              onDateClick={(field, day) => drillFromViewer({ kind: 'date', field, day, photo: asPeek(detailPhoto) }, photoDetailReturnView, asPeek(detailPhoto), { photos: detailPhotos, index: photoDetailIndex!, name: detailSourceName })}
            />
          </div>
        )}
        {/* "‹ Back to the photo" after a tag or date click in the Photostream's own viewer opens that photo again on top (#542) */}
        {returnPeek && <PhotoPeek photos={returnPeek.list ?? [returnPeek.photo]} start={returnPeek.at ?? 0} sourceName={returnPeek.name} onClose={() => setReturnPeek(null)} />}
        </ErrorBoundary>
      </main>

      {showResetConfirm && selectedAlbum && (
        <Dialog label="Clear download records" size="small" onClose={() => setShowResetConfirm(false)} cardStyle={{ padding: 24 }}>
            <p style={styles.confirmTitle}>Clear download records?</p>
            <p style={styles.confirmBody}>
              This removes the download record for all {((selectedAlbum.photoCount ?? 0) + (selectedAlbum.videoCount ?? 0)).toLocaleString()} items in &ldquo;{selectedAlbum.title}&rdquo;.<br /><br />Smart Download will then treat them as never downloaded.{(selectedAlbum.videoCount ?? 0) > 0 && ' Videos will show as not saved in Video originals.'}<br /><br />Your downloaded files are not touched.
            </p>
            {resetError && <p role="alert" style={{ ...styles.confirmBody, color: 'var(--ff-error)', marginTop: -8 }}>{resetError}</p>}
            <div style={styles.confirmActions}>
              <button style={styles.confirmCancel} onClick={() => setShowResetConfirm(false)}>Cancel</button>
              <button style={styles.confirmDestructive} onClick={handleResetRecords}>Clear records</button>
            </div>
</Dialog>
      )}
      {collectionToDownload && (() => {
        const albums = collectionAlbums(collectionToDownload)
        const col = collectionToDownload
        const start = (): void => {
          setCollectionToDownload(null)
          window.flickrAPI.startCollectionBatch(col)
            .then(r => setCollectionNote(r.skipped > 0 ? `${r.queued} album${r.queued !== 1 ? 's' : ''} queued. ${r.skipped} already waiting or downloading, so not added again.` : null))
            .catch(() => setCollectionNote('Couldn\u2019t start the download. Try again.'))
        }
        return (
          <Dialog label="Download all albums" size="small" onClose={() => setCollectionToDownload(null)} cardStyle={{ padding: 24 }}>
            <p style={styles.confirmTitle}>Download all albums in &ldquo;{col.title}&rdquo;?</p>
            <p style={styles.confirmBody}>
              {albums.length === 0
                ? 'There are no albums in this collection.'
                : <>{albums.length.toLocaleString()} album{albums.length !== 1 ? 's' : ''}, including any in sub-collections, will be added to the download queue. Each saves into its own folder, inside a folder named for the collection.<br /><br />An album that is already waiting or downloading is not added again.</>}
            </p>
            <div style={styles.confirmActions}>
              <button style={styles.confirmCancel} onClick={() => setCollectionToDownload(null)}>Cancel</button>
              {albums.length > 0 && <button style={styles.downloadAllBtn} onClick={start}>Download {albums.length.toLocaleString()} album{albums.length !== 1 ? 's' : ''}</button>}
            </div>
          </Dialog>
        )
      })()}
      {showSignOutConfirm && <SignOutDialog username={user.username} startAt={showSignOutConfirm} onClose={() => setShowSignOutConfirm(false)} onSignOut={onSignOut} />}
      {dataBox === 'backup' && <BackupDialog onClose={() => setDataBox(null)} />}
      {dataBox === 'restore' && <RestoreDialog onClose={() => setDataBox(null)} />}
      {showSettings && <SettingsModal initialTab={settingsTab} onClose={() => { setShowSettings(false); setSettingsKey(k => k + 1) }} updateVersion={updateVersion ?? undefined} />}
      {showHistory && <HistoryPanel onClose={() => setShowHistory(false)} />}
      {aboutVersion && <AboutModal version={aboutVersion} onClose={() => setAboutVersion(null)} />}
      {showAppHealth && <AppHealthModal onClose={() => setShowAppHealth(false)} />}
      {pendingDownload && (
        <DownloadConfirmModal
          pending={pendingDownload}
          settingsKey={settingsKey}
          isPro={user.isPro}
          onCancel={() => setPendingDownload(null)}
          onOpenSettings={() => openSettings()}
        />
      )}

      {(batchProgress || completedBatches.length > 0) && (
        <DownloadQueueBar
          progress={batchProgress}
          completedBatches={completedBatches}
          onDismiss={handleBatchDismiss}
          onStackedDismiss={handleStackedDismiss}
          onDismissAll={handleDismissAll}
          onTriedAgain={handleTriedAgain}
          onShowSmaller={showSmaller}
        />
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
    backgroundColor: 'var(--ff-grey-100)'
  },
  header: {
    display: 'flex',
    alignItems: 'stretch',
    justifyContent: 'space-between',
    backgroundColor: 'var(--ff-cream)',
    borderBottom: '1px solid var(--ff-border)',
    minHeight: '52px',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'stretch',
    flexShrink: 0,
  },
  wordmark: {
    fontSize: '22px',
    fontWeight: '700',
    letterSpacing: '-0.02em',
    lineHeight: 1,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    padding: '0 16px',
  },
  headerDivider: {
    width: '1px',
    backgroundColor: 'var(--ff-border)',
    margin: '8px 0',
  },
  modeTabs: {
    display: 'flex',
    alignItems: 'stretch',
  },
  modeTab: {
    background: 'none',
    border: 'none',
    borderBottom: '3px solid transparent',
    padding: '0 16px',
    fontSize: '14px',
    fontWeight: '700',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    whiteSpace: 'nowrap' as const,
    letterSpacing: '-0.01em',
  },
  modeTabActive: {
    color: 'var(--ff-blue)',
    borderBottom: '3px solid var(--ff-blue)',
  },
  proBadge: {
    fontSize: '11px',
    fontWeight: '700',
    color: 'var(--ff-pink)',
    backgroundColor: 'color-mix(in srgb, var(--ff-pink) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--ff-pink) 30%, transparent)',
    borderRadius: '4px',
    padding: '0px 4px',
    letterSpacing: '0.06em',
    lineHeight: '1.4'
  },
  upkeepDot: { position: 'absolute', top: -2, right: -2, width: 9, height: 9, borderRadius: '50%', background: 'var(--ff-warning)', border: '2px solid var(--ff-surface)' },
  upkeepDotInline: { display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: 'var(--ff-warning)', marginLeft: 6, verticalAlign: 'middle' },
  avatarBtn: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    borderRadius: '50px',
    overflow: 'visible',
    cursor: 'pointer',
    border: '1px solid var(--ff-line-strong)',
    background: 'none',
    padding: '2px 8px 2px 2px',
    flexShrink: 0,
  },
  avatarBtnImg: {
    width: '26px',
    height: '26px',
    borderRadius: '50%',
    objectFit: 'cover' as const,
    display: 'block',
    flexShrink: 0,
  },
  avatarPopover: {
    position: 'absolute' as const,
    top: 'calc(100% + 8px)',
    right: 0,
    backgroundColor: 'var(--ff-surface)',
    border: '1px solid var(--ff-line-strong)',
    borderRadius: '8px',
    boxShadow: '0 4px 20px var(--ff-shadow-mid)',
    zIndex: 'var(--ff-z-menu)',
    minWidth: '220px',
    padding: '12px',
  },
  avatarPopoverUser: {
    display: 'flex',
    gap: '8px',
    alignItems: 'flex-start',
  },
  avatarPopoverImg: {
    width: '44px',
    height: '44px',
    borderRadius: '50%',
    objectFit: 'cover' as const,
    flexShrink: 0,
    border: '1.5px solid var(--ff-line-strong)',
  },
  avatarPopoverName: {
    fontSize: '14px',
    fontWeight: '700',
    color: 'var(--ff-text)',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    marginBottom: '2px',
  },
  avatarPopoverHandle: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
    marginBottom: '2px',
  },
  avatarPopoverSince: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
  },
  avatarPopoverDivider: {
    height: '1px',
    backgroundColor: 'var(--ff-grey-100)',
    margin: '8px 0',
  },
  avatarPopoverItem: {
    display: 'block',
    background: 'none',
    border: 'none',
    padding: '0 0 8px',
    fontSize: '13px',
    color: 'var(--ff-text)',
    cursor: 'pointer',
    textAlign: 'left' as const,
  },
  avatarPopoverSignOut: {
    background: 'none',
    border: 'none',
    padding: '0',
    fontSize: '13px',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    textDecoration: 'underline',
    textDecorationStyle: 'dotted' as const,
  },
  tabBar: {
    display: 'flex',
    flexWrap: 'wrap',           // the buttons on the right drop under the tabs in a narrow window instead of running off the edge
    alignItems: 'center',
    justifyContent: 'space-between',
    rowGap: '2px',
    borderBottom: '1px solid var(--ff-border)',
    backgroundColor: 'var(--ff-surface)',
    paddingLeft: '24px',
    paddingRight: '16px'
  },
  tabGroup: {
    display: 'flex',
    flexWrap: 'wrap',           // if the tabs do not fit in a narrow window, whole tabs move to a second line (never clipped, never a label folded in two)
    gap: '0',
    minWidth: 0
  },
  tabDivider: {
    width: '1px',
    height: '18px',
    background: 'var(--ff-border)',
    margin: '0 8px',
    alignSelf: 'center',
    flexShrink: 0
  },
  tab: {
    ...tabMark,
    background: 'none',
    border: 'none',
    borderBottom: '2px solid transparent',
    padding: '8px 16px',
    fontSize: '14px',
    fontWeight: '400',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    marginBottom: '0px',
    whiteSpace: 'nowrap',       // "On This Day" and "Health Check" used to fold onto two or three lines in a narrow window
    flexShrink: 0
  },
  tabActive: {
    color: 'var(--ff-pink)',
    borderBottom: '2px solid var(--ff-pink)'
  },
  albumHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    flexWrap: 'wrap',   // in a narrow window the buttons move to a second line instead of squeezing the title and running off the edge (3.31 UAT)
    rowGap: '8px',
    padding: '8px 24px',
    backgroundColor: 'var(--ff-surface)',
    borderBottom: '1px solid var(--ff-border)'
  },
  backButton: { ...linkBtn, fontSize: '13px', flexShrink: 0 },
  albumTitle: { ...headingCard, minWidth: 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },   // one line, cut with … (full name on hover)
  albumActions: { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: '12px', marginLeft: 'auto', flexShrink: 0, maxWidth: '100%' },
  albumCount: {
    fontSize: '13px',
    color: 'var(--ff-text-secondary)',
    whiteSpace: 'nowrap'
  },
  downloadAllBtn: { ...primaryBtn, flexShrink: 0 },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '0 16px',
    minWidth: 0,                // the account button must never be pushed off the edge: only the tag-edit button inside gives way
  },
  iconButton: {
    backgroundColor: 'transparent',
    border: '1px solid var(--ff-line-strong)',
    borderRadius: '6px',
    padding: '8px',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonLabeled: {
    gap: '4px',
    padding: '6px 8px',
  },
  iconButtonLabel: {
    fontSize: '12px',
    fontWeight: '400',
    color: 'var(--ff-text-secondary)',
    letterSpacing: '-0.01em',
    lineHeight: 1,
  },
  updateBadge: {
    position: 'absolute' as const,
    top: '1px', right: '1px',
    width: '8px', height: '8px', borderRadius: '50%',
    backgroundColor: 'var(--ff-pink)', border: '2px solid var(--ff-white)',
    pointerEvents: 'none' as const,
  },
  iconTooltip: {
    position: 'absolute' as const,
    top: 'calc(100% + 6px)',
    right: 0,
    backgroundColor: 'var(--ff-text)',
    color: 'var(--ff-white)',
    fontSize: '12px',
    padding: '4px 8px',
    borderRadius: '6px',
    whiteSpace: 'nowrap' as const,
    pointerEvents: 'none' as const,
    zIndex: 'var(--ff-z-hover)',
  },
  downloadAllButton: { ...primaryBtn, flexShrink: 0 },
  downloadAllButtonDisabled: {
    opacity: 0.5,
    cursor: 'not-allowed'
  },
  refreshButton: {
    background: 'none',
    border: '1px solid var(--ff-line-strong)',
    borderRadius: '6px',
    padding: '4px 8px',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  selectButton: { ...quietBtn, flexShrink: 0, display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' },
  // Takes a tag off photos, so it has the red ink and edge Delete has in the Edit tag card (Clara, 3.38); a long tag name shortens with …
  removeTagButton: { ...quietBtn, flexShrink: 0, maxWidth: 320, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap', color: 'var(--ff-error-ink)', border: '1px solid var(--ff-error)' },
  removeTagLabel: { overflow: 'hidden', textOverflow: 'ellipsis' },
  menuLine: { background: 'none', border: 'none', padding: '6px 4px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer', textAlign: 'left', width: '100%', whiteSpace: 'nowrap' },
  doneButton: {
    background: 'none',
    border: 'none',
    padding: '4px 8px',
    fontSize: '13px',
    fontWeight: '700',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    flexShrink: 0
  },
  photostreamToolbar: {
    display: 'flex',
    flexWrap: 'wrap',   // a narrow window wraps the buttons onto a second row instead of squeezing them (3.38 UAT: "R…")
    alignItems: 'center',
    gap: '8px',
    padding: '8px 24px',
    backgroundColor: 'var(--ff-surface)',
    borderBottom: '1px solid var(--ff-border)',
    minHeight: '40px'
  },
  selectedCount: {
    fontSize: '13px',
    color: 'var(--ff-text-secondary)'
  },
  main: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative'
  },
  // clip, not hidden: a hidden overflow can still be scrolled by code or by moving keyboard focus, and nobody can scroll it back (#695)
  tabPane: {
    position: 'absolute',
    inset: 0,
    overflow: 'clip'
  },
  tabPaneHidden: {
    position: 'absolute',
    inset: 0,
    overflow: 'clip',
    display: 'none'
  },
  overflowBtn: {
    background: 'none', border: '1px solid var(--ff-line-strong)', borderRadius: '6px',
    padding: '4px 8px', fontSize: '16px', color: 'var(--ff-text-secondary)', cursor: 'pointer',
    flexShrink: 0, lineHeight: 1,
  },
  overflowMenu: {
    position: 'absolute' as const, top: 'calc(100% + 4px)', right: 0,
    background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: '8px',
    boxShadow: '0 4px 16px var(--ff-shadow-soft)', zIndex: 'var(--ff-z-menu)', minWidth: '190px', padding: '4px',
  },
  overflowMenuItemDestructive: {
    display: 'block', width: '100%', textAlign: 'left' as const, background: 'none', border: 'none',
    padding: '8px 12px', fontSize: '13px', color: 'var(--ff-error)', cursor: 'pointer', borderRadius: '6px',
  },
  confirmTitle: { ...headingDialog, margin: '0 0 8px' },
  confirmBody: { fontSize: '13px', color: 'var(--ff-text-secondary)', lineHeight: '1.5', margin: '0 0 16px' },
  confirmActions: { display: 'flex', gap: '8px', justifyContent: 'flex-end' as const },
  confirmCancel: { ...quietBtn },
  confirmDestructive: {
    background: 'var(--ff-error)', border: 'none', borderRadius: '8px',
    padding: '8px 16px', fontSize: '14px', fontWeight: '700' as const, color: 'var(--ff-white)', cursor: 'pointer',
  },
}
