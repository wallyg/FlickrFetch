import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useRememberScroll } from '../hooks/useRememberScroll'
import type { AuditCategory, HealthCondition, TagMode } from '../../shared/types'
import { CLEANUP_RULES } from '../../shared/cleanupRules'
import EmptyState from './EmptyState'
import { OPEN_RESTORE } from './DataBackupDialogs'
import Icon from '../ui/Icon'
import ClickNote from '../ui/ClickNote'
import AuditPanel from './AuditPanel'
import PlanBox from './PlanBox'
import MyAuditsLink, { useMyAudits } from './MyAuditsLink'
import HealthPanel from './HealthPanel'
import BackupPanel from './BackupPanel'
import AlbumsPanel from './AlbumsPanel'
import LibraryOverview from './LibraryOverview'
import type { PrivacyFilter } from './PhotoGridShared'
import { LibraryDataChip, ScanNotices, ScanProgressCard } from './TagScanParts'
import { showCheckNext } from './TuneChecks'
import { useTagScan } from '../hooks/useTagScan'
import { useCleanupRules } from '../hooks/useCleanupRules'
import { segGroup as segGroupBase, segBtn, selectedOn, quietBtn, primaryBtn as mainBtn, linkBtn } from '../ui/kit'

// The Cleanup tab: reports on the quality of your library. Overview is the front page; Tags finds likely tag
// problems; Photos finds photos with missing titles, descriptions, tags or locations. Each check can be On
// (needs attention), Optional or Off (Tune checks). All of it reads the local library list, and none of it
// changes Flickr or your files.

interface Props {
  onViewPhotos: (tags: string[], mode: TagMode) => void
  onDownload: (photos: { id: string; title: string }[], title: string, note: string) => void   // the usual download confirmation
  settingsKey: number          // goes up when Settings has been closed, so the checks are read again
  onOpenSettings: () => void   // opens Settings on its Health Check tab (Tune checks)
  onShowOnMap?: (lat: number, lon: number) => void   // opens the Map tab on a place (a suggested location, or a geotag that looks wrong)
  onOpenRange: (from: string, to: string, opts?: { privacy?: PrivacyFilter; media?: 'photo' | 'video' }) => void   // the dashboard: the Photostream on a date range, with a way back here
  onOpenAlbum: (id: string, title: string, items: number) => void   // the dashboard: one album
  onGoTab: (v: 'albums' | 'tags') => void                           // the dashboard: the Albums or Tags tab of My Flickr
  backupRequest?: { list: 'smaller' | 'videos'; nonce: number } | null   // a finished download asking for one Backup list
  tagCheckRequest?: { category: AuditCategory; nonce: number } | null   // another screen asking for one tag list (#617)
  albumRequest?: { id: string; nonce: number } | null   // an album's own page asking what's flagged in it (#819)
  backTo?: { label: string; focus?: boolean; onClick: (byKey: boolean) => void } | null   // a way back to that album, while you stay here
}

type View = 'overview' | 'tags' | 'photos' | 'albums' | 'backup'

