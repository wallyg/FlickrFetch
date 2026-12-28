import React, { useEffect, useMemo, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import EditingSetup from './EditingSetup'
import EditFacts, { editDetails } from './EditFacts'
import { onceOnly, SelectAll, styles as check, useAskClose } from './TitleFixes'
import { NewTag } from './MarkedTitle'
import { fieldBox, headingDialog, primaryBtn, quietBtn } from '../ui/kit'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { readEditLine, useEditLine } from '../ui/editLine'
import { aheadLine } from '../../shared/editLine'
import { editMinutes, photosWord, timeWord } from '../../shared/tagEdit'
import { groupPhotos, tagsWord, type GroupCategory, type GroupCheck, type GroupLine, type GroupPick } from '../../shared/tagGroup'
import type { EditingStatus, KeyStatus } from '../../shared/types'

// Fix several tags of one list at once (#330, 3.45): the check before it, from the approved mock-up (docs/mockups/batch-tag-fixes-3.45.html). It works as the
// check of many titles does. Fix names the check, the tags to leave out and what was on the screen; the main process has the rest.

/** The box under a line where another spelling can be typed. The main process says whether it can be used; until it has, nothing can start. */
function OtherSpelling({ checkId, line, onLine, onWait }: { checkId: number; line: GroupLine; onLine: (l: GroupLine) => void; onWait: (waits: boolean) => void }): React.JSX.Element {
  const [text, setText] = useState(line.add), settled = useDebouncedValue(text, DEBOUNCE.spelling)
  const [said, setSaid] = useState({ text: line.add, note: '' })
  const box = useRef<HTMLInputElement>(null), waits = text !== said.text || said.note !== ''
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.select() }, [])
  useEffect(() => onWait(waits), [waits])   // eslint-disable-line react-hooks/exhaustive-deps
  // Closed before the last letters were looked at: they still count, and nothing starts until the answer is in. One that can't be used is let go
  const last = useRef({ text, said: said.text })
  last.current = { text, said: said.text }
  useEffect(() => () => {
    const { text: t, said: s } = last.current
    if (t === s) { onWait(false); return }
    void window.flickrAPI.typeInTagGroup(checkId, line.tag, t).then(r => { if (r.ok) onLine(r.line) }).catch(() => undefined).finally(() => onWait(false))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (settled !== text || text === said.text) return
    let alive = true
    void window.flickrAPI.typeInTagGroup(checkId, line.tag, text).then(r => { if (r.ok) onLine(r.line); if (!alive) return; if (r.ok) setSaid({ text, note: '' }); else setSaid({ text, note: r.message }) })
      .catch(() => { if (alive) setSaid({ text, note: 'Couldn’t check this spelling. Nothing was changed. Close this and try again.' }) })
    return () => { alive = false }
  }, [settled, text, said.text])   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div style={styles.other}>
      <label style={check.spellLabel}>Tag to add<input ref={box} style={{ ...fieldBox, width: 260 }} value={text} maxLength={200} spellCheck={false} autoComplete="off" onChange={e => setText(e.currentTarget.value)} /></label>
      <span role="status" style={said.note ? check.warn : check.hint}>{said.note || (text === said.text && line.add !== line.offered ? 'Your spelling' : '')}</span>
    </div>
  )
}

