import React from 'react'
import { primaryBtn, quietBtn } from '../ui/kit'

// How far an edit of many photos is, the same for titles and for tags (#758, 3.43): what it is, the count, the bar, Pause and Stop under the bar they
// control, and that it can be closed. Pause turns into Resume in the same spot, so the next press is where the last one was and keyboard focus stays on it.
// Close is at the bottom of the box these are in, and is its main button while the edit goes on.

export interface EditProgressProps {
  name?: string            // what is being changed; left out when the box's own heading says it
  label: string            // what a screen reader calls the bar
  count: string            // "12 of 47 titles"
  state?: string           // after the count: "about 3 minutes left", "paused"
  at: number; of: number
  children?: React.ReactNode   // anything it has to say so far, under the bar
  going: boolean
  onPause?: () => void     // left out while it can't be paused
  onResume?: () => void    // left out when there is nothing to resume
  onStop?: () => void
  stopTitle?: string
  busy?: boolean
  pill: string             // what the button at the top of the window says now
  waiting?: boolean        // for Flickr's hourly limit
  held?: string            // paused: what to press, in place of "Nothing more happens until you press Resume."
  more?: string            // and anything else worth knowing then
}
export default function EditProgress(p: EditProgressProps): React.JSX.Element {
  const part = p.of ? Math.min(1, p.at / p.of) : 0
  return (
    <>
      {p.name && <b style={styles.name}>{p.name}</b>}
      <span><b>{p.count}</b>{p.state && <span style={styles.hint}> · {p.state}</span>}</span>
      <div style={styles.bar} role="progressbar" aria-label={p.label} aria-valuemin={0} aria-valuemax={p.of} aria-valuenow={p.at}><i style={{ ...styles.fill, width: `${part * 100}%` }} /></div>
      {p.children}
      {(p.onPause || p.onResume || p.onStop) && <div style={styles.row}>
        {p.going ? p.onPause && <button key="pause-resume" style={quietBtn} onClick={p.onPause}>Pause</button>
          : p.onResume && <button key="pause-resume" style={{ ...primaryBtn, opacity: p.busy ? 0.5 : 1 }} disabled={p.busy} onClick={p.onResume}>Resume</button>}
        {p.going && p.onStop && <button key="stop" style={quietBtn} title={p.stopTitle} onClick={p.onStop}>Stop</button>}
      </div>}
      <div style={styles.stay} role="status">{p.going
        ? <>{p.waiting && 'Waiting for Flickr’s hourly limit. It starts again by itself. '}<b>You can close this. It keeps going.</b> To see it again, press {p.pill} at the top of the window.</>
        : <><b>{p.held ?? 'Nothing more happens until you press Resume.'}</b>{p.more && ` ${p.more}`} To come back here, press {p.pill} at the top of the window.</>}</div>
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  name: { fontSize: 14, color: 'var(--ff-text)', overflowWrap: 'anywhere' },
  hint: { color: 'var(--ff-text-secondary)' },
  bar: { height: 8, borderRadius: 4, background: 'var(--ff-border)', overflow: 'hidden', flex: 'none' },
  fill: { display: 'block', height: '100%', background: 'var(--ff-blue)', transition: 'width 0.3s' },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  stay: { fontSize: 14, lineHeight: 1.5, color: 'var(--ff-text)' }
}
