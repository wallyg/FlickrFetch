import React, { useEffect, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import { TagBox } from '../ui/TagBox'
import { headingDialog, primaryBtn, quietBtn, chipRemovable } from '../ui/kit'
import EditingSetup from './EditingSetup'
import { addTypedTags, parseTypedEntry, photosWord, editMinutes, LONG_RUN_MINUTES, staysOnPhotos, finishLines, runFraction, stillToDo } from '../../shared/tagEdit'
import type { EditingStatus, KeyStatus, TagEditPreview, TagEditProgress } from '../../shared/types'

// The Edit tag card (#311): replace a tag with other tags, on every photo that has it. One card, four steps: choose, preview ("N photos will
// change", Before and After), run (paced, can pause and pick up again), done (with Undo all). The first time it also holds the steps that turn
// editing on. Every other tag on a photo stays as it is. The work itself is in the main process; this card only asks and shows.

type Step = 'loading' | 'unavailable' | 'setup' | 'choose' | 'preview' | 'run'

const withDraft = (tags: string[], draft: string): string[] => addTypedTags(tags, parseTypedEntry(draft)).list

export default function EditTagCard({ initialFrom, onClose }: { initialFrom?: string[]; onClose: () => void }): React.JSX.Element {
  const [step, setStep] = useState<Step>('loading')
  const [editing, setEditing] = useState<EditingStatus | null>(null)
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null)
  const [from, setFrom] = useState<string[]>(initialFrom ?? [])
  const [fromDraft, setFromDraft] = useState('')
  const [to, setTo] = useState<string[]>([])
  const [toDraft, setToDraft] = useState('')
  const [count, setCount] = useState<number | null>(null)       // photos in your list that have the tag(s) to replace
  const [preview, setPreview] = useState<TagEditPreview | null>(null)
  const [progress, setProgress] = useState<TagEditProgress | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const fromAll = withDraft(from, fromDraft)
  const toAll = withDraft(to, toDraft)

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

  // How many photos have the tag(s), as you type
  useEffect(() => {
    if (step !== 'choose') return
    if (fromAll.length === 0) { setCount(null); return }
    let alive = true
    const timer = setTimeout(() => { void window.flickrAPI.previewTagEdit(fromAll, toAll).then(p => { if (alive) setCount(p.photos) }).catch(() => { if (alive) setCount(null) }) }, 250)
    return () => { alive = false; clearTimeout(timer) }
  }, [step, fromAll.join('\u0000'), toAll.join('\u0000')])

  const toPreview = (): void => {
    setBusy(true); setMessage('')
    void window.flickrAPI.previewTagEdit(fromAll, toAll).then(p => { setPreview(p); setStep('preview') }).catch(() => setMessage("Couldn't work out what would change. Nothing was changed.")).finally(() => setBusy(false))
  }
  const begin = (): void => {
    setBusy(true); setMessage('')
    void window.flickrAPI.startTagEdit(fromAll, toAll).then(async r => {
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
  const newEdit = (): void => { setFrom([]); setFromDraft(''); setTo([]); setToDraft(''); setPreview(null); setProgress(null); setMessage(''); setStep('choose') }

  const chips = (tags: string[]): React.JSX.Element => <span style={styles.chips}>{tags.map(t => <span key={t} style={styles.chip}>{t}</span>)}</span>
  const stays = staysOnPhotos(fromAll, toAll)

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
        <div style={styles.line}>
          <span style={styles.word}>Replace</span>
          <TagBox tags={from} onChange={setFrom} draft={fromDraft} onDraft={setFromDraft} placeholder="The tag to replace" ariaLabel="Tags to replace" autoFocus={from.length === 0} style={{ flex: 1 }} />
        </div>
        {fromAll.length > 0 && count !== null && (
          <span style={styles.hint}>{count === 0 ? 'No photos in your Tags list have this tag. Update the list from Library data, then try again.' : `${photosWord(count)} in your Tags list ${count === 1 ? 'has' : 'have'} ${fromAll.length === 1 ? 'it' : 'one of them'}.`}</span>
        )}
        <div style={styles.line}>
          <span style={styles.word}>with</span>
          <TagBox tags={to} onChange={setTo} draft={toDraft} onDraft={setToDraft} placeholder="Type or paste tags" ariaLabel="New tags" autoFocus={from.length > 0} style={{ flex: 1 }} />
        </div>
        <span style={styles.hint}>Press Return, Tab or comma after each tag, or paste a list. Every other tag on those photos stays as it is.</span>
        {stays.length > 0 && <span style={styles.hint}>{stays.map(t => `“${t}”`).join(', ')} stays on these photos; the new tags are added.</span>}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </>
    )
    foot = <><button style={quietBtn} onClick={onClose}>Cancel</button><button style={{ ...primaryBtn, opacity: fromAll.length && toAll.length && !busy ? 1 : 0.5 }} disabled={!fromAll.length || !toAll.length || busy} onClick={toPreview}>Preview</button></>
  } else if (step === 'preview' && preview) {
    const slow = editMinutes(preview.willChange) > LONG_RUN_MINUTES
    body = (
      <>
        <div style={styles.big}>{preview.willChange === 0 ? 'No photos need to change' : `${photosWord(preview.willChange)} will change`}</div>
        {preview.alreadyHave > 0 && <span style={styles.hint}>{photosWord(preview.alreadyHave)} already {preview.alreadyHave === 1 ? 'has' : 'have'} these tags and {preview.alreadyHave === 1 ? 'is' : 'are'} skipped.</span>}
        {slow && <span style={styles.hint}>About {editMinutes(preview.willChange)} minutes. You can pause it, and it picks up where it left off.</span>}
        <div style={styles.ba}><span style={styles.label}>Before</span>{chips(fromAll)}</div>
        <div style={styles.ba}><span style={styles.label}>After</span>{chips(toAll)}</div>
        <span style={styles.hint}>The counts come from your Tags list. Each photo is checked on Flickr as it is changed, so the final number can be a little lower.</span>
        {message && <div style={styles.error} role="alert">{message}</div>}
      </>
    )
    foot = <><button style={quietBtn} onClick={() => setStep('choose')}>Back</button><button style={{ ...primaryBtn, opacity: preview.willChange && !busy ? 1 : 0.5 }} disabled={preview.willChange === 0 || busy} onClick={begin}>Change {photosWord(preview.willChange)}</button></>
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
          <span style={styles.hint}>To see the change in your Tags list, open Library data and choose Update now.</span>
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
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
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
