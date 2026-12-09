import React, { useState, useEffect, useRef } from 'react'
import { doThisSmallBtn, linkBtn, smallBtn } from '../ui/kit'
import Icon from '../ui/Icon'
import type { BatchProgress } from '../../shared/types'
import { smallerPart } from '../../shared/downloadLimits'
import { batchErrorText } from '../../shared/batchError'

interface DownloadQueueBarProps {
  progress: BatchProgress | null
  completedBatches?: BatchProgress[]
  onDismiss: () => void
  onStackedDismiss?: (idx: number) => void
  onDismissAll?: () => void
  onShowSmaller?: () => void    // opens the list of photos saved smaller than the original (free accounts, #126)
}

const TOAST_MS = 2500
const CANCEL_DISMISS_MS = 10000

// Try the photos that failed again, into the folder the first try used (a ZIP goes back into a ZIP; the name on the bar is only a label)
function retryFailed(b: BatchProgress): void {
  const photos = b.failedPhotos ?? []
  const title = `Try again: ${b.albumTitle}`
  if (b.discoverFolder) void window.flickrAPI.retryDiscoverSelectedBatch(photos, title, b.discoverFolder)
  else if (b.saveFolder) void window.flickrAPI.retrySelectedBatch(photos, title, b.saveFolder)
  else {
    const name = b.albumTitle.replace(/ \(\d+ (?:selected|shown)\)$/, '')
    void window.flickrAPI.startSelectedBatch(photos, title, true, b.zipMode, name === 'Photostream' ? '' : name)
  }
}

