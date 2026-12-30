import { presetDays } from '../../shared/localDay'
import React, { useState } from 'react'
import Icon from '../ui/Icon'
import { segGroup as kitSegGroup, segBtn as kitSegBtn, selectedOn as kitSelectedOn, fieldCompact, selectBox, linkBtn, quietBtn, smallBtn } from '../ui/kit'
import { searchChip } from '../../shared/titleSearch'
import { LICENSE_FILTER_IDS } from '../../shared/licenses'
import type { FlickrPhoto, LicenseFilter, PhotoSearchParams, PickFilters, SearchOperator, TagMode } from '../../shared/types'
import { SEARCH_CHOICES, searchChoice } from '../../shared/titleSearch'
import { TagQueryBox } from '../ui/TagBox'
import InfoTip from '../ui/InfoTip'
import { privacyLevelOf, PRIVACY_WORDS, type PrivacyLevel } from '../../shared/privacy'
import { DownloadDot } from '../ui/DownloadDot'
import type { DownloadMark } from '../hooks/useDownloadMarks'
import { countOf } from '../../shared/counts'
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
/** A photo list with each photo once. Flickr can send the same photo twice (on one page or across pages); a repeat confused the grid, which left
 *  stray tiles on screen that stayed through later searches (Tess, 3.37 UAT). Every photo list goes through here. */
export function oncePerPhoto<T extends { id: string }>(...lists: (readonly T[])[]): T[] {   // any number of pages: it used to take two, and Refresh lost the rest (Tess, 3.47)
  const seen = new Set<string>()
  const out: T[] = []
  for (const p of lists.flat()) if (!seen.has(p.id)) { seen.add(p.id); out.push(p) }
  return out
}

/** After a Refresh that read only the first pages again: the photos that were further down, which stay. New uploads push photos past the last page read again,
 *  so it's everything after the last one that was read, not everything after a fixed place: those just before it would be gone (code review, 3.47). */
export function keptAfter<T extends { id: string }>(before: readonly T[], again: readonly T[], place: number): T[] {
  const read = new Set(again.map(p => p.id))
  let last = before.length - 1
  while (last >= 0 && !read.has(before[last].id)) last--
  return before.slice(Math.min(place, last + 1))
}

/** Filters look only at the photos loaded; the library list knows about the rest. What to say when it has matches further down. scan: there's more to scan now. */
export function furtherDown(n: number, now: 'looking' | 'selecting' | 'selected', scan: boolean, scanned: number): { title: string; body: string } {
  const one = n === 1, all = `Select all ${n.toLocaleString('en-US')}`
  const among = `${one ? 'It isn’t' : 'They aren’t'} among the ${countOf(scanned, 'photo')} scanned so far.`
  const press = scan ? `press Scan next 1,000 or Scan the rest.` : ''
  if (now === 'selected') return { title: one ? 'The one match is selected' : `All ${n.toLocaleString('en-US')} matches are selected`,
    body: `${among} You can still press Download, Add a tag… or the other buttons at the top.${scan ? ` To look for ${one ? 'it' : 'them'} here first, ${press}` : ''}` }
  return { title: one ? '1 match, but it isn’t showing yet' : `${n.toLocaleString('en-US')} matches, but none are showing yet`,
    body: `${among}${scan ? ` To look for ${one ? 'it' : 'them'} here, ${press}` : ''} To select ${one ? 'it' : 'them all'} without scanning, press ${now === 'looking' ? `Select photos, then ${all}` : `${all} at the top`}.` }
}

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
        <span style={{ flexShrink: 0 }}><PrivacyIcon level={privacyLevel} ink="var(--ff-text-secondary)" /></span>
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
// White on a tile's dark badge; a List view row has no badge, so it draws in gray there (Clara C8, 3.37: white on a white row hid it)
export function PrivacyIcon({ level, ink = 'white' }: { level: PrivacyLevel; ink?: string }): React.JSX.Element | null {
  if (level === 'public') return null
  return <span role="img" aria-label={PRIVACY_WORDS[level]} title={PRIVACY_WORDS[level]} style={{ display: 'inline-flex' }}><PrivacyGlyph level={level} ink={ink} /></span>
}
function PrivacyGlyph({ level, ink }: { level: PrivacyLevel; ink: string }): React.JSX.Element {
  if (level === 'private') return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={ink} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
    </svg>
  )
  if (level === 'family' || level === 'friendsFamily') return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={ink} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
      <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
    </svg>
  )
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={ink} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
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
  return mode === 'all' || mode === 'since' || mode === 'between' ? { min: '', max: '' } : presetDays(mode)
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

