import React, { useEffect, useState } from 'react'
import RowActions from './RowActions'
import NotFlagged from './NotFlagged'
import PhotoStrip from './PhotoStrip'
import { organizerLabel } from './SelectBar'
import { quietBtn, linkBtn, chipRemovable, chipLabel, faded } from '../ui/kit'
import { SR_ONLY } from '../ui/StatusDot'
import { asTyped } from '../../shared/brokenNames'
import type { AlbumFitPhoto, AuditFinding } from '../../shared/types'

// A row of Names broken into pieces (#690, Clara F2 to F5): the broken tags, what was likely meant, and its photos, opened in Flickr's organizer to be
// tagged again. A fixed row leaves after the next library update, as on every list; opening the organizer doesn't mean it was fixed (owner, 3.40 UAT). No Edit tag and no box to type in: a piece like "Orange" is on other photos too, so a change to the whole tag would reach those (Vera W3).

const chips = (list: readonly string[]): React.JSX.Element => <span style={styles.chips}>{list.map(t => <span key={t} style={styles.chip}>{t}</span>)}</span>
const ALSO_SHOWN = 5

interface Props {
  f: AuditFinding
  reason?: string | null                      // the reason you gave on a row marked fine
  onChange: (f: AuditFinding, next: 'open' | 'plan' | 'fine') => void
  onShow: () => void                          // the row's own photos, large
  onFilter: (name: string) => void            // shows another broken name on the same photos
}

export default function BrokenRow({ f, reason, onChange, onShow, onFilter }: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [photos, setPhotos] = useState<AlbumFitPhoto[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [copied, setCopied] = useState(false)
  const [allAlso, setAllAlso] = useState(false)
  useEffect(() => { setPhotos(null); setTicked(new Set()) }, [f.count])
  useEffect(() => {
    if (!open || photos) return
    let alive = true
    void window.flickrAPI.getAuditPhotoIds(f.tag, f.category).then(ids => window.flickrAPI.getPhotoCards(ids))
      .then(p => { if (alive) { setPhotos(p); setTicked(new Set(p.map(x => x.photoId))) } }).catch(() => { if (alive) setPhotos([]) })
    return () => { alive = false }
  }, [open, photos, f.tag])
  const toggle = (id: string, on: boolean): void => setTicked(prev => { const n = new Set(prev); if (on) n.add(id); else n.delete(id); return n })
  const picking = open && !!photos && photos.length > 0
  const n = picking ? ticked.size : f.count
  const b = f.broken
  const also = b?.also ?? [], shownAlso = allAlso ? also : also.slice(0, ALSO_SHOWN)
  const copy = (): void => { void navigator.clipboard.writeText(asTyped(b?.meant ?? [])).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => undefined) }
  const ids = async (): Promise<string[]> => picking ? [...ticked] : window.flickrAPI.getAuditPhotoIds(f.tag, f.category)
  return (
    <>
      <div style={faded(f.status)}>
        <div style={styles.l1}>
          {b ? chips(b.tags) : <b>{f.display}</b>}
          {b && b.meant.length > 0 && <span style={SR_ONLY}>{`, likely meant ${b.meant.join(', ')}`}</span>}
          {!f.unflagged && <span style={styles.kind}>{f.evidence}</span>}
          <span style={styles.count}>{`${f.count.toLocaleString()} photo${f.count === 1 ? '' : 's'}`}</span>
        </div>
        {b && b.meant.length > 0 && <div style={styles.l2}>
          <span style={styles.muted}>Likely meant</span>{chips(b.meant)}
          {b.half ? <span style={styles.muted}>and another name. Look at the photo{f.count === 1 ? '' : 's'} to see what the other name is.</span>
            : <button style={linkBtn} title="Copies the tags with quotation marks, ready to paste where Flickr adds tags" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>}
        </div>}
        {b?.left && <div style={styles.also}>That leaves {b.left}. To keep {/\s/.test(b.left) ? 'that name' : 'that word'}, add it as its own tag.</div>}
        {b && b.meant.length === 0 && <div style={styles.l2}><span style={styles.muted}>No name to suggest. Look at the photo{f.count === 1 ? '' : 's'} to see what {b.tags.length === 1 ? 'this tag' : 'these tags'} should be.</span></div>}
        {also.length > 0 && <div style={styles.also}>
          Also broken on {f.count === 1 ? 'this photo' : 'some of these photos'}: {shownAlso.map((a, i) => <React.Fragment key={a}>{i > 0 && ', '}<button style={linkBtn} title="Shows that row" onClick={() => onFilter(a)}>{a}</button></React.Fragment>)}
          {also.length > shownAlso.length && <>, <button style={linkBtn} onClick={() => setAllAlso(true)}>and {(also.length - shownAlso.length).toLocaleString()} more</button></>}
        </div>}
        {f.unflagged && <NotFlagged />}
        {reason && <div style={styles.also}>{reason}</div>}
        {open && (!photos ? <div style={{ ...styles.muted, marginTop: 8 }}>Loading photos…</div> : photos.length === 0 ? <div style={{ ...styles.muted, marginTop: 8 }}>Couldn&apos;t load the photos.</div> : <PhotoStrip photos={photos} ticked={ticked} onToggle={toggle} />)}
      </div>
      <div style={styles.actions}>
        <RowActions status={f.status} onStatus={next => onChange(f, next)} unflagged={f.unflagged}
          planTitle="Add it to your plan until you have fixed the tags. It leaves the plan by itself after an Update, once no photo needs it."
          lead={f.unflagged ? undefined : <button style={quietBtn} aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? `Hide the photo${f.count === 1 ? '' : 's'}` : `Show the ${f.count.toLocaleString()} photo${f.count === 1 ? '' : 's'}`}</button>}
          noFix={picking && ticked.size === 0 ? 'Select a photo to open it' : undefined}
          fix={f.unflagged || (picking && ticked.size === 0) ? undefined : { line: organizerLabel(n), button: organizerLabel(n), ids, key: `${f.tag}|${picking ? ticked.size : 'all'}` }}
          places={f.unflagged ? [] : [{ line: `See ${f.count === 1 ? 'this photo' : 'these photos one at a time'} in FlickrFetch`, button: 'Open in FlickrFetch', inApp: true, go: onShow }]} />
      </div>
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  l1: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  l2: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  chips: { display: 'inline-flex', flexWrap: 'wrap', gap: 4 },
  chip: { ...chipRemovable, padding: '2px 8px', overflowWrap: 'anywhere' },
  kind: { ...chipLabel },
  count: { marginLeft: 'auto', fontSize: 12, color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap' },
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  also: { fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 6, overflowWrap: 'anywhere' },
  actions: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }
}
