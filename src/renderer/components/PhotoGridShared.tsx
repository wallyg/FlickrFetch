import React, { useState } from 'react'
import Icon from '../ui/Icon'
import { segGroup as kitSegGroup, segBtn as kitSegBtn, selectedOn as kitSelectedOn, fieldCompact, selectBox, linkBtn, quietBtn, smallBtn } from '../ui/kit'
import type { FlickrPhoto, LicenseFilter, PhotoSearchParams } from '../../shared/types'
import { privacyLevelOf, PRIVACY_WORDS, type PrivacyLevel } from '../../shared/privacy'
import { DownloadDot } from '../ui/DownloadDot'
import type { DownloadMark } from '../hooks/useDownloadMarks'
export type { LicenseFilter, PrivacyLevel }

// ── Shared types ──────────────────────────────────────────────────────────────
export type MediaFilter = 'all' | 'photo' | 'video'
export type GridSize = 'small' | 'medium' | 'large'
export type AlbumViewMode = GridSize | 'list'
export type PhotoViewMode = 'list' | 'grid' | 'justified'
export type DownloadFilter = 'all' | 'not-downloaded' | 'downloaded'
export type PrivacyFilter = 'all' | 'public' | 'friends' | 'family' | 'friendsFamily' | 'private'

// ── Shared constants ──────────────────────────────────────────────────────────
export const PRIVACY_OPTIONS: PrivacyFilter[] = ['all', 'public', 'friends', 'family', 'friendsFamily', 'private']
export const PRIVACY_LABELS: Record<PrivacyFilter, string> = { all: 'All', public: 'Public', friends: 'Friends', family: 'Family', friendsFamily: 'Friends and family', private: 'Private' }
export const GRID_COLUMNS: Record<GridSize, string> = {
  small:  'repeat(auto-fill, minmax(110px, 1fr))',
  medium: 'repeat(auto-fill, minmax(160px, 1fr))',
  large:  'repeat(auto-fill, minmax(220px, 1fr))'
}

// ── Shared utilities ──────────────────────────────────────────────────────────
export function getPrivacyLevel(photo: FlickrPhoto): PrivacyLevel {
  return privacyLevelOf(photo)   // the same rule the album download uses (src/shared/privacy.ts)
}

// ── Album view mode persistence ───────────────────────────────────────────────
const ALBUM_VIEW_KEY = 'ff-album-view-mode'
export function loadAlbumViewMode(): AlbumViewMode {
  try { const v = localStorage.getItem(ALBUM_VIEW_KEY); if (v === 'list' || v === 'small' || v === 'medium' || v === 'large') return v } catch { /* ignore */ }
  return 'medium'
}
export function saveAlbumViewMode(mode: AlbumViewMode): void {
  try { localStorage.setItem(ALBUM_VIEW_KEY, mode) } catch { /* ignore */ }
}

// ── Photo grid view mode persistence ─────────────────────────────────────────
const PHOTO_VIEW_KEY = 'ff-photo-view-mode'
export function loadPhotoViewMode(): PhotoViewMode {
  try {
    const v = localStorage.getItem(PHOTO_VIEW_KEY)
    if (v === 'list') return 'list'
    if (v === 'grid') return 'grid'
    if (v === 'small' || v === 'medium' || v === 'large') return 'grid'
  } catch { /* ignore */ }
  return 'justified'
}
export function savePhotoViewMode(mode: PhotoViewMode): void {
  try { localStorage.setItem(PHOTO_VIEW_KEY, mode) } catch { /* ignore */ }
}

// ── Row height persistence (for justified grid) ───────────────────────────────
const ROW_HEIGHT_KEY = 'ff-justified-row-height'
export const ROW_HEIGHT_DEFAULT = 180
export function loadRowHeight(): number {
  try {
    const v = localStorage.getItem(ROW_HEIGHT_KEY)
    if (v) { const n = Number(v); if (!isNaN(n) && n >= 100 && n <= 300) return n }
  } catch { /* ignore */ }
  return ROW_HEIGHT_DEFAULT
}
export function saveRowHeight(h: number): void {
  try { localStorage.setItem(ROW_HEIGHT_KEY, String(h)) } catch { /* ignore */ }
}

// ── Justified grid layout algorithm ──────────────────────────────────────────
export interface JustifiedRow {
  photos: FlickrPhoto[]
  widths: number[]
  height: number
}

