import React, { useState } from 'react'
import Icon from '../ui/Icon'
import { OwnKeyForm, AllowChangesForm, KEY_STEP_TITLE, ALLOW_STEP_TITLE, KEY_SAVED } from './EditingSteps'
import type { EditingStatus, KeyResult, KeyStatus } from '../../shared/types'

// The steps that turn editing on, shown inside the Edit tag card and the title and description card the first time (#311, #337): a key of your own, then a Flickr sign-in that allows
// changes, then "Editing is on". Settings > Flickr access has the same steps for anyone who would rather start there. The key and that sign-in
// are for editing only (#318): adding them never signs you out of FlickrFetch, because viewing uses the shared key.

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
      {row(1, hasKey, false, KEY_STEP_TITLE, hasKey
        ? <span style={styles.hint}>{KEY_SAVED}</span>
        : <OwnKeyForm idPrefix="setup" keyValue={key} secretValue={secret} onKey={setKey} onSecret={setSecret} busy={busy} onSave={() => void run(() => window.flickrAPI.useOwnKey(key, secret), onChanged)} />)}

      {row(2, signedIn, !hasKey, ALLOW_STEP_TITLE, signedIn
        ? <span style={styles.hint}>FlickrFetch can change your tags, titles and descriptions.</span>
        : <AllowChangesForm idPrefix="setup" locked={!hasKey} opened={opened} busy={busy} code={code} onCode={v => { setCode(v); setMessage('') }}
            onOpen={() => void run(() => window.flickrAPI.startEditingSignIn(), () => setOpened(true))}
            onFinish={() => void run(() => window.flickrAPI.finishEditingSignIn(code.replace(/[\s-]/g, '')), onChanged)} />)}

      {row(3, signedIn, !signedIn, 'Editing is on', signedIn
        ? <span style={styles.hint}>You can turn it off in Settings any time. Flickr marks each edited photo as updated today, so smart download will offer to download it again.</span>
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
  error: { fontSize: 12, color: 'var(--ff-error-ink)' }
}