export default function TagGroupCard({ category, picks, onClose, onStarted }: { category: GroupCategory; picks: GroupPick[]; onClose: () => void; onStarted: () => void }): React.JSX.Element {
  const [preview, setPreview] = useState<GroupCheck | null>(null)
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const [off, setOff] = useState<Set<string>>(new Set()), [start0, setStart0] = useState<Set<string>>(new Set())   // start0: what was unchecked when it opened
  const [showLeft, setShowLeft] = useState(false), [askClose, setAskClose] = useAskClose()
  const [other, setOther] = useState(''), [waits, setWaits] = useState(false)   // the tag whose other spelling is being typed
  const [editing, setEditing] = useState<EditingStatus | null>(null), [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const refresh = async (): Promise<void> => { const [e, k] = await Promise.all([window.flickrAPI.getEditingStatus(), window.flickrAPI.getKeyStatus()]); setEditing(e); setKeyStatus(k) }
  useEffect(() => {
    let alive = true
    void refresh().catch(() => undefined)
    void window.flickrAPI.checkTagGroup(category, picks).then(r => {
      if (!alive) return
      if (!r.ok) { setMessage(r.message); return }
      // Which accents a name has is a guess, so nothing on that list is fixed until you say so (Vera, rule 34)
      const none = new Set(category === 'noaccent' ? r.check.lines.map(l => l.tag) : [])
      setOff(none); setStart0(none); setPreview(r.check)
    }).catch(() => { if (alive) setMessage('Couldn’t read the tags. Nothing was changed. Close this and try again.') })
    return () => { alive = false }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const behind = aheadLine(useEditLine())
  const lines = preview?.lines ?? [], left = preview?.left ?? []
  const on = useMemo(() => lines.filter(l => !off.has(l.tag)), [preview, off]), photos = useMemo(() => groupPhotos(on), [on])
  const setup = !!editing && !!keyStatus && (!editing.available || !editing.on)
  const put = (tags: readonly string[], fix: boolean): void => setOff(prev => { const next = new Set(prev); for (const t of tags) { if (fix) next.delete(t); else next.add(t) } return next })
  const typed = lines.some(l => l.add !== l.offered) || waits, lose = typed || off.size !== start0.size || [...off].some(t => !start0.has(t))
  const close = (): void => { if (askClose) setAskClose(false); else if (lose) setAskClose(true); else onClose() }
  // Closing the spelling box goes back to the button that opened it (Clara, 3.45). Esc closes it first, then the check
  const doneTyping = (): void => { const t = other; setOther(''); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-change="${CSS.escape(t)}"]`)?.focus({ preventScroll: true })) }
  const canStart = on.length > 0 && !busy && !waits
  const start = async (): Promise<void> => {
    if (!preview || !canStart) return
    setBusy(true); setMessage('')
    try {
      const r = await window.flickrAPI.startTagGroup(preview.id, lines.filter(l => off.has(l.tag)).map(l => l.tag), on.length, photos, on.map(l => l.add))
      if (!r.ok) { setMessage(r.message); return }
      await readEditLine()
      onStarted()
    } catch { setMessage('Couldn’t start. Nothing was changed. Close this and try again.') } finally { setBusy(false) }
  }
  const title = setup ? 'Turn on editing' : on.length ? `Check the changes: ${tagsWord(on.length)} on ${photosWord(photos)}` : 'Check the changes'
  const minutes = editMinutes(photos, true)
  return (
    <Dialog label={title} width="min(960px, 94vw)" onClose={() => { if (other && !askClose) doneTyping(); else close() }} onBackdrop={() => { if (!lose) onClose() }} cardStyle={{ ...check.card, ...(setup ? {} : { maxHeight: 'min(720px, 88vh)' }) }}>
      <div style={check.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      {setup ? <div style={check.body}><EditingSetup editing={editing} keyStatus={keyStatus} onChanged={refresh} /></div> : <>
        <div style={check.lead}>
          {!preview && !message && <span>Reading the tags…</span>}
          {lines.length > 0 && <span>{category === 'noaccent' ? 'Each fix keeps your tag and adds the accented one beside it. The accents are a guess, so check only the ones that are right.' : 'Each fix adds the tag in green and keeps yours.'}{category === 'noaccent' ? '' : lines.length > 1 ? ' Uncheck any to leave it alone.' : ''}</span>}
          {preview && lines.length === 0 && <span>{picks.length === 1 ? 'This tag can’t be fixed here.' : 'None of these tags can be fixed together.'}</span>}
          {left.length > 0 && <span>{lines.length === 0 ? '' : `${left.length.toLocaleString('en-US')} of the ${picks.length.toLocaleString('en-US')} you checked ${left.length === 1 ? 'is' : 'are'} left out. `}<button style={check.link} aria-expanded={showLeft} onClick={() => setShowLeft(s => !s)}>{showLeft ? 'Hide' : 'See why'}</button></span>}
          {showLeft && left.length > 0 && <ul style={check.leftList}>{left.map(l => <li key={l.tag}><b>{l.name}</b> · {l.why}</li>)}</ul>}
        </div>
        {lines.length > 1 && <SelectAll on={on.length === lines.length} some={on.length > 0} words={tagsWord(lines.length)} onChange={fix => { put(lines.map(l => l.tag), fix); if (!fix) setOther('') }} />}
        {lines.length > 0 && <div ref={list} style={check.lines} tabIndex={0} role="group" aria-label="The changes">
          <div style={{ ...styles.line, ...check.lineHead }}><span /><span>On Flickr now</span><span>After</span><span style={styles.right}>Photos</span><span /></div>
          {lines.map(l => {
            const skip = off.has(l.tag), open = other === l.tag && !skip, guess = skip && category === 'noaccent', dim = skip && !guess ? { opacity: 0.6 } : {}   // a guess has to be seen before its box is checked (Tess, 3.45)
            return <React.Fragment key={l.tag}>
              <div style={{ ...styles.line, ...(open ? { borderBottom: 'none' } : {}) }}>
                <input id={`fix-${l.tag}`} type="checkbox" style={check.box} checked={!skip} aria-label={`Fix ${l.keep}: add ${l.add}`} onChange={e => { put([l.tag], e.currentTarget.checked); if (open) setOther('') }} />
                <label htmlFor={`fix-${l.tag}`} style={{ ...check.text, cursor: 'pointer', ...dim }}>{l.keep}</label>
                <span style={{ ...check.text, ...dim }}>{guess ? <span style={check.hint}>{l.keep} + {l.add}</span> : skip ? <span style={check.hint}>Left as it is</span> : <>{l.keep} + <NewTag tag={l.add} /></>}</span>
                <span style={styles.right}>{l.on.length.toLocaleString('en-US')}</span>
                <span style={styles.right}>{!skip && <button style={check.link} data-change={l.tag} aria-expanded={open} aria-label={open ? `Done with the tag added beside ${l.keep}` : `Change the tag added beside ${l.keep}`} onClick={() => (open ? doneTyping() : setOther(l.tag))}>{open ? 'Done' : 'Change…'}</button>}</span>
              </div>
              {open && preview && <OtherSpelling checkId={preview.id} line={l} onWait={setWaits} onLine={next => setPreview(p => (p ? { ...p, lines: p.lines.map(x => (x.tag === next.tag ? next : x)) } : p))} />}
            </React.Fragment>
          })}
        </div>}
        {message && <div style={check.error} role="alert">{message}</div>}
        {askClose && <div style={check.ask} role="alert">
          <span style={{ flex: 1 }}>If you close this, the {typed ? 'boxes and spellings' : 'boxes'} you changed won’t be kept.</span>
          <button style={quietBtn} autoFocus onClick={() => setAskClose(false)}>Go back</button>
          <button style={quietBtn} onClick={onClose}>Close anyway</button>
        </div>}
        <div style={check.foot}>
          <div style={check.facts}>{on.length > 0 && <EditFacts behind={behind} time={photos > 30 ? `about ${timeWord(minutes)}` : ''} details={[editDetails(photos === 1)]} />}</div>
          <button style={quietBtn} onClick={close}>{lines.length > 0 ? 'Cancel' : 'Close'}</button>
          {lines.length > 0 && <button style={{ ...primaryBtn, whiteSpace: 'nowrap', opacity: canStart ? 1 : 0.5 }} disabled={!canStart} title={canStart || busy ? undefined : waits ? 'Finish the spelling you’re typing first' : 'Check at least one tag first'} onKeyDown={onceOnly} onClick={() => void start()}>{on.length ? `Fix ${tagsWord(on.length)}` : 'Fix tags'}</button>}
        </div>
      </>}
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  line: { ...check.line, gridTemplateColumns: '14px 1fr 1.4fr 56px 72px', cursor: 'default' },
  other: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', padding: '4px 24px 8px 52px', fontSize: 13, color: 'var(--ff-text)', borderBottom: '1px solid var(--ff-border)' },
  right: { textAlign: 'right' }
}
