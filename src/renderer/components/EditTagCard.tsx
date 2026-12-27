import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import { TagBox } from '../ui/TagBox'
import BatchEditButton from './BatchEditButton'
import RenameCard from './RenameCard'
import PickTag from './PickTag'
import { useRenameOffer } from '../ui/renames'
import Icon from '../ui/Icon'
import { headingDialog, primaryBtn, quietBtn, dangerBtn, linkBtn, putAsideBtn, chipRemovable, tabMark } from '../ui/kit'
import EditingSetup from './EditingSetup'
import EditProgress from './EditProgress'
import { HELD_BY_TITLES, type HeldBy, addTypedTags, parseTypedEntry, photosWord, staysOnPhotos, finishLines, runFraction, stillToDo, editMinutes, timeWord, pillWords, replaceOnPhoto, respellTooBig, alsoAdds, longRunNotice, isVeryLongRun, leftoverLine, clearOffer, clearedLines, clearedSoFar, isClearing, toPutBack, editLabel, keepsAndAdds, NOT_COUNTED } from '../../shared/tagEdit'
import { sameTag } from '../../shared/tags'
import { straightNote, straightTag } from '../../shared/straighten'
import type { AuditCategory, EditingStatus, KeyStatus, Leftovers, TagEditPreview, TagEditProgress, TagEditQueue, TagEditLast, TagEditStartReply } from '../../shared/types'

// The Edit tag card (#311): replace a tag with other tags (or delete it, #309), on every photo that has it, or on one photo (the viewer's menu). One card, four steps: choose, preview ("N photos will
// change", Before and After), run (paced, can pause and pick up again), done (with Undo all). The first time it also holds the steps that turn
// editing on. Every other tag on a photo stays as it is. The work itself is in the main process; this card only asks and shows.
// Opened from a Health Check finding with its fix filled in, it goes straight to Before and After, and the finished screen offers the next finding
// in the list, so working down a list is Change, then Fix the next typo (#408).

type Step = 'loading' | 'unavailable' | 'setup' | 'choose' | 'preview' | 'run'
const WAITING = ['running', 'undoing', 'paused', 'stopped']   // an edit in one of these stands in the way of a new one
const tagsOf = (p: TagEditProgress): string => (p.kind === 'others' ? 'tags someone else added' : p.kind === 'photo' ? "one photo's tags" : p.from?.length ? p.from.join(', ') : 'a tag')
/** Undo of a removal of someone else's tags can only add the words as your own, so it says that instead (#657, Vera). */
export const undoWords = (kind?: string): string => (kind === 'others' ? 'Put back as my tags' : 'Undo this edit')
/** The question before an Undo of several photos (#766): the same from the finished edit and from the Last edit line. */
const undoAsk = (kind: string | undefined, n: number): React.ReactNode => (kind === 'others' ? `Put these tags back on ${photosWord(n)}? They go back as your own tags, not under the name of the person who added them.` : <>Undo this edit? {n === 1 ? 'The photo gets' : `The ${photosWord(n)} get`} back the tags {n === 1 ? 'it' : 'they'} had before.</>)
/** The heading of the box for what's running: how it stands, as the title fixes' box says it (#766). */
export const runHeading = (p: TagEditProgress | null, between = false): string =>
  !p || between || p.state === 'running' ? (p?.kind === 'others' ? 'Removing tags' : 'Editing tags') : p.state === 'undoing' ? 'Putting tags back' : p.state === 'done' || p.state === 'undone' ? 'Finished' : 'Paused'
const QUEUE_SHORT = 3   // queue rows shown in the choice and the preview before "and N more"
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

/** Whether a finished edit left photos for you to deal with: not changed for a reason, or not reached (3.38 UAT). */
export const leftToDeal = (p: TagEditProgress): boolean => (p.failed ?? 0) + (p.tooMany ?? 0) + (p.unsure ?? 0) + (p.cutOff ?? 0) + (p.notReached ?? 0) + (p.undoFailed ?? 0) + (p.othersTags ?? 0) + (p.notCarried ?? 0) + (p.missing?.length ?? 0) > 0

/** One line for an edit that finished while the screen was watching the queue (3.38 UAT: the screen stays put while the queue runs). */
export const watchedLine = (p: TagEditProgress): string => {
  // What changed, and photos already right said apart, so "163 of 173" never reads as 10 failures (#666); real problems follow in words
  const right = Math.max(0, (p.skipped ?? 0) - (p.othersTags ?? 0) - (p.notCarried ?? 0))
  const done = p.state === 'undone' ? 'tags put back' : `${p.changed === 0 ? 'no photos' : photosWord(p.changed)} changed${right > 0 ? `, ${photosWord(right)} already right` : ''}`
  // What needs a look is said in words on its line, since this edit's own result screen won't come back (Clara, 3.38 fix pass)
  const n = (x?: number): number => x ?? 0
  const issues = [
    p.missing?.length && `missing ${[...new Set(p.missing)].slice(0, 3).map(t => `\u201c${t}\u201d`).join(', ')} on ${photosWord(p.missing.length)}`,
    n(p.othersTags) && `${photosWord(n(p.othersTags))} left alone for someone else's tag`,
    n(p.tooMany) && `${photosWord(n(p.tooMany))} over 75 tags`,
    n(p.failed) && `${photosWord(n(p.failed))} couldn't be saved`,
    (n(p.unsure) + n(p.cutOff)) && `${photosWord(n(p.unsure) + n(p.cutOff))} may not have saved`,
    n(p.undoFailed) && `${photosWord(n(p.undoFailed))} couldn't be put back`
  ].filter(Boolean)
  return `${p.label ?? tagsOf(p)} · ${done}${issues.length ? ` · ${issues.join(', ')}` : ''}`
}

