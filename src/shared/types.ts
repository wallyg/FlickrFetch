// Shared types used by both main process and renderer
import type { TidyKind } from './titleTidy'

export interface FlickrUser {
  nsid: string
  username: string
  realname: string
  avatarUrl: string
  isPro?: boolean      // undefined when Flickr could not be asked (offline, throttled): then nothing is assumed about the account
  memberSince?: number  // year extracted from datecreate Unix timestamp; undefined when Flickr could not be asked
}

export interface FlickrTokenData {
  accessToken: string
  accessTokenSecret: string
  nsid: string
  username: string
  realname: string
  perms?: 'read' | 'write'   // what Flickr allows this sign-in to do; missing on older sign-ins, which can only read
  keyPrint?: string   // a fingerprint of the key that made this sign-in (#317); missing on sign-ins made before 3.17, which are trusted
}

export interface FlickrPhoto {
  id: string
  title: string
  thumbnailUrl: string
  url_m?: string         // medium-size URL (240px longest side); used for justified grid
  width_m?: number       // pixel width at medium size; used for justified aspect ratio
  height_m?: number      // pixel height at medium size; used for justified aspect ratio
  dateTaken: string
  media?: 'photo' | 'video'
  datePosted?: string    // Unix timestamp string from Flickr date_upload extra
  ispublic?: number
  isfriend?: number
  isfamily?: number
  tags?: string[]        // populated when extras=tags is requested (album view)
  lastUpdate?: number    // Flickr last_update unix timestamp (seconds); used for Smart Download Updated
  description?: string   // only where a screen searches it: an album's photos (3.37)
  license?: string       // Flickr license id string ('0'=ARR, '1'-'6'=CC, '7','9','10'=PD, '8'=US Gov)
}

export type FileNamingCore = 'title' | 'id' | 'id-title' | 'title-id'
export type FileNamingSep = '.' | '-' | '_' | ' ' | '|'
export type DateFormat = string   // a date pattern such as yyyy-MM-dd (see shared/dateStamp.ts); saved settings from before patterns hold one of four old formats and are migrated on load
export type PartPosition = 'off' | 'prefix' | 'suffix'
export type CaseTransform = 'none' | 'lowercase' | 'uppercase'
export type DownloadSize = 'original' | 'xlarge' | 'large' | 'medium' | 'small' | 'square'
export type ConflictBehavior = 'skip' | 'rename' | 'overwrite'

export interface FileNamingConfig {
  core: FileNamingCore
  separator: FileNamingSep
  date: { position: PartPosition; format: DateFormat }
  sequence: { position: PartPosition }
  customText: { position: PartPosition; text: string }
  caseTransform: CaseTransform
  charSubstitution: boolean  // replace spaces in title with separator
  sizeToken: { position: PartPosition }  // size indicator as prefix or suffix
  subStripParens?: boolean     // strip '(' and ')' before sanitization
  subStripBrackets?: boolean   // strip '[' and ']' before sanitization
}

export interface AppSettings {
  fileNaming: FileNamingConfig
  downloadFolder: string
  showDockProgress: boolean
  notifyOnComplete: boolean
  conflictBehavior: ConflictBehavior
  downloadSize: DownloadSize
  openFinderOnComplete: boolean
  metadata: MetadataSettings
  onThisDayCard?: boolean      // show the On This Day card at the top of My Flickr (default on)
  onThisDayNotify?: boolean    // one macOS notification a day with today's On This Day (default off)
  autoUpdateWhen?: 'open' | 'daily' | 'off'   // quietly Update the library list: every time the app opens, once a day (default), or never
  autoUpdate?: boolean         // earlier form of the same setting (false = off); autoUpdateWhen wins when both exist
  auditGenericWords?: string[] // the words the 'generic tags' check flags (a trailing * matches anything that starts that way); default list in cleanupRules.ts
  spellLanguages?: string[]    // the Mac spell checker's languages the spelling checks ask (Misspelled title, Possible typos, Tags run together); English is always in. Default: SPELL_DEFAULT (3.30, #406)
  devPretendFree?: boolean     // development builds only: show the free-account size notes (#126) although the account is Pro
  healthTagLimit?: number      // the 'too many tags' check flags photos with at least this many tags (2 to 75, default 65)
  healthSentenceMin?: number   // Sentence tags flags tags with at least this many letters and digits (20 to 200, default 75; #403)
  titleTidy?: { kinds?: string[] }   // Spacing and punctuation in title: the kinds looked for (Tune checks, #372)
  healthScope?: Partial<{ videos: boolean; locVideos: 'same' | 'include' | 'leave'; locPrivacy: 'all' | 'public' | 'notPublic' }>   // which photos the Photos checks look at (Tune checks, #246); see shared/healthScope.ts
  duplicates?: Partial<DuplicateSettings>   // the number behind the Possible duplicates check (Tune checks)
  locationHints?: Partial<LocationHintSettings>   // the numbers behind the location and title hints in the Photos checks (Tune checks)
  missingTags?: Partial<MissingTagSettings>   // the numbers behind the "Photos missing a tag" check (Tune checks)
  possessiveVenueWords?: string[]           // One-word tags ending in 's: tags that make a possessive the name of a place (#498); missing = the standard list
  possessiveVenueShare?: number             // ...and the share of its photos (10 to 90 percent) that must carry one (#498)
  newChecks?: Record<string, { first: number; opened?: boolean }>   // when each new check was first seen and whether its list was opened: its New label (3.35)
  placeTagPrivacy?: 'public' | 'all'          // No country or state tag: look at public photos only (the default) or all (#303)
  albumFit?: Partial<AlbumFitSettings>   // the numbers behind the Album fit lists (Tune checks); anything missing uses its default
  cleanupRules?: Record<string, 'off' | 'optional' | 'on'>   // per check in the Cleanup tab; see shared/cleanupRules.ts
  mapStreet?: boolean          // the Map tab's street map: true on, false off, missing = never asked (the first time it is turned on, a note explains it)
  mapCacheMb?: number          // room for the saved street pictures, in megabytes (20 to 5000, default 300)
}

export interface MapCacheInfo { bytes: number; files: number }

export interface BatchProgress {
  current: number       // number completed so far
  total: number
  albumTitle: string
  activeTitle: string   // file currently being fetched/downloaded
  latestTitle: string   // most recently completed
  latestFilePath: string | null
  status: 'running' | 'done' | 'cancelled' | 'error'
  allTitles?: string[]  // full ordered list, sent once in the initial event
  queuedCount?: number   // how many batches are waiting behind this one
  queuedAlbums?: { id: string; title: string; photoCount?: number; videoCount?: number }[]
  error?: string
  skippedCount?: number                   // collision skips (file already exists, behavior = skip)
  skippedSizeUnavailableCount?: number    // photos where the requested size doesn't exist on Flickr
  keptLargerCount?: number                // photos left out because the copy in the folder is larger (#350)
  noDownloadCount?: number                // someone else's photos that Flickr doesn't allow downloading (#632)
  savedCount?: number                     // files saved so far
  unrecordedCount?: number                // saved, but FlickrFetch couldn't note them as downloaded
  smallerCount?: number                   // photos saved smaller than the Original that was asked for (free accounts, #126)
  failedCount?: number                    // photos that errored and were skipped
  failedPhotos?: FailedPhoto[]
  gonePhotos?: FailedPhoto[]   // no longer on Flickr: deleted, or no longer visible to you; not failed and not tried again (#425)
  tryAgainId?: string        // set when Try again can be pressed: the number of the download that ended. The app itself remembers what it was (#350)
  zipLost?: boolean          // the photos came down but the ZIP was never saved (#809)
  saveFolder?: string        // the folder this batch saved into (not set for a ZIP), for Show in Finder
  zipMode?: boolean          // the batch was saved as a ZIP archive
  smartFilteredCount?: number // photos excluded by smart filter (Never Downloaded / Download Updated)
  paused?: boolean
  waiting?: 'busy' | 'no-answer'   // waiting on Flickr before trying a photo again (#472): Flickr said it's busy, or didn't answer
  pausedReason?: 'busy' | 'disk' | 'videos'   // paused by itself: Flickr kept saying it was busy (third review, 6 Dec), the disk is nearly full (3.26), or the save window is open (3.28)
  completedAt?: number  // ms epoch: when the download finished or was canceled (#479)
  videosLeft?: number         // on a finished or canceled download: videos the Videos choice left out (#479, as in the history)
  videosHow?: VideosApart['how']
  videosNotSaved?: number     // of those sent to the save window, how many still have no saved original (#473)
}

/** What pressing Try again did. No message and not ok: the person said no to the question about originals. */
export interface TryAgainReply { ok: boolean; message?: string }

/** A photo a download couldn't save, and why (the reason is recorded from 3.26 on) */
export interface FailedPhoto { id: string; title: string; reason?: string; seq?: number }   // seq: its number in the album or photostream, for Try again (#432)