export function computeJustifiedRows(
  photos: FlickrPhoto[],
  containerWidth: number,
  targetHeight: number,
  gap: number = 4
): JustifiedRow[] {
  if (containerWidth <= 0 || photos.length === 0) return []
  const rows: JustifiedRow[] = []
  let rowPhotos: FlickrPhoto[] = []
  let rowAspects: number[] = []
  let rowPhotoWidthSum = 0

  for (const photo of photos) {
    const ar = photo.width_m && photo.height_m && photo.height_m > 0
      ? photo.width_m / photo.height_m : 1
    const photoWidth = ar * targetHeight
    const N = rowPhotos.length
    const wouldBePhotoWidths = rowPhotoWidthSum + photoWidth
    const wouldBeGaps = N * gap
    const wouldBeTotal = wouldBePhotoWidths + wouldBeGaps

    if (N > 0 && wouldBeTotal > containerWidth) {
      const totalGapWidth = (N - 1) * gap
      const scale = (containerWidth - totalGapWidth) / rowPhotoWidthSum
      rows.push({
        photos: [...rowPhotos],
        widths: rowAspects.map(a => a * targetHeight * scale),
        height: targetHeight * scale
      })
      rowPhotos = [photo]
      rowAspects = [ar]
      rowPhotoWidthSum = photoWidth
    } else {
      rowPhotos.push(photo)
      rowAspects.push(ar)
      rowPhotoWidthSum += photoWidth
    }
  }

  if (rowPhotos.length > 0) {
    // The last row is left at the target height, unless a single very wide photo (a panorama) would run past the edge: then it is shrunk to fit
    const natural = rowPhotoWidthSum + (rowPhotos.length - 1) * gap
    const scale = natural > containerWidth ? (containerWidth - (rowPhotos.length - 1) * gap) / rowPhotoWidthSum : 1
    rows.push({
      photos: rowPhotos,
      widths: rowAspects.map(a => a * targetHeight * scale),
      height: targetHeight * scale
    })
  }

  return rows
}

// ── Download filter cycling ───────────────────────────────────────────────────
export const DOWNLOAD_FILTER_NEXT: Record<DownloadFilter, DownloadFilter> = {
  'all': 'not-downloaded',
  'not-downloaded': 'downloaded',
  'downloaded': 'all',
}
export const DOWNLOAD_FILTER_LABEL: Record<DownloadFilter, string> = {
  'all': 'All photos',
  'not-downloaded': 'Not downloaded',
  'downloaded': 'Downloaded',
}


// ── Photo list row ────────────────────────────────────────────────────────────
function formatRowDate(raw: string): string {
  if (!raw) return ''
  return raw.slice(0, 10)
}

// A photo tile that works from the keyboard, as the Timeline's tiles do (Clara, 3.32 review): Tab reaches it, Enter or Space opens it (or
// selects it in Select photos, with Shift for a run), its name is the photo's title, and in Select photos it says whether it's selected
export function tileKeys(activate: (e: { shiftKey: boolean }) => void, title: string, selected?: boolean): {
  role: 'button'; tabIndex: number; 'aria-label': string; 'aria-pressed'?: boolean; onKeyDown: (e: React.KeyboardEvent) => void
} {
  return {
    role: 'button', tabIndex: 0, 'aria-label': title || 'Untitled',
    ...(selected === undefined ? {} : { 'aria-pressed': selected }),
    onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate({ shiftKey: e.shiftKey }) } }
  }
}

interface PhotoListRowProps {
  photo: FlickrPhoto
  isDownloaded: boolean | DownloadMark | undefined   // true = downloaded (Discover, which doesn't record smaller copies)
  isSelected?: boolean
  selectMode?: boolean
  onClick: (e: { shiftKey: boolean }) => void
  onContextMenu?: () => void
}

