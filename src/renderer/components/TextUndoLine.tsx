import React, { useState } from 'react'
import Icon from '../ui/Icon'
import { putAsideBtn } from '../ui/kit'
import { markOf, undoTextEdit, useTextNews } from '../ui/textBus'

// "Saved to Flickr · Undo" beside a photo whose title or description was changed here (#337), and what an Undo has to say when it could not put
// everything back. Nothing is drawn for a photo with nothing to say.

export default function TextUndoLine({ photoId, label = 'Saved to Flickr', detail }: { photoId: string; label?: string; detail?: string }): React.JSX.Element | null {
  useTextNews()
  const [busy, setBusy] = useState(false)
  const mark = markOf(photoId)
  if (!mark) return null
  const undo = async (editId: number): Promise<void> => { setBusy(true); await undoTextEdit(photoId, editId); setBusy(false) }
  return (
    <div style={styles.wrap}>
      {mark.editId !== null && (
        <div style={detail ? styles.oneLine : styles.line} role="status">
          {mark.sure ? <span style={styles.ok}><Icon name="check" /> {label}</span> : <span style={styles.unsure}>May not be saved</span>}
          {detail && <span style={styles.detail}>{detail}</span>}
          {!mark.group && <button style={putAsideBtn} disabled={busy} onClick={() => void undo(mark.editId as number)}>{busy ? 'Undoing…' : 'Undo'}</button>}
        </div>
      )}
      {mark.note && <div style={styles.note} role="status">{mark.note}</div>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 },
  line: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 },
  oneLine: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 },   // a long title is cut short, so Saved, the title and Undo stay on one line
  ok: { fontSize: 13, fontWeight: 700, color: 'var(--ff-success-ink)', whiteSpace: 'nowrap' },
  unsure: { fontSize: 13, fontWeight: 700, color: 'var(--ff-warning-text)' },
  detail: { fontSize: 12, color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
  note: { fontSize: 12, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '6px 12px' }
}
