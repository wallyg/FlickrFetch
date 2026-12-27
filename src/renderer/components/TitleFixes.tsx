import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import Icon from '../ui/Icon'
import EditingSetup from './EditingSetup'
import EditProgress from './EditProgress'
import MarkedTitle, { FixedTitle, RespelledTitle } from './MarkedTitle'
import { doThisBtn, fieldBox, headingDialog, linkBtn, pillBtn, primaryBtn, quietBtn, selectedOn } from '../ui/kit'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { readTitleFixes, useFixBox, useFixNews, useTitleFixes } from '../ui/titleFixes'
import { useTagRun } from '../ui/tagRun'
import { TIDY_KINDS, TIDY_LABEL, type TidyKind } from '../../shared/titleTidy'
import { placesAfter, plainWord, saidAs, wordPlaces } from '../../shared/titleSpelling'
import { changedWords } from '../../shared/titleDiff'
import { fixInWay, batchAt, batchEnded, batchEndPill, batchLine, batchList, batchLook, batchPill, batchName, titlesWord, titleTime, TITLE_BATCH_MAX, GOING, type TitleBatchLeft, type TitleBatchProgress, type TitleLine, type TitlePreview, type TitlePreviewReply } from '../../shared/titleBatch'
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

/** One title of a word fix: as it is, and as it will be with the spelling in the box. to: '' while there's no spelling to show. */
const WordLine = React.memo(function WordLine({ l, skip, word, to, place, dim, put }: { l: TitleLine; skip: boolean; word: string; to: string; place: boolean; dim: boolean; put: (ids: readonly string[], fix: boolean) => void }): React.JSX.Element {
  const whole = place && saidAs({ word, to: to || word, place }).from === word
  const before = !place ? wordPlaces(l.before, word) : whole || !to ? [{ at: 0, end: word.length }] : changedWords(l.before, l.after)
  return (
    <label style={{ ...styles.line, ...(skip ? { opacity: 0.6 } : {}) }}>
      <input type="checkbox" style={styles.box} checked={!skip} aria-label={`Fix ${to ? l.after : l.before}`} onChange={e => put([l.photoId], e.currentTarget.checked)} />
      <span style={styles.text}><MarkedTitle title={l.before} kinds={[]} words={before} /></span>
      <span style={{ ...styles.text, ...(dim ? { opacity: 0.4 } : {}) }}>{skip ? <span style={styles.hint}>Left as it is</span> : !to ? <span style={styles.hint}>Waiting for a spelling</span>
        : <RespelledTitle title={l.after} words={place ? (whole ? [{ at: 0, end: to.length }] : changedWords(l.after, l.before)) : placesAfter(l.before, l.after, word)} />}</span>
    </label>
  )
})

/** The box to type the right spelling in (#755), filled with the one suggested. The main process works every title out again from what's typed; until its answer is on screen, nothing can start. *
 *  hold: the titles are being read again, so nothing is asked about the ones on screen; again: puts the spelling in the box on the titles just read. */
