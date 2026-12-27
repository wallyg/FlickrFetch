import React, { useEffect, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import EditTagCard from './EditTagCard'
import { headingDialog, primaryBtn, quietBtn } from '../ui/kit'
import { photosWord, longRunNotice, isVeryLongRun, HELD_BY_PAUSED, type HeldBy } from '../../shared/tagEdit'

// Put both on every photo (owner, 3.39 UAT: "what if i want to have all photos do both ways?"). Two ways of writing one name are two Flickr tags, so
// a search for either way misses the photos with the other. This puts both on every photo that has either: two ordinary whole-tag edits, each keeping
// its own tag and adding the other, in the tag-edit queue with Undo. Counts come from the library list, as the Edit tag preview's do.

/** A side this big is said in its own line, above the long-run notice: adding a rare form to thousands of photos is seldom what's meant (Clara). */
export const BIG_SIDE = 200
/** The two edits: [from, to] each keeps its own tag and adds the other. Tags go as a list, never as typed text, so a name with a comma stays one tag. */
export const bothEdits = (a: string, b: string): [string[], string[]][] => [[[a], [a, b]], [[b], [b, a]]]

export default function PutBothCard({ a, b, onClose }: { a: string; b: string; onClose: (started: boolean) => void }): React.JSX.Element {
  const [counts, setCounts] = useState<[number, number] | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [queued, setQueued] = useState(false)
  const [noUndo, setNoUndo] = useState('')   // Flickr's page was opened for one of the two, and no update has settled it yet (Vera, 3.40 N1)
  const [held, setHeld] = useState<HeldBy | null>(null)   // waiting behind a paused edit, or titles being fixed: it won't start by itself (code review)
  const [running, setRunning] = useState(false)
  useEffect(() => {
    let alive = true
    void Promise.all(bothEdits(a, b).map(([from, to]) => window.flickrAPI.previewTagEdit(from, to)))
      .then(([x, y]) => { if (alive) { setCounts([x.willChange, y.willChange]); setNoUndo(x.noUndo ?? y.noUndo ?? '') } })
      .catch(() => { if (alive) setMessage('Couldn’t count the photos. Close this and try again.') })
    return () => { alive = false }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const total = counts ? counts[0] + counts[1] : 0
  const notice = counts ? longRunNotice(total, !!noUndo, true) : null
  const start = async (): Promise<void> => {
    if (!counts || busy) return
    setBusy(true); setMessage('')
    try {
      let started = false
      let firstAdded = ''   // the tag the first edit adds, to name it if the second can't start (Paige)
      for (const [i, [from, to]] of bothEdits(a, b).entries()) {
        if (counts[i] === 0) continue   // every photo with this tag already has the other one
        const r = await window.flickrAPI.startTagEdit(from, to, undefined, undefined, undefined, true)
        if (!r.ok) { setMessage(firstAdded ? `Adding “${firstAdded}” started, but adding “${to[1]}” couldn’t: ${r.message} When the first edit finishes, press Put both on every photo… again.` : r.message); return }
        if (r.runId !== undefined) started = true
        if (r.queued !== undefined && r.heldBy) setHeld(r.heldBy)
        firstAdded = to[1]
      }
      if (started) setRunning(true); else setQueued(true)
    } catch {
      setMessage('Couldn’t start. Nothing was changed. Check your internet connection, then try again.')
    } finally { setBusy(false) }
  }
  if (running) return <EditTagCard activity onClose={() => onClose(true)} />
  const title = 'Put both tags on every photo'
  const can = !!counts && total > 0 && !busy
  return (
    <Dialog label={title} size="medium" onClose={() => onClose(queued)} cardStyle={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={() => onClose(queued)} /></div>
      <div style={styles.body}>
        {queued
          ? <span style={styles.ok} role="status">Added to the queue. {held === 'titles' ? 'They start by themselves when the title fixes finish, or when you pause them.' : held ? HELD_BY_PAUSED.replace('It starts', 'They start') : 'The edits start by themselves when the tag edits ahead of them finish.'} You can close this.</span>
          : <>
            <span style={styles.hint}>A search for one way misses the photos tagged the other way. This puts both tags on every photo that has either one.</span>
            {!counts && !message && <span style={styles.hint}>Counting photos…</span>}
            {counts && <ul style={styles.list}>
              <li>{counts[0] === 0 ? `Every photo with “${a}” already has “${b}”.` : `Adds “${b}” to ${photosWord(counts[0])} that ${counts[0] === 1 ? 'has' : 'have'} “${a}” but not “${b}”.`}</li>
              <li>{counts[1] === 0 ? `Every photo with “${b}” already has “${a}”.` : `Adds “${a}” to ${photosWord(counts[1])} that ${counts[1] === 1 ? 'has' : 'have'} “${b}” but not “${a}”.`}</li>
            </ul>}
            {counts && total === 0 && <span style={styles.ok} role="status">Every photo already has both tags. There’s nothing to do.</span>}
            {counts && counts.map((n, i) => n >= BIG_SIDE && <span key={i} style={styles.warn}>{`This adds “${i === 0 ? b : a}” to ${photosWord(n)}. That’s a lot of photos, so check that it’s what you want.`}</span>)}   {/* the big side said plainly (Clara) */}
            <span style={styles.hint}>Every other tag stays.{counts && counts[0] > 0 && counts[1] > 0 ? ` This makes two edits: “${b}” is added first, then “${a}”.${noUndo ? '' : ` Afterward, the Undo this edit… button takes off only the “${a}” it added. The “${b}” it added stays.`}` : ''}</span>   {/* Undo reaches the newest edit only (Clara, Paige) */}
            {noUndo && total > 0 && <span style={styles.warn}>{noUndo.replace('undo this edit', 'undo these edits')}</span>}
            {notice && <span style={styles.hint}>{notice}</span>}
            {message && <div style={styles.error} role="alert">{message}</div>}
          </>}
      </div>
      <div style={styles.foot}>
        {queued
          ? <button style={primaryBtn} onClick={() => onClose(true)}>Close</button>
          : <><button style={quietBtn} onClick={() => onClose(false)}>Cancel</button>
            <button style={{ ...primaryBtn, opacity: can ? 1 : 0.5 }} disabled={!can} onClick={() => void start()}>{`Put both on ${photosWord(total)}${isVeryLongRun(total, true) ? ' anyway' : ''}`}</button></>}
      </div>
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  body: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)' },
  list: { margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 4 },
  foot: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' },
  hint: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  ok: { fontSize: 13, fontWeight: 700, color: 'var(--ff-navy)' },
  warn: { fontSize: 13, fontWeight: 700, color: 'var(--ff-text)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' }
}
