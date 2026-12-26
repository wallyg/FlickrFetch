import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import { TagBox } from '../ui/TagBox'
import EditingSetup from './EditingSetup'
import { headingDialog, primaryBtn, quietBtn } from '../ui/kit'
import { addTypedTags, parseTypedEntry, finishLines, MAX_TAGS_PER_PHOTO, HELD_BY_TITLES, type HeldBy } from '../../shared/tagEdit'
import { sameTag } from '../../shared/tags'
import { straightNote, straightTag } from '../../shared/straighten'
import type { EditingStatus, KeyStatus, TagEditProgress } from '../../shared/types'

// Edit this photo's tags… (#559): one photo's whole tag list, opened from the viewer's Tags heading. You trim, merge and retype, and Save tags sends
// only what you changed: the main process reads the photo again, applies the change to its tags as Flickr has them now (machine tags kept), and runs
// it as a one-photo tag edit, so it has Undo and never writes over another edit. A photo with tags added by someone else is sent to Flickr instead,
// until the one-photo trial shows what Flickr's setTags does to them (flickr-quirks, open question 10).

type Step = 'loading' | 'setup' | 'edit' | 'failed' | 'saving' | 'saved' | 'queued' | 'undoing' | 'undone'

/** What a save would change, in words: "Adds: night, harbor · Removes: nyc · Retyped: Brooklyn". Empty groups are left out. */
export function changeLine(shown: readonly string[], wanted: readonly string[]): string {
  const removed = shown.filter(t => !wanted.includes(t))
  const added = wanted.filter(t => !shown.includes(t))
  const retyped = added.filter(a => removed.some(r => sameTag(r, a)))
  const adds = added.filter(a => !retyped.includes(a))
  const removes = removed.filter(r => !retyped.some(a => sameTag(r, a)))
  return [adds.length ? `Adds: ${adds.join(', ')}` : '', removes.length ? `Removes: ${removes.join(', ')}` : '', retyped.length ? `Retyped: ${retyped.map(a => `${removed.find(r => sameTag(r, a))} → ${a}`).join(', ')}` : ''].filter(Boolean).join(' · ')
}

/** The list as it will be saved: tags already on the photo as they are, new ones straightened (3.36 straight marks, hyphens for long dashes). */
export const savedForm = (shown: readonly string[], wanted: readonly string[]): string[] => wanted.map(t => (shown.includes(t) ? t : straightTag(t)))