// activity: opened from the tag-edit button in the top bar, on what's running, paused, queued or just finished (owner, 3.38 UAT: the pill goes straight there)
export default function EditTagCard({ initialFrom, initialTo, startDeleting, onlyPhoto, typed, straight, next, walking, selection, activity, onClose }: { initialFrom?: string[]; initialTo?: string[]; startDeleting?: boolean; onlyPhoto?: { id: string; tags: string[] }; typed?: TypedTag; straight?: boolean; next?: NextFinding; walking?: boolean; selection?: PhotoSelection; activity?: boolean; onClose: (edited?: string[]) => void }): React.JSX.Element {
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
  const [progress, setProgress] = useState<TagEditProgress | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [leftovers, setLeftovers] = useState<Leftovers | null>(null)   // what Flickr's search says about the photos a delete found without the tag (#390)
  const [asked, setAsked] = useState(0)                                 // goes up to ask the search again
  const [earlier, setEarlier] = useState(false)                        // the card opened on a result that finished while it was closed (#349)
  const [acted, setActed] = useState(false)                             // something was done from this card since, so the result now shown was watched
  const [editedFix, setEditedFix] = useState(false)   // Before and After was reached from the choice, so Back goes back to it
  const [startedHere, setStartedHere] = useState(false)   // the edit on screen was started from this card (only then is the next finding offered)
  const [peeking, setPeeking] = useState<Step | null>(null)   // showing the edit in the way, from this step; Back returns to it (#488)
  // Go to Before and After the first time the choice would show: a finding with its fix, or Remove X from N photos with its tag already named (Clara, 3.38)
  const straightOnce = useRef((!!straight && !!initialFrom?.length && (!!startDeleting || !!initialTo?.length)) || !!selection?.tag)
  const [queue, setQueue] = useState<TagEditQueue | null>(null)   // edits waiting to start (#489)
  const [last, setLast] = useState<TagEditLast | null>(null)       // the last finished edit, still undoable (#500)
  const [queuedAhead, setQueuedAhead] = useState<number | null>(null)   // this card's edit was added to the queue, behind this many
  const [queuedHow, setQueuedHow] = useState<{ already?: boolean; held?: HeldBy }>({})   // it was already queued; the edit ahead is paused (Clara, 3.38)
  const [queueAll, setQueueAll] = useState(false)   // the whole queue shown in the choice and the preview, not just its first rows
  const [shared, setShared] = useState<{ tag: string; photos: number }[] | null>(null)   // Remove a tag from N photos: the tags on the selection (#560)
  const [watched, setWatched] = useState<{ runId: number; line: string; warn: boolean }[]>([])   // edits that finished while this screen showed the queue running
  const picking = !!selection && !selection.tag && (initialFrom?.length ?? 0) === 0
  const readQueue = (): void => { void Promise.all([window.flickrAPI.getTagEditQueue(), window.flickrAPI.getLastTagEdit()]).then(([q, l]) => { setQueue(q); setLast(l) }).catch(() => undefined) }
  useEffect(readQueue, [progress?.runId, progress?.state, progress?.waiting])
  useEffect(() => { if (picking && selection) void window.flickrAPI.getTagsOnPhotos(selection.ids).then(setShared).catch(() => setShared([])) }, [])
  // Another edit is running, paused or waiting, so this one would wait its turn (#489). The button doesn't change: Change is one action, now or after what's
  // running, and the note warns when it will wait (owner, 3.38 UAT: a label that flipped could change under the pointer as the other edit finished)
  const waitingBehind = (step !== 'run' && !!progress && WAITING.includes(progress.state)) || (queue?.waiting.length ?? 0) > 0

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
  const renameFits = step === 'preview' && !scope && !selection && !limit && !deleting && fromAll.length === 1 && toAll.length > 0 && !!preview && (longRunNotice(preview.willChange, false, adding) !== null || respellTooBig(preview.respell, preview.photos, addedToo) !== null)
  const renameOffer = useRenameOffer(fromAll[0] ?? '', renameFits, progress?.state)
  const canOnFlickr = !!renameOffer && renameOffer.ok
  const toFlickr = (style: React.CSSProperties): React.JSX.Element => <button style={style} onClick={() => setRenaming(true)}>Edit on Flickr instead… <Icon name="external" /></button>

  // Open on what is going on: an edit still running (or left paused) is shown; otherwise, setup if editing is off, else the choice
  const load = (): void => {
    void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus(), window.flickrAPI.getTagEditStatus()]).then(([e, k, p]) => {
      setEditing(e); setKeyStatus(k)
      if (!e.available) { setStep('unavailable'); return }
      if (activity && e.on && p) { setProgress(p); setStep('run'); return }
      // Opened with a fix while another edit is running or paused: the fix stays on screen and Change waits for the other edit (#488).
      // A result that finished while the card was closed is still shown first, with a button on to the fix.
      if (e.on && p && WAITING.includes(p.state) && initialFrom?.length) { setProgress(p); setStep('choose'); return }
      // Opened for a tag, a clean result that finished while the card was closed doesn't take over: the pill said it finished, and the toolbar card's
      // Last edit line keeps Undo. One that left photos to deal with is still shown first (owner, 3.38 UAT: queued edits finish while it's closed)
      if (e.on && p && p.unseen && initialFrom?.length && (p.state === 'done' || p.state === 'undone') && !leftToDeal(p)) { void window.flickrAPI.markTagEditSeen(p.runId).catch(() => undefined); setStep('choose'); return }
      if (e.on && p && (WAITING.includes(p.state) || p.unseen)) { setEarlier(!!p.unseen); setProgress(p); setStep('run'); return }
      setStep(e.on ? 'choose' : 'setup')
    }).catch(() => { setMessage("Couldn't read the editing settings. Close this and try again."); setStep('unavailable') })
  }
  useEffect(load, [])
  // After the sign-in that allows changes: show "Editing is on" and let the person carry on when ready
  const refreshSetup = (): void => { void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(([e, k]) => { setEditing(e); setKeyStatus(k) }).catch(() => undefined) }
  useEffect(() => window.flickrAPI.onTagEditProgress(setProgress), [])
  // While the queue runs, each edit that finishes becomes one line at the top, and the screen moves on to the next without swapping (owner, 3.38 UAT)
  useEffect(() => {
    if (step !== 'run' || !progress || !(progress.state === 'done' || progress.state === 'undone') || !progress.waiting) return
    if (watched.some(w => w.runId === progress.runId)) return
    setWatched(w => [...w, { runId: progress.runId, line: watchedLine(progress), warn: leftToDeal(progress) && (progress.notCarried ?? 0) === 0 }])
    void window.flickrAPI.markTagEditSeen(progress.runId).catch(() => undefined)
  }, [step, progress?.runId, progress?.state, progress?.waiting])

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
    if (step === 'run') straightOnce.current = false   // it opened on another edit: Edit another tag starts from the choice, as anywhere else
    if (step !== 'choose' || !straightOnce.current) return
    straightOnce.current = false
    if (fromAll.length && (deleting || toAll.length)) toPreview()
  }, [step])
  // Change starts the edit, or, while another edit runs or waits, adds it to the queue (#489). andNext: Change and next opens the next finding at once (#410).
  const begin = (andNext = false): void => {
    setBusy(true); setMessage('')
    const queueIt = true   // starts now when nothing is running; otherwise joins the queue, even if the other edit ended a moment ago
    const ask: Promise<TagEditStartReply> = selection ? window.flickrAPI.startTagEditOnPhotos(fromAll, selection.ids, queueIt) : window.flickrAPI.startTagEdit(fromAll, toAll, scope?.id, limit, limit ? typed?.category : undefined, queueIt)
    void ask.then(async r => {
      if (!r.ok) { setMessage(r.message); return }
      if (andNext && next) { next.go(true, fromAll); return }
      setStartedHere(true); setPeeking(null)
      if (r.queued !== undefined) { setQueuedAhead(r.ahead); setQueuedHow({ already: !!r.already, held: r.heldBy }); readQueue(); return }
      setProgress(await window.flickrAPI.getTagEditStatus())
      setStep('run')
    }).catch(() => setMessage(`Couldn't start the edit. Nothing was changed. Check your internet connection, then press ${deleting ? (selection ? 'Remove from' : 'Delete from') : 'Change'} to try again.`)).finally(() => setBusy(false))
  }
  const act = (action: () => Promise<{ ok: true; runId: number } | { ok: false; message: string } | void>): void => {
    setMessage(''); setBusy(true)
    void action().then(async r => {
      if (r && !r.ok) { setMessage(r.message); return }
      setActed(true)
      setProgress(await window.flickrAPI.getTagEditStatus())
    }).catch(() => setMessage("That didn't go through. Try again. If it keeps happening, close this and open it again.")).finally(() => setBusy(false))
  }
  // Closing a finished screen is what says it has been seen; until then the card opens on it again
  const noteSeen = (): void => { if (step === 'run' && progress && (progress.state === 'done' || progress.state === 'undone')) void window.flickrAPI.markTagEditSeen(progress.runId).catch(() => undefined) }
  // The tags of each edit started here that finished and changed photos (not one put back with Undo all), so the Tags tray can let go of them on close (3.30)
  const edited = useRef<string[]>([])
  const noteEdited = (): void => { if (step === 'run' && startedHere && progress?.state === 'done' && progress.changed > 0) edited.current = [...edited.current, ...(progress.from ?? [])] }
  const close = (): void => { noteSeen(); noteEdited(); onClose(edited.current.length ? edited.current : undefined) }
  // The next finding opens once this result is marked seen, or the card would open on this result again
  const fixNext = (): void => {
    if (!next) return
    const seen = step === 'run' && progress ? window.flickrAPI.markTagEditSeen(progress.runId).catch(() => undefined) : Promise.resolve()
    void seen.then(() => next.go())
  }
  // After an earlier result, or an edit that was in the way, "Now edit …" goes to what the card was opened to do; after one made here, to an empty choice
  const asAsked = (earlier || !startedHere) && !!initialFrom?.length
  const newEdit = (): void => { noteSeen(); noteEdited(); setStartedHere(false); setEarlier(false); setPeeking(null); setScope(asAsked ? onlyPhoto ?? null : null); setDeleting(asAsked && !!startDeleting); setFrom(asAsked ? initialFrom ?? [] : []); setFromDraft(''); setTo(asAsked ? initialTo ?? [] : []); setToDraft(''); setPreview(null); setProgress(null); setMessage(''); setStep('choose') }

  const chips = (tags: string[]): React.JSX.Element => <span style={styles.chips}>{tags.map(t => <span key={t} style={styles.chip}>{t}</span>)}</span>
  const stays = staysOnPhotos(fromAll, toAll)
  const spellingOnly = stays.length > 0 && stays.length === fromAll.length && !stays.some(t => toAll.includes(t))   // the same tag, typed another way
  const limitNote = limit && typed ? `Only the photos spelled ${typed.spelled} change. Your other photos with this tag keep their spelling.` : ''

  // The title names the tag, so a mix-up shows before Change (#436)
  const shownTags = step === 'run' && progress ? (progress.from ?? []) : fromAll
  // One tag, or several named with their number (Paige, 3.38); a selection names what it removes from how many photos (#560)
  const between = step === 'run' && !!progress && (progress.state === 'done' || progress.state === 'undone') && (progress.waiting ?? 0) > 0
  const earlierDone = between ? watched : watched.filter(w => w.runId !== progress?.runId)   // between two edits, the one that just finished is a line too
  const named = step === 'run' && (activity || earlierDone.length > 0 || progress?.kind === 'others')   // the heading says how it stands, and the edit is named under it
  let title = named ? runHeading(progress, between) : selection && step !== 'run'
    ? (fromAll.length ? `Remove ${fromAll.map(t => `“${t}”`).join(', ')} from ${photosWord((fromAll.length === 1 && shared?.find(t => t.tag === fromAll[0])?.photos) || selection.ids.length)}` : `Remove a tag from ${photosWord(selection.ids.length)}`)
    : shownTags.length > 1 ? `Edit ${shownTags.length} tags: ${shownTags.map(t => `“${t}”`).join(', ')}` : shownTags.length ? `Edit “${shownTags[0]}” ${scope ? 'on this photo' : 'in FlickrFetch'}` : 'Edit a tag in FlickrFetch'
  // The edit in the way of this one, while the card shows its own fix (#488)
  const inWay = step !== 'run' && progress && WAITING.includes(progress.state) ? progress : null
  const wayLine = inWay ? (inWay.state === 'running' || inWay.state === 'undoing'
    ? `Another edit is running (${tagsOf(inWay)}, ${inWay.done.toLocaleString('en-US')} of ${photosWord(inWay.total)}), so this one joins the queue and starts by itself when that one finishes.`
    : `An earlier edit, of ${tagsOf(inWay)}, is ${inWay.state === 'stopped' ? 'stopped' : 'paused'}. Edits wait for it: resume it, finish it here or discard it, and they start.`) : ''
  const wayNote = inWay ? <div style={styles.warn} role="status">{wayLine} <button style={linkBtn} onClick={() => { setPeeking(step); setStep('run') }}>Show it</button></div>
    : waitingBehind ? <div style={styles.warn} role="status">Other edits are in the queue, so this one joins the end of it.</div> : null
  // What's running and what's waiting to start, inside the card (#489, the owner's pick of the 3.38 mock-ups)
  // In the choice and the preview the queue shows its first rows only, so a long walk with Change and next doesn't bury Before and After (Clara, 3.38)
  const compactQueue = (step === 'choose' || step === 'preview') && queuedAhead === null && !queueAll
  const waitingList = queue && (queue.waiting.length > 0 || queue.dropped.length > 0) ? (
    <div style={styles.queueBox}>
      {queue.waiting.length > 0 && <div style={styles.queueHead} aria-label={`${queue.waiting.length.toLocaleString('en-US')} ${queue.waiting.length === 1 ? 'edit' : 'edits'} in the queue`}>Queue · {queue.waiting.length.toLocaleString('en-US')}</div>}
      {/* One line per edit, cut short with the full name on hover, and the list scrolls after about six, so a long queue never pushes Pause and Stop down (owner, 3.38 UAT) */}
      <div style={styles.queueRows}>
        {(compactQueue ? queue.waiting.slice(0, QUEUE_SHORT) : queue.waiting).map(w => (
          <div key={w.id} style={styles.queueRow}>
            <span style={styles.queueLine} title={w.label}>{w.label}</span>
            {w.photos ? <span style={styles.queueCount}>{photosWord(w.photos)}</span> : null}
            <button style={linkBtn} aria-label={`Remove ${w.label} from the queue`} onClick={() => void window.flickrAPI.unqueueTagEdit(w.id).then(readQueue).catch(() => undefined)}>Remove</button>
          </div>
        ))}
      </div>
      {compactQueue && queue.waiting.length > QUEUE_SHORT && <button style={{ ...linkBtn, alignSelf: 'flex-start' }} onClick={() => setQueueAll(true)}>Show {queue.waiting.length - QUEUE_SHORT} more</button>}
      {queue.dropped.map(w => (
        <div key={w.id} style={styles.queueRow} role="status">
          <span style={styles.queueText}>Couldn't start: {w.label}. {w.message}</span>
          <button style={linkBtn} aria-label={`Dismiss ${w.label}`} onClick={() => void window.flickrAPI.unqueueTagEdit(w.id).then(readQueue).catch(() => undefined)}>Dismiss</button>
        </div>
      ))}
      {queue.waiting.length > 0 && <span style={styles.hint}>If you quit FlickrFetch, queued edits stay here. A running edit pauses until you resume it, and the queue waits for it.</span>}
    </div>
  ) : null
  // The last finished edit, with Undo, at the top of the choice (#500): it stays until another edit finishes, and is kept when FlickrFetch quits.
  // Only on a card opened from the Tags toolbar, never under another tag's name; Undo is a quiet link with one check first (Clara, 3.38)
  const [askUndo, setAskUndo] = useState(false)
  useEffect(() => { setAskUndo(false) }, [last?.runId])   // another edit finished while it was asking: the question was about the one before (Vera, 3.43)
  // Undo of a finished or paused edit of several photos asks first (#766); one photo stays one press, and carrying on with an Undo that stopped doesn't ask again
  const [askEnd, setAskEnd] = useState(false)
  useEffect(() => { setAskEnd(false) }, [progress?.runId, progress?.state])
  const undoNow = (runId: number): void => { setAskEnd(false); act(() => window.flickrAPI.undoTagEdit(runId)) }
  const lastLine = last && !inWay && !selection && !initialFrom?.length ? (
    <div style={styles.lastLine} role={askUndo ? 'group' : undefined} aria-label={askUndo ? 'Undo the last edit' : undefined}>
      {askUndo
        ? <><span style={styles.queueText}>{undoAsk(last.kind, last.changed)}</span>
          <button style={quietBtn} onClick={() => setAskUndo(false)}>{last.kind === 'others' ? 'Cancel' : 'Keep edit'}</button>
          <button style={primaryBtn} disabled={busy} onClick={() => { setAskUndo(false); setPeeking(null); setStartedHere(true); setStep('run'); act(() => window.flickrAPI.undoTagEdit(last.runId)) }}>{last.kind === 'others' ? 'Put back' : 'Undo edit'}</button></>
        : <><span style={styles.queueText}>Last edit: {last.label}, {photosWord(last.changed)}, {timeOf(last.at)}</span>
          <button style={putAsideBtn} title={last.undoOff ? last.undoOff : last.kind === 'others' ? 'Adds the removed tags again as your own. You can do this until your next edit finishes.' : `Puts back the tags ${last.changed === 1 ? 'this photo' : `these ${photosWord(last.changed)}`} had before. You can undo this until your next edit finishes.`} disabled={busy || !!last.undoOff} onClick={() => setAskUndo(true)}>{undoWords(last.kind)}…</button></>}
    </div>
  ) : null
  // When an edit finishes, focus moves to its first line, so the keyboard isn't left behind on a button that has gone.
  // Declared before the screens below use it: the finished screen read it before it existed and the card crashed (3.32 UAT)
  const resultRef = useRef<HTMLDivElement | null>(null)
  const ended = step === 'run' && (progress?.state === 'done' || progress?.state === 'undone')
  useEffect(() => { if (ended) resultRef.current?.focus() }, [ended])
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
        {waitingList}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </>
    )
    foot = <><button style={quietBtn} onClick={close}>Cancel</button><button style={{ ...primaryBtn, opacity: fromAll.length && (deleting || toAll.length) && !busy ? 1 : 0.5 }} disabled={!fromAll.length || (!deleting && !toAll.length) || busy} title={!fromAll.length ? (deleting ? 'First, type the tag to delete.' : 'First, type the tag you want to change.') : !deleting && !toAll.length ? 'First, type the new tag.' : undefined} onClick={() => { setEditedFix(true); toPreview() }}>Preview</button></>
  } else if (step === 'preview' && preview) {
    // The same change already waiting in the queue: say so, and offer only to move on (owner, 3.38 UAT: a fix queued earlier could be queued again)
    const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((t, i) => t === b[i])
    // Matched like the main process: the same tags, the same kind, and limited (or not) to the photos counted with an odd spelling (#663, #681)
    const sameEdit = (from: readonly string[], to: readonly string[]): boolean => sameList(from, fromAll) && sameList(to, straightAfter)
    const alreadyQueued = !selection && !scope ? queue?.waiting.find(w => w.kind === '' && !!w.limited === !!limit && sameEdit(w.from, w.to)) : undefined
    const runningSame = !selection && !scope && !limit && !!progress && WAITING.includes(progress.state) && !progress.kind && sameEdit(progress.from ?? [], progress.to ?? [])
    const notice = scope ? null : longRunNotice(preview.willChange, !!preview.noUndo, adding)   // one photo is never a long run
    const tooBig = scope ? null : respellTooBig(preview.respell, preview.photos, addedToo)   // one photo is never too big
    const upTo = preview.respell ? 'up to ' : ''   // which photos are spelled otherwise is only known as each one is read
    body = (
      <>
        <div style={styles.big}>{tooBig ? 'Too many photos for FlickrFetch' : preview.willChange === 0 ? 'No photos need to change' : selection ? `${photosWord(preview.willChange)} will lose ${fromAll.join(', ')}` : deleting ? `${photosWord(preview.willChange)} will lose ${fromAll.length > 1 ? 'these tags' : 'this tag'}` : `${upTo ? 'Up to ' : ''}${photosWord(preview.willChange)} will change`}</div>
        {selection && (preview.selected ?? 0) > preview.photos && <span style={styles.hint}>{(() => { const n = (preview.selected ?? 0) - preview.photos; return `${n.toLocaleString('en-US')} of the ${(preview.selected ?? 0).toLocaleString('en-US')} selected photos ${n === 1 ? "doesn't" : "don't"} have ${fromAll.join(', ')}. ${n === 1 ? 'It stays' : 'They stay'} as ${n === 1 ? 'it is' : 'they are'}.` })()}</span>}
        {selection && (preview.others ?? 0) > 0 && <span style={styles.hint}>Only the selected photos change. Your other {photosWord(preview.others ?? 0)} with {fromAll.join(', ')} keep it.</span>}
        {(preview.bothForms ?? 0) > 0 && !deleting && toAll.length === 1 && fromAll.length === 1 && <span style={styles.hint}>{`${(preview.bothForms ?? 0).toLocaleString('en-US')} of these photos already ${preview.bothForms === 1 ? 'has' : 'have'} ${straightTag(toAll[0])}, so only ${fromAll[0]} comes off ${preview.bothForms === 1 ? 'it' : 'them'}.`}</span>}   {/* #691, Clara 1.5 */}
        {preview.alreadyHave > 0 && !deleting && <span style={styles.hint}>{photosWord(preview.alreadyHave)} already {preview.alreadyHave === 1 ? 'has' : 'have'} {toAll.length > 1 ? 'the new tags' : 'the new tag'}, so {preview.alreadyHave === 1 ? 'it stays as it is' : 'they stay as they are'}.</span>}
        {preview.oldForms && preview.oldForms.length > 0 && <div style={styles.warn} role="note">{preview.oldForms.length === 1 ? 'Another tag on these photos' : 'Other tags on these photos'}, {preview.oldForms.join(', ')}, still {preview.oldForms.length === 1 ? 'has an old name' : 'have old names'} on Flickr. Changing these photos can split {preview.oldForms.length === 1 ? 'it' : 'each of them'} into two tags. To avoid that, change {preview.oldForms.join(', ')} on all {preview.oldForms.length === 1 ? 'its' : 'their'} photos first.</div>}
        {tooBig && <div style={styles.warn} role="alert">{tooBig}{renameOffer ? ` ${renameOffer.ok ? 'Flickr can change them all at once. You can’t undo that.' : renameOffer.kind === 'no' ? 'Flickr’s page can’t safely change this tag either. Use Flickr’s organizer. For just a few photos, open each one and choose Edit this tag on this photo only… in the tag’s menu.' : renameOffer.message}` : ''}</div>}
        {!tooBig && preview.respell && preview.willChange > 0 && <span style={styles.hint}>{addedToo ? `The tag’s spelling changes, and ${addedToo} ${addedMany ? 'are' : 'is'} added. FlickrFetch checks every photo that has the tag, and skips any that need no change.` : 'This only changes how the tag is spelled. Every photo that has it is read, and only the ones with another spelling change; the rest are left as they are.'}</span>}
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
        {!tooBig && <span style={styles.hint}>The counts come from your library list. Each photo is checked on Flickr as it is changed, so the final number can be a little lower.</span>}
        {runningSame ? <div style={styles.ok} role="status">This edit is running now. There's nothing more to do here. {next ? 'Press Next to go on.' : 'Press Close.'}</div>
          : alreadyQueued ? <div style={styles.ok} role="status">This edit is already in the queue and will run on its own. There's nothing more to do here. {next ? 'Press Next to go on.' : 'Press Close.'}</div> : wayNote}
        {waitingList}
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
      <button style={{ ...(next || done ? quietBtn : mainStyle), opacity: can ? 1 : 0.5 }} disabled={!can} title={runningSame ? 'Running now.' : alreadyQueued ? 'Already in the queue. It will run on its own.' : inWay ? wayLine : undefined} onClick={() => begin()}>{mainLabel}</button>
      {next && (done
        ? <button style={mainStyle} onClick={() => next.go(true, fromAll)}>Next</button>
        : <button style={{ ...mainStyle, opacity: can ? 1 : 0.5 }} disabled={!can} title="Changes this one, then opens the next one in the list right away. The change finishes by itself." onClick={() => begin(true)}>{deleting ? 'Delete and next' : 'Change and next'}</button>)}</>
    foot = <>{skip}<button style={quietBtn} onClick={() => { setEditedFix(true); setStep('choose') }}>{straight && !editedFix ? 'Edit the fix' : 'Back'}</button>{tooBig ? canOnFlickr && toFlickr(primaryBtn) : change}</>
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
    const onlyStuck = activity && finished && !p.unseen && (p.waiting ?? 0) === 0 && (queue?.dropped.length ?? 0) > 0 && earlierDone.length === 0
    if (onlyStuck) {
      // Opened from the top bar for edits that couldn't start: just those, each with Dismiss, not a result you've already seen (#665, Clara)
      const n = queue?.dropped.length ?? 0
      title = n === 1 ? 'Tag edit couldn’t start' : 'Tag edits couldn’t start'
      body = <><div style={styles.line1} role="status">{n === 1 ? 'A queued edit couldn’t start. The reason is below.' : `${n.toLocaleString('en-US')} queued edits couldn’t start. The reasons are below.`}</div>{waitingList}</>
      foot = <button style={primaryBtn} onClick={close}>Close</button>
    } else if (finished && (p.waiting ?? 0) > 0) {
      // Between two queued edits: the one that finished is already a line above, and the next starts by itself
      body = <><div style={styles.line1} role="status">Next edit starts in a moment, once your library list has updated.</div>{waitingList}</>
      foot = <button style={primaryBtn} onClick={close}>Close</button>
    } else if (finished) {
      body = (
        <>
          {earlier && !acted && <span style={styles.hint}>Your last edit finished while this was closed.</span>}
          {waitingList}
          {(cleared ? clearedLines(p) : finishLines(p, without > 0 || !!p.clearing)).map((l, i) => <div key={i} ref={i === 0 ? resultRef : undefined} tabIndex={i === 0 ? -1 : undefined} role={i === 0 ? 'status' : undefined} style={i === 0 ? { ...styles.ok, outline: 'none' } : styles.hint}>{l}</div>)}
          {without > 0 && <div role="status">{leftoverLine(p, leftovers)}</div>}
          {without > 0 && leftovers?.listed === null && !leftovers.cannotSearch && <div><button style={quietBtn} onClick={() => setAsked(n => n + 1)}>Check again</button></div>}
          {offer > 0 && (
            <div style={styles.offer}>
              <span>{clearOffer(offer, (p.from?.length ?? 1) > 1)}</span>
              <button style={{ ...primaryBtn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => act(() => window.flickrAPI.clearTagLeftovers(p.runId))}>Fix Flickr's search for {photosWord(offer)}</button>
            </div>
          )}
          {p.state === 'done' && (p.othersTags ?? 0) > 0 && (
            <div><BatchEditButton label={`Open ${(p.othersTags ?? 0) === 1 ? 'the photo' : `the ${photosWord(p.othersTags ?? 0)}`} in Flickr's organizer`} style={styles.organizerBtn} getIds={async () => (await window.flickrAPI.getTagEditLeftAlone(p.runId)).ids} /></div>
          )}
          {cleared && !!p.clearing?.stuckIds && (
            <div><BatchEditButton label={`Open ${p.clearing.stuckIds.length === 1 ? 'it' : 'them'} in Flickr's organizer`} style={styles.organizerBtn} getIds={async () => p.clearing?.stuckIds ?? []} /></div>
          )}
        </>
      )
      // With clearing offered, that is the main thing to do here, so Close is quiet
      const retry = p.state === 'undone' && toPutBack(p) > 0   // some photos could not be put back (#349)
      const nextHere = !!next && p.state === 'done' && !earlier && startedHere   // the next finding, only after a change made from this card (#408, #488)
      // With Fix the next… offered, Edit another tag steps aside so the row fits on one line (3.38 UAT)
      foot = <>{p.state === 'done' && toPutBack(p) > 0 && <button style={quietBtn} title={p.kind === 'others' ? 'Adds the removed tags again as your own. You can do this until your next edit finishes.' : "Puts every photo's tags back as they were. You can also undo it later from Edit a tag in FlickrFetch… on the Tags screen, until another edit finishes."} onClick={() => (toPutBack(p) > 1 ? setAskEnd(true) : undoNow(p.runId))}>{undoWords(p.kind)}{toPutBack(p) > 1 ? '…' : ''}</button>}{retry && <button style={quietBtn} disabled={busy} onClick={() => act(() => window.flickrAPI.undoTagEdit(p.runId))}>Try Undo again</button>}{(asAsked || !nextHere) && <button style={{ ...(asAsked ? primaryBtn : quietBtn), ...styles.cutBtn }} title={asAsked ? 'Back to the edit you opened this for.' : undefined} onClick={newEdit}><span style={styles.cutLabel}>{asAsked ? `Now edit ${initialFrom?.join(', ')}` : 'Edit another tag'}</span></button>}<button style={offer > 0 || nextHere || asAsked ? quietBtn : primaryBtn} onClick={close}>Close</button>{nextHere && <button style={offer > 0 ? quietBtn : primaryBtn} disabled={busy} onClick={fixNext}>{next.label}</button>}</>
    } else if (clearing && p.clearing) {
      const midway = p.clearing.midway
      const canGiveUp = midway === (p.clearing.blocked ?? 0)   // no photo is midway, or a Resume has already failed on the one that is
      body = (
        <>
          <EditProgress label={title} count={`${clearedSoFar(p).toLocaleString('en-US')} of ${photosWord(p.clearing.total)}`} state={going ? 'clearing' : p.state === 'stopped' ? 'stopped' : 'paused'} at={clearedSoFar(p)} of={p.clearing.total}
            going={going} busy={busy} pill={pillWords(p)} stopTitle="Finishes the photo it’s working on first" onPause={() => act(() => window.flickrAPI.pauseTagEdit())} onStop={() => act(() => window.flickrAPI.stopTagEdit())} onResume={() => act(() => window.flickrAPI.resumeTagEdit(p.runId))}
            held={!canGiveUp ? 'Press Resume to try again, or press Close.' : 'Press Resume to try again, or Finish here to leave the rest.'}>
          {!going && midway > 0 && <div style={styles.warn} role="alert">{canGiveUp
            ? "FlickrFetch couldn't remove the added tag from 1 photo. Resume tries again. Finish here gives up on it and shows you which photo it is, so you can remove the tag on Flickr."
            : '1 photo may have the tag on it right now: FlickrFetch was cut off partway through it. Resume takes it off.'}</div>}
          {p.message && !(midway > 0 && canGiveUp) && <div style={styles.error} role="alert">{p.message}</div>}
          </EditProgress>
        </>
      )
      foot = going
        ? <button style={primaryBtn} onClick={close}>Close</button>
        : <>{canGiveUp && finishHere}<button style={quietBtn} onClick={close}>Close</button></>
    } else {
      // Named once: a paused edit's own message already says which tag is missing
      const soFar: TagEditProgress = { ...p, state: 'done', undone: 0, ...(going || (p.missing?.[0] && p.message.includes(p.missing[0])) ? { missing: undefined } : {}) }
      const count = p.state === 'undoing' || putting ? `${p.undone.toLocaleString('en-US')} of ${(p.undone + toPutBack(p)).toLocaleString('en-US')} photos put back` : `${p.done.toLocaleString('en-US')} of ${photosWord(p.total)} checked`
      body = (
        <>
          {/* Short, and says "checked" so the count and "none changed" agree (3.38 UAT). Pause and Stop sit under the bar, not below the queue (owner, 3.38 UAT) */}
          <EditProgress label={title} count={count} state={p.state === 'running' ? `about ${timeWord(editMinutes(Math.max(0, p.total - p.done), p.kind === 'add'))} left` : p.state === 'undoing' ? 'putting tags back' : p.state === 'stopped' ? 'stopped' : 'paused'} at={runFraction(p)} of={1}
            going={going} busy={busy} pill={pillWords(p)} onPause={p.state === 'running' ? () => act(() => window.flickrAPI.pauseTagEdit()) : undefined} onStop={() => act(() => window.flickrAPI.stopTagEdit())}
            onResume={left > 0 && p.undone === 0 ? () => act(() => window.flickrAPI.resumeTagEdit(p.runId)) : undefined}
            held={!changedSome ? 'None needed changing so far. Press Resume to continue, or Discard to cancel this edit.' : putting ? `Press ${undoWords(p.kind)} to keep putting photos back, or Finish here to leave the rest as they are.` : 'Press Resume to continue, or Finish here to keep what has changed and skip the rest.'}
            more="If you quit FlickrFetch, the edit stays paused.">
          {p.message && <div style={styles.error} role="alert">{p.message}</div>}
          </EditProgress>
          {finishLines(soFar).length > 1 && !going && <span style={styles.hint}>{finishLines(soFar).slice(1).join(' ')}</span>}
        </>
      )
      foot = going
        ? <button style={primaryBtn} onClick={close}>Close</button>
        : <>{toPutBack(p) > 0 && <button style={quietBtn} onClick={() => (toPutBack(p) > 1 && !putting ? setAskEnd(true) : undoNow(p.runId))}>{undoWords(p.kind)}{toPutBack(p) > 1 && !putting ? '…' : ''}</button>}{changedSome && finishHere}{!changedSome && <button style={quietBtn} onClick={() => void window.flickrAPI.discardTagEdit(p.runId).then(async r => { if (!r.ok) { setMessage(r.message); return } if (!activity) { newEdit(); return } const now = await window.flickrAPI.getTagEditStatus(); if (now && now.runId !== p.runId && (WAITING.includes(now.state) || (now.waiting ?? 0) > 0)) setProgress(now); else close() }).catch(() => setMessage('Couldn\'t discard the edit. Try again.'))}>Discard</button>}<button style={quietBtn} onClick={close}>Close</button></>
    }
    if (!finished && waitingList) body = <>{body}{waitingList}</>
    // The heading says how it stands, so the edit is named here (Clara, 3.38 fix pass)
    if (named && !onlyStuck && p.label && !(finished && (p.waiting ?? 0) > 0)) body = <><div style={styles.editName}>{p.label}</div>{body}</>
    if (earlierDone.length > 0) body = <><div style={styles.queueBox}><div style={styles.queueHead} aria-label={`${earlierDone.length.toLocaleString('en-US')} ${earlierDone.length === 1 ? 'edit' : 'edits'} finished`}>Finished · {earlierDone.length.toLocaleString('en-US')}</div><div style={styles.queueRows} aria-label="Finished edits">{earlierDone.map(w => <div key={w.runId} style={styles.queueRow}><span style={w.warn ? { ...styles.queueText, color: 'var(--ff-warning-text)' } : styles.queueLine} title={w.warn ? undefined : w.line}>{w.line}</span></div>)}</div></div>{body}</>
    if (askEnd) {
      // Only the question, so Resume and Undo edit are never both the pink button
      body = <>{p.label && <div style={styles.editName}>{p.label}</div>}<div role="alert">{undoAsk(p.kind, toPutBack(p))}</div></>
      foot = <><button key="keep" style={quietBtn} autoFocus onClick={() => setAskEnd(false)}>{p.kind === 'others' ? 'Cancel' : 'Keep edit'}</button><button key="undo" style={primaryBtn} disabled={busy} onClick={() => undoNow(p.runId)}>{p.kind === 'others' ? 'Put back' : 'Undo edit'}</button></>
    }
    if (message) body = <>{body}<div style={styles.error} role="alert">{message}</div></>
    // Opened with a fix of its own, the card says this edit is a different one (#488), and Back returns to the fix
    if (!startedHere && !earlier && initialFrom?.length && !finished) body = <><div style={styles.warn} role="status">{going ? `Still editing ${tagsOf(p)}. Go back to ${initialFrom.join(', ')} to set up its edit: it joins the queue and starts by itself when this one finishes.` : `An earlier edit, of ${tagsOf(p)}, is ${p.state === 'stopped' ? 'stopped' : 'paused'}. Edits wait for it: resume it, finish it here or discard it, and they start.`}</div>{body}</>
    if (peeking && !finished) foot = <><button style={{ ...quietBtn, ...styles.cutBtn }} title={`Back to ${initialFrom?.join(', ')}`} onClick={() => { setStep(peeking); setPeeking(null) }}><span style={styles.cutLabel}>Back to {initialFrom?.join(', ')}</span></button>{foot}</>
  }

  // Added to the queue (#489): it starts by itself when its turn comes, so the card can be closed
  if (queuedAhead !== null) {
    // Says the truth when the queue is held by a paused edit, and doesn't add the same edit twice (Clara, 3.38 queue review)
    body = <><div style={styles.ok} role="status" tabIndex={-1}>{queuedHow.already ? 'Already in the queue. ' : 'Added to the queue. '}{queuedHow.held === 'titles' ? HELD_BY_TITLES : queuedHow.held ? 'It starts once you resume or finish the paused edit. To do that, press Tag edit paused at the top of the window.' : `It starts when ${queuedAhead === 1 ? 'the edit ahead of it finishes' : `the ${queuedAhead} edits ahead of it finish`}.`}</div>{waitingList}</>
    foot = <button style={primaryBtn} onClick={close}>Close</button>
  }

  // A click outside, or Esc, never throws away typed tags or an offered Undo all (3.30 review): Esc first clears a half-typed tag; Close and Cancel still close
  // Removing a tag from selected photos has nothing typed, only a tag chosen from a list, so there Esc closes (3.42 smoke test)
  const typedHere = !selection && (step === 'choose' || step === 'preview') && (!!fromDraft || !!toDraft || from.join('\u0000') !== (initialFrom ?? []).join('\u0000') || to.join('\u0000') !== (initialTo ?? []).join('\u0000'))
  const keep = typedHere   // Undo stays available later from Edit tag on the Tags screen, so it no longer holds the card open (Clara, 3.38 fix pass)
  const escape = (): void => { if (askEnd) { setAskEnd(false); return } if (fromDraft || toDraft) { setFromDraft(''); setToDraft(''); return } if (!keep) close() }
  if (renaming) return <RenameCard tag={fromAll[0]} to={toAll} onClose={opened => { if (opened) close(); else setRenaming(false) }} />
  return (
    <Dialog label={title} size="medium" onClose={escape} onBackdrop={keep ? () => undefined : close} cardStyle={{ padding: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      <div style={styles.bodyBox}>{body}</div>
      {foot && <div style={styles.foot}>{foot}</div>}
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  editName: { fontSize: 14, fontWeight: 700, color: 'var(--ff-text)', overflowWrap: 'anywhere' },
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  bodyBox: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0 },
  // Each button keeps to one line; only a button carrying a tag name (cutLabel) gets shorter, with … (3.37 UAT: a long name wrapped Undo all onto two lines).
  // Four buttons with a long main one (Change up to 1,267 photos anyway, and next) move onto a second row rather than off the card (Clara, 3.38)
  foot: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)', whiteSpace: 'nowrap' },
  cutBtn: { minWidth: 0, flexShrink: 1, overflow: 'hidden' },
  cutLabel: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' },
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
  queueBox: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 6, padding: '8px 12px' },
  queueHead: { fontSize: 12, fontWeight: 700, color: 'var(--ff-navy)' },
  queueRow: { display: 'flex', alignItems: 'baseline', gap: 8 },
  queueText: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
  renameOffer: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
  queueRows: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 6 * 22, overflowY: 'auto' },
  queueLine: { flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  queueCount: { flex: 'none', color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap' },
  lastLine: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 6, padding: '8px 12px' },
  pickBox: { display: 'flex', flexDirection: 'column', gap: 8 }
}