export function PhotoListRow({ photo, isDownloaded, isSelected, selectMode, onClick, onContextMenu }: PhotoListRowProps): React.JSX.Element {
  const privacyLevel = getPrivacyLevel(photo)
  return (
    <div
      style={{
        display: 'flex', alignItems: 'center', gap: '8px',
        padding: '6px 16px', cursor: 'pointer',
        borderBottom: '1px solid var(--ff-border)',
        background: isSelected ? 'color-mix(in srgb, var(--ff-pink) 6%, transparent)' : 'transparent',
      }}
      onClick={onClick}
      onContextMenu={onContextMenu}
      {...tileKeys(onClick, photo.title, selectMode ? !!isSelected : undefined)}
    >
      {selectMode && (
        <div style={{
          width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
          border: `2px solid ${isSelected ? 'var(--ff-pink)' : 'var(--ff-line-strong)'}`,
          background: isSelected ? 'var(--ff-pink)' : 'transparent',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          {isSelected && <span style={{ color: 'var(--ff-white)', fontSize: '11px', fontWeight: 700 }}><Icon name="check" /></span>}
        </div>
      )}
      {photo.thumbnailUrl
        ? <img src={photo.thumbnailUrl} alt={photo.title} loading="lazy" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: '4px', flexShrink: 0 }} />
        : <div style={{ width: 40, height: 40, background: 'var(--ff-line-strong)', borderRadius: '4px', flexShrink: 0 }} />
      }
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ff-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {photo.title || '(untitled)'}
        </div>
        <div style={{ fontSize: '11px', color: 'var(--ff-text-secondary)', marginTop: '2px' }}>
          {formatRowDate(photo.dateTaken)}
        </div>
      </div>
      {photo.media === 'video' && (
        <span style={{ fontSize: '11px', color: 'var(--ff-text-secondary)', background: 'var(--ff-grey-100)', borderRadius: '4px', padding: '2px 6px', flexShrink: 0 }}>Video</span>
      )}
      {privacyLevel !== 'public' && (
        <span style={{ flexShrink: 0 }}><PrivacyIcon level={privacyLevel} /></span>
      )}
      <span style={{ flexShrink: 0, width: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {isDownloaded && <DownloadDot mark={isDownloaded === 'part' ? 'part' : 'full'} onTile={false} />}
      </span>
    </div>
  )
}

// ── Shared components ─────────────────────────────────────────────────────────
export function ListIcon(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
      <rect x="0" y="1.5" width="14" height="2" rx="0.8"/>
      <rect x="0" y="6" width="14" height="2" rx="0.8"/>
      <rect x="0" y="10.5" width="14" height="2" rx="0.8"/>
    </svg>
  )
}

export function JustifiedIcon(): React.JSX.Element {
  return (
    <svg width="16" height="14" viewBox="0 0 16 14" fill="currentColor">
      <rect x="0" y="0" width="9" height="4" rx="0.6"/>
      <rect x="10" y="0" width="6" height="4" rx="0.6"/>
      <rect x="0" y="5" width="5" height="4" rx="0.6"/>
      <rect x="6" y="5" width="10" height="4" rx="0.6"/>
      <rect x="0" y="10" width="7" height="4" rx="0.6"/>
      <rect x="8" y="10" width="8" height="4" rx="0.6"/>
    </svg>
  )
}

export function ChevronLeftIcon(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
      <path d="M7.5 1.5L3 6l4.5 4.5"/>
    </svg>
  )
}

export function ChevronRightIcon(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
      <path d="M4.5 1.5L9 6l-4.5 4.5"/>
    </svg>
  )
}

export function GridIcon({ size }: { size?: GridSize }): React.JSX.Element {
  if (size === 'small') return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
      {[0, 3.5, 7, 10.5].flatMap(x => [0, 3.5, 7, 10.5].map(y =>
        <rect key={`${x}-${y}`} x={x} y={y} width="2.5" height="2.5" rx="0.4" />
      ))}
    </svg>
  )
  if (size === 'medium') return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
      {[0, 5, 10].flatMap(x => [0, 5, 10].map(y =>
        <rect key={`${x}-${y}`} x={x} y={y} width="4" height="4" rx="0.6" />
      ))}
    </svg>
  )
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
      {[0, 8].flatMap(x => [0, 8].map(y =>
        <rect key={`${x}-${y}`} x={x} y={y} width="6" height="6" rx="1" />
      ))}
    </svg>
  )
}

// Named for screen readers and with hover words, the same words as the viewer's badge (Paige, 3.32 copy review)
export function PrivacyIcon({ level }: { level: PrivacyLevel }): React.JSX.Element | null {
  if (level === 'public') return null
  return <span role="img" aria-label={PRIVACY_WORDS[level]} title={PRIVACY_WORDS[level]} style={{ display: 'inline-flex' }}><PrivacyGlyph level={level} /></span>
}
function PrivacyGlyph({ level }: { level: PrivacyLevel }): React.JSX.Element {
  if (level === 'private') return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
    </svg>
  )
  if (level === 'family' || level === 'friendsFamily') return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
      <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
    </svg>
  )
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
    </svg>
  )
}

