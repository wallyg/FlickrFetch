import React, { useCallback, useEffect, useState } from 'react'
import Icon from '../ui/Icon'
import { quietBtn, primaryBtn, linkBtn, segGroup, segBtn, selectedOn, headingCard } from '../ui/kit'
import type { VideoAlbumRow, VideoDetailRow, VideoPill, VideoReadProgress, VideoSummary } from '../../shared/types'
import { PILL_NAMES, PILL_ORDER_SHOWN, videoDetailLine, videoCountLine } from '../../shared/videoText'

// Health Check › Backup › Video originals (#424). Flickr keeps every video's original; the regular download (what apps and FlickrFetch normally
// get) is a re-made copy. Each video's tag says what that copy loses, worst first, and the albums with the most at-risk videos come first.
// Saving an original needs your own Download click on the video's Flickr page: Save on an album opens the save window for its videos (#453),
// filed in the album's folder as an album download would be.

const PILL_STYLE: Record<VideoPill, React.CSSProperties> = {
  broken: { color: 'var(--ff-error-ink)', background: 'var(--ff-error-bg)' },
  resolution: { color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)' },
  hdr: { color: 'var(--ff-navy)', background: 'var(--ff-info-bg)' },
  compressed: { color: 'var(--ff-text-secondary)', background: 'var(--ff-warm)' },
  original: { color: 'var(--ff-success-ink)', background: 'var(--ff-success-bg)' },
}

function Pill({ pill, count }: { pill: VideoPill; count?: number }): React.JSX.Element {
  return <span style={{ ...styles.pill, ...PILL_STYLE[pill] }}>{count !== undefined ? `${count.toLocaleString()} ${PILL_NAMES[pill].replace(/^\w/, c => c.toLowerCase())}` : PILL_NAMES[pill]}</span>
}

