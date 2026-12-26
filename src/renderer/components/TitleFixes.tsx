import React, { useEffect, useMemo, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import Icon from '../ui/Icon'
import EditingSetup from './EditingSetup'
import MarkedTitle, { FixedTitle, RespelledTitle } from './MarkedTitle'
import { headingDialog, linkBtn, pillBtn, primaryBtn, putAsideBtn, quietBtn } from '../ui/kit'
import { readTitleFixes, useFixBox, useFixNews, useTitleFixes } from '../ui/titleFixes'
import { TIDY_KINDS, TIDY_LABEL, type TidyKind } from '../../shared/titleTidy'
import { placesAfter, saidAs, wordPlaces } from '../../shared/titleSpelling'
import { changedWords } from '../../shared/titleDiff'
import { batchAt, batchEnded, batchEndPill, batchLine, batchList, batchLook, batchPill, batchName, titlesWord, titleTime, TITLE_BATCH_MAX, GOING, type TitleBatchLeft, type TitleBatchProgress, type TitleLine, type TitlePreview, type TitlePreviewReply } from '../../shared/titleBatch'
import type { EditingStatus, KeyStatus, WordOffer } from '../../shared/types'

// Fix many titles at once (#372, 3.42): the check before it, how far it is, and what it did, from the approved mock-up
// (docs/mockups/title-batch-3.42.html). Nothing here sends a title: Start names the check and the photos to leave out.

const N = (n: number): string => n.toLocaleString('en-US')
const FIRST = 5   // of each kind, before Show all
const HEAD = 29   // the height of the list's own heading, which stays in view

/** A title that has several kinds of slip is listed once, under the rarest of them, so a big group never hides a small one. Joined accents
 *  come last: every save joins them and they look the same, so they are never the reason a title with another slip is here. */
export function groupLines(lines: readonly TitleLine[]): { kind: TidyKind; lines: TitleLine[] }[] {
  const order: TidyKind[] = ['hidden', 'curly', 'comma', 'space', 'accent']
  const by = new Map<TidyKind, TitleLine[]>()
  for (const l of lines) { const k = order.find(o => l.kinds.includes(o)) ?? 'accent'; const g = by.get(k); if (g) g.push(l); else by.set(k, [l]) }
  return TIDY_KINDS.filter(k => by.has(k)).map(kind => ({ kind, lines: by.get(kind) as TitleLine[] }))
}

function Mixed({ on, some, label, onChange }: { on: boolean; some: boolean; label: string; onChange: (on: boolean) => void }): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !on }, [on, some])
  return <input ref={ref} type="checkbox" style={styles.box} checked={on} aria-label={label} onChange={e => onChange(e.currentTarget.checked)} />
}

