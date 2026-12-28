import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import Icon from '../ui/Icon'
import EditingSetup from './EditingSetup'
import EditProgress from './EditProgress'
import BatchEditButton from './BatchEditButton'
import { TitlesLeftCard } from './TitleFixes'
import { headingDialog, linkBtn, pillBtn, primaryBtn, quietBtn } from '../ui/kit'
import { samePress, useEditLine } from '../ui/editLine'
import { useFixBox, useFixBoxOpen } from '../ui/titleFixes'
import { doneLine, inQueue, lineAt, lineLook, linePart, linePill, lineVerb, pillLine, sizeLine, upToLine, type EditLine, type LineDone, type LineKind, type LineNow, type LineReply } from '../../shared/editLine'
import { clearedLines, clearOffer, clearTime, editMinutes, finishLines, leftoverLine, photosWord, timeWord, toPutBack } from '../../shared/tagEdit'
import { QUICK, titlesWord, titleTime } from '../../shared/titleBatch'
import type { EditingStatus, KeyStatus, Leftovers, TagEditProgress } from '../../shared/types'

// The one button at the top of the window and the one box for every edit of titles and tags (#765, 3.44), from the approved mock-up
// (docs/mockups/one-edit-queue-3.44.html): what's going with Pause and Stop, what waits its turn, what couldn't start, and what finished with its Undo.
// Pressing Fix, Change or Add opens this box; closing it changes nothing.

const N = (n: number): string => n.toLocaleString('en-US')
const queuedOnes = (n: number): string => (n === 1 ? 'the queued one' : `the ${N(n)} queued ones`)
const editsWait = (n: number): string => (n === 1 ? '1 edit is waiting.' : `${N(n)} edits are waiting.`)
const FAILED = 'That didn’t work. Nothing was changed. Try again.'

/** What VoiceOver hears when something changes: a start, a pause, a finish or one that couldn't start, never each photo as it's done (Clara). */
export function lineNews(before: EditLine, now: EditLine): string {
  if (now.dropped.length > before.dropped.length) return `Couldn’t start: ${now.dropped[now.dropped.length - 1].name}`
  const ended = now.finished.find(d => !d.undoing && !before.finished.some(b => b.id === d.id && !b.undoing))
  if (ended && before.now) { const { main, rest } = doneLine(ended); return `${ended.name}: ${main}${rest}` }
  if (now.now && now.now.going && (before.now?.id !== now.now.id || !before.now.going)) return `${lineVerb(now.now)}: ${now.now.name}`
  if (now.now?.ending && before.now?.id === now.now.id && !before.now.ending) return now.now.ending === 'pause' ? 'Pausing' : 'Stopping'
  if (now.now && !now.now.going && before.now?.going) return `Paused: ${now.now.name}`
  return ''
}
function useLineNews(l: EditLine): string {
  const before = useRef(l), [news, setNews] = useState('')
  useEffect(() => { const n = lineNews(before.current, l); before.current = l; if (n) setNews(n) }, [l])
  return news
}

/** About how long the rest takes. */
function leftTime(n: LineNow): string {
  const { at, of } = lineAt(n), left = Math.max(0, of - at)
  if (n.kind === 'titles') return titleTime(left)
  if (n.tags?.clearing && !n.back) return clearTime(left)
  return left <= 30 ? QUICK : `about ${timeWord(editMinutes(left, n.tags?.kind === 'add'))}`
}
/** How many photos or titles an Undo would look at, or 0 when there is none. */
export const undoable = (d: Pick<LineDone, 'back' | 'tags' | 'titles'>): number => (d.titles ? d.titles.canUndo : d.tags ? toPutBack(d.tags) : 0)