export const chipStyle: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: '4px',
  backgroundColor: 'var(--ff-border)', borderRadius: '12px',
  padding: '2px 8px 2px 8px', fontSize: '11px', color: 'var(--ff-text)', whiteSpace: 'nowrap'
}
export const chipDismissStyle: React.CSSProperties = {
  background: 'none', border: 'none', padding: '0 0 0 2px',
  fontSize: '11px', color: 'var(--ff-text-secondary)', cursor: 'pointer', lineHeight: 1
}

export function DownloadFilterSelect({ value, onChange }: { value: DownloadFilter; onChange: (v: DownloadFilter) => void }): React.JSX.Element {
  return (
    <select
      style={sharedStyles.sortSelect}
      value={value}
      onChange={e => onChange(e.target.value as DownloadFilter)}
    >
      <option value="all">All photos</option>
      <option value="not-downloaded">Not downloaded</option>
      <option value="downloaded">Downloaded</option>
    </select>
  )
}

export const DRAWER_LABEL_WIDTH = 90

// True when two server searches would return the same results (ignores key order and empty values),
// so a filter change that doesn't alter the search doesn't trigger a pointless reload.
export function sameSearchParams(a: PhotoSearchParams, b: PhotoSearchParams): boolean {
  const key = (p: PhotoSearchParams): string => [
    p.query || '', p.query ? (p.operator || 'contains') : '',
    p.tagQuery || '', p.tagQuery ? (p.tagMode || 'any') : '',
    (p.dateMin || p.dateMax) ? (p.dateField || 'taken') : '', p.dateMin || '', p.dateMax || ''
  ].join('\u0001')
  return key(a) === key(b)
}

const LICENSE_FILTER_OPTIONS:{ value: LicenseFilter; label: string }[] = [
  { value: 'all',    label: 'All licenses' },
  { value: 'cc',     label: 'Creative Commons' },
  { value: 'public', label: 'Public Domain' },
  { value: 'gov',    label: 'US Government' },
  { value: 'arr',    label: 'All Rights Reserved' },
]

export const LICENSE_FILTER_LABEL: Record<LicenseFilter, string> = Object.fromEntries(
  LICENSE_FILTER_OPTIONS.map(o => [o.value, o.label])
) as Record<LicenseFilter, string>

export const LICENSE_FILTER_IDS: Record<LicenseFilter, string[]> = {
  all:    [],
  cc:     ['1', '2', '3', '4', '5', '6', '11', '12', '13', '14', '15', '16'],
  public: ['7', '9', '10'],
  gov:    ['8'],
  arr:    ['0'],
}

export function matchesLicenseFilter(license: string | undefined, filter: LicenseFilter): boolean {
  if (filter === 'all') return true
  // Unknown license (not fetched) never matches a specific license group
  return license !== undefined && LICENSE_FILTER_IDS[filter].includes(String(license))
}

