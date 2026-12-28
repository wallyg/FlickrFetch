import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import { quietBtn, primaryBtn, headingDialog, linkBtn } from '../ui/kit'
import { countOf } from '../../shared/counts'
import type { DataBackupInspect } from '../../shared/types'

// Back up and restore your FlickrFetch data (#578, decided 15 Dec with Clara and Vera). Both boxes open from Settings › General › Your data on
// this Mac; Back up also from the remove-data step ("Save a backup first…"), Restore also from Health Check's first screen on a new Mac.

export const OPEN_BACKUP = 'ff-open-backup'
export const OPEN_RESTORE = 'ff-open-restore'

export function BackupDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [withLocation, setWithLocation] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ path: string } | null>(null)
  const [error, setError] = useState('')
  const save = async (): Promise<void> => {
    setBusy(true); setError('')
    const r = await window.flickrAPI.saveDataBackup(withLocation).catch(() => ({ error: 'Couldn\'t save the backup.' }))
    setBusy(false)
    if (!r) return
    if ('error' in r) setError(r.error); else setDone({ path: r.path })
  }
  return (
    <Dialog label="Back up your FlickrFetch data" size="medium" onClose={() => { if (!busy) onClose() }} cardStyle={{ padding: 24 }}>
      <p style={styles.title}>Back up your FlickrFetch data</p>
      {done ? (
        <>
          <p style={styles.body}>Saved {done.path.split('/').pop()}. Keep it somewhere safe, like another drive. To bring it back, use Restore from a backup in Settings › General.</p>
          <div style={styles.actions}>
            <button style={linkBtn} onClick={() => window.flickrAPI.showInFinder(done.path)}>Show in Finder</button>
            <span style={styles.spacer} />
            <button style={primaryBtn} onClick={onClose}>Done</button>
          </div>
        </>
      ) : (
        <>
          <p style={styles.body}>Saves one file you can restore on this Mac or another one. It holds your library list: FlickrFetch&rsquo;s copy of the titles, descriptions, tags, dates, albums and places for every photo in your Flickr account. It also holds things FlickrFetch can&rsquo;t get back from Flickr: your Health Check marks and reasons, spelling words, edit history, download record, library history and the rules you wrote in My audits.</p>
          <p style={styles.body}>It never holds your photos, your sign-in or the Flickr key you added in Settings. It does hold your titles and descriptions, including those on private photos, so keep the file somewhere only you can open.</p>
          <label style={styles.check}>
            <input type="checkbox" checked={withLocation} onChange={e => setWithLocation(e.target.checked)} />
            Include where my photos were taken
          </label>
          <p style={{ ...styles.body, marginTop: -8 }}>This adds where each photo was taken, including private ones, which can show where you live or work. If you leave it off and later restore this backup, press the Library button at the top of Health Check, then choose Rebuild from scratch to get the places back from Flickr.</p>
          {error && <p style={styles.error} role="alert">{error}</p>}
          <div style={styles.actions}>
            <span style={styles.spacer} />
            <button style={quietBtn} onClick={onClose} disabled={busy}>Cancel</button>
            <button style={primaryBtn} onClick={() => void save()} disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Save backup…'}</button>
          </div>
        </>
      )}
    </Dialog>
  )
}

const day = (t: number): string => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })   // the same style as Settings

