import React, { useState, useEffect } from 'react'
import CloseButton from '../ui/CloseButton'
import Dialog from '../ui/Dialog'
import Icon from '../ui/Icon'
import type { AppSettings, MetadataSettings, AlreadyDownloaded, DownloadScope, DownloadEstimate } from '../../shared/types'
import { isFreeAccount, limitNotice } from '../../shared/downloadLimits'
import { placesLine, aboutSize, freeText, spaceWarning, durationText, fitOf } from '../../shared/downloadPlaces'
import { primaryBtn, quietBtn, linkBtn, segGroup, segBtn, selectedOn, headingScreen } from '../ui/kit'

const SIZE_LABELS: Record<string, string> = {
  original: 'Original',
  xlarge: 'Extra large',
  large: 'Large',
  medium: 'Medium',
  small: 'Small',
  square: 'Square',
}

// Fields in Settings → Metadata tab order
const META_FIELDS: { key: keyof MetadataSettings; label: string }[] = [
  { key: 'embedTitle',       label: 'title' },
  { key: 'embedDescription', label: 'description' },
  { key: 'embedTags',        label: 'tags' },
  { key: 'embedDateTaken',   label: 'date taken' },
  { key: 'embedCreator',     label: 'creator' },
  { key: 'embedGps',         label: 'location' },
  { key: 'embedLicense',     label: 'license' },
  { key: 'embedPhotoUrl',    label: 'photo page' },
  { key: 'embedPhotoId',     label: 'photo ID' },
]
/** "title, tags and photo ID" */
const listOf = (items: string[]): string => items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

export interface PendingDownload {
  title: string
  photoCount: number
  videoCount: number
  note?: string
  scope?: DownloadScope   // what the download covers, so photos downloaded before can be counted and skipped (#437); none = not asked
  onConfirm: (track: boolean, exportFormat: 'files' | 'zip', choices: DownloadChoices) => void
}

/** What the person chose in the confirmation beyond the usual options */
export interface DownloadChoices {
  skipDownloaded: boolean   // leave out photos downloaded before (#437)
  downloadedIds: string[]   // which photos those are, for a download of listed photos
}

interface DownloadConfirmModalProps {
  pending: PendingDownload
  settingsKey: number
  isPro: boolean | undefined   // true or false as Flickr says; undefined when it could not be asked. Only a known free account sees the note (#126)
  onCancel: () => void
  onOpenSettings: () => void
}

