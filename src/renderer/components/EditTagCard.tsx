import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import { TagBox } from '../ui/TagBox'
import RenameCard from './RenameCard'
import PickTag from './PickTag'
import { useRenameOffer } from '../ui/renames'
import Icon from '../ui/Icon'
import { headingDialog, primaryBtn, quietBtn, dangerBtn, linkBtn, putAsideBtn, chipRemovable, tabMark } from '../ui/kit'
import EditingSetup from './EditingSetup'
import { EditQueueBox, UndoEditCard } from './EditQueue'
import EditFacts, { editDetails } from './EditFacts'
import { addTypedTags, parseTypedEntry, photosWord, staysOnPhotos, replaceOnPhoto, respellTooBig, alsoAdds, longRunNotice, isVeryLongRun, keepsAndAdds, NOT_COUNTED } from '../../shared/tagEdit'
import { aheadLine, inQueue, type LineDone } from '../../shared/editLine'
import { cleanTag } from '../../shared/tags'
import { useEditLine, readEditLine } from '../ui/editLine'
import { sameTag } from '../../shared/tags'
import { straightNote, straightTag } from '../../shared/straighten'
import type { AuditCategory, EditingStatus, KeyStatus, TagEditPreview, TagEditLast, TagEditStartReply } from '../../shared/types'

// The Edit tag card (#311): replace a tag with other tags (or delete it, #309), on every photo that has it, or on one photo (the viewer's menu). One card, three steps: choose, preview ("N photos will
// change", Before and After), then the box of the one edit queue (EditQueue.tsx, 3.44), with Pause, Stop and Undo. The first time it also holds the
// steps that turn editing on. Every other tag on a photo stays as it is. The work itself is in the main process; this card only asks and shows.
// Opened from a Health Check finding with its fix filled in, it goes straight to Before and After, and the box offers the next finding
// in the list once it's done, so working down a list is Change, then Fix the next typo (#408).