/** The question before anything is put back: the same for titles and tags, from the box, from Recent title fixes and from the last tag edit. */
export function UndoEditCard({ edit, now, onClose, go, onStarted }: {
  edit: { kind: LineKind; name: string; count: number; others?: boolean }   // others: tags someone else added, which go back as your own
  now?: { rest: boolean }              // it's the one that is paused now. rest: some of it isn't done yet
  onClose: () => void
  go: () => Promise<{ ok: true } | { ok: false; message: string }>
  onStarted: () => void
}): React.JSX.Element {
  const line = useEditLine(), n = inQueue(line).length
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const titles = edit.kind === 'titles', one = edit.count === 1, many = titles ? titlesWord(edit.count) : photosWord(edit.count)
  const title = titles ? `Put ${many} back?` : edit.others ? `Put these tags back on ${many}?` : `Put tags back on ${many}?`
  const when = now ? '' : line.now && !line.now.going ? ' This goes next, once you resume or stop the paused edit.' : line.now ? ' This goes next.' : n ? (line.held ? ' This goes first when you press Resume.' : ' This goes next.') : ''
  const press = async (): Promise<void> => {
    setBusy(true); setMessage('')
    try { const r = await go(); if (r.ok) onStarted(); else setMessage(r.message) } catch { setMessage(FAILED) } finally { setBusy(false) }
  }
  return (
    <Dialog label={title} size="medium" onClose={onClose} cardStyle={styles.card}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={onClose} /></div>
      <div style={styles.body}>
        <b style={styles.name}>{edit.name}</b>
        <span>{titles ? (one ? 'It goes back to what it was, unless it changed since.' : 'Each title goes back to what it was. Any that changed since is left alone.')
          : edit.others ? 'They go back as your own tags, not under the name of the person who added them.'
          : one ? 'It gets back the tags it had before.' : 'They get back the tags they had before.'}{now?.rest ? ` ${titles ? 'Titles not fixed yet' : 'Photos not changed yet'} stay as they are.` : ''}{when}</span>
        {message && <div style={styles.error} role="alert">{message}</div>}
      </div>
      <div style={styles.foot}><button style={quietBtn} onClick={onClose}>Cancel</button><button style={{ ...primaryBtn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => void press()}>{titles ? `Put ${many} back` : 'Put tags back'}</button></div>
    </Dialog>
  )
}

/** Whether a finished tag edit has more to say than its one line. */
const hasMore = (p: TagEditProgress): boolean => (p.clearing ? clearedLines(p) : finishLines(p, true)).length > 1 || (!!p.removing && !p.clearing && (p.notCarried ?? 0) > 0)
/** What else there is to say about a finished tag edit: why photos were left alone, a way to them, and tags Flickr's search still lists (#390). */
function TagDetails({ d, onMessage }: { d: LineDone & { tags: TagEditProgress }; onMessage: (m: string) => void }): React.JSX.Element {
  const p = d.tags, without = p.removing && !p.clearing && !d.back ? p.notCarried ?? 0 : 0
  const [leftovers, setLeftovers] = useState<Leftovers | null>(null)
  const [asked, setAsked] = useState(0), [busy, setBusy] = useState(false)
  // A delete that found photos without the tag asks Flickr's search whether it still lists them, before saying that it does
  useEffect(() => {
    setLeftovers(null)
    if (without === 0) return
    let alive = true
    void window.flickrAPI.getTagEditLeftovers(d.ref).then(r => { if (alive) setLeftovers(r) }).catch(() => { if (alive) setLeftovers({ missing: without, listed: null }) })
    return () => { alive = false }
  }, [d.ref, without, asked])
  const offer = without > 0 && leftovers?.listed ? leftovers.listed : 0
  const clear = async (): Promise<void> => {
    setBusy(true); onMessage('')
    try { const r = await window.flickrAPI.clearTagLeftovers(d.ref); if (!r.ok) onMessage(r.message) } catch { onMessage(FAILED) } finally { setBusy(false) }
  }
  return (
    <div style={styles.details}>
      {(p.clearing ? clearedLines(p) : finishLines(p, without > 0)).slice(1).map((l, i) => <span key={i}>{l}</span>)}
      {without > 0 && <span role="status">{leftoverLine(p, leftovers)}</span>}
      {without > 0 && leftovers?.listed === null && !leftovers.cannotSearch && <div><button style={quietBtn} onClick={() => setAsked(n => n + 1)}>Check again</button></div>}
      {offer > 0 && <><span>{clearOffer(offer, (p.from?.length ?? 1) > 1)}</span><div><button style={{ ...quietBtn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => void clear()}>Fix Flickr’s search for {photosWord(offer)}</button></div></>}
      {!d.back && (p.othersTags ?? 0) > 0 && <div><BatchEditButton label={`Open ${p.othersTags === 1 ? 'the photo' : `the ${photosWord(p.othersTags ?? 0)}`} in Flickr's organizer`} style={quietBtn} getIds={async () => (await window.flickrAPI.getTagEditLeftAlone(d.ref)).ids} /></div>}
      {!!p.clearing?.stuckIds && <div><BatchEditButton label={`Open ${p.clearing.stuckIds.length === 1 ? 'it' : 'them'} in Flickr's organizer`} style={quietBtn} getIds={async () => p.clearing?.stuckIds ?? []} /></div>}
    </div>
  )
}

/** One that has finished: what it did, what's left over, and its Undo. alone: nothing else is in the box, so anything more to say is open. */
function DoneRow({ d, alone, onUndo, onLeft, act }: { d: LineDone; alone: boolean; onUndo: (d: LineDone) => void; onLeft: (d: LineDone) => void; act: (job: () => Promise<LineReply | void>) => void }): React.JSX.Element {
  const p = d.tags, more = !!p && hasMore(p), warn = !!p && ((p.missing?.length ?? 0) > 0 || (p.failed ?? 0) > 0 || (p.undoFailed ?? 0) > 0)
  const [asked, setAsked] = useState<boolean | null>(null), open = more && (asked ?? (alone || warn))
  const [message, setMessage] = useState('')
  const { main, rest } = doneLine(d), n = undoable(d), others = p?.kind === 'others'
  // One photo's tags or title go back with one press, as they always have; tags that go back as your own ask first
  const onePress = n === 1 && !others
  return (
    <div style={styles.row}>
      <div style={styles.rowText}>
        <b style={styles.name}>{d.back ? `Undo ${d.name}` : d.name}</b>
        <span><b>{main}</b>{!open && rest}{d.titles && lineLook(d) > 0 && <> <button style={styles.link} aria-label={`See which titles: ${d.name}`} onClick={() => onLeft(d)}>See which</button></>}
          {more && <> <button style={styles.link} aria-expanded={open} onClick={() => setAsked(!open)}>{open ? 'Hide details' : 'See details'}</button></>}</span>
        {open && p && <TagDetails d={{ ...d, tags: p }} onMessage={setMessage} />}
        {d.titles?.mayReturn && d.titles.word && <span>“{d.titles.word.to}” may be listed as a misspelling later, because it isn’t in your other titles, your tags or your Mac’s dictionary. <button style={styles.link} onClick={() => act(async () => { await window.flickrAPI.newSpellingIsFine(d.ref) })}>This spelling is fine</button></span>}
        {!d.undoing && n > 0 && d.undoOff && <span style={styles.hint}>{d.undoOff}</span>}
        {message && <span style={styles.errorIn} role="alert">{message}</span>}
      </div>
      {d.undoing ? <span style={styles.hint} role="status">{d.undoing === 'going' ? 'Being undone' : 'Undo queued'}</span>
        : n > 0 && !d.undoOff && <button style={{ ...quietBtn, flex: 'none' }} aria-label={`${d.back ? 'Try Undo again' : 'Undo'}: ${d.name}`} onClick={() => (onePress || d.back ? act(() => window.flickrAPI.undoEdit(d.id)) : onUndo(d))}>{d.back ? 'Try Undo again' : onePress ? 'Undo' : 'Undo…'}</button>}
    </div>
  )
}

/** The box. again and next: what the screen it was opened from offers once everything is done, such as Fix the next typo. */
export function EditQueueBox({ onClose, again, next }: { onClose: () => void; again?: { label: string; go: () => void }; next?: { label: string; go: () => void } }): React.JSX.Element {
  const l = useEditLine(), news = useLineNews(l), n = inQueue(l).length, now = l.now
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState<{ how: 'undo' | 'left'; d: LineDone } | 'now' | null>(null)
  const [setup, setSetup] = useState<{ editing: EditingStatus; keyStatus: KeyStatus } | null>(null)   // editing is off, so nothing can go on
  useFixBox()
  const readSetup = async (): Promise<void> => {
    try { const [editing, keyStatus] = await Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]); setSetup({ editing, keyStatus }) } catch { /* the reason Resume gives says it */ }
  }
  useEffect(() => { if (l.held) void readSetup() }, [l.held])
  const off = l.held && !!setup && (!setup.editing.available || !setup.editing.on)
  const pressed = useRef(0), rowPressed = useRef(new Map<number, { current: number }>())
  const act = (job: () => Promise<LineReply | void>): void => {
    if (samePress(pressed)) return
    go(job)
  }
  // Remove and its Undo: each row has its own guard, so taking out several one after another misses none (code review, 3.44)
  const actOn = (row: number, job: () => Promise<LineReply | void>): void => {
    const last = rowPressed.current.get(row) ?? { current: 0 }
    rowPressed.current.set(row, last)
    if (!samePress(last)) go(job)
  }
  const go = (job: () => Promise<LineReply | void>): void => {
    setMessage(''); setBusy(true)
    void job().then(r => { if (r && !r.ok) setMessage(r.message) }).catch(() => setMessage(FAILED)).finally(() => setBusy(false))
  }
  // Closing it with nothing left to go is what says the results have been seen
  const seen = (): void => { if (!now && !n) void window.flickrAPI.editsSeen().catch(() => undefined) }
  const close = (): void => { seen(); onClose() }
  if (over === 'now' && now) return <UndoEditCard edit={{ kind: now.kind, name: now.name, count: undoable(now), others: now.tags?.kind === 'others' }} now={{ rest: lineAt(now).at < lineAt(now).of }} onClose={() => setOver(null)} onStarted={() => setOver(null)} go={() => window.flickrAPI.undoEdit(now.id)} />
  if (over && over !== 'now') {
    const d = over.d
    if (over.how === 'left' && d.titles) return <TitlesLeftCard p={d.titles} onClose={() => setOver(null)} />
    return <UndoEditCard edit={{ kind: d.kind, name: d.name, count: undoable(d), others: d.tags?.kind === 'others' }} onClose={() => setOver(null)} onStarted={() => setOver(null)} go={() => window.flickrAPI.undoEdit(d.id)} />
  }
  const title = off ? 'Editing is off' : now ? (now.going ? lineVerb(now) : 'Paused') : n ? (l.held ? 'Paused' : 'Next edit starts in a moment') : l.finished.length ? 'Finished' : l.dropped.length ? (l.dropped.length === 1 ? 'An edit couldn’t start' : 'Edits couldn’t start') : 'Edit queue'
  const going = now ? now.going : !l.held
  const { at, of } = now ? lineAt(now) : { at: 0, of: 0 }
  const stopTitle = `Ends this edit. What’s done stays done.${n ? ' The next edit starts.' : ''}`
  const p = now?.tags, t = now?.titles, halfway = !!p?.clearing && !now?.back && !now?.going ? p.clearing.midway : 0
  const why = p?.message || t?.message || ''
  const closed = l.why === 'closed' && !why ? 'Paused because FlickrFetch closed or you signed out. ' : ''
  const blocked = halfway > 0 && halfway === (p?.clearing?.blocked ?? 0)
  // A photo that lost its tag for the moment: Resume tries again. Stop is refused at first, but not once Resume has failed or during an Undo (Vera, 3.44)
  const missing = !!p?.missing?.length && !now?.going, missingLine = missing && !p!.missing!.some(m => p!.message.includes(m)) ? finishLines({ ...p!, state: 'done' })[1].replace(/ Undo tries to put .*$/, '') : ''   // the line under the buttons says what to do
  const stopSays = `Stop keeps what’s done and ${n && !off ? 'starts the next edit' : 'leaves the rest'}.`
  const lost = `${off || why.includes('Resume') ? '' : 'Press Resume first. '}Stop can leave ${(p?.missing?.length ?? 0) > 1 ? 'these photos' : 'this photo'} without the tag.`
  const held = missing ? lost : off ? (!now ? '' : now.back ? 'Stop leaves the rest changed.' : stopSays) : now ? (halfway > 0 ? '' : now.back ? `${why ? '' : 'Resume puts back the rest. '}Stop leaves the rest changed.` : `${closed}${why ? '' : 'Resume finishes this edit. '}${stopSays}`)
    : `${closed}${n > 1 ? 'Resume starts number 1.' : 'Resume starts it.'}`
  const canPutBack = now && !now.going && !now.back && !p?.clearing ? undoable(now) : 0
  const oneBack = canPutBack === 1 && now?.tags?.kind !== 'others'
  const undoNow = (): void => { if (!now) return; if (oneBack) act(() => window.flickrAPI.undoEdit(now.id)); else setOver('now') }
  const ended = !now && !n
  const undoLater = ended ? l.finished.find(d => d.titles && !d.back && d.titles.canUndo > 0 && !d.undoing)?.titles : undefined
  return (
    <Dialog label={title} size="medium" onClose={close} cardStyle={styles.card}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      <span role="status" style={styles.hidden}>{news}</span>
      <div style={styles.body}>
        {off && (now || n > 0) && <b>{editsWait(n + (now ? 1 : 0))} Turn editing on, then press Resume.</b>}
        {off && setup && <EditingSetup editing={setup.editing} keyStatus={setup.keyStatus} onChanged={() => void readSetup()} />}
        {(now || n > 0) && !(off && !now) && <>
          {!now && !l.held && <span>FlickrFetch is updating its list of your photos first.</span>}
          <EditProgress name={now?.name} label={title} going={going} ending={now?.ending} busy={busy} waiting={!!(p?.resting || t?.waiting)}
            {...(now ? { count: now.kind === 'titles' ? `${N(at)} of ${titlesWord(of)}` : `${N(at)} of ${photosWord(of)}`, state: now.going && !(p?.resting || t?.waiting) && leftTime(now) !== QUICK ? `${leftTime(now)} left` : '', at: Math.round(linePart(now) * of), of } : {})}
            onPause={() => act(() => window.flickrAPI.pauseEdits())} onResume={off ? undefined : () => act(() => window.flickrAPI.resumeEdits(now?.id ?? null))}
            onStop={now ? () => act(() => (now.going ? window.flickrAPI.stopEdit(now.id) : window.flickrAPI.finishEditHere(now.id))) : undefined} stopLabel={n ? 'Stop this edit' : 'Stop'} stopTitle={now?.going ? stopTitle : undefined}
            held={held}>
            {missingLine && <span style={styles.warn} role="alert">{missingLine}</span>}
            {halfway > 0 && <span style={styles.warn} role="alert">{blocked ? 'FlickrFetch couldn’t take the added tag off 1 photo. Resume tries again. Stop gives up and shows you the photo, so you can fix it on Flickr.' : '1 photo may have an extra tag right now. Press Resume to take it off.'}</span>}
            {!going && why && !blocked && <span style={styles.warn} role="alert">{why}</span>}
          </EditProgress>
          {l.beside && <span style={styles.hint} role="status">{l.beside.going ? <>Also saving now: <b>{l.beside.name}</b></> : <>Also paused: <b>{l.beside.name}</b>. You can resume it when the edit above is over.</>}</span>}
        </>}
        {l.waiting.length > 0 && <section aria-label="Queue">
          <h3 style={styles.group}>Queue{n > 0 && ` · ${N(n)}`}</h3>
          <ol style={styles.rows}>{l.waiting.map(w => <li key={w.id} style={styles.row}>
            {n > 1 && <span style={styles.place}>{w.removed ? '' : inQueue(l).indexOf(w) + 1}</span>}
            <span style={styles.rowWords}><span style={styles.rowName} title={w.name}>{w.name}</span>{!w.removed && upToLine(w) && <span style={styles.hint}>{upToLine(w)}</span>}</span>
            {w.removed ? <span role="status">Removed.</span> : <span style={styles.count}>{sizeLine(w)}</span>}
            {/* One button that changes its word, so keyboard focus stays on the row. The second press of a double-click doesn't undo the first */}
            <button style={styles.link} aria-label={w.removed ? `Undo: put ${w.name} back in the queue` : `Remove ${w.name} from the queue`} onClick={e => { if (e.detail > 1) return; actOn(w.id, () => (w.removed ? window.flickrAPI.takeBackEdit(w.id) : window.flickrAPI.removeEdit(w.id))) }}>{w.removed ? 'Undo' : 'Remove'}</button>
          </li>)}</ol>
        </section>}
        {l.dropped.map(w => <div key={w.id} style={{ ...styles.warn, ...styles.dropped }} role="status"><span style={{ flex: 1 }}><b>Couldn’t start: {w.name}.</b> {w.message}</span><button style={styles.link} aria-label={`Dismiss ${w.name}`} onClick={() => act(() => window.flickrAPI.removeEdit(w.id))}>Dismiss</button></div>)}
        {l.finished.length > 0 && <section aria-label="Finished">
          {!ended && <h3 style={styles.group}>Finished · {N(l.finished.length)}</h3>}
          <div>{l.finished.map(d => <DoneRow key={d.id} d={d} alone={ended && l.finished.length === 1} act={act} onUndo={x => setOver({ how: 'undo', d: x })} onLeft={x => setOver({ how: 'left', d: x })} />)}</div>
        </section>}
        {undoLater && <span style={styles.hint}>You can undo this later from Recent title fixes… in Health Check.</span>}
        {ended && !l.waiting.length && !l.finished.length && !l.dropped.length && <span>Nothing is going on. Edits you start show here.</span>}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </div>
      <div style={styles.foot}>
        {canPutBack > 0 && <button style={quietBtn} onClick={undoNow}>{oneBack ? 'Undo' : 'Undo…'}</button>}
        {ended && again && <button style={quietBtn} onClick={() => { seen(); again.go() }}>{again.label}</button>}
        <button key="close" style={going && !(ended && next) ? primaryBtn : quietBtn} onClick={close}>Close</button>
        {ended && next && <button style={primaryBtn} onClick={() => { seen(); next.go() }}>{next.label}</button>}
      </div>
    </Dialog>
  )
}

