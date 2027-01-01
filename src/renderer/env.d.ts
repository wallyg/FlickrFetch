import type { MatchCount, MatchList, PhotoPick, PickFilters, PickItem, RenameOffer, RenameReply, SaveOriginalsRequest, SaveWindowState, AlreadyDownloaded, DownloadScope, DownloadEstimate, VideoSummary, VideoDetailRow, VideoAlbumRow, VideoReadProgress, DateExtra, AuditCategory, DuplicateQuery, DuplicatePage, DuplicateStats, FineReasonRequest, FineReasonSummaryRow, LocationHintStats, MissingTagStats, AlbumFitStats, AlbumFitPhoto, AlbumKindRow, MapAlbumHit, MapCacheInfo, MapCellPage, MapCellQuery, MapFilter, MapSpot, MapAlbumFar, FollowerPage, FollowerSee, MapView, MapViewQuery, AlbumKindRequest, AlbumKindLeft, AlbumExportQuery, AlbumListPage, AlbumListQuery, AlbumSetRequest, AlbumSummary, BackupQuery, BackupSummary, FlickrUser, PhotoPage, PhotoSize, PhotoInfo, AppSettings, AlbumPage, FlickrCollection, BatchProgress, DownloadSize, CameraExif, PhotoSearchParams, BatchLogEntry, PhotoDownloadRecord, PhotoRecordQuery, DiscoverDownloadRecord, DiscoverUser, DiscoverContact, DiscoverGroup, TagIndexStatus, TagLetterGroup, TagListQuery, TagListPage, TagScanProgress, AuditSummary, AuditListQuery, AuditListPage, AuditSetRequest, AuditPlanRow, HealthPlan, PlanItemsRequest, PlanReport, AuditExportQuery, HealthSummary, HealthListQuery, HealthListPage, HealthSetRequest, HealthExportQuery, AuditOverview, OddCountStatus, HealthOverview, LibraryStats, DayView, DayQuery, DayPhoto, DayPhotosQuery, DatePhotoIdsQuery, PrivacyScope, TimelineMonths, TimelineDays, TodaySummary, CameraRollQuery, CameraRollView, RequestStats, KeyStatus, KeyResult, EditingStatus, AppHealth, TagEditPreview, TagEditProgress, TagEditStartReply, QueuedEdit, TagEditQueue, PhotoTagsForEdit, SignInChecks, Leftovers, MyAuditsResult, PhotoText, TextChange, TextEditOpen, TextLastEdit, TextSaveResult, TextUndoResult, VideosApart, PlanDone, PlanClearToken, NeighborTags } from '../shared/types'


