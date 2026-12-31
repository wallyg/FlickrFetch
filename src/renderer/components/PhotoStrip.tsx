import React, { useState } from 'react'
import type { AlbumFitPhoto } from '../../shared/types'
import PhotoPeek from './PhotoPeek'
import { wholeThumb } from '../../shared/duplicateSizes'
import { countOf } from '../../shared/counts'

// A strip of photos with a tick box on each: click a photo to see it larger, untick the ones you do not want. Shared by the
// "Show the photos" rows (May be missing from an album, Photos missing a tag). Shows the first SHOWN until "Show all".

const SHOWN = 24
/** The Add card shows this many before Show all, so a guessed tag is never added to photos nobody saw (Clara C1, 3.39). */
export const ADD_SHOWN = 120

// leaveOut: the buttons below act on the checked photos, whatever they do, and the top of the list already says to uncheck any to leave out (3.48). A photo's own note shows under it.
export default function PhotoStrip({ photos, ticked, onToggle, first = SHOWN, all: allProp, onAll, hintFirst = false, of = photos.length, leaveOut = false, source = 'Suggested photos' }: { photos: AlbumFitPhoto[]; ticked: Set<string>; onToggle: (id: string, on: boolean) => void; first?: number; all?: boolean; onAll?: () => void; hintFirst?: boolean; of?: number; leaveOut?: boolean; source?: string }): React.JSX.Element {
  const [allOwn, setAllOwn] = useState(false)
  const all = allProp ?? allOwn
  const setAll = (_v: true): void => { if (onAll) onAll(); else setAllOwn(true) }
  const [peek, setPeek] = useState<number | null>(null)
  const shown = all ? photos : photos.slice(0, first)
  const unseen = all ? 0 : photos.slice(first).filter(p => ticked.has(p.photoId)).length   // checked, but past the ones showing
  const hint = (
    <div style={{ ...styles.hint, ...(hintFirst ? { marginTop: 0 } : {}) }}>
      {photos.length === 1 ? 'Press the photo to see it larger.' : `Press a photo to see it larger.${leaveOut ? '' : ' Uncheck the ones that don’t belong.'}`}
      {unseen > 0 && ` ${unseen.toLocaleString()} more checked, not shown.`}
      {photos.length > first && !all && <> <button style={styles.small} onClick={() => setAll(true)}>{of > photos.length ? `Show ${countOf(photos.length, 'photo')}` : `Show all ${photos.length.toLocaleString()}`}</button></>}
    </div>
  )
  return (
    <>
      {hintFirst && hint}   {/* above a long list, or nobody sees it (Tess, 3.44) */}
      <div style={{ ...styles.strip, ...(hintFirst ? { marginTop: 0 } : {}) }}>
        {shown.map((p, i) => (
          <div key={p.photoId} style={styles.cell}>
          <div style={{ ...styles.tile, ...(ticked.has(p.photoId) ? styles.tileOn : {}) }}>
            <button style={styles.tileImg} title={p.title || '(no title)'} aria-label={`Open ${p.title || 'this photo'}`} onClick={() => setPeek(i)}>
              {/* 96 points, from Flickr's 320-pixel picture so it stays sharp; the small square if that one fails (3.36 UAT) */}
              {p.thumbUrl ? <img src={wholeThumb(p.thumbUrl)} alt="" loading="lazy" style={styles.tileThumb} onError={e => { if (e.currentTarget.src !== p.thumbUrl) e.currentTarget.src = p.thumbUrl }} /> : null}
            </button>
            <input type="checkbox" style={styles.tick} checked={ticked.has(p.photoId)} aria-label={`Include ${p.title || 'this photo'}`} onChange={e => onToggle(p.photoId, e.target.checked)} />
          </div>
          {p.note && <div style={styles.caption}>{p.note}</div>}
          </div>
        ))}
      </div>
      {!hintFirst && hint}
      {peek !== null && <PhotoPeek photos={photos} start={peek} sourceName={source} onClose={() => setPeek(null)} />}
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  strip: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  cell: { width: 96 },
  caption: { fontSize: 12, color: 'var(--ff-text-secondary)', textAlign: 'center', marginTop: 2 },
  tile: { position: 'relative', width: 96, height: 96, borderRadius: 6, border: '1px solid var(--ff-border)', overflow: 'hidden', background: 'var(--ff-border)' },
  tileOn: { border: '1px solid var(--ff-blue)', boxShadow: '0 0 0 1px var(--ff-blue)' },
  tileImg: { display: 'block', width: '100%', height: '100%', padding: 0, border: 'none', background: 'none', cursor: 'pointer' },
  tileThumb: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  tick: { position: 'absolute', top: 4, left: 4, margin: 0, cursor: 'pointer' },
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 6 },
  small: { background: 'none', border: 'none', padding: 0, fontSize: 12, color: 'var(--ff-blue)', textDecoration: 'underline', cursor: 'pointer' }
}
