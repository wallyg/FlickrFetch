import React, { useEffect, useState } from 'react'
import { tidyKindsOn, TIDY_DEFAULT, TIDY_KINDS, TIDY_LABEL, type TidyKind } from '../../shared/titleTidy'

// Spacing and punctuation in title in Tune checks (#372, 3.42): which slips to look for. Saved at once; the list and its count follow when Settings closes.
const words = (k: TidyKind): string => TIDY_LABEL[k] + (k === 'accent' ? ' (a letter and its accent saved separately; the title looks the same)' : '')

export default function TidyKindSettings(): React.JSX.Element {
  const [on, setOn] = useState<TidyKind[]>([...TIDY_DEFAULT])
  useEffect(() => { void window.flickrAPI.getSettings().then(s => setOn(s.titleTidy?.kinds === undefined && s.cleanupRules?.['photos:titleCurly'] === 'off' ? TIDY_DEFAULT.filter(k => k !== 'curly') : tidyKindsOn(s.titleTidy?.kinds))) }, [])
  const set = (k: TidyKind, yes: boolean): void => {
    const next = TIDY_KINDS.filter(x => (x === k ? yes : on.includes(x)))
    setOn(next)
    void window.flickrAPI.setSettings({ titleTidy: { kinds: next } })
  }
  return (
    <fieldset style={styles.box}>
      <legend style={styles.legend}>Look for</legend>
      {TIDY_KINDS.map(k => (
        <label key={k} style={styles.line}><input type="checkbox" checked={on.includes(k)} onChange={e => set(k, e.target.checked)} />{words(k)}</label>
      ))}
      {on.length === 0 && <span style={styles.small}>Nothing is checked, so this list stays empty.</span>}
    </fieldset>
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { border: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 },
  legend: { fontSize: 13, fontWeight: 700, padding: 0, marginBottom: 4 },
  line: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 },
  small: { fontSize: 12, color: 'var(--ff-text-secondary)' }
}
