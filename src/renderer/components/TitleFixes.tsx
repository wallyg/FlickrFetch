import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import EditingSetup from './EditingSetup'
import LeftPhotosButton from './LeftPhotosButton'
import { openHistory } from '../ui/historyBus'
import MarkedTitle, { FixedTitle, RespelledTitle } from './MarkedTitle'
import { doThisBtn, fieldBox, headingDialog, linkBtn, primaryBtn, quietBtn, selectedOn } from '../ui/kit'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { readTitleFixes } from '../ui/titleFixes'
import { readEditLine, useEditLine } from '../ui/editLine'
import { aheadLine } from '../../shared/editLine'
import EditFacts, { editDetails } from './EditFacts'
import { TIDY_KINDS, TIDY_LABEL, type TidyKind } from '../../shared/titleTidy'
import { placesAfter, plainWord, saidAs, wordPlaces } from '../../shared/titleSpelling'
import { changedWords } from '../../shared/titleDiff'
import { titlesWord, titleTime, QUICK, TITLE_BATCH_MAX, type TitleBatchLeft, type TitleBatchProgress, type TitleLine, type TitlePreview, type TitlePreviewReply } from '../../shared/titleBatch'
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

export function Mixed({ on, some, label, onChange }: { on: boolean; some: boolean; label: string; onChange: (on: boolean) => void }): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !on }, [on, some])
  return <input ref={ref} type="checkbox" style={styles.box} checked={on} aria-label={label} onChange={e => onChange(e.currentTarget.checked)} />
}

/** The box for every line, on its own line above the headings: beside "On Flickr now" it looked like part of the heading (3.45 UAT). Not for one line. */
export function SelectAll({ on, some, words, onChange }: { on: boolean; some: boolean; words: string; onChange: (on: boolean) => void }): React.JSX.Element {
  return <label style={styles.all}><Mixed on={on} some={some} label={`Select all ${words}`} onChange={onChange} />Select all {words}</label>
}
/** A key held down presses a button again and again. Go back returns the keyboard to Fix while Enter may still be down, and that must not start the edit (Vera, 3.45). */
export const onceOnly = (e: React.KeyboardEvent): void => { if (e.repeat && e.key === 'Enter') e.preventDefault() }
/** The question before closing a check that would lose something. Go back puts the keyboard back where it was, not at the top (Tess, 3.45). */
export function useAskClose(): [boolean, (ask: boolean) => void] {
  const [ask, setAsk] = useState(false), from = useRef<HTMLElement | null>(null)
  return [ask, next => {
    if (next) from.current = document.activeElement as HTMLElement | null
    else requestAnimationFrame(() => { if (from.current?.isConnected) from.current.focus({ preventScroll: true }) })
    setAsk(next)
  }]
}

/** Under a title that an edit ahead in the queue changes first: it's shown as that edit will leave it. */
const Ahead = (): React.JSX.Element => <span style={{ ...styles.hint, display: 'block' }}>after the edit ahead</span>

/** One title of a word fix: as it is, and as it will be with the spelling in the box. to: '' while there's no spelling to show. */
const WordLine = React.memo(function WordLine({ l, skip, word, to, place, dim, put }: { l: TitleLine; skip: boolean; word: string; to: string; place: boolean; dim: boolean; put: (ids: readonly string[], fix: boolean) => void }): React.JSX.Element {
  const whole = place && saidAs({ word, to: to || word, place }).from === word
  const before = !place ? wordPlaces(l.before, word) : whole || !to ? [{ at: 0, end: word.length }] : changedWords(l.before, l.after)
  return (
    <label style={{ ...styles.line, ...(skip ? { opacity: 0.6 } : {}) }}>
      <input type="checkbox" style={styles.box} checked={!skip} aria-label={`Fix ${to ? l.after : l.before}`} onChange={e => put([l.photoId], e.currentTarget.checked)} />
      <span style={styles.text}><MarkedTitle title={l.before} kinds={[]} words={before} />{l.ahead && <Ahead />}</span>
      <span style={{ ...styles.text, ...(dim ? { opacity: 0.4 } : {}) }}>{skip ? <span style={styles.hint}>Left as it is</span> : !to ? <span style={styles.hint}>Waiting for a spelling</span>
        : <RespelledTitle title={l.after} words={place ? (whole ? [{ at: 0, end: to.length }] : changedWords(l.after, l.before)) : placesAfter(l.before, l.after, word)} />}</span>
    </label>
  )
})

