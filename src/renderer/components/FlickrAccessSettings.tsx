import React, { useEffect, useRef, useState } from 'react'
import { smallBtn, doThisSmallBtn, linkBtn } from '../ui/kit'
import { OwnKeyForm, AllowChangesForm } from './EditingSteps'
import type { EditingStatus, KeyResult, KeyStatus } from '../../shared/types'
import { FOLLOWERS_ON } from '../../shared/flickrRules'

// Settings > General > Flickr access (#124, #95, #318). Viewing and downloading always use the key built into the app: nothing to set up. Editing is one
// line with one button: set it up (a key of your own, then permission on Flickr), turn it on when a key is already saved, or turn it off. Turning it
// off forgets the editing sign-in on this computer and keeps the key, so turning it on again is one step. The key itself is a small line underneath.
// Neither ever signs you out of viewing.

const FLICKR_APPS = 'https://www.flickr.com/services/auth/list.gne'

type Panel = 'none' | 'turnOn' | 'removeKey'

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
  const [turnedOff, setTurnedOff] = useState(false)   // just turned off: say what Flickr still lists
  const [turnedOn, setTurnedOn] = useState(false)     // just turned on: say what to do with it
  const [fromScratch, setFromScratch] = useState(false)   // the panel opened with no key saved, so it keeps showing both steps as they are done
  const editPanelRef = useRef<HTMLDivElement>(null)
  const approveRef = useRef<HTMLDivElement>(null)

  const refresh = (): void => {
    void window.flickrAPI.getKeyStatus().then(setKeyStatus).catch(() => setKeyStatus(null))
    void window.flickrAPI.getEditingStatus().then(setEditing).catch(() => setEditing(null))
  }
  useEffect(refresh, [])
  // What opens or appears under a button can land below the edge of the window: bring it into view
  useEffect(() => {
    if (panel === 'none') return
    editPanelRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [panel, opened, message])
  // The key has just been saved while setting up: move down to the next step
  useEffect(() => { if (panel === 'turnOn' && fromScratch && keyStatus?.own) approveRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }) }, [panel, fromScratch, keyStatus?.own])
  if (!keyStatus || !editing) return null

  const open = (next: Panel): void => { setPanel(next); setOpened(false); setCode(''); setKey(''); setSecret(''); setMessage(''); setTurnedOff(false); setTurnedOn(false); setFromScratch(next === 'turnOn' && !keyStatus.own) }
  const close = (): void => open('none')
  const run = async (action: () => Promise<KeyResult>, after: () => void): Promise<void> => {
    setBusy(true); setMessage('')
    try {
      const result = await action()
      if (result.ok) after(); else setMessage(result.message)
    } catch {
      setMessage("Couldn't save that. Nothing was changed.")
    }
    setBusy(false)
  }
  const openFlickr = (): void => { void run(() => window.flickrAPI.startEditingSignIn(), () => setOpened(true)) }
  const finish = (): void => { void run(() => window.flickrAPI.finishEditingSignIn(code.replace(/[\s-]/g, '')), () => { close(); setTurnedOn(true); refresh() }) }
  const saveKey = (): void => { void run(() => window.flickrAPI.useOwnKey(key, secret), () => { setKey(''); setSecret(''); refresh() }) }   // you stay signed in
  const removeKey = (): void => { void run(() => window.flickrAPI.forgetOwnKey(), () => { close(); refresh() }) }
  const turnOff = (): void => { void run(() => window.flickrAPI.revokeEditing(), () => { close(); setTurnedOff(true); refresh() }) }
  const canTurnOff = editing.on || editing.hasWriteSignIn

  const allowForm = <AllowChangesForm idPrefix="editing" locked={!keyStatus.own} opened={opened} busy={busy} code={code} onCode={v => { setCode(v); setMessage('') }} onOpen={openFlickr} onFinish={finish} onCancel={close} />

  return (
    <div style={styles.box}>
      <div style={styles.row}>
        <span style={styles.label}>Viewing</span>
        <b style={styles.value}>Uses FlickrFetch's shared key</b>
      </div>
      <div style={styles.help}>Viewing, and downloading public photos, need nothing set up.</div>

      <OriginalsSignIn />

      {(editing.available || editing.hasWriteSignIn) && <div ref={editPanelRef} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      <div style={styles.row}>
        <span style={styles.label}>Editing</span>
        <b style={styles.value}>{editing.on ? 'On: FlickrFetch can change your tags, titles and descriptions' : 'Off'}</b>
      </div>
      {/* The button sits on its own line under the words, lined up with them, so it never wraps to the start of the row (3.33 UAT) */}
      {panel === 'none' && (
        <div style={styles.row}>
          <span style={styles.label} />
          {canTurnOff
            ? <button style={smallBtn} disabled={busy} onClick={turnOff}>Turn off editing</button>
            : <button style={doThisSmallBtn} onClick={() => open('turnOn')}>{keyStatus.own ? 'Turn on editing' : 'Set up editing…'}</button>}
        </div>
      )}
      {panel === 'none' && keyStatus.own && (
        <div style={styles.row}>
          <span style={styles.label} />
          <span style={styles.help}>Uses your key ending {keyStatus.hint} · <button style={linkBtn} onClick={() => open('removeKey')}>Remove key</button></span>
        </div>
      )}
      {panel === 'none' && editing.available && !canTurnOff && !keyStatus.own && (
        <div style={styles.help}>To edit tags, titles or descriptions, set up editing. It takes about two minutes.</div>
      )}
      {turnedOn && editing.on && <div style={styles.help} role="status">Editing is on. Use <b>Edit in FlickrFetch…</b> on any tag. For a title or description, press <b>Edit</b> beside a photo's title.</div>}
      {panel === 'none' && editing.on && (
        <div style={styles.help}>Good to know: Flickr marks every edited photo as updated today, so Smart Download offers to download those photos again.</div>
      )}
      {turnedOff && (
        <div style={styles.help} role="status">
          Editing is off. Your key is kept. Flickr still lists the permission until you remove your app in <button style={linkBtn} onClick={() => void window.flickrAPI.openExternal(FLICKR_APPS)}>Flickr's list of apps</button>.
        </div>
      )}

      {panel === 'turnOn' && (
        <div style={styles.panel}>
          <b style={styles.value}>{fromScratch ? 'Set up editing' : 'Turn on editing'}</b>
          <div style={styles.help}>{fromScratch ? 'Two steps, about two minutes.' : 'Your key is saved. One quick approval on Flickr is left.'}</div>
          {fromScratch && (
            <div style={styles.form}>
              <b style={styles.part}>Step 1 of 2: your key</b>
              {keyStatus.own
                ? <div style={styles.help} role="status">Key saved. Next, approve on Flickr.</div>
                : <OwnKeyForm idPrefix="own" keyValue={key} secretValue={secret} onKey={setKey} onSecret={setSecret} busy={busy} onSave={saveKey} />}
            </div>
          )}
          <div ref={approveRef} style={styles.form}>
            {fromScratch && <b style={styles.part}>Step 2 of 2: approve on Flickr</b>}
            {allowForm}
          </div>
        </div>
      )}

      {panel === 'removeKey' && (
        <div style={styles.form}>
          <div style={styles.help}>Remove your key? Editing turns off. To edit again you'd copy the Key and Secret from Flickr again. You stay signed in.</div>
          <div style={styles.row}>
            <button style={doThisSmallBtn} disabled={busy} onClick={removeKey}>{busy ? 'Removing…' : 'Remove key'}</button>
            <button style={smallBtn} disabled={busy} onClick={close}>Cancel</button>
          </div>
        </div>
      )}

      {message && <div style={styles.error} role="alert">{message}</div>}
      </div>}
    </div>
  )
}