export interface BatchLogEntry {
  id: number
  createdAt: number            // ms since epoch
  source: string               // album name / 'Photostream' / 'Selected Photos'
  sourceType: 'album' | 'photostream' | 'selected' | 'discover' | 'discover_people' | 'discover_groups'
  total: number
  downloaded: number
  skippedCollision: number
  failed: number
  status: 'complete' | 'partial' | 'cancelled' | 'error'
  failedPhotos?: FailedPhoto[]
  gonePhotos?: FailedPhoto[]   // no longer on Flickr: deleted, or no longer visible to you; not failed and not tried again (#425)
  notTried?: number            // canceled: how many weren't tried yet (#473); undefined = recorded before 3.28
  unavailable?: number         // photos Flickr doesn't have in the size asked for (recorded from 3.46)
  keptLarger?: number          // left out because the copy in the folder is larger (#350)
  problem?: string             // why it couldn't start, stopped partway, or kept nothing (3.46)
  videosLeft?: number          // videos this download left out because of the Videos choice (#473)
  videosHow?: VideosApart['how']
  videosNotSaved?: number      // of the videos sent to the save window, how many had no saved original when this download ended (#473)
}

/** Videos a download leaves out because of the Videos choice (#473): skipped, or sent to the save window to save their originals. count and ids are
 *  given for a list of photos; for an album or the photostream the download finds them itself. */
export interface VideosApart { how: 'skipped' | 'separately'; count?: number; ids?: string[] }

export interface PhotoDownloadRecord {
  photoId: string
  lastDownloadedAt: number     // ms since epoch (when we downloaded it)
  flickrLastUpdate: number     // Flickr's last_update timestamp (seconds) at download time
  title: string
  thumbnailUrl: string
  sizeLabel?: string           // the Flickr size it came down at ('Original', 'Large', ...); empty for downloads from before 3.6
  sizeLimited?: boolean        // the Original was asked for and Flickr gave a smaller size (free accounts)
}

/** Photos in a download that were downloaded before, and where they were saved (#437) */
export interface AlreadyDownloaded {
  downloaded: number                          // how many of the photos have been downloaded before
  ids: string[]                               // which ones
  places: { folder: string; count: number }[] // where they were saved, most photos first; a photo saved twice counts in both
  noPlace: number                             // downloaded before 3.26, so the folder is not known
  of?: number                                 // how many photos it looked at (an album's or the library's, from the library list)
  videoIds?: string[]                         // which of `ids` are videos (#453)
  originalIds?: string[]                      // which of `ids` are videos whose original is saved (#453)
  photoPlaces?: { folder: string; count: number }[]   // places, for the photos alone (#453)
  photoNoPlace?: number
}
/** How big a download will be and whether it fits on the disk (#116). bytes is null when it couldn't be worked out. */
export interface DownloadEstimate {
  bytes: number | null
  free: number | null              // free space on the download folder's disk
  fit: DiskFit
  measured: number                 // how many photos were measured to make the estimate
  videosGuessed: boolean           // videos are a rough guess (Flickr doesn't say how big they are)
  seconds: number | null           // about how long it will take, from recent downloads; null until one has been timed
}
/** no = bigger than the free space; low = would leave under 5 GB (the download would pause before the end); tight = would leave under 20 GB
 *  and takes more than a quarter of what's free */
export type DiskFit = 'yes' | 'tight' | 'low' | 'no' | 'unknown'
/** What a download covers, so the confirmation can count the photos in it already downloaded */
export type DownloadScope = { photoIds: string[] } | { albumId: string } | { photostream: true }

export interface PhotoRecordQuery {
  title?: string
  photoId?: string
  dateMin?: number  // ms since epoch
  dateMax?: number  // ms since epoch
}

// Same shape as PhotoDownloadRecord but stored in a separate table so
// Discover downloads never interfere with Smart Download checks on your own photos.
export interface DiscoverDownloadRecord extends PhotoDownloadRecord {
  source: string
}

export interface MetadataSettings {
  embedTitle: boolean
  embedDescription: boolean
  embedTags: boolean
  embedDateTaken: boolean
  embedCreator: boolean
  embedGps: boolean
  stripGpsFromPrivate: boolean
  embedLicense: boolean
  embedPhotoUrl: boolean
  embedPhotoId: boolean
  writeSidecarJson: boolean
  keepDescriptionHtml: boolean   // true = embed Flickr's original HTML description; false = plain text
}

export type LicenseFilter = 'all' | 'cc' | 'public' | 'gov' | 'arr'

export interface PhotoInfo {
  id: string
  title: string
  description: string
  tags: string[]
  dateTaken: string | null
  latitude: number | null
  longitude: number | null
  locationName?: string
  ownerName: string
  ownerPathAlias: string
  license: string
  isPrivate: boolean
  isPublic?: boolean   // visible to everyone (from Flickr's visibility); used to warn before downloading an original while signed out (#421)
  ownerNsid?: string   // the photo owner's account (#435)
  theirTags?: TheirTag[]   // on your own photos: which of the tags someone else added (#657). They are in `tags` too
  media?: 'photo' | 'video'
  // Filled in for a viewer opened from a list that doesn't carry them (On This Day, the Timeline, the Map, a photo found by its ID) (3.32 UAT)
  datePosted?: number   // uploaded, Unix seconds
  lastUpdate?: number   // last changed on Flickr, Unix seconds
  visibility?: { ispublic: number; isfriend: number; isfamily: number }
}

export interface PhotoSize {
  label: string
  width: number
  height: number
  source: string
  media: 'photo' | 'video'
  noDownload?: true   // Flickr says you may not download this photo (#632). Set on every size of it
}

export interface PhotoPage {
  photos: FlickrPhoto[]
  page: number
  pages: number
  total: number
  // A title search (3.37): read from the library list on this Mac (complete), or checked against Flickr's results, where `checked` says how many
  // were looked at and `capped` that it stopped before the end
  fromLibrary?: boolean
  libraryAt?: number | null   // when the library list a library search read was last updated (3.37 code review)
  checked?: number
  capped?: boolean
  needsRebuild?: boolean   // it stopped early only because the library list hasn't been rebuilt since 3.37
}

export interface FlickrAlbum {
  id: string
  title: string
  description: string
  photoCount: number
  videoCount: number
  coverPhotoUrl: string
  created?: number   // when the album was made, in seconds
}

export interface AlbumPage {
  albums: FlickrAlbum[]
  page: number
  pages: number
  total: number
}

export interface FlickrSet {
  id: string
  title: string
  description: string
  coverPhotoUrl?: string
  photoCount?: number   // these three are missing when the album list couldn't be read with the collections
  videoCount?: number
  created?: number
}

export interface FlickrCollection {
  id: string
  title: string
  description: string
  iconUrl: string
  coverUrls: string[]   // up to 4 album cover URLs for 2×2 collage thumbnail
  collections: FlickrCollection[]
  sets: FlickrSet[]
}

export interface CameraExif {
  camera?: string       // make + model, e.g. "Canon EOS 5D Mark IV"
  lens?: string
  aperture?: string     // e.g. "f/2.8"
  shutterSpeed?: string // e.g. "1/500 sec"
  iso?: string          // e.g. "800"
  focalLength?: string  // e.g. "85 mm"
}

export type SearchOperator = 'contains' | 'starts' | 'ends' | 'exact' | 'desc'   // desc: Title or description (3.37)
export type DateRangeField = 'taken' | 'posted'
export type TagMode = 'any' | 'all'

export interface PhotoSearchParams {
  query?: string
  operator?: SearchOperator
  tagQuery?: string
  tagMode?: TagMode    // 'any' = OR across tags, 'all' = AND; defaults to 'any'
  dateField?: DateRangeField
  dateMin?: string   // YYYY-MM-DD
  dateMax?: string   // YYYY-MM-DD
  needLicense?: boolean   // the License filter is on: a library-list search needs every photo's license (3.37)
}

/** The filters beside a Photostream search, as Select all sends them (#622). Every one is always sent, so a missing one is never read as "off". */
export interface PickFilters {
  media: 'all' | 'photo' | 'video'
  privacy: 'all' | import('./privacy').PrivacyLevel
  downloaded: 'all' | 'downloaded' | 'not-downloaded'
  license: LicenseFilter
}
/** Photos chosen for an edit: their numbers when picked by hand, or a Select all list kept in the main process, less the ones unticked since, plus any
 *  picked by hand. count: how many the button said. */
export interface FrozenPick { list: number; without: string[]; also: string[]; count: number }
export type PhotoPick = string[] | FrozenPick
/** title null: not in the library list, so the window's own title is used */
export interface PickItem { id: string; title: string | null; media: 'photo' | 'video' }
/** no: why the library list can't answer. rebuild: it needs a Rebuild first; list: there's no list yet; off: the search or a filter wasn't understood. */
export type MatchCount = { ok: true; count: number } | { ok: false; no: 'rebuild' | 'list' | 'off' }
export type MatchList = { ok: true; list: number; ids: string[] } | { ok: false; no: 'rebuild' | 'list' | 'off' }

