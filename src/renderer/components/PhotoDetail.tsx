import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { primaryBtn, putAsideBtn, smallBtn, doThisSmallBtn, headingCard } from '../ui/kit'
import Icon from '../ui/Icon'
import type { FlickrPhoto, PhotoSize, PhotoInfo, DownloadSize, CameraExif } from '../../shared/types'
import { descriptionToPlainText } from '../../shared/description'
import { buildAttribution, canCopyAttribution, LICENSE_MAP } from '../../shared/licenses'
import DescriptionView from './DescriptionView'
import MoreMenu from '../ui/MoreMenu'
import TagMenu from './TagMenu'
import { useTagPeek } from './useTagPeek'
import { joinViewers, type ViewerSeat } from '../ui/viewerStack'
import { hasKeptSymbol, listNames } from '../../shared/tags'
import EditTagCard, { type EditTagStart } from './EditTagCard'
import EditTextCard from './EditTextCard'
import TextUndoLine from './TextUndoLine'
import { markOf, textNews, useTextNews } from '../ui/textBus'
import { changedWhen } from '../../shared/textEdit'

const PANEL_WIDTH_KEY = 'flickrfetch:detail-panel-width'
const PANEL_MIN = 240
const PANEL_MAX = 480
const PANEL_DEFAULT = 300

function loadPanelWidth(): number {
  try {
    const v = localStorage.getItem(PANEL_WIDTH_KEY)
    if (v) { const n = parseInt(v, 10); if (n >= PANEL_MIN && n <= PANEL_MAX) return n }
  } catch (_) {}
  return PANEL_DEFAULT
}

type DownloadState = 'idle' | 'downloading' | 'done' | 'error'

const licenseName = (license: string): string => (LICENSE_MAP[license] ?? LICENSE_MAP['0']).name

const LICENSE_ICONS: Record<string, string[]> = {
  '1':  ['CC', 'BY', 'NC', 'SA'],
  '2':  ['CC', 'BY', 'NC'],
  '3':  ['CC', 'BY', 'NC', 'ND'],
  '4':  ['CC', 'BY'],
  '5':  ['CC', 'BY', 'SA'],
  '6':  ['CC', 'BY', 'ND'],
  '9':  ['CC', '0'],
  '11': ['CC', 'BY'],
  '12': ['CC', 'BY', 'SA'],
  '13': ['CC', 'BY', 'ND'],
  '14': ['CC', 'BY', 'NC'],
  '15': ['CC', 'BY', 'NC', 'SA'],
  '16': ['CC', 'BY', 'NC', 'ND'],
}

function CcBadge({ label }: { label: string }): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" style={{ display: 'inline-block', verticalAlign: 'middle', flexShrink: 0 }}>
      <circle cx="8" cy="8" r="7" stroke="var(--ff-text-secondary)" strokeWidth="1.5" fill="none" />
      <text x="8" y="11" textAnchor="middle" fontSize={label.length > 2 ? '5' : '6.5'} fontFamily="sans-serif" fontWeight="bold" fill="var(--ff-text-secondary)">{label}</text>
    </svg>
  )
}

const DOWNLOAD_SIZE_OPTIONS: { value: DownloadSize; label: string; flickrLabels: string[] }[] = [
  { value: 'original', label: 'Original',    flickrLabels: ['Original'] },
  { value: 'xlarge',   label: 'Extra large', flickrLabels: ['Large 2048', 'Large 1600'] },
  { value: 'large',    label: 'Large',       flickrLabels: ['Large'] },
  { value: 'medium',   label: 'Medium',      flickrLabels: ['Medium 800', 'Medium 640', 'Medium'] },
  { value: 'small',    label: 'Small',       flickrLabels: ['Small 320', 'Small'] },
  { value: 'square',   label: 'Square',      flickrLabels: ['Large square', 'Square'] },
]

function getSizeOptionLabel(opt: typeof DOWNLOAD_SIZE_OPTIONS[number], sizes: PhotoSize[]): string {
  const photoSizes = sizes.filter(s => s.media === 'photo')
  for (const lbl of opt.flickrLabels) {
    const found = photoSizes.find(s => s.label === lbl)
    if (found) return `${opt.label} (${found.width} × ${found.height})`
  }
  return opt.label
}

function formatDate(dateTaken: string | null): string {
  if (!dateTaken) return ''
  const d = new Date(dateTaken.replace(' ', 'T'))
  if (isNaN(d.getTime())) return ''
  const date = d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${date} at ${time}`
}

function formatUnixDate(unixStr: string | undefined): string {
  if (!unixStr) return ''
  const d = new Date(parseInt(unixStr, 10) * 1000)
  if (isNaN(d.getTime())) return ''
  const date = d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${date} at ${time}`
}

function formatUnixDateSec(unixSec: number): string {
  const d = new Date(unixSec * 1000)
  if (isNaN(d.getTime())) return ''
  const date = d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${date} at ${time}`
}

function formatDownloadDateTime(ms: number): string {
  const d = new Date(ms)
  const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${date} at ${time}`
}

function getPrivacyBadge(photo: FlickrPhoto): { label: string; bg: string; color: string } {
  if (photo.ispublic === 1) return { label: 'Public', bg: 'var(--ff-success-bg)', color: 'var(--ff-success)' }
  if (photo.ispublic === undefined) return { label: 'Unknown', bg: 'var(--ff-grey-100)', color: 'var(--ff-text-secondary)' }
  if (photo.isfriend === 1 && photo.isfamily === 1) return { label: 'Friends & Family', bg: '#fff3e0', color: '#e67e22' }
  if (photo.isfriend === 1) return { label: 'Friends', bg: '#e8f4fd', color: '#2980b9' }
  if (photo.isfamily === 1) return { label: 'Family', bg: '#f0e8fd', color: '#8e44ad' }
  return { label: 'Private', bg: 'var(--ff-error-bg)', color: 'var(--ff-error)' }
}

