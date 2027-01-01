import { contextBridge, ipcRenderer } from 'electron'
import type { ChangesPage, LeftPhotos } from '../shared/history'
import type { GroupCheckReply, GroupPick, GroupTypedReply } from '../shared/tagGroup'
import type { TitleBatchLeft, TitleBatchProgress, TitleBatchReply, TitlePreviewReply, TypedReply } from '../shared/titleBatch'
import type { IpcRendererEvent } from 'electron'
import type { EditLine, LineKind, LineReply, TitlesInLine } from '../shared/editLine'
import type { MatchCount, MatchList, PhotoPick, PickFilters, PickItem, LibraryRefresh, TryAgainReply, AcceptedWord, RenameOffer, RenameReply, SaveOriginalsRequest, SaveWindowState, AlreadyDownloaded, DownloadScope, DownloadEstimate, VideoSummary, VideoDetailRow, VideoAlbumRow, VideoReadProgress, DateExtra, AuditCategory, DuplicateQuery, DuplicatePage, DuplicateStats, FineReasonRequest, FineReasonSummaryRow, LocationHintStats, MissingTagStats, AlbumFitStats, AlbumFitPhoto, AlbumKindRow, MapAlbumHit, MapCacheInfo, MapCellPage, MapCellQuery, MapFilter, MapSpot, MapAlbumFar, FollowerPage, FollowerSee, MapView, MapViewQuery, AlbumKindRequest, AlbumKindLeft, AlbumExportQuery, AlbumListPage, AlbumListQuery, AlbumSetRequest, AlbumLookup, AlbumSummary, BackupQuery, BackupSummary, FlickrUser, PhotoPage, PhotoSize, PhotoInfo, AppSettings, AlbumPage, FlickrCollection, BatchProgress, CameraExif, PhotoSearchParams, BatchLogEntry, PhotoDownloadRecord, PhotoRecordQuery, DiscoverDownloadRecord, DiscoverUser, DiscoverContact, DiscoverGroup, AuditSummary, AuditListQuery, AuditListPage, AuditSetRequest, AuditPlanRow, HealthPlan, PlanItemsRequest, PlanReport, AuditExportQuery, HealthSummary, HealthListQuery, DayView, DayQuery, DayPhoto, DayPhotosQuery, DatePhotoIdsQuery, PrivacyScope, TimelineMonths, TimelineDays, TodaySummary, CameraRollQuery, CameraRollView, HealthListPage, HealthSetRequest, HealthExportQuery, AuditOverview, OddCountStatus, HealthOverview, LibraryStats, TagIndexStatus, TagLetterGroup, TagListQuery, TagListPage, TagScanProgress, RequestStats, KeyStatus, KeyResult, EditingStatus, AppHealth, TagEditPreview, TagEditProgress, TagEditStartReply, QueuedEdit, PhotoTagsForEdit, SignInChecks, Leftovers, MyAuditsResult, PhotoText, TextChange, TextEditOpen, TextLastEdit, TextSaveResult, TextUndoResult, VideosApart, SignOutRunning, SignOutResult, DataBackupInspect, PlanDone, PlanClearToken, NeighborTags } from '../shared/types'
import type { PixelSize } from '../shared/duplicateSizes'

