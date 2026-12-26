import React from 'react'
import Icon from '../ui/Icon'
import { titleChanges, type Piece } from '../../shared/titleDiff'

// "Suggested fix: oltar → altar" (#337): only the words a suggestion changes, with the letters that differ marked, so nobody has to compare two
// long titles letter by letter. Used on the title lists, and in the edit card for a fix that isn't filled in.

function Word({ pieces, marked }: { pieces: Piece[]; marked: React.CSSProperties }): React.JSX.Element {
  if (!pieces.length) return <span style={styles.none}>(nothing)</span>
  return <span style={styles.word}>{pieces.map((p, i) => (p.marked ? <mark key={i} style={marked}>{p.text}</mark> : <React.Fragment key={i}>{p.text}</React.Fragment>))}</span>
}

/** unsure: a fix FlickrFetch isn't sure of, offered in the edit card. */
export default function SuggestedChange({ from, to, unsure }: { from: string; to: string; unsure?: boolean }): React.JSX.Element | null {
  const changes = titleChanges(from, to)
  if (!changes.length) return null
  return (
    <div style={styles.line}>
      <span style={styles.label}>{unsure ? <b>Less certain:</b> : 'Suggested fix:'}</span>
      {changes.map((c, i) => (
        <span key={i} style={styles.pair}><Word pieces={c.from} marked={styles.was} /><Icon name="arrowRight" /><Word pieces={c.to} marked={styles.now} /></span>
      ))}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  line: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 12px', fontSize: 13, color: 'var(--ff-text)' },
  pair: { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, minWidth: 0 },
  word: { fontSize: 14, overflowWrap: 'anywhere' },
  none: { color: 'var(--ff-text-secondary)' },
  label: { minWidth: 96 },
  was: { background: 'var(--ff-warning-bg)', color: 'var(--ff-warning-text)', fontWeight: 700, borderBottom: '2px solid var(--ff-warning)' },
  now: { background: 'var(--ff-success-bg)', color: 'var(--ff-success-ink)', fontWeight: 700, borderBottom: '2px solid var(--ff-success)' }
}