/** The button at the top of the window, on every screen, while an edit goes, waits or is paused, and until you've looked at how the last ones ended. onShown: so the top bar can make room for it. */
export default function EditQueueButton({ onShown }: { onShown?: (shown: boolean) => void }): React.JSX.Element | null {
  const l = useEditLine(), news = useLineNews(l), pill = linePill(l), text = pillLine(pill)
  const [open, setOpen] = useState(false), boxOpen = useFixBoxOpen()
  const button = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { onShown?.(!!text) }, [!!text])
  // Focus goes back to the button, or to History beside it when the button has gone (Clara, 3.38 fix pass)
  const close = (): void => { setOpen(false); setTimeout(() => (button.current ?? document.querySelector<HTMLElement>('button[aria-label="History"], button[title="History"]'))?.focus(), 0) }
  return (
    <div style={styles.wrap}>
      <span aria-live="polite" style={styles.hidden}>{boxOpen ? '' : news}</span>
      {pill && <button ref={button} data-focus-top="" style={styles.pill} aria-haspopup="dialog" aria-label={`${text}. ${pill.icon === 'check' ? 'Shows what was done' : 'Shows progress'}`} title={text} onClick={() => setOpen(true)}>
        {pill.icon === 'check' || pill.icon === 'warning' ? <Icon name={pill.icon} size={14} /> : <span style={pill.icon === 'paused' ? styles.dotOff : pill.icon === 'soon' ? styles.dotSoon : styles.dotOn} aria-hidden="true" />}
        <span style={styles.pillText}>{text}</span>
      </button>}
      {open && <EditQueueBox onClose={close} />}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  card: { padding: 0, display: 'flex', flexDirection: 'column' },
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  body: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', lineHeight: 1.5, overflowY: 'auto', minHeight: 0 },
  foot: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)', whiteSpace: 'nowrap' },
  name: { overflowWrap: 'anywhere' },
  group: { margin: '0 0 4px', fontSize: 12, fontWeight: 700, color: 'var(--ff-text-secondary)' },
  rows: { margin: 0, padding: 0, listStyle: 'none', maxHeight: 220, overflowY: 'auto' },   // about six, so a long queue never pushes the rest down (owner, 3.38 UAT)
  row: { display: 'flex', alignItems: 'baseline', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--ff-border)' },
  place: { flex: 'none', width: 16, color: 'var(--ff-text-secondary)' },   // its place in the queue: the next to start is 1
  rowWords: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  rowName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  rowText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 },
  count: { flex: 'none', color: 'var(--ff-text-secondary)' },
  details: { display: 'flex', flexDirection: 'column', gap: 8, color: 'var(--ff-text-secondary)' },
  dropped: { display: 'flex', alignItems: 'baseline', gap: 12 },
  hint: { color: 'var(--ff-text-secondary)' },
  link: { ...linkBtn, fontSize: 13, flex: 'none' },
  warn: { color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '6px 12px' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
  errorIn: { fontSize: 12, color: 'var(--ff-error-ink)' },
  wrap: { position: 'relative', minWidth: 0, flexShrink: 1 },   // the one part of the bar that gives way: its words end in … (Clara, 3.40)
  hidden: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' },
  pill: { ...pillBtn, borderRadius: 12, padding: '4px 12px', fontSize: 13, maxWidth: 'min(360px, 100%)', minWidth: 0 },
  pillText: { overflow: 'hidden', textOverflow: 'ellipsis' },
  dotOn: { flex: 'none', width: 8, height: 8, borderRadius: '50%', background: 'var(--ff-blue)' },
  dotSoon: { flex: 'none', width: 8, height: 8, borderRadius: '50%', border: '2px solid var(--ff-blue)', boxSizing: 'border-box' },
  dotOff: { flex: 'none', width: 8, height: 8, borderRadius: '50%', background: 'var(--ff-warning)' }
}