export default function DownloadConfirmModal({ pending, settingsKey, isPro, onCancel, onOpenSettings }: DownloadConfirmModalProps): React.JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [track, setTrack] = useState(true)
  const [exportFormat, setExportFormat] = useState<'files' | 'zip'>('files')
  const [found, setFound] = useState<AlreadyDownloaded | null>(null)
  const [skipDownloaded, setSkipDownloaded] = useState(true)
  const [estimate, setEstimate] = useState<DownloadEstimate | null>(null)
  const [estimating, setEstimating] = useState(false)

  useEffect(() => {
    window.flickrAPI.getSettings().then(setSettings).catch(() => {})
  }, [settingsKey])

  // Photos in this download that were downloaded before (#437). If the count can't be worked out, the download goes ahead as before.
  useEffect(() => {
    if (!pending.scope) return
    let live = true
    window.flickrAPI.alreadyDownloaded(pending.scope).then(f => { if (live) setFound(f) }).catch(() => {})
    // How big it is and whether it fits (#116). A few photos are asked of Flickr, so it takes a moment; the download can start meanwhile.
    setEstimating(true)
    window.flickrAPI.estimateDownload(pending.scope).then(e => { if (live) setEstimate(e) }).catch(() => {}).finally(() => { if (live) setEstimating(false) })
    return () => { live = false }
  }, [pending])

  const someDownloaded = found !== null && found.downloaded > 0
  // With Skip those, the size and time cover only what will download, and a download of nothing says so (3.26 UAT)
  // Scaled by the count the check looked at (an album's or the library's), not the photos on screen. Only an exact list of photos can have
  // nothing new: an album or the photostream is read from Flickr when it runs, so it may hold photos the library list doesn't yet (code review, 8 Dec).
  const lookedAt = found?.of ?? pending.photoCount + pending.videoCount
  const skipping = someDownloaded && skipDownloaded ? Math.min(found.downloaded, lookedAt) : 0
  const share = lookedAt > 0 ? (lookedAt - skipping) / lookedAt : 1
  const allSkipped = lookedAt > 0 && skipping >= lookedAt
  const nothingNew = allSkipped && !!pending.scope && 'photoIds' in pending.scope
  const willBytes = estimate?.bytes != null ? estimate.bytes * share : null
  const warning = estimate && !nothingNew ? spaceWarning(fitOf(willBytes, estimate.free), willBytes, estimate.free) : ''
  const handleConfirm = (): void => {
    pending.onConfirm(track, exportFormat, { skipDownloaded: someDownloaded && skipDownloaded, downloadedIds: someDownloaded ? found.ids : [] })
    onCancel()
  }

  const meta = settings?.metadata
  const folder = settings?.downloadFolder ?? ''
  const folderDisplay = folder.replace(/^\/Users\/[^/]+/, '~')
  const isFree = isFreeAccount(isPro, import.meta.env.DEV && settings?.devPretendFree === true)   // the switch in Settings pretends, in development builds only
  const { quality, callout } = limitNotice(isFree, settings?.downloadSize ?? 'original', SIZE_LABELS[settings?.downloadSize ?? 'original'] ?? 'Original')
  const totalCount = pending.photoCount + pending.videoCount

  return (
    <Dialog label="Confirm download" size="medium" onClose={onCancel} cardStyle={{ overflow: 'hidden' }}>

        <div style={s.header}>
          <h2 style={s.title}>Confirm download</h2>
          <CloseButton onClick={onCancel} />
        </div>

        <div style={s.body}>
          <p style={s.subject}>
            {pending.title}
            {' · '}
            {pending.photoCount > 0 && `${pending.photoCount.toLocaleString()} photo${pending.photoCount !== 1 ? 's' : ''}`}
            {pending.photoCount > 0 && pending.videoCount > 0 && ' · '}
            {pending.videoCount > 0 && `${pending.videoCount.toLocaleString()} video${pending.videoCount !== 1 ? 's' : ''}`}
            {totalCount === 0 && 'No items'}
          </p>
          {pending.note && <p style={s.countNote}>{pending.note}</p>}

          {someDownloaded && (
            <div style={s.downloadedBox} role="group" aria-label="Downloaded before">
              <p style={s.downloadedLine}>
                <b>{found.downloaded === (found.of ?? totalCount) ? `All ${found.downloaded.toLocaleString()}` : found.downloaded.toLocaleString()}</b>
                {found.downloaded === 1 && found.downloaded !== (found.of ?? totalCount) ? ' of these was downloaded before' : ' of these were downloaded before'}
                {placesLine(found, folder) ? `: ${placesLine(found, folder)}.` : '.'}
              </p>
              <div style={segGroup} role="radiogroup" aria-label="Photos downloaded before">
                <button style={{ ...segBtn, ...(skipDownloaded ? selectedOn : {}) }} role="radio" aria-checked={skipDownloaded} onClick={() => setSkipDownloaded(true)}>Skip those</button>
                <button style={{ ...segBtn, ...(!skipDownloaded ? selectedOn : {}) }} role="radio" aria-checked={!skipDownloaded} onClick={() => setSkipDownloaded(false)} title="Saves them again where this download saves. Files already there follow your “If file already exists” setting in Settings (skip, replace or keep both).">Download here too</button>
              </div>
            </div>
          )}

          <div style={s.summaryCard}>
            <div style={s.settingsRow}>
              <span style={s.settingLabel}>Quality</span>
              <span style={s.settingValue}>{quality}</span>
              <button style={s.changeLink} onClick={onOpenSettings}>Change</button>
            </div>
            {pending.scope && (
              <div style={s.settingsRow}>
                <span style={s.settingLabel}>Size</span>
                <span style={s.settingValue} title={estimate?.measured ? `Estimated from ${estimate.measured} of the photos${estimate.videosGuessed ? '; videos are a rough guess' : ''}` : undefined}>
                  {estimating ? 'Working out the size…'
                    : nothingNew ? 'Nothing new to download'
                    : allSkipped ? 'Nothing new, as far as your library list knows'   // an album or the photostream is checked against Flickr when it runs (walk, 8 Dec)
                    : estimate?.bytes != null ? `${aboutSize(estimate.bytes * share)}${estimate.free != null ? ` · ${freeText(estimate.free)}` : ''}`
                    : 'Couldn\u2019t work out the size'}
                </span>
              </div>
            )}
            {pending.scope && !estimating && estimate && !allSkipped && (
              <div style={s.settingsRow}>
                <span style={s.settingLabel}>Time</span>
                <span style={s.settingValue} title={estimate.seconds != null ? 'Worked out from how long your recent downloads took' : 'FlickrFetch times each download, and estimates from the last few'}>
                  {estimate.seconds != null ? `Estimated: ${durationText(estimate.seconds * share)}` : 'Estimated after your first download'}
                </span>
              </div>
            )}
            {folderDisplay && (
              <div style={{ ...s.settingsRow, marginBottom: 0 }}>
                <span style={s.settingLabel}>Save to</span>
                <span style={s.settingValue} title={folder}>{folderDisplay}</span>
                <button style={s.changeLink} onClick={onOpenSettings}>Change</button>
              </div>
            )}
          </div>

          {warning && <p style={s.spaceWarning} role="alert">{warning}</p>}
          {callout && <p style={s.limitNote} role="note">{callout}</p>}

          <div style={s.metaSection}>
            <p style={s.metaHeading}>Metadata embedding</p>
            {meta ? (() => {
              const onFields = META_FIELDS.filter(f => meta[f.key] as boolean).map(f => f.label)
              const offFields = META_FIELDS.filter(f => !(meta[f.key] as boolean)).map(f => f.label)
              return (
                <>
                  <p style={s.metaLine}>{onFields.length > 0 ? `Saved in each file: ${listOf(onFields)}.` : 'Nothing is saved in the files.'}</p>
                  {offFields.length > 0 && onFields.length > 0 && (
                    <p style={s.offFields}>Not saved: {listOf(offFields)}. <button style={s.changeLink} onClick={onOpenSettings}>Change</button></p>
                  )}
                </>
              )
            })() : (
              <p style={{ fontSize: '13px', color: 'var(--ff-text-secondary)', margin: 0 }}>Loading…</p>
            )}
          </div>
        </div>

        <p style={{ ...s.metaHeading, padding: '16px 16px 0', margin: 0 }}>Options</p>
        <div style={s.formatRow}>
          <span style={s.formatLabel}>Export as</span>
          <div style={segGroup} role="radiogroup" aria-label="Export as">
            <button style={{ ...segBtn, ...(exportFormat === 'files' ? selectedOn : {}) }} role="radio" aria-checked={exportFormat === 'files'} onClick={() => setExportFormat('files')}>Individual files</button>
            <button style={{ ...segBtn, ...(exportFormat === 'zip' ? selectedOn : {}) }} role="radio" aria-checked={exportFormat === 'zip'} onClick={() => setExportFormat('zip')}>ZIP archive</button>
          </div>
        </div>

        <div style={s.trackRow}>
          <label style={s.trackLabel}>
            <input
              type="checkbox"
              checked={track}
              onChange={e => setTrack(e.target.checked)}
              style={{ marginRight: 8, cursor: 'pointer', width: 15, height: 15 }}
            />
            Track this download in history
          </label>
        </div>

        <div style={s.footer}>
          <div style={s.footerBtns}>
            <button style={s.cancelBtn} onClick={onCancel}>Cancel</button>
            <button style={nothingNew ? { ...s.confirmBtn, opacity: 0.5, cursor: 'default' } : s.confirmBtn} disabled={nothingNew} onClick={handleConfirm}>
              {nothingNew ? 'Nothing new to download' : exportFormat === 'zip' ? 'Download as ZIP' : 'Start download'}
            </button>
          </div>
        </div>
</Dialog>
  )
}

