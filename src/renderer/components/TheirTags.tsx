import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import TagMenu from './TagMenu'
import EditingSetup from './EditingSetup'
import { headingDialog, linkBtn, primaryBtn, quietBtn } from '../ui/kit'
import { finishLines } from '../../shared/tagEdit'
import { useEditLine } from '../ui/editLine'
import { undoGone, undoWaits } from '../../shared/editLine'
import { editNames, listNames, searchMisses } from '../../shared/tags'
import { useTagPeek } from './useTagPeek'
import type { EditingStatus, KeyStatus, TagEditProgress, TheirTag } from '../../shared/types'

// Tags someone else added to one of your photos (#657, 3.41). Any Flickr member can tag your photo, and their tags look just like yours, so on a photo's
// page they get their own line under your tags, with who added them and a menu that can take one off. One tag on one photo at a time: the menu line names
// the word and the person, and the result shows right here, with Put back as my tag (Clara 4.1 to 4.3, Vera rule 9).

/** The tags in groups, one for each person who added some, in the photo's own order. */
export const byPerson = (tags: readonly TheirTag[]): TheirTag[][] => [...new Set(tags.map(t => t.by))].map(by => tags.filter(t => t.by === by))
export const whoOf = (t: TheirTag): string => t.name || 'someone else'
/** The gray line under Remove: who added it, what happens to your other photos with the word, and that it can only come back as your own tag. */
export function removeNote(who: string, othersWithIt: number): string {
  const rest = othersWithIt > 0 ? `Your other ${othersWithIt === 1 ? 'photo' : `${othersWithIt.toLocaleString('en-US')} photos`} with this tag ${othersWithIt === 1 ? 'keeps' : 'keep'} it. ` : ''
  return `Added by ${who}. ${rest}You can put it back, but only as your own tag.`
}

type Step = 'removing' | 'queued' | 'removed' | 'putting' | 'back' | 'failed'
interface Job { tag: string; step: Step; runId?: number; queueId?: number; message?: string }   // with step 'removed', message says why Put back didn't start

/** What the page says when a removal or Put back stopped partway: the photo's page covers the top bar, so it says to close it first. */
export const stoppedLine = (p: Pick<TagEditProgress, 'message'>): string => `${p.message || 'This change stopped partway.'} To finish it, close this photo and press the button that shows your edits, at the top of the window.`

