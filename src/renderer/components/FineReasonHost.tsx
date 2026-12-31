import React, { useEffect, useRef, useState } from 'react'
import { onFineAsk, fineLead, fineSaved, fineUndone, shortLabel, OTHER_REASON, type FineAsk } from '../ui/fineReason'
import { fineReasonsFor, ruleById, LATER_REASONS, PAIR_REASON } from '../../shared/cleanupRules'
import { quietBtn } from '../ui/kit'

// The bar that appears at the bottom after "This one is fine": a few quick reasons for that check, an Other box, Skip and Undo. It stays
// about 12 seconds (longer while you hover it, tab into it or type), saves the reason with the decision on this computer, and never blocks anything.
// Undo takes the mark back, since the row has already left the list (UX review 22).

const SHOW_MS = 12000
const SAVED_MS = 3500   // long enough to read what was saved: the tag and the reason

export default function FineReasonHost(): React.JSX.Element | null {
  const [ask, setAsk] = useState<FineAsk | null>(null)
  const [other, setOther] = useState<string | null>(null)   // null: not typing; text: the Other box is open
  const [done, setDone] = useState<string | null>(null)   // what was saved, once it is
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hold = useRef(false)

  const clear = (): void => { if (timer.current) clearTimeout(timer.current); timer.current = null }
  const arm = (ms = SHOW_MS): void => { clear(); timer.current = setTimeout(() => { if (hold.current) arm(4000); else setAsk(null) }, ms) }
  useEffect(() => onFineAsk(a => { setAsk(a); setOther(null); setDone(null); hold.current = false; arm() }), [])
  useEffect(() => clear, [])

  if (!ask) return null
  const rule = ruleById(ask.checkId), count = ask.keys?.length ?? 1
  const save = (reason: string, note?: string): void => {
    void window.flickrAPI.setFineReason({ checkId: ask.checkId, key: ask.key, ...(ask.keys ? { keys: ask.keys } : {}), label: ask.label, reason, note })
    setDone(fineSaved(ask.label, reason, note, count, ask.checkId)); clear(); timer.current = setTimeout(() => setAsk(null), SAVED_MS)
  }
  const undone = fineUndone(ask.label, false, count), undoneSaved = fineUndone(ask.label, true, count)
  const undoLink = ask.undo && done !== undone && done !== undoneSaved ? <button style={styles.skip} onClick={() => { ask.undo?.(); setDone(done && !done.startsWith('Added') ? undoneSaved : undone); clear(); timer.current = setTimeout(() => setAsk(null), SAVED_MS) }}>Undo</button> : null
  // With rows ticked, the tray sits at the bottom of the list: the bar sits just above it instead of over its buttons (#487)
  return (
    <div role="status" style={{ ...styles.bar, bottom: 'calc(22px + var(--ff-tray-lift, 0px))' }} onMouseEnter={() => { hold.current = true }} onMouseLeave={() => { hold.current = false }}
      onFocus={() => { hold.current = true }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold.current = other !== null }}>
      {done ? <><span>{done}</span>{undoLink}</> : (
        <>
          <span style={styles.lead}>{fineLead(ask.label, rule?.name, count, ask.checkId)}</span>
          {other === null ? (
            <>
              {fineReasonsFor(ask.checkId).map(r => {
                // "I use carousell and carousel on purpose": the two tags named, saved as the one reason so the spreadsheet counts them together
                const label = r === PAIR_REASON && ask.pair ? `I use ${ask.pair[0]} and ${ask.pair[1]} on purpose` : r
                // An "I'll … later" reason puts the row in your plan instead of marking it fine, so it comes back to you
                const later = LATER_REASONS.has(r) && ask.later
                return <button key={r} style={styles.chip} title={later ? 'Adds it to your plan instead of marking it fine' : undefined}
                  onClick={() => { if (later) { ask.later?.(); setDone(`Added ${count > 1 ? `${count.toLocaleString()} photos` : `"${shortLabel(ask.label)}"`} to your plan. Find ${count > 1 ? 'them' : 'it'} under Plan, at the top right.`); clear(); timer.current = setTimeout(() => setAsk(null), SAVED_MS) } else save(r) }}>{label}</button>
              })}
              <button style={styles.chip} onClick={() => { setOther(''); hold.current = true }}>Other…</button>
              <button style={styles.skip} onClick={() => { clear(); setAsk(null) }}>No reason</button>
              {undoLink}
            </>
          ) : (
            <>
              <input autoFocus style={styles.input} placeholder="In a few words" value={other} maxLength={200} onChange={e => setOther(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && other.trim()) save(OTHER_REASON, other); if (e.key === 'Escape') { setOther(null); hold.current = false } }} aria-label="Your reason" />
              <button style={styles.chip} disabled={!other.trim()} onClick={() => save(OTHER_REASON, other)}>Save</button>
              <button style={styles.skip} onClick={() => { setOther(null); hold.current = false }}>Back</button>
            </>
          )}
        </>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  bar: { position: 'fixed', left: '50%', bottom: 22, transform: 'translateX(-50%)', zIndex: 'var(--ff-z-toast)', maxWidth: 'min(860px, calc(100vw - 48px))', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '8px 12px', background: 'var(--ff-navy)', color: 'var(--ff-white)', borderRadius: 12, fontSize: 13, boxShadow: '0 10px 30px var(--ff-shadow-strong)' },
  lead: { fontWeight: 700, marginRight: 4 },
  chip: { ...quietBtn, background: 'color-mix(in srgb, var(--ff-white) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--ff-white) 35%, transparent)', color: 'var(--ff-white)', fontSize: 12, padding: '4px 8px' },
  skip: { background: 'none', border: 'none', color: 'var(--ff-glass-soft)', fontSize: 12, textDecoration: 'underline', cursor: 'pointer', marginLeft: 4 },
  input: { width: 300, border: '1px solid color-mix(in srgb, var(--ff-white) 40%, transparent)', borderRadius: 6, padding: '4px 8px', fontSize: 13, background: 'var(--ff-surface)', color: 'var(--ff-text)' }
}