type Step = 'loading' | 'unavailable' | 'setup' | 'choose' | 'preview' | 'run'
export const timeOf = (at: number): string => {
  const d = new Date(at), today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

const withDraft = (tags: string[], draft: string): string[] => addTypedTags(tags, parseTypedEntry(draft)).list

/** What the card can be opened with: tags to replace, tags to put in their place (a Health Check suggestion), whether it opens on Delete, and one photo to limit it to (id and its tags as the viewer shows them). */
export interface EditTagStart { from?: string[]; to?: string[]; deleting?: boolean; photo?: { id: string; tags: string[] }; typed?: TypedTag }
/** An oddly typed tag from Health Check that is also typed normally (#338). Once its photos are counted, the edit is limited to the ones typed that way. */
export interface TypedTag { tag: string; spelled: string; counted: boolean; category?: AuditCategory }   // category: which check's spelling (Odd characters or Two capitals)

/** The next finding in the list the card was opened from: the button's words, and what opens it (#408). go(walking, sent): walking once Change and next or Skip was used (#410); sent, the tags just sent, so the list doesn't offer them again. */
export interface NextFinding { label: string; go: (walking?: boolean, sent?: string[]) => void }
/** Photos picked in Select photos (#560): their ids, and the tag the screen is filtered to, when there is exactly one. */
export interface PhotoSelection { ids: string[]; tag?: string }

export default function EditTagCard({ initialFrom, initialTo, startDeleting, onlyPhoto, typed, straight, next, walking, selection, onClose }: { initialFrom?: string[]; initialTo?: string[]; startDeleting?: boolean; onlyPhoto?: { id: string; tags: string[] }; typed?: TypedTag; straight?: boolean; next?: NextFinding; walking?: boolean; selection?: PhotoSelection; onClose: (edited?: string[]) => void }): React.JSX.Element {
  const [step, setStep] = useState<Step>('loading')
  const [editing, setEditing] = useState<EditingStatus | null>(null)
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null)
  const [from, setFrom] = useState<string[]>(initialFrom ?? (selection?.tag ? [selection.tag] : []))
  const [fromDraft, setFromDraft] = useState('')
  const [to, setTo] = useState<string[]>(initialTo ?? [])
  const [deleting, setDeleting] = useState(!!startDeleting || !!selection)   // Delete instead of Replace: nothing is put in the tags' place (#309); a selection only removes (#560)
  const [scope, setScope] = useState(onlyPhoto ?? null)        // one photo, or null for every photo that has the tag
  const [toDraft, setToDraft] = useState('')
  const [count, setCount] = useState<number | null>(null)       // photos in your list that have the tag(s) to replace
  const [preview, setPreview] = useState<TagEditPreview | null>(null)
  const line = useEditLine()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [editedFix, setEditedFix] = useState(false)   // Before and After was reached from the choice, so Back goes back to it
  // Go to Before and After the first time the choice would show: a finding with its fix, or Remove X from N photos with its tag already named (Clara, 3.38)
  const straightOnce = useRef((!!straight && !!initialFrom?.length && (!!startDeleting || !!initialTo?.length)) || !!selection?.tag)
  const [last, setLast] = useState<TagEditLast | null>(null)       // the last finished edit, still undoable (#500)
  const [started, setStarted] = useState<{ runId?: number; id?: number } | null>(null)   // the edit made from this card: its run, or its place in the queue
  const [undoing, setUndoing] = useState(false)   // the question before the last edit is undone
  const [shared, setShared] = useState<{ tag: string; photos: number }[] | null>(null)   // Remove a tag from N photos: the tags on the selection (#560)
  const picking = !!selection && !selection.tag && (initialFrom?.length ?? 0) === 0
  // Read again when an edit ends or starts, so the line about the last edit is never about the one before
  useEffect(() => { void window.flickrAPI.getLastTagEdit().then(setLast).catch(() => undefined) }, [line.now?.id, line.now?.going, line.finished.length])
  useEffect(() => { if (picking && selection) void window.flickrAPI.getTagsOnPhotos(selection.ids).then(setShared).catch(() => setShared([])) }, [])
  const fromAll = withDraft(from, fromDraft)
  const toAll = deleting ? [] : withDraft(to, toDraft)
  // The limit to the oddly typed photos holds only while the tag being replaced is the one the card was opened with
  const asOpened = !scope && !!typed && fromAll.length === 1 && fromAll[0] === initialFrom?.[0]
  const limit = asOpened && typed.counted ? typed.tag : undefined
  const adding = !deleting && !limit && keepsAndAdds(fromAll, toAll)   // sent as an add, which goes slower on a long run (#698); never when it fixes the odd spelling too (#740)
  // A new tag typed beside a new spelling of the old one: both are said (#738)
  const addedToo = !deleting && toAll.some(t => fromAll.some(f => sameTag(t, f) && !fromAll.includes(t))) ? alsoAdds(fromAll, toAll) : '', addedMany = toAll.filter(t => !fromAll.some(f => sameTag(t, f))).length > 1
  const straightAfter = toAll.map(t => (adding && fromAll.includes(t) ? t : straightTag(t)))   // as the main process saves them: a tag an add keeps stays as it is
  // Edit on Flickr instead… (#660, Clara F8 and M8): offered where a long run is announced, or refused because only the typing changes, for one tag on every photo
  const [renaming, setRenaming] = useState(false)
  const renameFits = step === 'preview' && !scope && !selection && !limit && !deleting && fromAll.length === 1 && toAll.length > 0 && !!preview && (longRunNotice(preview.willChange, adding) !== null || respellTooBig(preview.respell, preview.photos, addedToo) !== null)
  const renameOffer = useRenameOffer(fromAll[0] ?? '', renameFits, `${line.now?.id ?? ''}${line.now?.going ?? ''}`)
  const canOnFlickr = !!renameOffer && renameOffer.ok
  const toFlickr = (style: React.CSSProperties): React.JSX.Element => <button style={style} onClick={() => setRenaming(true)}>Edit on Flickr instead… <Icon name="external" /></button>

  // Setup if editing is off, else the choice. What's going, or finished meanwhile, is on the button at the top of the window (3.44)
  const load = (): void => {
    void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(([e, k]) => {
      setEditing(e); setKeyStatus(k)
      setStep(!e.available ? 'unavailable' : e.on ? 'choose' : 'setup')
    }).catch(() => { setMessage("Couldn't read the editing settings. Close this and try again."); setStep('unavailable') })
  }
  useEffect(load, [])
  // After the sign-in that allows changes: show "Editing is on" and let the person carry on when ready
  const refreshSetup = (): void => { void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(([e, k]) => { setEditing(e); setKeyStatus(k) }).catch(() => undefined) }
  // How many photos have the tag(s), as you type
  useEffect(() => {
    if (step !== 'choose') return
    const dropCountWarning = (): void => setMessage(m => (m === NOT_COUNTED ? '' : m))   // it was about the tags as they were (#364)
    if (fromAll.length === 0) { setCount(null); dropCountWarning(); return }
    if (scope) { setCount(scope.tags.some(t => fromAll.some(f => sameTag(t, f))) ? 1 : 0); dropCountWarning(); return }
    let alive = true
    if (selection) { void window.flickrAPI.previewTagEditOnPhotos(fromAll, selection.ids).then(p => { if (alive) { setCount(p.photos); setPreview(p) } }).catch(() => { if (alive) setCount(null) }); return () => { alive = false } }
    const timer = setTimeout(() => { void window.flickrAPI.previewTagEdit(fromAll, toAll, limit, limit ? typed?.category : undefined).then(p => { if (alive) { setCount(p.needsCount ? null : p.photos); if (p.needsCount) setMessage(NOT_COUNTED); else dropCountWarning() } }).catch(() => { if (alive) setCount(null) }) }, 250)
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
    const ask = selection ? window.flickrAPI.previewTagEditOnPhotos(fromAll, selection.ids) : window.flickrAPI.previewTagEdit(fromAll, toAll, limit, limit ? typed?.category : undefined)
    void ask.then(p => { if (p.needsCount) { setMessage(NOT_COUNTED); return } setPreview(p); setStep('preview') }).catch(() => setMessage("Couldn't check what would change. Nothing was changed. Check your internet connection, then press Preview again.")).finally(() => setBusy(false))
  }
  // A finding with its fix filled in has nothing left to choose: show what will change. Back still reaches the choice.
  useEffect(() => {
    if (step !== 'choose' || !straightOnce.current) return
    straightOnce.current = false
    if (fromAll.length && (deleting || toAll.length)) toPreview()
  }, [step])
  // Change puts the edit in the queue, where it starts now or when its turn comes (#765). andNext: Change and next opens the next finding at once (#410).
  const begin = (andNext = false): void => {
    setBusy(true); setMessage('')
    const ask: Promise<TagEditStartReply> = selection ? window.flickrAPI.startTagEditOnPhotos(fromAll, selection.ids) : window.flickrAPI.startTagEdit(fromAll, toAll, scope?.id, limit, limit ? typed?.category : undefined)
    void ask.then(async r => {
      if (!r.ok) { setMessage(r.message); return }
      if (andNext && next) { next.go(true, fromAll); return }
      await readEditLine()   // so the box opens on this edit
      setStarted(r.queued !== undefined ? { id: r.queued } : { runId: r.runId })
      setStep('run')
    }).catch(() => setMessage(`Couldn't start the edit. Nothing was changed. Check your internet connection, then press ${deleting ? (selection ? 'Remove from' : 'Delete from') : 'Change'} to try again.`)).finally(() => setBusy(false))
  }
  // The tags of each edit started here that finished and changed photos (not one put back), so the Tags tray can let go of them on close (3.30)
  const edited = useRef<string[]>([])
  const noteEdited = (): void => {
    const mine = (d: LineDone): boolean => !d.back && !d.undoing && (d.id === started?.id || (d.kind === 'tags' && started?.runId !== undefined && d.ref === started.runId))
    if (step === 'run' && line.finished.some(d => mine(d) && (d.tags?.changed ?? 0) > 0)) edited.current = [...edited.current, ...fromAll]
  }
  const close = (): void => { noteEdited(); onClose(edited.current.length ? edited.current : undefined) }
  const newEdit = (): void => { noteEdited(); setStarted(null); setScope(null); setDeleting(false); setFrom([]); setFromDraft(''); setTo([]); setToDraft(''); setPreview(null); setMessage(''); setStep('choose') }

  const chips = (tags: string[]): React.JSX.Element => <span style={styles.chips}>{tags.map(t => <span key={t} style={styles.chip}>{t}</span>)}</span>
  const stays = staysOnPhotos(fromAll, toAll)
  const spellingOnly = stays.length > 0 && stays.length === fromAll.length && !stays.some(t => toAll.includes(t))   // the same tag, typed another way
  const limitNote = limit && typed ? `Only the photos spelled ${typed.spelled} change.` : ''

  // The title names the tag, so a mix-up shows before Change (#436)
  // One tag, or several named with their number (Paige, 3.38); a selection names what it removes from how many photos (#560)
  let title = selection
    ? (fromAll.length ? `Remove ${fromAll.map(t => `“${t}”`).join(', ')} from ${photosWord((fromAll.length === 1 && shared?.find(t => t.tag === fromAll[0])?.photos) || selection.ids.length)}` : `Remove a tag from ${photosWord(selection.ids.length)}`)
    : fromAll.length > 1 ? `Edit ${fromAll.length} tags: ${fromAll.map(t => `“${t}”`).join(', ')}` : fromAll.length ? `Edit “${fromAll[0]}” ${scope ? 'on this photo' : 'in FlickrFetch'}` : 'Edit a tag in FlickrFetch'
  // Other edits going or waiting: Change keeps its name, and this says the edit will wait its turn
  // A tag on just one photo goes as soon as no other tag edit is in the way, unless an edit ahead brings it to more photos (Clara, 3.44)
  const grows = [line.now?.tags, ...line.waiting].some(e => !!e?.to?.some(t => !e.from?.includes(t) && fromAll.some(f => cleanTag(f) === cleanTag(t))))
  const behind = aheadLine(line, !!scope || selection?.ids.length === 1 || (preview?.photos === 1 && !grows)), wayNote = behind ? <span style={styles.behind} role="status">{behind}</span> : null
  // The last finished edit, with Undo, at the top of the choice (#500): it stays until another edit finishes, and is kept when FlickrFetch quits.
  // Only on a card opened from the Tags toolbar, never under another tag's name (Clara, 3.38)
  const lastOne = last?.changed === 1 && last.kind !== 'others'   // one photo's tags go back with one press, as everywhere
  const undoLast = (): void => { void window.flickrAPI.undoTagEdit(last!.runId).then(r => { if (!r.ok) { setMessage(r.message); return } setStarted(null); void readEditLine().then(() => setStep('run')) }).catch(() => setMessage('Couldn’t undo. Nothing was changed. Try again.')) }
  const lastLine = last && line.now?.kind !== 'tags' && !selection && !initialFrom?.length ? (
    <div style={styles.lastLine}>
      <span style={styles.lastText}>Last edit: {last.label}, {photosWord(last.changed)}, {timeOf(last.at)}</span>
      <button style={putAsideBtn} title={last.undoOff ? last.undoOff : last.kind === 'others' ? 'Adds the removed tags again as your own' : `Puts back the tags ${last.changed === 1 ? 'this photo' : `these ${photosWord(last.changed)}`} had before`} disabled={!!last.undoOff} onClick={() => { if (lastOne) undoLast(); else setUndoing(true) }}>{lastOne ? 'Undo' : 'Undo…'}</button>
    </div>
  ) : null
  let body: React.ReactNode = null
  let foot: React.ReactNode = null

  if (step === 'loading') body = <span style={styles.hint}>Loading…</span>
  else if (step === 'unavailable') {
    body = <span style={styles.hint}>{message || "Editing isn't available in this version."}</span>
    foot = <button style={primaryBtn} onClick={close}>Close</button>
  } else if (step === 'setup' && editing && keyStatus) {
    title = 'Turn on editing'
    body = <EditingSetup editing={editing} keyStatus={keyStatus} onChanged={refreshSetup} />
    foot = <><span style={styles.grow}>One time only</span><button style={quietBtn} onClick={close}>Not now</button><button style={{ ...primaryBtn, opacity: editing.on ? 1 : 0.5 }} disabled={!editing.on} onClick={() => { setStep('loading'); load() }}>Continue</button></>
  } else if (step === 'choose') {
    body = (
      <>
        {lastLine}
        {!selection && <div style={styles.tabBar} role="tablist" aria-label="What to do with the tag">
          {([[false, 'Replace'], [true, 'Delete']] as [boolean, string][]).map(([isDelete, name]) => (
            <button key={name} role="tab" style={{ ...styles.tab, ...(deleting === isDelete ? styles.tabActive : {}) }} aria-selected={deleting === isDelete} onClick={() => setDeleting(isDelete)}>{name}</button>
          ))}
        </div>}
        {scope && <span style={styles.hint}>Only this photo changes.</span>}
        {selection && picking && fromAll.length === 0 && (
          <div style={styles.pickBox}>
            <span style={styles.hint}>Choose the tag to remove. You'll see what changes before anything is sent to Flickr.</span>
            {shared === null ? <span style={styles.hint}>Loading…</span> : shared.length === 0 ? <span style={styles.hint}>Your library list has no tags for these photos. Update it with the Library button at the top of Tags, then try again.</span>
              : <PickTag tags={shared} photos={selection.ids.length} onPick={t => setFrom([t])} />}
          </div>
        )}
        {selection && fromAll.length > 0 && (
          <span style={styles.hint}>{preview?.others ? `Your other ${photosWord(preview.others)} with ${fromAll.join(', ')} keep it. ` : `Only the ${selection.ids.length === 1 ? 'selected photo changes' : `${selection.ids.length} selected photos change`}. `}You'll see what changes before anything is sent to Flickr.{picking && <> <button style={linkBtn} onClick={() => setFrom([])}>Choose another tag</button></>}</span>
        )}
        {!selection && <div style={styles.line}>
          <span style={styles.word}>{deleting ? 'Delete' : 'Replace'}</span>
          <TagBox tags={from} onChange={setFrom} draft={fromDraft} onDraft={setFromDraft} placeholder={deleting ? 'The tag to delete' : 'The tag to replace'} ariaLabel={deleting ? 'Tags to delete' : 'Tags to replace'} autoFocus={from.length === 0} style={{ flex: 1 }} />
        </div>}
        {fromAll.length > 0 && count !== null && !selection && (
          <span style={styles.hint}>{scope
            ? (count === 0 ? "This photo doesn't have this tag." : 'This photo has it.')
            : limit ? (count === 0 ? `No photos are spelled ${typed?.spelled}.` : `${photosWord(count)} ${count === 1 ? 'is' : 'are'} spelled ${typed?.spelled}.`)
            : count === 0 ? 'No photos in your library list have this tag. To refresh it, close this, press the Library button at the top of Tags, choose Update now and try again.' : `${photosWord(count)} in your library list ${count === 1 ? 'has' : 'have'} ${fromAll.length === 1 ? 'it' : 'one of them'}.`}</span>
        )}
        {!deleting && (
          <>
            <div style={styles.line}>
              <span style={styles.word}>with</span>
              <TagBox tags={to} onChange={setTo} draft={toDraft} onDraft={setToDraft} placeholder="Type or paste tags" ariaLabel="New tags" autoFocus={from.length > 0} style={{ flex: 1 }} />
            </div>
            <span style={styles.hint}>Press Return, Tab, a comma or a semicolon after each tag, or paste a list. A space stays inside a tag. Every other tag on {scope ? 'this photo' : 'those photos'} stays as it is.</span>
          </>
        )}
        {deleting && <span style={styles.hint}>Every other tag on {scope ? 'this photo' : 'those photos'} stays as it is. You can usually undo this afterward.</span>}
        {!deleting && stays.length > 0 && <span style={styles.hint}>{spellingOnly ? 'The tag stays on these photos; only its spelling changes.' : addedToo && !adding ? `The tag’s spelling changes, and ${addedToo} ${addedMany ? 'are' : 'is'} added.` : `${stays.map(t => `“${t}”`).join(', ')} stays on these photos; the new tags are added.`}</span>}
        {limitNote && <span style={styles.hint}>{limitNote}</span>}
        {wayNote}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </>
    )
    foot = <><button style={quietBtn} onClick={close}>Cancel</button><button style={{ ...primaryBtn, opacity: fromAll.length && (deleting || toAll.length) && !busy ? 1 : 0.5 }} disabled={!fromAll.length || (!deleting && !toAll.length) || busy} title={!fromAll.length ? (deleting ? 'First, type the tag to delete.' : 'First, type the tag you want to change.') : !deleting && !toAll.length ? 'First, type the new tag.' : undefined} onClick={() => { setEditedFix(true); toPreview() }}>Preview</button></>
  } else if (step === 'preview' && preview) {
    // The same change already waiting in the queue: say so, and offer only to move on (owner, 3.38 UAT: a fix queued earlier could be queued again)
    const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((t, i) => t === b[i])
    // Matched like the main process: the same tags, the same kind, and limited (or not) to the photos counted with an odd spelling (#663, #681)
    const sameEdit = (from: readonly string[], to: readonly string[]): boolean => sameList(from, fromAll) && sameList(to, straightAfter)
    const alreadyQueued = !selection && !scope ? inQueue(line).find(w => w.kind === 'tags' && !w.back && w.tagKind === '' && !!w.limited === !!limit && sameEdit(w.from ?? [], w.to ?? [])) : undefined
    const going = line.now?.tags, runningSame = !selection && !scope && !limit && !!going && !line.now?.back && !going.kind && sameEdit(going.from ?? [], going.to ?? [])
    const notice = scope ? null : longRunNotice(preview.willChange, adding)   // one photo is never a long run
    const tooBig = scope ? null : respellTooBig(preview.respell, preview.photos, addedToo)   // one photo is never too big
    const upTo = preview.respell ? 'up to ' : ''   // which photos are spelled otherwise is only known as each one is read
    // What's true but doesn't change which button to press (3.44): under Details
    const one = preview.willChange === 1, both = !deleting && toAll.length === 1 && fromAll.length === 1 ? preview.bothForms ?? 0 : 0, same = deleting ? 0 : preview.alreadyHave
    const sameLine = same > 0 && `${photosWord(same)} already ${same === 1 ? 'has' : 'have'} ${toAll.length > 1 ? 'the new tags' : 'the new tag'}, so ${same === 1 ? 'it stays as it is' : 'they stay as they are'}.`   // in sight when it's why nothing changes
    const mayGrow = grows && !scope && !selection && preview.willChange > 0   // in sight: more photos may change than the number above says (Vera, 3.44 rule 7)
    const factsMore = [
      preview.willChange > 0 && editDetails(one, !!preview.noUndo),
      both > 0 && `${both.toLocaleString('en-US')} of these photos already ${both === 1 ? 'has' : 'have'} ${straightTag(toAll[0])}, so only ${fromAll[0]} comes off ${both === 1 ? 'it' : 'them'}.`,   // #691, Clara 1.5
      preview.willChange > 0 && sameLine,
      !scope && !mayGrow && preview.willChange !== 1 && 'The count comes from your library list, so the final number can be a little lower.'
    ]
    body = (
      <>
        <div style={styles.big}>{tooBig ? 'Too many photos for FlickrFetch' : preview.willChange === 0 ? 'No photos need to change' : selection ? `${photosWord(preview.willChange)} will lose ${fromAll.join(', ')}` : deleting ? `${photosWord(preview.willChange)} will lose ${fromAll.length > 1 ? 'these tags' : 'this tag'}` : `${upTo ? 'Up to ' : ''}${photosWord(preview.willChange)} will change`}</div>
        {selection && (preview.selected ?? 0) > preview.photos && <span style={styles.hint}>{(() => { const n = (preview.selected ?? 0) - preview.photos; return `${n.toLocaleString('en-US')} of the ${(preview.selected ?? 0).toLocaleString('en-US')} selected photos ${n === 1 ? "doesn't" : "don't"} have it.` })()}</span>}
        {selection && (preview.others ?? 0) > 0 && <span style={styles.hint}>Your other {photosWord(preview.others ?? 0)} with {fromAll.join(', ')} {preview.others === 1 ? 'keeps' : 'keep'} it.</span>}
        {preview.willChange === 0 && sameLine && <span style={styles.hint}>{sameLine}</span>}
        {preview.oldForms && preview.oldForms.length > 0 && <div style={styles.warn} role="note">{preview.oldForms.length === 1 ? 'Another tag on these photos' : 'Other tags on these photos'}, {preview.oldForms.join(', ')}, still {preview.oldForms.length === 1 ? 'has an old name' : 'have old names'} on Flickr. Changing these photos can split {preview.oldForms.length === 1 ? 'it' : 'each of them'} into two tags. To avoid that, change {preview.oldForms.join(', ')} on all {preview.oldForms.length === 1 ? 'its' : 'their'} photos first.</div>}
        {tooBig && <div style={styles.warn} role="alert">{tooBig}{renameOffer ? ` ${renameOffer.ok ? 'Flickr can change them all at once. You can’t undo that.' : renameOffer.kind === 'no' ? 'Flickr’s page can’t safely change this tag either. Use Flickr’s organizer. For just a few photos, open each one and choose Edit this tag on this photo only… in the tag’s menu.' : renameOffer.message}` : ''}</div>}
        {!tooBig && preview.respell && preview.willChange > 0 && <span style={styles.hint}>{addedToo ? `The tag’s spelling changes, and ${addedToo} ${addedMany ? 'are' : 'is'} added.` : 'Only photos with another spelling change.'}</span>}
        {limitNote && <span style={styles.hint}>{limitNote}</span>}
        {asOpened && !typed.counted && <span style={styles.hint}>FlickrFetch hasn't finished counting which photos are spelled {typed.spelled}, so this covers every photo with the tag. To change only those photos, close this and come back when the count is done.</span>}
        {preview.noUndo && !tooBig && preview.willChange > 0 && <div style={styles.warn} role="note">{preview.noUndo}</div>}
        {notice && !tooBig && <div style={styles.warn} role="note">{notice}</div>}
        {renameFits && !tooBig && renameOffer && (canOnFlickr || !renameOffer.ok && renameOffer.kind === 'wait') && <div style={styles.renameOffer}>
          <span>{renameOffer.ok ? 'Flickr can change a tag on all your photos at once. You do that step in your browser, and FlickrFetch can’t undo it.' : renameOffer.message}</span>
          {canOnFlickr && toFlickr(quietBtn)}
        </div>}
        <div style={styles.ba}><span style={styles.label}>Before</span>{chips(fromAll)}</div>
        <div style={styles.ba}><span style={styles.label}>After</span>{deleting ? <span style={styles.hint}>Deleted. Every other tag stays.</span> : chips(straightAfter)}</div>
        {!deleting && toAll.map(t => straightNote(t, 'tag')).find(Boolean) && <span style={styles.hint}>{toAll.map(t => straightNote(t, 'tag')).find(Boolean)}</span>}   {/* what's saved is straight (#485, 3.36) */}
        {runningSame || alreadyQueued ? <div style={styles.ok} role="status">{runningSame ? 'This edit is going now.' : 'This edit is already in the queue.'}</div>
          : !tooBig && <EditFacts behind={preview.willChange > 0 ? behind : ''} lead={mayGrow && 'An edit ahead may add this tag to more photos. Those change too.'} undo={preview.willChange > 0 && !preview.noUndo && (scope ? 'You can usually undo it later.' : 'You can undo it later.')} details={factsMore} />}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </>
    )
    // Cancel leaves without changing anything (UAT 3.24). Opened straight from a finding there is nothing to go back to, so the choice is Edit the fix.
    // While walking a list with Change and next, Cancel is Skip, as on titles (#410). The buttons keep their names while another edit runs (#489, 3.38 UAT).
    const done = !!alreadyQueued || runningSame   // nothing more to do here: running now, or already waiting
    const can = preview.willChange > 0 && !busy && !tooBig && !done
    const verb = selection ? 'Remove from' : deleting ? 'Delete from' : 'Change'
    // Beside Change and next the button says just Change (or Delete): the count is in the heading, and all four buttons fit on one row (3.38 UAT)
    const mainLabel = tooBig || preview.willChange === 0 || next ? (selection ? 'Remove' : deleting ? 'Delete' : 'Change') : <>{verb} {upTo}{photosWord(preview.willChange)}{!scope && isVeryLongRun(preview.willChange, adding) ? ' anyway' : ''}</>
    const mainStyle = deleting ? { ...dangerBtn, fontWeight: 700 } : primaryBtn
    // Already queued: Next (when walking) or Close is the way on, and Skip steps aside so two buttons that both move on aren't side by side (Clara, 3.38)
    const skip = done ? (next ? null : <button style={primaryBtn} onClick={close}>Close</button>) : walking && next ? <button style={quietBtn} onClick={() => next.go(true)}>Skip</button> : <button style={quietBtn} onClick={close}>Cancel</button>
    // Too many to read: Change can't work, so Flickr's page is the main button and Change isn't there (Clara M8)
    const change = <>
      <button style={{ ...(next || done ? quietBtn : mainStyle), opacity: can ? 1 : 0.5 }} disabled={!can} title={runningSame ? 'Going now' : alreadyQueued ? 'Already in the queue. It starts by itself.' : undefined} onClick={() => begin()}>{mainLabel}</button>
      {next && (done
        ? <button style={mainStyle} onClick={() => next.go(true, fromAll)}>Next</button>
        : <button style={{ ...mainStyle, opacity: can ? 1 : 0.5 }} disabled={!can} title="Changes this one, then opens the next one in the list right away. The change finishes by itself." onClick={() => begin(true)}>{deleting ? 'Delete and next' : 'Change and next'}</button>)}</>
    foot = <>{skip}<button style={quietBtn} onClick={() => { setEditedFix(true); setStep('choose') }}>{straight && !editedFix ? 'Edit the fix' : 'Back'}</button>{tooBig ? canOnFlickr && toFlickr(primaryBtn) : change}</>
  }

  // A click outside, or Esc, never throws away typed tags (3.30 review): Esc first clears a half-typed tag; Close and Cancel still close
  // Removing a tag from selected photos has nothing typed, only a tag chosen from a list, so there Esc closes (3.42 smoke test)
  const typedHere = !selection && (step === 'choose' || step === 'preview') && (!!fromDraft || !!toDraft || from.join('\u0000') !== (initialFrom ?? []).join('\u0000') || to.join('\u0000') !== (initialTo ?? []).join('\u0000'))
  const escape = (): void => { if (fromDraft || toDraft) { setFromDraft(''); setToDraft(''); return } if (!typedHere) close() }
  // The next finding, only after a change made from this card (#408); otherwise the way back to an empty choice
  if (step === 'run') return <EditQueueBox onClose={close} {...(next ? { next: { label: next.label, go: () => next.go() } } : selection ? {} : { again: { label: 'Edit another tag', go: newEdit } })} />
  if (undoing && last) return <UndoEditCard edit={{ kind: 'tags', name: last.label, count: last.changed, others: last.kind === 'others' }} onClose={() => setUndoing(false)} go={() => window.flickrAPI.undoTagEdit(last.runId)} onStarted={() => { setUndoing(false); setStarted(null); void readEditLine().then(() => setStep('run')) }} />
  if (renaming) return <RenameCard tag={fromAll[0]} to={toAll} onClose={opened => { if (opened) close(); else setRenaming(false) }} />
  return (
    <Dialog label={title} size="medium" onClose={escape} onBackdrop={typedHere ? () => undefined : close} cardStyle={{ padding: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      <div style={styles.bodyBox}>{body}</div>
      {foot && <div style={styles.foot}>{foot}</div>}
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  bodyBox: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0 },
  // Each button keeps to one line (3.37 UAT). Four buttons with a long main one (Change up to 1,267 photos anyway, and next) move onto a second row rather than off the card (Clara, 3.38)
  foot: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)', whiteSpace: 'nowrap' },
  grow: { flex: 1, fontSize: 12, color: 'var(--ff-text-secondary)' },
  line: { display: 'flex', alignItems: 'flex-start', gap: 8 },
  word: { minWidth: 56, paddingTop: 4, fontWeight: 700, color: 'var(--ff-navy)' },
  // The same tabs as the screens (grey words, a pink underline under the one you are on), not a pink box: a pink box above the pink tag chips read as one more tag
  tabBar: { display: 'flex', gap: 0, borderBottom: '1px solid var(--ff-border)' },
  tab: { ...tabMark, background: 'none', border: 'none', borderBottom: '2px solid transparent', padding: '8px 16px', fontSize: 14, fontWeight: 400, color: 'var(--ff-text-secondary)', cursor: 'pointer' },
  tabActive: { color: 'var(--ff-pink)', borderBottom: '2px solid var(--ff-pink)' },
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
  warn: { fontSize: 12, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '8px 12px' },
  big: { fontSize: 18, fontWeight: 700, color: 'var(--ff-navy)' },
  ba: { display: 'flex', alignItems: 'baseline', gap: 8 },
  label: { minWidth: 56, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--ff-text-secondary)' },
  chips: { display: 'inline-flex', flexWrap: 'wrap', gap: 4 },
  chip: { ...chipRemovable, padding: '2px 8px' },
  ok: { fontSize: 16, fontWeight: 700, color: 'var(--ff-navy)' },
  renameOffer: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
  behind: { fontSize: 13, fontWeight: 700, color: 'var(--ff-text)' },
  lastText: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
  lastLine: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 6, padding: '8px 12px' },
  pickBox: { display: 'flex', flexDirection: 'column', gap: 8 }
}
