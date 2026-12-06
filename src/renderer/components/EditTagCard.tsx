import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import { TagBox } from '../ui/TagBox'
import BatchEditButton from './BatchEditButton'
import { headingDialog, primaryBtn, quietBtn, chipRemovable, tabMark } from '../ui/kit'
import EditingSetup from './EditingSetup'
import { addTypedTags, parseTypedEntry, photosWord, staysOnPhotos, finishLines, runFraction, stillToDo, replaceOnPhoto, respellTooBig, longRunNotice, isVeryLongRun, leftoverLine, clearOffer, clearedLines, clearedSoFar, isClearing, toPutBack, NOT_COUNTED } from '../../shared/tagEdit'
import { sameTag } from '../../shared/tags'
import type { EditingStatus, KeyStatus, LeftAlone, Leftovers, TagEditPreview, TagEditProgress } from '../../shared/types'

// The Edit tag card (#311): replace a tag with other tags (or delete it, #309), on every photo that has it, or on one photo (the viewer's menu). One card, four steps: choose, preview ("N photos will
// change", Before and After), run (paced, can pause and pick up again), done (with Undo all). The first time it also holds the steps that turn
// editing on. Every other tag on a photo stays as it is. The work itself is in the main process; this card only asks and shows.
// Opened from a Health Check finding with its fix filled in, it goes straight to Before and After, and the finished screen offers the next finding
// in the list, so working down a list is Change, then Fix the next typo (#408).

type Step = 'loading' | 'unavailable' | 'setup' | 'choose' | 'preview' | 'run'

const withDraft = (tags: string[], draft: string): string[] => addTypedTags(tags, parseTypedEntry(draft)).list

/** What the card can be opened with: tags to replace, tags to put in their place (a Health Check suggestion), whether it opens on Delete, and one photo to limit it to (id and its tags as the viewer shows them). */
export interface EditTagStart { from?: string[]; to?: string[]; deleting?: boolean; photo?: { id: string; tags: string[] }; typed?: TypedTag }
/** An oddly typed tag from Health Check that is also typed normally (#338). Once its photos are counted, the edit is limited to the ones typed that way. */
export interface TypedTag { tag: string; spelled: string; counted: boolean }

/** The next finding in the list the card was opened from: the button's words, and what opens it (#408). */
export interface NextFinding { label: string; go: () => void }

