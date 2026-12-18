import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import EditingSetup from './EditingSetup'
import TextUndoLine from './TextUndoLine'
import SuggestedChange from './SuggestedChange'
import { straightNote } from '../../shared/straighten'
import { titleChanges, keptSpelling, keptLabel } from '../../shared/titleDiff'
import { headingDialog, primaryBtn, quietBtn, putAsideBtn, fieldBox } from '../ui/kit'
import { backgroundSaves, clearNote, markOf, textNews, useBackgroundSaves, useTextNews } from '../ui/textBus'
import { troubleLine, type BackgroundSave } from '../ui/saveTracker'
import { changeFor, clearsDescription, forEditing, hasChange, sendLine, takenLine } from '../../shared/textEdit'
import type { EditingStatus, KeyStatus, TextChange, TextEditOpen, TextField } from '../../shared/types'

const READ_AHEAD_MS = 60_000   // a photo read ahead is used only if it was read this recently (a save still checks Flickr first)

// The card that edits one photo's title and description (#337). It reads both from Flickr as it opens, sends only what changed, and asks before it
// removes a description. Save writes and closes. From a list, Save and next carries on down it: it hands the save over and opens the next photo
// at once, read ahead while you work on this one, and a line at the foot says how the saves are going (#407). The buttons never change places:
// Cancel (or Skip), Save, Save and next; the pink one is what Return does. From a list, "This one is fine" sits apart at the left (#482). The work itself is in the main process.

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
  const sent = useRef(new Set<number>())   // the saves handed over from this card
  const ahead = useRef<{ photoId: string; at: number; read: Promise<TextEditOpen> } | null>(null)   // the next photo, read ahead
  const saves = useBackgroundSaves().filter(e => sent.current.has(e.id))
  const alive = useRef(true)
  const titleRef = useRef<HTMLTextAreaElement | null>(null)
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false; backgroundSaves().release(sent.current) } }, [])
  // Saves from this card that Flickr has: counted in the foot, and the Saved line flashes green as each one lands (UAT 3.24). An Undo takes one off.
  const sentPhotos = useRef(new Set<string>())
  const landed = useRef(new Map<string, number>())
  const [savedCount, setSavedCount] = useState(0)
  const [flash, setFlash] = useState(false)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(flashTimer.current), [])
  useTextNews(news => {
    if (!news.changed || !sentPhotos.current.has(news.photoId)) return
    const editId = news.mark?.editId
    if (editId != null && landed.current.get(news.photoId) !== editId) {
      landed.current.set(news.photoId, editId); setSavedCount(landed.current.size)
      setFlash(true); clearTimeout(flashTimer.current); flashTimer.current = setTimeout(() => setFlash(false), 1200)
    } else if (news.mark && editId === null && landed.current.delete(news.photoId)) setSavedCount(landed.current.size)
  })

  // Read the photo from Flickr (or take it as read ahead), after any save of it still on its way. typed: what was typed in the fields a save that
  // did not go through was changing, put back over what Flickr has now (the other field shows Flickr's).
  const load = (t: TextTarget, typed?: { title?: string; description?: string }): void => {
    const mine = ++request.current
    setTarget(t); setLoaded(null); setMessage(''); setAsking(null); setOnFlickr(null); setStep('edit')
    const early = ahead.current
    ahead.current = null
    const fresh = !typed && early && early.photoId === t.photoId && Date.now() - early.at < READ_AHEAD_MS && !saving(t.photoId)
    void (fresh ? early.read : backgroundSaves().waitFor(t.photoId).then(() => window.flickrAPI.openTextEdit(t.photoId))).then(r => {
      if (!alive.current || mine !== request.current) return
      if (!r.ok) { setMessage(r.message); return }
      const first = { title: offerTitle && r.suggestion ? r.suggestion.title : r.text.title, description: forEditing(r.text.description) }
      setLoaded(r); setStarted(first); setTitle(typed?.title ?? first.title); setDescription(typed?.description ?? first.description)
      readAhead(t.photoId)
    }).catch(() => { if (alive.current && mine === request.current) setMessage("Couldn't read this photo from Flickr. Try again.") })
  }
  const saving = (photoId: string): boolean => backgroundSaves().entries().some(e => e.photoId === photoId && e.state === 'saving')
  // From a list, the photo after this one is read while you work on this one, so Save and next shows it at once
  const readAhead = (photoId: string): void => {
    if (!walk) return
    void walk.next(photoId).then(n => {
      if (!n || !alive.current || saving(n.photoId)) return
      const read = window.flickrAPI.openTextEdit(n.photoId)
      read.catch(() => undefined)
      ahead.current = { photoId: n.photoId, at: Date.now(), read }
    }).catch(() => undefined)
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
    if (goOn && walk) {
      // Save and next does not wait: the save goes on its way and the next photo opens (#407)
      const id = backgroundSaves().send({ photoId, shown: named(title.trim()), boxes: { ...(change.title !== undefined ? { title } : {}), ...(change.description !== undefined ? { description } : {}) }, opened: loaded.text, change, mayClear: sure })
      sent.current.add(id); sentPhotos.current.add(photoId)
      setAsking(null); setMessage(''); setLast({ photoId, title: named(title.trim()) })
      setStarted({ title, description })   // nothing typed is lost if the next photo cannot be opened
      await advance()
      return
    }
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
      if (alive.current) setMessage("Couldn't tell if it saved. Close this and open it again to see what Flickr has.")
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const markFine = async (): Promise<void> => {
    setBusy(true)
    // #482: opened from a list, it always moves on to the next photo, like Save and next (it used to close the card on the first photo)
    try { await fine!.mark(target.photoId); if (walk) await advance(); else onClose() }
    catch { if (alive.current) setMessage("Couldn't mark it. Try again.") }
    finally { if (alive.current) setBusy(false) }
  }

  // A save that did not go through: open the photo again with what was typed, to look and save it again
  const sortOut = (e: BackgroundSave): void => {
    backgroundSaves().dismiss(e.id); clearNote(e.photoId)
    if (last?.photoId === e.photoId) setLast(null)   // nothing was saved or put back: the foot has nothing to say about it
    load({ photoId: e.photoId, title: e.shown }, e.boxes)
  }
  const lastSaving = !!last && saves.some(e => e.photoId === last.photoId && e.state === 'saving')
  const others = saves.filter(e => e.state === 'saving' && e.photoId !== last?.photoId).length
  const trouble = saves.filter(e => e.state === 'trouble')
  const lastShown = !!last && !trouble.some(e => e.photoId === last.photoId)
  const lastLine = (lastShown || trouble.length > 0 || savedCount > 0) && (
    <div style={styles.last}>
      {trouble.map(e => (
        <div key={e.id} style={styles.trouble} role="alert">
          <span style={styles.troubleHead}>Didn't save</span>
          <span style={styles.troubleText}><span style={styles.detailName}>{e.shown}</span> {troubleLine(e.why ?? 'failed', e.message ?? '')}</span>
          {e.why === 'failed'
            ? <button style={putAsideBtn} onClick={() => backgroundSaves().retry(e.id)}>Try again</button>
            : <button style={putAsideBtn} onClick={() => sortOut(e)}>Open it</button>}
        </div>
      ))}
      {(lastShown || savedCount > 0) && (
        <div style={styles.lastRow}>
          <div style={{ ...styles.flashBox, ...(flash ? styles.flashOn : {}) }}>
            {lastShown && last && (lastSaving
              ? <div style={styles.savingLine} role="status"><span style={styles.saving}>Saving…</span><span style={styles.detailName}>{last.title}</span></div>
              : markOf(last.photoId)?.editId != null ? <TextUndoLine photoId={last.photoId} label="Saved" detail={named(last.title)} /> : <span style={styles.hint}>Put back as it was.</span>)}
          </div>
          {savedCount > 0 && <span style={styles.tally} role="status">{savedCount.toLocaleString('en-US')} saved to Flickr</span>}
        </div>
      )}
      {others > 0 && <span style={styles.hint}>{others === 1 ? 'One more is still saving.' : `${others} more are still saving.`}</span>}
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
    // "This one is fine" is a button at the left of the bottom row, apart from Cancel, Save and Save and next (#482, Option B: as a gray link under
    // the suggestion it was easy to miss). For a spelling it names the word it keeps, so it can't be read as approving the fix filled in above;
    // from a list it goes on to the next photo and says so
    const kept = fine?.label === 'This spelling is fine' && suggestion?.kind === 'fix' && loaded ? keptSpelling(loaded.text.title, suggestion.title) : null
    const fineText = `${kept ? `Keep \u201c${keptLabel(kept)}\u201d` : fine?.label ?? ''}${walk ? ', next' : ''}`
    const fineFoot = fine && loaded && (
      <span style={styles.fineFoot}><span style={styles.hint}>{fine.label === 'This spelling is fine' ? 'Not a typo?' : 'Nothing to fix?'}</span><button style={quietBtn} disabled={busy} title={kept ? `Mark \u201c${kept}\u201d as spelled right, in every title that has it. Nothing is changed on Flickr.` : undefined} onClick={() => void markFine()}>{fineText}</button></span>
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
              {/* What was filled in, with its note; then the title as Flickr has it, on its own line (UAT 3.24), in a panel of their own with room
                  to read (#482) */}
              <div style={styles.sugPanel}>
              {filledIn && suggestion.kind === 'fix' && titleChanges(loaded.text.title, suggestion.title).length > 0 && <SuggestedChange from={loaded.text.title} to={suggestion.title} note="(filled in above)" />}
              {filledIn && suggestion.kind === 'fix' && titleChanges(loaded.text.title, suggestion.title).length === 0 && <span style={styles.hint}>Suggested title filled in above.</span>}
              {filledIn && suggestion.kind === 'start' && <span style={styles.hint}>Started from the photos taken around it (filled in above).</span>}
              {/* Save straightens curly marks and joins accents (#485, 3.36): said as soon as the box holds one, or when the straightened title was filled in */}
              {(straightNote(title, 'title') || (filledIn && suggestion.kind === 'fix' ? straightNote(loaded.text.title, 'title') : '')) && <span style={styles.hint}>{straightNote(title, 'title') || straightNote(loaded.text.title, 'title')}</span>}
              <div style={styles.onFlickr}><span style={styles.onFlickrLabel}>On Flickr now:</span><span style={styles.onFlickrText}>{now}</span></div>
              {suggestion && !filledIn && title === loaded.text.title && <span><button style={putAsideBtn} onClick={() => setTitle(suggestion.title)}>Use the suggestion: {suggestion.title}</button></span>}
              </div>
            </div>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="ff-edit-description">Description</label>
              <textarea id="ff-edit-description" ref={descriptionRef} style={styles.area} rows={8} value={description} placeholder="No description" disabled={busy}
                onChange={e => { setDescription(e.target.value); setAsking(null) }} />
              {HAS_CODE.test(description) && <span style={styles.hint}>Shown as Flickr stores it, link code included.</span>}
              {description !== forEditing(loaded.text.description) && straightNote(description, 'description') && <span style={styles.hint}>{straightNote(description, 'description')}</span>}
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
    const saveButton = (main: boolean): React.JSX.Element => <button style={{ ...(main ? primaryBtn : quietBtn), ...off(canSave) }} disabled={!canSave} onClick={() => void save(false)}>{busy ? (backgroundSaves().entries().some(e => e.state === 'saving') ? 'Waiting for earlier saves…' : 'Saving…') : 'Save'}</button>
    const nextButton = (main: boolean): React.JSX.Element => <button style={{ ...(main ? primaryBtn : quietBtn), ...off(canSave) }} disabled={!canSave} onClick={() => void save(true)}>Save and next</button>
    const leave = walking ? <button style={quietBtn} disabled={busy} onClick={() => void advance()}>Skip</button> : <button style={quietBtn} onClick={onClose}>Cancel</button>
    foot = <>{fineFoot}{leave}{saveButton(!walk || !walking)}{walk && nextButton(walking)}</>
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
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
  lastRow: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 },
  flashBox: { flex: 1, minWidth: 0, borderRadius: 6, padding: '2px 6px', margin: '-2px -6px', transition: 'background-color 0.9s ease-out' },
  flashOn: { backgroundColor: 'var(--ff-success-bg)', transition: 'none' },
  tally: { fontSize: 12, fontWeight: 700, color: 'var(--ff-success-ink)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  onFlickr: { display: 'flex', alignItems: 'baseline', gap: 12, fontSize: 13 },
  sugPanel: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4, padding: '8px 12px', background: 'var(--ff-warm)', borderRadius: 8 },
  fineFoot: { display: 'flex', alignItems: 'center', gap: 8, marginRight: 'auto', minWidth: 0 },
  onFlickrLabel: { minWidth: 96, flexShrink: 0, color: 'var(--ff-text)' },
  onFlickrText: { color: 'var(--ff-text)', overflowWrap: 'anywhere', minWidth: 0 },
  savingLine: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 },
  saving: { fontSize: 13, fontWeight: 700, color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap' },
  detailName: { fontSize: 12, color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
  trouble: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, marginBottom: 4 },
  troubleHead: { fontSize: 13, fontWeight: 700, color: 'var(--ff-warning-text)', whiteSpace: 'nowrap' },
  troubleText: { display: 'flex', flexDirection: 'column', fontSize: 12, color: 'var(--ff-text-secondary)', minWidth: 0, flex: 1 }
}