/** The box to type the right spelling in (#755), filled with the one suggested. The main process works every title out again from what's typed; until its answer is on screen, nothing can start. */
function useSpelling(preview: TitlePreview | null, setPreview: (p: TitlePreview) => void): { text: string; type: (t: string) => void; typed: boolean; ready: boolean; waiting: boolean; asking: boolean; note: string; noteFor: string; unknown: string } {
  const word = preview?.word, first = useRef<string | null>(null)
  const [text, setText] = useState(''), settled = useDebouncedValue(text, DEBOUNCE.spelling)
  const [said, setSaid] = useState<{ text: string; note: string; stuck?: boolean } | null>(null)   // what the titles on screen were worked out from, and why it can't be used
  const [asking, setAsking] = useState(false)
  const [unknown, setUnknown] = useState(''), lookedUp = useRef(0)   // the spelling typed that nothing knows
  if (word && first.current === null) { first.current = word.to ? word.offered.to : ''; setText(first.current); setSaid({ text: first.current, note: '' }) }
  useEffect(() => {
    if (!preview || !said || asking || settled !== text || text === said.text || said.stuck) return
    setAsking(true)
    void window.flickrAPI.typeSpelling(preview.id, text).then(r => {
      if (!r.ok) { setSaid({ text, note: r.message, ...(r.retype ? {} : { stuck: true }) }); return }
      setPreview(r.preview); setSaid({ text, note: '' })
      // The warning about the last spelling stays until this one has been looked up, so the note doesn't come and go under the box while you type (Clara, 3.43)
      const looked = lookedUp.current = r.preview.id
      if (!r.preview.word?.typed) setUnknown('')
      else void window.flickrAPI.spellingKnown(r.preview.id).then(known => { if (lookedUp.current === looked) setUnknown(known ? '' : text.trim()) }).catch(() => { if (lookedUp.current === looked) setUnknown('') })
    }).catch(() => setSaid({ text, note: 'Couldn’t work out the new titles. Nothing was changed. Close this and try again.', stuck: true })).finally(() => setAsking(false))
  }, [settled, text, said, asking])   // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = !!said && !said.stuck && said.text !== text
  return { text, type: setText, typed: first.current !== null && text.trim() !== first.current, waiting, asking, ready: !!word?.to && !!said && !waiting && !said.note, note: said?.note ?? '', noteFor: said?.text.trim() ?? '', unknown }
}

