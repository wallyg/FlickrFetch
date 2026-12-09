import type { VideoDetailRow, VideoPill, VideoSummary } from './types'

// The words for Backup › Video originals (#424): each tag says what the regular download (what apps get) loses, not what Flickr has.

export const PILL_NAMES: Record<VideoPill, string> = {
  broken: 'Download broken',
  resolution: 'Lower resolution',
  hdr: 'No HDR in download',
  compressed: 'More compressed',
  original: 'Download is the original',
}
export const PILL_ORDER_SHOWN: VideoPill[] = ['broken', 'resolution', 'hdr', 'compressed']

/** "Nov 2026 · original 1080 × 1920 MOV · regular download 1080p" (or "the link answers not found") */
export function videoDetailLine(v: Pick<VideoDetailRow, 'dateTaken' | 'width' | 'height' | 'originalFormat' | 'landed' | 'checked' | 'pill'>): string {
  const parts: string[] = []
  const d = v.dateTaken ? new Date(`${v.dateTaken.slice(0, 10)}T12:00:00`) : null
  if (d && !isNaN(d.getTime())) parts.push(d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }))
  const fmt = v.originalFormat && v.originalFormat.toLowerCase() !== 'jpg' ? ` ${v.originalFormat.toUpperCase()}` : ''
  if (v.width > 0 && v.height > 0) parts.push(`original ${v.width} × ${v.height}${fmt}`)
  if (v.checked) parts.push(v.pill === 'broken' ? 'regular download: the link answers “not found”' : v.landed ? `regular download: ${v.landed}` : 'regular download: unknown')
  if (v.pill === 'hdr' && v.checked) parts.push('HDR estimated from the date (iPhone 12 and later)')
  return parts.join(' · ')
}

/** "3 of 1,120 originals saved · 1,117 still to save" */
export function videoCountLine(s: VideoSummary): string {
  const left = s.total - s.saved
  const unchecked = s.total - s.checked
  return `${s.saved.toLocaleString()} of ${s.total.toLocaleString()} originals saved · ${left.toLocaleString()} still to save${unchecked > 0 ? ` · ${unchecked.toLocaleString()} not checked yet` : ''}`
}
