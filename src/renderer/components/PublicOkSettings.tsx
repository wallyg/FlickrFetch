import React, { useEffect, useState } from 'react'
import { putAsideBtn } from '../ui/kit'

// May not be meant to be public (#373) in Tune checks: the tags you said are fine to be public, with Remove beside each, so a click on the
// wrong word in the list can always be taken back. Removing one brings its photos back to the list.
export default function PublicOkSettings(): React.JSX.Element {
  const [tags, setTags] = useState<{ name: string; display: string }[] | null>(null)
  const [albums, setAlbums] = useState<{ id: string; title: string }[]>([])
  const load = (): void => {
    void window.flickrAPI.getPublicOk().then(setTags).catch(() => setTags([]))
    void window.flickrAPI.getPublicOkAlbums().then(setAlbums).catch(() => setAlbums([]))
  }
  useEffect(load, [])
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontSize: 13, fontWeight: 700 }}>Tags you said are fine to be public</div>
      {tags === null ? <div style={styles.small}>Loading…</div>
        : tags.length === 0 ? <div style={styles.small}>None yet. On a row in May not be meant to be public, press the "… is fine to be public" link to add its tag here.</div>
        : (
          <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {tags.map(t => (
              <li key={t.name} style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 13 }}>
                <span>"{t.display}"</span>
                <button style={putAsideBtn} title="Its public photos can show up in May not be meant to be public again" onClick={() => { void window.flickrAPI.setPublicOk(t.name, false).then(load) }}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      {albums.length > 0 && <>
        <div style={{ fontSize: 13, fontWeight: 700, marginTop: 12 }}>Albums whose public photos you said are fine</div>
        <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {albums.map(a => (
            <li key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 13 }}>
              <span>"{a.title}"</span>
              <button style={putAsideBtn} title="Its public photos can show up in May not be meant to be public again" onClick={() => { void window.flickrAPI.setPublicOkAlbum(a.id, false).then(load) }}>Remove</button>
            </li>
          ))}
        </ul>
      </>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = { small: { fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 4 } }