/** A search and its filters in words, as their chips say them: for the boxes that act on everything a search finds (#622). */
export function searchWords(s: PhotoSearchParams, f: PickFilters): string {
  const tags = (s.tagQuery ?? '').split(',').map(t => t.trim()).filter(Boolean)
  return [
    s.query?.trim() && searchChip(s.operator, s.query),
    tags.length > 0 && `${tags.length === 1 ? 'Tag' : 'Tags'}: ${tags.join(s.tagMode === 'all' ? ' and ' : ' or ')}`,
    (s.dateMin || s.dateMax) && formatDateChip(s.dateMin ?? '', s.dateMax ?? '', s.dateField ?? 'taken'),
    f.media !== 'all' && (f.media === 'photo' ? 'Photos only' : 'Videos only'),
    f.privacy !== 'all' && `Privacy: ${PRIVACY_LABELS[f.privacy]}`,
    f.downloaded !== 'all' && DOWNLOAD_FILTER_LABEL[f.downloaded],
    f.license !== 'all' && LICENSE_FILTER_LABEL[f.license]
  ].filter(Boolean).join(' · ')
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

// ── Photo search (3.37, #610) ─────────────────────────────────────────────────
// One search box and one Tags box for every photo screen (your Photostream, an album's photos, someone else's photos), so the menu says the same
// thing everywhere. A screen can't build its own: a guard test checks that the menu lines come from SEARCH_CHOICES only.
export type SearchMenuValue = SearchOperator | 'id'

const MagnifierIcon = (): React.JSX.Element => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.77" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
  </svg>
)
const TagIcon = (): React.JSX.Element => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="7.5" r="1.5"/>
  </svg>
)

/** The search box: magnifier, the Search by menu, the text box and its clear button. Return searches at once; Esc clears the text, and with the box
 *  already empty, leaves it. withId adds Photo ID… (the box then takes an ID, and `trailing` holds its Open button). */
export function TitleSearchBox({ op, onOp, value, onChange, onSubmit, onClear, inputRef, withId = false, trailing }: {
  op: SearchMenuValue; onOp: (v: SearchMenuValue) => void; value: string; onChange: (v: string) => void; onSubmit: () => void; onClear: () => void
  inputRef?: React.Ref<HTMLInputElement>; withId?: boolean; trailing?: React.ReactNode
}): React.JSX.Element {
  const choice = op === 'id' ? null : searchChoice(op)
  const titles = SEARCH_CHOICES.filter(c => c.value !== 'desc')
  const desc = SEARCH_CHOICES.find(c => c.value === 'desc')
  return (
    <div className="ff-search" style={sharedStyles.searchBox}>
      <span style={sharedStyles.searchIcon}><MagnifierIcon /></span>
      <select style={sharedStyles.operatorSelect} value={op} aria-label="Search by" onChange={e => onOp(e.target.value as SearchMenuValue)}>
        {titles.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        <option disabled>──────────</option>
        {desc && <option value={desc.value}>{desc.label}</option>}
        {withId && <option disabled>──────────</option>}
        {withId && <option value="id">Photo ID…</option>}
      </select>
      <input
        ref={inputRef}
        style={{ ...sharedStyles.searchInput, flex: 1, minWidth: 0 }}
        type="text"
        placeholder={choice ? choice.placeholder : 'Enter photo ID…'}
        aria-label={choice ? choice.name : 'Photo ID'}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); onSubmit() }   // or the same press also lands on what opens: a photo found by its ID opened and closed at once (Tess, 3.47)
          else if (e.key === 'Escape') { if (value) { e.stopPropagation(); onClear() } else e.currentTarget.blur() }
        }}
      />
      {trailing}
      {value && <button style={sharedStyles.searchClearBtn} aria-label="Clear search" title="Clear search" onClick={onClear}><Icon name="close" /></button>}
    </div>
  )
}