function useSpelling(preview: TitlePreview | null, setPreview: (p: TitlePreview) => void, hold: boolean): { text: string; type: (t: string) => void; typed: boolean; ready: boolean; waiting: boolean; asking: boolean; note: string; noteFor: string; unknown: string; again: (p: TitlePreview) => void } {
  const word = preview?.word, first = useRef<string | null>(null)
  const [text, setText] = useState(''), settled = useDebouncedValue(text, DEBOUNCE.spelling)
  const [said, setSaid] = useState<{ text: string; note: string; stuck?: boolean } | null>(null)   // what the titles on screen were worked out from, and why it can't be used
  const [asking, setAsking] = useState(false)
  const [unknown, setUnknown] = useState(''), lookedUp = useRef(0)   // the spelling typed that nothing knows
  if (word && first.current === null) { first.current = word.to ? word.offered.to : ''; setText(first.current); setSaid({ text: first.current, note: '' }) }
  useEffect(() => {
    if (!preview || !said || asking || hold || settled !== text || text === said.text || said.stuck) return
    setAsking(true)
    void window.flickrAPI.typeSpelling(preview.id, text).then(r => {
      if (!r.ok) { setSaid({ text, note: r.message, ...(r.retype ? {} : { stuck: true }) }); return }
      setPreview(r.preview); setSaid({ text, note: '' })
      // The warning about the last spelling stays until this one has been looked up, so the note doesn't come and go under the box while you type (Clara, 3.43)
      const looked = lookedUp.current = r.preview.id
      if (!r.preview.word?.typed) setUnknown('')
      else void window.flickrAPI.spellingKnown(r.preview.id).then(known => { if (lookedUp.current === looked) setUnknown(known ? '' : text.trim()) }).catch(() => { if (lookedUp.current === looked) setUnknown('') })
    }).catch(() => setSaid({ text, note: 'Couldn’t work out the new titles. Nothing was changed. Close this and try again.', stuck: true })).finally(() => setAsking(false))
  }, [settled, text, said, asking, hold])   // eslint-disable-line react-hooks/exhaustive-deps
  const again = (p: TitlePreview): void => { setPreview(p); if (p.word) setSaid({ text: p.word.to ? p.word.offered.to : '', note: '' }) }
  const waiting = !!said && !said.stuck && said.text !== text
  return { text, type: setText, typed: first.current !== null && text.trim() !== first.current, waiting, asking, ready: !!word?.to && !!said && !waiting && !said.note, note: said?.note ?? '', noteFor: said?.text.trim() ?? '', unknown, again }
}