// Tells TypeScript about the window.flickrAPI object injected by the preload script
declare global {
  interface Window {
    flickrAPI: {
      startAuth: () => Promise<void>
      verifyAuth: (code: string) => Promise<{ user: FlickrUser }>
      getAuthState: () => Promise<{ user: FlickrUser | null; takenBack?: boolean; keyMismatch?: boolean; keySplit?: boolean; editKept?: boolean }>
      signOut: (removeData?: boolean) => Promise<import('../shared/types').SignOutResult>
      signOutRunning: () => Promise<import('../shared/types').SignOutRunning>
      historySummary: () => Promise<{ since: string | null; days: number; changes: number; gone: number; bytes: number } | null>
      clearHistory: () => Promise<boolean>
      saveDataBackup: (withLocation: boolean) => Promise<{ path: string; photos: number } | { error: string } | null>
      inspectDataBackup: () => Promise<import('../shared/types').DataBackupInspect | { error: string } | null>
      cancelDataRestore: () => Promise<void>
      restoreDataBackup: () => Promise<{ ok: true; savedCurrent: string; auditsFolder: string | null } | { error: string }>
      getPhotos: (page: number, sort?: string, search?: PhotoSearchParams) => Promise<PhotoPage>
      getSizes: (photoId: string) => Promise<PhotoSize[]>
      getPhotoDetail: (photoId: string) => Promise<{ sizes: PhotoSize[]; info: PhotoInfo; exif: CameraExif; noDownload: boolean; theirLargest: { width: number; height: number } | null }>
      downloadPhoto: (photoId: string, title: string, downloadSize?: DownloadSize, track?: boolean, thumbnailUrl?: string, lastUpdate?: number) => Promise<{ filePath: string | null; noDownload?: boolean }>
      onDownloadProgress: (callback: (percent: number) => void) => () => void
      showInFinder: (filePath: string) => void
      openExternal: (url: string) => void
      showPhotoMenu: (photoId: string, media?: string) => void
      copyPhotoImage: (photoId: string, which: 'messages' | 'original') => Promise<'copied' | 'smaller' | 'none' | 'failed' | 'superseded' | 'busy'>
      cancelDownload: () => void
      getAlbums: (page: number) => Promise<AlbumPage>
      getAlbumPhotos: (albumId: string, page: number) => Promise<PhotoPage>
      getCollectionTree: () => Promise<FlickrCollection[]>
      startCollectionBatch: (collection: FlickrCollection) => Promise<{ queued: number; skipped: number }>
      getTagIndexStatus: () => Promise<TagIndexStatus>
      startTagScan: (mode: 'full' | 'refresh') => Promise<{ started: boolean }>
      updateLibrary: () => Promise<import('../shared/types').LibraryRefresh>
      cancelTagScan: () => void
      getTagGroups: (prefix: string, includeMachine: boolean) => Promise<TagLetterGroup[]>
      listTags: (query: TagListQuery) => Promise<TagListPage>
      listTagNames: (query: import('../shared/types').TagListQuery) => Promise<string[]>
      tagsShownOf: (query: import('../shared/types').TagListQuery, displays: string[]) => Promise<string[]>
      tagsWithNoPhotos: (names: string[]) => Promise<string[]>
      countTagPhotos: (names: string[], mode: 'any' | 'all') => Promise<number>
      countTagPhotosShared: (names: string[], mode: 'any' | 'all') => Promise<{ count: number; shared: boolean }>
      onTagScanProgress: (callback: (progress: TagScanProgress) => void) => () => void
      getHealthPhotoIds: (query: HealthExportQuery) => Promise<string[]>
      getAuditPhotoIds: (tag: string, category?: AuditCategory) => Promise<string[]>
      getPhotoCards: (ids: string[]) => Promise<AlbumFitPhoto[]>
      setFineReason: (req: FineReasonRequest) => Promise<void>
      getFineSummary: () => Promise<FineReasonSummaryRow[]>
      getFineReasons: (checkId: string, keys: string[]) => Promise<Record<string, string>>
      saveFineReasonsCsv: () => Promise<string | null>
      getCorrectionCount: () => Promise<{ fixes: number; gone: number }>
      saveCorrectionsCsv: () => Promise<string | null>
      getDuplicateGroups: (q: DuplicateQuery) => Promise<DuplicatePage>
      getDuplicateStats: () => Promise<DuplicateStats>
      getPixelSizes: (ids: string[]) => Promise<Record<string, import('../shared/duplicateSizes').PixelSize>>
      getLocationHintStats: () => Promise<LocationHintStats>
      getMissingTagStats: () => Promise<MissingTagStats>
      setPublicOk: (tag: string, ok: boolean) => Promise<void>
      getPublicOk: () => Promise<{ name: string; display: string }[]>
      getAcceptedWords: () => Promise<import('../shared/types').AcceptedWord[]>   // #515
      forgetAcceptedWord: (key: string) => Promise<number>
      setPublicOkAlbum: (id: string, ok: boolean) => Promise<void>   // #601
      getPublicOkAlbums: () => Promise<{ id: string; title: string }[]>
      confirmPlaceTag: (place: string, tag: string | null) => Promise<void>
      getPlaceTags: () => Promise<{ place: string; name: string; tag: string }[]>
      openBatchEditor: (ids: string[], part: number) => Promise<{ parts: number; count: number }>
      lookUpAlbum: (id: string) => Promise<import('../shared/types').AlbumLookup>
      getAlbumSummary: () => Promise<AlbumSummary>
      freshVideoThumb: (id: string, url: string) => Promise<void>
      listKept: () => Promise<import('../shared/types').KeptPerson[]>
      keepPerson: (p: { nsid: string; username?: string; realname?: string; avatarUrl?: string }) => Promise<import('../shared/types').KeptResult>
      refreshKept: (nsid: string) => Promise<import('../shared/types').KeptResult>
      stopKeeping: (nsid: string) => Promise<void>
      onKeptProgress: (cb: (p: import('../shared/types').KeptProgress) => void) => () => void
      getAlbumMediaCounts: (albumId: string) => Promise<{ photos: number; videos: number; located: number }>
      listAlbumItems: (query: AlbumListQuery) => Promise<AlbumListPage>
      getAlbumPhotoIds: (query: AlbumExportQuery) => Promise<string[]>
      setAlbumStatus: (req: AlbumSetRequest) => Promise<void>
      getAlbumFitStats: () => Promise<AlbumFitStats>
      getAlbumFitPhotos: (keys: string[]) => Promise<AlbumFitPhoto[]>
      getAlbumKinds: () => Promise<AlbumKindRow[]>
      getMapView: (query: MapViewQuery) => Promise<MapView>
      getMapCell: (query: MapCellQuery) => Promise<MapCellPage>
      getMapSpots: (filter: MapFilter) => Promise<{ spots: MapSpot[]; total: number; box: import('../shared/mapGeo').LonLatBox | null }>
      getMapAlbumFar: (albumId: string) => Promise<MapAlbumFar>
      getMapAlbums: (query: string) => Promise<MapAlbumHit[]>
      getMapCacheInfo: () => Promise<MapCacheInfo>
      clearMapCache: () => Promise<void>
      getMapTile: (z: number, x: number, y: number) => Promise<Uint8Array | null | 'dropped'>
      setAlbumKind: (req: AlbumKindRequest) => Promise<AlbumKindLeft>
      saveAlbumCsv: (query: AlbumExportQuery) => Promise<string | null>
      getBackupSummary: () => Promise<BackupSummary>
      listBackupPhotos: (query: BackupQuery) => Promise<HealthListPage>
      getBackupPhotos: (query: Omit<BackupQuery, 'offset' | 'limit'>) => Promise<{ id: string; title: string }[]>
      getAuditSummary: () => Promise<AuditSummary>
      getSeparateTags: () => Promise<string[]>
      getAuditOverview: () => Promise<AuditOverview>
      listAuditFindings: (query: AuditListQuery) => Promise<AuditListPage>
      setAuditStatus: (req: AuditSetRequest) => Promise<{ tag: string; display: string }[]>
      getAuditPlan: () => Promise<AuditPlanRow[]>
      getHealthPlan: () => Promise<HealthPlan>
      getPlanDone: () => Promise<PlanDone>
      clearPlanDone: () => Promise<PlanClearToken | null>
      undoPlanClear: (token: PlanClearToken) => Promise<void>
      setPlanItems: (req: PlanItemsRequest) => Promise<void>
      removePlanGroup: (report: PlanReport, condition: string) => Promise<void>
      getPlanPhotoIds: (report: PlanReport, condition: string) => Promise<string[]>
      copyPlan: () => Promise<boolean>
      savePlanCsv: () => Promise<string | null>
      hasMyAudits: () => Promise<boolean>
      openMyAudits: () => Promise<MyAuditsResult>
      saveAuditListCsv: (query: AuditExportQuery) => Promise<string | null>
      startAddTagOnPhotos: (tag: string | string[], photoIds: PhotoPick, shown: number) => Promise<TagEditStartReply>   // shown: the number on the button
      getNeighborTags: (photoId: string) => Promise<NeighborTags>
      notInLibrary: (photoIds: PhotoPick) => Promise<string[]>   // Clara C3
      countMatches: (search: PhotoSearchParams, filters: PickFilters, sort: string) => Promise<MatchCount>   // Select all (#622)
      makeMatchList: (search: PhotoSearchParams, filters: PickFilters, sort: string) => Promise<MatchList>
      getPickItems: (pick: PhotoPick) => Promise<PickItem[] | null>   // null: the list isn't known anymore
      startAddTag: (findingTag: string, category: 'missing' | 'placetag', photoIds: string[]) => Promise<TagEditStartReply>
      getOddCountStatus: (scope?: string) => Promise<OddCountStatus>   // a list: junk, twocaps, possessive or lookalike (3.39: each list counts on its own)
      startOddCount: () => Promise<void>   // makes sure counting is going (#704): it runs by itself after every library update
      oddCountSeen: (scope?: string) => Promise<void>
      stopOddCount: () => Promise<void>
      onSpellingChecked: (cb: () => void) => () => void
      onTagSpellingChecked: (cb: () => void) => () => void
      onChecksReady: (cb: () => void) => () => void
      getSpellLanguages: () => Promise<{ available: string[]; chosen: string[] }>
      onOddCountProgress: (cb: (s: { running: boolean }) => void) => () => void
      getHealthSummary: (album?: string) => Promise<HealthSummary>
      getHealthOverview: () => Promise<HealthOverview>
      getLibraryStats: () => Promise<LibraryStats>
      saveDashboardPdf: () => Promise<string | null>   // saves the Health Check dashboard as a PDF (the person picks where); null when cancelled
      exportLibrarySpreadsheets: (withLocation: boolean) => Promise<{ folder: string; files: number; photos: number } | null>   // five linked CSV files in a new dated folder (#354); null when cancelled
      listHealthPhotos: (query: HealthListQuery) => Promise<HealthListPage>
      setHealthStatus: (req: HealthSetRequest) => Promise<void>
      saveHealthCsv: (query: HealthExportQuery) => Promise<string | null>
      getDayView: (q: DayQuery) => Promise<DayView>
      getDayPhotos: (q: DayPhotosQuery) => Promise<DayPhoto[]>
      getDatePhotoIds: (q: DatePhotoIdsQuery) => Promise<{ id: string; title: string }[]>
      getTimelineMonths: (scope: PrivacyScope, extra?: DateExtra) => Promise<TimelineMonths>
      getTimelineDays: (year: number, month: number, scope: PrivacyScope, extra?: DateExtra) => Promise<TimelineDays>
      getCameraRoll: (q: CameraRollQuery) => Promise<CameraRollView>
      getTodaySummary: () => Promise<TodaySummary>
      hideOnThisDayCardToday: () => Promise<void>
      onOpenOnThisDay: (cb: () => void) => () => void
      fetchShareImage: (url: string) => Promise<string | null>
      saveShareImage: (dataUrl: string, defaultName: string) => Promise<string | null>
      copyShareImage: (dataUrl: string) => Promise<boolean>
      shareImage: (dataUrl: string, defaultName: string, x: number, y: number, text?: string) => Promise<boolean>
      getSettings: () => Promise<AppSettings>
      onSignInTakenBack: (cb: () => void) => () => void
      onSignInKeyMismatch: (cb: () => void) => () => void
      isAppOwner: () => Promise<boolean>
      checkSignIn: () => Promise<SignInChecks | null>
      getAppHealth: () => Promise<AppHealth | null>
      getKeyStatus: () => Promise<KeyStatus>
      useOwnKey: (key: string, secret: string) => Promise<KeyResult>
      forgetOwnKey: () => Promise<KeyResult>
      previewTagEdit: (from: string[], to: string[], oddTag?: string, oddCategory?: AuditCategory) => Promise<TagEditPreview>
      getTagEditStatus: () => Promise<TagEditProgress | null>
      startTagEdit: (from: string[], to: string[], onlyPhotoId?: string, oddTag?: string, oddCategory?: AuditCategory, shown?: number) => Promise<TagEditStartReply>
      startRemoveTheirTags: (by: string, photoId: string, tag: string) => Promise<TagEditStartReply>
      startTagEditOnPhotos: (from: string[], photoIds: PhotoPick, shown: number) => Promise<TagEditStartReply>
      previewTagEditOnPhotos: (from: string[], photoIds: PhotoPick) => Promise<TagEditPreview>
      getTagsOnPhotos: (photoIds: PhotoPick) => Promise<{ tag: string; photos: number }[]>
      getQueuedEdit: (id: number) => Promise<QueuedEdit | null>
      getRenameOffer: (tag: string) => Promise<RenameOffer>   // Edit on Flickr (#660)
      openRenamePage: (tag: string, to: string[]) => Promise<RenameReply>
      getPhotoTagsForEdit: (photoId: string) => Promise<PhotoTagsForEdit>
      savePhotoTags: (photoId: string, shown: string[], wanted: string[]) => Promise<TagEditStartReply>
      openTextEdit: (photoId: string) => Promise<TextEditOpen>
      saveTextEdit: (photoId: string, opened: PhotoText, change: TextChange, mayClear?: boolean) => Promise<TextSaveResult>
      undoTextEdit: (editId: number) => Promise<TextUndoResult>
      getLastTextEdit: (photoId: string) => Promise<TextLastEdit | null>
      getTagFlickrUrl: (tag: string) => Promise<string>
      getTagEditLeftovers: (runId: number) => Promise<Leftovers>
      clearTagLeftovers: (runId: number) => Promise<{ ok: true; runId: number } | { ok: false; message: string }>
      markTagEditSeen: (runId: number) => Promise<void>
      // One queue for every fix of titles and tags (#765, 3.44)
      getEditLine: () => Promise<import('../shared/editLine').EditLine | null>
      onEditLine: (cb: (l: import('../shared/editLine').EditLine) => void) => () => void
      pauseEdits: () => Promise<void>
      resumeEdits: (id: number | null) => Promise<import('../shared/editLine').LineReply>
      stopEdit: (id: number) => Promise<import('../shared/editLine').LineReply>
      finishEditHere: (id: number) => Promise<import('../shared/editLine').LineReply>
      undoEdit: (id: number) => Promise<import('../shared/editLine').LineReply>
      removeEdit: (id: number) => Promise<import('../shared/editLine').LineReply>
      takeBackEdit: (id: number) => Promise<import('../shared/editLine').LineReply>
      editsSeen: () => Promise<void>
      getTitlesInLine: () => Promise<import('../shared/editLine').TitlesInLine>
      undoTagEdit: (runId: number) => Promise<{ ok: true; runId: number; waits?: true } | { ok: false; message: string }>
      getChanges: (count: number, find: string, from?: number) => Promise<import('../shared/history').ChangesPage | null>
      anyChanges: () => Promise<boolean>
      undoChange: (kind: import('../shared/editLine').LineKind, ref: number, count: number) => Promise<import('../shared/editLine').LineReply>
      getLeftPhotos: (kind: import('../shared/editLine').LineKind, ref: number, back: boolean) => Promise<import('../shared/history').LeftPhotos>
      checkTagGroup: (category: string, picks: import('../shared/tagGroup').GroupPick[]) => Promise<import('../shared/tagGroup').GroupCheckReply>
      typeInTagGroup: (checkId: number, tag: string, typed: string) => Promise<import('../shared/tagGroup').GroupTypedReply>
      startTagGroup: (checkId: number, leaveOut: string[], tags: number, photos: number, adds: string[]) => Promise<import('../shared/types').TagEditStartReply>
      checkAllTitles: (q: import('../shared/types').HealthExportQuery) => Promise<import('../shared/titleBatch').TitlePreviewReply>
      checkTitles: (photoIds: string[]) => Promise<import('../shared/titleBatch').TitlePreviewReply>
      checkWord: (word: string, to: string, place?: boolean) => Promise<import('../shared/titleBatch').TitlePreviewReply>
      checkWordIn: (word: string, to: string, photoIds: string[], place?: boolean) => Promise<import('../shared/titleBatch').TitlePreviewReply>
      typeSpelling: (checkId: number, typed: string) => Promise<import('../shared/titleBatch').TypedReply>   // #755
      spellingKnown: (checkId: number) => Promise<boolean>
      spellingIsFine: (checkId: number) => Promise<string>
      newSpellingIsFine: (batchId: number) => Promise<boolean>
      startTitleFixes: (checkId: number, leaveOut: string[], count: number, to?: string) => Promise<import('../shared/titleBatch').TitleBatchReply>
      getTitleFixes: () => Promise<import('../shared/titleBatch').TitleBatchProgress | null>
      getTitlesLeft: (batchId: number) => Promise<import('../shared/titleBatch').TitleBatchLeft[]>
      onTitleFixes: (cb: (p: import('../shared/titleBatch').TitleBatchProgress) => void) => () => void
      onTagEditProgress: (cb: (p: TagEditProgress) => void) => () => void
      getEditingStatus: () => Promise<EditingStatus>
      startEditingSignIn: () => Promise<KeyResult>
      revokeEditing: () => Promise<KeyResult>
      flickrWebStatus: () => Promise<'yes' | 'no' | 'unknown'>
      flickrWebSignIn: () => Promise<boolean>
      flickrWebSignOut: () => Promise<boolean>
      onFlickrWebSignedOut: (cb: () => void) => () => void
      finishEditingSignIn: (code: string) => Promise<KeyResult>
      setSettings: (settings: Partial<AppSettings>) => Promise<void>
      resetSettings: () => Promise<AppSettings>
      resolveVideoUrl: (sourceUrl: string) => Promise<string>
      pickFolder: () => Promise<string | null>
      startBatch: (albumId: string, albumTitle: string, photoCount?: number, videoCount?: number, force?: boolean, mediaType?: 'photo' | 'video', privacyFilter?: string, track?: boolean, smartMode?: 'updated' | 'never-downloaded', zipMode?: boolean, videos?: VideosApart) => Promise<{ alreadyQueued: boolean }>
      startSelectedBatch: (photos: { id: string; title: string; seq?: number }[], displayTitle: string, track?: boolean, zipMode?: boolean, folderName?: string, videos?: VideosApart) => Promise<void>
      tryAgain: (id: string) => Promise<import('../shared/types').TryAgainReply>
      startPhotostreamBatch: (albumTitle: string, track?: boolean, smartMode?: 'updated' | 'never-downloaded', privacyFilter?: string, sort?: string, zipMode?: boolean, mediaType?: 'photo' | 'video', videos?: VideosApart) => Promise<void>
      cancelBatch: () => void
      skipBatch: () => void
      pauseBatch: () => void
      resumeBatch: () => void
      removeFromQueue: (id: string) => Promise<void>
      confirm: (message: string, detail?: string, confirmLabel?: string) => Promise<boolean>
      onBatchProgress: (cb: (progress: BatchProgress) => void) => () => void
      onBatchQueue: (cb: (queue: Pick<BatchProgress, 'queuedCount' | 'queuedAlbums'>) => void) => () => void
      openAbout: () => void
      onShowAbout: (cb: (data: { version: string }) => void) => () => void
      onOpenSettings: (cb: () => void) => () => void
      onOpenHistory: (cb: () => void) => () => void
      onMenuRefresh: (cb: () => void) => () => void
      onMenuFind: (cb: () => void) => () => void
      onMenuSignOut: (cb: () => void) => () => void
      onUpdateAvailable: (cb: (info: { version: string }) => void) => () => void
      getBatchLog: () => Promise<BatchLogEntry[]>
      getPhotoRecord: (photoId: string) => Promise<PhotoDownloadRecord | null>
      getPhotoRecordsBatch: (photoIds: string[]) => Promise<Record<string, PhotoDownloadRecord>>
      clearBatchHistory: () => Promise<void>
      searchPhotoRecords: (query: PhotoRecordQuery) => Promise<PhotoDownloadRecord[]>
      alreadyDownloaded: (scope: DownloadScope) => Promise<AlreadyDownloaded>
      videoSummary: () => Promise<VideoSummary | null>
      listVideos: (albumId?: string) => Promise<VideoDetailRow[]>
      videoAlbums: () => Promise<VideoAlbumRow[]>
      readVideoDetails: (all?: boolean) => Promise<{ started: boolean }>
      onVideoProgress: (cb: (p: VideoReadProgress) => void) => () => void
      saveVideoOriginals: (req: SaveOriginalsRequest) => Promise<{ count: number; error?: string }>
      onVideosSaved: (cb: () => void) => () => void
      onOpenVideoOriginals: (cb: () => void) => () => void
      saveWindow: {
        state: () => Promise<SaveWindowState | null>
        onUpdate: (cb: (s: SaveWindowState) => void) => () => void
        placePage: (r: { x: number; y: number; width: number; height: number }) => void
        skip: () => void
        stop: () => void
        showInFinder: () => void
        openList: () => void
        close: () => void
      }
      estimateDownload: (scope: DownloadScope, videoOriginals?: boolean) => Promise<DownloadEstimate>
      deletePhotoRecord: (photoId: string) => Promise<void>
      onRecordsChanged: (callback: () => void) => () => void
      deletePhotoRecords: (photoIds: string[]) => Promise<void>
      clearPhotoRecords: (beforeMs?: number, afterMs?: number) => Promise<void>
      discoverFindUser: (query: string) => Promise<DiscoverUser>
      discoverGetPublicPhotos: (nsid: string, page: number, sort?: string, search?: PhotoSearchParams) => Promise<PhotoPage>
      discoverGetUserAlbums: (nsid: string, page: number) => Promise<AlbumPage>
      discoverGetContacts: () => Promise<DiscoverContact[]>
      discoverFollowers: (see: FollowerSee, page: number) => Promise<FollowerPage>
      discoverFollowersMutual: () => Promise<FollowerPage>
      discoverUserTags: (nsid: string) => Promise<{ tag: string; count: number }[]>
      discoverGetMyGroups: () => Promise<DiscoverGroup[]>
      discoverGetGroupPhotos: (groupId: string, page: number) => Promise<PhotoPage>
      discoverGetAlbumPhotos: (ownerNsid: string, albumId: string, page: number) => Promise<PhotoPage>
      discoverGetCollectionTree: (nsid: string) => Promise<FlickrCollection[]>
      discoverGetInterestingness: (page: number) => Promise<PhotoPage>
      discoverDownloadPhoto: (photoId: string, title: string, downloadSize?: string, thumbnailUrl?: string, lastUpdate?: number, source?: string) => Promise<{ filePath: string | null; noDownload?: boolean }>
      startDiscoverUserBatch: (nsid: string, username: string, displayTitle: string, track?: boolean, smartMode?: 'updated' | 'never-downloaded') => Promise<void>
      startDiscoverGroupBatch: (groupId: string, groupName: string, displayTitle: string, track?: boolean, smartMode?: 'updated' | 'never-downloaded') => Promise<void>
      startDiscoverSelectedBatch: (photos: { id: string; title: string }[], displayTitle: string, folderParts: string[], track?: boolean) => Promise<void>
      getDiscoverRecordsBatch: (photoIds: string[]) => Promise<Record<string, DiscoverDownloadRecord>>
      searchDiscoverRecords: (query: PhotoRecordQuery) => Promise<DiscoverDownloadRecord[]>
      deleteDiscoverRecord: (photoId: string) => Promise<void>
      deleteDiscoverRecords: (photoIds: string[]) => Promise<void>
      clearDiscoverRecords: (beforeMs?: number, afterMs?: number) => Promise<void>
    }
  }
}

export {}