const s: Record<string, React.CSSProperties> = {
  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '16px 16px 0',
  },
  title: { ...headingScreen },
  body: {
    padding: '16px 16px 0',
  },
  subject: { margin: 0, fontSize: 13, color: 'var(--ff-text-secondary)' },
  changeLink: { ...linkBtn, fontSize: 12, flexShrink: 0 },
  metaLine: { margin: '0 0 4px', fontSize: 13, color: 'var(--ff-text)', lineHeight: 1.5 },
  countLine: {
    margin: '0 0 4px', fontSize: '13px', color: 'var(--ff-text-secondary)',
  },
  downloadedBox: {
    marginTop: '12px', padding: '8px 12px', borderRadius: '8px', backgroundColor: 'var(--ff-tint)',
    display: 'flex', flexDirection: 'column' as const, gap: '8px', alignItems: 'flex-start',
  },
  downloadedLine: { margin: 0, fontSize: '13px', lineHeight: 1.5, color: 'var(--ff-text)' },
  countNote: {
    margin: '0 0 0', fontSize: '11px', color: 'var(--ff-text-secondary)',
  },
  spaceWarning: {
    fontSize: '12px', lineHeight: 1.5, color: 'var(--ff-warning-text)', backgroundColor: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: '8px', padding: '8px 12px', margin: '8px 0 0',
  },
  limitNote: {
    fontSize: '12px', lineHeight: 1.5, color: 'var(--ff-text-secondary)', backgroundColor: 'var(--ff-tint)', borderRadius: '8px', padding: '8px 12px', margin: '8px 0 0',
  },
  summaryCard: {
    backgroundColor: 'var(--ff-cream)', borderRadius: '8px', padding: '8px 12px',
    marginTop: '12px',
  },
  settingsRow: {
    display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '6px',
  },
  settingLabel: {
    fontSize: '12px', color: 'var(--ff-text-secondary)', width: '52px', flexShrink: 0,
  },
  settingValue: {
    fontSize: '14px', color: 'var(--ff-text)', fontWeight: '400', overflow: 'hidden',
    textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const, flex: 1,
  },
  metaSection: {
    marginTop: '16px', borderTop: '1px solid var(--ff-border)', paddingTop: '12px',
  },
  metaHeading: {
    margin: '0 0 8px', fontSize: '11px', fontWeight: '700', color: 'var(--ff-text-secondary)',
    textTransform: 'uppercase' as const, letterSpacing: '0.5px',
  },
  metaGrid: {
    display: 'grid', gridTemplateColumns: '1fr 1fr 1fr',
    gap: '6px 8px', marginBottom: '8px',
  },
  metaItem: {
    display: 'flex', alignItems: 'center', gap: '4px',
  },
  metaCheck: {
    fontSize: '12px', fontWeight: '700', flexShrink: 0,
  },
  metaLabel: {
    fontSize: '12px',
  },
  offFields: {
    margin: 0, fontSize: 12, color: 'var(--ff-text-secondary)', lineHeight: 1.4,
  },
  formatRow: {
    display: 'flex', alignItems: 'center', gap: '12px',
    padding: '12px 16px 0',
  },
  formatLabel: {
    fontSize: '13px', color: 'var(--ff-text-secondary)', fontWeight: '400', flexShrink: 0,
  },
  trackRow: {
    padding: '12px 16px 0',
  },
  trackLabel: {
    display: 'flex', alignItems: 'center', fontSize: 13, color: 'var(--ff-text)',
    cursor: 'pointer', fontWeight: '400',
  },
  footer: {
    display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
    padding: '12px 16px 16px', borderTop: '1px solid var(--ff-border)', marginTop: '12px',
  },
  footerBtns: {
    display: 'flex', gap: '8px',
  },
  cancelBtn: { ...quietBtn },
  confirmBtn: { ...primaryBtn },
}