export function TitleCheckCard({ load, onClose, onStarted, onFine }: { load: () => Promise<TitlePreviewReply>; onClose: () => void; onStarted: () => void; onFine?: (key: string, word: string, photoId: string) => void }): React.JSX.Element {
  const [preview, setPreview] = useState<TitlePreview | null>(null)
  const [message, setMessage] = useState('')
  const [off, setOff] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<TidyKind>>(new Set())
  const [showLeft, setShowLeft] = useState(false)
  const [askClose, setAskClose] = useState(false)
  const listRef = useRef<HTMLDivElement>(null), boxRef = useRef<HTMLInputElement>(null)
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
  // Another long edit in the way (#766): the titles can be checked meanwhile, and Fix turns on by itself when it ends. If it was a fix of titles, some of these may
  // have been fixed by it, so they are read again first; the spelling typed and the boxes unchecked stay
  const fixes = useTitleFixes(), inWay = fixInWay(fixes, useTagRun())
  const [reread, setReread] = useState(false), [gone, setGone] = useState(false)
  const blocker = useRef<{ titles: boolean; same: boolean; over: string } | null>(null)
  const [waited, setWaited] = useState('')   // what finished while the check was open, or ''
  const spelling = useSpelling(preview, setPreview, reread)
  useEffect(() => {
    if (inWay) { blocker.current = { titles: inWay.titles, over: inWay.over, same: inWay.titles && (fixes?.word ? fixes.word.from === word?.offered.from : !word) }; return }
    if (!blocker.current) return
    setWaited(blocker.current.over)
    if (blocker.current.titles) setReread(true)
  }, [inWay?.text, word?.offered.from])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!reread || !preview || spelling.asking) return   // only an answer on its way is waited for: what's typed since is asked about once the titles are read
    let alive = true
    const same = blocker.current?.same ?? false
    void load().then(r => {
      if (!alive) return
      if (r.ok && r.preview.lines.length > 0) spelling.again(r.preview)
      else if (r.ok || same) { setPreview({ ...preview, lines: [], left: [], more: 0 }); setGone(true) }
      else { setPreview({ ...preview, lines: [], left: [], more: 0 }); setMessage(r.message) }
      setReread(false)
    }).catch(() => { if (alive) { setPreview({ ...preview, lines: [], left: [], more: 0 }); setReread(false); setMessage('Couldn’t read the titles again. Nothing was changed. Close this and try again.') } })
    return () => { alive = false }
  }, [reread, !preview, spelling.asking])   // eslint-disable-line react-hooks/exhaustive-deps
  const setup = !!editing && !!keyStatus && (!editing.available || !editing.on)
  const typing = !!word && !setup
  useEffect(() => { if (typing) { boxRef.current?.focus({ preventScroll: true }); boxRef.current?.select() } }, [typing])
  const groups = useMemo(() => (word ? [] : groupLines(lines)), [preview])
  const single = groups.length === 1   // one kind of fix: every title is listed, with no heading and nothing to open (#757)
  const skipped = lines.filter(l => off.has(l.photoId)), on = lines.length - skipped.length   // a title unchecked stays so when the spelling changes, even if it drops out for a while
  const showing = word || single ? lines.length : groups.reduce((n, g) => n + (open.has(g.kind) ? g.lines.length : Math.min(FIRST, g.lines.length)), 0)
  const put = useCallback((ids: readonly string[], fix: boolean): void => setOff(prev => { const next = new Set(prev); for (const id of ids) { if (fix) next.delete(id); else next.add(id) } return next }), [])
  // Going through hundreds of titles is work, and so is a spelling typed: Esc, X and Cancel ask before losing it (Clara, 3.42). Esc with the question up means stay
  const lose = !gone && (off.size > 0 || spelling.typed)
  const close = (): void => { if (askClose) setAskClose(false); else if (lose) setAskClose(true); else onClose() }
  // Folding a long group goes back to its heading, not to whatever moved up into its place
  const fold = (kind: TidyKind): void => {
    setOpen(prev => { const next = new Set(prev); next.delete(kind); return next })
    requestAnimationFrame(() => { const box = listRef.current, head = box?.querySelector<HTMLElement>(`[data-kind="${kind}"]`); if (box && head) box.scrollTop = head.offsetTop - box.offsetTop - HEAD })
  }
  const canStart = on > 0 && !busy && !inWay && !reread && (!word || spelling.ready)
  const start = async (): Promise<void> => {
    if (!preview || !canStart) return
    setBusy(true); setMessage('')
    try {
      const r = await window.flickrAPI.startTitleFixes(preview.id, skipped.map(l => l.photoId), on, word?.to)
      if (!r.ok) { setMessage(r.message); return }
      await readTitleFixes()
      onStarted()
    } catch { setMessage('Couldn’t start. Nothing was changed. Close this and try again.') } finally { setBusy(false) }
  }
  const fine = async (): Promise<void> => {
    if (!preview || !word || busy) return
    setBusy(true); setMessage('')
    try {
      const key = await window.flickrAPI.spellingIsFine(preview.id)
      if (key) onFine?.(key, word.offered.from, lines[0]?.photoId ?? ''); else setMessage('That didn’t work. Nothing was changed. Close this and try again.')
    } catch { setMessage('That didn’t work. Nothing was changed. Close this and try again.') } finally { setBusy(false) }
  }
  const title = setup ? 'Turn on editing' : word ? `Fix “${word.offered.from}”${lines.length ? ` in ${titlesWord(lines.length)}` : ''}` : preview ? `Check the changes: ${titlesWord(lines.length)}` : 'Check the changes'
  const left = preview?.left ?? []
  // One note at most about the spelling: why it can't be used, or a reason to look twice
  const note = !word ? null : spelling.note ? { text: spelling.note, warn: spelling.noteFor !== '' && plainWord(spelling.noteFor) !== plainWord(word.offered.from) } : !word.to ? { text: 'Pick a spelling, or type the right one.', warn: false }
    : spelling.unknown ? { text: `“${spelling.unknown}” isn’t in your titles, your tags or your Mac’s dictionary. Check it before you fix.`, warn: true }
    : word.unsure ? { text: `“${word.offered.from}” and “${word.offered.to}” could be two different names. Read each title, and uncheck any that’s already right.`, warn: true } : null
  const to = !word || spelling.note || !word.to ? '' : word.to
  return (
    <Dialog label={title} width="min(960px, 94vw)" onClose={close} onBackdrop={() => { if (!lose) onClose() }} cardStyle={{ ...styles.card, ...(setup ? {} : { maxHeight: 'min(720px, 88vh)' }) }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      {setup ? <div style={styles.body}><EditingSetup editing={editing} keyStatus={keyStatus} onChanged={refresh} /></div> : <>
        {word && !gone && <div style={styles.spell}>
          <label style={styles.spellLabel}><b>Change it to</b><input ref={boxRef} style={{ ...fieldBox, width: word.place && word.offered.from === word.word ? 400 : 260 }} value={spelling.text} maxLength={200} spellCheck autoComplete="off" onChange={e => spelling.type(e.currentTarget.value)} /></label>
          <span style={{ ...styles.spellLabel, marginLeft: 'auto' }}><span style={styles.hint}>Is “{word.offered.from}” right?</span><button style={quietBtn} disabled={busy} title={`Keeps “${word.offered.from}” in every title and stops listing it`} onClick={() => void fine()}>This spelling is fine</button></span>
          {word.options && <span style={{ ...styles.spellLabel, flexBasis: '100%' }}><span style={styles.hint}>Likely:</span>{word.options.map(o => <button key={o} style={spelling.text === o ? { ...quietBtn, ...selectedOn } : quietBtn} aria-pressed={spelling.text === o} onClick={() => spelling.type(o)}>{o}</button>)}</span>}
          <span role="status" style={{ flexBasis: '100%', ...(note ? {} : { display: 'none' }), ...(note?.warn ? styles.warn : {}) }}>{note?.text}</span>
        </div>}
        {/* What is in the way is said from the start, not when you press Fix. The count moves, so only the first and last words are read out */}
        {lines.length > 0 && (inWay || waited) && <div style={styles.wait}>{inWay ? <span>{inWay.text}{!inWay.paused && <b> You can check the titles below now. The Fix button turns on when it finishes.</b>}</span> : <span>{waited} <b>{reread ? 'Checking these titles again…' : 'You can fix these titles now.'}</b></span>}</div>}
        <span role="status" style={styles.hidden}>{inWay ? (inWay.paused ? inWay.text : 'Another edit is still going. You can check the titles below now.') : waited && !reread && !gone && lines.length > 0 ? `${waited} You can fix these titles now.` : ''}</span>
        <div style={styles.lead}>
          {gone && <span role="status">The fix that just finished took care of these titles. There’s nothing left to fix here.</span>}
          {!preview && !message && <span>Reading the titles…</span>}
          {preview && lines.length > 0 && <span>{single && <b>{TIDY_LABEL[groups[0].kind]}. </b>}{word ? 'Only the marked words change.' : 'Only the marked parts change. The words stay the same.'} Uncheck any title you want to leave alone.{word?.every ? ' Titles in your plan or hidden by your filter are here too.' : ''}</span>}
          {preview && preview.more > 0 && <span>These are the first {N(TITLE_BATCH_MAX)}. Fix these, then press the button again for the other {N(preview.more)}.</span>}
          {preview && lines.length === 0 && !gone && !message && <span>None of these titles can be fixed together{word ? ' this way' : ''}. Fix each one with Edit title….</span>}
          {left.length > 0 && <span>{titlesWord(left.length)} {left.length === 1 ? 'is' : 'are'} left out and won’t be changed. <button style={styles.link} aria-expanded={showLeft} onClick={() => setShowLeft(s => !s)}>{showLeft ? 'Hide them' : 'See why'}</button></span>}
          {showLeft && left.length > 0 && <ul style={styles.leftList}>{left.map(l => <li key={l.photoId}><b>{l.title}</b> · {l.why}</li>)}</ul>}
        </div>
        {lines.length > 0 && <div ref={listRef} style={styles.lines} tabIndex={0} role="group" aria-label="The changes">
          <div style={{ ...styles.line, ...styles.lineHead }}><Mixed on={on === lines.length} some={on > 0} label="Fix every title" onChange={fix => put(lines.map(l => l.photoId), fix)} /><span>On Flickr now</span><span>After</span></div>
          {word && lines.map(l => <WordLine key={l.photoId} l={l} skip={off.has(l.photoId)} word={word.word} to={to} place={!!word.place} dim={spelling.waiting} put={put} />)}
          {groups.map(g => {
            const out = g.lines.filter(l => off.has(l.photoId)).length, all = single || open.has(g.kind)
            return <React.Fragment key={g.kind}>
              {!single && <div data-kind={g.kind} style={styles.group}><Mixed on={out === 0} some={out < g.lines.length} label={`Fix every title under ${TIDY_LABEL[g.kind]}`} onChange={fix => put(g.lines.map(l => l.photoId), fix)} /><b>{TIDY_LABEL[g.kind]}</b><span style={styles.hint}>{out ? `${N(g.lines.length - out)} of ` : ''}{titlesWord(g.lines.length)}</span>{all && g.lines.length > FIRST && <button style={{ ...styles.link, marginLeft: 'auto' }} aria-label={`Show fewer under ${TIDY_LABEL[g.kind]}`} onClick={() => fold(g.kind)}>Show fewer</button>}</div>}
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
          <span style={{ flex: 1 }}>{loseText(spelling.typed, off.size)}</span>
          <button style={quietBtn} autoFocus onClick={() => setAskClose(false)}>Go back</button>
          <button style={quietBtn} onClick={onClose}>Close anyway</button>
        </div>}
        <div style={styles.foot}>
          <span style={styles.facts}>{lines.length > 0 && <>{on > 0 && <b>{showing < lines.length ? `${on === lines.length ? `All ${N(on)}` : N(on)} checked titles will be fixed, not only the ones showing. ` : ''}It takes {titleTime(on)}. </b>}Keep FlickrFetch open; you can go on using it. You can undo it all afterward, but Flickr will still show these photos as recently updated.</>}</span>
          <button style={quietBtn} onClick={close}>{lines.length > 0 ? 'Cancel' : 'Close'}</button>
          {lines.length > 0 && <button style={{ ...primaryBtn, whiteSpace: 'nowrap', opacity: canStart ? 1 : 0.5 }} disabled={!canStart} title={canStart || busy ? undefined : inWay ? (inWay.paused ? inWay.text : `Turns on when the other ${inWay.titles ? 'fix' : 'edit'} finishes`) : on ? 'Pick or type the right spelling first' : 'Check at least one title first.'} onClick={() => void start()}>Fix {titlesWord(on)}</button>}
        </div>
      </>}
    </Dialog>
  )
}
const loseText = (typed: boolean, unchecked: number): string => !typed ? `You unchecked ${titlesWord(unchecked)}. If you close this, you’ll have to uncheck ${unchecked === 1 ? 'it' : 'them'} again next time.`
  : `If you close this, your new spelling${unchecked ? ` and the ${unchecked === 1 ? 'box' : `${N(unchecked)} boxes`} you unchecked` : ''} won’t be kept.`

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
          {p.mayReturn && p.word && <span>“{p.word.to}” may be listed as a misspelling later, because it isn’t in your other titles, your tags or your Mac’s dictionary. <button style={styles.link} onClick={() => void window.flickrAPI.newSpellingIsFine(p.batchId).then(readTitleFixes).catch(() => setMessage('That didn’t work. Try again.'))}>This spelling is fine</button></span>}
          {p.canUndo > 0 && <span style={styles.hint}>You can also undo this later in Health Check: press Recent title fixes… above the “{batchList(p)}” list.</span>}
        </> : <>
          <EditProgress name={batchName(p)} label={title} count={`${N(at)} of ${titlesWord(of)}`} state={going ? `${titleTime(of - at)} left` : ''} at={at} of={of} going={going} waiting={p.waiting} pill={batchPill(p).split(' · ')[0]} stopTitle={stopNote(back)}
            onPause={() => void window.flickrAPI.pauseTitleFixes()} onStop={() => void window.flickrAPI.stopTitleFixes()} onResume={() => void ask(window.flickrAPI.resumeTitleFixes(p.batchId))}>
          {!back && p.left > 0 && <span style={styles.hint}>{N(p.left)} left as {p.left === 1 ? 'it was' : 'they were'} so far.</span>}
          {!back && p.unsure > 0 && <span style={styles.hint}>{N(p.unsure)} to check on Flickr. You’ll see which when this ends.</span>}
          {back && p.kept > 0 && <span style={styles.hint}>{N(p.kept)} left alone so far, because the title changed after it was fixed.</span>}
          {!going && p.message && <span style={styles.warn} role="alert">{p.message}</span>}
          </EditProgress>
        </>}
        {message && <div style={styles.error} role="alert">{message}</div>}
      </div>
      <div style={{ ...styles.foot, justifyContent: 'flex-end' }}>
        {ended ? <>{p.canUndo > 0 && <button style={quietBtn} onClick={() => setOver('undo')}>Undo all…</button>}<button key="close" style={primaryBtn} onClick={onClose}>Close</button></> : going
          ? <button key="close" style={primaryBtn} onClick={onClose}>Close</button>
          : <>{!back && p.canUndo > 0 && <button style={quietBtn} onClick={() => setOver('undo')}>Undo all…</button>}<button style={quietBtn} title={stopNote(back)} onClick={() => void ask(window.flickrAPI.finishTitleFixesHere(p.batchId))}>Finish here</button><button key="close" style={quietBtn} onClick={onClose}>Close</button></>}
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

function RecentFixesCard({ rows, onClose, onUndo, onLook }: { rows: TitleBatchProgress[]; onClose: () => void; onUndo: (p: TitleBatchProgress) => void; onLook: (p: TitleBatchProgress) => void }): React.JSX.Element {
  const when = (p: TitleBatchProgress): string => new Date(p.created).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <Dialog label="Recent title fixes" size="wide" onClose={onClose} cardStyle={{ ...styles.card, maxHeight: '80vh' }}>
      <div style={styles.head}><h2 style={headingDialog}>Recent title fixes</h2><CloseButton onClick={onClose} /></div>
      <div style={{ ...styles.body, overflowY: 'auto' }}>
        <span style={styles.hint}>Each line is a group of titles you fixed together. Undo all puts those titles back as they were, except any that have changed since.</span>
        {rows.map(p => { const l = batchLine(p); return (
          <div key={p.batchId} style={styles.earlier}>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b>{batchName(p)}</b> · {l.main}{l.rest}<br /><span style={styles.hint}>{when(p)}</span></span>
            {batchLook(p) > 0 && <button style={styles.link} aria-label={`See which titles need a look: ${batchName(p).replace(' → ', ' to ')}`} onClick={() => onLook(p)}>See which</button>}
            {p.canUndo > 0 && <button style={quietBtn} aria-label={`Undo all ${titlesWord(p.canUndo)}: ${batchName(p).replace(' → ', ' to ')}, ${when(p)}`} onClick={() => onUndo(p)}>Undo all…</button>}
          </div>) })}
      </div>
      <div style={{ ...styles.foot, justifyContent: 'flex-end' }}><button style={primaryBtn} onClick={onClose}>Close</button></div>
    </Dialog>
  )
}

/** "Recent title fixes…" above the list: every group fixed together, newest first, each with what wasn't fixed and Undo all. One line in place of the green line
 *  and the link that sat under it (3.43). While one is going or paused, the button at the top of the window says so. */
export function RecentFixes(): React.JSX.Element | null {
  const p = useTitleFixes()
  const [card, setCard] = useState<'undo' | 'left' | 'list' | 'progress' | null>(null)
  const [one, setOne] = useState<TitleBatchProgress | null>(null)
  const [earlier, setEarlier] = useState<TitleBatchProgress[]>([])
  const key = p ? `${p.batchId}|${p.state}|${p.seen}` : ''
  useEffect(() => { void window.flickrAPI.getEarlierTitleFixes().then(setEarlier).catch(() => undefined) }, [key])
  // The last one is listed even when it has nothing to undo, until this list has been looked at, so what it couldn't fix is never lost
  const rows = batchEnded(p) && !p.seen && !earlier.some(e => e.batchId === p.batchId) ? [p, ...earlier] : earlier
  const closeList = (): void => { setCard(null); if (batchEnded(p) && !p.seen) void window.flickrAPI.closeTitleFixes(p.batchId).then(readTitleFixes).catch(() => undefined) }
  return (
    <>
      {rows.length > 0 && <button style={{ ...styles.link, whiteSpace: 'nowrap' }} aria-haspopup="dialog" data-focus-home="" onClick={() => setCard('list')}>Recent title fixes…</button>}
      {card === 'list' && <RecentFixesCard rows={rows} onClose={closeList} onUndo={e => { setOne(e); setCard('undo') }} onLook={e => { setOne(e); setCard('left') }} />}
      {card === 'undo' && one && <UndoTitlesCard p={one} onClose={() => setCard('list')} onStarted={() => setCard('progress')} />}
      {card === 'left' && one && <TitlesLeftCard p={one} onClose={() => setCard('list')} />}
      {card === 'progress' && <TitleProgressCard onClose={() => setCard(null)} />}
    </>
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
  return <button style={{ ...doThisBtn, whiteSpace: 'nowrap' }} title={`Shows every change first. Takes ${titleTime(Math.min(total, TITLE_BATCH_MAX))}`} onClick={onPress}>Fix {total > TITLE_BATCH_MAX ? `the first ${N(TITLE_BATCH_MAX)}` : total === 1 ? 'it' : `all ${N(total)}`}…</button>
}
/** "Fix it in all 19 titles…" on a row of Misspelled title (#594): the row's blue button, and never off while another fix is going (#766). named: the row has another misspelling too, so the button says which one it fixes. */
export function FixWordButton({ offer, named, onPress }: { offer: WordOffer; named: boolean; onPress: () => void }): React.JSX.Element {
  const said = saidAs(offer)
  const all = offer.some ? titlesWord(offer.photos) : offer.photos === 2 ? 'both titles' : `all ${titlesWord(offer.photos)}`, name = `Fix ${named ? `“${said.from}”` : 'it'} in ${all}`
  return <button style={doThisBtn} title="You see every title before anything changes" aria-label={`${name}…: ${said.from}${offer.options ? '' : ` to ${said.to}`}`} onClick={onPress}>{name}…</button>
}
/** What the button for the ticked rows of Misspelled title fixes: the misspelling they all have, the one in most titles first; or why there isn't one. */
export function sharedWord(rows: readonly { words?: WordOffer[]; otherSlip?: boolean }[]): { offer: WordOffer; named: boolean } | { why: string } {
  const each = rows.map(r => r.words ?? [])
  const shared = (each[0] ?? []).filter(o => each.every(ws => ws.some(w => w.word === o.word && !w.place === !o.place)))
  if (shared.length) return { offer: shared[0], named: rows.some(r => r.otherSlip) }
  return { why: each.every(ws => ws.length) ? 'These titles have different misspellings, so they can’t be fixed together. Select only ones with the same misspelling.' : 'These titles can’t be fixed together. Press Edit title… on each one instead.' }
}

const styles: Record<string, React.CSSProperties> = {
  card: { padding: 0, display: 'flex', flexDirection: 'column' },
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  lead: { display: 'flex', flexDirection: 'column', gap: 4, padding: '0 24px 12px', fontSize: 13, color: 'var(--ff-text-secondary)', lineHeight: 1.5 },
  spell: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', padding: '0 24px 12px', fontSize: 13, color: 'var(--ff-text)' },
  wait: { margin: '0 24px 12px', padding: '8px 12px', borderRadius: 6, fontSize: 13, lineHeight: 1.5, color: 'var(--ff-text)', background: 'var(--ff-info-bg)', border: '1px solid var(--ff-info-line)' },
  spellLabel: { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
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
  earlier: { display: 'flex', alignItems: 'baseline', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--ff-border)' },
  hidden: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' },
  pill: { ...pillBtn, borderRadius: 12, padding: '4px 12px', fontSize: 13, maxWidth: 'min(360px, 100%)', minWidth: 0 },
  pillText: { overflow: 'hidden', textOverflow: 'ellipsis' },
  dot: { flex: 'none', width: 8, height: 8, borderRadius: '50%' }
}