// Originals (#421): Flickr sends the original of a friends, family or private photo only to someone signed in to flickr.com, so this signs
// in once on Flickr's own page, in a window of its own. Public photos need nothing.
function OriginalsSignIn(): React.JSX.Element {
  const [state, setState] = useState<'yes' | 'no' | 'unknown' | null>(null)   // null: still asking Flickr; unknown: Flickr could not be asked
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const check = (): void => { setState(null); void window.flickrAPI.flickrWebStatus().then(setState).catch(() => setState('unknown')) }
  useEffect(check, [])
  const signIn = (): void => {
    setBusy(true); setNote('')
    window.flickrAPI.flickrWebSignIn()
      .then(ok => { setState(ok ? 'yes' : 'no'); setNote(ok ? 'Signed in. Originals of all your photos now come down at full size.' : 'Not signed in. Public photos still come down at full size.') })
      .catch(() => setNote('Couldn\'t open Flickr\'s sign-in page. Try again.'))
      .finally(() => setBusy(false))
  }
  const signOut = (): void => {
    setBusy(true); setNote('')
    window.flickrAPI.flickrWebSignOut()
      .then(() => { setState('no'); setNote('Signed out of flickr.com on this computer.') })
      .catch(() => setNote('Couldn\'t sign out. Try again.'))
      .finally(() => setBusy(false))
  }
  const value = state === null ? 'Checking…' : state === 'yes' ? 'All your photos, at full size' : state === 'no' ? 'Public photos only' : 'Can\'t check right now'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      <div style={styles.row}>
        <span style={styles.label}>Originals</span>
        <b style={styles.value}>{value}</b>
        {state === 'yes' && <button style={smallBtn} disabled={busy} onClick={signOut}>Sign out of flickr.com</button>}
        {state === 'no' && <button style={doThisSmallBtn} disabled={busy} onClick={signIn}>{busy ? 'Signing in…' : 'Sign in to flickr.com…'}</button>}
        {state === 'unknown' && <button style={smallBtn} onClick={check}>Check again</button>}
      </div>
      {state === 'no' && !note && <div style={styles.help}>Flickr sends the original of a friends, family or private photo only to someone signed in to flickr.com. Without it, those come down at 1024 pixels. {FOLLOWERS_ON && 'Signing in also lets Discover › People show who follows you. '}You sign in on Flickr's own page; FlickrFetch never sees your password.</div>}
      {FOLLOWERS_ON && state === 'yes' && !note && <div style={styles.help}>Also used to show who follows you in Discover › People.</div>}
      {state === 'unknown' && <div style={styles.help}>FlickrFetch couldn't reach flickr.com to see whether you're signed in. Check your internet connection.</div>}
      {note && <div style={styles.help} role="status">{note}</div>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  form: { display: 'flex', flexDirection: 'column', gap: 8 },
  label: { fontSize: 13, color: 'var(--ff-text)', minWidth: 80 },
  value: { fontSize: 13, color: 'var(--ff-text)', fontWeight: 700 },
  help: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
  panel: { display: 'flex', flexDirection: 'column', gap: 12, background: 'var(--ff-warm)', border: '1px solid var(--ff-line-strong)', borderRadius: 8, padding: 12 },
  part: { fontSize: 13, color: 'var(--ff-text)' }
}
