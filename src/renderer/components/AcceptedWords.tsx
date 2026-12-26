import React, { useEffect, useState } from 'react'
import { fieldCompact, putAsideBtn } from '../ui/kit'
import { countOf } from '../../shared/counts'
import type { AcceptedWord } from '../../shared/types'

// Misspelled title in Tune checks (#515, 3.42): every spelling you said is right, with Remove beside each, so a wrong press can always be taken back.
// Newest first. Removing one lists its titles again.

const FILTER_FROM = 20   // a filter box once there are more than this
const saidOf = (w: AcceptedWord): string => (w.kind === 'place' ? ' (a place)' : w.kind === 'twice' ? ' (typed twice in a row)' : '')

export default function AcceptedWords(): React.JSX.Element {
  const [words, setWords] = useState<AcceptedWord[] | null>(null)
  const [find, setFind] = useState('')
  const [note, setNote] = useState('')
  const load = (): void => { void window.flickrAPI.getAcceptedWords().then(setWords).catch(() => setWords([])) }
  useEffect(load, [])
  const remove = async (w: AcceptedWord): Promise<void> => {
    try {
      const back = await window.flickrAPI.forgetAcceptedWord(w.key)
      setNote(`“${w.word}” removed. ${back === 0 ? 'No titles came back to the list.' : `${countOf(back, 'photo')} ${back === 1 ? 'is' : 'are'} back on Misspelled title.`}`)
      load()
    } catch { setNote(`Couldn't remove “${w.word}”. Try again.`) }
  }
  const want = find.trim().toLowerCase()
  const shown = (words ?? []).filter(w => !want || w.word.toLowerCase().includes(want))
  return (
    <div style={{ marginTop: 8 }}>
      <div style={styles.head}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>Spellings you said are fine{words?.length ? ` (${words.length.toLocaleString('en-US')})` : ''}</span>
        {(words?.length ?? 0) > FILTER_FROM && <input type="search" style={{ ...fieldCompact, width: 160 }} placeholder="Find a word" aria-label="Find a spelling you said is fine" value={find} onChange={e => setFind(e.target.value)} />}
      </div>
      {words === null ? <div style={styles.small}>Loading…</div>
        : words.length === 0 ? <div style={styles.small}>None yet. On a row in Misspelled title, press This spelling is fine to add its word here.</div>
        : shown.length === 0 ? <div style={styles.small}>No spelling here matches “{find.trim()}”.</div>
        : (
          <ul style={styles.list}>
            {shown.map(w => (
              <li key={w.key} style={styles.line}>
                <span style={{ overflowWrap: 'anywhere' }}>“{w.word}”<span style={styles.muted}>{saidOf(w)} · {w.photos === 0 ? 'not in any title now' : `in ${countOf(w.photos, 'title')}`}</span></span>
                <button style={putAsideBtn} aria-label={`Remove “${w.word}”`} title="Titles with this spelling can show up in Misspelled title again" onClick={() => void remove(w)}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      {note && <div role="status" style={styles.small}>{note}</div>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  list: { listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 240, overflowY: 'auto' },
  line: { display: 'flex', alignItems: 'baseline', gap: 12, fontSize: 13 },
  muted: { color: 'var(--ff-text-secondary)' },
  small: { fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 4 }
}