function CopyButton({ text }: { text: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const handleCopy = (): void => {
    navigator.clipboard.writeText(text)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })
      .catch(() => {})
  }
  return (
    <button style={styles.copyBtn} onClick={handleCopy} title="Copy to clipboard">
      {copied ? (
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.18" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="13 4 6 11 3 8" />
        </svg>
      ) : (
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.18" strokeLinecap="round" strokeLinejoin="round">
          <rect x="5" y="5" width="9" height="9" rx="1"/>
          <path d="M10 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h1"/>
        </svg>
      )}
    </button>
  )
}

// One Copy button with a choice of what to copy (the photo, its link, attribution, all the details). Text copies at once; a photo is fetched
// from Flickr first, so it says "Copying…" until it is ready to paste, then "Copied" for a moment, or what went wrong.
export interface CopyChoice { key: string; label: string; title: string; getText?: () => string; copy?: () => Promise<'copied' | 'smaller' | 'none' | 'failed' | 'superseded' | 'busy'> }
function CopyMenu({ items, resetKey }: { items: CopyChoice[]; resetKey: string }): React.JSX.Element {
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null)
  const run = useRef(0)
  useEffect(() => { run.current++; setNote(null) }, [resetKey])   // a new photo clears the note, and a copy still running for the old one stays quiet
  const show = (n: number, text: string, ok: boolean, clearAfter?: number): void => {
    if (n !== run.current) return
    setNote({ text, ok })
    if (clearAfter) setTimeout(() => { if (n === run.current) setNote(null) }, clearAfter)
  }
  const choose = (it: CopyChoice): void => {
    const n = ++run.current
    if (it.copy) {
      show(n, 'Copying…', true)
      void it.copy().then(r => r === 'superseded' ? undefined : r === 'copied' ? show(n, 'Copied', true, 1500)
        : r === 'smaller' ? show(n, 'Copied at a smaller size: Flickr held back the original. For full size, sign in to flickr.com in Settings', true, 8000)
        : show(n, r === 'none' ? 'Flickr doesn\'t offer that size' : r === 'busy' ? 'Flickr is busy. Try again in a minute' : 'Couldn\'t copy the photo', false, 6000))
      return
    }
    navigator.clipboard.writeText(it.getText?.() ?? '').then(() => show(n, 'Copied', true, 1500)).catch(() => show(n, 'Couldn\'t copy that', false, 4000))
  }
  return (
    <>
      <MoreMenu small label="Copy" items={items.map(it => ({ key: it.key, label: it.label, title: it.title, onClick: () => choose(it) }))} />
      {note && <span role="status" style={{ fontSize: 12, color: note.ok ? 'var(--ff-text-secondary)' : 'var(--ff-error-ink)', alignSelf: 'center' }}>{note.text === 'Copied' && <Icon name="check" />} {note.text}</span>}
    </>
  )
}

interface PhotoDetailProps {
  photo: FlickrPhoto
  index: number
  total: number
  hasMore: boolean
  canGoPrev: boolean
  canGoNext: boolean
  onPrev: () => void
  onNext: () => void
  onClose: () => void
  sourceName: string
  discoverMode?: boolean
  // When given, each tag is a button that calls this (My Flickr only; Discover shows plain tags)
  onTagClick?: (tag: string) => void
}

// A tag on one of your own photos: the name still shows the photos with that tag; a small arrow beside it (shown when the tag is pointed at or has focus), or a
// right-click, opens the tag menu (#310).
function ViewerTag({ tag, photo, onTagClick, onEdit }: { tag: string; photo: { id: string; tags: string[] }; onTagClick: (tag: string) => void; onEdit: (start: EditTagStart) => void }): React.JSX.Element {
  const [hover, setHover] = useState(false)
  const [signal, setSignal] = useState(0)
  const { show: showInViewer, peekNode } = useTagPeek()
  // A tag with a symbol Flickr keeps (a garbled "Yaxcabã¡") cannot be found by Flickr's search, so its photos open from the library list instead
  const showTag = (): void => { if (hasKeptSymbol(tag)) showInViewer([listNames(tag)], 'any', `Tag ${tag}`, () => onTagClick(tag)); else onTagClick(tag) }
  return (
    <span style={styles.tagCell} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onContextMenu={e => { e.preventDefault(); setSignal(n => n + 1) }}>
      <button style={styles.tagButton} title={`Show photos tagged "${tag}"`} onClick={showTag}>{tag}</button>
      {peekNode}
      <TagMenu where="viewer" tag={tag} photo={photo} faded={!hover} openSignal={signal} onShow={() => onTagClick(tag)} onEdit={onEdit} />
    </span>
  )
}