export interface DiscoverUser {
  nsid: string
  username: string
  realname: string
  avatarUrl: string
  photoCount?: number
}

// Who follows you (#447), read from Flickr's own followers page with the flickr.com sign-in
export type FollowerSee = 'mutual' | 'one-way'
export interface FollowerPerson { nsid: string; username: string; realname: string; avatarUrl: string; added: string }   // added: Flickr's words, like "2 months ago"
export type FollowerPage =
  | { ok: true; counts: { all: number; oneWay: number; mutual: number }; people: FollowerPerson[]; page: number; pages: number }
  | { ok: false; reason: 'signedOut' | 'unreadable' | 'off' }   // off: FOLLOWERS_ON (#632)
export interface DiscoverContact {
  nsid: string
  username: string
  realname: string
  avatarUrl: string
}

export interface DiscoverGroup {
  id: string
  nsid: string
  name: string
  memberCount?: number
  photoCount?: number
  iconUrl?: string
}

export type AuthStatus = 'loading' | 'unauthenticated' | 'authenticated' | 'error'

export interface AuthState {
  status: AuthStatus
  user: FlickrUser | null
  error: string | null
}

// ── Tag index (Tags tab) ─────────────────────────────────────────────────────

/** What Refresh did for the library (#748): an update goes, waits for the title fixes, isn't needed because a Rebuild is going, or there's nothing to update. */
export type LibraryRefresh = 'started' | 'waiting' | 'rebuilding' | 'none'

export interface TagIndexStatus {
  hasIndex: boolean
  scanning: boolean
  rebuilding?: boolean            // the one going is a Rebuild, which has the large card; an update has the small sign at the top (#748)
  updateWaits?: boolean           // an update asked for waits until the title fixes are done
  lastScanAt: number | null       // ms; last completed scan or refresh
  checksAt?: number | null        // ms; the update Health Check's lists are about, a few seconds behind lastScanAt after an update (#746)
  lastFullScanAt: number | null   // ms; last completed full scan
  indexedPhotos: number
  tagCount: number
  flickrTotal: number | null      // photo total reported by Flickr at the last check
  hasSpellings: boolean           // true when the as-typed spellings were fetched ("New York")
  hasCatalog: boolean             // true when the scan also saved each photo's privacy and location (3.5), for On This Day and the Timeline
  hasCatalogV3: boolean           // true when it also saved the media type, upload date and description flags (3.6)
  hasAlbums: boolean              // true when the albums and which photo is in which album have been read (3.7)
  albumsPartial?: boolean         // true when Flickr's album list came back incomplete at the last update, so none were removed (#824)
  hasPhotoMeta: boolean           // true when the scan also saved titles, descriptions, locations and thumbnails
  historyToday?: { changed: number; gone: number; new: number } | null   // library history for today (#579): changed elsewhere, left, new
  autoUpdate?: 'open' | 'daily' | 'off'   // when the list updates on its own (Settings)
}

export interface TagScanProgress {
  mode: 'full' | 'refresh'
  phase: 'scanning' | 'finishing' | 'missing' | 'albums' | 'done' | 'cancelled' | 'error'
  page: number
  pages: number
  photos: number
  total: number
  error?: string
}

export interface TagRow {
  name: string      // Flickr's clean form ("newyork"); this is the key for filtering photos
  display: string   // best as-typed spelling ("New York"); falls back to name
  variants: number  // how many different spellings exist for this tag (1 = consistent)
  spellings: string[] // every spelling typed for this tag (empty when only the clean form is known)
  count: number
}

export type TagTextOperator = 'contains' | 'startsWith' | 'endsWith' | 'exact'

export interface TagListQuery {
  prefix?: string              // letter or letter pair chosen in the strip ('' = all)
  afterPrefix?: 'other'        // with prefix: next character is not a letter or digit
  other?: boolean              // true = tags that start with a non-Latin letter or symbol
  script?: string              // with other: only this bucket (latin, cyrillic, greek, arabic, hebrew, indic, cjk, korean, seasia, digits, misc)
  base?: string                // with other + latin: only tags whose first letter is this plain letter once accents are removed (é -> e)
  digits?: boolean             // true = tags that start with a digit
  text?: string                // text typed in the filter box
  operator?: TagTextOperator   // how text matches (default contains)
  sort?: 'alpha' | 'alphaDesc' | 'count' | 'countAsc' | 'recent'
  includeMachine?: boolean     // machine tags (contain ':') are hidden unless true
  offset?: number
  limit?: number
}

export interface TagListPage {
  rows: TagRow[]
  total: number
}

export interface TagLetterGroup {
  key: string      // next character: a-z; '#' (all digits) at the top level, 0-9 deeper; 'other'; '' = the bare tag itself
  label: string
  count: number    // tags in this group
}

// ── Tag audit (read-only report of likely tag problems) ──────────────────────
/** Names broken into pieces (#690): how the name broke, the broken tags, the names likely meant, and other rows on the same photos. */
export type BrokenKind = 'split' | 'cut' | 'wrong' | 'loose'
export interface AuditBroken { kind: BrokenKind; tags: string[]; meant: string[]; half?: boolean; left?: string; also: string[] }   // meant is empty when nothing on the photos supports a name; half: only one of a cut tag's two names was found; left: words of a wrongly joined tag that aren't a name of yours
export type AuditCategory = 'broken' | 'glued' | 'typo' | 'notwin' | 'noaccent' | 'junk' | 'lookalike' | 'runon' | 'sentence' | 'spelling' | 'usedonce' | 'generic' | 'numbers' | 'filename' | 'missing' | 'plural' | 'possessive' | 'several' | 'placetag' | 'twocaps' | 'pairs' | 'variant'   // variant: a name you usually write another way, Theatre beside your usual Theater (#691). pairs: the same words in two Flickr tags, one with a lookalike character (#605). twocaps: a word typed with two capitals at the start, "Pearl HArbor" (#391). placetag: photos in a country or US state without your tag for it (#303); the row is the place. several: several of your tags typed as one tag (#496). missing: a tag that photos probably lack (the row is the tag to add; its photos are the ones missing it)
export type AuditStatus = 'open' | 'plan' | 'fine'   // there is no 'fixed': a plan item whose problem is gone drops off the plan (#220)
export type AuditConfidence = 'high' | 'medium' | 'low'

export interface AuditFinding {
  category: AuditCategory
  tag: string             // Flickr's clean form; with the category this identifies the finding
  display: string         // the spelling shown in the Tags tab
  count: number           // photos with this tag
  confidence: AuditConfidence
  replacement: string     // what to replace the tag with: a comma list (it may include the original, to keep it)
  evidence: string
  spellings: string[]     // the first six ways it's typed
  moreSpellings?: number  // how many more there are
  status: AuditStatus
  flickrUrl: string       // this tag's page on your Flickr account (a handy place to fix it by hand)
  clues?: AuditClue[]     // Photos missing a tag: how many of the photos each clue points to
  place?: AuditPlace      // No country or state tag: the place, its learned tags, and whether you confirmed the one to add (#303)
  odd?: AuditOdd          // Odd characters, where the tag is also typed normally
  broken?: AuditBroken    // Names broken into pieces: the broken tags and what was likely meant (#690)
  unflagged?: boolean     // in your plan, though the check no longer flags it
  onFlickr?: { ok: boolean; message: string }   // Edit on Flickr… for this row: offered, or why it's off; missing where the list doesn't have it (#660)
  word?: string           // Possible typos and Tags run together: the word put to the Mac's spell checker in your spelling languages (#406)
  twin?: string           // Possible typos: the clean name of the tag it looks like a slip for
  fromTitles?: string     // Possible typos: the word is flagged in your titles too (its key); marking the tag fine accepts it there (#483)
}
// Flickr counts a tag typed oddly ("MoMA:") and normally ("MoMA") as one, so the odd photos are counted by reading each one (#338). `found` photos are
// known to carry an odd spelling and `unread` are still to be read; once none are, the row's count is `found`, else it is the whole tag's (`tagCount`).
export interface AuditOdd { spellings: string[]; tagCount: number; found: number; unread: number }
// running, done, total: this list being counted now. rows and toRead: its rows not yet counted, and the photos to read for them. behind and ahead: another
// list is being counted first, with this many photos still to read before this one's turn. held: counting waits for something else that needs Flickr.
// stopped: nothing more is counted until the next library update ('you', or why).
export interface OddCountStatus {
  running: boolean; done: number; total: number; message: string; rows: number; toRead: number
  behind?: 'lookalike' | 'junk' | 'twocaps' | 'possessive'; ahead?: number; held?: 'edit' | 'update' | 'download' | 'limit'; stopped?: string; signedOut?: boolean
}
export type OddProgress = Pick<OddCountStatus, 'running' | 'done' | 'total' | 'message'>
// habit: a tag it always travels with (top: the most common one); album; titlePlace: the place its title starts with; near: photos taken right beside it; titleName: the title contains the tag's name
/** No country or state tag (#303): a place and the tags learned for it. `tags[0]` is the most used; `share` is the suggested tag's share of the place's photos. */
export interface AuditPlace { key: string; name: string; level: 'country' | 'state'; tags: string[]; share: number; confirmed: boolean; publicOnly: boolean }
export interface AuditClue { key: 'pair' | 'habit' | 'album' | 'titlePlace' | 'near' | 'titleName' | 'titleArea'; n: number; top?: string }   // titleArea: the area its title names is one of your tags, on most of that place's photos (#370), enough on its own   // pair: a tag habit both ways, enough on its own (#304)