export function TitleCheckCard({ load, onClose, onStarted, onFine }: { load: () => Promise<TitlePreviewReply>; onClose: () => void; onStarted: () => void; onFine?: (key: string, word: string, photoId: string) => void }): React.JSX.Element {
  const [preview, setPreview] = useState<TitlePreview | null>(null)
  const [message, setMessage] = useState('')
  const [off, setOff] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<TidyKind>>(new Set())
  const [showLeft, setShowLeft] = useState(false)
  const [askClose, setAskClose] = useAskClose()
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
  // Other edits going or waiting (#765): this one waits its turn, and its titles are shown as the fixes ahead will leave them
  const behind = aheadLine(useEditLine())
  const spelling = useSpelling(preview, setPreview)
  const setup = !!editing && !!keyStatus && (!editing.available || !editing.on)
  const typing = !!word && !setup
  useEffect(() => { if (typing) { boxRef.current?.focus({ preventScroll: true }); boxRef.current?.select() } }, [typing])
  const groups = useMemo(() => (word ? [] : groupLines(lines)), [preview])
  const single = groups.length === 1   // one kind of fix: every title is listed, with no heading and nothing to open (#757)
  const skipped = lines.filter(l => off.has(l.photoId)), on = lines.length - skipped.length   // a title unchecked stays so when the spelling changes, even if it drops out for a while
  const showing = word || single ? lines.length : groups.reduce((n, g) => n + (open.has(g.kind) ? g.lines.length : Math.min(FIRST, g.lines.length)), 0)
  const put = useCallback((ids: readonly string[], fix: boolean): void => setOff(prev => { const next = new Set(prev); for (const id of ids) { if (fix) next.delete(id); else next.add(id) } return next }), [])
  // Going through hundreds of titles is work, and so is a spelling typed: Esc, X and Cancel ask before losing it (Clara, 3.42). Esc with the question up means stay
  const lose = off.size > 0 || spelling.typed
  const close = (): void => { if (askClose) setAskClose(false); else if (lose) setAskClose(true); else onClose() }
  // Folding a long group goes back to its heading, not to whatever moved up into its place
  const fold = (kind: TidyKind): void => {
    setOpen(prev => { const next = new Set(prev); next.delete(kind); return next })
    requestAnimationFrame(() => { const box = listRef.current, head = box?.querySelector<HTMLElement>(`[data-kind="${kind}"]`); if (box && head) box.scrollTop = head.offsetTop - box.offsetTop - HEAD })
  }
  const canStart = on > 0 && !busy && (!word || spelling.ready)
  const start = async (): Promise<void> => {
    if (!preview || !canStart) return
    setBusy(true); setMessage('')
    try {
      const r = await window.flickrAPI.startTitleFixes(preview.id, skipped.map(l => l.photoId), on, word?.to)
      if (!r.ok) { setMessage(r.message); return }
      await Promise.all([readTitleFixes(), readEditLine()])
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
  const title = setup ? 'Turn on editing' : word ? `Fix “${word.offered.from}”${on ? ` in ${titlesWord(on)}` : ''}` : on ? `Check the changes: ${titlesWord(on)}` : 'Check the changes'
  const left = preview?.left ?? []
  const quick = titleTime(on) === QUICK
  // One note at most about the spelling: why it can't be used, or a reason to look twice
  const note: { text: string; warn: boolean; uncheck?: true } | null = !word ? null : spelling.note ? { text: spelling.note, warn: spelling.noteFor !== '' && plainWord(spelling.noteFor) !== plainWord(word.offered.from) } : !word.to ? { text: 'Pick a spelling, or type the right one.', warn: false }
    : spelling.unknown ? { text: `“${spelling.unknown}” isn’t in your titles, your tags or your Mac’s dictionary. Check it before you fix.`, warn: true }
    : word.unsure ? { text: `“${word.offered.from}” and “${word.offered.to}” could be two different names. Read each title, and uncheck any that’s already right.`, warn: true, uncheck: true } : null
  const to = !word || spelling.note || !word.to ? '' : word.to
  return (
    <Dialog label={title} width="min(960px, 94vw)" onClose={close} onBackdrop={() => { if (!lose) onClose() }} cardStyle={{ ...styles.card, ...(setup ? {} : { maxHeight: 'min(720px, 88vh)' }) }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      {setup ? <div style={styles.body}><EditingSetup editing={editing} keyStatus={keyStatus} onChanged={refresh} /></div> : <>
        {word && <div style={styles.spell}>
          <label style={styles.spellLabel}><b>Change it to</b><input ref={boxRef} style={{ ...fieldBox, width: word.place && word.offered.from === word.word ? 400 : 260 }} value={spelling.text} maxLength={200} spellCheck autoComplete="off" onChange={e => spelling.type(e.currentTarget.value)} /></label>
          <span style={{ ...styles.spellLabel, marginLeft: 'auto' }}><span style={styles.hint}>Is “{word.offered.from}” right?</span><button style={quietBtn} disabled={busy} title={`Keeps “${word.offered.from}” in every title and stops listing it`} onClick={() => void fine()}>This spelling is fine</button></span>
          {word.options && <span style={{ ...styles.spellLabel, flexBasis: '100%' }}><span style={styles.hint}>Likely:</span>{word.options.map(o => <button key={o} style={spelling.text === o ? { ...quietBtn, ...selectedOn } : quietBtn} aria-pressed={spelling.text === o} onClick={() => spelling.type(o)}>{o}</button>)}</span>}
          <span role="status" style={{ flexBasis: '100%', ...(note ? {} : { display: 'none' }), ...(note?.warn ? styles.warn : {}) }}>{note?.text}</span>
        </div>}
        <div style={styles.lead}>
          {!preview && !message && <span>Reading the titles…</span>}
          {preview && lines.length > 0 && <span>{single && <b>{TIDY_LABEL[groups[0].kind]}. </b>}{lines.length === 1 ? 'Only the marked part changes.' : word ? 'Only the marked words change.' : 'Only the marked parts change.'}{lines.length > 1 && !note?.uncheck && ' Uncheck any title to leave it alone.'}</span>}
          {preview && preview.more > 0 && <span>These are the first {N(TITLE_BATCH_MAX)}. Fix these, then press the button again for the other {N(preview.more)}.</span>}
          {preview && lines.length === 0 && !message && <span>None of these titles can be fixed together{word ? ' this way' : ''}. Fix each one with Edit title….</span>}
          {!!preview?.queued && <span>{titlesWord(preview.queued)} {preview.queued === 1 ? 'is' : 'are'} already in the queue.</span>}
          {left.length > 0 && <span>{titlesWord(left.length)} {left.length === 1 ? 'is' : 'are'} left out. <button style={styles.link} aria-expanded={showLeft} onClick={() => setShowLeft(s => !s)}>{showLeft ? 'Hide them' : 'See why'}</button></span>}
          {showLeft && left.length > 0 && <ul style={styles.leftList}>{left.map(l => <li key={l.photoId}><b>{l.title}</b> · {l.why}</li>)}</ul>}
        </div>
        {lines.length > 1 && <SelectAll on={on === lines.length} some={on > 0} words={titlesWord(lines.length)} onChange={fix => put(lines.map(l => l.photoId), fix)} />}
        {lines.length > 0 && <div ref={listRef} style={styles.lines} tabIndex={0} role="group" aria-label="The changes">
          <div style={{ ...styles.line, ...styles.lineHead }}><span /><span>On Flickr now</span><span>After</span></div>
          {word && lines.map(l => <WordLine key={l.photoId} l={l} skip={off.has(l.photoId)} word={word.word} to={to} place={!!word.place} dim={spelling.waiting} put={put} />)}
          {groups.map(g => {
            const out = g.lines.filter(l => off.has(l.photoId)).length, all = single || open.has(g.kind)
            return <React.Fragment key={g.kind}>
              {!single && <div data-kind={g.kind} style={styles.group}><Mixed on={out === 0} some={out < g.lines.length} label={`Fix every title under ${TIDY_LABEL[g.kind]}`} onChange={fix => put(g.lines.map(l => l.photoId), fix)} /><b>{TIDY_LABEL[g.kind]}</b><span style={styles.hint}>{out ? `${N(g.lines.length - out)} of ` : ''}{titlesWord(g.lines.length)}</span>{all && g.lines.length > FIRST && <button style={{ ...styles.link, marginLeft: 'auto' }} aria-label={`Show fewer under ${TIDY_LABEL[g.kind]}`} onClick={() => fold(g.kind)}>Show fewer</button>}</div>}
              {(all ? g.lines : g.lines.slice(0, FIRST)).map(l => {
                const skip = off.has(l.photoId)
                return <label key={l.photoId} style={{ ...styles.line, ...(skip ? { opacity: 0.6 } : {}) }}>
                  <input type="checkbox" style={styles.box} checked={!skip} aria-label={`Fix ${l.after}`} onChange={e => put([l.photoId], e.currentTarget.checked)} />
                  <span style={styles.text}><MarkedTitle title={l.before} kinds={l.kinds} />{l.ahead && <Ahead />}</span>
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
          <div style={styles.facts}>{lines.length > 0 && on > 0 && <EditFacts behind={behind} time={quick ? '' : titleTime(on)} details={[editDetails(on === 1), word?.every && 'Titles in your plan or hidden by your filter are included.']}
            lead={showing < lines.length && `${on === lines.length ? `All ${N(on)}` : N(on)} checked titles will be fixed, not only the ones showing.`} />}</div>
          <button style={quietBtn} onClick={close}>{lines.length > 0 ? 'Cancel' : 'Close'}</button>
          {lines.length > 0 && <button style={{ ...primaryBtn, whiteSpace: 'nowrap', opacity: canStart ? 1 : 0.5 }} disabled={!canStart} title={canStart || busy ? undefined : on ? 'Pick or type the right spelling first' : 'Check at least one title first.'} onKeyDown={onceOnly} onClick={() => void start()}>{on ? `Fix ${titlesWord(on)}` : 'Fix titles'}</button>}
        </div>
      </>}
    </Dialog>
  )
}
const loseText = (typed: boolean, unchecked: number): string => !typed ? `You unchecked ${titlesWord(unchecked)}. If you close this, you’ll have to uncheck ${unchecked === 1 ? 'it' : 'them'} again next time.`
  : `If you close this, your new spelling${unchecked ? ` and the ${unchecked === 1 ? 'box' : `${N(unchecked)} boxes`} you unchecked` : ''} won’t be kept.`

export function TitlesLeftCard({ p, onClose }: { p: TitleBatchProgress; onClose: () => void }): React.JSX.Element {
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
      <div style={{ ...styles.foot, justifyContent: 'space-between' }}>{rows && rows.length > 0 ? <LeftPhotosButton kind="titles" id={p.batchId} count={rows.length} /> : <span />}<button style={primaryBtn} onClick={onClose}>Close</button></div>
    </Dialog>
  )
}

/** "Recent changes…" above the lists of titles and tags: opens History, where every change is, with Undo (#783). Shown once there is something in it. */
export function RecentChanges(): React.JSX.Element | null {
  const line = useEditLine(), [any, setAny] = useState(false)
  useEffect(() => { void window.flickrAPI.anyChanges().then(setAny).catch(() => undefined) }, [line.now?.id, line.finished.length])
  return any ? <button style={{ ...styles.link, whiteSpace: 'nowrap' }} aria-haspopup="dialog" data-focus-home="" onClick={openHistory}>Recent changes…</button> : null
}

/** "Fix all 860…" beside the count. */
export function FixAllButton({ total, queued = 0, onPress }: { total: number; queued?: number; onPress: () => void }): React.JSX.Element {   // queued: how many are in the queue already
  if (queued >= total) return <button style={{ ...doThisBtn, whiteSpace: 'nowrap', opacity: 0.5 }} disabled title="These titles are in the queue already">Fix all…</button>
  if (queued) return <button style={{ ...doThisBtn, whiteSpace: 'nowrap' }} title={`Shows every change first. ${N(queued)} more ${queued === 1 ? 'is' : 'are'} in the queue already`} onClick={onPress}>Fix {total - queued > TITLE_BATCH_MAX ? `the next ${N(TITLE_BATCH_MAX)}` : `the other ${N(total - queued)}`}…</button>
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

/** The check box's looks, shared with the check of several tags (#330). */
export const styles: Record<string, React.CSSProperties> = {
  card: { padding: 0, display: 'flex', flexDirection: 'column' },
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  lead: { display: 'flex', flexDirection: 'column', gap: 4, padding: '0 24px 12px', fontSize: 13, color: 'var(--ff-text-secondary)', lineHeight: 1.5 },
  spell: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', padding: '0 24px 12px', fontSize: 13, color: 'var(--ff-text)' },
  spellLabel: { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  body: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', lineHeight: 1.5 },
  lines: { flex: 1, minHeight: 0, overflowY: 'auto', borderTop: '1px solid var(--ff-border)' },
  line: { display: 'grid', gridTemplateColumns: '14px 1fr 1fr', gap: 12, alignItems: 'start', padding: '6px 24px', fontSize: 13, color: 'var(--ff-text)', borderBottom: '1px solid var(--ff-border)', cursor: 'pointer' },
  lineHead: { position: 'sticky', top: 0, zIndex: 'var(--ff-z-sticky)', background: 'var(--ff-surface)', fontSize: 12, fontWeight: 700, color: 'var(--ff-text-secondary)', cursor: 'default' },
  group: { position: 'sticky', top: HEAD, zIndex: 'var(--ff-z-sticky)', display: 'flex', alignItems: 'center', gap: 12, padding: '8px 24px', background: 'var(--ff-warm)', fontSize: 13, color: 'var(--ff-text)' },
  all: { display: 'flex', alignItems: 'center', gap: 12, alignSelf: 'flex-start', padding: '0 24px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer' },
  box: { width: 14, height: 14, margin: '2px 0 0', flex: 'none' },
  text: { overflowWrap: 'anywhere', minWidth: 0 },
  more: { padding: '6px 24px 12px 52px' },
  facts: { flex: 1 },
  foot: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' },
  ask: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 24px', fontSize: 13, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', borderTop: '1px solid var(--ff-warning)' },
  hint: { color: 'var(--ff-text-secondary)' },
  link: { ...linkBtn, fontSize: 13 },
  leftList: { margin: '4px 0 0', paddingLeft: 24, maxHeight: 160, overflowY: 'auto', overflowWrap: 'anywhere' },
  warn: { color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '6px 12px' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)', padding: '0 24px 8px' },
  earlier: { display: 'flex', alignItems: 'baseline', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--ff-border)' }
}
