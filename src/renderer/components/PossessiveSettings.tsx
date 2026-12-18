import React, { useEffect, useState } from 'react'
import { DEFAULT_VENUE_WORDS, VENUE_SHARE_DEFAULT } from '../../shared/possessive'
import { fieldBox, fieldCompact } from '../ui/kit'

// One-word tags ending in 's (#498) in Tune checks: a tag like Joe's is left alone as the name of a place when enough of its photos also carry
// one of these words. Both the words and the share can be changed; each is saved when you finish typing. Its own box, not the generic words one.
export default function PossessiveSettings(): React.JSX.Element {
  const [share, setShare] = useState(String(VENUE_SHARE_DEFAULT))
  const [words, setWords] = useState(DEFAULT_VENUE_WORDS.join('\n'))
  useEffect(() => {
    void window.flickrAPI.getSettings().then(s => {
      if (typeof s.possessiveVenueShare === 'number') setShare(String(s.possessiveVenueShare))
      if (Array.isArray(s.possessiveVenueWords) && s.possessiveVenueWords.length) setWords(s.possessiveVenueWords.join('\n'))
    })
  }, [])
  const saveShare = (text: string): void => {
    const n = Math.min(90, Math.max(10, Math.round(Number(text))))
    const value = Number.isFinite(n) && text.trim() !== '' ? n : VENUE_SHARE_DEFAULT
    setShare(String(value))
    void window.flickrAPI.setSettings({ possessiveVenueShare: value })
  }
  const saveWords = (text: string): void => {
    const list = text.split(/[\n,]+/).map(w => w.trim()).filter(Boolean)
    void window.flickrAPI.setSettings({ possessiveVenueWords: list.length ? list : undefined })
  }
  return (
    <div style={{ marginTop: 8 }}>
      <label style={styles.row}>
        A tag names a place when at least
        <input type="number" style={{ ...fieldCompact, width: 56 }} min={10} max={90} value={share} onChange={e => setShare(e.target.value)} onBlur={e => saveShare(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        % of its photos also have one of these tags
        <span style={styles.small}>(10 to 90; standard {VENUE_SHARE_DEFAULT})</span>
      </label>
      <div style={styles.small}>Words for places, one per line. For example, if your photos tagged Joe's are also tagged pizzeria, Joe's counts as a place and this check leaves it alone.</div>
      <textarea style={{ ...fieldBox, width: '100%', marginTop: 4, boxSizing: 'border-box' }} rows={5} value={words} spellCheck={false} aria-label="Words for places" onChange={e => setWords(e.target.value)} onBlur={e => saveWords(e.target.value)} />
      <button style={styles.reset} onClick={() => { const d = DEFAULT_VENUE_WORDS.join('\n'); setWords(d); setShare(String(VENUE_SHARE_DEFAULT)); void window.flickrAPI.setSettings({ possessiveVenueWords: undefined, possessiveVenueShare: undefined }) }}>Reset to the standard list</button>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  row: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 13 },
  small: { fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 4 },
  reset: { marginTop: 4, background: 'none', border: 'none', padding: 0, fontSize: 12, color: 'var(--ff-text-secondary)', textDecoration: 'underline', cursor: 'pointer' }
}
