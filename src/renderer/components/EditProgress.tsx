import React, { useId } from 'react'
import { primaryBtn, quietBtn } from '../ui/kit'

// How far an edit of many photos is, the same for titles and for tags (#758, 3.43): what it is and the count on one line, the bar, and the two buttons under
// the bar they control. Between two edits in the queue there's nothing to count, so only the buttons and the last line show (#765, 3.44). Pause turns into
// Resume in the same spot, and Stop stays where it was, so the next press is where the last one was and keyboard focus stays on it. One short line at the
// end says what to expect, or what Resume and Stop do (owner, 3.44: "a bit much to digest").

export interface EditProgressProps {
  name?: string            // what is being changed
  label: string            // what a screen reader calls the bar
  count?: string           // "12 of 47 titles"; left out while nothing is halfway
  state?: string           // after the count: "about 3 minutes left"
  at?: number; of?: number
  children?: React.ReactNode   // what has to be known before pressing one of the buttons, above them
  going: boolean
  ending?: 'pause' | 'stop'    // pressed, and the photo in hand is being finished: both buttons rest
  onPause?: () => void     // left out while it can't be paused
  onResume?: () => void    // left out when there is nothing to resume
  onStop?: () => void
  stopLabel?: string
  stopTitle?: string
  busy?: boolean
  waiting?: boolean        // for Flickr's hourly limit
  held?: string            // paused: what the buttons do, or '' when the lines above say it
}
export default function EditProgress(p: EditProgressProps): React.JSX.Element {
  const at = p.at ?? 0, of = p.of ?? 0, part = of ? Math.min(1, at / of) : 0, says = useId()
  const rest = !!p.ending || !!p.busy, off = rest ? { opacity: 0.5, cursor: 'default' } : {}
  // Resting buttons aren't turned off, since that would drop the keyboard's place: they just do nothing
  const press = (go?: () => void) => (): void => { if (!rest) go?.() }
  const line = p.ending ? 'Finishing the photo it’s on.' : p.going ? (p.waiting ? 'Waiting for Flickr’s hourly limit. You can close this. It starts again by itself.' : `You can close this. ${p.count === undefined ? 'It starts by itself.' : 'It keeps going.'}`) : p.held ?? ''
  return (
    <>
      {(p.name || p.count !== undefined) && <span style={styles.name}>{p.name && <b>{p.name}</b>}{p.count !== undefined && <span style={styles.hint}>{p.name && ' · '}{p.count}{p.state && ` · ${p.state}`}</span>}</span>}
      {p.count !== undefined && <div style={styles.bar} role="progressbar" aria-label={p.label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={at} aria-valuetext={p.count}><i style={{ ...styles.fill, width: `${part * 100}%` }} /></div>}
      {p.children}
      {(p.onPause || p.onResume || p.onStop) && <div style={styles.row}>
        {p.going ? p.onPause && <button key="pause-resume" style={{ ...quietBtn, ...off }} aria-disabled={rest || undefined} onClick={press(p.onPause)}>{p.ending === 'pause' ? 'Pausing…' : 'Pause'}</button>
          : p.onResume && <button key="pause-resume" style={{ ...primaryBtn, ...off }} aria-disabled={rest || undefined} aria-describedby={line ? says : undefined} onClick={press(p.onResume)}>Resume</button>}
        {p.onStop && <button key="stop" style={{ ...quietBtn, ...off }} title={p.stopTitle} aria-disabled={rest || undefined} aria-describedby={!p.going && line ? says : undefined} onClick={press(p.onStop)}>{p.ending === 'stop' ? 'Stopping…' : p.stopLabel ?? 'Stop'}</button>}
      </div>}
      {line && <div id={says} style={styles.stay} role="status">{line}</div>}
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  name: { fontSize: 14, color: 'var(--ff-text)', overflowWrap: 'anywhere' },
  hint: { color: 'var(--ff-text-secondary)' },
  bar: { height: 8, borderRadius: 4, background: 'var(--ff-border)', overflow: 'hidden', flex: 'none' },
  fill: { display: 'block', height: '100%', background: 'var(--ff-blue)', transition: 'width 0.3s' },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  stay: { fontSize: 13, lineHeight: 1.5, color: 'var(--ff-text)' }
}
