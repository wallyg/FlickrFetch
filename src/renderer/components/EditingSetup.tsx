import React, { useState } from 'react'
import Icon from '../ui/Icon'
import { fieldBox, smallBtn, doThisSmallBtn, linkBtn } from '../ui/kit'
import type { EditingStatus, KeyResult, KeyStatus } from '../../shared/types'

// The steps that turn editing on, shown inside the Edit tag card the first time (#311): a key of your own, then a Flickr sign-in that allows
// changes, then "Editing is on". Settings > Flickr access has the same steps for anyone who would rather start there. Switching to a key of
// your own signs you out of FlickrFetch (a sign-in belongs to the key that made it), so the card closes and you open it again after signing in.

const GET_A_KEY = 'https://www.flickr.com/services/apps/create/apply/'

export default function EditingSetup({ editing, keyStatus, onChanged }: { editing: EditingStatus; keyStatus: KeyStatus; onChanged: () => void }): React.JSX.Element {
  const [key, setKey] = useState('')
  const [secret, setSecret] = useState('')
  const [opened, setOpened] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const run = async (action: () => Promise<KeyResult>, after: () => void): Promise<void> => {
    setBusy(true); setMessage('')
    try {
      const result = await action()
      if (result.ok) after(); else setMessage(result.message)
    } catch {
      setMessage('Something went wrong. Nothing was changed.')
    }
    setBusy(false)
  }
  const codeReady = code.replace(/[\s-]/g, '').length >= 6
  const keyReady = key.trim().length > 0 && secret.trim().length > 0
  const hasKey = keyStatus.own
  const signedIn = editing.on

  const row = (n: number, done: boolean, locked: boolean, title: string, body: React.ReactNode): React.JSX.Element => (
    <div style={{ ...styles.row, opacity: locked ? 0.55 : 1 }}>
      <span style={styles.no}>{done ? <Icon name="check" /> : n}</span>
      <div style={styles.body}><b>{title}</b>{body}</div>
    </div>
  )

  return (
    <div style={styles.wrap}>
      {row(1, hasKey, false, 'Use your own Flickr key', hasKey
        ? <span style={styles.hint}>You're using your own key.</span>
        : <>
            <span style={styles.hint}>Editing makes many requests, so it needs a limit that's yours alone. It's free for personal use. After you switch, you sign in to Flickr again, then open Edit tag again.</span>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="setup-key">Key</label>
              <input id="setup-key" style={styles.input} value={key} onChange={e => setKey(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
            </div>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="setup-secret">Secret</label>
              <input id="setup-secret" style={styles.input} type="password" value={secret} onChange={e => setSecret(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
            </div>
            <div style={styles.field}>
              <button style={doThisSmallBtn} disabled={busy || !keyReady} onClick={() => void run(() => window.flickrAPI.useOwnKey(key, secret), () => undefined)}>{busy ? 'Checking…' : 'Check the key and switch'}</button>
              <button style={linkBtn} onClick={() => void window.flickrAPI.openExternal(GET_A_KEY)}>How to get a key</button>
            </div>
          </>)}

      {row(2, signedIn, !hasKey, 'Sign in with permission to edit', signedIn
        ? <span style={styles.hint}>Signed in with editing permission.</span>
        : <>
            <span style={styles.hint}>FlickrFetch can change tags only; it cannot delete photos. {opened ? 'Flickr is open in your browser. Copy the code it shows you.' : 'Flickr opens in your browser and shows you a code.'}</span>
            <div style={styles.field}>
              <button style={opened ? smallBtn : doThisSmallBtn} disabled={busy || !hasKey} onClick={() => void run(() => window.flickrAPI.startEditingSignIn(true), () => setOpened(true))}>{opened ? 'Reopen Flickr' : 'Open Flickr'}</button>
            </div>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="setup-code">Code</label>
              <input id="setup-code" style={styles.input} value={code} onChange={e => { setCode(e.target.value); setMessage('') }} autoComplete="off" spellCheck={false} disabled={busy || !opened} />
              <button style={doThisSmallBtn} disabled={busy || !opened || !codeReady} onClick={() => void run(() => window.flickrAPI.finishEditingSignIn(code.replace(/[\s-]/g, '')), onChanged)}>{busy ? 'Checking…' : 'Finish'}</button>
            </div>
          </>)}

      {row(3, signedIn, !signedIn, 'Editing is on', signedIn
        ? <span style={styles.hint}>You can revoke editing access in Settings any time. Good to know: Flickr marks every edited photo as updated today, so smart download will offer to download those photos again.</span>
        : null)}

      {message && <div style={styles.error} role="alert">{message}</div>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 12 },
  row: { display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: 'var(--ff-text)' },
  no: { minWidth: 16, fontWeight: 700, color: 'var(--ff-text-secondary)' },
  body: { display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 },
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  field: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  label: { fontSize: 13, color: 'var(--ff-text)', minWidth: 44 },
  input: { ...fieldBox, flex: 1, minWidth: 160 },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' }
}
