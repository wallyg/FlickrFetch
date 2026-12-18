import React, { useEffect, useState } from 'react'
import type { AlbumFitPhoto, AlbumItem, AlbumKind, PlanStatus } from '../../shared/types'
import RowActions, { type RowPlace } from './RowActions'
import NotFlagged from './NotFlagged'
import { quietBtn, selectCompact, headingCard, faded } from '../ui/kit'
import PhotoStrip from './PhotoStrip'

// The rows of the album fit lists. A May be missing row is quiet until you open it: the album, how many photos may belong,
// a one-line reason and the buttons. "Show the photos" unfolds the album's description, the suggested photos (each can be
// ticked or opened on Flickr) and the full reason. Nothing here changes Flickr.

const KIND_LABEL: Record<AlbumKind, string> = { date: 'date', place: 'place', tag: 'subject (tag)', anything: 'left alone' }

// "Judged by date (the app's pick). Change": what the album is about decides how its photos are judged. The same choice is in Tune checks, album by album.
export function JudgedBy({ item, onChange }: { item: AlbumItem; onChange: (kind: AlbumKind | 'auto') => void }): React.JSX.Element | null {
  const [editing, setEditing] = useState(false)
  if (!item.albumId || !item.kind) return null
  const kind = item.kind as AlbumKind
  return (
    <div style={styles.judged}>
      {editing ? (
        <>
          <label>Judge this album by{' '}
            <select style={styles.select} value={kind} aria-label="Judge this album by" onChange={e => { onChange(e.target.value as AlbumKind); setEditing(false) }}>
              <option value="date">Date</option><option value="place">Place</option><option value="tag">Subject (tag)</option><option value="anything">Anything (leave alone)</option>
            </select>
          </label>
          {!item.kindGuessed && <button style={styles.small} onClick={() => { onChange('auto'); setEditing(false) }}>Reset to the app&apos;s pick</button>}
          <button style={styles.small} onClick={() => setEditing(false)}>Cancel</button>
        </>
      ) : (
        <>Judged by {KIND_LABEL[kind]} ({item.kindGuessed ? "the app's pick" : 'your choice'}). <button style={styles.small} onClick={() => setEditing(true)}>Change</button></>
      )}
    </div>
  )
}

export function MissingRow({ item, ticked: selected, onTick, onStatus, onKind, here }: {
  item: AlbumItem; ticked: boolean; onTick: (on: boolean) => void; onStatus: (next: PlanStatus) => void; onKind: (kind: AlbumKind | 'auto') => void
  here: RowPlace[]   // the album in FlickrFetch
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [photos, setPhotos] = useState<AlbumFitPhoto[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const count = item.count ?? 0

  useEffect(() => {
    if (!open || photos) return
    let alive = true
    void window.flickrAPI.getAlbumFitPhotos(item.albumId).then(p => { if (alive) { setPhotos(p); setTicked(new Set(p.map(x => x.photoId))) } }).catch(() => { if (alive) setPhotos([]) })
    return () => { alive = false }
  }, [open, photos, item.albumId])

  const albumPage: RowPlace = { line: 'The album on Flickr', button: 'Open album', external: true, go: () => window.flickrAPI.openExternal(item.flickrUrl) }
  const first = item.why ? item.why.split('. ')[0].replace(/\.$/, '') + '.' : ''
  const toggle = (id: string, on: boolean): void => setTicked(prev => { const n = new Set(prev); if (on) n.add(id); else n.delete(id); return n })

  return (
    <div style={styles.card}>
      <input type="checkbox" style={styles.tick} checked={selected} aria-label="Select this album" onChange={e => onTick(e.target.checked)} />
      {item.thumbUrl ? <img src={item.thumbUrl} alt="" loading="lazy" style={{ ...styles.thumb, ...faded(item.status) }} /> : <div style={{ ...styles.thumb, ...faded(item.status) }} />}
      <div style={styles.body}>
        <div style={faded(item.status)}>
        <div style={styles.title}>{item.title || '(no title)'}</div>
        <div style={styles.muted}>{item.detail}</div>
        {item.why && <div style={{ ...styles.muted, marginTop: 2 }}>{open ? item.why : first}</div>}
        {item.unflagged && <NotFlagged />}

        {open && (
          <>
            {item.description && <div style={styles.description} title={item.description}>{item.description}</div>}
            {!photos ? <div style={{ ...styles.muted, marginTop: 8 }}>Loading photos…</div> : (
              <>
                <PhotoStrip photos={photos} ticked={ticked} onToggle={toggle} />
              </>
            )}
            <JudgedBy item={item} onChange={onKind} />
          </>
        )}

        </div>

        <div style={styles.actions}>
          <RowActions status={item.status} onStatus={onStatus} unflagged={item.unflagged}
            lead={count === 0 ? undefined : <button style={quietBtn} aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide the photos' : `Show the ${count.toLocaleString()} photo${count === 1 ? '' : 's'}`}</button>}
            noFix={open && photos && ticked.size === 0 ? (photos.length === 0 ? 'Couldn\'t load the photos.' : "Select a photo to open it in Flickr's organizer") : undefined}
            fix={count === 0 ? albumPage : {
              line: count === 1 ? "The photo in Flickr's organizer" : `The ${count.toLocaleString()} photos in Flickr's organizer`,
              button: open && photos ? `Open ${ticked.size.toLocaleString()} in Flickr's organizer` : `Open all ${count.toLocaleString()} in Flickr's organizer`,
              key: `${item.albumId}|${open && photos ? ticked.size : 'all'}`,
              ids: () => (open && photos ? Promise.resolve([...ticked]) : window.flickrAPI.getAlbumFitPhotoIds(item.albumId))
            }}
            places={count === 0 ? here : [...here, albumPage]} />
        </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  card: { display: 'flex', gap: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 8, marginBottom: 8 },
  thumb: { width: 76, height: 76, borderRadius: 6, objectFit: 'cover', background: 'var(--ff-border)', flexShrink: 0 },
  tick: { alignSelf: 'flex-start', marginTop: 4, flexShrink: 0, cursor: 'pointer' },
  body: { flex: 1, minWidth: 0 },
  title: { ...headingCard, overflowWrap: 'anywhere' },
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  description: { fontSize: 13, color: 'var(--ff-text-secondary)', marginTop: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  judged: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8, fontSize: 12, color: 'var(--ff-text-secondary)' },
  select: { ...selectCompact, fontSize: 12 },
  small: { background: 'none', border: 'none', padding: 0, fontSize: 12, color: 'var(--ff-blue)', textDecoration: 'underline', cursor: 'pointer' },
  actions: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }
}
