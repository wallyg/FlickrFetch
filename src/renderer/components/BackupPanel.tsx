import React, { useCallback, useEffect, useRef, useState } from 'react'
import { countOf } from '../../shared/counts'
import { useToTop } from '../hooks/useToTop'
import Icon from '../ui/Icon'
import { createPortal } from 'react-dom'
import type { BackupList, BackupSort, BackupSummary, HealthPhoto, VideoSummary } from '../../shared/types'
import VideoOriginalsList from './VideoOriginalsList'
import { dash, SectionSwitch } from './DashboardParts'
import { RailHead, RailRow, ListHead, SortBox } from './RuleRail'
import { onListCount } from '../ui/listCount'
import { quietBtn, primaryBtn, filterInput, doThisBtn, headingCard } from '../ui/kit'
import { asButton } from '../ui/a11y'
import BackToTop from '../ui/BackToTop'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { OPEN_BACKUP } from './DataBackupDialogs'

// The Backup report in Health Check: how much of your library has been downloaded, worked out from FlickrFetch's own download
// records and your library list. Nothing is asked of Flickr and nothing is changed.

interface Props {
  refreshKey: number
  toolbarLeft?: HTMLElement | null     // where the Summary | Lists switch goes
  onDownload: (photos: { id: string; title: string }[], title: string, note: string) => void   // opens the usual download confirmation
  openRequest?: { list: BackupList | 'videos'; nonce: number } | null   // 'videos': the save window's Go to Video originals (#453)   // someone asking for one list (a finished download that came down smaller)
}

const PAGE = 100
const NAMES: Record<BackupList, string> = { not: 'Not downloaded', new: 'New since last download', changed: 'Changed since download', smaller: 'Saved smaller than the original' }
const LISTS: BackupList[] = ['not', 'new', 'changed', 'smaller']
/** An empty list, said as good news in a box of its own, so it doesn't read as more of the description above it (3.26) */
export const EMPTY: Record<BackupList, string> = {
  not: 'Everything is downloaded.',
  new: 'Nothing new since your last download.',
  changed: 'No downloaded photo has changed on Flickr since.',
  smaller: 'Every downloaded photo came down at full size.',
}

const when = (ms: number | null): string => ms === null ? 'never' : new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })

