import React, { useEffect, useRef } from 'react'
import Icon from '../ui/Icon'
import { fieldBox, smallBtn, doThisSmallBtn } from '../ui/kit'

// The two things a person does to turn editing on (#95, #318): get a key of their own, then allow FlickrFetch to make changes (tags, titles and descriptions). Settings > Flickr
// access and the Edit tag card both use these, so the words are the same in both places. Plain words: the only Flickr terms used are Key and Secret,
// because those are the labels on what the person copies.

const GET_A_KEY = 'https://www.flickr.com/services/apps/create/apply/'

export const KEY_STEP_TITLE = 'Get your own Flickr key'
export const ALLOW_STEP_TITLE = 'Allow FlickrFetch to make changes'
export const KEY_SAVED = 'Your key is saved.'

export function OwnKeyForm({ idPrefix, keyValue, secretValue, onKey, onSecret, busy, onSave, onCancel }: {
  idPrefix: string
  keyValue: string
  secretValue: string
  onKey: (v: string) => void
  onSecret: (v: string) => void
  busy: boolean
  onSave: () => void
  onCancel?: () => void
}): React.JSX.Element {
  const ready = keyValue.trim().length > 0 && secretValue.trim().length > 0
  return (
    <div style={styles.form}>
      <div style={styles.help}>FlickrFetch needs a key of your own to make changes, so your edits have their own Flickr limit. It's free and takes about two minutes.</div>
      <ol style={styles.list}>
        <li>Press <button style={smallBtn} onClick={() => void window.flickrAPI.openExternal(GET_A_KEY)}>Get a key from Flickr <Icon name="external" /></button></li>
        <li>Ask for a non-commercial key. Any name and description will do, such as “My photo editing.”</li>
        <li>Flickr shows you a <b>Key</b> and a <b>Secret</b>. Copy each into its box below.</li>
      </ol>
      <div style={styles.row}>
        <label style={styles.label} htmlFor={`${idPrefix}-key`}>Key</label>
        <input id={`${idPrefix}-key`} style={styles.input} value={keyValue} onChange={e => onKey(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
      </div>
      <div style={styles.row}>
        <label style={styles.label} htmlFor={`${idPrefix}-secret`}>Secret</label>
        <input id={`${idPrefix}-secret`} style={styles.input} type="password" value={secretValue} onChange={e => onSecret(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
      </div>
      <div style={styles.row}>
        <button style={doThisSmallBtn} disabled={busy || !ready} onClick={onSave}>{busy ? 'Checking…' : 'Save key'}</button>
        {onCancel && <button style={smallBtn} disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
      <div style={styles.help}>Used only for editing. You stay signed in.</div>
    </div>
  )
}

export function AllowChangesForm({ idPrefix, locked, opened, busy, code, onCode, onOpen, onFinish, onCancel }: {
  idPrefix: string
  locked: boolean       // no key yet
  opened: boolean       // Flickr has been opened, so a code can be typed
  busy: boolean
  code: string
  onCode: (v: string) => void
  onOpen: () => void
  onFinish: () => void
  onCancel?: () => void
}): React.JSX.Element {
  const ready = code.replace(/[\s-]/g, '').length >= 6
  const codeRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (opened) codeRef.current?.focus() }, [opened])   // Flickr is open: the next thing to do is type its code
  return (
    <div style={styles.form}>
      <ol style={styles.list}>
        <li>
          <div style={styles.item}>
            <span>Press <b>Open Flickr</b>. It opens in your browser.</span>
            <div style={styles.row}>
              <button style={opened ? smallBtn : doThisSmallBtn} disabled={busy || locked} onClick={onOpen}>{opened ? 'Reopen Flickr' : 'Open Flickr'}</button>
            </div>
            {opened && <span style={styles.status} role="status">Flickr is open in your browser. Paste the code here when you have it.</span>}
          </div>
        </li>
        <li>On Flickr, choose to allow changes. Flickr then shows you a code.</li>
        <li>
          <div style={styles.item}>
            <span>Copy the code, come back here, and press <b>Finish</b>.</span>
            <div style={styles.row}>
              <label style={styles.label} htmlFor={`${idPrefix}-code`}>Code</label>
              <input id={`${idPrefix}-code`} ref={codeRef} style={styles.input} value={code} onChange={e => onCode(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy || !opened} />
            </div>
            <div style={styles.row}>
              <button style={doThisSmallBtn} disabled={busy || !opened || !ready} onClick={onFinish}>{busy ? 'Checking…' : 'Finish'}</button>
              {onCancel && <button style={smallBtn} disabled={busy} onClick={onCancel}>Cancel</button>}
            </div>
          </div>
        </li>
      </ol>
      <div style={styles.help}>FlickrFetch can change tags, titles and descriptions. It can't delete photos.</div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  form: { display: 'flex', flexDirection: 'column', gap: 8 },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  list: { margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--ff-text)' },
  label: { fontSize: 13, color: 'var(--ff-text)', minWidth: 80 },
  input: { ...fieldBox, flex: 1, minWidth: 160 },
  help: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  item: { display: 'flex', flexDirection: 'column', gap: 6 },
  status: { color: 'var(--ff-text-secondary)' }
}