/** One result line. The menu or button just pressed goes away, so the keyboard goes to the line, then to Put back once it's there. */
function JobLine({ step, children }: { step: Step; children: React.ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLParagraphElement>(null)
  const first = useRef(true)
  useEffect(() => {
    const at = document.activeElement, el = ref.current
    if (!el || !(first.current || !at || at === document.body || el.contains(at))) return   // the person has moved on: leave them there
    first.current = false
    ;(el.querySelector('button') ?? el).focus({ preventScroll: true })
  }, [step])
  return <p ref={ref} tabIndex={-1} style={step === 'failed' ? { ...styles.line, color: 'var(--ff-error-ink)' } : styles.line} role={step === 'failed' ? 'alert' : 'status'}>{children}</p>
}

function TheirTagChip({ t, tagStyle, onShow, busy, onRemove }: { t: TheirTag; tagStyle: React.CSSProperties; onShow: () => void; busy: boolean; onRemove: () => void }): React.JSX.Element {
  const [hover, setHover] = useState(false)
  const [signal, setSignal] = useState(0)
  const [count, setCount] = useState(0)
  const { show: showInViewer, peekNode } = useTagPeek()
  useEffect(() => {
    let live = true
    void window.flickrAPI.countTagPhotos(editNames(t.tag), 'any').then(n => { if (live) setCount(n) }).catch(() => undefined)
    return () => { live = false }
  }, [t.tag])
  // Flickr's search misses accents and symbols, so those open from the library list, as your own tags do
  const showTag = (): void => { if (searchMisses(t.tag)) showInViewer([listNames(t.tag)], 'any', `Tag ${t.tag}`, onShow); else onShow() }
  // A tag with a straight double quote couldn't be put back, so it isn't taken off here
  const off = t.tag.includes('"') ? 'FlickrFetch can’t put back a tag with a straight double quote ("). Remove it on the photo’s page on Flickr.' : busy ? 'Wait for the other change to these tags to finish.' : undefined
  return (
    <span style={styles.cell} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onContextMenu={e => { e.preventDefault(); setSignal(n => n + 1) }}>
      <button style={tagStyle} title={`Added by ${whoOf(t)}. Show photos tagged “${t.tag}”`} onClick={showTag}>{t.tag}</button>
      {peekNode}
      <TagMenu where="viewer" tag={t.tag} faded={!hover} openSignal={signal} onShow={onShow}
        onRemoveTheirs={{ label: `Remove “${t.tag}” from this photo`, note: removeNote(whoOf(t), Math.max(0, count - 1)), off, go: onRemove }} />
    </span>
  )
}

export default function TheirTags({ photoId, tags, tagStyle, onTagClick, onChanged }: { photoId: string; tagStyle: React.CSSProperties; tags: TheirTag[]; onTagClick: (tag: string) => void; onChanged: () => void }): React.JSX.Element | null {
  const [jobs, setJobs] = useState<Job[]>([])
  const line = useEditLine(), now = line.now, held = now?.kind === 'tags' && !now.going
  const [setup, setSetup] = useState<{ editing: EditingStatus; keyStatus: KeyStatus } | null>(null)
  const jobsRef = useRef<Job[]>([])
  jobsRef.current = jobs
  const change = (tag: string, to: Partial<Job>): void => setJobs(list => list.map(j => (j.tag === tag ? { ...j, ...to } : j)))
  const take = (p: TagEditProgress): void => {
    const job = jobsRef.current.find(j => j.runId === p.runId)
    if (job && job.step === 'removing' && p.state === 'done') {
      if (p.changed > 0) change(job.tag, { step: 'removed', message: undefined }); else change(job.tag, { step: 'failed', message: finishLines(p).slice(1).join(' ') || 'Nothing was changed.' })
      if (p.changed === 0) void window.flickrAPI.markTagEditSeen(p.runId).catch(() => undefined)   // said right here
      onChanged()
    } else if (job && job.step === 'putting' && p.state === 'undone') {
      if (p.undone > 0) change(job.tag, { step: 'back' }); else change(job.tag, { step: 'failed', message: `“${job.tag}” couldn’t be put back as your tag. If it isn’t on this photo now, press Edit beside Tags to add it.` })
      if (p.undone === 0) void window.flickrAPI.markTagEditSeen(p.runId).catch(() => undefined)
      onChanged()
    } else if (job && ['removing', 'putting'].includes(job.step) && (p.state === 'paused' || p.state === 'stopped')) {
      change(job.tag, { step: 'failed', message: stoppedLine(p) })
    }
  }
  // A queued removal: once it starts it has its own run, and its result shows here like any other
  const askQueued = (): void => {
    for (const j of jobsRef.current) {
      if (j.step !== 'queued' || j.queueId === undefined) continue
      void window.flickrAPI.getQueuedEdit(j.queueId).then(q => {
        if (!q || q.state === 'waiting' || jobsRef.current.find(x => x.tag === j.tag)?.step !== 'queued') return
        if (q.state !== 'started') { change(j.tag, { step: 'failed', message: q.message ? `“${j.tag}” wasn’t removed. ${q.message}` : `“${j.tag}” is still on this photo. Its removal was taken out of the queue.` }); return }
        if (!q.progress) return
        jobsRef.current = jobsRef.current.map(x => (x.tag === j.tag ? { ...x, step: 'removing' as Step, runId: q.progress!.runId } : x))
        setJobs(jobsRef.current)
        take(q.progress)
      }).catch(() => undefined)
    }
  }
  useEffect(() => window.flickrAPI.onTagEditProgress(p => { take(p); askQueued() }), [])
  // In case a one-photo run finished before its first word got here
  const waiting = jobs.filter(j => ['removing', 'putting', 'queued'].includes(j.step)).map(j => `${j.tag}:${j.runId ?? ''}`).join('|')
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => { askQueued(); void window.flickrAPI.getTagEditStatus().then(p => { if (p) take(p) }).catch(() => undefined) }, 3000)
    return () => clearInterval(t)
  }, [waiting])

  const remove = async (t: TheirTag): Promise<void> => {
    const [editing, keyStatus] = await Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()])
    if (!editing.on) { setSetup({ editing, keyStatus }); return }   // turning editing on never removes the tag by itself: the person picks Remove again
    setJobs(list => [...list.filter(j => j.tag !== t.tag), { tag: t.tag, step: 'removing' }])
    try {
      const r = await window.flickrAPI.startRemoveTheirTags(t.by, photoId, t.tag)
      if (!r.ok) change(t.tag, { step: 'failed', message: r.message })
      else if (r.queued !== undefined) change(t.tag, { step: 'queued', queueId: r.queued })
      else change(t.tag, { runId: r.runId })
    } catch { change(t.tag, { step: 'failed', message: 'Couldn’t start. Nothing was changed. Check your internet connection, then try again.' }) }
  }
  const putBack = async (j: Job): Promise<void> => {
    if (j.runId === undefined) return
    change(j.tag, { step: 'putting', message: undefined })
    try {
      const r = await window.flickrAPI.undoTagEdit(j.runId)
      if (!r.ok) change(j.tag, { step: 'removed', message: r.message.replace('Nothing was changed. ', '') })   // not started: the button stays
    } catch { change(j.tag, { step: 'removed', message: 'Couldn’t put it back. Try again.' }) }
  }
  // Its Put back was taken out of the queue, or couldn't start: the button comes back
  useEffect(() => { for (const j of jobsRef.current) if (j.step === 'putting') { const why = undoGone(line, j.runId); if (why) change(j.tag, { step: 'removed', message: why }) } }, [line])
  const refreshSetup = (): void => { void Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]).then(([editing, keyStatus]) => setSetup({ editing, keyStatus })).catch(() => undefined) }

  if (tags.length === 0 && jobs.length === 0) return null
  const busy = jobs.some(j => j.step === 'removing' || j.step === 'putting')
  return (
    <div style={styles.box}>
      {byPerson(tags).map((list, i) => (
        <div key={list[0].by} role="group" aria-label={`Tags added by ${whoOf(list[0])}`} style={i ? styles.next : undefined}>
          <p style={styles.head}>Added by {whoOf(list[0])}</p>
          <div style={styles.wrap}>{list.map(t => <TheirTagChip key={t.tag} t={t} tagStyle={tagStyle} busy={busy} onShow={() => onTagClick(t.tag)} onRemove={() => void remove(t).catch(() => undefined)} />)}</div>
        </div>
      ))}
      {jobs.map(j => (
        <JobLine key={j.tag} step={j.step}>
          {j.step === 'removing' ? `Removing “${j.tag}”…`
            : j.step === 'queued' ? `“${j.tag}” will be removed when ${held ? 'you resume or stop the paused tag edit' : 'the tag edit ahead of it finishes'}.`
            : j.step === 'putting' ? undoWaits(line, j.runId) || `Putting “${j.tag}” back…`
            : j.step === 'back' ? `“${j.tag}” is back on this photo, as your own tag.`
            : j.step === 'failed' ? j.message
            : <>Removed “{j.tag}”.{j.runId !== undefined && <> <button style={linkBtn} disabled={busy} onClick={() => void putBack(j)}>Put back as my tag</button></>}{j.message && <> {j.message}</>}</>}
        </JobLine>
      ))}
      {setup && (
        <Dialog label="Turn on editing" size="medium" onClose={() => setSetup(null)} onBackdrop={() => setSetup(null)} cardStyle={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={styles.cardHead}><h2 style={headingDialog}>Turn on editing</h2><CloseButton onClick={() => setSetup(null)} /></div>
          <div style={styles.cardBody}>
            <EditingSetup editing={setup.editing} keyStatus={setup.keyStatus} onChanged={refreshSetup} />
            {setup.editing.on && <span style={styles.line}>Now close this, point at the tag, press its arrow and choose Remove.</span>}
          </div>
          <div style={styles.cardFoot}><button style={setup.editing.on ? primaryBtn : quietBtn} onClick={() => setSetup(null)}>{setup.editing.on ? 'Close' : 'Not now'}</button></div>
        </Dialog>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { marginTop: 12 },
  head: { fontSize: 12, color: 'var(--ff-text-secondary)', margin: '0 0 4px' },
  wrap: { display: 'flex', flexWrap: 'wrap', gap: 4 },
  cell: { display: 'inline-flex', alignItems: 'center' },
  next: { marginTop: 8 },
  line: { fontSize: 12, color: 'var(--ff-text-secondary)', margin: '8px 0 0' },
  cardHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  cardBody: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0 },
  cardFoot: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' }
}