export interface AuditSummaryRow { category: AuditCategory; open: number; plan: number; fine: number }
export interface AuditSummary { computedAt: number; hasIndex: boolean; rows: AuditSummaryRow[]; pending?: AuditCategory[] }   // pending: checks still being worked out, so an empty list doesn't say it's all clear (#690)

export type AuditSort = 'suggested' | 'unsure' | 'most' | 'fewest' | 'alpha' | 'alphaDesc' | 'longest'   // longest: Sentence tags, most letters and digits first (#403)   // suggested = strongest suspicion first (today's order); unsure = the same turned over: the least sure first

export interface AuditListQuery {
  category: AuditCategory
  status: AuditStatus
  search?: string
  sort?: AuditSort
  reason?: string         // Odd characters: show only one kind of problem (the reason text of the rows)
  offset: number
  limit: number
}
export interface AuditListPage { rows: AuditFinding[]; total: number; reasons?: Record<string, number> }   // reasons: Odd characters, how many rows each reason has (before the reason filter)

export type AuditExportQuery = Omit<AuditListQuery, 'offset' | 'limit'>

export interface AuditSetRequest {
  tag: string
  category: AuditCategory
  status: 'open' | 'plan' | 'fine'   // 'open' clears a plan or fine mark
  replacement?: string               // the user's edit of the replacement list
}

export interface AuditPlanRow {
  category: AuditCategory
  tag: string
  display: string
  count: number
  replacement: string
  flickrUrl: string
  line: string            // "Replace "Kantō" with Kantō, Kanto (1,133 photos)"
  odd?: AuditOdd
  unflagged?: boolean     // the check no longer flags it
  onFlickr?: { ok: boolean; message: string }   // as on a Health Check row
  spellings?: string[]    // every way the tag is typed, when known
}

// ── Metadata health (photos with missing or weak metadata) ───────────────────
export type HealthCondition =
  | 'title' | 'titleGarbled' | 'titleSpelling' | 'description' | 'tags' | 'tagsOne' | 'location'                  // missing
  | 'dateFuture' | 'dateAfterUpload' | 'datePlaceholder'                       // dates
  | 'descLink' | 'descCopy' | 'descMarkup' | 'descTags'                        // descriptions that are not real descriptions
  | 'locNull' | 'locVague' | 'locFar' | 'locTitle' | 'duplicates'                                                       // locations that look wrong
  | 'tagsMany'                                                                 // too many tags
  | 'titleSpacing'                                                             // extra spaces, an empty comma part, curly marks or a hidden character in the title (#372)
  | 'titleNumber'                                                              // a camera's file number at the end of the title (#540)
  | 'mayBePrivate'                                                             // public, though its tags are almost always on photos that aren't (#373)

export interface HealthSummaryRow { condition: HealthCondition; open: number; fine: number; plan: number }   // plan: parked on your plan (#343), not counted in open
export interface HealthSummary { hasData: boolean; photos: number; rows: HealthSummaryRow[]; spelling?: 'unavailable' | 'checking' }   // spelling: why Misspelled title is not complete yet (the Mac's spell checker could not be asked, or has not answered)

export type HealthSort = 'newest' | 'oldest' | 'title' | 'titleDesc'   // by date taken, or by title
export interface HealthListQuery {
  condition: HealthCondition
  status: PlanStatus
  sort?: HealthSort
  search?: string
  year?: string         // only photos taken in this year (from a dashboard cluster)
  album?: string        // only photos in this album (#516)
  reason?: string   // No title or camera-file title (none, camera), Unknown or default date (unknown, default, reset): only one kind
  offset: number
  limit: number
}
export type HealthExportQuery = Omit<HealthListQuery, 'offset' | 'limit'>

export interface HealthPhoto {
  photoId: string
  title: string
  thumbUrl: string
  dateTaken: string
  kind: string          // for titles: 'No title' or 'Camera-file title'
  slips?: TidyKind[]    // Spacing and punctuation in title: what the title has, marked in the row
  clue?: 'title' | 'location'   // Far from the place its title names: which one the photos taken around it point to
  endNumber?: string    // File number at the end of a title: the number and the dash before it, marked in the row
  tags?: number         // Too many tags only: how many this photo carries, so the limit can be judged
  unflagged?: boolean   // in your plan, though the check no longer flags it
  flickrUrl: string
  status: PlanStatus
  hint?: string         // a suggestion worked out from the photos taken beside it (a location, a title start), with why
  shouldRead?: string   // Garbled and Misspelled title: the title as it is suggested
  why?: string          // Misspelled title: the evidence, as a sentence
  words?: WordOffer[]   // Misspelled title: its misspellings that can be fixed in every title that has them, the one in most titles first (#594)
  otherSlip?: boolean   // ...and something else is misspelled in it too, so the button names the word it fixes
  hintMapUrl?: string   // a map showing the suggested place, or the geotag that looks wrong
  hintGeo?: { lat: number; lon: number }   // the same place as numbers, for opening the app's own Map on it
  publicTags?: string[] // May not be meant to be public: the tags it is listed for, each of which you can say is fine to be public (#373)
  publicAlbum?: { id: string; title: string }   // ...and the mostly-not-public album it's in, whose public photos you can say are fine (#601)
}
/** One misspelling with one right answer: photos is how many titles it would be fixed in. place: it's the place the titles start with. some: other titles have it too, but can't be fixed together. */
export interface WordOffer { word: string; to: string; photos: number; some?: boolean; place?: boolean; options?: string[] }   // options: more than one likely spelling, so you pick or type one (#755)
export interface HealthListPage { rows: HealthPhoto[]; total: number; reasons?: Record<string, number> }   // reasons: the checks with a Reason menu, how many rows of each kind (before the reason filter)

// Possible duplicates (#157): photos with the same date taken, to the second, uploaded at different times
export interface DuplicatePhoto {
  photoId: string; title: string; thumbUrl: string
  uploadedAt: number        // seconds since 1970
  tags: number; albums: number | null   // albums: null when the album list has not been read yet
  privacy: number           // 0 public, 1 friends, 2 family, 3 friends and family, 4 private
  flickrUrl: string; status: PlanStatus
}
export interface DuplicateGroup { taken: string; gapSeconds: number; photos: DuplicatePhoto[]; unflagged?: boolean }   // unflagged: planned photos the check no longer groups
export type DuplicateSort = 'gap' | 'newest' | 'oldest'
export interface DuplicateQuery { status: PlanStatus; search?: string; album?: string; sort?: DuplicateSort; offset: number; limit: number }
export interface DuplicatePage { groups: DuplicateGroup[]; total: number; photos: number }   // total: groups in this list; photos: photos in them
export interface DuplicateSettings { gapMinutes: number }   // how far apart (in minutes) two uploads must be to count as a possible duplicate
export interface DuplicateStats { groups: number; photos: number }

// ── Album checks (3.7) ──────────────────────────────────────────────────────
export type AlbumCondition = 'noAlbum' | 'empty' | 'noCollection' | 'oneItem' | 'noDesc' | 'dupTitle' | 'names' | 'misfit' | 'missing'
// What an album is organised by, which decides how photos are judged against it (3.8). 'anything' is left alone.
export type AlbumKind = 'date' | 'place' | 'tag' | 'anything'
// photos and albums: for May not fit and May be missing, the DISTINCT photos and the albums involved (open is the number of rows in the list)
// open, photos and albums leave out what is in your plan (plan counts those rows); allPhotos and allAlbums include it, for the pages that show everything still to fix
/** One album looked up by its number (#819). known: false when the library doesn't have it yet, read: false when no album has been read at all.
 *  misfit, missing: photos the two fit checks still list for it. */