export default function PhotoTagsCard({ photoId, onClose }: { photoId: string; onClose: (changed: boolean) => void }): React.JSX.Element {
  const [step, setStep] = useState<Step>('loading')
  const [editing, setEditing] = useState<EditingStatus | null>(null)
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null)
  const [shown, setShown] = useState<string[]>([])     // the photo's own tags as read from Flickr when the card opened
  const [machine, setMachine] = useState(0)            // machine tags on it: kept, not shown
  const [others, setOthers] = useState<string[]>([])   // tags other people added: shown apart, never changed here (Vera W9)
  const [tags, setTags] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [message, setMessage] = useState('')
  const [runId, setRunId] = useState<number | null>(null)
  const [result, setResult] = useState<TagEditProgress | null>(null)
  const changed = useRef(false)
  // Another edit running, paused or queued: Save tags keeps its name and the card warns that the save will wait, as Edit tag does (Clara, 3.38 queue review)
  const [other, setOther] = useState<TagEditProgress | null>(null)
  const [queuedHow, setQueuedHow] = useState<{ already?: boolean; held?: HeldBy }>({})
  useEffect(() => {
    void window.flickrAPI.getTagEditStatus().then(setOther).catch(() => undefined)
    return window.flickrAPI.onTagEditProgress(setOther)
  }, [])

  const read = (): void => {
    setStep('loading'); setMessage('')
    void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(async ([e, k]) => {
      setEditing(e); setKeyStatus(k)
      if (!e.on) { setStep('setup'); return }
      const r = await window.flickrAPI.getPhotoTagsForEdit(photoId)
      if (!r.ok) { setMessage(r.message); setStep('failed'); return }
      setShown(r.tags); setTags(r.tags); setMachine(r.machine); setOthers(r.others)
      setStep('edit')
    }).catch(() => { setMessage("Couldn't read this photo's tags. Check your internet connection, then try again."); setStep('failed') })
  }
  useEffect(read, [photoId])
  const refreshSetup = (): void => { void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(([e, k]) => { setEditing(e); setKeyStatus(k) }).catch(() => undefined) }

  // The save runs as a one-photo edit: its result comes as the run's progress
  useEffect(() => window.flickrAPI.onTagEditProgress(p => {
    if (runId === null || p.runId !== runId) return
    if (p.state === 'done' && (step === 'saving')) { setResult(p); if (p.changed > 0) changed.current = true; setStep('saved') }
    if (p.state === 'undone' && step === 'undoing') { setResult(p); changed.current = true; setStep('undone') }
    if ((p.state === 'paused' || p.state === 'stopped') && (step === 'saving' || step === 'undoing')) { setMessage(p.message || 'The save stopped partway. To resume or undo it, press Tag edit paused at the top of the main window.'); setStep('failed') }
  }), [runId, step])
  // In case the one-photo run finished before its first word reached this card
  useEffect(() => {
    if (runId === null || step !== 'saving') return
    const t = setTimeout(() => { void window.flickrAPI.getTagEditStatus().then(p => { if (p?.runId === runId && p.state === 'done') { setResult(p); if (p.changed > 0) changed.current = true; setStep('saved') } }).catch(() => undefined) }, 3000)
    return () => clearTimeout(t)
  }, [runId, step])

  const wanted = addTypedTags(tags, parseTypedEntry(draft)).list
  // Only tags you type are straightened; one already on the photo goes back as Flickr has it, so a long dash in a place's own name isn't rewritten (smoke test 3.38)
  const line = changeLine(shown, savedForm(shown, wanted))
  const total = wanted.length + machine + others.length   // Flickr counts everyone's tags (flickr-quirks, Editing 9)
  const over = total - MAX_TAGS_PER_PHOTO
  const note = wanted.filter(t => !shown.includes(t)).map(t => straightNote(t, 'tag')).find(Boolean)

  const save = (): void => {
    setMessage('')
    setStep('saving')
    void window.flickrAPI.savePhotoTags(photoId, shown, wanted).then(r => {
      if (!r.ok) { setMessage(r.message); setStep('edit'); return }
      if (r.queued !== undefined) { setQueuedHow({ already: !!r.already, held: r.heldBy }); setStep('queued'); return }
      setRunId(r.runId)
    }).catch(() => { setMessage("Couldn't save. Nothing was changed. Press Save tags to try again."); setStep('edit') })
  }
  const undo = (): void => {
    if (runId === null) return
    setMessage(''); setStep('undoing')
    void window.flickrAPI.undoTagEdit(runId).then(r => { if (!r.ok) { setMessage(r.message); setStep('saved') } }).catch(() => { setMessage("Couldn't undo. Try again."); setStep('saved') })
  }
  const close = (): void => onClose(changed.current)

  const otherGoing = !!other && other.runId !== runId && ['running', 'undoing'].includes(other.state)
  const otherHeld = !!other && ['paused', 'stopped'].includes(other.state)
  const waitNote = otherGoing ? `A tag edit is running (${other!.label ?? 'a tag edit'}). When you press Save tags, your changes join the queue and are saved when that edit finishes.`
    : otherHeld ? `An earlier tag edit is ${other!.state === 'stopped' ? 'stopped' : 'paused'}. When you press Save tags, your changes join the queue and wait until you resume or finish it: press Tag edit ${other!.state === 'stopped' ? 'stopped' : 'paused'} at the top of the window.`
    : other?.waiting ? 'Other tag edits are in the queue. When you press Save tags, your changes join the end of it.' : ''
  let body: React.ReactNode = null
  let foot: React.ReactNode = null
  if (step === 'loading') body = <span style={styles.hint}>Reading this photo's tags from Flickr…</span>
  else if (step === 'setup' && editing && keyStatus) {
    body = <EditingSetup editing={editing} keyStatus={keyStatus} onChanged={refreshSetup} />
    foot = <><span style={styles.grow}>One time only</span><button style={quietBtn} onClick={close}>Not now</button><button style={{ ...primaryBtn, opacity: editing.on ? 1 : 0.5 }} disabled={!editing.on} onClick={read}>Continue</button></>
  } else if (step === 'failed') {
    body = <div style={styles.error} role="alert">{message}</div>
    foot = <button style={primaryBtn} onClick={close}>Close</button>
  } else if (step === 'edit' || step === 'saving') {
    body = (
      <>
        <TagBox tags={tags} onChange={setTags} draft={draft} onDraft={setDraft} placeholder="Type or paste tags" ariaLabel="This photo's tags" autoFocus disabled={step === 'saving'} style={{ minHeight: 96 }} />
        <span style={styles.hint}>Add, remove or retype any tag. Press Save tags to send the whole list to Flickr. Nothing changes until then.</span>
        {others.length > 0 && <span style={styles.hint}>Added by other people, so they can't be changed here: {others.join(', ')}. To remove one, close this, point at that tag, press its arrow and choose Remove.</span>}
        {note && <span style={styles.hint}>{note}</span>}
        {line ? <span style={styles.change} role="status">{line}</span> : <span style={styles.hint} role="status">No changes yet.</span>}
        {waitNote && <div style={styles.warn} role="status">{waitNote}</div>}
        {over > 0 && <div style={styles.error} role="alert">Flickr allows up to 75 tags on a photo. This photo would have {total} {total === 1 ? 'tag' : 'tags'}{others.length > 0 ? ', including other people’s' : ''}. Remove {over} to save.</div>}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </>
    )
    const can = !!line && over <= 0 && step === 'edit'
    foot = <><button style={quietBtn} onClick={close}>Cancel</button><button style={{ ...primaryBtn, opacity: can ? 1 : 0.5 }} disabled={!can} onClick={save}>{step === 'saving' ? 'Saving…' : 'Save tags'}</button></>
  } else if (step === 'queued') {
    body = <span style={styles.ok} role="status">{queuedHow.already ? 'Already in the queue.' : 'Added to the queue.'} {queuedHow.held === 'titles' ? HELD_BY_TITLES.replace('starts', 'saves') : queuedHow.held ? 'It saves once you resume or finish the paused tag edit. To do that, press Tag edit paused at the top of the window.' : 'It saves by itself when the tag edits ahead of it finish.'} You can close this card.</span>
    foot = <button style={primaryBtn} onClick={close}>Close</button>
  } else if (step === 'saved' || step === 'undoing' || step === 'undone') {
    const r = result
    const done = step === 'undone' ? 'Undone. The photo has its earlier tags back.' : r && r.changed > 0 ? 'Tags saved.' : 'Nothing was changed.'
    const more = step === 'saved' && r && r.changed === 0 ? finishLines(r).slice(1).join(' ') : ''
    body = <><span style={styles.ok} role="status">{done}</span>{more && <span style={styles.hint}>{more}</span>}{message && <div style={styles.error} role="alert">{message}</div>}</>
    foot = <>{step !== 'undone' && r && r.changed > 0 && <button style={quietBtn} disabled={step === 'undoing'} onClick={undo}>{step === 'undoing' ? 'Putting back…' : 'Undo'}</button>}<button style={primaryBtn} onClick={close}>Close</button></>
  }

  // Esc or a click outside never throws away typed changes
  const typed = step === 'edit' && (!!draft || !!line)
  const escape = (): void => { if (draft) { setDraft(''); return } if (!typed) close() }
  const title = 'Tags on this photo'
  return (
    <Dialog label={title} size="medium" onClose={escape} onBackdrop={typed ? () => undefined : close} cardStyle={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      <div style={styles.bodyBox}>{body}</div>
      {foot && <div style={styles.foot}>{foot}</div>}
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  bodyBox: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0 },
  foot: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)', whiteSpace: 'nowrap' },
  grow: { flex: 1, fontSize: 12, color: 'var(--ff-text-secondary)' },
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  change: { fontSize: 12, color: 'var(--ff-navy)', fontWeight: 700 },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
  ok: { fontSize: 16, fontWeight: 700, color: 'var(--ff-navy)' },
  warn: { fontSize: 12, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '8px 12px' }
}