/** How many tags a Tags box holds (a comma ends each one). */
export const tagCount = (value: string): number => value.split(',').map(t => t.trim()).filter(Boolean).length

/** The Tags box on the Find line (3.37 UAT, layout C): it takes the width the search box leaves, keeps its tags inside on one line (extra ones scroll
 *  sideways), and counts a tag once it becomes a chip, never the half-typed word, the same on every screen. Any/All shows from the second tag,
 *  and the word Tags steps aside for it (Clara F5). */
export function TagsSearchBox({ value, onChange, onSubmit, onClear, mode, onMode }: {
  value: string; onChange: (v: string) => void; onSubmit: () => void; onClear: () => void; mode: TagMode; onMode: (m: TagMode) => void
}): React.JSX.Element {
  const many = tagCount(value) >= 2
  return (
    <div className="ff-search" style={sharedStyles.tagsBox}>
      {many && (
        <select style={sharedStyles.operatorSelect} value={mode} aria-label="Match any or all tags" onChange={e => onMode(e.target.value as TagMode)}>
          <option value="any">Any of these tags</option>
          <option value="all">All of these tags</option>
        </select>
      )}
      <span style={sharedStyles.searchIcon}><TagIcon /></span>
      {!many && <span style={sharedStyles.tagsWord} aria-hidden="true">Tags</span>}
      <TagQueryBox value={value} onChange={onChange} onSubmit={onSubmit} placeholder="paris, travel…" ariaLabel="Tags" minWidth={90} bare oneLine chipsOnly style={{ flex: 1, minWidth: 0 }} />
      {value && <button style={sharedStyles.searchClearBtn} aria-label="Clear tags" title="Clear tags" onClick={onClear}><Icon name="close" /></button>}
      <span style={{ paddingRight: 6, display: 'inline-flex' }}><InfoTip text="Type a tag, then a comma or Return. Add as many as you like." /></span>
    </div>
  )
}

/** The row under the last photo on every photo grid (#552, 3.37): Load more, or, when a page wouldn't load, a line that says so (announced) and Try
 *  again. The grid above stays as it is, scrolled where it was; Try again asks for the same page. */