export interface AlbumLookup { id: string; title: string; known: boolean; read: boolean; misfit: number; missing: number }
export interface AlbumSummaryRow { condition: AlbumCondition; open: number; fine: number; plan: number; allPhotos?: number; allAlbums?: number }   // allPhotos, allAlbums: the two fit checks, planned ones included
export interface AlbumGroupCount { total: number; issue: number; warning: number }   // of the whole: how many have an Issue, how many only a Warning
export interface AlbumBiggest { condition: 'misfit' | 'missing'; albumId: string; title: string; photos: number }
export interface AlbumSummary {
  hasData: boolean             // false until a Rebuild has read the albums
  albums: number
  photos: number               // photos and videos in the library list
  scannedAt: number | null     // when the albums were last read (ms)
  rows: AlbumSummaryRow[]
  groups: { albums: AlbumGroupCount; photos: AlbumGroupCount }   // Your albums, and Photos and their albums
  issues: AlbumBiggest[]       // the albums with the most photos flagged by a check set to Issue (at most 5)
  warnings: AlbumBiggest[]     // the same for a check set to Warning
  spelling?: 'checking' | 'unavailable'   // Album names to tidy isn't the whole list yet, or can't be
}
export type AlbumSort = 'newest' | 'oldest' | 'title' | 'titleDesc'
export type MisfitReason = 'date' | 'place' | 'tag' | 'wrong' | 'double'
export interface AlbumListQuery { condition: AlbumCondition; status: PlanStatus; search?: string; sort?: AlbumSort; reason?: MisfitReason; albumId?: string; offset: number; limit: number }   // albumId: the two fit checks, only this album's rows
export type AlbumExportQuery = Omit<AlbumListQuery, 'offset' | 'limit'>
export interface FitCsvRow { title: string; album: string; detail: string; why: string; better: string; url: string }
// One row of a list: a photo (Photos in no album) or an album (every other check)
export interface AlbumItem {
  id: string; title: string; thumbUrl: string; detail: string; flickrUrl: string; status: PlanStatus; isPhoto: boolean
  // Album fit rows (3.8) only: why it was suggested (a line for each reason), the album concerned and what it is organised by
  why: string; albumId: string; albumUrl: string; kind: AlbumKind | ''; kindGuessed: boolean
  description?: string   // the album's own description, on May be missing rows (only when it has one)
  // The two fit checks: a row is one photo or a group with the same problem (3.48, #491)
  count?: number         // how many photos the row holds
  keys?: string[]        // what your marks are kept by, "photo|album", one for each photo
  better?: { title: string; already: boolean; note: string }   // the album it fits better; already: it's in that one too
  judged?: string        // "Lakeport: Harbor is judged by place (the app's pick…)."
  album?: { id: string; title: string; photos: number }   // the album this row is about, so it can be opened in FlickrFetch (#346)
  unflagged?: boolean    // in your plan, though the check no longer flags it
  shouldRead?: string    // Album names to tidy (#492): the name put right, and whether it starts or ends with a space
  stray?: boolean
}
export interface AlbumListPage { rows: AlbumItem[]; total: number; photos?: number; reasons?: Record<'all' | MisfitReason, number> }   // photos: the two fit checks, how many photos the rows hold, each counted once. reasons: May not fit only, how many photos each reason has (before the reason filter)
export interface AlbumFitPhoto { photoId: string; title: string; thumbUrl: string; flickrUrl: string; note?: string; privacy?: number; dateTaken?: string; media?: 'photo' | 'video' }   // privacy (0 public, 1 friends, 2 family, 3 both, 4 private) and dateTaken are given when the list knows them, so the viewer can show them; media is given when the list knows it, so a video opens with its play button (#323)
// One album in Settings > Album Checks (How each album is judged)
export interface AlbumKindRow { albumId: string; title: string; photos: number; kind: AlbumKind; pick: AlbumKind; overridden: boolean; why: string }
export interface AlbumSetRequest { id: string; ids?: string[]; condition: AlbumCondition; status: PlanStatus }   // ids: several at once, instead of id
export interface AlbumKindLeft { kind: AlbumKind; left: Record<'misfit' | 'missing', number> }   // the kind in use now, and how many photos of the album left each list
export interface AlbumKindRequest { albumId: string; kind: AlbumKind | 'auto' }
// Editing one photo's title and description (#337)
export interface PhotoText { title: string; description: string }
export type TextField = keyof PhotoText
export type TextChange = Partial<PhotoText>   // only the fields to send
/** A title the card can start from: a fix a check suggests, or the start the photos taken beside it share ("Place: "). */
export interface TitleSuggestion {
  title: string; kind: 'fix' | 'start'
  why?: string              // why a spelling was changed (#499). A number, a space or a mark needs no reason: the old title shows it (3.42 UAT)
  guess?: string            // the title with a less certain fix too (one letter changed, often two real names): offered on a button, never filled in
  guessWhy?: string         // why the less certain fix might be right
  tagsToo?: string          // other spellings your tags use, for the hover on the reasons
  choices?: TitleChoice[]   // words with two likely spellings: offered as buttons, neither filled in
}
/** One word with two likely spellings: the one your tags use and the one your titles use, each with how often. */
export interface TitleChoice { key: string; word: string; options: { word: string; photos: number; where: 'titles' | 'tags' }[] }
/** A spelling you said is right (#515): as it is typed in your titles, and how many photos' titles have it. */
export interface AcceptedWord { key: string; word: string; kind: 'word' | 'place' | 'twice'; photos: number; at: number }
export type TextEditOpen =
  | { ok: true; text: PhotoText; suggestion?: TitleSuggestion; dateTaken: string; thumbUrl: string }
  | { ok: false; message: string }
export type TextSaveResult =
  | { ok: true; editId: number | null; text: PhotoText }          // editId is null when there turned out to be nothing to send
  | { ok: false; why: 'changed' | 'failed' | 'unsure'; message: string; text?: PhotoText; editId?: number }   // text: what Flickr has now, when it could be read
export type TextUndoResult =
  | { ok: true; text: PhotoText; left: TextField[] }              // left: fields changed on Flickr since, so not put back
  | { ok: false; why: 'changed' | 'failed' | 'unsure'; message: string; text?: PhotoText }
export interface TextLastEdit { editId: number; at: number; sure: boolean }   // sure: false when Flickr never confirmed it

// The personal audits link in Health Check (#384): whether the page opened, and whether bringing it up to date failed first
export interface MyAuditsResult { opened: boolean; refreshFailed: boolean }

// ── The plan for the photo and album checks (#343), shown in the one Plan box beside the tag fixes ─────────────
export type PlanStatus = 'open' | 'plan' | 'fine'
export type PlanReport = 'photos' | 'albums'
export interface PlanItemsRequest { report: PlanReport; condition: string; ids: string[]; status: 'open' | 'plan' }   // ids: photo ids, album ids or May not fit's "photo|album"
export interface HealthPlanItem { id: string; ids?: string[]; album?: true; title: string; thumbUrl: string; flickrUrl: string; unflagged?: boolean }   // ids: the marks of a line that holds several photos ("photo|album"); album: about an album, so it has an album's icon when there's no cover
export interface HealthPlanGroup { report: PlanReport; condition: string; name: string; unit: 'photo' | 'album'; count: number; lines: number; items: HealthPlanItem[]; organizer: boolean; unflagged: number }   // count: photos or albums. lines: how many lines they make. items: the first few only
export interface HealthPlan { groups: HealthPlanGroup[]; total: number }
// The Done group of your plan (3.37, #620): what you parked that no longer needs doing, each with why
export type PlanDoneKind = 'fixed' | 'gone' | 'unflagged'
export interface PlanDoneItem { key: string; kind: PlanDoneKind; report: PlanReport | 'tags'; checkName: string; title: string; detail: string; at?: number; album?: true; thumbUrl?: string; flickrUrl?: string }
export interface PlanDone { items: PlanDoneItem[]; total: number }   // items: the first few only
// What Clear done changed, handed back for Undo
export interface PlanClearToken { was: number; unflagged: { report: PlanReport | 'tags'; check: string; id: string; ids?: string[]; album?: true; title: string; thumbUrl?: string; flickrUrl?: string; category?: AuditCategory; replacement?: string }[] }

// Why something was marked "This one is fine" (#189)
export interface FineReasonRequest { checkId: string; key: string; keys?: string[]; label: string; reason: string; note?: string }
export interface FineReasonSummaryRow { checkId: string; reason: string; count: number }

// The numbers behind the Photos hints (defaults in locationHints.ts)
export interface LocationHintSettings {
  minutes: number   // photos taken within this many minutes of a photo are "beside" it
  meters: number    // a location is suggested only when those photos are within this many metres of each other
}
// What the hints find with the current numbers
export interface LocationHintStats { locations: number; noLocation: number; titles: number; farTitles: number }

// The numbers behind "Photos missing a tag" (defaults in missingTags.ts)
export interface MissingTagSettings {
  agree: number        // how many of the four clues must agree before a tag is suggested
  implication: number  // percent: photos with tag A carry tag B at least this often
  albumShare: number   // percent of an album's photos that carry a tag before the rest are suggested it
  titleShare: number   // percent of the photos with the same title place that carry a tag before the rest are suggested it
}
// What the check finds with the current numbers
export interface MissingTagStats { tags: number; photos: number; suggestions: number }

