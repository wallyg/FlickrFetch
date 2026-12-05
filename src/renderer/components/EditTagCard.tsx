import React, { useEffect, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import { TagBox } from '../ui/TagBox'
import BatchEditButton from './BatchEditButton'
import { headingDialog, primaryBtn, quietBtn, chipRemovable, tabMark } from '../ui/kit'
import EditingSetup from './EditingSetup'
import { addTypedTags, parseTypedEntry, photosWord, staysOnPhotos, finishLines, runFraction, stillToDo, replaceOnPhoto, respellTooBig, longRunNotice, isVeryLongRun, NOT_COUNTED } from '../../shared/tagEdit'
import { sameTag } from '../../shared/tags'
import type { EditingStatus, KeyStatus, LeftAlone, TagEditPreview, TagEditProgress } from '../../shared/types'

// The Edit tag card (#311): replace a tag with other tags (or delete it, #309), on every photo that has it, or on one photo (the viewer's menu). One card, four steps: choose, preview ("N photos will
// change", Before and After), run (paced, can pause and pick up again), done (with Undo all). The first time it also holds the steps that turn
// editing on. Every other tag on a photo stays as it is. The work itself is in the main process; this card only asks and shows.

type Step = 'loading' | 'unavailable' | 'setup' | 'choose' | 'preview' | 'run'

const withDraft = (tags: string[], draft: string): string[] => addTypedTags(tags, parseTypedEntry(draft)).list

/** What the card can be opened with: tags to replace, tags to put in their place (a Health Check suggestion), whether it opens on Delete, and one photo to limit it to (id and its tags as the viewer shows them). */
export interface EditTagStart { from?: string[]; to?: string[]; deleting?: boolean; photo?: { id: string; tags: string[] }; typed?: TypedTag }
/** An oddly typed tag from Health Check that is also typed normally (#338). Once its photos are counted, the edit is limited to the ones typed that way. */
export interface TypedTag { tag: string; spelled: string; counted: boolean }

export default function EditTagCard({ initialFrom, initialTo, startDeleting, onlyPhoto, typed, onClose }: { initialFrom?: string[]; initialTo?: string[]; startDeleting?: boolean; onlyPhoto?: { id: string; tags: string[] }; typed?: TypedTag; onClose: () => void }): React.JSX.Element {
  const [step, setStep] = useState<Step>('loading')
  const [editing, setEditing] = useState<EditingStatus | null>(null)
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null)
  const [from, setFrom] = useState<string[]>(initialFrom ?? [])
  const [fromDraft, setFromDraft] = useState('')
  const [to, setTo] = useState<string[]>(initialTo ?? [])
  const [deleting, setDeleting] = useState(!!startDeleting)   // Delete instead of Replace: nothing is put in the tags' place (#309)
  const [scope, setScope] = useState(onlyPhoto ?? null)        // one photo, or null for every photo that has the tag
  const [toDraft, setToDraft] = useState('')
  const [count, setCount] = useState<number | null>(null)       // photos in your list that have the tag(s) to replace
  const [preview, setPreview] = useState<TagEditPreview | null>(null)
  const [progress, setProgress] = useState<TagEditProgress | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [leftAlone, setLeftAlone] = useState<LeftAlone | null>(null)   // the photos a finished run left alone for someone else's tags, and those tags

  const fromAll = withDraft(from, fromDraft)
  const toAll = deleting ? [] : withDraft(to, toDraft)
  // The limit to the oddly typed photos holds only while the tag being replaced is the one the card was opened with
  const asOpened = !scope && !!typed && fromAll.length === 1 && fromAll[0] === initialFrom?.[0]
  const limit = asOpened && typed.counted ? typed.tag : undefined

  // Open on what is going on: an edit still running (or left paused) is shown; otherwise, setup if editing is off, else the choice
  const load = (): void => {
    void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus(), window.flickrAPI.getTagEditStatus()]).then(([e, k, p]) => {
      setEditing(e); setKeyStatus(k)
      if (!e.available) { setStep('unavailable'); return }
      if (e.on && p && ['running', 'paused', 'stopped', 'undoing'].includes(p.state)) { setProgress(p); setStep('run'); return }
      setStep(e.on ? 'choose' : 'setup')
    }).catch(() => { setMessage("Couldn't read the editing settings. Close this and try again."); setStep('unavailable') })
  }
  useEffect(load, [])
  // After the sign-in that allows changes: show "Editing is on" and let the person carry on when ready
  const refreshSetup = (): void => { void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(([e, k]) => { setEditing(e); setKeyStatus(k) }).catch(() => undefined) }
  useEffect(() => window.flickrAPI.onTagEditProgress(setProgress), [])
  useEffect(() => {
    if (progress?.state === 'done' && (progress.othersTags ?? 0) > 0) void window.flickrAPI.getTagEditLeftAlone(progress.runId).then(setLeftAlone).catch(() => undefined)
    else setLeftAlone(null)
  }, [progress?.runId, progress?.state, progress?.othersTags])

  // How many photos have the tag(s), as you type
  useEffect(() => {
    if (step !== 'choose') return
    if (fromAll.length === 0) { setCount(null); return }
    if (scope) { setCount(scope.tags.some(t => fromAll.some(f => sameTag(t, f))) ? 1 : 0); return }
    let alive = true
    const timer = setTimeout(() => { void window.flickrAPI.previewTagEdit(fromAll, toAll, limit).then(p => { if (alive) { setCount(p.needsCount ? null : p.photos); if (p.needsCount) setMessage(NOT_COUNTED) } }).catch(() => { if (alive) setCount(null) }) }, 250)
    return () => { alive = false; clearTimeout(timer) }
  }, [step, scope, limit, fromAll.join('\u0000'), toAll.join('\u0000')])

  const toPreview = (): void => {
    if (scope) {   // one photo: its own tags tell exactly what would change
      const carries = scope.tags.some(t => fromAll.some(f => sameTag(t, f)))   // the same rule the run uses
      const changes = carries && replaceOnPhoto(scope.tags, fromAll, toAll).changed
      setPreview({ photos: carries ? 1 : 0, willChange: changes ? 1 : 0, alreadyHave: carries && !changes ? 1 : 0 }); setStep('preview')
      return
    }
    setBusy(true); setMessage('')
    void window.flickrAPI.previewTagEdit(fromAll, toAll, limit).then(p => { if (p.needsCount) { setMessage(NOT_COUNTED); return } setPreview(p); setStep('preview') }).catch(() => setMessage("Couldn't work out what would change. Nothing was changed.")).finally(() => setBusy(false))
  }
  const begin = (): void => {
    setBusy(true); setMessage('')
    void window.flickrAPI.startTagEdit(fromAll, toAll, scope?.id, limit).then(async r => {
      if (!r.ok) { setMessage(r.message); return }
      setProgress(await window.flickrAPI.getTagEditStatus())
      setStep('run')
    }).catch(() => setMessage('Something went wrong. Nothing was changed.')).finally(() => setBusy(false))
  }
  const act = (action: () => Promise<{ ok: true; runId: number } | { ok: false; message: string } | void>): void => {
    setMessage('')
    void action().then(async r => {
      if (r && !r.ok) { setMessage(r.message); return }
      setProgress(await window.flickrAPI.getTagEditStatus())
    }).catch(() => setMessage('Something went wrong. Try again.'))
  }
  const newEdit = (): void => { setScope(null); setDeleting(false); setFrom([]); setFromDraft(''); setTo([]); setToDraft(''); setPreview(null); setProgress(null); setMessage(''); setStep('choose') }

  const chips = (tags: string[]): React.JSX.Element => <span style={styles.chips}>{tags.map(t => <span key={t} style={styles.chip}>{t}</span>)}</span>
  const stays = staysOnPhotos(fromAll, toAll)
  const spellingOnly = stays.length > 0 && stays.length === fromAll.length && !stays.some(t => toAll.includes(t))   // the same tag, typed another way
  const limitNote = limit && typed ? `Only the photos spelled ${typed.spelled} change. Your other photos with this tag keep their spelling.` : ''

  let title = 'Edit tag'
  let body: React.ReactNode = null
  let foot: React.ReactNode = null

  if (step === 'loading') body = <span style={styles.hint}>Loading…</span>
  else if (step === 'unavailable') {
    body = <span style={styles.hint}>{message || "Editing isn't available in this version."}</span>
    foot = <button style={primaryBtn} onClick={onClose}>Close</button>
  } else if (step === 'setup' && editing && keyStatus) {
    title = 'Turn on editing'
    body = <EditingSetup editing={editing} keyStatus={keyStatus} onChanged={refreshSetup} />
    foot = <><span style={styles.grow}>One time only</span><button style={quietBtn} onClick={onClose}>Not now</button><button style={{ ...primaryBtn, opacity: editing.on ? 1 : 0.5 }} disabled={!editing.on} onClick={() => setStep('choose')}>Continue</button></>
  } else if (step === 'choose') {
    body = (
      <>
        <div style={styles.tabBar} role="tablist" aria-label="What to do with the tag">
          {([[false, 'Replace'], [true, 'Delete']] as [boolean, string][]).map(([isDelete, name]) => (
            <button key={name} role="tab" style={{ ...styles.tab, ...(deleting === isDelete ? styles.tabActive : {}) }} aria-selected={deleting === isDelete} onClick={() => setDeleting(isDelete)}>{name}</button>
          ))}
        </div>
        {scope && <span style={styles.hint}>Only this photo changes.</span>}
        <div style={styles.line}>
          <span style={styles.word}>{deleting ? 'Delete' : 'Replace'}</span>
          <TagBox tags={from} onChange={setFrom} draft={fromDraft} onDraft={setFromDraft} placeholder="The tag to replace" ariaLabel="Tags to replace" autoFocus={from.length === 0} style={{ flex: 1 }} />
        </div>
        {fromAll.length > 0 && count !== null && (
          <span style={styles.hint}>{scope
            ? (count === 0 ? 'This photo does not have this tag.' : 'This photo has it.')
            : limit ? (count === 0 ? `No photos are spelled ${typed?.spelled}.` : `${photosWord(count)} ${count === 1 ? 'is' : 'are'} spelled ${typed?.spelled}.`)
            : count === 0 ? 'No photos in your Tags list have this tag. To update the list, close this, click the Updated button at the top of Tags and choose Update now, then try again.' : `${photosWord(count)} in your Tags list ${count === 1 ? 'has' : 'have'} ${fromAll.length === 1 ? 'it' : 'one of them'}.`}</span>
        )}
        {!deleting && (
          <>
            <div style={styles.line}>
              <span style={styles.word}>with</span>
              <TagBox tags={to} onChange={setTo} draft={toDraft} onDraft={setToDraft} placeholder="Type or paste tags" ariaLabel="New tags" autoFocus={from.length > 0} style={{ flex: 1 }} />
            </div>
            <span style={styles.hint}>Press Return, Tab or comma after each tag, or paste a list. Every other tag on {scope ? 'this photo' : 'those photos'} stays as it is.</span>
          </>
        )}
        {deleting && <span style={styles.hint}>Every other tag on {scope ? 'this photo' : 'those photos'} stays as it is. You can undo it until you close the finished screen.</span>}
        {!deleting && stays.length > 0 && <span style={styles.hint}>{spellingOnly ? 'The tag stays on these photos; only its spelling changes.' : `${stays.map(t => `“${t}”`).join(', ')} stays on these photos; the new tags are added.`}</span>}
        {limitNote && <span style={styles.hint}>{limitNote}</span>}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </>
    )
    foot = <><button style={quietBtn} onClick={onClose}>Cancel</button><button style={{ ...primaryBtn, opacity: fromAll.length && (deleting || toAll.length) && !busy ? 1 : 0.5 }} disabled={!fromAll.length || (!deleting && !toAll.length) || busy} onClick={toPreview}>Preview</button></>
  } else if (step === 'preview' && preview) {
    const notice = scope ? null : longRunNotice(preview.willChange)   // one photo is never a long run
    const tooBig = scope ? null : respellTooBig(preview.respell, preview.photos)   // one photo is never too big
    const upTo = preview.respell ? 'up to ' : ''   // which photos are spelled otherwise is only known as each one is read
    body = (
      <>
        <div style={styles.big}>{tooBig ? 'Too many photos for one run' : preview.willChange === 0 ? 'No photos need to change' : deleting ? `${photosWord(preview.willChange)} will lose ${fromAll.length > 1 ? 'these tags' : 'this tag'}` : `${upTo ? 'Up to ' : ''}${photosWord(preview.willChange)} will change`}</div>
        {preview.alreadyHave > 0 && <span style={styles.hint}>{photosWord(preview.alreadyHave)} already {preview.alreadyHave === 1 ? 'has' : 'have'} these tags and {preview.alreadyHave === 1 ? 'is' : 'are'} skipped.</span>}
        {tooBig && <div style={styles.error} role="alert">{tooBig}</div>}
        {!tooBig && preview.respell && preview.willChange > 0 && <span style={styles.hint}>This only changes how the tag is spelled. Every photo that has it is read, and only the ones with another spelling change; the rest are left as they are.</span>}
        {limitNote && <span style={styles.hint}>{limitNote}</span>}
        {asOpened && !typed.counted && <span style={styles.hint}>FlickrFetch hasn't counted which photos are spelled {typed.spelled}. To change only those, close this and press Count odd spellings on the list first.</span>}
        {notice && !tooBig && <div style={styles.warn} role="note">{notice}</div>}
        <div style={styles.ba}><span style={styles.label}>Before</span>{chips(fromAll)}</div>
        <div style={styles.ba}><span style={styles.label}>After</span>{deleting ? <span style={styles.hint}>Deleted. Every other tag stays.</span> : chips(toAll)}</div>
        <span style={styles.hint}>The counts come from your Tags list. Each photo is checked on Flickr as it is changed, so the final number can be a little lower.</span>
        {message && <div style={styles.error} role="alert">{message}</div>}
      </>
    )
    foot = <><button style={quietBtn} onClick={() => setStep('choose')}>Back</button><button style={{ ...primaryBtn, opacity: preview.willChange && !busy && !tooBig ? 1 : 0.5 }} disabled={preview.willChange === 0 || busy || !!tooBig} onClick={begin}>{tooBig ? 'Change' : <>{deleting ? 'Delete from' : 'Change'} {upTo}{photosWord(preview.willChange)}{!scope && isVeryLongRun(preview.willChange) ? ' anyway' : ''}</>}</button></>
  } else if (step === 'run' && progress) {
    const p = progress
    const going = p.state === 'running' || p.state === 'undoing'
    const finished = p.state === 'done' || p.state === 'undone'
    const left = stillToDo(p)
    if (finished) {
      body = (
        <>
          {finishLines(p).map((l, i) => <div key={i} style={i === 0 ? styles.ok : styles.hint}>{l}</div>)}
          {p.state === 'done' && p.changed > 0 && <span style={styles.hint}>Undo puts every photo's tags back as they were before this change. It is here until you close this.</span>}
          {p.state === 'done' && (p.othersTags ?? 0) > 0 && (
            <div><BatchEditButton label={`Open ${(p.othersTags ?? 0) === 1 ? 'it' : 'them'} in Flickr's organizer`} style={styles.organizerBtn} getIds={async () => (await window.flickrAPI.getTagEditLeftAlone(p.runId)).ids} /></div>
          )}
          {leftAlone && leftAlone.tags.length > 0 && <span style={styles.hint}>Added by someone else: {leftAlone.tags.join(', ')}.</span>}
          <span style={styles.hint}>Your Tags list updates from Flickr by itself in a moment, so the change shows there. If it does not, close this, click the Updated button at the top of Tags and choose Update now.</span>
        </>
      )
      foot = <>{p.state === 'done' && p.changed > 0 && <button style={quietBtn} onClick={() => act(() => window.flickrAPI.undoTagEdit(p.runId))}>Undo all</button>}<button style={quietBtn} onClick={newEdit}>Edit another tag</button><button style={primaryBtn} onClick={onClose}>Close</button></>
    } else {
      const count = p.state === 'undoing' ? `${p.undone.toLocaleString('en-US')} of ${(p.undone + p.changed).toLocaleString('en-US')} photos put back` : `${p.done.toLocaleString('en-US')} of ${p.total.toLocaleString('en-US')} photos`
      body = (
        <>
          <div style={styles.line1}><b style={{ color: 'var(--ff-navy)' }}>{count}</b> · {going ? (p.state === 'undoing' ? 'putting tags back' : 'running') : p.state === 'stopped' ? 'stopped' : 'paused'}</div>
          <div style={styles.bar} aria-hidden="true"><i style={{ ...styles.barFill, width: `${Math.round(runFraction(p) * 100)}%` }} /></div>
          {p.message && <div style={styles.error} role="alert">{p.message}</div>}
          <span style={styles.hint}>{going ? 'You can close this. It keeps going.' : p.changed === 0 ? 'Nothing is running and no photo has changed. Pick it up again, or discard it.' : 'Nothing is running. Close this, or pick it up again.'} If you quit FlickrFetch, it picks up where it left off the next time you open Edit tag.</span>
          {finishLines({ ...p, state: 'done' }).length > 1 && !going && <span style={styles.hint}>{finishLines({ ...p, state: 'done' }).slice(1).join(' ')}</span>}
        </>
      )
      foot = going
        ? <>{p.state === 'running' && <button style={quietBtn} onClick={() => act(() => window.flickrAPI.pauseTagEdit())}>Pause</button>}<button style={quietBtn} onClick={() => act(() => window.flickrAPI.stopTagEdit())}>Stop</button></>
        : <>{p.changed > 0 && <button style={quietBtn} onClick={() => act(() => window.flickrAPI.undoTagEdit(p.runId))}>Undo all</button>}{p.changed === 0 && <button style={quietBtn} onClick={() => void window.flickrAPI.discardTagEdit(p.runId).then(r => { if (r.ok) newEdit(); else setMessage(r.message) }).catch(() => setMessage('Something went wrong. Try again.'))}>Discard</button>}{left > 0 && p.undone === 0 && <button style={primaryBtn} onClick={() => act(() => window.flickrAPI.resumeTagEdit(p.runId))}>Resume</button>}<button style={quietBtn} onClick={onClose}>Close</button></>
    }
    if (message) body = <>{body}<div style={styles.error} role="alert">{message}</div></>
  }

  return (
    <Dialog label={title} size="medium" onClose={onClose} cardStyle={{ padding: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={onClose} /></div>
      <div style={styles.bodyBox}>{body}</div>
      {foot && <div style={styles.foot}>{foot}</div>}
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  bodyBox: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)' },
  foot: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' },
  grow: { flex: 1, fontSize: 12, color: 'var(--ff-text-secondary)' },
  line: { display: 'flex', alignItems: 'flex-start', gap: 8 },
  word: { minWidth: 56, paddingTop: 4, fontWeight: 700, color: 'var(--ff-navy)' },
  // The same tabs as the screens (grey words, a pink underline under the one you are on), not a pink box: a pink box above the pink tag chips read as one more tag
  tabBar: { display: 'flex', gap: 0, borderBottom: '1px solid var(--ff-border)' },
  tab: { ...tabMark, background: 'none', border: 'none', borderBottom: '2px solid transparent', padding: '8px 16px', fontSize: 14, fontWeight: 400, color: 'var(--ff-text-secondary)', cursor: 'pointer' },
  tabActive: { color: 'var(--ff-pink)', borderBottom: '2px solid var(--ff-pink)' },
  organizerBtn: { ...quietBtn },
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
  warn: { fontSize: 12, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '8px 12px' },
  big: { fontSize: 18, fontWeight: 700, color: 'var(--ff-navy)' },
  ba: { display: 'flex', alignItems: 'baseline', gap: 8 },
  label: { minWidth: 56, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--ff-text-secondary)' },
  chips: { display: 'inline-flex', flexWrap: 'wrap', gap: 4 },
  chip: { ...chipRemovable, padding: '2px 8px' },
  ok: { fontSize: 16, fontWeight: 700, color: 'var(--ff-navy)' },
  line1: { fontSize: 13 },
  bar: { height: 8, borderRadius: 4, background: 'var(--ff-border)', overflow: 'hidden' },
  barFill: { display: 'block', height: '100%', background: 'var(--ff-blue)', transition: 'width 0.3s' }
}