export function LoadMoreRow({ failed, loading, left, onLoad }: { failed: boolean; loading: boolean; left?: number; onLoad: () => void }): React.JSX.Element {
  const rest = left !== undefined && left > 0 ? ` (${left.toLocaleString('en-US')} left)` : ''
  return (
    <div style={sharedStyles.loadMoreRow}>
      {failed && <p role="status" style={sharedStyles.loadMoreError}>Couldn't load more photos. Check your internet connection, then press Try again.</p>}
      <button style={{ ...sharedStyles.loadMoreButton, ...(loading ? { opacity: 0.6, cursor: 'default' } : {}) }} onClick={onLoad} disabled={loading}>
        {loading ? 'Loading…' : `${failed ? 'Try again' : 'Load more'}${rest}`}
      </button>
    </div>
  )
}

/** The tag chip: "Any of these tags: paris, travel". */
export function tagChip(mode: TagMode | undefined, tags: string): string {
  return `${mode === 'all' ? 'All' : 'Any'} of these tags: ${tags}`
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
  toolbarWrap: { position: 'sticky' as const, top: -1, zIndex: 'var(--ff-z-sticky)', backgroundColor: 'var(--ff-grey-100)', borderBottom: '1px solid var(--ff-border)' },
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
  // The search box grows to fill free room, from about 220 to 420 points, and the Tags box sits right after it (3.37). When the row runs out of room
  // the right-hand controls (Filters, view, Sort) drop to a second line together, and on a very narrow window each box takes a line of its own
  // The Find line (3.37 UAT, layout C): search stops at 360; Tags takes the rest, and drops to a line of its own below 300 rather than squeeze
  searchBox: { display: 'flex', alignItems: 'center', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', overflow: 'hidden', backgroundColor: 'var(--ff-surface)', flex: '1 1 240px', minWidth: 220, maxWidth: 360 },
  tagsBox: { display: 'flex', alignItems: 'center', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', overflow: 'visible', backgroundColor: 'var(--ff-surface)', flex: '3 1 300px', minWidth: 300, height: 30, boxSizing: 'border-box' as const },
  showRow: { display: 'flex', alignItems: 'center', gap: '6px 8px', flexWrap: 'wrap' as const, padding: '8px 16px 0' },
  findRow: { display: 'flex', alignItems: 'center', gap: '6px 8px', flexWrap: 'wrap' as const, padding: '6px 16px 8px' },
  countRight: { marginLeft: 'auto', fontSize: '12px', color: 'var(--ff-text-secondary)', textAlign: 'right' as const },
  tagsWord: { fontSize: '12px', color: 'var(--ff-text-secondary)', paddingRight: 6, flexShrink: 0 },   // a gap before the box, so the opened box sits clear of the label (#658)
  loadMoreRow: { display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: '8px', padding: '24px 16px' },
  loadMoreButton: { ...quietBtn, padding: '8px 24px', fontSize: '14px' },
  loadMoreError: { margin: 0, fontSize: '13px', color: 'var(--ff-text-secondary)', textAlign: 'center' as const },
  toolbarRight: { display: 'flex', alignItems: 'center', gap: '6px', marginLeft: 'auto', flexWrap: 'wrap' as const },
  idStatus: { fontSize: '11px', color: 'var(--ff-text-muted)', padding: '0 6px', flexShrink: 0 },
  idStatusErr: { fontSize: '11px', color: 'var(--ff-error-ink)', padding: '0 6px', flexShrink: 0 },
  idOpenDetailBtn: { ...linkBtn, fontSize: '11px', flexShrink: 0, padding: '0 6px' } as React.CSSProperties,   // room on the left so it never sits on the field's edge (#418)
  segGroup: { ...kitSegGroup },
  seg: { ...kitSegBtn, padding: '4px 8px', fontSize: '12px', lineHeight: 1 },
  segActive: { ...kitSelectedOn },
  sortSelect: { fontSize: '12px', color: 'var(--ff-text-secondary)', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '4px 8px', background: 'none', cursor: 'pointer' },
  segGroupDensity: { display: 'flex', alignItems: 'center', gap: '2px', marginLeft: 'auto' },
  densityBtn: { background: 'none', border: 'none', padding: '4px 4px', cursor: 'pointer', borderRadius: '6px', display: 'flex', alignItems: 'center', color: 'var(--ff-text-secondary)' },
  // The chosen view button: the standard selected look, pink tint with a pink edge, so it shows by an outline and not by a faint fill alone (Clara C7, 3.37).
  // The one place it's defined: every view switch uses this one (guard test)
  densityBtnActive: { ...kitSelectedOn },
  rowHeightSlider: { width: '72px', height: '3px', cursor: 'pointer', accentColor: 'var(--ff-blue)', margin: '0 4px' },
  moreFiltersBtn: { display: 'flex', alignItems: 'center', gap: '4px', background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', color: 'var(--ff-text)', cursor: 'pointer' },
  moreFiltersBtnActive: { ...kitSelectedOn },
  drawerBadge: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--ff-pink)', color: 'var(--ff-white)', borderRadius: '50%', width: '14px', height: '14px', fontSize: '11px', fontWeight: '700' },
  clearFiltersLink: { background: 'none', border: 'none', fontSize: '12px', color: 'var(--ff-blue)', cursor: 'pointer', padding: '0', textDecoration: 'underline' as const },
  // Active filter chips
  chipRow: { display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' as const, padding: '4px 16px 6px' },
  countLabel: { fontSize: '12px', color: 'var(--ff-text-secondary)', margin: '0', padding: '0 16px 8px' },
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
