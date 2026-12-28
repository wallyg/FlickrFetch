import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import { quietBtn, headingDialog, linkBtn } from '../ui/kit'
import type { SignOutRunning } from '../../shared/types'
import { OPEN_BACKUP } from './DataBackupDialogs'

// The Sign out box (#538, decided 15 Dec with Vera and Clara). Plain Sign out keeps this account's data on the Mac, so it's there when you sign
// back in; nothing can change your Flickr while you're signed out. "Sign out and remove my data…" opens a second step that names everything
// that goes and what stays, with Cancel focused. The box says what signing out will stop, and stays open, saying "Signing out…", until it has.
// The Mac menu's Sign Out and Settings › General › Your data on this Mac open this same box.

const FLICKR_APPS = 'https://www.flickr.com/services/auth/list.gne'
export const OPEN_REMOVE_DATA = 'ff-open-remove-data'   // Settings asks for the remove step

// What signing out stops, in one sentence; a running tag edit gets its own (it pauses, it doesn't stop). Paige's cold read, 3.33
function stops(r: SignOutRunning | null): string[] {
  if (!r) return []
  const out: string[] = []
  const n = r.waiting.toLocaleString('en-US')
  if (r.download) out.push(r.waiting > 0 ? `the download that’s running and the ${n} waiting` : 'the download that’s running')
  else if (r.waiting > 0) out.push(r.waiting === 1 ? 'the download that’s waiting' : `the ${n} downloads waiting`)
  if (r.textSaving) out.push('the title or description being saved')
  if (r.keptReading) out.push('reading someone’s list of photos')
  return out
}
const joined = (list: string[]): string => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`)

export default function SignOutDialog({ username, startAt = 'choose', onClose, onSignOut }: {
  username: string
  startAt?: 'choose' | 'remove'
  onClose: () => void
  onSignOut: (removeData: boolean) => Promise<void>
}): React.JSX.Element {
  const [step, setStep] = useState<'choose' | 'remove'>(startAt)
  const [running, setRunning] = useState<SignOutRunning | null>(null)
  const [going, setGoing] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [cancelFocused, setCancelFocused] = useState(false)   // shown even when the box opened from a click, so Return = Cancel is visible (3.33 UAT)
  useEffect(() => { void window.flickrAPI.signOutRunning().then(setRunning).catch(() => undefined) }, [])
  // The remove step starts on Cancel, so Return never removes anything by accident
  useEffect(() => { if (step === 'remove') { cancelRef.current?.focus(); setCancelFocused(document.activeElement === cancelRef.current) } }, [step])

  const go = async (removeData: boolean): Promise<void> => {
    if (going) return
    setGoing(true)
    await onSignOut(removeData)   // the window moves to the sign-in screen when this finishes
  }
  const close = (): void => { if (!going) onClose() }
  const list = stops(running), edits = running?.edits

  if (step === 'remove') {
    return (
      <Dialog label="Sign out and remove your data" size="medium" onClose={close} cardStyle={{ padding: 24 }}>
        <p style={styles.title}>Sign out and remove your data from this Mac?</p>
        <p style={styles.body}>This removes everything FlickrFetch keeps on this Mac for {username}:</p>
        <ul style={styles.list}>
          <li>your library list, including where your photos were taken</li>
          <li>the lists of other people&rsquo;s photos you keep</li>
          <li>your Health Check marks and spelling words</li>
          <li>your edit history, so past tag, title and description edits can&rsquo;t be undone from FlickrFetch</li>
          <li>your download record, so FlickrFetch won&rsquo;t know which photos you&rsquo;ve already downloaded</li>
          <li>saved maps</li>
          <li>FlickrFetch&rsquo;s permission to edit your Flickr</li>
        </ul>
        <p style={styles.body}>Want a copy you can restore later? <button style={styles.inlineLink} onClick={() => window.dispatchEvent(new Event(OPEN_BACKUP))}>Save a backup first&hellip;</button></p>
        <p style={styles.body}>Your downloaded photos and videos, your settings and the Flickr key you added in Settings stay. Time Machine backups of this Mac may still have older copies. Nothing changes on Flickr.</p>
        {edits?.halfway && <p style={styles.warn} role="note">An edit is partway through: some photos are changed and some aren&rsquo;t yet. If you remove your data, FlickrFetch can&rsquo;t finish or undo it. To do either, don&rsquo;t sign out yet.</p>}
        {!!edits?.queued && <p style={styles.warn} role="note">{edits.queued === 1 ? '1 edit is' : `${edits.queued.toLocaleString('en-US')} edits are`} queued and won&rsquo;t be made.</p>}
        {list.length > 0 && <p style={styles.warn} role="note">This also stops {joined(list)}.</p>}
        <p style={styles.body}>Flickr will still list FlickrFetch as a connected app. To remove it there too, go to <button style={styles.inlineLink} onClick={() => window.flickrAPI.openExternal(FLICKR_APPS)}>your connected apps on Flickr</button>.</p>
        <div style={styles.actions}>
          <span style={styles.spacer} />
          <button ref={cancelRef} style={{ ...quietBtn, ...(cancelFocused ? styles.focusRing : {}) }} onFocus={() => setCancelFocused(true)} onBlur={() => setCancelFocused(false)} onClick={close} disabled={going}>Cancel</button>
          <button style={styles.destructive} onClick={() => void go(true)} disabled={going} aria-busy={going}>{going ? 'Removing and signing out…' : 'Remove my data and sign out'}</button>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog label="Sign out of Flickr" size="medium" onClose={close} cardStyle={{ padding: 24 }}>
      <p style={styles.title}>Sign out of Flickr?</p>
      <p style={styles.body}>You&rsquo;ll need to sign in again to use FlickrFetch. To download photos that aren&rsquo;t public at full size, also press Sign in to flickr.com&hellip; in Settings &rsaquo; General &rsaquo; Flickr access. Your downloaded photos, download history and library list stay on this Mac, so they&rsquo;re here when you sign back in. FlickrFetch can&rsquo;t change anything on your Flickr while you&rsquo;re signed out.</p>
      {(list.length > 0 || !!edits?.going || !!edits?.queued) && (
        <p style={styles.warn} role="note">
          {list.length > 0 && `Signing out stops ${joined(list)}. `}
          {(edits?.going || !!edits?.queued) && `${edits.going && edits.halfway ? `The edit that’s going pauses${edits.queued ? `, and ${edits.queued === 1 ? '1 more waits' : `${edits.queued.toLocaleString('en-US')} more wait`}` : ''}` : `${edits.queued === 1 ? '1 queued edit waits' : `${edits.queued.toLocaleString('en-US')} queued edits wait`}`}. After you sign back in, press the button at the top of the window that says they’re paused, then press Resume.`}
        </p>
      )}
      <div style={styles.actions}>
        <button style={styles.secondary} onClick={() => setStep('remove')} disabled={going}>Sign out and remove my data…</button>
        <span style={styles.spacer} />
        <button style={quietBtn} onClick={close} disabled={going}>Cancel</button>
        <button style={styles.destructive} onClick={() => void go(false)} disabled={going} aria-busy={going}>{going ? 'Signing out…' : 'Sign out'}</button>
      </div>
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  title: { ...headingDialog, margin: '0 0 8px' },
  body: { fontSize: 13, color: 'var(--ff-text-secondary)', lineHeight: 1.5, margin: '0 0 12px' },
  list: { fontSize: 13, color: 'var(--ff-text-secondary)', lineHeight: 1.5, margin: '0 0 12px', paddingLeft: 24 },
  warn: { fontSize: 13, color: 'var(--ff-navy)', lineHeight: 1.5, margin: '0 0 12px', fontWeight: 700 },
  actions: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 16 },
  spacer: { flex: 1 },
  focusRing: { outline: '2px solid var(--ff-blue)', outlineOffset: 2 },
  secondary: { ...linkBtn, fontSize: 13 },
  inlineLink: { ...linkBtn, fontSize: 13, padding: 0 },
  destructive: { background: 'var(--ff-error)', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 14, fontWeight: 700, color: 'var(--ff-white)', cursor: 'pointer' },
}