export default function BackupPanel({ refreshKey, toolbarLeft, onDownload, openRequest }: Props): React.JSX.Element {
  const [summary, setSummary] = useState<BackupSummary | null>(null)
  const [section, setSection] = useState<'overview' | 'lists'>('overview')
  const [list, setList] = useState<BackupList | 'videos'>('not')   // 'videos' = Video originals (#424), a list of its own
  const [search, setSearch] = useState('')
  const typed = useDebouncedValue(search, search ? DEBOUNCE.typing : 0)   // typing waits a moment so every key does not search; clearing the box is at once
  const [sort, setSort] = useState<BackupSort>('uploaded')
  const [rows, setRows] = useState<HealthPhoto[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const requestRef = useRef(0)
  const filterRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(!!toolbarLeft && section === 'lists', filterRef)

  useEffect(() => {
    if (!openRequest) return
    setList(openRequest.list); setSearch(''); setSection('lists')
  }, [openRequest?.nonce])   // eslint-disable-line react-hooks/exhaustive-deps

  const [summaryFailed, setSummaryFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let stale = false
    setSummaryFailed(false)
    void window.flickrAPI.getBackupSummary().then(s => { if (!stale) setSummary(s) }).catch(() => { if (!stale) setSummaryFailed(true) })
    return () => { stale = true }
  }, [refreshKey, attempt])

  const listRef = useToTop([list, typed, sort].join('|'))
  const loadRows = useCallback(async (offset: number): Promise<void> => {
    if (list === 'videos') return
    const req = ++requestRef.current
    if (offset === 0) setLoading(true)
    const page = await window.flickrAPI.listBackupPhotos({ list, search: typed, sort, offset, limit: PAGE })
    if (req !== requestRef.current) return
    setRows(prev => (offset === 0 ? page.rows : [...prev, ...page.rows]))
    setTotal(page.total)
    setLoading(false)
  }, [list, typed, sort])

  // Back from Summary to the same list, nothing changed: what's loaded stays, and so does your place (#679, 3.39 code review)
  const listsFor = useRef<{ load: unknown; refreshKey: unknown } | null>(null)
  useEffect(() => {
    if (section !== 'lists') return
    if (listsFor.current?.load === loadRows && listsFor.current.refreshKey === refreshKey) return
    listsFor.current = { load: loadRows, refreshKey }
    void loadRows(0)
  }, [loadRows, refreshKey, section])

  const open = (l: BackupList | 'videos'): void => { setList(l); setSearch(''); setSection('lists') }
  const [videoSummary, setVideoSummary] = useState<VideoSummary | null>(null)
  useEffect(() => { void window.flickrAPI.videoSummary().then(setVideoSummary).catch(() => {}) }, [refreshKey, section])
  // The rail and card follow a read of the videos' details as it finishes (found on the 8 Dec dev walk: they stayed at 0)
  useEffect(() => window.flickrAPI.onVideoProgress(p => { if (p.phase === 'done') void window.flickrAPI.videoSummary().then(setVideoSummary).catch(() => {}) }), [])
  // An original saved in the save window: the rail and the Summary card count it (#453, dev check)
  useEffect(() => window.flickrAPI.onVideosSaved(() => { void window.flickrAPI.videoSummary().then(setVideoSummary).catch(() => {}) }), [])
  const videosRead = !!videoSummary && videoSummary.total > 0
  const videosLeft = videoSummary ? videoSummary.total - videoSummary.saved : 0
  const count = (l: BackupList): number => !summary ? 0 : l === 'not' ? summary.notDownloaded : l === 'new' ? summary.newSince : l === 'changed' ? summary.changed : summary.smaller
  const last = summary ? when(summary.lastDownloadAt) : ''

  const blurb: Record<BackupList, React.ReactNode> = {
    not: 'Photos and videos you have not downloaded with FlickrFetch.',
    new: summary?.lastDownloadAt
      ? `Uploaded to Flickr after your last download on ${last}, and not downloaded yet. Any download counts, even a single photo.`
      : 'You have not downloaded anything with FlickrFetch yet.',
    changed: `Downloaded, then changed on Flickr since (edited, retitled, retagged and so on), so your copy may be out of date.${summary && summary.unknownUpdate > 0 ? ` ${summary.unknownUpdate.toLocaleString()} older download${summary.unknownUpdate === 1 ? '' : 's'} did not record Flickr's update time, so they cannot be checked.` : ''}`,
    // Rewritten 8 Dec around three questions a friend would ask: what is this, why, what do I do
    smaller: <>
      <span style={styles.para}><strong>Photos that came down smaller than you asked for.</strong> You downloaded these at full size, but Flickr sent a smaller copy.</span>
      <span style={styles.para}><strong>Why:</strong> Flickr sends the full-size original of a friends, family or private photo only when you&apos;re signed in to flickr.com in FlickrFetch (Settings › General › Flickr access).</span>
      <span style={styles.para}><strong>What to do:</strong> sign in, then press Download these. Full-size copies go into a new folder, and you can delete the smaller ones when you&apos;re ready. Anything still on the list after that, Flickr won&apos;t send at full size.{summary && summary.sizeUnknown > 0 ? ` ${summary.sizeUnknown.toLocaleString()} earlier download${summary.sizeUnknown === 1 ? '' : 's'} didn\u2019t record their size, so they aren\u2019t counted.` : ''}</span>
    </>
  }

  const downloadList = async (): Promise<void> => {
    if (list === 'videos') return
    const photos = await window.flickrAPI.getBackupPhotos({ list, search, sort })
    if (photos.length === 0) return
    onDownload(photos, `Backup: ${NAMES[list]}`, `${NAMES[list]}${search ? ` (title contains "${search}")` : ''}`)
  }

  const switcher = <SectionSwitch section={section} onChange={setSection} />
  const fraction = summary && summary.library > 0 ? summary.downloaded / summary.library : 0

  return (
    <div style={styles.wrap}>
      {toolbarLeft ? createPortal(switcher, toolbarLeft) : <div style={dash.switchRow}>{switcher}</div>}

      {section === 'overview' && (
        <div style={dash.wrap}>
          <div style={{ ...dash.muted, margin: '0 0 8px' }}>This page is about your photo files. To back up FlickrFetch&rsquo;s own data (your marks, edit history and download record), use <button style={{ background: 'none', border: 'none', color: 'var(--ff-blue)', cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline', padding: 0 }} onClick={() => window.dispatchEvent(new Event(OPEN_BACKUP))}>Back up</button> in Settings &rsaquo; General.</div>
          <div style={dash.card}>
            <h3 style={dash.cardTitle}>How much of your library is downloaded? <span style={dash.hint}>(from FlickrFetch’s own records)</span></h3>
            {!summary ? <div style={dash.muted}>{summaryFailed ? <>Couldn't load this. <button style={{ background: 'none', border: 'none', color: 'var(--ff-blue)', cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline', padding: 0 }} onClick={() => setAttempt(n => n + 1)}>Try again</button></> : 'Counting…'}</div> : (
              <>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 24, fontWeight: 700, color: 'var(--ff-text)' }}>{summary.downloaded.toLocaleString()}</span>
                  <span style={dash.big}>of {summary.library === 1 ? '1 photo or video' : `${summary.library.toLocaleString()} photos and videos`} downloaded</span>
                </div>
                <div style={styles.track} aria-hidden="true"><div style={{ ...styles.fill, width: `${Math.max(fraction * 100, summary.downloaded > 0 ? 0.6 : 0)}%` }} /></div>
                <div style={{ ...dash.muted, marginTop: 6 }}>Last download: {last}</div>
              </>
            )}
          </div>
          {summary && (
            <div style={dash.grid}>
              {LISTS.map(l => (
                <div key={l} style={{ ...dash.card, cursor: 'pointer' }} {...asButton(() => open(l))} title="Open this list">
                  <div style={dash.big}>{NAMES[l]}</div>
                  <span style={dash.bigNum}>{count(l).toLocaleString()}</span>
                  <div style={{ ...dash.muted, marginTop: 4 }}>
                    {l === 'not' ? 'Never downloaded' : l === 'new' ? (summary.lastDownloadAt ? `Uploaded after ${last}` : 'Nothing downloaded yet') : l === 'smaller' ? `Flickr did not send the original${summary.sizeUnknown > 0 ? ` (${summary.sizeUnknown.toLocaleString()} earlier downloads have no recorded size)` : ''}` : `Edited on Flickr after you downloaded them${summary.unknownUpdate > 0 ? ` (${summary.unknownUpdate.toLocaleString()} cannot be checked)` : ''}`}
                  </div>
                </div>
              ))}
              <div style={{ ...dash.card, cursor: 'pointer' }} {...asButton(() => open('videos'))} title="Open this list">
                <div style={dash.big}>Video originals</div>
                <span style={dash.bigNum}>{videosRead ? videosLeft.toLocaleString() : '—'}</span>
                <div style={{ ...dash.muted, marginTop: 4 }}>
                  {videosRead ? `Still to save, of ${countOf(videoSummary.total, 'video')}` : 'The regular video download is a lesser copy. Open to see what each video loses'}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {/* The lists stay built while Summary shows, only hidden, so going back to Lists keeps your place and scroll (#679) */}
      <div style={section === 'overview' ? { display: 'none' } : { display: 'contents' }}>
        <div style={styles.body}>
          <div style={styles.railCol}>
            <div style={styles.rail}>
              <RailHead first>Backup</RailHead>
              {LISTS.map(l => <RailRow key={l} selected={list === l} dim={count(l) === 0} label={NAMES[l]} count={count(l)} onSelect={() => { setList(l); setSearch('') }} />)}
              <RailRow selected={list === 'videos'} dim={videosRead && videosLeft === 0} label="Video originals" count={videosLeft} pending={!videosRead} pendingTip="Not checked yet: open it and press Read video details" onSelect={() => { setList('videos'); setSearch('') }} />
              {list !== 'videos' && <>
                <RailHead>Filter</RailHead>
                <input ref={filterRef} style={filterInput} placeholder="Filter by title…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Filter by title" />
                <RailHead>This list</RailHead>
                <button style={{ ...primaryBtn, width: '100%' }} disabled={total === 0} onClick={() => void downloadList()} title={list === 'smaller' ? 'Opens the usual download confirmation. Full-size copies, where Flickr offers the original, go in a new folder; the smaller files stay where they are' : 'Opens the usual download confirmation'}>
                  Download these {total.toLocaleString()}
                </button>
              </>}
            </div>
          </div>
          {list === 'videos' ? <div style={styles.main}><VideoOriginalsList refreshKey={refreshKey} /></div> : <div style={styles.main}>
            <ListHead sort={<SortBox<BackupSort> value={sort} onChange={setSort} options={[
              { value: 'uploaded', label: 'Newest uploaded first' }, { value: 'uploadedOldest', label: 'Oldest uploaded first' },
              { value: 'taken', label: 'Newest taken first' }, { value: 'title', label: 'Title A to Z' }, { value: 'titleDesc', label: 'Title Z to A' }]} />} count={loading && rows.length === 0 ? '' : onListCount(total)}>{blurb[list]}</ListHead>
            <div ref={listRef} style={styles.list}>
              {loading && rows.length === 0 ? <div style={dash.muted}>Checking your library…</div>
                : rows.length === 0 ? (
                  <div style={styles.empty} role="status">
                    <Icon name="check" size={18} />
                    <span>{search ? `No photos with \u201c${search}\u201d in the title on this list.` : EMPTY[list]}</span>
                  </div>
                )
                : rows.map(p => (
                  <div key={p.photoId} style={styles.card}>
                    {p.thumbUrl ? <img src={p.thumbUrl} alt="" loading="lazy" style={styles.thumb} /> : <div style={styles.thumb} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={styles.l1}><span style={styles.title}>{p.title || '(no title)'}</span><span style={styles.pill}>{p.kind}</span></div>
                      <div style={dash.muted}>{p.dateTaken ? `Taken ${p.dateTaken.slice(0, 10)}` : 'No date taken'}</div>
                      <div style={styles.actions}>
                        <button style={styles.mainActionBtn} onClick={() => window.flickrAPI.openExternal(p.flickrUrl)}>Open on Flickr <Icon name="external" /></button>
                        <button style={quietBtn} onClick={() => onDownload([{ id: p.photoId, title: p.title }], `Backup: ${p.title || p.photoId}`, 'One photo')}>Download this one</button>
                      </div>
                    </div>
                  </div>
                ))}
              {rows.length < total && <button style={styles.moreBtn} onClick={() => void loadRows(rows.length)}>Show more ({(total - rows.length).toLocaleString()} left)</button>}
            </div>
            <BackToTop />
          </div>}
        </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  body: { flex: 1, minHeight: 0, display: 'flex', gap: 16, padding: '4px 24px 12px' },
  railCol: { width: 230, flexShrink: 0, alignSelf: 'flex-start', maxHeight: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 },
  rail: { flexShrink: 0, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 6 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 },
  card: { display: 'flex', gap: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 8, marginBottom: 8 },
  thumb: { width: 76, height: 76, borderRadius: 6, objectFit: 'cover', background: 'var(--ff-border)', flexShrink: 0 },
  l1: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { ...headingCard, overflowWrap: 'anywhere' },
  pill: { fontSize: 11, borderRadius: 8, padding: '0px 8px', background: 'var(--ff-warm)', color: 'var(--ff-text-secondary)' },
  actions: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  mainActionBtn: { ...doThisBtn },
  moreBtn: { ...quietBtn, width: '100%', marginBottom: 12 },
  track: { height: 10, borderRadius: 6, background: 'var(--ff-warm)', overflow: 'hidden', marginTop: 8 },
  fill: { height: 10, background: 'var(--ff-pink)' },
  para: { display: 'block', marginBottom: 4 },
  empty: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', marginTop: 8, borderRadius: 8, background: 'var(--ff-success-bg)', color: 'var(--ff-success-ink)', fontSize: 14, fontWeight: 700 }
}