// Expose a safe, limited API surface to the renderer process.
// The renderer cannot access Node.js or Electron directly — only these methods.
contextBridge.exposeInMainWorld('flickrAPI', {
  // Ask the main process to start the OAuth flow (opens browser to Flickr auth page)
  startAuth: (): Promise<void> => ipcRenderer.invoke('auth:start'),

  // Send the 9-digit verifier code the user typed to exchange for an access token
  verifyAuth: (code: string): Promise<{ user: FlickrUser }> =>
    ipcRenderer.invoke('auth:verify', code),

  // Ask the main process for the current auth state (reads stored token)
  getAuthState: (): Promise<{ user: FlickrUser | null; takenBack?: boolean; keyMismatch?: boolean; keySplit?: boolean; editKept?: boolean }> => ipcRenderer.invoke('auth:getState'),

  // Flickr took the sign-in back while the app was open: the screen goes to the sign-in page and says so
  onSignInTakenBack: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('app:signInTakenBack', handler)
    return () => ipcRenderer.removeListener('app:signInTakenBack', handler)
  },

  // The sign-in was made with a different Flickr key than the one in use (#317): the screen goes to the sign-in page and says so
  onSignInKeyMismatch: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('app:signInKeyMismatch', handler)
    return () => ipcRenderer.removeListener('app:signInKeyMismatch', handler)
  },

  // Tell the main process to clear the stored token
  signOut: (removeData?: boolean): Promise<SignOutResult> => ipcRenderer.invoke('auth:signout', removeData === true),
  signOutRunning: (): Promise<SignOutRunning> => ipcRenderer.invoke('auth:running'),
  historySummary: (): Promise<{ since: string | null; days: number; changes: number; gone: number; bytes: number } | null> => ipcRenderer.invoke('history:summary'),
  clearHistory: (): Promise<boolean> => ipcRenderer.invoke('history:clear'),
  saveDataBackup: (withLocation: boolean): Promise<{ path: string; photos: number } | { error: string } | null> => ipcRenderer.invoke('dataBackup:save', withLocation === true),
  inspectDataBackup: (): Promise<DataBackupInspect | { error: string } | null> => ipcRenderer.invoke('dataBackup:inspect'),
  cancelDataRestore: (): Promise<void> => ipcRenderer.invoke('dataBackup:cancel'),
  restoreDataBackup: (): Promise<{ ok: true; savedCurrent: string; auditsFolder: string | null } | { error: string }> => ipcRenderer.invoke('dataBackup:restore'),

  // Fetch a page of the user's photos from Flickr
  getPhotos: (page: number, sort?: string, search?: PhotoSearchParams): Promise<PhotoPage> => ipcRenderer.invoke('photos:getPage', page, sort, search),

  // Get all available sizes for a single photo
  getSizes: (photoId: string): Promise<PhotoSize[]> => ipcRenderer.invoke('photos:getSizes', photoId),

  // Get sizes + full info + EXIF for a photo in one call (used by photo detail view)
  getPhotoDetail: (photoId: string): Promise<{ sizes: PhotoSize[]; info: PhotoInfo; exif: CameraExif; noDownload: boolean; theirLargest: { width: number; height: number } | null }> =>
    ipcRenderer.invoke('photos:getDetail', photoId),

  // Download a photo to disk — opens a save dialog, returns the saved path (or null if cancelled)
  downloadPhoto: (photoId: string, title: string, downloadSize?: string, track = true, thumbnailUrl = '', lastUpdate = 0): Promise<{ filePath: string | null; noDownload?: boolean }> =>
    ipcRenderer.invoke('photos:download', photoId, title, downloadSize, track, thumbnailUrl, lastUpdate),

  // Listen for download progress events (0–100). Returns a cleanup function.
  onDownloadProgress: (cb: (percent: number) => void): (() => void) => {
    const handler = (_evt: IpcRendererEvent, data: { percent: number }) => cb(data.percent)
    ipcRenderer.on('download:progress', handler)
    return () => ipcRenderer.removeListener('download:progress', handler)
  },

  // Reveal a file in Finder after download
  showInFinder: (filePath: string): void => ipcRenderer.send('shell:showInFinder', filePath),

  // Open an external URL in the default browser/mail app
  openExternal: (url: string): void => ipcRenderer.send('shell:openExternal', url),
  showPhotoMenu: (photoId: string, media?: string): void => ipcRenderer.send('photo:contextMenu', photoId, media),
  copyPhotoImage: (photoId: string, which: 'messages' | 'original'): Promise<'copied' | 'smaller' | 'none' | 'failed' | 'superseded' | 'busy'> => ipcRenderer.invoke('photo:copyImage', photoId, which),

  // Cancel an in-progress download
  cancelDownload: (): void => ipcRenderer.send('photos:cancelDownload'),

  // Albums
  getAlbums: (page: number): Promise<AlbumPage> => ipcRenderer.invoke('albums:getList', page),
  getAlbumPhotos: (albumId: string, page: number): Promise<PhotoPage> =>
    ipcRenderer.invoke('albums:getPhotos', albumId, page),

  // Collections
  getCollectionTree: (): Promise<FlickrCollection[]> => ipcRenderer.invoke('collections:getTree'),
  startCollectionBatch: (collection: FlickrCollection): Promise<{ queued: number; skipped: number }> =>
    ipcRenderer.invoke('batch:startCollection', collection),

  // App settings
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  isAppOwner: (): Promise<boolean> => ipcRenderer.invoke('app:isOwner'),
  checkSignIn: (): Promise<SignInChecks | null> => ipcRenderer.invoke('app:checkSignIn'),
  getAppHealth: (): Promise<AppHealth | null> => ipcRenderer.invoke('app:health'),
  getKeyStatus: (): Promise<KeyStatus> => ipcRenderer.invoke('credentials:status'),
  useOwnKey: (key: string, secret: string): Promise<KeyResult> => ipcRenderer.invoke('credentials:use', key, secret),
  forgetOwnKey: (): Promise<KeyResult> => ipcRenderer.invoke('credentials:reset'),
  openTextEdit: (photoId: string): Promise<TextEditOpen> => ipcRenderer.invoke('textEdit:open', photoId),
  saveTextEdit: (photoId: string, opened: PhotoText, change: TextChange, mayClear?: boolean): Promise<TextSaveResult> => ipcRenderer.invoke('textEdit:save', photoId, opened, change, mayClear),
  undoTextEdit: (editId: number): Promise<TextUndoResult> => ipcRenderer.invoke('textEdit:undo', editId),
  getLastTextEdit: (photoId: string): Promise<TextLastEdit | null> => ipcRenderer.invoke('textEdit:last', photoId),
  previewTagEdit: (from: string[], to: string[], oddTag?: string, oddCategory?: AuditCategory): Promise<TagEditPreview> => ipcRenderer.invoke('tagEdit:preview', from, to, oddTag, oddCategory),
  getTagEditStatus: (): Promise<TagEditProgress | null> => ipcRenderer.invoke('tagEdit:status'),
  startTagEdit: (from: string[], to: string[], onlyPhotoId?: string, oddTag?: string, oddCategory?: AuditCategory, shown?: number): Promise<TagEditStartReply> => ipcRenderer.invoke('tagEdit:start', from, to, onlyPhotoId, oddTag, oddCategory, shown),
  startRemoveTheirTags: (by: string, photoId: string, tag: string): Promise<TagEditStartReply> => ipcRenderer.invoke('tagEdit:startRemoveTheirs', by, photoId, tag),
  startTagEditOnPhotos: (from: string[], photoIds: PhotoPick, shown: number): Promise<TagEditStartReply> => ipcRenderer.invoke('tagEdit:startOnPhotos', from, photoIds, shown),
  previewTagEditOnPhotos: (from: string[], photoIds: PhotoPick): Promise<TagEditPreview> => ipcRenderer.invoke('tagEdit:previewOnPhotos', from, photoIds),
  getTagsOnPhotos: (photoIds: PhotoPick): Promise<{ tag: string; photos: number }[]> => ipcRenderer.invoke('tagEdit:tagsOnPhotos', photoIds),
  getQueuedEdit: (id: number): Promise<QueuedEdit | null> => ipcRenderer.invoke('tagEdit:queuedEdit', id),
  // Edit on Flickr (#660)
  getRenameOffer: (tag: string): Promise<RenameOffer> => ipcRenderer.invoke('rename:offer', tag),
  openRenamePage: (tag: string, to: string[]): Promise<RenameReply> => ipcRenderer.invoke('rename:open', tag, to),
  getPhotoTagsForEdit: (photoId: string): Promise<PhotoTagsForEdit> => ipcRenderer.invoke('tagEdit:photoTags', photoId),
  savePhotoTags: (photoId: string, shown: string[], wanted: string[]): Promise<TagEditStartReply> => ipcRenderer.invoke('tagEdit:savePhoto', photoId, shown, wanted),
  getTagEditLeftovers: (runId: number): Promise<Leftovers> => ipcRenderer.invoke('tagEdit:leftovers', runId),
  clearTagLeftovers: (runId: number): Promise<{ ok: true; runId: number } | { ok: false; message: string }> => ipcRenderer.invoke('tagEdit:clearLeftovers', runId),
  markTagEditSeen: (runId: number): Promise<void> => ipcRenderer.invoke('tagEdit:seen', runId),
  undoTagEdit: (runId: number): Promise<{ ok: true; runId: number; waits?: true } | { ok: false; message: string }> => ipcRenderer.invoke('tagEdit:undo', runId),
  // Fix many titles at once (#372, 3.42): the main process works out every line; the window sends the check's number and the photos to leave out
  getChanges: (count: number, find: string, from = 0): Promise<ChangesPage | null> => ipcRenderer.invoke('history:page', count, find, from),
  anyChanges: (): Promise<boolean> => ipcRenderer.invoke('history:any'),
  undoChange: (kind: LineKind, ref: number, count: number): Promise<LineReply> => ipcRenderer.invoke('history:undo', kind, ref, count),
  getLeftPhotos: (kind: LineKind, ref: number, back: boolean): Promise<LeftPhotos> => ipcRenderer.invoke('history:left', kind, ref, back),
  checkTagGroup: (category: string, picks: GroupPick[]): Promise<GroupCheckReply> => ipcRenderer.invoke('tagGroup:check', category, picks),
  typeInTagGroup: (checkId: number, tag: string, typed: string): Promise<GroupTypedReply> => ipcRenderer.invoke('tagGroup:type', checkId, tag, typed),
  startTagGroup: (checkId: number, leaveOut: string[], tags: number, photos: number, adds: string[]): Promise<TagEditStartReply> => ipcRenderer.invoke('tagGroup:start', checkId, leaveOut, tags, photos, adds),
  checkAllTitles: (q: HealthExportQuery): Promise<TitlePreviewReply> => ipcRenderer.invoke('titleBatch:checkAll', q),
  checkTitles: (photoIds: string[]): Promise<TitlePreviewReply> => ipcRenderer.invoke('titleBatch:checkSome', photoIds),
  checkWord: (word: string, to: string, place?: boolean): Promise<TitlePreviewReply> => ipcRenderer.invoke('titleBatch:checkWord', word, to, place),
  checkWordIn: (word: string, to: string, photoIds: string[], place?: boolean): Promise<TitlePreviewReply> => ipcRenderer.invoke('titleBatch:checkWordSome', word, to, photoIds, place),
  typeSpelling: (checkId: number, typed: string): Promise<TypedReply> => ipcRenderer.invoke('titleBatch:type', checkId, typed),
  spellingKnown: (checkId: number): Promise<boolean> => ipcRenderer.invoke('titleBatch:known', checkId),
  spellingIsFine: (checkId: number): Promise<string> => ipcRenderer.invoke('titleBatch:fine', checkId),
  newSpellingIsFine: (batchId: number): Promise<boolean> => ipcRenderer.invoke('titleBatch:newFine', batchId),
  startTitleFixes: (checkId: number, leaveOut: string[], count: number, to?: string): Promise<TitleBatchReply> => ipcRenderer.invoke('titleBatch:start', checkId, leaveOut, count, to),
  getTitleFixes: (): Promise<TitleBatchProgress | null> => ipcRenderer.invoke('titleBatch:status'),
  getTitlesLeft: (batchId: number): Promise<TitleBatchLeft[]> => ipcRenderer.invoke('titleBatch:left', batchId),
  onTitleFixes: (cb: (p: TitleBatchProgress) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, p: TitleBatchProgress): void => cb(p)
    ipcRenderer.on('titleBatch:progress', handler)
    return () => ipcRenderer.removeListener('titleBatch:progress', handler)
  },
  // One queue for every fix of titles and tags (#765, 3.44). Each edit has its own number there, and the main process looks up what kind it is
  getEditLine: (): Promise<EditLine | null> => ipcRenderer.invoke('line:status'),
  onEditLine: (cb: (l: EditLine) => void): (() => void) => {
    const handler = (_: IpcRendererEvent, l: EditLine): void => cb(l)
    ipcRenderer.on('line:changed', handler)
    return () => ipcRenderer.removeListener('line:changed', handler)
  },
  pauseEdits: (): Promise<void> => ipcRenderer.invoke('line:pause'),
  resumeEdits: (id: number | null): Promise<LineReply> => ipcRenderer.invoke('line:resume', id),
  stopEdit: (id: number): Promise<LineReply> => ipcRenderer.invoke('line:stop', id),
  finishEditHere: (id: number): Promise<LineReply> => ipcRenderer.invoke('line:finishHere', id),
  undoEdit: (id: number): Promise<LineReply> => ipcRenderer.invoke('line:undo', id),
  removeEdit: (id: number): Promise<LineReply> => ipcRenderer.invoke('line:remove', id),
  takeBackEdit: (id: number): Promise<LineReply> => ipcRenderer.invoke('line:takeBack', id),
  editsSeen: (): Promise<void> => ipcRenderer.invoke('line:seen'),
  getTitlesInLine: (): Promise<TitlesInLine> => ipcRenderer.invoke('titleBatch:inLine'),
  onTagEditProgress: (cb: (p: TagEditProgress) => void): (() => void) => {
    const handler = (_evt: IpcRendererEvent, p: TagEditProgress): void => cb(p)
    ipcRenderer.on('tagEdit:progress', handler)
    return () => ipcRenderer.removeListener('tagEdit:progress', handler)
  },
  getEditingStatus: (): Promise<EditingStatus> => ipcRenderer.invoke('editing:status'),
  startEditingSignIn: (): Promise<KeyResult> => ipcRenderer.invoke('editing:start'),
  revokeEditing: (): Promise<KeyResult> => ipcRenderer.invoke('editing:revoke'),
  flickrWebStatus: (): Promise<'yes' | 'no' | 'unknown'> => ipcRenderer.invoke('flickrWeb:status'),
  flickrWebSignIn: (): Promise<boolean> => ipcRenderer.invoke('flickrWeb:signIn'),
  flickrWebSignOut: (): Promise<boolean> => ipcRenderer.invoke('flickrWeb:signOut'),
  onFlickrWebSignedOut: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('flickrWeb:signedOut', handler)
    return () => ipcRenderer.removeListener('flickrWeb:signedOut', handler)
  },
  finishEditingSignIn: (code: string): Promise<KeyResult> => ipcRenderer.invoke('editing:finish', code),
  setSettings: (settings: Partial<AppSettings>): Promise<void> => ipcRenderer.invoke('settings:set', settings),
  resetSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:reset'),
  resolveVideoUrl: (sourceUrl: string): Promise<string> => ipcRenderer.invoke('video:resolveUrl', sourceUrl),

  // Folder picker
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('shell:pickFolder'),

  // Tags tab: local tag index
  getTagIndexStatus: (): Promise<TagIndexStatus> => ipcRenderer.invoke('tags:getStatus'),
  startTagScan: (mode: 'full' | 'refresh'): Promise<{ started: boolean }> => ipcRenderer.invoke('tags:startScan', mode),
  updateLibrary: (): Promise<LibraryRefresh> => ipcRenderer.invoke('tags:updateLibrary'),
  cancelTagScan: (): void => ipcRenderer.send('tags:cancelScan'),
  getTagGroups: (prefix: string, includeMachine: boolean): Promise<TagLetterGroup[]> => ipcRenderer.invoke('tags:getGroups', prefix, includeMachine),
  listTags: (query: TagListQuery): Promise<TagListPage> => ipcRenderer.invoke('tags:list', query),
  listTagNames: (query: TagListQuery): Promise<string[]> => ipcRenderer.invoke('tags:names', query),
  tagsShownOf: (query: TagListQuery, displays: string[]): Promise<string[]> => ipcRenderer.invoke('tags:shownOf', query, displays),
  tagsWithNoPhotos: (names: string[]): Promise<string[]> => ipcRenderer.invoke('tags:noPhotos', names),
  countTagPhotos: (names: string[], mode: 'any' | 'all'): Promise<number> => ipcRenderer.invoke('tags:countPhotos', names, mode),
  countTagPhotosShared: (names: string[], mode: 'any' | 'all'): Promise<{ count: number; shared: boolean }> => ipcRenderer.invoke('tags:countShared', names, mode),
  onTagScanProgress: (cb: (progress: TagScanProgress) => void): (() => void) => {
    const handler = (_evt: IpcRendererEvent, data: TagScanProgress) => cb(data)
    ipcRenderer.on('tags:scanProgress', handler)
    return () => ipcRenderer.removeListener('tags:scanProgress', handler)
  },

  // Tag audit
  getAuditSummary: (): Promise<AuditSummary> => ipcRenderer.invoke('audit:summary'),
  getSeparateTags: (): Promise<string[]> => ipcRenderer.invoke('audit:separateTags'),
  getAuditOverview: (): Promise<AuditOverview> => ipcRenderer.invoke('audit:overview'),
  listAuditFindings: (query: AuditListQuery): Promise<AuditListPage> => ipcRenderer.invoke('audit:list', query),
  setAuditStatus: (req: AuditSetRequest): Promise<{ tag: string; display: string }[]> => ipcRenderer.invoke('audit:set', req),
  getAuditPlan: (): Promise<AuditPlanRow[]> => ipcRenderer.invoke('audit:plan'),
  getHealthPlan: (): Promise<HealthPlan> => ipcRenderer.invoke('plan:get'),
  getPlanDone: (): Promise<PlanDone> => ipcRenderer.invoke('plan:done'),
  clearPlanDone: (): Promise<PlanClearToken | null> => ipcRenderer.invoke('plan:clearDone'),
  undoPlanClear: (token: PlanClearToken): Promise<void> => ipcRenderer.invoke('plan:undoClear', token),
  setPlanItems: (req: PlanItemsRequest): Promise<void> => ipcRenderer.invoke('plan:set', req),
  removePlanGroup: (report: PlanReport, condition: string): Promise<void> => ipcRenderer.invoke('plan:removeGroup', report, condition),
  getPlanPhotoIds: (report: PlanReport, condition: string): Promise<string[]> => ipcRenderer.invoke('plan:photoIds', report, condition),
  copyPlan: (): Promise<boolean> => ipcRenderer.invoke('plan:copy'),
  savePlanCsv: (): Promise<string | null> => ipcRenderer.invoke('plan:saveCsv'),
  hasMyAudits: (): Promise<boolean> => ipcRenderer.invoke('audits:hasMine'),
  openMyAudits: (): Promise<MyAuditsResult> => ipcRenderer.invoke('audits:openMine'),
  saveAuditListCsv: (query: AuditExportQuery): Promise<string | null> => ipcRenderer.invoke('audit:saveListCsv', query),
  startAddTagOnPhotos: (tag: string | string[], photoIds: PhotoPick, shown: number): Promise<TagEditStartReply> => ipcRenderer.invoke('tagEdit:startAddOnPhotos', tag, photoIds, shown),
  getNeighborTags: (photoId: string): Promise<NeighborTags> => ipcRenderer.invoke('tagEdit:neighborTags', photoId),
  notInLibrary: (photoIds: PhotoPick): Promise<string[]> => ipcRenderer.invoke('tagEdit:notInLibrary', photoIds),
  // Select all, for everything a search finds (#622): the list is made and kept in the main process
  countMatches: (search: PhotoSearchParams, filters: PickFilters, sort: string): Promise<MatchCount> => ipcRenderer.invoke('pick:count', search, filters, sort),
  makeMatchList: (search: PhotoSearchParams, filters: PickFilters, sort: string): Promise<MatchList> => ipcRenderer.invoke('pick:make', search, filters, sort),
  getPickItems: (pick: PhotoPick): Promise<PickItem[] | null> => ipcRenderer.invoke('pick:items', pick),
  startAddTag: (findingTag: string, category: 'missing' | 'placetag', photoIds: string[]): Promise<TagEditStartReply> => ipcRenderer.invoke('tagEdit:startAdd', findingTag, category, photoIds),
  getOddCountStatus: (scope?: string): Promise<OddCountStatus> => ipcRenderer.invoke('audit:oddStatus', scope),
  startOddCount: (): Promise<void> => ipcRenderer.invoke('audit:oddStart'),
  oddCountSeen: (scope?: string): Promise<void> => ipcRenderer.invoke('audit:oddSeen', scope),
  stopOddCount: (): Promise<void> => ipcRenderer.invoke('audit:oddStop'),
  // The Mac's spell checker answered after the counts had already been given (#347): read them again
  onSpellingChecked: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('health:spelling', handler)
    return () => ipcRenderer.removeListener('health:spelling', handler)
  },
  // The Mac's spell checker answered about tag words in your spelling languages (#406): read the tag lists again
  getSpellLanguages: (): Promise<{ available: string[]; chosen: string[] }> => ipcRenderer.invoke('spelling:languages'),
  onTagSpellingChecked: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('audit:spelling', handler)
    return () => ipcRenderer.removeListener('audit:spelling', handler)
  },
  // Health Check's lists have caught up with the latest library update (#746): read them again
  onChecksReady: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('checks:ready', handler)
    return () => ipcRenderer.removeListener('checks:ready', handler)
  },
  onOddCountProgress: (cb: (s: { running: boolean }) => void): (() => void) => {
    const handler = (_evt: IpcRendererEvent, s: { running: boolean }): void => cb(s)
    ipcRenderer.on('audit:oddProgress', handler)
    return () => ipcRenderer.removeListener('audit:oddProgress', handler)
  },

  // Metadata health
  getHealthPhotoIds: (query: HealthExportQuery): Promise<string[]> => ipcRenderer.invoke('health:ids', query),
  getTagFlickrUrl: (tag: string): Promise<string> => ipcRenderer.invoke('tags:flickrUrl', tag),
  getAuditPhotoIds: (tag: string, category?: AuditCategory): Promise<string[]> => ipcRenderer.invoke('audit:photoIds', tag, category),
  getPhotoCards: (ids: string[]): Promise<AlbumFitPhoto[]> => ipcRenderer.invoke('photos:cards', ids),
  setFineReason: (req: FineReasonRequest): Promise<void> => ipcRenderer.invoke('fine:setReason', req),
  getFineSummary: (): Promise<FineReasonSummaryRow[]> => ipcRenderer.invoke('fine:summary'),
  getFineReasons: (checkId: string, keys: string[]): Promise<Record<string, string>> => ipcRenderer.invoke('fine:reasonsFor', checkId, keys),
  saveFineReasonsCsv: (): Promise<string | null> => ipcRenderer.invoke('fine:saveCsv'),
  getCorrectionCount: (): Promise<{ fixes: number; gone: number }> => ipcRenderer.invoke('corrections:count'),
  saveCorrectionsCsv: (): Promise<string | null> => ipcRenderer.invoke('corrections:saveCsv'),
  getDuplicateGroups: (q: DuplicateQuery): Promise<DuplicatePage> => ipcRenderer.invoke('health:duplicates', q),
  getDuplicateStats: (): Promise<DuplicateStats> => ipcRenderer.invoke('health:duplicateStats'),
  getPixelSizes: (ids: string[]): Promise<Record<string, PixelSize>> => ipcRenderer.invoke('health:photoSizes', ids),
  getLocationHintStats: (): Promise<LocationHintStats> => ipcRenderer.invoke('health:hintStats'),
  getMissingTagStats: (): Promise<MissingTagStats> => ipcRenderer.invoke('audit:missingStats'),
  setPublicOk: (tag: string, ok: boolean): Promise<void> => ipcRenderer.invoke('health:publicOk', tag, ok),
  getPublicOk: (): Promise<{ name: string; display: string }[]> => ipcRenderer.invoke('health:publicOkList'),
  getAcceptedWords: (): Promise<AcceptedWord[]> => ipcRenderer.invoke('health:acceptedWords'),
  forgetAcceptedWord: (key: string): Promise<number> => ipcRenderer.invoke('health:forgetAccepted', key),
  setPublicOkAlbum: (id: string, ok: boolean): Promise<void> => ipcRenderer.invoke('health:publicOkAlbum', id, ok),
  getPublicOkAlbums: (): Promise<{ id: string; title: string }[]> => ipcRenderer.invoke('health:publicOkAlbums'),
  confirmPlaceTag: (place: string, tag: string | null): Promise<void> => ipcRenderer.invoke('audit:confirmPlaceTag', place, tag),
  getPlaceTags: (): Promise<{ place: string; name: string; tag: string }[]> => ipcRenderer.invoke('audit:placeTags'),
  openBatchEditor: (ids: string[], part: number): Promise<{ parts: number; count: number }> => ipcRenderer.invoke('batch:open', ids, part),
  lookUpAlbum: (id: string): Promise<AlbumLookup> => ipcRenderer.invoke('albums:lookUp', id),
  getAlbumSummary: (): Promise<AlbumSummary> => ipcRenderer.invoke('albums:summary'),
  freshVideoThumb: (id: string, url: string): Promise<void> => ipcRenderer.invoke('photos:freshVideoThumb', id, url),
  listKept: (): Promise<import('../shared/types').KeptPerson[]> => ipcRenderer.invoke('kept:list'),
  keepPerson: (p: { nsid: string; username?: string; realname?: string; avatarUrl?: string }): Promise<import('../shared/types').KeptResult> => ipcRenderer.invoke('kept:add', p),
  refreshKept: (nsid: string): Promise<import('../shared/types').KeptResult> => ipcRenderer.invoke('kept:refresh', nsid),
  stopKeeping: (nsid: string): Promise<void> => ipcRenderer.invoke('kept:remove', nsid),
  onKeptProgress: (cb: (p: import('../shared/types').KeptProgress) => void): (() => void) => { const h = (_e: unknown, p: import('../shared/types').KeptProgress): void => cb(p); ipcRenderer.on('kept:progress', h); return () => { ipcRenderer.removeListener('kept:progress', h) } },
  getAlbumMediaCounts: (albumId: string): Promise<{ photos: number; videos: number; located: number }> => ipcRenderer.invoke('albums:mediaCounts', albumId),
  listAlbumItems: (query: AlbumListQuery): Promise<AlbumListPage> => ipcRenderer.invoke('albums:list', query),
  getAlbumPhotoIds: (query: AlbumExportQuery): Promise<string[]> => ipcRenderer.invoke('albums:ids', query),
  setAlbumStatus: (req: AlbumSetRequest): Promise<void> => ipcRenderer.invoke('albums:set', req),
  getAlbumFitStats: (): Promise<AlbumFitStats> => ipcRenderer.invoke('albums:fitStats'),
  getAlbumFitPhotos: (keys: string[]): Promise<AlbumFitPhoto[]> => ipcRenderer.invoke('albums:fitPhotos', keys),
  getAlbumKinds: (): Promise<AlbumKindRow[]> => ipcRenderer.invoke('albums:kinds'),
  getMapView: (query: MapViewQuery): Promise<MapView> => ipcRenderer.invoke('map:view', query),
  getMapCell: (query: MapCellQuery): Promise<MapCellPage> => ipcRenderer.invoke('map:cell', query),
  getMapSpots: (filter: MapFilter): Promise<{ spots: MapSpot[]; total: number; box: import('../shared/mapGeo').LonLatBox | null }> => ipcRenderer.invoke('map:spots', filter),
  getMapAlbumFar: (albumId: string): Promise<MapAlbumFar> => ipcRenderer.invoke('map:albumFar', albumId),
  getMapAlbums: (query: string): Promise<MapAlbumHit[]> => ipcRenderer.invoke('map:albums', query),
  getMapCacheInfo: (): Promise<MapCacheInfo> => ipcRenderer.invoke('map:cacheInfo'),
  clearMapCache: (): Promise<void> => ipcRenderer.invoke('map:cacheClear'),
  getMapTile: (z: number, x: number, y: number): Promise<Uint8Array | null | 'dropped'> => ipcRenderer.invoke('map:tile', z, x, y),
  setAlbumKind: (req: AlbumKindRequest): Promise<AlbumKindLeft> => ipcRenderer.invoke('albums:setKind', req),
  saveAlbumCsv: (query: AlbumExportQuery): Promise<string | null> => ipcRenderer.invoke('albums:saveCsv', query),
  getBackupSummary: (): Promise<BackupSummary> => ipcRenderer.invoke('backup:summary'),
  listBackupPhotos: (query: BackupQuery): Promise<HealthListPage> => ipcRenderer.invoke('backup:list', query),
  getBackupPhotos: (query: Omit<BackupQuery, 'offset' | 'limit'>): Promise<{ id: string; title: string }[]> => ipcRenderer.invoke('backup:photos', query),
  getHealthSummary: (album?: string): Promise<HealthSummary> => ipcRenderer.invoke('health:summary', album),
  getHealthOverview: (): Promise<HealthOverview> => ipcRenderer.invoke('health:overview'),
  getLibraryStats: (): Promise<LibraryStats> => ipcRenderer.invoke('library:stats'),
  saveDashboardPdf: (): Promise<string | null> => ipcRenderer.invoke('dashboard:savePdf'),
  exportLibrarySpreadsheets: (withLocation: boolean): Promise<{ folder: string; files: number; photos: number } | null> => ipcRenderer.invoke('library:exportSpreadsheets', withLocation),
  listHealthPhotos: (query: HealthListQuery): Promise<HealthListPage> => ipcRenderer.invoke('health:list', query),
  setHealthStatus: (req: HealthSetRequest): Promise<void> => ipcRenderer.invoke('health:set', req),
  saveHealthCsv: (query: HealthExportQuery): Promise<string | null> => ipcRenderer.invoke('health:saveCsv', query),

  // On This Day and the Timeline
  getDayView: (q: DayQuery): Promise<DayView> => ipcRenderer.invoke('dates:day', q),
  getDayPhotos: (q: DayPhotosQuery): Promise<DayPhoto[]> => ipcRenderer.invoke('dates:dayPhotos', q),
  getDatePhotoIds: (q: DatePhotoIdsQuery): Promise<{ id: string; title: string }[]> => ipcRenderer.invoke('dates:photoIds', q),
  getTimelineMonths: (scope: PrivacyScope, extra?: DateExtra): Promise<TimelineMonths> => ipcRenderer.invoke('dates:months', scope, extra),
  getTimelineDays: (year: number, month: number, scope: PrivacyScope, extra?: DateExtra): Promise<TimelineDays> => ipcRenderer.invoke('dates:days', year, month, scope, extra),
  getCameraRoll: (q: CameraRollQuery): Promise<CameraRollView> => ipcRenderer.invoke('dates:camera', q),
  getTodaySummary: (): Promise<TodaySummary> => ipcRenderer.invoke('dates:today'),
  hideOnThisDayCardToday: (): Promise<void> => ipcRenderer.invoke('dates:hideCardToday'),
  onOpenOnThisDay: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('otd:open', handler)
    return () => ipcRenderer.removeListener('otd:open', handler)
  },

  // Collage and card maker
  fetchShareImage: (url: string): Promise<string | null> => ipcRenderer.invoke('share:image', url),
  saveShareImage: (dataUrl: string, defaultName: string): Promise<string | null> => ipcRenderer.invoke('share:savePng', dataUrl, defaultName),
  copyShareImage: (dataUrl: string): Promise<boolean> => ipcRenderer.invoke('share:copyImage', dataUrl),
  shareImage: (dataUrl: string, defaultName: string, x: number, y: number, text?: string): Promise<boolean> => ipcRenderer.invoke('share:shareImage', dataUrl, defaultName, x, y, text),

  // Batch downloads
  startBatch: (albumId: string, albumTitle: string, photoCount?: number, videoCount?: number, force?: boolean, mediaType?: 'photo' | 'video', privacyFilter?: string, track?: boolean, smartMode?: 'updated' | 'never-downloaded', zipMode?: boolean, videos?: VideosApart): Promise<{ alreadyQueued: boolean }> =>
    ipcRenderer.invoke('batch:startAlbum', albumId, albumTitle, photoCount, videoCount, force, mediaType, privacyFilter, track, smartMode, zipMode, videos),
  confirm: (message: string, detail?: string, confirmLabel?: string): Promise<boolean> =>
    ipcRenderer.invoke('shell:confirm', message, detail, confirmLabel),
  startSelectedBatch: (photos: { id: string; title: string; seq?: number }[], displayTitle: string, track?: boolean, zipMode?: boolean, folderName?: string, videos?: VideosApart): Promise<void> =>
    ipcRenderer.invoke('batch:startSelected', photos, displayTitle, track, zipMode, folderName, videos),
  tryAgain: (id: string): Promise<TryAgainReply> => ipcRenderer.invoke('batch:tryAgain', id),   // only the number: the app remembers what the download was
  startPhotostreamBatch: (albumTitle: string, track?: boolean, smartMode?: 'updated' | 'never-downloaded', privacyFilter?: string, sort?: string, zipMode?: boolean, mediaType?: 'photo' | 'video', videos?: VideosApart): Promise<void> =>
    ipcRenderer.invoke('batch:startPhotostream', albumTitle, track, smartMode, privacyFilter, sort, zipMode, mediaType, videos),

  // Download history DB
  getBatchLog: (): Promise<BatchLogEntry[]> => ipcRenderer.invoke('db:getBatchLog'),
  getPhotoRecord: (photoId: string): Promise<PhotoDownloadRecord | null> => ipcRenderer.invoke('db:getPhotoRecord', photoId),
  getPhotoRecordsBatch: (photoIds: string[]): Promise<Record<string, PhotoDownloadRecord>> => ipcRenderer.invoke('db:getPhotoRecordsBatch', photoIds),
  clearBatchHistory: (): Promise<void> => ipcRenderer.invoke('db:clearBatchLog'),
  searchPhotoRecords: (query: PhotoRecordQuery): Promise<PhotoDownloadRecord[]> => ipcRenderer.invoke('db:searchPhotoRecords', query),
  alreadyDownloaded: (scope: DownloadScope): Promise<AlreadyDownloaded> => ipcRenderer.invoke('db:alreadyDownloaded', scope),
  videoSummary: (): Promise<VideoSummary | null> => ipcRenderer.invoke('videos:summary'),
  listVideos: (albumId?: string): Promise<VideoDetailRow[]> => ipcRenderer.invoke('videos:list', albumId),
  videoAlbums: (): Promise<VideoAlbumRow[]> => ipcRenderer.invoke('videos:albums'),
  readVideoDetails: (all?: boolean): Promise<{ started: boolean }> => ipcRenderer.invoke('videos:read', all),
  onVideoProgress: (cb: (p: VideoReadProgress) => void): (() => void) => { const h = (_e: IpcRendererEvent, p: VideoReadProgress): void => cb(p); ipcRenderer.on('videos:progress', h); return () => { ipcRenderer.removeListener('videos:progress', h) } },
  estimateDownload: (scope: DownloadScope, videoOriginals?: boolean): Promise<DownloadEstimate> => ipcRenderer.invoke('downloads:estimate', scope, videoOriginals),
  // The save window for video originals (#453): start it, and the window's own controls
  saveVideoOriginals: (req: SaveOriginalsRequest): Promise<{ count: number; error?: string }> => ipcRenderer.invoke('videos:saveOriginals', req),
  onVideosSaved: (cb: () => void): (() => void) => { const h = (): void => cb(); ipcRenderer.on('videos:saved', h); return () => { ipcRenderer.removeListener('videos:saved', h) } },
  onOpenVideoOriginals: (cb: () => void): (() => void) => { const h = (): void => cb(); ipcRenderer.on('app:openVideoOriginals', h); return () => { ipcRenderer.removeListener('app:openVideoOriginals', h) } },
  saveWindow: {
    state: (): Promise<SaveWindowState | null> => ipcRenderer.invoke('saveWin:state'),
    onUpdate: (cb: (s: SaveWindowState) => void): (() => void) => { const h = (_e: IpcRendererEvent, s: SaveWindowState): void => cb(s); ipcRenderer.on('saveWin:update', h); return () => { ipcRenderer.removeListener('saveWin:update', h) } },
    placePage: (r: { x: number; y: number; width: number; height: number }): void => ipcRenderer.send('saveWin:bounds', r),
    skip: (): void => ipcRenderer.send('saveWin:skip'),
    stop: (): void => ipcRenderer.send('saveWin:stop'),
    showInFinder: (): void => ipcRenderer.send('saveWin:showInFinder'),
    openList: (): void => ipcRenderer.send('saveWin:openList'),
    close: (): void => ipcRenderer.send('saveWin:close'),
  },
  deletePhotoRecord: (photoId: string): Promise<void> => ipcRenderer.invoke('db:deletePhotoRecord', photoId),
  // The download records changed (a download, a clear or a reset): grids look again at which photos are downloaded (#474)
  onRecordsChanged: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('records:changed', handler)
    return () => ipcRenderer.removeListener('records:changed', handler)
  },
  deletePhotoRecords: (photoIds: string[]): Promise<void> => ipcRenderer.invoke('db:deletePhotoRecords', photoIds),
  clearPhotoRecords: (beforeMs?: number, afterMs?: number): Promise<void> => ipcRenderer.invoke('db:clearPhotoRecords', beforeMs, afterMs),
  cancelBatch: (): void => ipcRenderer.send('batch:cancel'),
  skipBatch: (): void => ipcRenderer.send('batch:skipCurrent'),
  pauseBatch: (): void => ipcRenderer.send('batch:pause'),
  resumeBatch: (): void => ipcRenderer.send('batch:resume'),
  removeFromQueue: (id: string): Promise<void> => ipcRenderer.invoke('batch:removeFromQueue', id),
  onBatchProgress: (cb: (progress: BatchProgress) => void): (() => void) => {
    const handler = (_evt: IpcRendererEvent, data: BatchProgress) => cb(data)
    ipcRenderer.on('batch:progress', handler)
    return () => ipcRenderer.removeListener('batch:progress', handler)
  },
  onBatchQueue: (cb: (queue: Pick<BatchProgress, 'queuedCount' | 'queuedAlbums'>) => void): (() => void) => {
    const handler = (_evt: IpcRendererEvent, data: Pick<BatchProgress, 'queuedCount' | 'queuedAlbums'>) => cb(data)
    ipcRenderer.on('batch:queue', handler)
    return () => ipcRenderer.removeListener('batch:queue', handler)
  },

  // Opens the About box from inside the window (the avatar menu); the same box the Mac menu bar opens
  openAbout: (): void => ipcRenderer.send('app:openAbout'),

  onShowAbout: (cb: (data: { version: string }) => void): (() => void) => {
    const handler = (_evt: IpcRendererEvent, data: { version: string }) => cb(data)
    ipcRenderer.on('app:showAbout', handler)
    return () => ipcRenderer.removeListener('app:showAbout', handler)
  },

  onOpenSettings: (cb: () => void): (() => void) => {
    const handler = () => cb()
    ipcRenderer.on('app:openSettings', handler)
    return () => ipcRenderer.removeListener('app:openSettings', handler)
  },

  onOpenHistory: (cb: () => void): (() => void) => {
    const handler = () => cb()
    ipcRenderer.on('app:openHistory', handler)
    return () => ipcRenderer.removeListener('app:openHistory', handler)
  },

  onMenuRefresh: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('app:refresh', handler)
    return () => ipcRenderer.removeListener('app:refresh', handler)
  },
  onMenuFind: (cb: () => void): (() => void) => {
    const handler = () => cb()
    ipcRenderer.on('app:find', handler)
    return () => ipcRenderer.removeListener('app:find', handler)
  },

  onMenuSignOut: (cb: () => void): (() => void) => {
    const handler = () => cb()
    ipcRenderer.on('app:signOut', handler)
    return () => ipcRenderer.removeListener('app:signOut', handler)
  },

  onUpdateAvailable: (cb: (info: { version: string }) => void): (() => void) => {
    const handler = (_evt: IpcRendererEvent, info: { version: string }) => cb(info)
    ipcRenderer.on('update:available', handler)
    return () => ipcRenderer.removeListener('update:available', handler)
  },

  // Discover
  discoverFindUser: (query: string): Promise<DiscoverUser> =>
    ipcRenderer.invoke('discover:findUser', query),
  discoverGetPublicPhotos: (nsid: string, page: number, sort?: string, search?: PhotoSearchParams): Promise<PhotoPage> =>
    ipcRenderer.invoke('discover:getPublicPhotos', nsid, page, sort, search),
  discoverGetUserAlbums: (nsid: string, page: number): Promise<AlbumPage> =>
    ipcRenderer.invoke('discover:getUserAlbums', nsid, page),
  discoverFollowers: (see: FollowerSee, page: number): Promise<FollowerPage> => ipcRenderer.invoke('discover:followers', see, page),
  discoverFollowersMutual: (): Promise<FollowerPage> => ipcRenderer.invoke('discover:followersMutual'),
  discoverUserTags: (nsid: string): Promise<{ tag: string; count: number }[]> => ipcRenderer.invoke('discover:userTags', nsid),
  discoverGetContacts: (): Promise<DiscoverContact[]> =>
    ipcRenderer.invoke('discover:getContacts'),
  discoverGetMyGroups: (): Promise<DiscoverGroup[]> =>
    ipcRenderer.invoke('discover:getMyGroups'),
  discoverGetGroupPhotos: (groupId: string, page: number): Promise<PhotoPage> =>
    ipcRenderer.invoke('discover:getGroupPhotos', groupId, page),
  discoverGetInterestingness: (page: number): Promise<PhotoPage> =>
    ipcRenderer.invoke('discover:getInterestingness', page),
  discoverDownloadPhoto: (photoId: string, title: string, downloadSize?: string, thumbnailUrl?: string, lastUpdate?: number, source?: string): Promise<{ filePath: string | null; noDownload?: boolean }> =>
    ipcRenderer.invoke('discover:downloadPhoto', photoId, title, downloadSize, thumbnailUrl ?? '', lastUpdate ?? 0, source ?? ''),
  discoverGetAlbumPhotos: (ownerNsid: string, albumId: string, page: number): Promise<PhotoPage> =>
    ipcRenderer.invoke('discover:getAlbumPhotos', ownerNsid, albumId, page),
  discoverGetCollectionTree: (nsid: string): Promise<FlickrCollection[]> =>
    ipcRenderer.invoke('discover:getCollectionTree', nsid),
  startDiscoverUserBatch: (nsid: string, username: string, displayTitle: string, track?: boolean, smartMode?: 'updated' | 'never-downloaded'): Promise<void> =>
    ipcRenderer.invoke('batch:startDiscoverUser', nsid, username, displayTitle, track, smartMode),
  startDiscoverGroupBatch: (groupId: string, groupName: string, displayTitle: string, track?: boolean, smartMode?: 'updated' | 'never-downloaded'): Promise<void> =>
    ipcRenderer.invoke('batch:startDiscoverGroup', groupId, groupName, displayTitle, track, smartMode),
  startDiscoverSelectedBatch: (photos: { id: string; title: string }[], displayTitle: string, folderParts: string[], track?: boolean): Promise<void> =>
    ipcRenderer.invoke('batch:startDiscoverSelected', photos, displayTitle, folderParts, track),
  getDiscoverRecordsBatch: (photoIds: string[]): Promise<Record<string, DiscoverDownloadRecord>> => ipcRenderer.invoke('db:getDiscoverRecordsBatch', photoIds),
  searchDiscoverRecords: (query: PhotoRecordQuery): Promise<DiscoverDownloadRecord[]> => ipcRenderer.invoke('db:searchDiscoverRecords', query),
  deleteDiscoverRecord: (photoId: string): Promise<void> => ipcRenderer.invoke('db:deleteDiscoverRecord', photoId),
  deleteDiscoverRecords: (photoIds: string[]): Promise<void> => ipcRenderer.invoke('db:deleteDiscoverRecords', photoIds),
  clearDiscoverRecords: (beforeMs?: number, afterMs?: number): Promise<void> => ipcRenderer.invoke('db:clearDiscoverRecords', beforeMs, afterMs),

})