export function RestoreDialog({ onClose }: { onClose: () => void }): React.JSX.Element | null {
  const [info, setInfo] = useState<DataBackupInspect | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ savedCurrent: string; auditsFolder: string | null } | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [cancelFocused, setCancelFocused] = useState(false)
  const asked = useRef(false)
  useEffect(() => {
    if (asked.current) return
    asked.current = true
    void window.flickrAPI.inspectDataBackup().then(r => {
      if (!r) { onClose(); return }
      if ('error' in r) setError(r.error); else setInfo(r)
    }).catch(() => setError('Couldn\'t read that file.'))
  }, [onClose])
  // Cancel is selected, so Return never replaces anything by accident
  useEffect(() => { if (info && !done) { cancelRef.current?.focus(); setCancelFocused(document.activeElement === cancelRef.current) } }, [info, done])
  const close = (): void => { if (busy) return; void window.flickrAPI.cancelDataRestore(); onClose() }
  const restore = async (): Promise<void> => {
    setBusy(true); setError('')
    const r = await window.flickrAPI.restoreDataBackup().catch(() => ({ error: 'Couldn\'t restore that backup.' }))
    setBusy(false)
    if ('error' in r) setError(r.error); else setDone({ savedCurrent: r.savedCurrent, auditsFolder: r.auditsFolder })
  }
  if (!info && !error) return null   // the file picker is open
  const b = info?.backup, c = info?.current
  const row = (label: string, backup: string, now: string): React.JSX.Element => (
    <tr><td style={styles.cellLabel}>{label}</td><td style={styles.cell}>{backup}</td><td style={styles.cell}>{now}</td></tr>
  )
  return (
    <Dialog label="Restore from a backup" size="wide" onClose={close} cardStyle={{ padding: 24 }}>
      <p style={styles.title}>{done ? 'Restored' : 'Restore from this backup?'}</p>
      {done ? (
        <>
          <p style={styles.body}>Your FlickrFetch data is restored from the backup made on {info ? day(info.backup.createdAt) : 'that day'}. What was here before is saved as {done.savedCurrent.split('/').pop()}. <button style={styles.inlineLink} onClick={() => window.flickrAPI.showInFinder(done.savedCurrent)}>Show in Finder</button></p>
          {done.auditsFolder && <p style={styles.body}>The rules you wrote in My audits are in a new folder, so nothing was written over. <button style={styles.inlineLink} onClick={() => window.flickrAPI.showInFinder(done.auditsFolder!)}>Show in Finder</button></p>}
          <p style={styles.body}>To pick up anything that changed on Flickr since the backup was made, press the Library button at the top of Health Check and choose Rebuild from scratch.</p>
          <div style={styles.actions}><span style={styles.spacer} /><button style={primaryBtn} onClick={() => window.location.reload()}>Done</button></div>
        </>
      ) : b && c ? (
        <>
          <p style={styles.body}>This replaces your FlickrFetch data for {b.username || 'this account'} (library list, Health Check marks, edit history, download record and library history) with the backup made on {day(b.createdAt)}. Your downloaded photos and your download folder don&rsquo;t change; your Health Check settings come back as they were. First, FlickrFetch saves what&rsquo;s here now as a backup in the Backups folder inside your FlickrFetch download folder. Nothing changes on Flickr.</p>
          <table style={styles.table}>
            <thead><tr><th style={styles.cellLabel} /><th style={styles.head}>In the backup</th><th style={styles.head}>On this Mac now</th></tr></thead>
            <tbody>
              {row('Library list', countOf(b.photos, 'photo'), countOf(c.photos, 'photo'))}
              {row('Health Check marks', countOf(b.fineMarks, 'mark'), countOf(c.fineMarks, 'mark'))}
              {row('Edit history', countOf(b.edits, 'edit'), countOf(c.edits, 'edit'))}
              {row('Download record', countOf(b.downloads, 'photo'), countOf(c.downloads, 'photo'))}
              {row('Library history', countOf(b.historyDays, 'day'), countOf(c.historyDays, 'day'))}
            </tbody>
          </table>
          <p style={styles.body}>{b.withLocation ? 'The backup includes where your photos were taken.' : 'The backup leaves out where your photos were taken. To read that from Flickr again, choose Rebuild from scratch afterward; the next screen says where it is.'} Edits waiting in the queue on this Mac are taken out of it, and aren&rsquo;t made. Tag edits in the backup stay in your edit history, but you can&rsquo;t undo them, or finish ones that stopped partway. If you fixed many titles at once, they stay as they are on Flickr, but you can&rsquo;t undo them all together any more, or resume a fix you paused.{b.auditFiles ? ' Its My audits rule files go into a new folder, never over the ones you have.' : ''}</p>
          {error && <p style={styles.error} role="alert">{error}</p>}
          <div style={styles.actions}>
            <span style={styles.spacer} />
            <button ref={cancelRef} style={{ ...quietBtn, ...(cancelFocused ? styles.focusRing : {}) }} onFocus={() => setCancelFocused(true)} onBlur={() => setCancelFocused(false)} onClick={close} disabled={busy}>Cancel</button>
            <button style={styles.destructive} onClick={() => void restore()} disabled={busy} aria-busy={busy}>{busy ? 'Restoring…' : 'Restore'}</button>
          </div>
        </>
      ) : (
        <>
          <p style={styles.error} role="alert">{error}</p>
          <div style={styles.actions}><span style={styles.spacer} /><button style={quietBtn} onClick={close}>Close</button></div>
        </>
      )}
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  title: { ...headingDialog, margin: '0 0 8px' },
  body: { fontSize: 13, color: 'var(--ff-text-secondary)', lineHeight: 1.5, margin: '0 0 12px' },
  check: { display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: 'var(--ff-text)', margin: '0 0 12px' },
  error: { fontSize: 13, color: 'var(--ff-error)', lineHeight: 1.5, margin: '0 0 12px' },
  actions: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 16 },
  spacer: { flex: 1 },
  inlineLink: { ...linkBtn, fontSize: 13, padding: 0 },
  focusRing: { outline: '2px solid var(--ff-blue)', outlineOffset: 2 },
  destructive: { background: 'var(--ff-error)', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 14, fontWeight: 700, color: 'var(--ff-white)', cursor: 'pointer' },
  table: { borderCollapse: 'collapse', fontSize: 13, margin: '0 0 12px', width: '100%' },
  head: { textAlign: 'left', fontWeight: 700, color: 'var(--ff-navy)', padding: '4px 12px 4px 0' },
  cellLabel: { textAlign: 'left', color: 'var(--ff-text-secondary)', padding: '4px 12px 4px 0', fontWeight: 400 },
  cell: { color: 'var(--ff-text)', padding: '4px 12px 4px 0' },
}
