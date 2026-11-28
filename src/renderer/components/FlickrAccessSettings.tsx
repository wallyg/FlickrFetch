import React, { useEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import { fieldBox, smallBtn, doThisSmallBtn, linkBtn } from '../ui/kit'
import type { EditingStatus, KeyResult, KeyStatus } from '../../shared/types'

// Settings > General > Flickr access: the request limit you are on (#124) and whether FlickrFetch may edit (#95), in one place because
// editing needs a key of your own. Everyone starts on the key built into the app, shared by all its users; Flickr counts requests per key.
// A sign-in belongs to the key that made it, so switching keys signs you out (and says so first). Editing is off until you turn it on:
// that is a second Flickr sign-in that allows changes, and revoking it is another that allows reading only.

const GET_A_KEY = 'https://www.flickr.com/services/apps/create/apply/'
const FLICKR_APPS = 'https://www.flickr.com/services/auth/list.gne'

type Panel = 'none' | 'key' | 'backToShared' | 'turnOn' | 'revokeAsk' | 'revoke'

export default function FlickrAccessSettings(): React.JSX.Element | null {
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null)
  const [editing, setEditing] = useState<EditingStatus | null>(null)
  const [panel, setPanel] = useState<Panel>('none')
  const [key, setKey] = useState('')
  const [secret, setSecret] = useState('')
  const [opened, setOpened] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const keyPanelRef = useRef<HTMLDivElement>(null)
  const editPanelRef = useRef<HTMLDivElement>(null)

  const refresh = (): void => {
    void window.flickrAPI.getKeyStatus().then(setKeyStatus).catch(() => setKeyStatus(null))
    void window.flickrAPI.getEditingStatus().then(setEditing).catch(() => setEditing(null))
  }
  useEffect(refresh, [])
  // What opens or appears under a button can land below the edge of the window: bring it into view
  useEffect(() => {
    if (panel === 'none') return
    const target = panel === 'key' || panel === 'backToShared' ? keyPanelRef.current : editPanelRef.current
    target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [panel, opened, message])
  if (!keyStatus || !editing) return null

  const open = (next: Panel): void => { setPanel(next); setOpened(false); setCode(''); setKey(''); setSecret(''); setMessage('') }
  const close = (): void => open('none')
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
  const signingInToEdit = panel === 'turnOn'
  const openFlickr = (): void => { void run(() => window.flickrAPI.startEditingSignIn(signingInToEdit), () => setOpened(true)) }
  const finish = (): void => { void run(() => window.flickrAPI.finishEditingSignIn(code.replace(/[\s-]/g, '')), () => { close(); refresh() }) }
  const useKey = (): void => { void run(() => window.flickrAPI.useOwnKey(key, secret), () => undefined) }   // on success the app signs you out and shows the sign-in page
  const useShared = (): void => { void run(() => window.flickrAPI.useBuiltInKey(), () => undefined) }
  const codeReady = code.replace(/[\s-]/g, '').length >= 6
  const keyReady = key.trim().length > 0 && secret.trim().length > 0

  const keyForm = (): React.JSX.Element => (
    <div style={styles.form}>
      <div style={styles.help}>
        In Flickr, create an app for non-commercial use, then copy its key and secret here. <button style={linkBtn} onClick={() => void window.flickrAPI.openExternal(GET_A_KEY)}>How to get a key</button>
      </div>
      <div style={styles.row}>
        <label style={styles.fieldLabel} htmlFor="own-key">Key</label>
        <input id="own-key" style={styles.input} value={key} onChange={e => setKey(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
      </div>
      <div style={styles.row}>
        <label style={styles.fieldLabel} htmlFor="own-secret">Secret</label>
        <input id="own-secret" style={styles.input} type="password" value={secret} onChange={e => setSecret(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
      </div>
      <div style={styles.help}>Switching keys signs you out of FlickrFetch. You sign in to Flickr again with the new key.</div>
      <div style={styles.row}>
        <button style={doThisSmallBtn} disabled={busy || !keyReady} onClick={useKey}>{busy ? 'Checking…' : 'Check the key and switch'}</button>
        {panel === 'key' && <button style={smallBtn} disabled={busy} onClick={close}>Cancel</button>}
      </div>
    </div>
  )

  // The two Flickr steps, shown together so the order is clear: open Flickr, then type the code it shows
  const signInSteps = (locked: boolean, first: number): React.JSX.Element => (
    <>
      <div style={styles.step}>
        <span style={styles.stepNo}>{first}</span>
        <div style={styles.stepBody}>
          <b>{signingInToEdit ? 'Open Flickr and allow changes' : 'Open Flickr and choose read only'}</b>
          <div style={styles.help}>{opened ? 'Flickr is open in your browser. Copy the code it shows you.' : 'Flickr opens in your browser and shows you a code.'}</div>
          <div style={styles.row}>
            <button style={opened ? smallBtn : doThisSmallBtn} disabled={busy || locked} onClick={openFlickr}>{opened ? 'Reopen Flickr' : 'Open Flickr'}</button>
          </div>
        </div>
      </div>
      <div style={styles.step}>
        <span style={styles.stepNo}>{first + 1}</span>
        <div style={styles.stepBody}>
          <b>Type the code Flickr shows you</b>
          <div style={styles.row}>
            <label style={styles.fieldLabel} htmlFor="editing-code">Code</label>
            <input id="editing-code" style={styles.input} value={code} onChange={e => { setCode(e.target.value); setMessage('') }} autoComplete="off" spellCheck={false} disabled={busy || !opened} />
          </div>
          <div style={styles.row}>
            <button style={doThisSmallBtn} disabled={busy || !opened || !codeReady} onClick={finish}>{busy ? 'Checking…' : 'Finish'}</button>
            <button style={smallBtn} disabled={busy} onClick={close}>Cancel</button>
          </div>
        </div>
      </div>
    </>
  )

  return (
    <div style={styles.box}>
      <div style={styles.row}>
        <span style={styles.label}>Flickr limit</span>
        <b style={styles.value}>{keyStatus.own ? `Yours alone (your key ends ${keyStatus.hint ?? ''})` : 'Shared with everyone who uses FlickrFetch'}</b>
        {panel === 'none' && (keyStatus.own
          ? <button style={smallBtn} onClick={() => open('backToShared')}>Go back to the shared key</button>
          : <button style={smallBtn} onClick={() => open('key')}>Use a key of your own…</button>)}
      </div>
      {panel === 'none' && (keyStatus.own
        ? <div style={styles.help}>Your requests count against your own limit.{editing.available ? ' You can edit tags once you turn on editing below.' : ''}</div>
        : (
          <div style={styles.help}>
            Viewing and downloading work fine on the shared limit. Flickr caps how many requests each key can make an hour, so when many people use the app at once, it can slow down.
            <br />A key of your own gives you a limit that's yours alone. It's free and takes about two minutes to set up.{editing.available ? ' You need one to edit tags, because editing makes many requests and could run out partway through.' : ''}
          </div>
        ))}

      <div ref={keyPanelRef} style={styles.form}>
        {panel === 'key' && keyForm()}
        {panel === 'backToShared' && (
          <div style={styles.form}>
            <div style={styles.help}>Going back to the shared key signs you out of FlickrFetch. You sign in to Flickr again. Your own key is forgotten, and editing turns off.</div>
            <div style={styles.row}>
              <button style={doThisSmallBtn} disabled={busy} onClick={useShared}>{busy ? 'Switching…' : 'Go back to the shared key'}</button>
              <button style={smallBtn} disabled={busy} onClick={close}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {(editing.available || editing.hasWriteSignIn) && <div ref={editPanelRef} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      <div style={styles.row}>
        <span style={styles.label}>Editing</span>
        <b style={styles.value}>{editing.on ? 'On: FlickrFetch can change your tags' : editing.hasWriteSignIn ? 'Flickr still lets FlickrFetch change your account' : 'Off: FlickrFetch only reads your account'}</b>
        {panel === 'none' && (editing.on || editing.hasWriteSignIn
          ? <button style={smallBtn} onClick={() => open('revokeAsk')}>Revoke editing access…</button>
          : <button style={smallBtn} onClick={() => open('turnOn')}>Turn on editing…</button>)}
      </div>
      {panel === 'none' && editing.available && !editing.on && (
        <div style={styles.help}>To edit tags you need a key of your own, then a second Flickr sign-in that allows changes. FlickrFetch can change tags only; it cannot delete photos.</div>
      )}
      {panel === 'none' && editing.on && (
        <div style={styles.help}>Good to know: Flickr marks every edited photo as updated today, so smart download offers to download those photos again.</div>
      )}

      {panel === 'turnOn' && (
        <div style={styles.form}>
          <div style={styles.step}>
            <span style={styles.stepNo}>{keyStatus.own ? <Icon name="check" /> : '1'}</span>
            <div style={styles.stepBody}>
              <b>Use a key of your own</b>
              {keyStatus.own
                ? <div style={styles.help}>You're using your own key.</div>
                : <>
                    <div style={styles.help}>Editing makes many requests, so it needs a limit that's yours alone. After you switch you sign in to Flickr again, then come back here to finish turning on editing.</div>
                    {keyForm()}
                  </>}
            </div>
          </div>
          {signInSteps(!keyStatus.own, 2)}
          <div style={styles.help}>FlickrFetch can change tags only; it cannot delete photos.</div>
        </div>
      )}

      {panel === 'revokeAsk' && (
        <div style={styles.form}>
          <div style={styles.help}>
            Revoke editing access? FlickrFetch will stop being able to change your tags. You sign in to Flickr once more, allowing reading only.
          </div>
          <div style={styles.row}>
            <button style={doThisSmallBtn} disabled={busy} onClick={() => open('revoke')}>Revoke editing access</button>
            <button style={smallBtn} disabled={busy} onClick={close}>Cancel</button>
          </div>
        </div>
      )}
      {panel === 'revoke' && <div style={styles.form}>{signInSteps(false, 1)}</div>}

      {message && panel !== 'none' && <div style={styles.error} role="alert">{message}</div>}
      {message && panel === 'revoke' && message.includes('remove FlickrFetch on Flickr') && (
        <div style={styles.help}><button style={linkBtn} onClick={() => void window.flickrAPI.openExternal(FLICKR_APPS)}>Open your Flickr apps list</button></div>
      )}
      </div>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  form: { display: 'flex', flexDirection: 'column', gap: 8 },
  label: { fontSize: 13, color: 'var(--ff-text)', minWidth: 80 },
  fieldLabel: { fontSize: 13, color: 'var(--ff-text)', minWidth: 80 },
  value: { fontSize: 13, color: 'var(--ff-text)', fontWeight: 700 },
  input: { ...fieldBox, flex: 1, minWidth: 200 },
  help: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
  step: { display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: 'var(--ff-text)' },
  stepNo: { minWidth: 16, fontWeight: 700, color: 'var(--ff-text-secondary)' },
  stepBody: { display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 }
}