function VideoRow({ v }: { v: VideoDetailRow }): React.JSX.Element {
  return (
    <div style={styles.videoRow}>
      {v.thumbUrl ? <img src={v.thumbUrl} alt="" loading="lazy" style={styles.thumb} /> : <div style={styles.thumb} />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={styles.title}>{v.title || '(no title)'}</div>
        <div style={styles.muted}>{videoDetailLine(v)}</div>
      </div>
      {v.saved ? <span style={{ ...styles.pill, ...PILL_STYLE.original }}>Original saved</span> : v.checked ? <Pill pill={v.pill} /> : <span style={styles.muted}>Not checked yet</span>}
      <button style={styles.link} onClick={() => window.flickrAPI.openExternal(`https://www.flickr.com/photo.gne?id=${v.photoId}`)}>Open on Flickr <Icon name="external" /></button>
    </div>
  )
}

export default function VideoOriginalsList({ refreshKey }: { refreshKey: number }): React.JSX.Element {
  const [summary, setSummary] = useState<VideoSummary | null>(null)
  const [view, setView] = useState<'albums' | 'all'>('albums')
  const [albums, setAlbums] = useState<VideoAlbumRow[]>([])
  const [videos, setVideos] = useState<VideoDetailRow[]>([])
  const [open, setOpen] = useState<string | null>(null)        // the album shown open
  const [openRows, setOpenRows] = useState<VideoDetailRow[]>([])
  const [progress, setProgress] = useState<VideoReadProgress | null>(null)
  const [shown, setShown] = useState(100)

  const load = useCallback(async (): Promise<void> => {
    const [s, a, v] = await Promise.all([window.flickrAPI.videoSummary(), window.flickrAPI.videoAlbums(), window.flickrAPI.listVideos()])
    setSummary(s); setAlbums(a); setVideos(v)
  }, [])
  useEffect(() => { void load().catch(() => {}) }, [load, refreshKey])
  useEffect(() => window.flickrAPI.onVideoProgress(p => { setProgress(p); if (p.phase === 'done' || p.phase === 'failed') void load().catch(() => {}) }), [load])
  // An original saved in the save window: the counts and tags follow (#453)
  useEffect(() => window.flickrAPI.onVideosSaved(() => { void load().catch(() => {}) }), [load])
  // Download records cleared or changed elsewhere (History, a photo's page): the saved counts follow, a second after the last change, so a
  // long photo download doesn't re-read the list for every photo (3.28 UAT: it kept showing originals as saved after a clear)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    const off = window.flickrAPI.onRecordsChanged(() => { if (t) clearTimeout(t); t = setTimeout(() => { void load().catch(() => {}) }, 1000) })
    return () => { off(); if (t) clearTimeout(t) }
  }, [load])
  const [saveNote, setSaveNote] = useState<string | null>(null)
  const saveAlbum = (a: VideoAlbumRow): void => {
    setSaveNote(null)
    void window.flickrAPI.saveVideoOriginals({ kind: 'album', albumId: a.albumId, albumTitle: a.title, skipSaved: true })
      .then(r => { if (r.error) setSaveNote(`Couldn\u2019t open the save window. ${r.error}`); else if (r.count === 0) setSaveNote(`Every video in ${a.title || 'this album'} already has its original saved.`) })
      .catch(() => {})
  }
  useEffect(() => {
    if (!open) return
    void window.flickrAPI.listVideos(open).then(setOpenRows).catch(() => setOpenRows([]))
  }, [open, summary])

  const reading = progress !== null && (progress.phase === 'listing' || progress.phase === 'checking')
  const read = (): void => { void window.flickrAPI.readVideoDetails(!!summary && summary.total > 0) }

  return (
    <div style={styles.wrap}>
      <p style={styles.blurb}>
        Flickr keeps your original of every video. The regular download is a re-made copy, and the label next to each video says what that copy loses.
        To save originals, press an album&apos;s Save button below, or download an album or a selection and choose Videos: Save originals.
      </p>

      {summary?.fixCheck?.fixed && (
        <p style={styles.fixed} role="status">Good news: Flickr&apos;s app download gave a video&apos;s original on {new Date(summary.fixCheck.checkedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}. Press Check again to see which videos now come down in full.</p>
      )}

      <div style={styles.bar}>
        <span style={styles.barText}>{summary && summary.total > 0 ? videoCountLine(summary) : 'FlickrFetch hasn’t read your videos’ details yet.'}{summary?.fixCheck && !summary.fixCheck.fixed ? <span style={styles.fixLine}>Checked daily for Flickr sending originals to apps again: not yet ({new Date(summary.fixCheck.checkedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})</span> : null}</span>
        <button style={summary && summary.total > 0 ? quietBtn : primaryBtn} disabled={reading} onClick={read}>
          {reading ? (progress!.phase === 'listing' ? 'Reading your videos…' : `Checking ${progress!.done.toLocaleString()} of ${progress!.total.toLocaleString()}…`) : summary && summary.total > 0 ? 'Check again' : 'Read video details'}
        </button>
      </div>
      {progress?.phase === 'failed' && <p style={styles.problem} role="status">Couldn&apos;t read your videos: {progress.message}</p>}
      {saveNote && <p style={saveNote.startsWith('Couldn') ? styles.problem : styles.muted} role="status">{saveNote}</p>}

      {summary && summary.total > 0 && (
        <>
          <div style={styles.legend}>
            <span style={styles.muted}>Labels, worst first:</span>
            {PILL_ORDER_SHOWN.map(p => <Pill key={p} pill={p} />)}
          </div>
          <div style={segGroup} role="radiogroup" aria-label="Show videos">
            <button style={{ ...segBtn, ...(view === 'albums' ? selectedOn : {}) }} role="radio" aria-checked={view === 'albums'} onClick={() => setView('albums')}>By album</button>
            <button style={{ ...segBtn, ...(view === 'all' ? selectedOn : {}) }} role="radio" aria-checked={view === 'all'} onClick={() => setView('all')}>All videos</button>
          </div>

          {view === 'albums' ? (
            <div style={styles.list}>
              {albums.map(a => (
                <div key={a.albumId} style={styles.card}>
                  <div style={styles.albumLine}>
                    <button style={styles.albumHead} aria-expanded={open === a.albumId} onClick={() => setOpen(open === a.albumId ? null : a.albumId)}>
                      <Icon name={open === a.albumId ? 'chevronDown' : 'chevronRight'} />
                      <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                        <span style={styles.title}>{a.title || '(untitled album)'}</span>
                        <span style={styles.muted}>{` · ${a.videos.toLocaleString()} video${a.videos === 1 ? '' : 's'}${a.saved > 0 ? ` · ${a.saved.toLocaleString()} saved` : ''}`}</span>
                      </span>
                      <span style={styles.pills}>{PILL_ORDER_SHOWN.filter(p => a.byPill[p] > 0).map(p => <Pill key={p} pill={p} count={a.byPill[p]} />)}</span>
                    </button>
                    {a.videos - a.saved > 0 && (
                      <button style={{ ...primaryBtn, whiteSpace: 'nowrap', marginRight: 12 }} title="Opens each video's Flickr page in turn. Click Download on each, and FlickrFetch saves the original in this album's folder." onClick={() => saveAlbum(a)}>
                        {a.videos - a.saved === 1 ? 'Save this 1' : `Save these ${(a.videos - a.saved).toLocaleString()}`}
                      </button>
                    )}
                  </div>
                  {open === a.albumId && <div style={styles.inner}>{openRows.map(v => <VideoRow key={v.photoId} v={v} />)}</div>}
                </div>
              ))}
              {albums.length === 0 && <p style={styles.muted}>None of your videos are in an album.</p>}
            </div>
          ) : (
            <div style={styles.list}>
              {videos.slice(0, shown).map(v => <VideoRow key={v.photoId} v={v} />)}
              {videos.length > shown && <button style={{ ...quietBtn, width: '100%' }} onClick={() => setShown(n => n + 100)}>Show more ({(videos.length - shown).toLocaleString()} left)</button>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0, overflowY: 'auto', paddingRight: 4 },
  blurb: { margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--ff-text-secondary)' },
  fixed: { margin: 0, padding: '8px 12px', borderRadius: 8, background: 'var(--ff-success-bg)', color: 'var(--ff-success-ink)', fontSize: 13, fontWeight: 700 },
  fixLine: { display: 'block', fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 2 },
  bar: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: '8px 12px' },
  barText: { flex: 1, minWidth: 0, fontSize: 13, color: 'var(--ff-text)' },
  problem: { margin: 0, fontSize: 12, color: 'var(--ff-error-ink)' },
  legend: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12 },
  list: { display: 'flex', flexDirection: 'column', gap: 8 },
  card: { background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8 },
  albumLine: { display: 'flex', alignItems: 'center', gap: 8 },
  albumHead: { all: 'unset', boxSizing: 'border-box', flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer' },
  inner: { display: 'flex', flexDirection: 'column', gap: 6, padding: '0 12px 12px 32px' },
  pills: { display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' },
  pill: { fontSize: 11, fontWeight: 700, borderRadius: 8, padding: '2px 8px', whiteSpace: 'nowrap' },
  videoRow: { display: 'flex', alignItems: 'center', gap: 12, padding: '6px 8px', background: 'var(--ff-cream)', borderRadius: 6 },
  thumb: { width: 48, height: 48, borderRadius: 4, objectFit: 'cover', background: 'var(--ff-border)', flexShrink: 0 },
  title: { ...headingCard, fontSize: 13, overflowWrap: 'anywhere' },
  muted: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  link: { ...linkBtn, fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' },
}
