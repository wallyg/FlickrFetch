import React, { useEffect, useState } from 'react'
import CloseButton from '../ui/CloseButton'
import Dialog from '../ui/Dialog'
import InfoTip from '../ui/InfoTip'
import { headingDialog } from '../ui/kit'
import { smallBtn } from '../ui/kit'
import type { AppHealth, SignInCheck, SignInChecks } from '../../shared/types'
import { electronSupport, electronSupportLine } from '../../shared/electronSupport'

// App health (#314): numbers about how FlickrFetch is doing on this computer. For the app's owner only; the menu item that opens it shows for
// that account alone, and the main process gives the numbers to no one else. Refreshes every few seconds while open.
const TIP = '# About the request count\n- Counts the requests this computer sent to Flickr since FlickrFetch opened\n- Flickr allows about 3,600 an hour for each key, shared by everyone who uses that key, and does not say how much is used\n- If Flickr asks us to slow down, FlickrFetch waits and tries again by itself'

export default function AppHealthModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [health, setHealth] = useState<AppHealth | null>(null)
  const [failed, setFailed] = useState(false)
  const [check, setCheck] = useState<SignInChecks | null | 'asking'>(null)
  const askFlickr = (): void => { setCheck('asking'); window.flickrAPI.checkSignIn().then(setCheck).catch(() => setCheck(null)) }
  const checkText = (c: SignInCheck): string => {
    if (c.state === 'valid') return `Flickr accepts this sign-in${c.perms ? ` (permission: ${c.perms})` : ''}, signed with the key ending ${c.keyHint}.`
    if (c.state === 'taken-back') return `Flickr says this sign-in was taken back, for the key ending ${c.keyHint}.`
    if (c.state === 'key-mismatch') return `This sign-in was made with a different key than the one in use (ending ${c.keyHint}). Flickr was not asked.`
    return `${c.message} (key ending ${c.keyHint})`
  }
  useEffect(() => {
    let alive = true
    const read = (): void => { window.flickrAPI.getAppHealth().then(h => { if (alive) { setHealth(h); setFailed(h === null) } }).catch(() => { if (alive) setFailed(true) }) }
    read()
    const timer = setInterval(read, 5000)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  const s = health?.stats
  return (
    <Dialog label="App health" size="medium" onClose={onClose} cardStyle={{ padding: 24, position: 'relative' }}>
      <CloseButton onClick={onClose} style={{ position: 'absolute', top: 14, right: 14 }} />
      <h2 style={headingDialog}>App health</h2>
      <p style={styles.note}>Only you see this. These numbers are about this computer only.</p>
      {failed && <p style={styles.note} role="alert">Couldn't read the numbers. Close this and open it again.</p>}
      {health && s && (
        <>
          <div style={styles.group}>
            <p style={styles.label}>Requests to Flickr</p>
            <p style={styles.line}>
              <b>{s.lastHour.toLocaleString()}</b> in the last hour
              <span style={styles.muted}> · {s.sinceOpen.toLocaleString()} since FlickrFetch opened</span>
              <InfoTip text={TIP} />
            </p>
            <p style={styles.line}>Requests from this Mac today: {health.today.shared.toLocaleString()} with the key all FlickrFetch users share · {health.today.own.toLocaleString()} with your own key</p>
            {s.top.length > 0 && (
              <p style={styles.muted}>Asked for most: {s.top.slice(0, 3).map(t => `${t.method.replace(/^flickr\./, '')} (${t.count.toLocaleString()})`).join(', ')}</p>
            )}
            <p style={styles.muted}>
              {s.slowDowns > 0
                ? `Flickr asked us to slow down ${s.slowDowns.toLocaleString()} time${s.slowDowns === 1 ? '' : 's'}; each time FlickrFetch waited and tried again.`
                : 'Flickr has not asked us to slow down since FlickrFetch opened.'}
            </p>
          </div>
          <div style={styles.group}>
            <p style={styles.label}>Viewing</p>
            <p style={styles.line}>Key: the shared key built into the app</p>
            <p style={styles.line}>Sign-in: <button style={smallBtn} onClick={askFlickr} disabled={check === 'asking'}>Check with Flickr</button></p>
            {check !== null && <p style={styles.muted}>{check === 'asking' ? 'Asking Flickr…' : checkText(check.viewing)}</p>}
          </div>
          <div style={styles.group}>
            <p style={styles.label}>Editing</p>
            <p style={styles.line}>Key: {health.key.own ? `your own key (ends ${health.key.hint ?? ''})` : 'none saved'}</p>
            <p style={styles.line}>Sign-in: {health.editing.on ? 'On: FlickrFetch can change your tags, titles and descriptions' : 'Off: FlickrFetch only reads'}</p>
            {check !== null && <p style={styles.muted}>{check === 'asking' ? 'Asking Flickr…' : check.editing ? checkText(check.editing) : 'No editing sign-in is saved, so Flickr was not asked about one.'}</p>}
          </div>
          <div style={styles.group}>
            <p style={styles.label}>Version</p>
            <p style={styles.line}>FlickrFetch {health.version}</p>
            {(() => {
              const support = electronSupport(health.electron, new Date())
              const tone = support.state === 'ended' ? styles.upkeepEnded : support.state === 'soon' || support.state === 'unknown' ? styles.upkeepSoon : styles.muted
              return <p style={tone}>{electronSupportLine(support)}</p>
            })()}
          </div>
        </>
      )}
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  upkeepSoon: { margin: '2px 0 0', fontSize: 12, color: 'var(--ff-warning-text)', fontWeight: 700 },
  upkeepEnded: { margin: '2px 0 0', fontSize: 12, color: 'var(--ff-error-ink)', fontWeight: 700 },
  note: { margin: '4px 0 12px', fontSize: 12, color: 'var(--ff-text-secondary)' },
  group: { display: 'flex', flexDirection: 'column', gap: 4, padding: '12px 0', borderTop: '1px solid var(--ff-border)' },
  label: { margin: 0, fontSize: 12, fontWeight: 700, color: 'var(--ff-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' },
  line: { margin: 0, fontSize: 13, color: 'var(--ff-text)' },
  muted: { margin: 0, fontSize: 12, color: 'var(--ff-text-secondary)' }
}