export default function EditTagCard({ initialFrom, initialTo, startDeleting, onlyPhoto, typed, straight, next, onClose }: { initialFrom?: string[]; initialTo?: string[]; startDeleting?: boolean; onlyPhoto?: { id: string; tags: string[] }; typed?: TypedTag; straight?: boolean; next?: NextFinding; onClose: () => void }): React.JSX.Element {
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
  const [leftovers, setLeftovers] = useState<Leftovers | null>(null)   // what Flickr's search says about the photos a delete found without the tag (#390)
  const [asked, setAsked] = useState(0)                                 // goes up to ask the search again
  const [earlier, setEarlier] = useState(false)                        // the card opened on a result that finished while it was closed (#349)
  const [acted, setActed] = useState(false)                             // something was done from this card since, so the result now shown was watched
  const [editedFix, setEditedFix] = useState(false)   // Before and After was reached from the choice, so Back goes back to it
  const straightOnce = useRef(!!straight && !!initialFrom?.length && (!!startDeleting || !!initialTo?.length))   // go to Before and After the first time the choice would show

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
      if (e.on && p && (['running', 'paused', 'stopped', 'undoing'].includes(p.state) || p.unseen)) { setEarlier(!!p.unseen); setProgress(p); setStep('run'); return }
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

  // A finished delete that found photos without the tag asks Flickr's search whether it still lists them, before saying that it does (#390)
  const without = progress?.state === 'done' && progress.removing && !progress.clearing ? progress.notCarried ?? 0 : 0
  useEffect(() => {
    setLeftovers(null)
    if (!progress || without === 0) return
    let alive = true
    void window.flickrAPI.getTagEditLeftovers(progress.runId).then(r => { if (alive) setLeftovers(r) }).catch(() => { if (alive) setLeftovers({ missing: without, listed: null }) })
    return () => { alive = false }
  }, [progress?.runId, without, asked])

  // How many photos have the tag(s), as you type
  useEffect(() => {
    if (step !== 'choose') return
    const dropCountWarning = (): void => setMessage(m => (m === NOT_COUNTED ? '' : m))   // it was about the tags as they were (#364)
    if (fromAll.length === 0) { setCount(null); dropCountWarning(); return }
    if (scope) { setCount(scope.tags.some(t => fromAll.some(f => sameTag(t, f))) ? 1 : 0); dropCountWarning(); return }
    let alive = true
    const timer = setTimeout(() => { void window.flickrAPI.previewTagEdit(fromAll, toAll, limit).then(p => { if (alive) { setCount(p.needsCount ? null : p.photos); if (p.needsCount) setMessage(NOT_COUNTED); else dropCountWarning() } }).catch(() => { if (alive) setCount(null) }) }, 250)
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
  // A finding with its fix filled in has nothing left to choose: show what will change. Back still reaches the choice.
  useEffect(() => {
    if (step === 'run') straightOnce.current = false   // it opened on another edit: Edit another tag starts from the choice, as anywhere else
    if (step !== 'choose' || !straightOnce.current) return
    straightOnce.current = false
    if (fromAll.length && (deleting || toAll.length)) toPreview()
  }, [step])
  const begin = (): void => {
    setBusy(true); setMessage('')
    void window.flickrAPI.startTagEdit(fromAll, toAll, scope?.id, limit).then(async r => {
      if (!r.ok) { setMessage(r.message); return }
      setProgress(await window.flickrAPI.getTagEditStatus())
      setStep('run')
    }).catch(() => setMessage('Something went wrong. Nothing was changed.')).finally(() => setBusy(false))
  }
  const act = (action: () => Promise<{ ok: true; runId: number } | { ok: false; message: string } | void>): void => {
    setMessage(''); setBusy(true)
    void action().then(async r => {
      if (r && !r.ok) { setMessage(r.message); return }
      setActed(true)
      setProgress(await window.flickrAPI.getTagEditStatus())
    }).catch(() => setMessage('Something went wrong. Try again.')).finally(() => setBusy(false))
  }
  // Closing a finished screen is what says it has been seen; until then the card opens on it again
  const noteSeen = (): void => { if (step === 'run' && progress && (progress.state === 'done' || progress.state === 'undone')) void window.flickrAPI.markTagEditSeen(progress.runId).catch(() => undefined) }
  const close = (): void => { noteSeen(); onClose() }
  // The next finding opens once this result is marked seen, or the card would open on this result again
  const fixNext = (): void => {
    if (!next) return
    const seen = step === 'run' && progress ? window.flickrAPI.markTagEditSeen(progress.runId).catch(() => undefined) : Promise.resolve()
    void seen.then(() => next.go())
  }
  // After an earlier result, "Edit another tag" goes to what the card was opened to do; after one made here, to an empty choice
  const asAsked = earlier && !!initialFrom?.length
  const newEdit = (): void => { noteSeen(); setEarlier(false); setScope(asAsked ? onlyPhoto ?? null : null); setDeleting(asAsked && !!startDeleting); setFrom(asAsked ? initialFrom ?? [] : []); setFromDraft(''); setTo(asAsked ? initialTo ?? [] : []); setToDraft(''); setPreview(null); setProgress(null); setMessage(''); setStep('choose') }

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
    foot = <><span style={styles.grow}>One time only</span><button style={quietBtn} onClick={onClose}>Not now</button><button style={{ ...primaryBtn, opacity: editing.on ? 1 : 0.5 }} disabled={!editing.on} onClick={() => { setStep('loading'); load() }}>Continue</button></>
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
    foot = <><button style={quietBtn} onClick={onClose}>Cancel</button><button style={{ ...primaryBtn, opacity: fromAll.length && (deleting || toAll.length) && !busy ? 1 : 0.5 }} disabled={!fromAll.length || (!deleting && !toAll.length) || busy} onClick={() => { setEditedFix(true); toPreview() }}>Preview</button></>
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
    // Cancel leaves without changing anything (UAT 3.24). Opened straight from a finding there is nothing to go back to, so the choice is Edit the fix
    foot = <><button style={quietBtn} onClick={close}>Cancel</button><button style={quietBtn} onClick={() => { setEditedFix(true); setStep('choose') }}>{straight && !editedFix ? 'Edit the fix' : 'Back'}</button><button style={{ ...primaryBtn, opacity: preview.willChange && !busy && !tooBig ? 1 : 0.5 }} disabled={preview.willChange === 0 || busy || !!tooBig} onClick={begin}>{tooBig ? 'Change' : <>{deleting ? 'Delete from' : 'Change'} {upTo}{photosWord(preview.willChange)}{!scope && isVeryLongRun(preview.willChange) ? ' anyway' : ''}</>}</button></>
  } else if (step === 'run' && progress) {
    const p = progress
    const going = p.state === 'running' || p.state === 'undoing'
    const finished = p.state === 'done' || p.state === 'undone'
    const clearing = isClearing(p) && p.state !== 'undoing'
    const cleared = p.state === 'done' && !!p.clearing
    const offer = without > 0 && leftovers?.listed ? leftovers.listed : 0
    const left = stillToDo(p)
    // Finish here (#389): keep what has changed and give up on the rest, so a stopped or paused run no longer stands in the way of other edits
    const finishHere = <button style={quietBtn} disabled={busy} onClick={() => act(() => window.flickrAPI.finishTagEditHere(p.runId))}>Finish here</button>
    const changedSome = toPutBack(p) > 0 || p.undone > 0
    const putting = p.undone > 0   // an Undo stopped partway: there is nothing to resume, only to carry on putting back
    if (finished) {
      body = (
        <>
          {earlier && !acted && <span style={styles.hint}>Your last edit finished while this was closed.</span>}
          {(cleared ? clearedLines(p) : finishLines(p, without > 0 || !!p.clearing)).map((l, i) => <div key={i} style={i === 0 ? styles.ok : styles.hint}>{l}</div>)}
          {without > 0 && <div role="status">{leftoverLine(p, leftovers)}</div>}
          {without > 0 && leftovers?.listed === null && !leftovers.cannotSearch && <div><button style={quietBtn} onClick={() => setAsked(n => n + 1)}>Check again</button></div>}
          {offer > 0 && (
            <div style={styles.offer}>
              <span>{clearOffer(offer, (p.from?.length ?? 1) > 1)}</span>
              <button style={{ ...primaryBtn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => act(() => window.flickrAPI.clearTagLeftovers(p.runId))}>Clear {photosWord(offer)} on Flickr</button>
            </div>
          )}
          {p.state === 'done' && !cleared && toPutBack(p) > 0 && <span style={styles.hint}>Undo puts every photo's tags back as they were before this change. It is here until you close this.</span>}
          {p.state === 'done' && (p.othersTags ?? 0) > 0 && (
            <div><BatchEditButton label={`Open ${(p.othersTags ?? 0) === 1 ? 'it' : 'them'} in Flickr's organizer`} style={styles.organizerBtn} getIds={async () => (await window.flickrAPI.getTagEditLeftAlone(p.runId)).ids} /></div>
          )}
          {cleared && !!p.clearing?.stuckIds && (
            <div><BatchEditButton label={`Open ${p.clearing.stuckIds.length === 1 ? 'it' : 'them'} in Flickr's organizer`} style={styles.organizerBtn} getIds={async () => p.clearing?.stuckIds ?? []} /></div>
          )}
          {leftAlone && leftAlone.tags.length > 0 && <span style={styles.hint}>Added by someone else: {leftAlone.tags.join(', ')}.</span>}
          {(p.changed > 0 || p.undone > 0 || (p.clearing?.cleared ?? 0) > 0) && <span style={styles.hint}>Your Tags list updates from Flickr by itself in a moment, so the change shows there. If it does not, close this, click the Updated button at the top of Tags and choose Update now.</span>}
        </>
      )
      // With clearing offered, that is the main thing to do here, so Close is quiet
      const retry = p.state === 'undone' && toPutBack(p) > 0   // some photos could not be put back (#349)
      const nextHere = !!next && p.state === 'done' && !earlier   // the next finding, after a change made from this card (#408)
      foot = <>{p.state === 'done' && toPutBack(p) > 0 && <button style={quietBtn} onClick={() => act(() => window.flickrAPI.undoTagEdit(p.runId))}>Undo all</button>}{retry && <button style={quietBtn} disabled={busy} onClick={() => act(() => window.flickrAPI.undoTagEdit(p.runId))}>Try Undo again</button>}<button style={quietBtn} onClick={newEdit}>Edit another tag</button><button style={offer > 0 || nextHere ? quietBtn : primaryBtn} onClick={close}>Close</button>{nextHere && <button style={offer > 0 ? quietBtn : primaryBtn} disabled={busy} onClick={fixNext}>{next.label}</button>}</>
    } else if (clearing && p.clearing) {
      const midway = p.clearing.midway
      const canGiveUp = midway === (p.clearing.blocked ?? 0)   // no photo is midway, or a Resume has already failed on the one that is
      body = (
        <>
          <div style={styles.line1}><b style={{ color: 'var(--ff-navy)' }}>{clearedSoFar(p).toLocaleString('en-US')} of {photosWord(p.clearing.total)}</b> · {going ? 'clearing' : p.state === 'stopped' ? 'stopped' : 'paused'}</div>
          <div style={styles.bar} aria-hidden="true"><i style={{ ...styles.barFill, width: `${Math.round(runFraction(p) * 100)}%` }} /></div>
          {!going && midway > 0 && <div style={styles.warn} role="alert">{canGiveUp
            ? "FlickrFetch couldn't remove the added tag from 1 photo. Resume tries again. Finish here gives up on it and shows you which photo it is, so you can remove the tag on Flickr."
            : '1 photo may have the tag on it right now: FlickrFetch was cut off partway through it. Resume takes it off.'}</div>}
          {p.message && !(midway > 0 && canGiveUp) && <div style={styles.error} role="alert">{p.message}</div>}
          <span style={styles.hint}>{going ? 'You can close this. It keeps going. Pause and Stop wait for the photo in hand to finish.' : !canGiveUp ? 'Nothing is running. Close this, or pick it up again.' : 'Nothing is running. Close this, pick it up again, or choose Finish here to leave the rest.'}</span>
        </>
      )
      foot = going
        ? <><button style={quietBtn} onClick={() => act(() => window.flickrAPI.pauseTagEdit())}>Pause</button><button style={quietBtn} onClick={() => act(() => window.flickrAPI.stopTagEdit())}>Stop</button></>
        : <>{canGiveUp && finishHere}<button style={{ ...primaryBtn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => act(() => window.flickrAPI.resumeTagEdit(p.runId))}>Resume</button><button style={quietBtn} onClick={close}>Close</button></>
    } else {
      const count = p.state === 'undoing' || putting ? `${p.undone.toLocaleString('en-US')} of ${(p.undone + toPutBack(p)).toLocaleString('en-US')} photos put back` : `${p.done.toLocaleString('en-US')} of ${p.total.toLocaleString('en-US')} photos`
      body = (
        <>
          <div style={styles.line1}><b style={{ color: 'var(--ff-navy)' }}>{count}</b> · {going ? (p.state === 'undoing' ? 'putting tags back' : 'running') : p.state === 'stopped' ? 'stopped' : 'paused'}</div>
          <div style={styles.bar} aria-hidden="true"><i style={{ ...styles.barFill, width: `${Math.round(runFraction(p) * 100)}%` }} /></div>
          {p.message && <div style={styles.error} role="alert">{p.message}</div>}
          <span style={styles.hint}>{going ? 'You can close this. It keeps going.' : !changedSome ? 'Nothing is running and no photo has changed. Pick it up again, or discard it.' : putting ? 'Nothing is running. Undo all carries on putting photos back. Finish here leaves the rest as they are.' : 'Nothing is running. Close this, pick it up again, or choose Finish here to keep what has changed and leave the rest.'} If you quit FlickrFetch, it picks up where it left off the next time you open Edit tag.</span>
          {finishLines({ ...p, state: 'done', undone: 0 }).length > 1 && !going && <span style={styles.hint}>{finishLines({ ...p, state: 'done', undone: 0 }).slice(1).join(' ')}</span>}
        </>
      )
      foot = going
        ? <>{p.state === 'running' && <button style={quietBtn} onClick={() => act(() => window.flickrAPI.pauseTagEdit())}>Pause</button>}<button style={quietBtn} onClick={() => act(() => window.flickrAPI.stopTagEdit())}>Stop</button></>
        : <>{toPutBack(p) > 0 && <button style={quietBtn} onClick={() => act(() => window.flickrAPI.undoTagEdit(p.runId))}>Undo all</button>}{changedSome && finishHere}{!changedSome && <button style={quietBtn} onClick={() => void window.flickrAPI.discardTagEdit(p.runId).then(r => { if (r.ok) newEdit(); else setMessage(r.message) }).catch(() => setMessage('Something went wrong. Try again.'))}>Discard</button>}{left > 0 && p.undone === 0 && <button style={primaryBtn} onClick={() => act(() => window.flickrAPI.resumeTagEdit(p.runId))}>Resume</button>}<button style={quietBtn} onClick={close}>Close</button></>
    }
    if (message) body = <>{body}<div style={styles.error} role="alert">{message}</div></>
  }

  return (
    <Dialog label={title} size="medium" onClose={close} cardStyle={{ padding: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      <div style={styles.bodyBox}>{body}</div>
      {foot && <div style={styles.foot}>{foot}</div>}
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  bodyBox: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0 },
  foot: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' },
  grow: { flex: 1, fontSize: 12, color: 'var(--ff-text-secondary)' },
  line: { display: 'flex', alignItems: 'flex-start', gap: 8 },
  word: { minWidth: 56, paddingTop: 4, fontWeight: 700, color: 'var(--ff-navy)' },
  // The same tabs as the screens (grey words, a pink underline under the one you are on), not a pink box: a pink box above the pink tag chips read as one more tag
  tabBar: { display: 'flex', gap: 0, borderBottom: '1px solid var(--ff-border)' },
  tab: { ...tabMark, background: 'none', border: 'none', borderBottom: '2px solid transparent', padding: '8px 16px', fontSize: 14, fontWeight: 400, color: 'var(--ff-text-secondary)', cursor: 'pointer' },
  tabActive: { color: 'var(--ff-pink)', borderBottom: '2px solid var(--ff-pink)' },
  organizerBtn: { ...quietBtn },
  offer: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, fontSize: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 6, padding: '12px 12px' },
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