export default function PhotoDetail({
  photo, index, total, hasMore, canGoPrev, canGoNext, onPrev, onNext, onClose, sourceName, discoverMode = false, onTagClick
}: PhotoDetailProps): React.JSX.Element {
  const [sizes, setSizes] = useState<PhotoSize[]>([])
  const [info, setInfo] = useState<PhotoInfo | null>(null)
  const [editCard, setEditCard] = useState<EditTagStart | null>(null)   // the Edit tag card, opened from a tag's menu (#310)
  const [exif, setExif] = useState<CameraExif | null>(null)
  const [previewUrl, setPreviewUrl] = useState(photo.thumbnailUrl)
  const [loadingDetail, setLoadingDetail] = useState(true)
  const [downloadSize, setDownloadSize] = useState<DownloadSize>('original')
  const [downloadState, setDownloadState] = useState<DownloadState>('idle')
  const [downloadProgress, setDownloadProgress] = useState(0)
  const [savedPath, setSavedPath] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [trackDownload, setTrackDownload] = useState(true)
  const [lastDownloadedAt, setLastDownloadedAt] = useState<number | null>(null)
  const [showScrollFade, setShowScrollFade] = useState(false)
  const [panelWidth, setPanelWidth] = useState(loadPanelWidth)
  const [videoPlaying, setVideoPlaying] = useState(false)
  const [videoStreamUrl, setVideoStreamUrl] = useState<string | null>(null)
  const [videoResolving, setVideoResolving] = useState(false)
  const [videoError, setVideoError] = useState<string | null>(null)
  const scrollAreaRef = useRef<HTMLDivElement>(null)
  const dragStartX = useRef<number | null>(null)
  const dragStartWidth = useRef<number>(PANEL_DEFAULT)
  const shownId = useRef(photo.id)   // the photo on screen now: a download that finishes for a photo you have moved off must not mark this one
  shownId.current = photo.id
  // Title and description (#337): the title as Flickr has it once the photo's details are read, and the card that edits both, for your own photos
  const title = info && info.id === photo.id ? info.title || 'Untitled' : photo.title
  const [editText, setEditText] = useState<'title' | 'description' | null>(null)   // the field the card opens on
  const [changedAt, setChangedAt] = useState<{ id: string; at: number } | null>(null)   // when this photo was last changed here and can still be undone
  const readLastEdit = useCallback((id: string): void => {
    void window.flickrAPI.getLastTextEdit(id).then(last => {
      if (shownId.current !== id) return
      setChangedAt(last ? { id, at: last.at } : null)
      const mark = markOf(id)
      if (last && (!mark || (mark.editId === null && !mark.note))) textNews({ photoId: id, mark: { editId: last.editId, sure: last.sure, note: '' } })
    }).catch(() => undefined)
  }, [])
  useEffect(() => { setEditText(null); setChangedAt(null); if (!discoverMode) readLastEdit(photo.id) }, [photo.id, discoverMode])
  useTextNews(n => {
    if (n.photoId !== shownId.current) return
    const text = n.text
    if (text) setInfo(i => (i && i.id === n.photoId ? { ...i, title: text.title, description: text.description } : i))
    if (n.mark) readLastEdit(n.photoId)   // after an Undo, an earlier change to this photo is the one that can be undone next
  })

  const handleDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    dragStartX.current = e.clientX
    dragStartWidth.current = panelWidth
    let latestWidth = panelWidth

    const onMove = (ev: MouseEvent): void => {
      if (dragStartX.current === null) return
      const delta = dragStartX.current - ev.clientX
      latestWidth = Math.min(PANEL_MAX, Math.max(PANEL_MIN, dragStartWidth.current + delta))
      setPanelWidth(latestWidth)
    }
    const onUp = (): void => {
      dragStartX.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      try { localStorage.setItem(PANEL_WIDTH_KEY, String(latestWidth)) } catch (_) {}
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [panelWidth])

  const checkScrollFade = useCallback(() => {
    const el = scrollAreaRef.current
    if (!el) return
    setShowScrollFade(el.scrollHeight > el.clientHeight + 4 && el.scrollTop + el.clientHeight < el.scrollHeight - 4)
  }, [])

  // Init downloadSize from settings once on mount (session-sticky: persists while navigating)
  useEffect(() => {
    window.flickrAPI.getSettings()
      .then(s => { setDownloadSize(s.downloadSize) })
      .catch(() => {})
  }, [])

  // When the Edit tag card closes, read this photo's tags again, so a change made from a tag's menu shows here
  const closeEditCard = (): void => {
    setEditCard(null)
    const id = photo.id
    void window.flickrAPI.getPhotoDetail(id).then(r => { if (shownId.current === id) setInfo(r.info) }).catch(() => undefined)
  }

  // Fetch sizes + info when photo changes
  useEffect(() => {
    let cancelled = false
    setLoadingDetail(true)
    setSizes([])
    setInfo(null)
    setExif(null)
    setPreviewUrl(photo.thumbnailUrl)
    setVideoPlaying(false)
    setVideoStreamUrl(null)
    setVideoResolving(false)
    setVideoError(null)
    setDownloadState('idle')
    setSavedPath(null)
    setDownloadError(null)
    setLastDownloadedAt(null)

    window.flickrAPI.getPhotoRecord(photo.id)
      .then(rec => { if (!cancelled) setLastDownloadedAt(rec ? rec.lastDownloadedAt : null) })
      .catch(() => {})

    window.flickrAPI.getPhotoDetail(photo.id)
      .then(({ sizes: s, info: i, exif: e }) => {
        if (cancelled) return
        setSizes(s)
        setInfo(i)
        setExif(e)
        const preview =
          s.find(sz => sz.label === 'Large') ||
          s.find(sz => sz.label === 'Medium 800') ||
          s.find(sz => sz.label === 'Medium 640') ||
          s.filter(sz => sz.media === 'photo')[0]
        if (preview) setPreviewUrl(preview.source)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDetail(false)
      })
    return () => { cancelled = true }
  }, [photo.id, checkScrollFade])

  // Subscribe to download progress
  useEffect(() => {
    const unsub = window.flickrAPI.onDownloadProgress(p => setDownloadProgress(p))
    return unsub
  }, [])

  // Keyboard navigation (←/→/Esc handled here so they work without mouse focus). With viewers stacked, only the top one answers; it marks the
  // key as taken, so a viewer underneath that hears the same press after the top one has closed leaves it alone too.
  const seat = useRef<ViewerSeat | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => { const mine = joinViewers(() => (rootRef.current?.getClientRects().length ?? 0) > 0); seat.current = mine; return () => mine.leave() }, [])
  const handleKey = useCallback((e: KeyboardEvent): void => {
    if (e.defaultPrevented || (seat.current && !seat.current.isTop())) return
    const tag = (document.activeElement as HTMLElement)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Escape') e.preventDefault()
    if (e.key === 'ArrowLeft' && canGoPrev) onPrev()
    if (e.key === 'ArrowRight' && canGoNext) onNext()
    if (e.key === 'Escape') onClose()
  }, [canGoPrev, canGoNext, onPrev, onNext, onClose])

  // Re-check scroll fade after content loads (double RAF ensures DOM is fully painted)
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(checkScrollFade))
    return () => cancelAnimationFrame(id)
  }, [loadingDetail, info, exif, checkScrollFade])

  useEffect(() => {
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [handleKey])

  const handleDownload = async (): Promise<void> => {
    setDownloadState('downloading')
    setDownloadProgress(0)
    setDownloadError(null)
    setSavedPath(null)
    const forId = photo.id
    try {
      const { filePath } = discoverMode
        ? await window.flickrAPI.discoverDownloadPhoto(photo.id, title, downloadSize, photo.thumbnailUrl, photo.lastUpdate ?? 0, sourceName)
        : await window.flickrAPI.downloadPhoto(photo.id, title, downloadSize, trackDownload, photo.thumbnailUrl, photo.lastUpdate ?? 0)
      if (forId !== shownId.current) return
      if (filePath) {
        setSavedPath(filePath)
        setDownloadState('done')
        if (trackDownload) setLastDownloadedAt(Date.now())
      } else {
        setDownloadState('idle')
      }
    } catch (err) {
      if (forId !== shownId.current) return
      const raw = err instanceof Error ? err.message : 'Couldn\'t download this photo.'
      const cleaned = raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      if (cleaned.toLowerCase().includes('cancel') || cleaned.toLowerCase().includes('abort')) {
        setDownloadState('idle')
        setDownloadProgress(0)
      } else {
        setDownloadError(cleaned)
        setDownloadState('error')
      }
    }
  }

  const handleResetRecord = async (): Promise<void> => {
    await window.flickrAPI.deletePhotoRecord(photo.id)
    setLastDownloadedAt(null)
  }

  // Right-click on the big photo: the same menu as a photo tile in a grid (UAT, 6 Dec). Your own photos only, as on the tiles: the menu's
  // Flickr link is built from your own account
  const photoMenu = discoverMode ? undefined : (e: React.MouseEvent): void => { e.preventDefault(); window.flickrAPI.showPhotoMenu(photo.id, photo.media) }

  // Someone else's photo too: signed in, you can see their friends and family photos, so the badge reads Flickr's flags (#505)
  const privacyBadge = getPrivacyBadge(photo)
  const originalSize = sizes.find(s => s.label === 'Original') ?? sizes.filter(s => s.media === 'photo').at(-1)

  // Link to the photo's Flickr page (photo.gne redirects to the right page when the owner's name isn't known yet)
  const photoUrl = info?.ownerPathAlias
    ? `https://www.flickr.com/photos/${info.ownerPathAlias}/${info.id}`
    : `https://www.flickr.com/photo.gne?id=${photo.id}`

  const buildMetadataText = (): string => {
    if (!info) return ''
    const lines: string[] = [`Title: ${title || 'Untitled'}`]
    const desc = descriptionToPlainText(info.description)
    if (desc) {
      if (desc.includes('\n')) lines.push(`Description:\n${desc}\n`)
      else lines.push(`Description: ${desc}`)
    }
    if (info.tags.length > 0) lines.push(`Tags: ${info.tags.join(', ')}`)
    if (photo.dateTaken) lines.push(`Date taken: ${formatDate(photo.dateTaken)}`)
    if (photo.datePosted) lines.push(`Date uploaded: ${formatUnixDate(photo.datePosted)}`)
    if (photo.lastUpdate != null && photo.lastUpdate > 0) lines.push(`Date updated: ${formatUnixDateSec(photo.lastUpdate)}`)
    if (info.locationName) lines.push(`Location: ${info.locationName}`)
    if (info.latitude != null && info.longitude != null) lines.push(`Coordinates: ${info.latitude}, ${info.longitude}`)
    if (exif) {
      if (exif.camera) lines.push(`Camera: ${exif.camera}`)
      if (exif.lens) lines.push(`Lens: ${exif.lens}`)
      if (exif.aperture) lines.push(`Aperture: ${exif.aperture}`)
      if (exif.shutterSpeed) lines.push(`Shutter: ${exif.shutterSpeed}`)
      if (exif.iso) lines.push(`ISO: ${exif.iso}`)
      if (exif.focalLength) lines.push(`Focal length: ${exif.focalLength}`)
    }
    if (originalSize) lines.push(`Resolution: ${originalSize.width} × ${originalSize.height}`)
    lines.push(`License: ${licenseName(info.license)}`)
    if (info.ownerName) lines.push(`Owner: ${info.ownerName}`)
    lines.push(`Privacy: ${privacyBadge.label}`)
    lines.push(`Photo URL: ${photoUrl}`)
    lines.push(`Photo ID: ${info.id}`)
    return lines.join('\n')
  }

  // Find the best video source URL from sizes — widen filter to check label too,
  // since Flickr sometimes tags video sizes with media:'photo'
  const bestVideoSource = useMemo(() => {
    if (photo.media !== 'video') return null
    const pref = ['1080p', '720p', 'Video original', '360p']
    const vids = sizes.filter(s =>
      s.media === 'video' && s.label !== 'Video player'
    ).slice()
    vids.sort((a, b) => {
      const ai = pref.indexOf(a.label), bi = pref.indexOf(b.label)
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
    })
    return vids[0]?.source ?? null
  }, [sizes, photo.media])

  const handleVideoPlay = useCallback(async () => {
    if (!bestVideoSource || videoResolving) return
    setVideoResolving(true)
    setVideoError(null)
    try {
      const url = await window.flickrAPI.resolveVideoUrl(bestVideoSource)
      setVideoStreamUrl(url)
      setVideoPlaying(true)
    } catch {
      setVideoError('Couldn\'t load the video.')
    } finally {
      setVideoResolving(false)
    }
  }, [bestVideoSource, videoResolving])

  return (
    <div ref={rootRef} style={styles.container}>
      <style>{`@keyframes ff-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } } @keyframes ff-pop { 0% { transform: scale(0.5); opacity: 0 } 65% { transform: scale(1.2) } 100% { transform: scale(1); opacity: 1 } }`}</style>
      {/* Left: dark image panel */}
      <div style={styles.imagePanel}>
        <button style={styles.backBtnOverlay} onClick={onClose}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '4px', flexShrink: 0 }}><path d="M7.5 1.5L3 6l4.5 4.5"/></svg>
          {sourceName}
        </button>

        {videoPlaying && videoStreamUrl ? (
          <video
            key={photo.id}
            src={videoStreamUrl}
            controls
            autoPlay
            style={styles.videoPlayer}
            onContextMenu={photoMenu}
            onError={() => { setVideoPlaying(false); setVideoError('Couldn\'t play the video.') }}
          />
        ) : (
          <>
            <img key={photo.id} src={previewUrl} alt={title} style={styles.photo} onContextMenu={photoMenu} />
            {photo.media === 'video' && (
              <div
                style={{ ...styles.videoPlayOverlay, cursor: videoResolving ? 'wait' : 'pointer', pointerEvents: 'auto' }}
                onClick={handleVideoPlay}
                title={videoResolving ? 'Loading…' : 'Play video'}
              >
                <div style={styles.videoPlayIcon}>
                  {videoResolving ? (
                    <div data-motion="keep" style={{ width: '20px', height: '20px', border: '2px solid color-mix(in srgb, var(--ff-white) 25%, transparent)', borderTopColor: 'var(--ff-glass)', borderRadius: '50%', animation: 'ff-spin 0.75s linear infinite' }} />
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 18 18" fill="white">
                      <polygon points="4,2 16,9 4,16" />
                    </svg>
                  )}
                </div>
                {videoError && (
                  <p style={styles.videoErrorText}>{videoError}</p>
                )}
              </div>
            )}
          </>
        )}

        {canGoPrev && (
          <button style={{ ...styles.navArrow, left: '12px' }} onClick={onPrev} title="Previous (←)">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M8.5 1.5L4 6.5l4.5 5"/></svg>
          </button>
        )}
        {canGoNext && (
          <button style={{ ...styles.navArrow, right: '12px' }} onClick={onNext} title="Next (→)">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 1.5L9 6.5l-4.5 5"/></svg>
          </button>
        )}

        <div style={styles.counter}>
          Photo {index + 1} of {total}{hasMore ? '+' : ''}
        </div>
      </div>

      {/* Drag handle */}
      <div style={styles.dragHandle} onMouseDown={handleDragStart}>
        <div style={styles.dragGrip}>
          {[0,1,2,3,4,5].map(i => <div key={i} style={styles.dragDot} />)}
        </div>
      </div>

      {/* Right: info + download panel */}
      <div style={{ ...styles.infoPanel, width: `${panelWidth}px` }}>
        <div ref={scrollAreaRef} style={styles.scrollArea} onScroll={checkScrollFade}>
          <div style={styles.titleRow}>
            <h2 style={{ ...styles.photoTitle, flex: 1 }}>{title || 'Untitled'}</h2>
            <CopyButton text={title || ''} />
            {!discoverMode && <button style={doThisSmallBtn} title="Edit this photo's title and description on Flickr" onClick={() => setEditText('title')}>Edit</button>}
          </div>
          {!discoverMode && <div style={{ marginBottom: 8 }}><TextUndoLine photoId={photo.id} label={changedAt?.id === photo.id ? `Changed in FlickrFetch ${changedWhen(changedAt.at)}` : 'Saved to Flickr'} /></div>}

          <div style={styles.metaRow}>
            <span style={{ ...styles.badge, backgroundColor: privacyBadge.bg, color: privacyBadge.color }}>
              {privacyBadge.label}
            </span>
          </div>

          <div style={styles.actionRow}>
            <button style={styles.actionBtn} title="Open this photo's page on Flickr" onClick={() => window.flickrAPI.openExternal(photoUrl)}>Open on Flickr <Icon name="external" /></button>
            {info && (
              <CopyMenu resetKey={photo.id} items={[
                // Someone else's photo offers the picture only when Flickr gives an Original, which it does only when the owner allows downloads
                ...(photo.media !== 'video' && (!discoverMode || sizes.some(s => s.label === 'Original')) ? [
                  { key: 'photo', label: 'Photo (for messages)', title: 'Copy the picture at about 2048 pixels, to paste into Messages, Mail or Notes', copy: () => window.flickrAPI.copyPhotoImage(photo.id, 'messages') },
                  { key: 'original', label: 'Photo (original)', title: 'Copy the picture at full size. A big photo takes a few seconds', copy: () => window.flickrAPI.copyPhotoImage(photo.id, 'original') }
                ] : []),
                { key: 'link', label: 'Flickr link', title: 'Copy the link to this photo on Flickr', getText: () => photoUrl },
                ...(canCopyAttribution(info.license) ? [{ key: 'attribution', label: 'Attribution', title: 'Copy a credit line for this Creative Commons photo', getText: () => buildAttribution(info.license, title, info.ownerName, photoUrl) }] : []),
                { key: 'metadata', label: 'All details', title: 'Copy every field shown here as plain text', getText: buildMetadataText }
              ]} />
            )}
          </div>

          {!loadingDetail && originalSize && (
            <div style={{ marginBottom: '4px' }}>
              <p style={{ ...styles.fieldLabel, marginBottom: '2px' }}>Photo resolution</p>
              <p style={styles.metaDim}>{originalSize.width} × {originalSize.height}</p>
            </div>
          )}

          {(photo.dateTaken || photo.datePosted || photo.lastUpdate) && (
            <div style={styles.section}>
              <p style={styles.fieldLabel}>Dates</p>
              {photo.dateTaken && (
                <div style={styles.dateRow}>
                  <span style={styles.dateLabel}>Taken</span>
                  <span style={styles.fieldValue}>{formatDate(photo.dateTaken)}</span>
                </div>
              )}
              {photo.datePosted && (
                <div style={styles.dateRow}>
                  <span style={styles.dateLabel}>Uploaded</span>
                  <span style={styles.fieldValue}>{formatUnixDate(photo.datePosted)}</span>
                </div>
              )}
              {photo.lastUpdate != null && photo.lastUpdate > 0 && (
                <div style={styles.dateRow}>
                  <span style={styles.dateLabel}>Updated</span>
                  <span style={styles.fieldValue}>{formatUnixDateSec(photo.lastUpdate)}</span>
                </div>
              )}
            </div>
          )}

          {info && (
            <div style={styles.section}>
              <p style={styles.fieldLabel}>Location</p>
              {info.latitude != null && info.longitude != null ? (
                <>
                  {info.locationName && (
                    <p style={{ ...styles.fieldValue, marginBottom: '4px' }}>{info.locationName}</p>
                  )}
                  <div style={styles.fieldRow}>
                    <span style={{ ...styles.fieldValue, fontSize: '11px', color: 'var(--ff-text-secondary)', flex: 1 }}>
                      {info.latitude.toFixed(5)}°, {info.longitude.toFixed(5)}°
                    </span>
                    <CopyButton text={`${info.latitude}, ${info.longitude}`} />
                  </div>
                </>
              ) : (
                <p style={styles.noGeoText}>No location</p>
              )}
            </div>
          )}

          {info && (
            <div style={styles.section}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: '6px' }}>
                <p style={{ ...styles.fieldLabel, margin: 0, flex: 1 }}>Description</p>
                {info.description && <CopyButton text={descriptionToPlainText(info.description)} />}
                {!discoverMode && <button style={{ ...doThisSmallBtn, marginLeft: 8 }} aria-label="Edit description" title="Edit this photo's description and title on Flickr" onClick={() => setEditText('description')}>Edit</button>}
              </div>
              {info.description
                ? <DescriptionView html={info.description} style={{ ...styles.fieldValue, margin: 0 }} />
                : <p style={{ ...styles.fieldValue, margin: 0, color: 'var(--ff-text-secondary)' }}>No description</p>
              }
            </div>
          )}

          {info && (
            <div style={styles.section}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: '6px' }}>
                <p style={{ ...styles.fieldLabel, margin: 0, flex: 1 }}>Tags</p>
                {info.tags.length > 0 && <CopyButton text={info.tags.join(', ')} />}
              </div>
              {info.tags.length > 0
                ? <div style={styles.tagWrap}>{info.tags.map(tag => onTagClick
                    ? <ViewerTag key={tag} tag={tag} photo={{ id: photo.id, tags: info.tags }} onTagClick={onTagClick} onEdit={setEditCard} />
                    : <span key={tag} style={styles.tag}>{tag}</span>
                  )}</div>
                : <p style={{ ...styles.fieldValue, margin: 0, color: 'var(--ff-text-secondary)' }}>No tags</p>
              }
            </div>
          )}

          {exif && (exif.camera || exif.lens || exif.aperture || exif.shutterSpeed || exif.iso || exif.focalLength) && (
            <div style={styles.section}>
              <p style={styles.fieldLabel}>Camera</p>
              {exif.camera && <p style={{ ...styles.fieldValue, marginBottom: '6px' }}>{exif.camera}</p>}
              {exif.lens && <p style={{ ...styles.fieldValue, fontSize: '12px', color: 'var(--ff-text-secondary)', marginBottom: '6px' }}>{exif.lens}</p>}
              <div style={styles.exifGrid}>
                {exif.aperture && <><span style={styles.exifLabel}>Aperture</span><span style={styles.exifVal}>{exif.aperture}</span></>}
                {exif.shutterSpeed && <><span style={styles.exifLabel}>Shutter</span><span style={styles.exifVal}>{exif.shutterSpeed}</span></>}
                {exif.iso && <><span style={styles.exifLabel}>ISO</span><span style={styles.exifVal}>{exif.iso}</span></>}
                {exif.focalLength && <><span style={styles.exifLabel}>Focal length</span><span style={styles.exifVal}>{exif.focalLength}</span></>}
              </div>
            </div>
          )}

          {info && (
            <div style={styles.section}>
              <p style={styles.fieldLabel}>License</p>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' as const }}>
                {LICENSE_ICONS[info.license]?.map(label => <CcBadge key={label} label={label} />)}
                <span style={{ ...styles.fieldValue, marginLeft: LICENSE_ICONS[info.license] ? '2px' : 0 }}>
                  {licenseName(info.license)}
                </span>
              </div>
            </div>
          )}

          {info?.ownerPathAlias && (
            <div style={styles.section}>
              <p style={styles.fieldLabel}>Photo URL</p>
              <div style={styles.fieldRow}>
                <span style={{ ...styles.fieldValue, fontSize: '11px', flex: 1, wordBreak: 'break-all' as const }}>
                  flickr.com/photos/{info.ownerPathAlias}/{info.id}
                </span>
                <CopyButton text={`https://www.flickr.com/photos/${info.ownerPathAlias}/${info.id}`} />
              </div>
            </div>
          )}

          {info?.id && (
            <div style={styles.section}>
              <p style={styles.fieldLabel}>Photo ID</p>
              <div style={styles.fieldRow}>
                <span style={{ ...styles.fieldValue, flex: 1 }}>{info.id}</span>
                <CopyButton text={info.id} />
              </div>
            </div>
          )}
        </div>

        {showScrollFade && (
          <div style={styles.scrollFade}>
            <span style={styles.scrollChevron}><Icon name="chevronDown" /></span>
          </div>
        )}

        {/* Download area — fixed at bottom of panel */}
        <div style={styles.downloadArea}>
          {photo.media !== 'video' && (
            <select
              value={downloadSize}
              onChange={e => setDownloadSize(e.target.value as DownloadSize)}
              style={styles.sizeSelect}
              disabled={downloadState === 'downloading'}
            >
              {DOWNLOAD_SIZE_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {loadingDetail ? opt.label : getSizeOptionLabel(opt, sizes)}
                </option>
              ))}
            </select>
          )}

          {downloadState === 'idle' && (
            <label style={styles.trackLabel}>
              <input
                type="checkbox"
                checked={trackDownload}
                onChange={e => setTrackDownload(e.target.checked)}
                style={{ marginRight: 4, cursor: 'pointer' }}
              />
              Track this download
            </label>
          )}

          {downloadState === 'idle' && (
            <button style={styles.downloadBtn} onClick={handleDownload}>Download</button>
          )}

          {lastDownloadedAt != null && downloadState === 'idle' && (
            <div style={{ marginTop: '8px' }}>
              {photo.lastUpdate != null && photo.lastUpdate > 0 && photo.lastUpdate * 1000 > lastDownloadedAt && (
                <div style={styles.stalenessWarning}>
                  <span style={styles.stalenessIcon}><Icon name="warning" /></span>
                  <span>Updated on Flickr since your last download</span>
                </div>
              )}
              <p style={styles.lastDownloaded}>Last downloaded</p>
              <div style={styles.lastDownloadedRow}>
                <p style={styles.lastDownloadedDate}>{formatDownloadDateTime(lastDownloadedAt)}</p>
                {/* #481: "Reset" read as undo or download again; this says what it does, like the album menu's Clear download records */}
                <button style={styles.resetRecordBtn} onClick={handleResetRecord} title="Forget that this photo was downloaded. Your file on your Mac isn\u2019t touched.">
                  Clear download record
                </button>
              </div>
            </div>
          )}

          {downloadState === 'downloading' && (
            <div>
              <div style={styles.progressTrack}>
                <div style={{ ...styles.progressFill, width: `${downloadProgress}%` }} />
              </div>
              <div style={styles.progressRow}>
                <span style={styles.progressLabel}>{downloadProgress}%</span>
                <button style={styles.cancelBtn} onClick={() => window.flickrAPI.cancelDownload()}>Cancel</button>
              </div>
            </div>
          )}

          {downloadState === 'done' && savedPath && (
            <div>
              <p style={{ ...styles.successText, animation: 'ff-pop 0.2s ease-out' }}><Icon name="check" /> {savedPath.split('/').pop()}</p>
              <div style={styles.successBtns}>
                <button style={styles.finderBtn} onClick={() => window.flickrAPI.showInFinder(savedPath)}>
                  Show in Finder
                </button>
                <button style={styles.againBtn} onClick={() => setDownloadState('idle')}>
                  Download again
                </button>
              </div>
            </div>
          )}

          {downloadState === 'error' && (
            <div>
              <p style={styles.errorText}><Icon name="warning" />️ {downloadError}</p>
              <button style={{ ...styles.downloadBtn, marginTop: '8px' }} onClick={() => setDownloadState('idle')}>
                Try again
              </button>
            </div>
          )}
        </div>
      </div>
      {editCard && <EditTagCard initialFrom={editCard.from} initialTo={editCard.to} startDeleting={editCard.deleting} onlyPhoto={editCard.photo} onClose={closeEditCard} />}
      {editText && <EditTextCard target={{ photoId: photo.id, title, thumbUrl: photo.thumbnailUrl, dateTaken: photo.dateTaken }} focus={editText} offerTitle={editText === 'title'} onClose={() => setEditText(null)} />}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    height: '100%',
    overflow: 'hidden',
  },
  imagePanel: {
    flex: 1,
    minWidth: 0,
    backgroundColor: 'var(--ff-stage)',
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    padding: '16px',
  },
  photo: {
    maxWidth: '100%',
    maxHeight: '100%',
    objectFit: 'contain',
    display: 'block',
  },
  videoPlayer: {
    maxWidth: '100%',
    maxHeight: '100%',
    display: 'block',
    outline: 'none',
  },
  videoErrorText: {
    position: 'absolute' as const,
    bottom: '20px',
    left: 0,
    right: 0,
    textAlign: 'center' as const,
    color: 'var(--ff-error-ink)',
    fontSize: '12px',
    margin: 0,
    pointerEvents: 'none' as const,
  },
  navArrow: {
    position: 'absolute',
    top: '50%',
    transform: 'translateY(-50%)',
    backgroundColor: 'var(--ff-scrim)',
    border: 'none',
    color: 'var(--ff-white)',
    borderRadius: '50%',
    width: '38px',
    height: '38px',
    fontSize: '24px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    lineHeight: '1',
    zIndex: 1,
  },
  counter: {
    position: 'absolute',
    bottom: '12px',
    left: '12px',
    backgroundColor: 'var(--ff-scrim)',
    color: 'var(--ff-text-muted)',
    fontSize: '11px',
    padding: '2px 8px',
    borderRadius: '8px',
    userSelect: 'none',
  },
  dragHandle: {
    width: '14px',
    flexShrink: 0,
    cursor: 'col-resize',
    backgroundColor: 'transparent',
    borderLeft: '1px solid var(--ff-border)',
    position: 'relative',
    zIndex: 1,
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingTop: '72px',
  },
  infoPanel: {
    flexShrink: 0,
    backgroundColor: 'var(--ff-cream)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  backBtnOverlay: {
    position: 'absolute' as const,
    top: '14px',
    left: '14px',
    backgroundColor: 'var(--ff-scrim)',
    border: 'none',
    color: 'var(--ff-white)',
    borderRadius: '50px',
    fontSize: '13px',
    padding: '6px 12px',
    cursor: 'pointer',
    zIndex: 2,
    display: 'flex',
    alignItems: 'center',
  },
  scrollArea: {
    flex: 1,
    overflowY: 'auto',
    padding: '16px',
  },
  titleRow: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    marginBottom: '8px',
  },
  photoTitle: { ...headingCard, lineHeight: 1.3 },
  dateRow: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '8px',
    marginBottom: '4px',
  },
  dateLabel: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    fontWeight: '400',
    width: '64px',   // fits "Uploaded" with room to spare (3.31 UAT: it ran into its date at 42)
    flexShrink: 0,
  },
  metaRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '6px',
    flexWrap: 'wrap' as const,
  },
  metaDate: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
  },
  badge: {
    fontSize: '11px',
    fontWeight: '400',
    padding: '2px 6px',
    borderRadius: '50px',
  },
  metaDim: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    margin: '0 0 4px',
  },
  section: {
    marginTop: '16px',
    paddingTop: '16px',
    borderTop: '1px solid var(--ff-border)',
  },
  fieldLabel: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.06em',
    margin: '0 0 4px',
    fontWeight: '700',
  },
  fieldValue: {
    fontSize: '13px',
    color: 'var(--ff-text)',
    margin: 0,
    lineHeight: 1.5,
    userSelect: 'text' as const,
    wordBreak: 'break-word' as const,
  },
  fieldRow: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
  },
  tagWrap: {
    display: 'flex',
    flexWrap: 'wrap' as const,
    gap: '4px',
    marginTop: '4px',
  },
  tag: {
    fontSize: '11px',
    padding: '2px 8px',
    borderRadius: '50px',
    backgroundColor: 'var(--ff-grey-100)',
    color: 'var(--ff-text-secondary)',
    userSelect: 'text' as const,
  },
  tagCell: { display: 'inline-flex', alignItems: 'center', gap: '0px' },
  tagButton: {
    fontSize: '11px',
    padding: '2px 8px',
    borderRadius: '50px',
    backgroundColor: 'var(--ff-grey-100)',
    color: 'var(--ff-text-secondary)',
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  actionRow: {
    display: 'flex',
    flexWrap: 'wrap' as const,
    gap: '6px',
    margin: '8px 0 12px',
  },
  actionBtn: { ...smallBtn },
  copyBtn: {
    background: 'none',
    border: '1px solid var(--ff-line-strong)',
    borderRadius: '4px',
    padding: '2px 4px',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '22px',
    height: '22px',
  },
  downloadArea: {
    padding: '12px 16px 12px',
    borderTop: '1px solid var(--ff-border)',
    flexShrink: 0,
    backgroundColor: 'var(--ff-cream)',
  },
  sizeSelect: {
    width: '100%',
    padding: '6px 8px',
    border: '1px solid var(--ff-line-strong)',
    borderRadius: '6px',
    fontSize: '12px',
    marginBottom: '8px',
    backgroundColor: 'var(--ff-surface)',
    color: 'var(--ff-text)',
  },
  downloadBtn: { ...primaryBtn, width: '100%' },
  progressTrack: {
    height: '6px',
    backgroundColor: 'var(--ff-border)',
    borderRadius: '4px',
    overflow: 'hidden',
    marginBottom: '4px',
  },
  progressFill: {
    height: '100%',
    backgroundColor: 'var(--ff-pink)',
    borderRadius: '4px',
    transition: 'width 0.2s ease',
  },
  progressRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressLabel: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
  },
  cancelBtn: { ...putAsideBtn },
  successText: {
    fontSize: '13px',
    color: 'var(--ff-success-ink)',
    margin: '0 0 8px',
    wordBreak: 'break-all' as const,
  },
  successBtns: {
    display: 'flex',
    gap: '6px',
  },
  finderBtn: { ...primaryBtn, flex: 1 },
  againBtn: { ...smallBtn, flex: 1 },
  errorText: {
    fontSize: '12px',
    color: 'var(--ff-error-ink)',
    margin: '0 0 0',
  },
  dragGrip: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '2px',
    padding: '0px',
  },
  dragDot: {
    width: '3px',
    height: '3px',
    borderRadius: '50%',
    backgroundColor: 'var(--ff-text-muted)',
  },
  videoPlayOverlay: {
    position: 'absolute' as const,
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none' as const,
  },
  videoPlayIcon: {
    width: '54px',
    height: '54px',
    borderRadius: '50%',
    backgroundColor: 'var(--ff-badge-bg)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: '2px',
  },
  lastDownloadedRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  lastDownloaded: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.06em',
    fontWeight: '700',
    margin: '0 0 2px',
  },
  lastDownloadedDate: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
    margin: 0,
  },
  resetRecordBtn: {
    background: 'none',
    border: 'none',
    padding: '2px 6px',
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    flexShrink: 0,
  },
  stalenessWarning: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    backgroundColor: 'var(--ff-warning-bg)',
    border: '1px solid var(--ff-warning)',
    borderRadius: '6px',
    padding: '6px 8px',
    fontSize: '12px',
    fontWeight: 700,
    color: 'var(--ff-warning-text)',
    margin: '0 0 6px',
    textAlign: 'center' as const,
  },
  stalenessIcon: {
    fontSize: '14px',
    flexShrink: 0,
  },
  trackLabel: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    fontSize: '12px',
    color: 'var(--ff-text-muted)',
    marginTop: '6px',
    marginBottom: '8px',
    cursor: 'pointer',
  },
  noGeoText: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
    margin: 0,
  },
  exifGrid: {
    display: 'grid',
    gridTemplateColumns: 'auto 1fr',
    gap: '2px 8px',
    marginTop: '2px',
  },
  exifLabel: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    whiteSpace: 'nowrap' as const,
  },
  exifVal: {
    fontSize: '11px',
    color: 'var(--ff-text)',
  },
  scrollFade: {
    height: '36px',
    background: 'linear-gradient(to top, var(--ff-cream) 50%, transparent)',
    marginTop: '-36px',
    position: 'relative',
    zIndex: 1,
    pointerEvents: 'none',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingBottom: '4px',
  },
  scrollChevron: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    background: 'var(--ff-shadow-soft)',
    borderRadius: '8px',
    padding: '2px 8px',
    lineHeight: 1,
  },
}
