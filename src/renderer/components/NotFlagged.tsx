import React from 'react'
import { NOT_FLAGGED, NOT_FLAGGED_NOTE } from '../../shared/planLine'

// Something in your plan that its check no longer flags, though nothing about it was fixed (a setting, a rule or a neighbor changed). It is kept, and
// labeled, so it is clear why it is still there; Remove from plan is on the row.

export function NotFlaggedPill(): React.JSX.Element {
  return <span style={styles.pill} title={NOT_FLAGGED_NOTE}>{NOT_FLAGGED}</span>
}

/** The label with the sentence that explains it, for a row in an In plan list. */
export default function NotFlagged(): React.JSX.Element {
  return <div style={styles.line}><NotFlaggedPill /><span>{NOT_FLAGGED_NOTE}</span></div>
}

const styles: Record<string, React.CSSProperties> = {
  pill: { fontSize: 11, borderRadius: 8, padding: '0px 8px', background: 'var(--ff-warning-bg)', color: 'var(--ff-warning-text)', whiteSpace: 'nowrap' },
  line: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', marginTop: 4, fontSize: 13, color: 'var(--ff-text-secondary)' }
}