// The numbers behind Album fit, all adjustable in Tune checks (defaults in albumFit.ts)
export interface AlbumFitSettings {
  share: number      // percent of an album that must sit in its cluster (dates or tags) before its outliers are called out
  gapDays: number    // photos at most this many days apart belong to one visit
  isolated: number   // a run of this many photos or fewer, away from every visit, is on its own
  farTimes: number   // out of place when further from the middle than this many times the album's own spread...
  farKm: number      // ...and at least this many km beyond that spread
  titleShare: number // May belong: percent of the photos sharing a title place that must be in an album before the rest are suggested for it
  titleMin: number   // ...and the title place must be used on at least this many photos
  nearShare: number  // May belong: percent of the photos taken nearby (in time and place) that must be in an album
  nearMin: number    // ...out of at least this many nearby photos
  nearMinutes: number // "nearby" means taken within this many minutes...
  nearMeters: number  // ...and this many metres
  bothOnly: number   // 1: suggest only when the title place and the nearby photos agree
  titleMode: number  // 1: use the place a title starts with, but only when enough titles have one (see titleAutoMin); 0: never use titles
  titleAutoMin: number // Automatic: titles are used only when at least this percent of photos start their title with a place
  wrongOn: number    // May not fit: 1 = flag a photo filed in a different place's album than its title (or the photos beside it) says; 0 = off
  doubleOn: number   // May not fit: 1 = flag a photo that is in two albums for different places; 0 = off
  vouchShare: number // May not fit: a photo is left alone when at least this percent of its nearby photos are in the same album (0 turns this off)
}
// What Album fit found with the current numbers, to calibrate them
export interface AlbumFitStats {
  judged: number                                // albums with enough photos to be judged
  byKind: Record<AlbumKind, number>             // how those albums were sorted (date, place, tag, left alone)
  misfitPhotos: number; misfitAlbums: number    // may not fit: distinct photos (a photo can fit two albums badly), and albums involved
  byReason: { date: number; place: number; tag: number; wrong: number; double: number }
  missingAlbums: number; missingPhotos: number  // may belong: albums, and suggested photos in all
  misfitMarked: number; misfitMarkedStill: number   // photos you marked fine in May not fit, and how many of those the current numbers still flag
  missingMarked: number; missingMarkedStill: number // the same for albums marked fine in May belong
  titledPercent: number; titlesOn: boolean      // share of photos whose title starts with a place, and whether the title rules are in use
  missingBoth: number                           // of those photos, how many are backed by both the title place and the nearby photos
}

// ── Backup report (what is downloaded, from local records only) ─────────────
// Which size a photo came down at, saved with its download record (older records have no label)
export interface DownloadedSize { label: string; width: number; height: number; limited: boolean }   // limited: the original was asked for and Flickr gave a smaller size

/** What the regular download loses for a video (#424), worst first; "original" = Flickr's app link really sends the original */
export type VideoPill = 'broken' | 'resolution' | 'hdr' | 'compressed' | 'original'
export interface VideoDetailRow {
  photoId: string; title: string; thumbUrl: string; dateTaken: string
  width: number; height: number; originalFormat: string   // the original's, as Flickr lists it
  landed: string        // what Flickr's app link ended at: 1080p, 700, orig… ('' = not checked yet)
  checked: boolean
  pill: VideoPill
  saved: boolean        // the original is saved (recorded as the Video Original)
}
export interface VideoSummary { total: number; saved: number; checked: number; byPill: Record<VideoPill, number>; lastChecked: number | null; fixCheck?: FixCheck | null }
/** The daily check for Flickr fixing the app download (3.26): when it last ran, and whether one video's app link gave its original */
export interface FixCheck { checkedAt: number; fixed: boolean }   // byPill counts videos not saved yet
export interface VideoAlbumRow { albumId: string; title: string; videos: number; saved: number; byPill: Record<VideoPill, number> }
export interface VideoReadProgress { phase: 'listing' | 'checking' | 'done' | 'failed'; done: number; total: number; message?: string }

export type BackupList = 'not' | 'new' | 'changed' | 'smaller'
export interface BackupSummary {
  hasData: boolean
  library: number              // photos and videos in the library list
  downloaded: number           // of those, how many have a download record
  notDownloaded: number
  lastDownloadAt: number | null   // when something was last downloaded (ms); null if never
  newSince: number             // uploaded after that moment and not downloaded
  changed: number              // changed on Flickr since they were downloaded
  unknownUpdate: number        // downloaded, but the record has no Flickr update time, so a change cannot be judged
  smaller: number              // downloaded at a smaller size than the original, because Flickr did not offer the original
  sizeUnknown: number          // downloaded before FlickrFetch recorded sizes, so the size is not known
}
export type BackupSort = 'uploaded' | 'uploadedOldest' | 'taken' | 'title' | 'titleDesc'   // newest upload first by default
export interface BackupQuery { list: BackupList; search?: string; sort?: BackupSort; offset: number; limit: number }

export interface HealthSetRequest { photoId: string; condition: HealthCondition; status: PlanStatus }

// ── Dashboard overviews ──────────────────────────────────────────────────────
export interface AuditOverview {
  hasIndex: boolean
  totalTags: number
  totalPhotos: number
  flaggedTags: number          // tags with an open or planned finding from the checks that are On
  flaggedPhotos: number        // photos carrying at least one of those tags
  plan: number
  fine: number                 // tags marked fine: they count as No problems
  optionalTags: number         // tags flagged only by Optional checks (a Warning and no Issue)
  optionalPhotos: number       // photos carrying one of those tags and no tag with an Issue: each photo is counted once, under its worst
  byType: { category: AuditCategory; state: 'optional' | 'on'; open: number; plan: number; fine: number; photos: number }[]   // checks that are Off are left out
}

// ── The library dashboard (Health Check front page): totals, patterns, where, what is in it, records. Worked out from the local library list. ──
export interface Ranked { label: string; items: number }
export interface Named { name: string; items: number; id?: string; lat?: number; lon?: number; group?: number }   // group: tags with the same number sit on nearly the same photos   // id: an album's id; lat and lon: where most of a place's items were taken (for the Map)
export interface LibraryStats {
  hasData: boolean
  items: number; photos: number; videos: number; albums: number; tags: number; tagUses: number
  addedLast12Months: number     // photos (not videos), by upload date
  daysWithPhotos: number        // distinct days with a real date taken
  avgTagsPerItem: number; avgItemsPerAlbum: number; medianAlbum: number; smallAlbums: number   // smallAlbums: fewer than 10 items
  visibility: { public: number; friendsFamily: number; onlyOne: number; private: number }   // onlyOne: friends only, or family only
  filled: { title: number; tags: number; description: number; location: number }
  precision: { street: number; town: number; vague: number; none: number }   // of the located items
  located: number
  years: { year: string; taken: number; uploaded: number }[]   // taken leaves out guessed and placeholder dates
  guessed: { items: number; biggestDay: { day: string; items: number } | null }
  months: number[]; weekdays: number[]; hours: number[]        // 12, 7 (Sunday first) and 24 counts, by date taken
  records: {
    days: Ranked[]; months: Ranked[]                           // busiest first, at most 5
    streak: { days: number; from: string } | null              // most days in a row with a photo taken
    quiet: { days: number; from: string; to: string; since: string } | null   // longest stretch with none, since the first busy year
    uploadDay: { day: string; items: number } | null
    burst: { hour: string; items: number } | null              // most in one clock hour ("2025-11-08 16")
    oldest: string; newest: string
  }
  topTags: Named[]; topAlbums: Named[]                         // at most 25 each
  topAlbumsCover?: number[]                                   // [k-1]: photos in at least one of the k biggest albums, each counted once
  places: { countries: Named[]; states: Named[]; usItems: number; strayAt: { lat: number; lon: number; items: number } | null }
  leastLocatedYear: { year: string; percent: number } | null
}

export interface HealthOverview {
  hasData: boolean
  photos: number
  complete: number             // photos with nothing missing
  withGap: number              // photos with a gap from a check set to Issue
  warnOnly: number             // photos with no Issue gap but a gap from a check set to Warning
  twoOrMore: number
  onlyOne: Record<HealthCondition, number>   // photos whose only gap is this one (with twoOrMore, adds up to withGap)
  byType: { condition: HealthCondition; state: 'optional' | 'on'; open: number }[]   // checks that are Off are left out; gap counts below cover the checks that are On
  byYear: { year: string; total: number; anyGap: number; both: number; warnOnly: number; by: Record<HealthCondition, number> }[]   // by: photos with each gap in that year (checks that are Off are 0)
  clusters: { condition: HealthCondition; year: string; count: number; total: number }[]
  albums: { condition: HealthCondition; albumId: string; title: string; count: number; total: number }[]   // albums that stand out: the biggest share of the album first (#516)
}

// ── The Photo Map (3.10): your located photos as dots and numbered circles, worked out from the local library list ──

