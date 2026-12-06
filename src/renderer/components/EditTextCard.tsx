import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import EditingSetup from './EditingSetup'
import TextUndoLine from './TextUndoLine'
import SuggestedChange from './SuggestedChange'
import { titleChanges } from '../../shared/titleDiff'
import { headingDialog, primaryBtn, quietBtn, putAsideBtn, fieldBox } from '../ui/kit'
import { markOf, textNews, useTextNews } from '../ui/textBus'
import { changeFor, clearsDescription, forEditing, hasChange, sendLine, takenLine } from '../../shared/textEdit'
import type { EditingStatus, KeyStatus, TextChange, TextEditOpen, TextField } from '../../shared/types'

// The card that edits one photo's title and description (#337). It reads both from Flickr as it opens, sends only what changed, and asks before it
// removes a description. Save writes and closes. From a list, Save and next carries on down it. The buttons never change places: Cancel (or Skip),
// Save, Save and next; the pink one is what Return does. The work itself is in the main process.

export interface TextTarget { photoId: string; title: string; thumbUrl?: string; dateTaken?: string }
/** A list to carry on down: next gives the photo after this one (null at the end), count says where this one is, such as "3 of 349". */
export interface TextWalk { next: (after: string) => Promise<TextTarget | null>; count: (photoId: string) => string }
export interface EditTextStart {
  target: TextTarget
  focus: TextField                 // where the cursor starts
  offerTitle: boolean              // fill in a suggested title (not when you came to fix the description)
  walk?: TextWalk                  // opened from a list
  fine?: { label: string; mark: (photoId: string) => Promise<void> }   // "This one is fine" from a list
}

type Step = 'loading' | 'unavailable' | 'setup' | 'edit' | 'done'
type Loaded = Extract<TextEditOpen, { ok: true }>

const HAS_CODE = /<[a-z/][^<>]*>|&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i
const named = (title: string): string => title || '(no title)'

