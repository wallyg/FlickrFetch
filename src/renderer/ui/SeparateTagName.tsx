import React from 'react'
import { separateNote, separateParts } from '../../shared/separateTag'

/** A tag's name with any character Flickr keeps apart marked, and a "Separate tag" label (#617, the owner's pick: underline plus label). */
export default function SeparateTagName({ tag, label = true }: { tag: string; label?: boolean }): React.JSX.Element {
  const note = separateNote(tag)
  if (!note) return <>{tag}</>
  const parts = separateParts(tag)
  return (
    <span data-tip={note} aria-label={`${tag}, separate tag. ${note}`}>
      <span aria-hidden="true">{parts.map((p, i) => (i % 2 === 1 ? <b key={i} style={styles.mark}>{p}</b> : p))}</span>
      {label && <span aria-hidden="true" style={styles.label}>Separate tag</span>}
    </span>
  )
}

const styles: Record<string, React.CSSProperties> = {
  // The same mark as the Lookalike characters list (3.36, 3.37): bold, with a dotted underline, so color is never the only cue
  mark: { background: 'var(--ff-warning-bg)', borderRadius: 4, padding: '0 2px', fontWeight: 700, textDecoration: 'underline dotted', textUnderlineOffset: 3 },
  label: { display: 'inline-block', marginLeft: 6, padding: '0 6px', borderRadius: 8, fontSize: 11, fontWeight: 400, lineHeight: '16px', color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', verticalAlign: 'baseline', whiteSpace: 'nowrap' }
}