// The filters of the Map tab. Choices inside one filter match ANY of them (two albums: photos in either); different filters all have to match.
export type MapAccuracy = 'street' | 'town' | 'vague'   // Flickr's 1 to 16 precision: street 15 or 16, town or better 11 or more, vague 1 to 10 (none recorded matches none of these)
export interface MapFilter {
  owner?: string                      // a kept person's photos (#415), for the On This Day card only; none is your own
  media?: 'photo' | 'video'
  privacy?: 0 | 1 | 2 | 3 | 4         // 0 public, 1 friends, 2 family, 3 friends and family, 4 private
  dateField?: 'taken' | 'posted'      // which date the range applies to (default taken)
  dateFrom?: number; dateTo?: number  // YYYYMMDD; photos with no such date are left out once a range is set
  tags?: string[]; tagMode?: 'any' | 'all'   // typed names ("New York" and "newyork" are the same tag)
  albumIds?: string[]
  accuracy?: MapAccuracy
  monthDay?: number                   // MMDD: taken on this month and day, in any year (On This Day's map, #305)
  skipYear?: number                   // leave out photos taken in this year (On This Day for today leaves out this year)
}
/** How another screen opens the Map (#305, #446): its filters replace the Map's, the map fits the photos (or goes to the mark), and "Back to <from>" stays while you stay. */
export interface MapArrival {
  nonce: number
  from: string                                  // the screen it came from, for "Back to …" and the mark note
  filter: MapFilter
  albums?: { id: string; title: string; count?: number }[]   // names for the album chips, and the album's size for the count line
  mark?: { lat: number; lon: number }           // a place to go to close up and mark (Health Check)
}
export interface MapSpot { id: string; lat: number; lon: number }
/** One album on the Map (#446): how many of its photos have a location, and the ones far from the rest (the 25 farthest; farCount is all of them). */
export interface MapAlbumFar { total: number; located: number; farKm: number; farCount: number; far: { id: string; km: number; lat: number; lon: number; country: string }[] }
export interface MapAlbumHit { id: string; title: string; count: number }
export interface MapViewQuery extends MapFilter { west: number; south: number; east: number; north: number; zoom: number }   // zoom may be fractional (256 px is the whole world at zoom 0)
// One dot (count 1, with the photo's id) or one numbered circle. cx and cy name the grid cell it stands for, so a click can ask for its photos.
export interface MapCluster { lat: number; lon: number; count: number; cx: number; cy: number; id?: string }
export interface MapView {
  clusters: MapCluster[]
  inView: number          // photos in the window that pass the filters
  matching: number        // located photos anywhere that pass the filters
  located: number         // photos with a usable location
  photos: number          // photos in the library list
  scanned?: boolean       // the library list has read where photos were taken (a Rebuild since 3.5), so 0 located means none have a location
}
export interface MapCellQuery extends MapFilter { zoom: number; cx: number; cy: number; offset: number; limit: number }
export interface MapCellPage { ids: string[]; total: number }   // newest first

// ── On This Day and the Timeline (3.5): read-only views over the local photo list ──

export type PrivacyScope = 'all' | 'public' | 'notpublic'   // "not public" = private, friends, family, or friends and family

export interface DayPhoto { id: string; title: string; thumbUrl: string; dateTaken: string; privacy: number; media: 'photo' | 'video' }   // privacy: 0 public, 1 friends, 2 family, 3 friends and family, 4 private
export interface DayYearGroup { year: string; count: number; videos: number; photos: DayPhoto[] }   // count includes the videos
export interface DayInsights {
  topTags: { name: string; count: number; key: string }[]   // key: the tag as saved in the library, for filtering
  busiestHours: { hour: number; count: number }[]
  hourCounts: number[]         // photos per hour of the day, 24 entries (midnight first)
  earliestHour: number | null
  latestHour: number | null
  withLocation: number         // counted the way the Map counts: a usable location, not 0, 0
  atZero?: number              // photos placed at exactly 0, 0: a failed location lookup the Map leaves out (#305)
}
export interface DayNeighbour { month: number; day: number; count: number; videos?: number }   // count: photos and videos; videos: how many of them are videos (seek's hover says both)
export interface DayView {
  hasData: boolean
  hasCatalog: boolean          // false until a Full rescan has saved each photo's privacy (3.5)
  month: number; day: number
  scope: PrivacyScope
  total: number                // photos and videos
  videos: number               // how many of the total are videos
  counts: { all: number; public: number; notPublic: number }
  levels: number[]             // photos at each privacy level (public, friends, family, friends and family, private), with every other choice applied but not the privacy one
  years: DayYearGroup[]        // newest year first
  insights: DayInsights
  prev: DayNeighbour; next: DayNeighbour
  seekPrev?: DayNeighbour | null; seekNext?: DayNeighbour | null   // the nearest earlier and later dates that have photos, skipping empty ones (3.32 UAT seek); null when there are none
}
// The Photos / Videos switch and the album choice, on top of the privacy scope: shared by On This Day and the Timeline
export type DateMedia = 'photo' | 'video'
export type DatePrivacy = 0 | 1 | 2 | 3 | 4   // 0 public, 1 friends, 2 family, 3 friends and family, 4 private
export interface DateExtra { media?: DateMedia; albumIds?: string[]; privacy?: DatePrivacy; owner?: string }   // owner: a kept person's account (#415); none is your own photos   // albumIds: photos in any of these albums; privacy: exactly this level
export interface DayQuery extends DateExtra { month: number; day: number; scope: PrivacyScope; perYear?: number; tag?: string }   // tag: only photos with this tag
export interface DayPhotosQuery extends DateExtra { month: number; day: number; year: string; scope: PrivacyScope; offset: number; limit: number; tag?: string }
export type DatePhotoIdsQuery = DateExtra & (
  | { kind: 'day'; month: number; day: number; year?: string; scope: PrivacyScope; tag?: string }
  | { kind: 'range'; from: string; to: string; scope: PrivacyScope })   // YYYY-MM-DD, inclusive

export interface TimelineMonths {
  hasData: boolean; hasCatalog: boolean; scope: PrivacyScope; total: number
  cells: { year: number; month: number; count: number; videos: number }[]
  counts: { all: number; public: number; notPublic: number }
  levels: number[]             // photos at each privacy level, as in DayView
}
export interface TimelineDays { year: number; month: number; days: { day: number; count: number; videos: number }[] }

export interface TodaySummary {
  month: number; day: number; total: number; videos: number; yearCount: number
  firstYear: string; lastYear: string
  topYear: { year: string; count: number } | null
  topTags: { name: string; count: number; key: string }[]
  years: { year: string; count: number }[]   // oldest first, for the small bars in the card's hover
  thumbs: string[]             // small pictures from the busiest years, for the card
  cardHidden: boolean; cardEnabled: boolean; notifyEnabled: boolean
}

// Camera roll (Timeline): the photos of a month or a day in calendar order, grouped by day
export interface CameraRollQuery extends DateExtra { from: string; to: string; scope: PrivacyScope; order: 'asc' | 'desc'; offset: number; limit: number }   // from and to: YYYY-MM-DD, inclusive; offset and limit count days
export interface CameraRollDay { date: string; count: number; videos: number; photos: DayPhoto[] }   // photos: up to 600 per day
export interface CameraRollView { hasData: boolean; hasCatalog: boolean; scope: PrivacyScope; totalDays: number; totalPhotos: number; totalVideos: number; days: CameraRollDay[] }

// What this computer has asked Flickr for since FlickrFetch opened (Settings > General)
export interface RequestStats {
  lastHour: number                                   // with both keys
  sinceOpen: number
  slowDowns: number                                  // times Flickr said slow down (and the request was tried again)
  top: { method: string; count: number }[]           // the Flickr methods asked for most, since FlickrFetch opened
}

/** Whether you saved a key of your own (Settings, General). It is used for editing only; viewing always uses the built-in key. `hint` is the last four characters of your own key. */
export interface KeyStatus { own: boolean; hint: string | null }
/** The answer to using or dropping a key of your own. */
export type KeyResult = { ok: true } | { ok: false; message: string }

/** Whether FlickrFetch may change tags on your Flickr account (#95): a second sign-in with permission to edit, made with a key of your own. */
export interface EditingStatus { on: boolean; hasOwnKey: boolean; available: boolean; hasWriteSignIn: boolean }   // hasWriteSignIn: a write sign-in made with the saved key is stored, so it can be turned off even when editing is not offered   // available: false while editing is not part of this version

/** What the App health screen shows (#314): this computer's requests to Flickr, which key is in use, and what the sign-in may do. Owner only. */
export interface AppHealth {
  stats: RequestStats
  today: { shared: number; own: number }   // requests today, kept day by day on this Mac (3.50)
  key: KeyStatus
  editing: EditingStatus
  version: string
  electron: string          // the Electron version FlickrFetch runs on, such as "45.4.1" (#419)
}