export default function CleanupPanel({ onViewPhotos, onDownload, settingsKey, onOpenSettings, onShowOnMap, onOpenRange, onOpenAlbum, onGoTab, backupRequest, tagCheckRequest, albumRequest, backTo }: Props): React.JSX.Element {
  const scan = useTagScan()
  const rules = useCleanupRules(settingsKey)
  const [view, setView] = useState<View>(albumRequest ? 'photos' : 'overview')   // from an album's page, straight to Photos: Overview reads every report first (#819)
  // A report stays open once visited (just hidden), so it keeps its place: Summary or Lists, the chosen list, the scroll
  const [seen, setSeen] = useState({ tags: false, photos: !!albumRequest, albums: false, backup: false })
  const goTo = (v: View): void => { setView(v); if (v !== 'overview') setSeen(s => ({ ...s, [v]: true })) }
  useEffect(() => { if (tagCheckRequest) { setTagReq(tagCheckRequest); goTo('tags') } }, [tagCheckRequest?.nonce])
  useEffect(() => { if (albumRequest) goTo('photos') }, [albumRequest?.nonce])
  // One album's photos in May not fit or May be missing, from the line above Photos when that album is on (#819)
  const [fitReq, setFitReq] = useState<{ condition: 'misfit' | 'missing'; album: { id: string; title: string }; nonce: number } | null>(null)
  // The front page opens one list in a report: a counter makes each request new
  const [tagReq, setTagReq] = useState<{ category: AuditCategory; nonce: number } | null>(null)
  const [photoReq, setPhotoReq] = useState<{ condition: HealthCondition; year?: string; nonce: number } | null>(null)
  // A finished download asks for the Backup list of photos that came down smaller (#126)
  useEffect(() => { if (backupRequest) goTo('backup') }, [backupRequest?.nonce])   // eslint-disable-line react-hooks/exhaustive-deps
  // Slots in the toolbar where the report's own controls (Overview | Lists, PDF) are placed, so everything shares one row
  const [leftSlot, setLeftSlot] = useState<HTMLElement | null>(null)
  const [rightSlot, setRightSlot] = useState<HTMLElement | null>(null)
  // The tools line keeps to one row: when it doesn't fit, Tune checks and My audits turn to icons and the data chip shortens to "Library · …"
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  useRememberScroll(wrapRef, `${view}|${scan.scanning}`)   // Overview, Photos, Albums, Tags and Backup each keep their place, also after a scan
  // One line when it all fits; when it doesn't, the tools and Plan move down together as one group, so Plan is never on a line of its own (3.37 UAT:
  // a fixed second line wasted room on Overview). Names turn to icons only when the tools group alone is wider than the row: it measures the room the
  // names need, and goes back to names once the row is that wide again, so a moment's squeeze while the page opens can't leave it stuck on icons.
  const myAudits = useMyAudits()
  const rowRef = useRef<HTMLDivElement | null>(null)
  const [narrow, setNarrow] = useState(false)
  const narrowRef = useRef(false)
  const neededRef = useRef(0)
  const fit = (): void => {
    const row = rowRef.current, tools = toolbarRef.current
    if (!row || !tools) return
    const css = getComputedStyle(row)
    const w = row.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0)
    if (narrowRef.current) {
      if (w >= neededRef.current) { narrowRef.current = false; setNarrow(false) }
      return
    }
    const needed = tools.getBoundingClientRect().width   // the group never squeezes its buttons (flex: none), so this is the room the names need
    if (needed > w + 1) { neededRef.current = Math.ceil(needed); narrowRef.current = true; setNarrow(true) }
  }
  useLayoutEffect(fit)   // after every render too, since the button's words change without the window changing
  // A different view or library label needs a different width: measure again with the labels showing, rather than keep the old width (3.37 code review)
  useLayoutEffect(() => { if (narrowRef.current) { narrowRef.current = false; setNarrow(false) } }, [view, scan.status?.lastScanAt])
  useEffect(() => {
    const el = rowRef.current
    if (!el) return
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [scan.status !== null])

  // The way back stays whatever Health Check has to show. Opened by the keyboard, it starts there, as the link that was pressed is out of sight
  const backLink = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { if (backTo?.focus) backLink.current?.focus({ preventScroll: true }) }, [backTo])
  // A long name is cut short, so pointing at it shows it whole. On the words, not the button: arriving by the keyboard would cover the tabs with it
  const back = backTo && <div style={styles.back}><button ref={backLink} style={styles.backLink} onClick={e => backTo.onClick(e.detail === 0)}><span title={`Back to ${backTo.label}`}><Icon name="arrowLeft" /> Back to {backTo.label}</span></button></div>

  if (!scan.status) return <div style={styles.screen}>{back}<div style={styles.center}><span style={styles.muted}>Loading…</span></div></div>
  if (!scan.status.hasIndex) {
    return (
      <div style={styles.screen}>{back}<div style={styles.center}>
        <EmptyState
          title="Build your library list first"
          body={"Health Check looks through a list of your photos and tags that FlickrFetch keeps on this computer. It takes a few minutes the first time."}
        >
          <button style={styles.primaryBtn} onClick={() => void scan.startScan('full')}>Scan my photos</button>
          <button style={quietBtn} onClick={() => window.dispatchEvent(new Event(OPEN_RESTORE))} title="On a new Mac, bring back a backup of your FlickrFetch data">Restore from a backup…</button>
          {scan.scanError && <div style={styles.error}>{scan.scanError}</div>}
        </EmptyState>
      </div></div>
    )
  }

  // The (i) on the data chip: how Health Check works (the same for every tab), then one line on what this tab adds
  const info = [
    '# How Health Check works',
    '',
    'FlickrFetch keeps a snapshot of your photos, tags and albums on this computer. Health Check runs a set of audits against that snapshot, so results come quickly.',
    '',
    'Each audit can be Off, a Warning or an Issue (change them in Tune checks).',
    '',
    'Health Check never changes anything unless you choose to. Fix things with Edit in FlickrFetch… and Edit, or on Flickr, then press Update to refresh the snapshot.',
    '',
    view === 'tags' ? 'Tags: checked against your library list.'
      : view === 'photos' ? 'Photos: edit titles and descriptions and add tags to untagged photos here; add locations on Flickr, then press Update.'
      : view === 'albums' ? 'Albums: uses the album list the snapshot keeps. A Rebuild reads every album.'
      : view === 'backup' ? 'Backup: also uses FlickrFetch’s own download records.'
      : 'Overview: a one-page summary of all the reports.'
  ].join('\n')
  const refreshKey = (scan.status.checksAt ?? scan.status.lastScanAt ?? 0) + rules.version   // a changed check or a new scan means fresh numbers
  const offCount = CLEANUP_RULES.filter(r => rules.stateOf(r.id) === 'off').length
  const rebuild = (): void => void scan.startFullRescan()

  // While a scan runs the progress card is shown and the reports are only hidden, not removed, so each one
  // keeps its place (Summary or Lists, the chosen list, the scroll) for when the scan is over
  return (
    <div style={styles.screen}>
    {back}
    {scan.scanning && <ScanProgressCard progress={scan.progress} />}
    <div ref={wrapRef} style={{ ...styles.wrap, ...(scan.scanning ? { display: 'none' } : {}) }}>
      <div ref={rowRef} style={styles.toolbar}>
        <div style={styles.segGroup}>
          {([['overview', 'Overview'], ['photos', 'Photos'], ['albums', 'Albums'], ['tags', 'Tags'], ['backup', 'Backup']] as const).map(([v, label]) => (
            <button key={v} style={{ ...styles.seg, ...(view === v ? styles.segActive : {}) }} onClick={() => { setTagReq(null); setPhotoReq(null); goTo(v) }}>{label}</button>
          ))}
        </div>
        <span ref={setLeftSlot} style={styles.slot} />
        {/* Even with icons, a very narrow window may not fit the group on one line: then it wraps within itself, right-aligned, never off the edge (Clara, 3.37 UAT) */}
        <div ref={toolbarRef} className="ff-tools" style={narrow ? { ...styles.tools, ...styles.toolsNarrow } : styles.tools}>
        {myAudits && <MyAuditsLink narrow={narrow} />}
        <button style={quietBtn} onClick={onOpenSettings} aria-label="Tune checks" title="Tune checks: choose which checks are an Issue, a Warning or Off (opens Settings)"><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="switches" size={narrow ? 20 : 17} />{narrow ? '' : 'Tune checks'}</span></button>
        <ClickNote text={info} style={quietBtn} ariaLabel="How Health Check works" title="How Health Check works"><span style={{ display: 'inline-flex', alignItems: 'center' }}><Icon name="pulse" size={20} /></span></ClickNote>
        <LibraryDataChip status={scan.status} compact={narrow} onUpdate={() => void scan.startScan('refresh')} onRebuild={rebuild} />
        <span ref={setRightSlot} style={styles.slot} />
        <PlanBox active={view === 'tags' || view === 'photos' || view === 'albums'} refreshKey={refreshKey} onViewPhotos={onViewPhotos} />
        </div>
      </div>
      <ScanNotices status={scan.status} scanError={scan.scanError} onRebuild={rebuild} />
      {view === 'overview' && (
        <LibraryOverview
          refreshKey={refreshKey}
          offCount={offCount}
          onGoTags={() => { setTagReq(null); goTo('tags') }}
          onGoPhotos={() => { setPhotoReq(null); goTo('photos') }}
          onGoAlbums={() => goTo('albums')}
          onOpenPhotos={(condition, year) => { setPhotoReq({ condition, year, nonce: Date.now() }); goTo('photos') }}
          onTune={onOpenSettings}
          toolbarRight={rightSlot}
          go={{ range: onOpenRange, tab: onGoTab, album: onOpenAlbum, tagPhotos: tag => onViewPhotos([tag], 'any'), map: (lat, lon) => onShowOnMap?.(lat, lon) }}
        />
      )}
      {seen.tags && (
        <div style={view === 'tags' ? styles.pane : styles.paneHidden}>
          <AuditPanel refreshKey={refreshKey} onViewPhotos={onViewPhotos} toolbarLeft={view === 'tags' ? leftSlot : null} stateOf={rules.stateOf} openRequest={tagReq} />
        </div>
      )}
      {seen.photos && (
        <div style={view === 'photos' ? styles.pane : styles.paneHidden}>
          <HealthPanel refreshKey={refreshKey} onFullRescan={rebuild} toolbarLeft={view === 'photos' ? leftSlot : null} stateOf={rules.stateOf} onTurnOn={(id, state) => void rules.setState(id, state)} openRequest={photoReq} albumRequest={albumRequest} onUpdate={() => void scan.startScan('refresh')} onSeeFit={(condition, album, byKey) => { setFitReq({ condition, album, nonce: Date.now() }); goTo('albums'); if (byKey) backLink.current?.focus({ preventScroll: true }) }} needsRebuild={scan.status.hasIndex && !scan.status.hasCatalogV3} onShowOnMap={onShowOnMap} onTuneCheck={(id, part) => { showCheckNext(id, part); onOpenSettings() }} />
        </div>
      )}
      {seen.albums && (
        <div style={view === 'albums' ? styles.pane : styles.paneHidden}>
          <AlbumsPanel refreshKey={refreshKey} onOpenAlbum={onOpenAlbum} onFullRescan={rebuild} toolbarLeft={view === 'albums' ? leftSlot : null} stateOf={rules.stateOf} openRequest={fitReq} />
        </div>
      )}
      {seen.backup && (
        <div style={view === 'backup' ? styles.pane : styles.paneHidden}>
          <BackupPanel refreshKey={refreshKey} toolbarLeft={view === 'backup' ? leftSlot : null} onDownload={onDownload} openRequest={backupRequest} />
        </div>
      )}
    </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  screen: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: 'var(--ff-cream)', overflow: 'hidden' },
  wrap: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' },
  back: { padding: '8px 24px 0', minWidth: 0 },
  backLink: { ...linkBtn, fontSize: 13, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  center: { height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--ff-cream)' },
  pane: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 },
  paneHidden: { display: 'none' },
  toolbar: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px 12px', padding: '8px 24px 6px' },
  tools: { display: 'flex', alignItems: 'center', gap: 12, flex: 'none', marginLeft: 'auto' },   // moves to the next line as one group
  toolsNarrow: { flex: '0 1 auto', minWidth: 0, flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px 12px' },   // one gap property, so React never mixes gap and rowGap (3.39 console warning)
  slot: { display: 'inline-flex', alignItems: 'center' },
  muted: { color: 'var(--ff-text-secondary)', fontSize: '13px' },
  error: { color: 'var(--ff-error)', fontSize: '13px', maxWidth: '420px' },
  segGroup: { ...segGroupBase },
  seg: { ...segBtn, padding: '4px 12px' },
  segActive: { ...selectedOn },
  primaryBtn: { ...mainBtn },
}