export default function DownloadQueueBar({ progress, completedBatches = [], onDismiss, onStackedDismiss, onDismissAll, onShowSmaller }: DownloadQueueBarProps): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [folderPath, setFolderPath] = useState<string | null>(null)
  const [expandedFailures, setExpandedFailures] = useState<Set<string>>(new Set())

  const toggleFailures = (key: string): void =>
    setExpandedFailures(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Auto-expand and reset folder when a new batch starts
  useEffect(() => {
    if (progress?.allTitles && progress.allTitles.length > 0) {
      setExpanded(true)
      setCancelling(false)
      setFolderPath(null)
    }
  }, [progress?.allTitles])

  // Persist folder path — only update when non-null; never clear it
  useEffect(() => {
    if (progress?.latestFilePath) {
      setFolderPath(progress.latestFilePath.substring(0, progress.latestFilePath.lastIndexOf('/')))
    }
  }, [progress?.latestFilePath])

  // Toast (not expand) when another batch is queued
  const prevQueuedCount = useRef(0)
  useEffect(() => {
    const count = progress?.queuedCount ?? 0
    if (count > prevQueuedCount.current) {
      const queued = progress?.queuedAlbums ?? []
      const newest = queued[queued.length - 1]
      setToastMsg(newest ? `Queued: ${newest.title}` : 'Added to queue')
      if (toastTimer.current) clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(() => setToastMsg(null), TOAST_MS)
    }
    prevQueuedCount.current = count
  }, [progress?.queuedCount, progress?.queuedAlbums])

  // Clear cancelling once cancelled status lands
  useEffect(() => {
    if (progress?.status === 'cancelled') setCancelling(false)
  }, [progress?.status])

  // Auto-dismiss after cancelled — always, at 6s
  useEffect(() => {
    if (progress?.status === 'cancelled') {
      if (dismissTimer.current) clearTimeout(dismissTimer.current)
      dismissTimer.current = setTimeout(onDismiss, CANCEL_DISMISS_MS)
    }
    return () => { if (dismissTimer.current) clearTimeout(dismissTimer.current) }
  }, [progress?.status, onDismiss])

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
      if (dismissTimer.current) clearTimeout(dismissTimer.current)
    }
  }, [])

  const status = progress?.status ?? null
  const current = progress?.current ?? 0
  const total = progress?.total ?? 0
  const albumTitle = progress?.albumTitle ?? ''
  const activeTitle = progress?.activeTitle ?? ''
  const skipped = progress?.skippedCount ?? 0
  const sizeUnavailable = progress?.skippedSizeUnavailableCount ?? 0
  const failed = progress?.failedCount ?? 0
  const gone = progress?.gonePhotos?.length ?? 0   // no longer on Flickr (#425)
  const smartFiltered = progress?.smartFilteredCount ?? 0
  const downloaded = total - skipped - sizeUnavailable - failed - gone
  const percent = total > 0 ? Math.round((current / total) * 100) : 0
  const isRunning = status === 'running'
  const isDone = status === 'done'
  const isCancelled = status === 'cancelled'
  const isError = status === 'error'   // the download could not start (for example Flickr did not answer while the album was being read)
  const isPaused = progress?.paused ?? false
  const doneWithIssues = isDone && (skipped > 0 || sizeUnavailable > 0 || failed > 0 || gone > 0)

  // Color-coded left border by status
  const borderColor = isPaused ? 'var(--ff-warning)'
    : isRunning ? 'var(--ff-pink)'
    : doneWithIssues ? 'var(--ff-warning)'
    : isDone ? 'var(--ff-success)'
    : isCancelled ? 'var(--ff-warning)'
    : isError ? 'var(--ff-error)'
    : completedBatches.length > 0 ? (((completedBatches[0].skippedCount ?? 0) + (completedBatches[0].skippedSizeUnavailableCount ?? 0) + (completedBatches[0].failedCount ?? 0) + (completedBatches[0].gonePhotos?.length ?? 0)) > 0 ? 'var(--ff-warning)' : 'var(--ff-success)')
    : 'transparent'

  const handleCancel = (): void => {
    setCancelling(true)
    window.flickrAPI.cancelBatch()
  }

  const handlePause = (): void => window.flickrAPI.pauseBatch()
  const handleResume = (): void => window.flickrAPI.resumeBatch()

  const handleDismiss = (): void => {
    if (dismissTimer.current) clearTimeout(dismissTimer.current)
    onDismiss()
  }

  return (
    <div style={styles.wrapper}>

      {/* Toast: brief confirmation when a batch is queued */}
      {toastMsg && (
        <div style={styles.toast}>{toastMsg}</div>
      )}

      {/* Expanded panel: batch-level checklist */}
      {expanded && (
        <div style={styles.panel}>

          {/* Completed/failed batches (top — history) */}
          {completedBatches.length > 0 && (
            <>
              {[...completedBatches].reverse().map((b, reversedIdx) => {
                const i = completedBatches.length - 1 - reversedIdx
                const bSkipped = b.skippedCount ?? 0
                const bSizeUnavailable = b.skippedSizeUnavailableCount ?? 0
                const bFailed = b.failedCount ?? 0
                const bGone = b.gonePhotos?.length ?? 0
                const bSmartFiltered = b.smartFilteredCount ?? 0
                const bDownloaded = (b.total ?? 0) - bSkipped - bSizeUnavailable - bFailed - bGone
                const bHasIssues = bSkipped > 0 || bSizeUnavailable > 0 || bFailed > 0 || bGone > 0
                const bFolder = b.latestFilePath ? b.latestFilePath.substring(0, b.latestFilePath.lastIndexOf('/')) : null
                const bParts = [`${bDownloaded.toLocaleString()} saved`]
                if (bSkipped > 0) bParts.push(`${bSkipped.toLocaleString()} already in the folder`)
                if (bSizeUnavailable > 0) bParts.push(`${bSizeUnavailable.toLocaleString()} not available from Flickr`)
                if (bFailed > 0) bParts.push(`${bFailed.toLocaleString()} failed`)
                if (bGone > 0) bParts.push(`${bGone.toLocaleString()} no longer on Flickr`)
                const bSmaller = smallerPart(b.smallerCount)
                if (bSmaller) bParts.push(bSmaller)
                if (bSmartFiltered > 0) bParts.push(`${bSmartFiltered.toLocaleString()} already downloaded`)
                if (b.completedAt) bParts.push(new Date(b.completedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
                return (
                  <div key={i} style={styles.batchRow}>
                    <span style={bHasIssues && bDownloaded === 0 ? styles.dotFailed : bHasIssues ? styles.dotSkipped : styles.dotDone}>{bHasIssues ? <Icon name="warning" /> : <Icon name="check" />}</span>
                    <div style={styles.batchInfo}>
                      <div style={styles.batchTitleRow}>
                        <span style={styles.batchTitle}>{b.albumTitle}</span>
                        {bFolder && (
                          <button style={styles.finderLink} onClick={() => window.flickrAPI.showInFinder(bFolder)}>
                            Show in Finder
                          </button>
                        )}
                        {bSmaller && onShowSmaller && <button style={styles.finderLink} onClick={onShowSmaller} title="Opens Health Check > Backup > Saved smaller than the original">See the list</button>}
                      </div>
                      <span style={styles.batchMeta}>{bParts.join(' · ')}</span>
                      {(b.failedPhotos ?? []).length > 0 && (
                        <>
                          <button style={styles.failureToggle} onClick={() => toggleFailures(`stacked-${i}`)}>
                            <Icon name={expandedFailures.has(`stacked-${i}`) ? 'chevronDown' : 'chevronRight'} /> See {b.failedPhotos!.length} failed
                          </button>
                          {expandedFailures.has(`stacked-${i}`) && (
                            <div style={styles.failureList}>
                              {b.failedPhotos!.map((p, pi) => (
                                <div key={pi} style={styles.failureItem}><Icon name="close" /> {p.title}</div>
                              ))}
                            </div>
                          )}
                          <button
                            style={styles.retryBtn}
                            onClick={() => retryFailed(b)}
                          >
                            Try {b.failedPhotos!.length} failed again
                          </button>
                        </>
                      )}
                    </div>
                    <button style={styles.removeQueueBtn} title="Dismiss" onClick={() => onStackedDismiss?.(i)}><Icon name="close" /></button>
                  </div>
                )
              })}
              {((progress?.queuedAlbums ?? []).length > 0 || progress !== null) && <div style={styles.divider} />}
            </>
          )}

          {/* Queued batches (middle — up next) */}
          {(progress?.queuedAlbums ?? []).length > 0 && (
            <>
              {(progress?.queuedAlbums ?? []).map((album, i) => {
                const parts: string[] = []
                if (album.photoCount) parts.push(`${album.photoCount.toLocaleString()} photo${album.photoCount !== 1 ? 's' : ''}`)
                if (album.videoCount) parts.push(`${album.videoCount.toLocaleString()} video${album.videoCount !== 1 ? 's' : ''}`)
                return (
                  <div key={i} style={styles.batchRow}>
                    <span style={styles.dotQueued}>○</span>
                    <div style={styles.batchInfo}>
                      <span style={styles.batchTitleQueued}>{album.title}</span>
                      {parts.length > 0 && <span style={styles.batchMeta}>{parts.join(' · ')}</span>}
                    </div>
                    <button
                      style={styles.removeQueueBtn}
                      title="Remove from queue"
                      onClick={() => window.flickrAPI.removeFromQueue(album.id)}
                    ><Icon name="close" /></button>
                  </div>
                )
              })}
              {progress !== null && <div style={styles.divider} />}
            </>
          )}

          {/* Active batch (bottom — closest to status bar) */}
          {progress !== null && (
            <div style={styles.batchRow}>
              <span style={isRunning ? styles.dotActive : (isDone && doneWithIssues && downloaded === 0) ? styles.dotFailed : (isDone && doneWithIssues) ? styles.dotSkipped : isDone ? styles.dotDone : isError ? styles.dotFailed : styles.dotCancelled}>
                {(isDone && doneWithIssues) ? <Icon name="warning" /> : isDone ? <Icon name="check" /> : isCancelled ? <Icon name="close" /> : isError ? <Icon name="warning" /> : <Icon name="arrowRight" />}
              </span>
              <div style={styles.batchInfo}>

                <div style={styles.batchTitleRow}>
                  <span style={styles.batchTitle}>{albumTitle}</span>
                  {folderPath && (
                    <button
                      style={styles.finderLink}
                      onClick={() => window.flickrAPI.showInFinder(folderPath)}
                    >
                      Show in Finder
                    </button>
                  )}
                </div>
                <span style={styles.batchMeta}>
                  {isRunning && `${current.toLocaleString()} of ${total.toLocaleString()}`}
                  {isDone && (() => {
                    const parts: string[] = [`${downloaded.toLocaleString()} saved`]
                    if (skipped > 0) parts.push(`${skipped.toLocaleString()} already in the folder`)
                    if (sizeUnavailable > 0) parts.push(`${sizeUnavailable.toLocaleString()} not available from Flickr`)
                    if (failed > 0) parts.push(`${failed.toLocaleString()} failed`)
                    if (gone > 0) parts.push(`${gone.toLocaleString()} no longer on Flickr`)
                    if (smartFiltered > 0) parts.push(`${smartFiltered.toLocaleString()} already downloaded`)
                    return parts.join(' · ')
                  })()}
                  {isCancelled && `${current.toLocaleString()} of ${total.toLocaleString()} before cancel`}
                  {isError && batchErrorText(progress?.error)}
                </span>
                {/* Live filename ticker */}
                {isRunning && activeTitle && (
                  <span style={styles.activeTicker}><Icon name="arrowDown" /> {activeTitle}</span>
                )}
                {/* Failure list for current batch (shown after done) */}
                {isDone && (progress?.failedPhotos ?? []).length > 0 && (
                  <>
                    <button style={styles.failureToggle} onClick={() => toggleFailures('current')}>
                      <Icon name={expandedFailures.has('current') ? 'chevronDown' : 'chevronRight'} /> See {progress!.failedPhotos!.length} failed
                    </button>
                    {expandedFailures.has('current') && (
                      <div style={styles.failureList}>
                        {progress!.failedPhotos!.map((p, i) => (
                          <div key={i} style={styles.failureItem}><Icon name="close" /> {p.title}</div>
                        ))}
                      </div>
                    )}
                    <button
                      style={styles.retryBtn}
                      onClick={() => retryFailed(progress!)}
                    >
                      Try {progress!.failedPhotos!.length} failed again
                    </button>
                  </>
                )}
              </div>
              {(isDone || isCancelled || isError) && !cancelling && (
                <button style={styles.removeQueueBtn} title="Dismiss" onClick={handleDismiss}><Icon name="close" /></button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bottom bar */}
      <div style={{ ...styles.bar, borderLeft: `4px solid ${borderColor}` }}>
        <div style={styles.left}>
          <button style={styles.expandBtn} onClick={() => setExpanded((v) => !v)} title={expanded ? 'Collapse' : 'Expand'}>
            <Icon name={expanded ? 'chevronDown' : 'chevronRight'} />
          </button>
          {isRunning && (
            <div style={styles.progressTrack}>
              <div style={{ ...styles.progressFill, width: `${percent}%` }} />
            </div>
          )}
          <div style={styles.labelCol}>
            <span style={styles.labelPrimary}>
              {cancelling && 'Cancelling…'}
              {!cancelling && isRunning && `${isPaused ? '⏸ ' : ''}${current.toLocaleString()} of ${total.toLocaleString()}${progress?.queuedCount ? ` · +${progress.queuedCount} queued` : ''}`}
              {!cancelling && isDone && (() => {
                const parts: string[] = [`${downloaded.toLocaleString()} saved`]
                if (skipped > 0) parts.push(`${skipped.toLocaleString()} already in the folder`)
                if (sizeUnavailable > 0) parts.push(`${sizeUnavailable.toLocaleString()} not available from Flickr`)
                if (failed > 0) parts.push(`${failed.toLocaleString()} failed`)
                const sm = smallerPart(progress?.smallerCount)
                if (sm) parts.push(sm)
                if (smartFiltered > 0) parts.push(`${smartFiltered.toLocaleString()} already downloaded`)
                return parts.join(' · ')
              })()}
              {!cancelling && isCancelled && `Canceled · ${current.toLocaleString()} of ${total.toLocaleString()}`}
              {!cancelling && isError && 'Couldn\'t start this download'}
              {!progress && completedBatches.length > 0 && (() => {
                const newest = completedBatches[0]
                const ns = newest.skippedCount ?? 0
                const nsu = newest.skippedSizeUnavailableCount ?? 0
                const nf = newest.failedCount ?? 0
                const ng = newest.gonePhotos?.length ?? 0
                const nsf = newest.smartFilteredCount ?? 0
                const nd = (newest.total ?? 0) - ns - nsu - nf - ng
                const parts = [`${nd.toLocaleString()} saved`]
                if (ns > 0) parts.push(`${ns.toLocaleString()} already in the folder`)
                if (nsu > 0) parts.push(`${nsu.toLocaleString()} not available from Flickr`)
                if (nf > 0) parts.push(`${nf.toLocaleString()} failed`)
                if (ng > 0) parts.push(`${ng.toLocaleString()} no longer on Flickr`)
                const nsm = smallerPart(newest.smallerCount)
                if (nsm) parts.push(nsm)
                if (nsf > 0) parts.push(`${nsf.toLocaleString()} already downloaded`)
                return parts.join(' · ')
              })()}
            </span>
            {!cancelling && (() => {
              const name = (isRunning || isDone || isCancelled || isError) ? albumTitle
                : (!progress && completedBatches.length > 0) ? completedBatches[0].albumTitle
                : null
              return name ? <span style={styles.labelSecondary}>{name}</span> : null
            })()}
            {!cancelling && isRunning && isPaused && progress?.pausedReason === 'busy' && (
              <span role="status" style={{ ...styles.labelSecondary, color: 'var(--ff-warning-text)' }}>Paused: Flickr keeps saying it&apos;s busy. Resume in a few minutes</span>
            )}
            {!cancelling && isRunning && isPaused && progress?.pausedReason === 'disk' && (
              <span role="status" style={{ ...styles.labelSecondary, color: 'var(--ff-warning-text)' }}>Paused: less than 5 GB is free on this disk. Free up space, then Resume</span>
            )}
          </div>
        </div>
        <div style={styles.right}>
          {isRunning && !isPaused && !cancelling && (
            <button style={styles.pauseBtn} onClick={handlePause}>Pause</button>
          )}
          {isPaused && (
            <button style={styles.resumeBtn} onClick={handleResume}>Resume</button>
          )}
          {isRunning && !cancelling && (progress?.queuedCount ?? 0) > 0 && (
            <button style={styles.skipBtn} onClick={() => window.flickrAPI.skipBatch()}>
              Skip to next
            </button>
          )}
          {(isRunning || cancelling) && (
            <button style={styles.cancelBtn} onClick={handleCancel} disabled={cancelling}>
              {cancelling ? 'Cancelling…' : (progress?.queuedCount ?? 0) > 0 ? 'Cancel all' : 'Cancel'}
            </button>
          )}
          {isError && (
            <button style={styles.finderLinkBar} onClick={handleDismiss}>Dismiss</button>
          )}
          {(isDone || isCancelled) && !cancelling && folderPath && (
            <button style={styles.finderLinkBar} onClick={() => window.flickrAPI.showInFinder(folderPath)}>
              Show in Finder
            </button>
          )}
          {onShowSmaller && !cancelling && (isDone ? (progress?.smallerCount ?? 0) > 0 : !progress && (completedBatches[0]?.smallerCount ?? 0) > 0) && (
            <button style={styles.finderLinkBar} onClick={onShowSmaller} title="Opens Health Check > Backup > Saved smaller than the original">See the list</button>
          )}
          {completedBatches.length > 0 && (
            <button style={styles.dismissAllBtn} onClick={onDismissAll}>Clear completed</button>
          )}
        </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrapper: {
    flexShrink: 0,
    borderTop: '1px solid var(--ff-line-strong)',
    backgroundColor: 'var(--ff-cream)'
  },
  toast: {
    padding: '6px 16px',
    fontSize: '12px',
    fontWeight: '400',
    color: 'var(--ff-text-secondary)',
    backgroundColor: 'var(--ff-surface)',
    borderBottom: '1px solid var(--ff-border)'
  },
  bar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '8px 16px',
    gap: '12px'
  },
  left: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flex: 1,
    minWidth: 0
  },
  expandBtn: {
    background: 'none',
    border: '1px solid var(--ff-line-strong)',
    borderRadius: '6px',
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    padding: '2px 8px',
    flexShrink: 0,
    fontWeight: '400'
  },
  progressTrack: {
    width: '120px',
    height: '6px',
    backgroundColor: 'var(--ff-line-strong)',
    borderRadius: '4px',
    overflow: 'hidden',
    flexShrink: 0
  },
  progressFill: {
    height: '100%',
    backgroundColor: 'var(--ff-pink)',
    borderRadius: '4px',
    transition: 'width 0.3s ease'
  },
  labelCol: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '2px'
  },
  labelPrimary: {
    fontSize: '13px',
    fontWeight: '400',
    color: 'var(--ff-text)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  labelSecondary: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  right: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0
  },
  pauseBtn: { ...smallBtn },
  resumeBtn: {
    background: 'none',
    border: '1px solid var(--ff-warning)',
    borderRadius: '6px',
    fontSize: '12px',
    color: 'var(--ff-warning-text)',
    cursor: 'pointer',
    padding: '4px 12px',
    fontWeight: '400'
  },
  skipBtn: { ...smallBtn },
  cancelBtn: {
    background: 'none',
    border: '1px solid var(--ff-error)',
    borderRadius: '6px',
    fontSize: '12px',
    color: 'var(--ff-error)',
    cursor: 'pointer',
    padding: '4px 12px'
  },
  dismissBtn: {
    background: 'none',
    border: 'none',
    fontSize: '14px',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    padding: '2px 4px',
    lineHeight: 1
  },
  panel: {
    borderTop: '1px solid var(--ff-border)',
    backgroundColor: 'var(--ff-surface)',
    maxHeight: '280px',
    overflowY: 'auto'
  },
  batchRow: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    padding: '12px 16px'
  },
  dotActive: {
    fontSize: '14px',
    color: 'var(--ff-pink)',
    flexShrink: 0,
    marginTop: '2px',
    fontWeight: '700'
  },
  dotDone: {
    fontSize: '13px',
    color: 'var(--ff-success)',
    flexShrink: 0,
    marginTop: '2px'
  },
  dotCancelled: {
    fontSize: '13px',
    color: 'var(--ff-warning-text)',
    flexShrink: 0,
    marginTop: '2px'
  },
  dotSkipped: {
    fontSize: '13px',
    color: 'var(--ff-warning-text)',
    flexShrink: 0,
    marginTop: '2px'
  },
  dotFailed: {
    fontSize: '13px',
    color: 'var(--ff-error)',
    flexShrink: 0,
    marginTop: '2px'
  },
  dotQueued: {
    fontSize: '13px',
    color: 'var(--ff-text-muted)',
    flexShrink: 0,
    marginTop: '2px'
  },
  batchInfo: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    minWidth: 0,
    flex: 1
  },
  batchTitleRow: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '8px'
  },
  batchTitle: {
    fontSize: '13px',
    fontWeight: '700',
    color: 'var(--ff-text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    flex: 1,
    minWidth: 0
  },
  batchTitleQueued: {
    fontSize: '13px',
    fontWeight: '400',
    color: 'var(--ff-text-secondary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  batchMeta: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)'
  },
  activeTicker: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  finderLink: { ...linkBtn, fontSize: '11px', flexShrink: 0, whiteSpace: 'nowrap' },
  finderLinkBar: { ...doThisSmallBtn, flexShrink: 0, whiteSpace: 'nowrap' },
  removeQueueBtn: {
    background: 'none',
    border: 'none',
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
    cursor: 'pointer',
    padding: '4px 8px',
    flexShrink: 0,
    lineHeight: 1,
    borderRadius: '4px',
    minWidth: '28px'
  },
  dismissAllBtn: { ...smallBtn },
  divider: {
    height: '1px',
    backgroundColor: 'var(--ff-grey-100)',
    margin: '0 16px'
  },
  failureToggle: {
    background: 'none',
    border: 'none',
    fontSize: '11px',
    color: 'var(--ff-warning-text)',
    cursor: 'pointer',
    padding: '2px 0',
    textAlign: 'left' as const
  },
  failureList: {
    marginTop: '2px',
    marginBottom: '4px'
  },
  failureItem: {
    fontSize: '11px',
    color: 'var(--ff-warning-text)',
    padding: '0px 0'
  },
  retryBtn: {
    background: 'none',
    border: '1px solid var(--ff-warning)',
    borderRadius: '6px',
    fontSize: '11px',
    color: 'var(--ff-warning-text)',
    cursor: 'pointer',
    padding: '2px 8px',
    marginTop: '4px',
    display: 'inline-block' as const
  }
}
