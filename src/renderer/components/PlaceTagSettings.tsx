import React, { useEffect, useState } from 'react'
import { putAsideBtn } from '../ui/kit'

// No country or state tag (#303) in Tune checks: which photos it looks at (public only by default, its own choice, not No location's), and the
// tags you confirmed for each place, with Change beside each one. Change forgets the pairing, so the place's row asks again.

export default function PlaceTagSettings(): React.JSX.Element {
  const [privacy, setPrivacy] = useState<'public' | 'all'>('public')
  const [pairs, setPairs] = useState<{ place: string; name: string; tag: string }[] | null>(null)
  const load = (): void => { void window.flickrAPI.getPlaceTags().then(setPairs).catch(() => setPairs([])) }
  useEffect(() => {
    void window.flickrAPI.getSettings().then(s => setPrivacy(s.placeTagPrivacy === 'all' ? 'all' : 'public'))
    load()
  }, [])
  const choose = (next: 'public' | 'all'): void => { setPrivacy(next); void window.flickrAPI.setSettings({ placeTagPrivacy: next }) }
  return (
    <div style={styles.box}>
      <div role="radiogroup" aria-label="Which photos this check looks at" style={styles.row}>
        <span style={styles.label}>Which photos to check (this check only)</span>
        {([['public', 'Public photos only'], ['all', 'All photos']] as const).map(([k, label]) => (
          <label key={k} style={styles.choice}><input type="radio" name="placeTagPrivacy" checked={privacy === k} onChange={() => choose(k)} /> {label}</label>
        ))}
      </div>
      <div style={styles.small}>Photos that aren't public are often family photos you don't tag with a place, so they're left out unless you choose All photos.</div>
      <div style={{ ...styles.label, marginTop: 12 }}>Your tags for each place</div>
      {pairs === null ? <div style={styles.small}>Loading…</div>
        : pairs.length === 0 ? <div style={styles.small}>None yet. Confirm a place's tag on its row in the list.</div>
        : (
          <ul style={styles.list}>
            {pairs.map(p => (
              <li key={p.place} style={styles.item}>
                <span>{p.name} → "{p.tag}"</span>
                <button style={putAsideBtn} title={`Forget this, so the ${p.name} row asks for its tag again`} onClick={() => { void window.flickrAPI.confirmPlaceTag(p.place, null).then(load) }}>Forget</button>
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { marginTop: 8 },
  row: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  label: { fontSize: 13, fontWeight: 700 },
  choice: { fontSize: 13, display: 'flex', alignItems: 'center', gap: 4 },
  small: { fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 4 },
  list: { listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 },
  item: { display: 'flex', alignItems: 'center', gap: 12, fontSize: 13 }
}