export function LicenseFilterSelect({ value, onChange }: { value: LicenseFilter; onChange: (v: LicenseFilter) => void }): React.JSX.Element {
  return (
    <select
      style={{ ...sharedStyles.sortSelect, minWidth: '140px' }}
      value={value}
      onChange={e => onChange(e.target.value as LicenseFilter)}
    >
      {LICENSE_FILTER_OPTIONS.map(o => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  )
}

export function Chip({ label, onDismiss }: { label: string; onDismiss: () => void }): React.JSX.Element {
  return (
    <span style={chipStyle}>
      {label}
      <button style={chipDismissStyle} onClick={onDismiss} aria-label={`Remove filter ${label}`} title="Remove this filter"><Icon name="close" /></button>
    </span>
  )
}

// ── Date helpers (used by both views: server-side in photostream, client-side in albums) ──
export type DateMode = 'all' | 'last7' | 'last30' | 'thisYear' | 'lastYear' | 'since' | 'between'

export function getPresetDates(mode: DateMode): { min: string; max: string } {
  const now = new Date()
  const today = now.toISOString().slice(0, 10)
  switch (mode) {
    case 'last7': { const d = new Date(now); d.setDate(d.getDate() - 7); return { min: d.toISOString().slice(0, 10), max: today } }
    case 'last30': { const d = new Date(now); d.setDate(d.getDate() - 30); return { min: d.toISOString().slice(0, 10), max: today } }
    case 'thisYear': return { min: `${now.getFullYear()}-01-01`, max: today }
    case 'lastYear': { const y = now.getFullYear() - 1; return { min: `${y}-01-01`, max: `${y}-12-31` } }
    default: return { min: '', max: '' }
  }
}

export function formatDateChip(min: string, max: string, field: import('../../shared/types').DateRangeField): string {
  const fmt = (d: string) => { const [y, m, day] = d.split('-'); return `${m}/${day}/${y.slice(2)}` }
  const label = field === 'posted' ? 'Uploaded' : 'Taken'
  if (min && max && min === max) return `${label} on ${fmt(min)}`   // one day, not "12/12/23 – 12/12/23" (3.31 walk)
  if (min && max) return `${label}: ${fmt(min)} – ${fmt(max)}`
  if (min) return `${label}: after ${fmt(min)}`
  if (max) return `${label}: before ${fmt(max)}`
  return ''
}

// ── Shared styles (toolbar chrome, filters, grid tiles) ───────────────────────
// Each component imports these and spreads them into a local `styles` object
// alongside its own component-specific keys. Neither component should override
// a key defined here without a documented reason.
// The privacy badge on a photo tile, for grids that only know Flickr's three flags (Discover's, #565): the same badge and words as My
// Flickr's grids. Nothing for a public photo, or when Flickr didn't say
export function TilePrivacyBadge({ photo }: { photo: FlickrPhoto }): React.JSX.Element | null {
  if (photo.ispublic === undefined) return null
  const level = privacyLevelOf(photo)
  if (level === 'public') return null
  return <div style={sharedStyles.privacyBadge}><PrivacyIcon level={level} /></div>
}

// One search bar for album and collection names, the same on My Flickr and in Discover (3.32 UAT): the same words, the same size,
// and a name for screen readers. inputRef lets Cmd+F jump to it
export type NameOp = 'contains' | 'starts' | 'ends' | 'exact'
export function NameSearch({ value, onChange, op, onOp, placeholder, label, inputRef }: {
  value: string; onChange: (v: string) => void; op: NameOp; onOp: (o: NameOp) => void; placeholder: string; label: string; inputRef?: React.Ref<HTMLInputElement>
}): React.JSX.Element {
  return (
    <div className="ff-search" style={{ ...sharedStyles.searchGroup, flex: '0 1 380px', minWidth: 240 }}>
      <select style={sharedStyles.operatorSelect} value={op} onChange={e => onOp(e.target.value as NameOp)} aria-label="Search by">
        <option value="contains">Name contains</option>
        <option value="starts">Starts with</option>
        <option value="ends">Ends with</option>
        <option value="exact">Exact match</option>
      </select>
      <input ref={inputRef} type="text" style={{ ...sharedStyles.searchInput, flex: 1, minWidth: 0 }} placeholder={placeholder} aria-label={label} value={value} onChange={e => onChange(e.target.value)} />
      {value && <button style={sharedStyles.searchClearBtn} aria-label="Clear search" title="Clear search" onClick={() => onChange('')}><Icon name="close" /></button>}
    </div>
  )
}

export const sharedStyles: Record<string, React.CSSProperties> = {
  // Toolbar chrome
  toolbarWrap: { position: 'sticky' as const, top: 0, zIndex: 'var(--ff-z-sticky)', backgroundColor: 'var(--ff-grey-100)', borderBottom: '1px solid var(--ff-border)' },
  toolbar: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' as const, padding: '8px 16px 8px' },
  drawer: { display: 'flex', flexDirection: 'column' as const, borderTop: '1px solid var(--ff-border)', backgroundColor: 'var(--ff-cream)' },
  drawerRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' as const, padding: '6px 16px', borderBottom: '1px solid var(--ff-border)' },
  drawerLabel: { fontSize: '11px', fontWeight: '700', color: 'var(--ff-text-secondary)', textTransform: 'uppercase' as const, letterSpacing: '0.04em', minWidth: `${DRAWER_LABEL_WIDTH}px` },
  // Search / filter controls
  searchGroup: { display: 'flex', alignItems: 'center', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', overflow: 'hidden', backgroundColor: 'var(--ff-surface)' },
  searchIcon: { display: 'flex', alignItems: 'center', padding: '0 4px 0 8px', color: 'var(--ff-text-secondary)', flexShrink: 0 },
  operatorSelect: { background: 'var(--ff-grey-100)', border: 'none', borderRight: '1px solid var(--ff-line-strong)', padding: '4px 6px', fontSize: '11px', color: 'var(--ff-text-secondary)', cursor: 'pointer', outline: 'none' },
  searchInput: { border: 'none', outline: 'none', padding: '4px 8px', fontSize: '12px', color: 'var(--ff-text)', minWidth: '160px', background: 'transparent' },
  searchClearBtn: { background: 'none', border: 'none', padding: '0 6px', fontSize: '11px', color: 'var(--ff-text-secondary)', cursor: 'pointer' },
  idStatus: { fontSize: '11px', color: 'var(--ff-text-muted)', padding: '0 6px', flexShrink: 0 },
  idStatusErr: { fontSize: '11px', color: 'var(--ff-error-ink)', padding: '0 6px', flexShrink: 0 },
  idOpenDetailBtn: { ...linkBtn, fontSize: '11px', flexShrink: 0, padding: '0 6px' } as React.CSSProperties,   // room on the left so it never sits on the field's edge (#418)
  segGroup: { ...kitSegGroup },
  seg: { ...kitSegBtn, padding: '4px 8px', fontSize: '12px', lineHeight: 1 },
  segActive: { ...kitSelectedOn },
  sortSelect: { fontSize: '12px', color: 'var(--ff-text-secondary)', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '4px 8px', background: 'none', cursor: 'pointer' },
  segGroupDensity: { display: 'flex', alignItems: 'center', gap: '2px', marginLeft: 'auto' },
  densityBtn: { background: 'none', border: 'none', padding: '4px 4px', cursor: 'pointer', borderRadius: '6px', display: 'flex', alignItems: 'center', color: 'var(--ff-text-secondary)' },
  densityBtnActive: { backgroundColor: 'var(--ff-border)', color: 'var(--ff-text)' },
  rowHeightSlider: { width: '72px', height: '3px', cursor: 'pointer', accentColor: 'var(--ff-blue)', margin: '0 4px' },
  moreFiltersBtn: { display: 'flex', alignItems: 'center', gap: '4px', background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', color: 'var(--ff-text)', cursor: 'pointer' },
  moreFiltersBtnActive: { ...kitSelectedOn },
  drawerBadge: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--ff-pink)', color: 'var(--ff-white)', borderRadius: '50%', width: '14px', height: '14px', fontSize: '11px', fontWeight: '700' },
  clearFiltersLink: { background: 'none', border: 'none', fontSize: '12px', color: 'var(--ff-blue)', cursor: 'pointer', padding: '0', textDecoration: 'underline' as const },
  // Active filter chips
  chipRow: { display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' as const, padding: '4px 16px 6px' },
  countLabel: { fontSize: '12px', color: 'var(--ff-text-secondary)', margin: '0', padding: '0 16px 8px' },
  selectModeCount: { fontSize: '12px', color: 'var(--ff-text-secondary)', padding: '8px 16px', backgroundColor: 'var(--ff-grey-100)', borderBottom: '1px solid var(--ff-border)' },
  // Grid tiles
  tile: { position: 'relative', aspectRatio: '1', overflow: 'hidden', backgroundColor: 'var(--ff-border)', cursor: 'pointer' },
  thumb: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  videoOverlay: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  privacyBadge: { position: 'absolute', top: '5px', left: '5px', width: '18px', height: '18px', borderRadius: '50%', backgroundColor: 'var(--ff-badge-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2, cursor: 'default' },
  selectBadge: { position: 'absolute' as const, top: '6px', right: '6px', width: '22px', height: '22px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2 },
  selectCheck: { color: 'var(--ff-white)', fontSize: '13px', fontWeight: 700, lineHeight: 1 },
  // Drawer date/tag controls
  dateModeSelect: { ...selectBox, fontSize: '12px' },
  dateInputsInline: { display: 'flex', alignItems: 'center', gap: '4px' },
  dateInput: { ...fieldCompact, fontSize: '12px' },
  dateToLabel: { fontSize: '12px', color: 'var(--ff-text-secondary)' },
  comingSoon: { fontSize: '12px', color: 'var(--ff-text-secondary)' },
  downloadFilterBtn: { ...smallBtn, whiteSpace: 'nowrap' as const },
  downloadFilterBtnActive: { ...kitSelectedOn },
  listContainer: { display: 'flex', flexDirection: 'column' as const },
  // Empty / error states
  centered: { display: 'flex', flexDirection: 'column' as const, alignItems: 'center', justifyContent: 'center', height: '100%', gap: '12px' },
  mutedText: { color: 'var(--ff-text-secondary)', fontSize: '14px', margin: 0 },
  clearFiltersBtn: { ...quietBtn },
}