export function TitleCheckCard({ load, onClose, onStarted }: { load: () => Promise<TitlePreviewReply>; onClose: () => void; onStarted: () => void }): React.JSX.Element {
  const [preview, setPreview] = useState<TitlePreview | null>(null)
  const [message, setMessage] = useState('')
  const [off, setOff] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<TidyKind>>(new Set())
  const [showLeft, setShowLeft] = useState(false)
  const [askClose, setAskClose] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<EditingStatus | null>(null)
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null)
  const refresh = async (): Promise<void> => { const [e, k] = await Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]); setEditing(e); setKeyStatus(k) }
  useEffect(() => {
    let alive = true
    void refresh().catch(() => undefined)
    void load().then(r => { if (!alive) return; if (r.ok) setPreview(r.preview); else setMessage(r.message) }).catch(() => { if (alive) setMessage('Couldn’t read the titles. Nothing was changed. Close this and try again.') })
    return () => { alive = false }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const lines = preview?.lines ?? []
  const word = preview?.word   // one misspelling in many titles (#594): every line is listed, with no groups and nothing folded away
  const said = word ? saidAs(word) : null
  const groups = useMemo(() => (word ? [] : groupLines(lines)), [preview])
  const on = lines.length - off.size
  const showing = word ? lines.length : groups.reduce((n, g) => n + (open.has(g.kind) ? g.lines.length : Math.min(FIRST, g.lines.length)), 0)
  const put = (ids: readonly string[], fix: boolean): void => setOff(prev => { const next = new Set(prev); for (const id of ids) { if (fix) next.delete(id); else next.add(id) } return next })
  // Going through hundreds of titles is work: Esc, X and Cancel ask before losing what was unchecked (Clara, 3.42). Esc with the question up means stay
  const close = (): void => { if (askClose) setAskClose(false); else if (off.size) setAskClose(true); else onClose() }
  // Folding a long group goes back to its heading, not to whatever moved up into its place
  const fold = (kind: TidyKind): void => {
    setOpen(prev => { const next = new Set(prev); next.delete(kind); return next })
    requestAnimationFrame(() => { const box = listRef.current, head = box?.querySelector<HTMLElement>(`[data-kind="${kind}"]`); if (box && head) box.scrollTop = head.offsetTop - box.offsetTop - HEAD })
  }
  const start = async (): Promise<void> => {
    if (!preview || !on || busy) return
    setBusy(true); setMessage('')
    try {
      const r = await window.flickrAPI.startTitleFixes(preview.id, [...off], on)
      if (!r.ok) { setMessage(r.message); return }
      await readTitleFixes()
      onStarted()
    } catch { setMessage('Couldn’t start. Nothing was changed. Close this and try again.') } finally { setBusy(false) }
  }
  const setup = !!editing && !!keyStatus && (!editing.available || !editing.on)
  const title = setup ? 'Turn on editing' : said ? `Change “${said.from}” to “${said.to}” in ${titlesWord(lines.length)}` : preview ? `Check the changes: ${titlesWord(lines.length)}` : 'Check the changes'
  const left = preview?.left ?? []
  return (
    <Dialog label={title} width="min(960px, 94vw)" onClose={close} onBackdrop={() => { if (!off.size) onClose() }} cardStyle={{ ...styles.card, ...(setup ? {} : word ? { maxHeight: 'min(720px, 88vh)' } : { height: 'min(720px, 88vh)' }) }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      {setup ? <div style={styles.body}><EditingSetup editing={editing} keyStatus={keyStatus} onChanged={refresh} /></div> : <>
        <div style={styles.lead}>
          {!preview && !message && <span>Reading the titles…</span>}
          {preview && lines.length > 0 && <span>{word ? 'Only the marked words change.' : 'Only the marked parts change. The words stay the same.'} Uncheck any title you want to leave alone.</span>}
          {word?.every && lines.length > 0 && <span>{left.length ? 'This includes titles in your plan or hidden by your filter.' : `Every title ${word.place ? 'that starts with' : 'with'} “${word.word}” is here, including any in your plan or hidden by your filter.`}</span>}
          {word?.unsure && lines.length > 0 && <span style={styles.warn}><b>Less certain.</b> “{said?.from}” and “{said?.to}” could be two different names. Read each title, and uncheck any that’s already right.</span>}
          {preview && preview.more > 0 && <span>These are the first {N(TITLE_BATCH_MAX)}. Fix these, then press the button again for the other {N(preview.more)}.</span>}
          {preview && lines.length === 0 && <span>None of these titles can be fixed together. Fix each one with Edit title….</span>}
          {left.length > 0 && <span>{titlesWord(left.length)} {left.length === 1 ? 'is' : 'are'} left out and won’t be changed. <button style={styles.link} aria-expanded={showLeft} onClick={() => setShowLeft(s => !s)}>{showLeft ? 'Hide them' : 'See why'}</button></span>}
          {showLeft && <ul style={styles.leftList}>{left.map(l => <li key={l.photoId}><b>{l.title}</b> · {l.why}</li>)}</ul>}
        </div>
        {lines.length > 0 && <div ref={listRef} style={styles.lines} tabIndex={0} role="group" aria-label="The changes">
          <div style={{ ...styles.line, ...styles.lineHead }}><Mixed on={on === lines.length} some={on > 0} label="Fix every title" onChange={fix => put(lines.map(l => l.photoId), fix)} /><span>On Flickr now</span><span>After</span></div>
          {word && lines.map(l => {
            const skip = off.has(l.photoId)
            return <label key={l.photoId} style={{ ...styles.line, ...(skip ? { opacity: 0.6 } : {}) }}>
              <input type="checkbox" style={styles.box} checked={!skip} aria-label={`Fix ${l.after}`} onChange={e => put([l.photoId], e.currentTarget.checked)} />
              <span style={styles.text}><MarkedTitle title={l.before} kinds={[]} words={word.place ? (said?.from === word.word ? [{ at: 0, end: word.word.length }] : changedWords(l.before, l.after)) : wordPlaces(l.before, word.word)} /></span>
              <span style={styles.text}>{skip ? <span style={styles.hint}>Left as it is</span> : <RespelledTitle title={l.after} words={word.place ? (said?.from === word.word ? [{ at: 0, end: word.to.length }] : changedWords(l.after, l.before)) : placesAfter(l.before, l.after, word.word)} />}</span>
            </label>
          })}
          {groups.map(g => {
            const out = g.lines.filter(l => off.has(l.photoId)).length, all = open.has(g.kind)
            return <React.Fragment key={g.kind}>
              <div data-kind={g.kind} style={styles.group}><Mixed on={out === 0} some={out < g.lines.length} label={`Fix every title under ${TIDY_LABEL[g.kind]}`} onChange={fix => put(g.lines.map(l => l.photoId), fix)} /><b>{TIDY_LABEL[g.kind]}</b><span style={styles.hint}>{out ? `${N(g.lines.length - out)} of ` : ''}{titlesWord(g.lines.length)}</span>{all && g.lines.length > FIRST && <button style={{ ...styles.link, marginLeft: 'auto' }} aria-label={`Show fewer under ${TIDY_LABEL[g.kind]}`} onClick={() => fold(g.kind)}>Show fewer</button>}</div>
              {(all ? g.lines : g.lines.slice(0, FIRST)).map(l => {
                const skip = off.has(l.photoId)
                return <label key={l.photoId} style={{ ...styles.line, ...(skip ? { opacity: 0.6 } : {}) }}>
                  <input type="checkbox" style={styles.box} checked={!skip} aria-label={`Fix ${l.after}`} onChange={e => put([l.photoId], e.currentTarget.checked)} />
                  <span style={styles.text}><MarkedTitle title={l.before} kinds={l.kinds} /></span>
                  <span style={styles.text}>{skip ? <span style={styles.hint}>Left as it is</span> : <><FixedTitle before={l.before} after={l.after} kinds={l.kinds} />{l.kinds.includes('accent') && <span style={styles.hint}> (accents joined; looks the same)</span>}</>}</span>
                </label>
              })}
              {!all && g.lines.length > FIRST && <div style={styles.more}><button style={styles.link} onClick={() => setOpen(prev => new Set(prev).add(g.kind))}>Show all {N(g.lines.length)}</button></div>}
            </React.Fragment>
          })}
        </div>}
        {message && <div style={styles.error} role="alert">{message}</div>}
        {askClose && <div style={styles.ask} role="alert">
          <span style={{ flex: 1 }}>You unchecked {titlesWord(off.size)}. If you close this, you’ll have to uncheck {off.size === 1 ? 'it' : 'them'} again next time.</span>
          <button style={quietBtn} autoFocus onClick={() => setAskClose(false)}>Go back</button>
          <button style={quietBtn} onClick={onClose}>Close anyway</button>
        </div>}
        <div style={styles.foot}>
          <span style={styles.facts}>{lines.length > 0 && <>{on > 0 && <b>{showing < lines.length ? `${on === lines.length ? `All ${N(on)}` : N(on)} checked titles will be fixed, not only the ones showing. ` : ''}It takes {titleTime(on)}. </b>}Keep FlickrFetch open; you can go on using it. You can undo it all afterward, but Flickr will still show these photos as recently updated.</>}</span>
          <button style={quietBtn} onClick={close}>{lines.length > 0 ? 'Cancel' : 'Close'}</button>
          {lines.length > 0 && <button style={{ ...primaryBtn, whiteSpace: 'nowrap', opacity: on && !busy ? 1 : 0.5 }} disabled={!on || busy} title={on ? undefined : 'Check at least one title first.'} onClick={() => void start()}>Fix {titlesWord(on)}</button>}
        </div>
      </>}
    </Dialog>
  )
}

const stopNote = (back: boolean): string => (back ? 'Titles already put back stay that way. The rest stay fixed.' : 'Fixed titles stay fixed, and you can undo them. Start again from the list to fix the rest.')

/** How far it is, with Pause, Resume and Stop, then what it did, with Undo all beside Close, as a tag edit ends (3.42 UAT). Closing it changes nothing: the fix goes on. */
export function TitleProgressCard({ onClose }: { onClose: () => void }): React.JSX.Element | null {
  const p = useTitleFixes()
  const [message, setMessage] = useState('')
  const [over, setOver] = useState<'undo' | 'left' | null>(null)
  useFixBox()
  if (!p) return null
  const ended = batchEnded(p)
  if (over === 'undo') return <UndoTitlesCard p={p} onClose={() => setOver(null)} onStarted={() => setOver(null)} />
  if (over === 'left') return <TitlesLeftCard p={p} onClose={() => setOver(null)} />
  const { at, of } = batchAt(p), line = batchLine(p)
  const back = p.state === 'undoing' || p.state === 'undopaused', going = GOING.includes(p.state)
  const title = ended ? (/^ · stopped|stopped with/.test(line.rest) ? 'Stopped' : 'Finished') : !going ? 'Paused' : back ? 'Putting titles back' : 'Fixing titles'
  const ask = async (job: Promise<{ ok: true } | { ok: false; message: string }>): Promise<void> => { setMessage(''); try { const r = await job; if (!r.ok) setMessage(r.message); await readTitleFixes() } catch { setMessage('That didn’t work. Try again.') } }
  return (
    <Dialog label={title} size="medium" onClose={onClose} cardStyle={styles.card}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={onClose} /></div>
      <div style={styles.body}>
        {ended ? <>
          <span role="status">{batchName(p)} · <b>{line.main}</b>{line.rest}{batchLook(p) > 0 && <> · <button style={styles.link} onClick={() => setOver('left')}>See which</button></>}</span>
          {p.canUndo > 0 && <span style={styles.hint}>You can also undo this later in Health Check, above the “{batchList(p)}” list.</span>}
        </> : <>
          <span><b>{N(at)} of {N(of)}</b> <span style={styles.hint}>· {titleTime(of - at)} left</span></span>
          <div style={styles.bar} role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={of} aria-valuenow={at}><div style={{ ...styles.fill, width: `${of ? (at / of) * 100 : 0}%` }} /></div>
          {!back && p.left > 0 && <span style={styles.hint}>{N(p.left)} left as {p.left === 1 ? 'it was' : 'they were'} so far.</span>}
          {!back && p.unsure > 0 && <span style={styles.hint}>{N(p.unsure)} to check on Flickr. You’ll see which when this ends.</span>}
          {back && p.kept > 0 && <span style={styles.hint}>{N(p.kept)} left alone so far, because the title changed after it was fixed.</span>}
          {!going && p.message && <span style={styles.warn} role="alert">{p.message}</span>}
          <span style={styles.hint} role="status">{going ? (p.waiting ? 'Waiting for Flickr’s hourly limit. This starts again by itself. You can close this.' : 'You can close this. It keeps going.') : 'Nothing more happens until you press Resume.'}</span>
        </>}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </div>
      <div style={{ ...styles.foot, justifyContent: 'flex-end' }}>
        {ended ? <>{p.canUndo > 0 && <button style={quietBtn} onClick={() => setOver('undo')}>Undo all…</button>}<button key="close" style={primaryBtn} onClick={onClose}>Close</button></> : going
          ? <><button style={quietBtn} title={stopNote(back)} onClick={() => void window.flickrAPI.stopTitleFixes()}>Stop</button><button key="hold" style={quietBtn} onClick={() => void window.flickrAPI.pauseTitleFixes()}>Pause</button></>
          : <>{!back && p.canUndo > 0 && <button style={quietBtn} onClick={() => setOver('undo')}>Undo all…</button>}<button style={quietBtn} title={stopNote(back)} onClick={() => void ask(window.flickrAPI.finishTitleFixesHere(p.batchId))}>Finish here</button><button key="hold" style={primaryBtn} onClick={() => void ask(window.flickrAPI.resumeTitleFixes(p.batchId))}>Resume</button></>}
      </div>
    </Dialog>
  )
}

export function UndoTitlesCard({ p, onClose, onStarted }: { p: TitleBatchProgress; onClose: () => void; onStarted: () => void }): React.JSX.Element {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const title = `Undo ${N(p.canUndo)} title ${p.canUndo === 1 ? 'fix' : 'fixes'}?`
  const go = async (): Promise<void> => {
    setBusy(true); setMessage('')
    try { const r = await window.flickrAPI.undoTitleFixes(p.batchId); if (!r.ok) { setMessage(r.message); return } await readTitleFixes(); onStarted() } catch { setMessage('That didn’t work. Try again.') } finally { setBusy(false) }
  }
  return (
    <Dialog label={title} size="medium" onClose={onClose} cardStyle={styles.card}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={onClose} /></div>
      <div style={styles.body}>
        <b>{batchName(p)}</b>
        <span>{p.canUndo === 1 ? 'The title goes back to what it was before. If it has changed since, it’s left alone.' : 'Each title goes back to what it was before. Any title that has changed since is left alone.'}{p.state === 'paused' && p.toDo > 0 ? ' The rest won’t be fixed.' : ''} This takes {titleTime(p.canUndo)}.</span>
        {message && <div style={styles.error} role="alert">{message}</div>}
      </div>
      <div style={{ ...styles.foot, justifyContent: 'flex-end' }}><button style={quietBtn} onClick={onClose}>Cancel</button><button style={{ ...primaryBtn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => void go()}>Undo all</button></div>
    </Dialog>
  )
}

function TitlesLeftCard({ p, onClose }: { p: TitleBatchProgress; onClose: () => void }): React.JSX.Element {
  const [rows, setRows] = useState<TitleBatchLeft[] | null>(null)
  useEffect(() => { void window.flickrAPI.getTitlesLeft(p.batchId).then(setRows).catch(() => setRows([])) }, [p.batchId])
  const reasons = useMemo(() => { const m = new Map<string, TitleBatchLeft[]>(); for (const r of rows ?? []) { const g = m.get(r.why); if (g) g.push(r); else m.set(r.why, [r]) } return [...m] }, [rows])
  const title = rows ? `${titlesWord(rows.length)} to look at` : 'Titles to look at'
  return (
    <Dialog label={title} size="wide" onClose={onClose} cardStyle={{ ...styles.card, maxHeight: '80vh' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={onClose} /></div>
      <div style={{ ...styles.body, overflowY: 'auto' }}>
        {!rows && <span style={styles.hint}>Reading the list…</span>}
        {reasons.map(([why, list]) => <div key={why}><b>{why}</b><ul style={styles.leftList}>{list.map(r => <li key={r.photoId}>{r.title || '(no title)'}</li>)}</ul></div>)}
      </div>
      <div style={{ ...styles.foot, justifyContent: 'flex-end' }}><button style={primaryBtn} onClick={onClose}>Close</button></div>
    </Dialog>
  )
}

function EarlierFixesCard({ rows, onClose, onUndo }: { rows: TitleBatchProgress[]; onClose: () => void; onUndo: (p: TitleBatchProgress) => void }): React.JSX.Element {
  return (
    <Dialog label="Undo earlier title fixes" size="wide" onClose={onClose} cardStyle={{ ...styles.card, maxHeight: '80vh' }}>
      <div style={styles.head}><h2 style={headingDialog}>Undo earlier title fixes</h2><CloseButton onClick={onClose} /></div>
      <div style={{ ...styles.body, overflowY: 'auto' }}>
        <span style={styles.hint}>Each line is a group of titles you fixed together. Undo all puts those titles back as they were, except any that have changed since.</span>
        {rows.map(p => { const l = batchLine(p); return <div key={p.batchId} style={styles.earlier}><span style={{ flex: 1 }}>{new Date(p.created).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} · {batchName(p)} · <b>{l.main}</b>{l.rest}</span><button style={putAsideBtn} aria-label={`Undo all ${titlesWord(p.canUndo)}: ${batchName(p).replace(' → ', ' to ')}, ${new Date(p.created).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}`} onClick={() => onUndo(p)}>Undo all…</button></div> })}
      </div>
      <div style={{ ...styles.foot, justifyContent: 'flex-end' }}><button style={primaryBtn} onClick={onClose}>Close</button></div>
    </Dialog>
  )
}

/** The line in the list: what the last one did, with Undo all, until you close it. While one is going or paused, the button at the top of the window says so. */
export function TitleFixLine(): React.JSX.Element | null {
  const p = useTitleFixes()
  const [card, setCard] = useState<'undo' | 'left' | 'earlier' | 'progress' | null>(null)
  const [undo, setUndo] = useState<TitleBatchProgress | null>(null)
  const [earlier, setEarlier] = useState<TitleBatchProgress[]>([])
  const ended = batchEnded(p) && !p.seen
  const key = p ? `${p.batchId}|${p.state}|${p.seen}` : ''
  useEffect(() => { void window.flickrAPI.getEarlierTitleFixes().then(setEarlier).catch(() => undefined) }, [key])
  const others = earlier.filter(e => !ended || e.batchId !== p?.batchId)
  const idle = !p || ended || p.seen
  const l = p ? batchLine(p) : null
  const look = p ? batchLook(p) : 0
  const cards = <>
    {card === 'undo' && undo && <UndoTitlesCard p={undo} onClose={() => setCard(null)} onStarted={() => setCard('progress')} />}
    {card === 'progress' && <TitleProgressCard onClose={() => setCard(null)} />}
    {card === 'left' && p && <TitlesLeftCard p={p} onClose={() => setCard(null)} />}
    {card === 'earlier' && <EarlierFixesCard rows={others} onClose={() => setCard(null)} onUndo={e => { setUndo(e); setCard('undo') }} />}
  </>
  if (!ended && !(idle && others.length)) return cards
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
      {ended && p && l && <div style={styles.done} role="status">
        <span>{batchName(p)} · <b>{l.main}</b>{l.rest}</span>
        {look > 0 && <button style={styles.link} onClick={() => setCard('left')}>See which</button>}
        {p.canUndo > 0 && <button style={putAsideBtn} onClick={() => { setUndo(p); setCard('undo') }}>Undo all…</button>}
        <button style={putAsideBtn} title={p.canUndo > 0 ? 'You can still undo it later, from Undo earlier title fixes' : undefined} onClick={() => void window.flickrAPI.closeTitleFixes(p.batchId).then(readTitleFixes).catch(() => undefined)}>Close</button>
      </div>}
      {idle && others.length > 0 && <div><button style={styles.link} onClick={() => setCard('earlier')}>Undo earlier title fixes…</button></div>}
      {cards}
    </div>
  )
}

/** The button at the top of the window, on every screen, while titles are being fixed or are paused. onShown: so the top bar can make room for it. */
export default function TitleFixPill({ onShown }: { onShown?: (shown: boolean) => void }): React.JSX.Element | null {
  const p = useTitleFixes()
  const [card, setCard] = useState(false)
  const ended = useFixNews(), text = ended ? batchEndPill(ended) : batchPill(p)
  useEffect(() => { onShown?.(!!text) }, [!!text])
  const news = p?.state === 'running' ? 'Fixing titles' : p?.state === 'undoing' ? 'Putting titles back' : batchEnded(p) && !p.seen ? batchLine(p).main : p && text ? 'Titles paused' : ''
  return (
    <div style={{ minWidth: 0, flexShrink: 1 }}>
      <span aria-live="polite" style={styles.hidden}>{news}</span>
      {text && <button style={styles.pill} aria-haspopup="dialog" aria-label={`${text}. ${ended ? 'Shows what was done' : 'Shows progress'}`} title={`${text}\n${ended ? 'Show what was done' : 'Show progress'}`} onClick={() => setCard(true)}>
        {ended ? <Icon name="check" size={14} /> : <span style={{ ...styles.dot, background: p && GOING.includes(p.state) ? 'var(--ff-blue)' : 'var(--ff-warning)' }} aria-hidden="true" />}<span style={styles.pillText}>{text}</span>
      </button>}
      {card && <TitleProgressCard onClose={() => setCard(false)} />}
    </div>
  )
}

/** "Fix all 860…" beside the count. */
export function FixAllButton({ total, onPress }: { total: number; onPress: () => void }): React.JSX.Element {
  const why = useFixWait()
  return <button style={{ ...quietBtn, border: '1px solid var(--ff-blue)', color: 'var(--ff-blue)', fontWeight: 700, whiteSpace: 'nowrap', opacity: why ? 0.5 : 1 }} disabled={!!why} title={why || `Shows every change first. Takes ${titleTime(Math.min(total, TITLE_BATCH_MAX))}`} onClick={onPress}>Fix {total > TITLE_BATCH_MAX ? `the first ${N(TITLE_BATCH_MAX)}` : total === 1 ? 'it' : `all ${N(total)}`}…</button>
}
/** "Fix it in all 19 titles…" on a row of Misspelled title (#594). named: the row has another misspelling too, so the button says which one it fixes. */
export function FixWordButton({ offer, named, onPress }: { offer: WordOffer; named: boolean; onPress: () => void }): React.JSX.Element {
  const why = useFixWait(), said = saidAs(offer)
  const all = offer.some ? titlesWord(offer.photos) : offer.photos === 2 ? 'both titles' : `all ${titlesWord(offer.photos)}`, name = `Fix ${named ? `“${said.from}”` : 'it'} in ${all}`
  return <button style={{ ...quietBtn, opacity: why ? 0.5 : 1 }} disabled={!!why} title={why || 'You see every title before anything changes'} aria-label={`${name}…: ${said.from} to ${said.to}`} onClick={onPress}>{name}…</button>
}
/** What the button for the ticked rows of Misspelled title fixes: the misspelling they all have, the one in most titles first; or why there isn't one. */
export function sharedWord(rows: readonly { words?: WordOffer[]; otherSlip?: boolean }[]): { offer: WordOffer; named: boolean } | { why: string } {
  const each = rows.map(r => r.words ?? [])
  const shared = (each[0] ?? []).filter(o => each.every(ws => ws.some(w => w.word === o.word && !w.place === !o.place)))
  if (shared.length) return { offer: shared[0], named: rows.some(r => r.otherSlip) }
  return { why: each.every(ws => ws.length) ? 'The selected titles have different misspellings. To fix titles together, select only ones with the same misspelling' : 'These titles can’t be fixed together. Press Edit title… on each one instead' }
}

/** Why no new fix can start now, or ''. */
export function useFixWait(): string {
  const p = useTitleFixes()
  return p && batchPill(p) ? (GOING.includes(p.state) ? 'Other titles are being fixed. Wait for them to finish' : 'Other titles are paused. Press Titles paused at the top of the window first') : ''
}

const styles: Record<string, React.CSSProperties> = {
  card: { padding: 0, display: 'flex', flexDirection: 'column' },
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  lead: { display: 'flex', flexDirection: 'column', gap: 4, padding: '0 24px 12px', fontSize: 13, color: 'var(--ff-text-secondary)', lineHeight: 1.5 },
  body: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', lineHeight: 1.5 },
  lines: { flex: 1, minHeight: 0, overflowY: 'auto', borderTop: '1px solid var(--ff-border)' },
  line: { display: 'grid', gridTemplateColumns: '14px 1fr 1fr', gap: 12, alignItems: 'start', padding: '6px 24px', fontSize: 13, color: 'var(--ff-text)', borderBottom: '1px solid var(--ff-border)', cursor: 'pointer' },
  lineHead: { position: 'sticky', top: 0, zIndex: 'var(--ff-z-sticky)', background: 'var(--ff-surface)', fontSize: 12, fontWeight: 700, color: 'var(--ff-text-secondary)', cursor: 'default' },
  group: { position: 'sticky', top: HEAD, zIndex: 'var(--ff-z-sticky)', display: 'flex', alignItems: 'center', gap: 12, padding: '8px 24px', background: 'var(--ff-warm)', fontSize: 13, color: 'var(--ff-text)' },
  box: { width: 14, height: 14, margin: '2px 0 0', flex: 'none' },
  text: { overflowWrap: 'anywhere', minWidth: 0 },
  more: { padding: '6px 24px 12px 52px' },
  facts: { flex: 1, fontSize: 12, color: 'var(--ff-text-secondary)', lineHeight: 1.5 },
  foot: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' },
  ask: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 24px', fontSize: 13, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', borderTop: '1px solid var(--ff-warning)' },
  hint: { color: 'var(--ff-text-secondary)' },
  link: { ...linkBtn, fontSize: 13 },
  leftList: { margin: '4px 0 0', paddingLeft: 24, maxHeight: 160, overflowY: 'auto', overflowWrap: 'anywhere' },
  warn: { color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '6px 12px' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)', padding: '0 24px 8px' },
  bar: { height: 8, borderRadius: 8, background: 'var(--ff-border)', overflow: 'hidden' },
  fill: { height: '100%', background: 'var(--ff-blue)' },
  earlier: { display: 'flex', alignItems: 'baseline', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--ff-border)' },
  done: { display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', padding: '8px 12px', borderRadius: 8, background: 'var(--ff-success-bg)', color: 'var(--ff-text)', fontSize: 13 },
  hidden: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' },
  pill: { ...pillBtn, borderRadius: 12, padding: '4px 12px', fontSize: 13, maxWidth: 'min(360px, 100%)', minWidth: 0 },
  pillText: { overflow: 'hidden', textOverflow: 'ellipsis' },
  dot: { flex: 'none', width: 8, height: 8, borderRadius: '50%' }
}