export default function EditTextCard({ target: first, focus, offerTitle, walk, fine, onClose }: EditTextStart & { onClose: () => void }): React.JSX.Element {
  const [step, setStep] = useState<Step>('loading')
  const [editing, setEditing] = useState<EditingStatus | null>(null)
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null)
  const [target, setTarget] = useState(first)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [started, setStarted] = useState({ title: '', description: '' })   // what the boxes held when the card filled them, suggestion and all: only typing beyond that is lost on a click outside
  const [leaving, setLeaving] = useState(false)   // a click outside the card while there is typing that is not saved
  const [asking, setAsking] = useState<{ goOn: boolean } | null>(null)   // waiting for a yes to removing the description; goOn: Save and next was pressed
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [onFlickr, setOnFlickr] = useState<string | null>(null)   // the description Flickr has, when it changed after the card read it
  const [walking, setWalking] = useState(false)    // Save and next or Skip has been used: the card is going down the list
  const [last, setLast] = useState<{ photoId: string; title: string } | null>(null)   // saved just before this one
  const request = useRef(0)
  const alive = useRef(true)
  const titleRef = useRef<HTMLTextAreaElement | null>(null)
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useTextNews()

  const load = (t: TextTarget): void => {
    const mine = ++request.current
    setTarget(t); setLoaded(null); setMessage(''); setAsking(null); setOnFlickr(null); setStep('edit')
    void window.flickrAPI.openTextEdit(t.photoId).then(r => {
      if (!alive.current || mine !== request.current) return
      if (!r.ok) { setMessage(r.message); return }
      const first = { title: offerTitle && r.suggestion ? r.suggestion.title : r.text.title, description: forEditing(r.text.description) }
      setLoaded(r); setStarted(first); setTitle(first.title); setDescription(first.description)
    }).catch(() => { if (alive.current && mine === request.current) setMessage("Couldn't read this photo from Flickr. Try again.") })
  }

  // Editing off: the same steps that turn it on for tags come first
  const begin = (): void => {
    setStep('loading')
    void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(([e, k]) => {
      if (!alive.current) return
      setEditing(e); setKeyStatus(k)
      if (!e.available) setStep('unavailable'); else if (!e.on) setStep('setup'); else load(target)
    }).catch(() => { if (alive.current) { setMessage("Couldn't read the editing settings. Close this and try again."); setStep('unavailable') } })
  }
  useEffect(begin, [])
  const refreshSetup = (): void => { void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(([e, k]) => { setEditing(e); setKeyStatus(k) }).catch(() => undefined) }

  // The cursor goes to the field you came for, once the text is there
  const focused = useRef('')
  useEffect(() => {
    if (!loaded || focused.current === target.photoId) return
    focused.current = target.photoId
    if (focus === 'description') { descriptionRef.current?.focus(); descriptionRef.current?.select() }
    else { const box = titleRef.current; box?.focus(); box?.setSelectionRange(box.value.length, box.value.length) }
  }, [loaded])

  // The title box grows with a long title, so all of it can be read
  useLayoutEffect(() => { const box = titleRef.current; if (box) { box.style.height = 'auto'; box.style.height = `${box.scrollHeight + 2}px` } }, [title, loaded, step])

  const suggestion = offerTitle ? loaded?.suggestion : undefined
  const change: TextChange = loaded ? changeFor(loaded.text, { title, description }) : {}
  const bareStart = suggestion?.kind === 'start' && title === suggestion.title   // only the filled-in start: not a title yet
  if (bareStart) delete change.title
  const canSave = !!loaded && hasChange(change) && !busy

  const advance = async (): Promise<void> => {
    setWalking(true)
    let next: TextTarget | null = null
    try { next = await walk!.next(target.photoId) } catch { if (alive.current) setMessage("Couldn't open the next photo. Close this and carry on from the list."); return }
    if (!alive.current) return
    if (next) load(next); else setStep('done')
  }

  const save = async (goOn: boolean, sure = false): Promise<void> => {
    if (!canSave || !loaded) return
    if (clearsDescription(loaded.text, change) && !sure) { setAsking({ goOn }); return }
    const photoId = target.photoId
    setBusy(true); setMessage(''); setAsking(null)
    try {
      const r = await window.flickrAPI.saveTextEdit(photoId, loaded.text, change, sure)
      if (r.ok) {
        textNews({ photoId, text: r.text, ...(r.editId !== null ? { mark: { editId: r.editId, sure: true, note: '' }, changed: true } : {}) })
        if (!alive.current) return
        // What is typed is now what Flickr has, so nothing is waiting to be saved if the next photo cannot be opened
        setLoaded({ ...loaded, text: r.text }); setTitle(r.text.title); setDescription(forEditing(r.text.description)); setStarted({ title: r.text.title, description: forEditing(r.text.description) })
        if (goOn && walk) { setLast({ photoId, title: r.text.title }); await advance() } else onClose()
      } else {
        textNews({ photoId, text: r.text, ...(r.why === 'unsure' && r.editId !== undefined ? { mark: { editId: r.editId, sure: false, note: '' }, changed: true } : {}) })
        if (!alive.current) return
        setMessage(r.message)
        if (r.why === 'unsure') setLoaded(null)   // what Flickr has is not known: read it again before sending anything more
        if (r.why === 'changed' && r.text) {
          // What you typed stays; a box you had not touched takes what Flickr has now
          if (change.title === undefined) setTitle(r.text.title)
          if (change.description === undefined) setDescription(forEditing(r.text.description))
          else if (r.text.description !== loaded.text.description) setOnFlickr(forEditing(r.text.description))
          setLoaded({ ...loaded, text: r.text })
        }
      }
    } catch {
      if (alive.current) setMessage('Something went wrong. Close this and open it again to see what Flickr has.')
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const markFine = async (): Promise<void> => {
    setBusy(true)
    try { await fine!.mark(target.photoId); if (walking) await advance(); else onClose() }
    catch { if (alive.current) setMessage("Couldn't mark it. Try again.") }
    finally { if (alive.current) setBusy(false) }
  }

  const lastLine = last && (
    <div style={styles.last}>
      {markOf(last.photoId) ? <TextUndoLine photoId={last.photoId} label="Saved" detail={named(last.title)} /> : <span style={styles.hint}>Put back as it was.</span>}
    </div>
  )

  let body: React.ReactNode
  let foot: React.ReactNode = <button style={quietBtn} onClick={onClose}>Close</button>
  if (step === 'loading') body = <span style={styles.hint}>Loading…</span>
  else if (step === 'unavailable') body = <span style={styles.hint}>{message || "Editing isn't available in this version."}</span>
  else if (step === 'setup' && editing && keyStatus) {
    body = <EditingSetup editing={editing} keyStatus={keyStatus} onChanged={refreshSetup} />
    foot = <><span style={styles.grow}>One time only</span><button style={quietBtn} onClick={onClose}>Not now</button><button style={{ ...primaryBtn, opacity: editing.on ? 1 : 0.5 }} disabled={!editing.on} onClick={begin}>Continue</button></>
  } else if (step === 'done') {
    body = <b>That was the last photo in this list.</b>
    foot = <button style={primaryBtn} onClick={onClose}>Close</button>
  } else {
    const taken = takenLine(loaded?.dateTaken || target.dateTaken || '')
    const thumb = loaded?.thumbUrl || target.thumbUrl
    const now = loaded ? named(loaded.text.title) : ''
    const filledIn = !!suggestion && title === suggestion.title
    // "This one is fine" sits with the field you came to look at, and says when it is the answer
    const fineLine = fine && (
      <span style={styles.hint}>{fine.label === 'This spelling is fine' ? 'Not a typo? ' : 'Nothing to fix? '}<button style={putAsideBtn} disabled={busy} onClick={() => void markFine()}>{fine.label}</button></span>
    )
    body = (
      <>
        <div style={styles.who}>
          {thumb ? <img src={thumb} alt="" style={styles.thumb} /> : <span style={styles.thumb} />}
          <span style={styles.hint}>{taken}{taken && !loaded ? <br /> : null}{loaded ? null : message ? named(target.title) : 'Reading this photo from Flickr…'}</span>
        </div>
        {loaded && (
          <>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="ff-edit-title">Title</label>
              <textarea id="ff-edit-title" ref={titleRef} style={styles.title} rows={1} value={title} placeholder="No title" autoComplete="off" spellCheck={false} disabled={busy}
                onChange={e => { setTitle(e.target.value.replace(/[\r\n]+/g, ' ')); setAsking(null) }}
                onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void save(walking) } }} />
              {filledIn && suggestion.kind === 'fix' && <SuggestedChange from={loaded.text.title} to={suggestion.title} />}
              <span style={styles.hint}>
                {filledIn ? (suggestion.kind === 'start' ? 'Started from the photos taken around it. ' : titleChanges(loaded.text.title, suggestion.title).length ? 'Filled in above. ' : 'Suggested title filled in. ') : ''}Now on Flickr: {now}
              </span>
              {suggestion && !filledIn && title === loaded.text.title && <span><button style={putAsideBtn} onClick={() => setTitle(suggestion.title)}>Use the suggestion: {suggestion.title}</button></span>}
              {focus === 'title' && fineLine}
            </div>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="ff-edit-description">Description</label>
              <textarea id="ff-edit-description" ref={descriptionRef} style={styles.area} rows={8} value={description} placeholder="No description" disabled={busy}
                onChange={e => { setDescription(e.target.value); setAsking(null) }} />
              {HAS_CODE.test(description) && <span style={styles.hint}>Shown as Flickr stores it, link code included.</span>}
              {focus === 'description' && fineLine}
            </div>
            {onFlickr !== null && <div style={styles.warn} role="note"><span>The description on Flickr now:</span><span style={styles.quoted}>{onFlickr || '(no description)'}</span></div>}
            <div style={styles.send}>{bareStart && !hasChange(change) ? 'Add the rest of the title, or change it.' : sendLine(change)}</div>
            {asking && (
              <div style={styles.warn} role="alert">
                <span>This removes the description from the photo on Flickr.</span>
                <div style={styles.actions}>
                  <button style={quietBtn} onClick={() => { setDescription(forEditing(loaded.text.description)); setAsking(null) }}>Keep it</button>
                  <button style={quietBtn} onClick={() => void save(asking.goOn, true)}>Remove the description and save</button>
                </div>
              </div>
            )}
          </>
        )}
        {leaving && (
          <div style={styles.warn} role="alert">
            <span>What you typed here is not saved.</span>
            <div style={styles.actions}>
              <button style={quietBtn} onClick={() => setLeaving(false)}>Keep editing</button>
              <button style={quietBtn} onClick={onClose}>Close without saving</button>
            </div>
          </div>
        )}
        {message && <div style={styles.error} role="alert">{message}</div>}
        {!loaded && message && <TextUndoLine photoId={target.photoId} />}
        {!loaded && message && <div><button style={quietBtn} onClick={() => load(target)}>Read it again</button></div>}
      </>
    )
    const off = (yes: boolean): React.CSSProperties => (yes ? {} : { opacity: 0.5 })
    const saveButton = (main: boolean): React.JSX.Element => <button style={{ ...(main ? primaryBtn : quietBtn), ...off(canSave) }} disabled={!canSave} onClick={() => void save(false)}>{busy ? 'Saving…' : 'Save'}</button>
    const nextButton = (main: boolean): React.JSX.Element => <button style={{ ...(main ? primaryBtn : quietBtn), ...off(canSave) }} disabled={!canSave} onClick={() => void save(true)}>Save and next</button>
    const leave = walking ? <button style={quietBtn} disabled={busy} onClick={() => void advance()}>Skip</button> : <button style={quietBtn} onClick={onClose}>Cancel</button>
    foot = <>{leave}{saveButton(!walk || !walking)}{walk && nextButton(walking)}</>
  }

  const heading = step === 'setup' ? 'Turn on editing' : 'Edit title and description'
  const count = walking && step === 'edit' ? walk?.count(target.photoId) : ''
  return (
    <Dialog label={heading} width={560} onClose={onClose} onBackdrop={() => { if (loaded && (title !== started.title || description !== started.description) && !busy) setLeaving(true); else onClose() }} cardStyle={{ padding: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={{ ...headingDialog, flex: 1 }}>{heading}</h2>{count && <span style={styles.count}>{count}</span>}<CloseButton onClick={onClose} /></div>
      <div style={styles.bodyBox}>{body}</div>
      {lastLine}
      <div style={styles.foot}>{foot}</div>
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', gap: 8, padding: '16px 24px 8px' },
  count: { fontSize: 12, color: 'var(--ff-text-secondary)', fontVariantNumeric: 'tabular-nums' },
  bodyBox: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0 },
  last: { padding: '8px 24px', borderTop: '1px solid var(--ff-border)' },
  foot: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' },
  grow: { flex: 1, fontSize: 12, color: 'var(--ff-text-secondary)' },
  who: { display: 'flex', alignItems: 'center', gap: 12 },
  thumb: { width: 96, height: 96, borderRadius: 6, objectFit: 'cover', background: 'var(--ff-border)', flexShrink: 0 },
  field: { display: 'flex', flexDirection: 'column', gap: 4 },
  label: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--ff-text-secondary)' },
  title: { ...fieldBox, width: '100%', boxSizing: 'border-box', fontSize: 14, fontFamily: 'inherit', resize: 'none', overflow: 'hidden', lineHeight: 1.4 },
  area: { ...fieldBox, width: '100%', boxSizing: 'border-box', resize: 'vertical', minHeight: 144, fontFamily: 'inherit', lineHeight: 1.45 },
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)', overflowWrap: 'anywhere' },
  send: { fontSize: 12, background: 'var(--ff-info-bg)', border: '1px solid var(--ff-info-line)', borderRadius: 6, padding: '6px 12px' },
  warn: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, fontSize: 12, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '8px 12px' },
  quoted: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  actions: { display: 'flex', flexWrap: 'wrap', gap: 8 },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' }
}