/** Tag edits (#311): where a run is, and how it has gone so far. */
export type TagEditState = 'running' | 'paused' | 'stopped' | 'done' | 'undoing' | 'undone'
export interface TagEditProgress {
  runId: number
  state: TagEditState
  message: string            // why it paused by itself, in words for the person; empty otherwise
  total: number              // photos in this run
  done: number               // photos looked at so far (changed, skipped, too many tags, failed)
  changed: number
  skipped: number            // already had the tags, or carry tags added by someone else
  tooMany: number            // would pass Flickr's 75 tags on a photo, so left alone
  failed: number
  undone: number
  undoFailed?: number         // photos an Undo could not put back (counted in changed: they still carry the edit)
  leftSince?: number          // photos an Undo left alone because they changed since (counted in changed: Undo can still reach them, 3.45)
  unsure?: number             // saves Flickr never confirmed, and could not be checked
  missing?: string[]          // tags that photos are without right now, because an edit or its Undo couldn't finish them (#730)
  missingAs?: { unsure: number; undoFailed: number }   // how those photos are also counted, so each is said once
  notReached?: number         // photos given up on with Finish here (#389)
  cutOff?: number             // a photo the run was cut off in the middle of saving
  unseen?: boolean            // finished, and the finished screen has not been closed yet, so it is shown when the card opens
  othersTags?: number         // how many of the skipped photos carry tags added by someone else (the rest were already right)
  othersAny?: boolean        // an edit from before 3.38, which left a photo alone for any tag someone else added, not only the one it would take off
  removing?: boolean          // true when the run takes the tag off and puts nothing in its place (a delete)
  from?: string[]             // the tags the run takes off
  notCarried?: number         // how many of the skipped photos turned out not to have the tag on Flickr (#390)
  clearing?: ClearCounts      // present once clearing leftovers was started on this run
  to?: string[]               // the tags the run puts on
  kind?: TagEditKind          // a selection or one photo's whole list (3.38); absent for an edit of a tag
  label?: string              // what the edit does, in a few words, as on the queue rows
  resting?: boolean           // waiting for Flickr's hourly limit (3.44)
  adds?: boolean              // it only put tags on, so its Undo takes them off again (3.45)
  savedTags?: string[]        // of a group (#330): the tags whose photos all have the new one now, once it has ended
  back?: boolean              // its tags are being put back, or that is what paused (3.44): Resume goes on putting them back
}
/** Clearing leftover tags (#390): photos Flickr's search lists under a tag they do not have, each given the tag and then relieved of it again. */
export interface ClearCounts {
  total: number; cleared: number; left: number; failed: number   // left: not touched after all
  midway: number              // may have the added tag right now
  dropped?: number            // not reached, given up on with Finish here
  blocked?: number            // of the midway ones, those a Resume could not take the tag off, so Finish here may give up on them
  stuck?: number              // given up on while they may still have the added tag
  stuckIds?: string[]         // which photos those are
}
/** What Flickr's search says about the photos a delete found without the tag. listed is null when the search could not answer. */
export interface Leftovers { missing: number; listed: number | null; cannotSearch?: boolean }   // cannotSearch: a tag the search cannot be asked about
/** The photos a run left alone because they carry someone else's tags, and the names of those tags (a few, for the finished screen). */
/** What an edit would do, worked out from the local tag list before anything is sent to Flickr. */
export interface TagEditPreview { photos: number; willChange: number; alreadyHave: number; bothForms?: number; respell?: boolean; typedOnly?: boolean; needsCount?: boolean; noUndo?: string; selected?: number; others?: number; oldForms?: string[] }   // selected: photos picked in Select photos (#560); others: photos with the tag outside the selection, which keep it; oldForms: other tags on these photos that Flickr still keeps under an old name, which a change can split (#616)   // needsCount: limited to the oddly typed photos, and one needs counting again, so nothing is offered. respell: the edit only changes how a tag is spelled, so every photo that has it is read and only those with another spelling change. typedOnly: limited to the photos counted with an odd spelling (#338)

/** What kind of tag edit a run is (3.38): a tag on every photo that has it (or one photo, from the viewer's tag menu), a tag on the photos picked in Select photos (#560), or one photo's whole tag list (#559). */
export type TagEditKind = '' | 'selected' | 'photo' | 'add' | 'others' | 'group'   // group: several tags of one list, each kept and given its plain spelling (#330); add: one tag put on picked photos from a Health Check finding (#412); others: tags someone else added, taken off (#657)
/** A tag another Flickr member added to one of your photos: the word as typed, their account and their name ('' when Flickr gives none). */
export interface TheirTag { tag: string; by: string; name: string }
/** One queued edit, by its number: still waiting, started (with how it stands), couldn't start, or taken off the list. */
export interface QueuedEdit { state: 'waiting' | 'started' | 'dropped' | 'removed'; message: string; progress: TagEditProgress | null }
/** Whether a tag can be changed on Flickr's own page (#660). 'no': not this tag, and why; 'wait': an edit of it comes first. opened: its page was opened and
 *  no update has settled it yet, so an edit of it in FlickrFetch can't be undone. */
export type RenameOffer = { ok: true; tag: string; shown: string; photos: number; account: string; opened?: boolean } | { ok: false; kind: 'no' | 'wait'; message: string; opened?: boolean }
export type RenameReply = { ok: true } | { ok: false; message: string }
/** Starting an edit: it started (runId), or it was added to the waiting list behind `ahead` edits. */
export type TagEditStartReply = { ok: true; runId: number; queued?: undefined } | { ok: true; queued: number; ahead: number; runId?: undefined; already?: boolean } | { ok: false; message: string; grown?: true }   // grown: more photos than the check showed, so the check is shown again (#802)
/** A photo's tags as Flickr has them now, for the viewer's Edit this photo's tags… (#559): your own tags (machine tags are kept but not shown), and any added by someone else. */
/** Tags on the photos taken just before and after one photo, offered as a start in Add tags (#145). */
export interface NeighborTags { before: { photoId: string; title: string; taken: string; tags: string[] } | null; after: { photoId: string; title: string; taken: string; tags: string[] } | null }
export type PhotoTagsForEdit = { ok: true; tags: string[]; machine: number; others: string[] } | { ok: false; message: string }

/** What Flickr says about the two sign-ins right now: the viewing one, and the editing one when there is one (App health, owner only). */
export interface SignInChecks { viewing: SignInCheck; editing: SignInCheck | null }
/** What Flickr says about one sign-in. */
export type SignInCheck =
  | { state: 'valid'; perms: 'read' | 'write' | null; keyHint: string }
  | { state: 'taken-back'; keyHint: string }
  | { state: 'key-mismatch'; keyHint: string }   // the sign-in was made with a different key than the one in use; Flickr was not asked
  | { state: 'unknown'; message: string; keyHint: string }

// The save window (#453, 3.28): walks videos' Flickr pages; you click Download on each and FlickrFetch files the original.
export type SaveSourceKind = 'album' | 'photostream' | 'list'
/** What to save: an album's videos, the photostream's, or a list of videos (a selection, or what's shown). `seq` = the video's number in
 *  the download it belongs to, so a sequence number in its file name matches the photos'. skipSaved = leave out videos whose original is saved. */
export type SaveOriginalsRequest =
  | { kind: 'album'; albumId: string; albumTitle: string; skipSaved: boolean; privacy?: string }   // privacy: the album's privacy filter, if on
  | { kind: 'photostream'; skipSaved: boolean; sort?: string }
  | { kind: 'list'; title: string; folderName: string; videos: { id: string; title: string; seq?: number }[]; skipSaved: boolean }
export type SaveWindowPhase = 'loading' | 'signin' | 'ready' | 'saving' | 'finished' | 'stopped'
export interface SaveWindowNote { kind: 'saved' | 'smaller' | 'repeat' | 'other' | 'failed'; title: string; detail: string }
export interface SaveWindowState {
  phase: SaveWindowPhase
  source: string              // the album's title, "your photostream", or the selection's title
  sourceKind: SaveSourceKind
  index: number               // the video open now, from 0
  total: number
  currentTitle: string
  saved: number               // originals saved in this window
  skipped: number             // skipped, not counting those that came down smaller
  smaller: number             // came down smaller than the original and then skipped or left
  receivedBytes?: number      // while saving
  totalBytes?: number
  note: SaveWindowNote | null // what just happened
  folders: string[]           // where originals were saved, for the summary
}

// Someone else's photos kept in FlickrFetch (#414)
export interface KeptPerson { nsid: string; username: string; realname: string; avatarUrl: string; addedAt: number; refreshedAt: number | null; photoCount: number; failed: boolean; reading?: boolean }   // reading: a read of their photos is running now
export interface KeptProgress { owner: string; done: number; pages: number; photos: number }
export type KeptResult = { ok: boolean; count: number; reason?: 'signedOut' | 'failed' | 'stopped' | 'tooBig' | 'busy' }

// Sign out (#538): what it would stop, and what removing the account's data did
export interface SignOutRunning {
  download: boolean                         // a download is running
  waiting: number                           // downloads waiting their turn
  edits: { halfway: boolean; going: boolean; queued: number } | null   // edits of titles and tags (3.44): one going or paused partway, whether they're moving, and how many wait
  textSaving: boolean                       // a title or description is being saved
  keptReading: boolean                      // someone's list of photos is being read
}
export interface SignOutResult { removed: boolean; failed: string[] }

// Back up and restore (#578): what a backup holds, next to what is on this Mac now
export interface DataBackupCounts { photos: number; fineMarks: number; edits: number; downloads: number; historyDays: number }
export interface DataBackupInspect { backup: DataBackupCounts & { createdAt: number; app: string; username: string; withLocation: boolean; auditFiles: number }; current: DataBackupCounts }
