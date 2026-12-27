import React, { useEffect, useRef } from 'react'
import Icon from '../ui/Icon'
import { quietBtn } from '../ui/kit'

// Previous, "3 of 349" and Next at the top of an edit card opened from a list (#744, 3.43): the top moves you, the bottom decides about this photo.
// Command-[ and Command-] do the same from inside a text box, where the plain arrow keys move the cursor.

export default function CardWalk({ count, first, last, disabled, waiting, onMove }: {
  count: string
  first: boolean        // this is the first photo in the list
  last: boolean
  disabled?: boolean    // a save is on its way
  waiting?: boolean     // the card is asking something: the keys wait for the answer
  onMove: (by: 1 | -1) => void
}): React.JSX.Element {
  const move = (by: 1 | -1): void => { if (!disabled && !(by < 0 ? first : last)) onMove(by) }
  const latest = useRef(move)
  latest.current = move
  const held = useRef(waiting)
  held.current = waiting
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.key !== '[' && e.key !== ']')) return
      e.preventDefault()
      if (!e.repeat && !held.current) latest.current(e.key === '[' ? -1 : 1)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
  const button = (by: 1 | -1, off: boolean, why: string): React.JSX.Element => (
    <button style={{ ...quietBtn, ...styles.button, ...(off || disabled ? { opacity: 0.5 } : {}) }} disabled={off || disabled} aria-label={by < 0 ? 'Previous photo' : 'Next photo'}
      title={off ? why : by < 0 ? 'Previous photo (⌘[)' : 'Next photo (⌘])'} onClick={() => move(by)}>
      {by < 0 ? <><Icon name="chevronLeft" size={12} />Previous</> : <>Next<Icon name="chevronRight" size={12} /></>}
    </button>
  )
  return (
    <div style={styles.wrap}>
      {button(-1, first, 'This is the first photo in the list')}
      <span style={styles.count}>{count}</span>
      {button(1, last, 'This is the last photo in the list')}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 },
  button: { display: 'inline-flex', alignItems: 'center', gap: 4 },
  count: { fontSize: 12, color: 'var(--ff-text-secondary)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }
}
