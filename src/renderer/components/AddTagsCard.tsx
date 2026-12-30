import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import CardWalk from './CardWalk'
import { TagBox } from '../ui/TagBox'
import { headingDialog, primaryBtn, quietBtn, chip as chipLook, linkBtn } from '../ui/kit'
import Icon from '../ui/Icon'
import { SR_ONLY } from '../ui/StatusDot'
import { addTypedTags, parseTypedEntry, MAX_TAGS_PER_PHOTO } from '../../shared/tagEdit'
import { useEditLine } from '../ui/editLine'
import { undoGone, undoWaits } from '../../shared/editLine'
import { cleanTag } from '../../shared/tags'
import type { HealthPhoto, NeighborTags, PhotoTagsForEdit } from '../../shared/types'

// Add tags (#145): walk Health Check › Photos › No tags one photo at a time. The photo is shown big enough to tag (Clara F1a), with the tags of the
// photos taken just before and after as chips to press (F1b). Save and next puts the tags on with addTags only, so nothing else on the photo is sent
// (Vera W2), in the queue like any other edit, and opens the next photo straight away.

/** The photos from the next part of the list that the walk doesn't have yet. */
export const nextPhotos = (have: HealthPhoto[], rows: HealthPhoto[]): HealthPhoto[] => { const ids = new Set(have.map(p => p.photoId)); return rows.filter(r => !ids.has(r.photoId)) }

export interface AddTagsSaved { photoId: string; tags: string[]; runId?: number; queued?: boolean }

const bigger = (url: string): string => url.replace(/_[a-z]\.jpg$/, '_z.jpg')   // 640 on the long side, so 240 points stay sharp on a Retina screen (Clara D1)

export default function AddTagsCard({ photos: given, start, more, total, onClose, onSaved, onFine }: {
  photos: HealthPhoto[]                 // the list being walked, in its order, as far as it is loaded
  start: number
  total?: number                        // how many photos the whole list has, when more are still to be read
  more?: (have: ReadonlySet<string>) => Promise<HealthPhoto[]>   // the next part of the list, read when the walk gets to the end of what is loaded (3.39 code review)
  onClose: () => void
  onSaved: (s: AddTagsSaved) => void
  onFine?: (photoId: string) => Promise<void>
}): React.JSX.Element {
  const [photos, setPhotos] = useState(given)
  const [at, setAt] = useState(start)
  const [reading, setReading] = useState(false)
  const [tags, setTags] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [live, setLive] = useState<PhotoTagsForEdit | null>(null)
  const [near, setNear] = useState<NeighborTags | null>(null)
  const [saving, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [last, setLast] = useState<AddTagsSaved | null>(null)
  const line = useEditLine(), now = line.now, held = now?.kind === 'tags' && !now.going   // a tag edit is paused, so a save waits behind it
  const [undoNote, setUndoNote] = useState('')
  // Tags typed and not saved: every way off this photo asks first, with what was pressed (#701, 3.43; only closing did)
  const [leaving, setLeaving] = useState<'close' | 'previous' | 'next' | 'fine' | null>(null)
  const [gone, setGone] = useState(0)   // marked fine here: they have left the list, so they aren't counted, and Previous and Next never come to them
  const [end, setEnd] = useState(false)
  const box = useRef<HTMLDivElement | null>(null)
  const busy = saving || reading
  const p = photos[at] as HealthPhoto | undefined

  useEffect(() => {
    if (!p) return
    let alive = true
    setTags([]); setDraft(''); setLive(null); setNear(null); setMessage(''); setLeaving(null)   // a question is only ever about the photo it came up on
    void window.flickrAPI.getPhotoTagsForEdit(p.photoId).then(r => { if (alive) setLive(r) }).catch(() => { if (alive) setLive({ ok: false, message: 'Couldn’t read this photo from Flickr. Check your internet connection, or press Next.' }) })
    void window.flickrAPI.getNeighborTags(p.photoId).then(r => { if (alive) setNear(r) }).catch(() => undefined)
    setTimeout(() => box.current?.querySelector('input')?.focus(), 0)   // the next photo opens with the tag box ready
    return () => { alive = false }
  }, [p?.photoId])   // eslint-disable-line react-hooks/exhaustive-deps

  const wanted = addTypedTags(tags, parseTypedEntry(draft)).list
  const has = live?.ok ? live.tags : []
  const adding = wanted.filter(t => !has.some(h => cleanTag(h) === cleanTag(t)))
  const unsaved = adding.length > 0
  const tooMany = live?.ok ? live.tags.length + live.others.length + live.machine + adding.length > MAX_TAGS_PER_PHOTO : false

  // Why Save is off, on its hover (Clara D4)
  const offWhy = !unsaved ? 'Type a tag, or press one below, first' : tooMany ? 'Remove some tags first: Flickr allows up to 75' : undefined
  // At the end of what is loaded, the rest of the list is read before the walk says it was the last photo
  const goTo = (list: HealthPhoto[], to: number): void => {
    if (to < list.length) { setPhotos(list); setAt(to); return }
    if (!more) { setEnd(true); return }
    setReading(true)
    void more(new Set(photos.map(x => x.photoId))).then(rows => {
      const fresh = nextPhotos(photos, rows)
      if (fresh.length) { setPhotos([...list, ...fresh]); setAt(to) } else setEnd(true)
    }).catch(() => setMessage('Couldn’t load the next photos. Press Next to try again. This photo stays as it is.')).finally(() => setReading(false))
  }
  const next = (): void => goTo(photos, at + 1)
  const save = (thenNext: boolean): void => {
    if (!p || adding.length === 0 || busy || tooMany) return
    setBusy(true); setMessage(''); setUndoNote(''); setLeaving(null)
    void window.flickrAPI.startAddTagOnPhotos(adding, [p.photoId], 1).then(r => {
      if (!r.ok) { setMessage(r.message); return }
      const s: AddTagsSaved = { photoId: p.photoId, tags: adding, runId: r.runId, queued: r.queued !== undefined }
      setLast(s); onSaved(s)
      if (thenNext) next(); else { setTags([]); setDraft('') }
    }).catch(() => setMessage('Couldn’t save. Nothing was changed. Check your internet connection, then press Save again.')).finally(() => setBusy(false))
  }
  // The Undo of what was just saved: waiting, going, done, or not done and why
  const undoing = useRef<number | null>(null)
  useEffect(() => window.flickrAPI.onTagEditProgress(p => {
    if (p.runId !== undoing.current) return
    if (p.state === 'undone') { undoing.current = null; setUndoNote(p.undone > 0 ? 'The added tags are removed.' : 'The tags couldn’t be taken off.') }
    else if (p.state === 'paused' || p.state === 'stopped') { undoing.current = null; setUndoNote('Undo stopped partway. To go on, close this and press the button that shows your edits, at the top of the window.') }
  }), [])
  const undoOff = undoing.current === null ? '' : undoGone(line, undoing.current)
  useEffect(() => { if (undoOff) { undoing.current = null; setUndoNote(undoOff) } }, [undoOff])
  const undo = (): void => {
    if (!last?.runId) return
    undoing.current = last.runId
    setUndoNote('Taking the tags off again…')
    void window.flickrAPI.undoTagEdit(last.runId).then(r => { if (!r.ok) { undoing.current = null; setUndoNote(r.message) } }).catch(() => { undoing.current = null; setUndoNote('Couldn’t undo. Nothing was changed.') })
  }
  const markFine = (): void => { const id = p!.photoId; setBusy(true); void onFine!(id).then(() => { setGone(n => n + 1); goTo(photos.filter(x => x.photoId !== id), at) }).catch(() => setMessage('Couldn’t mark it. Try again.')).finally(() => setBusy(false)) }
  const leave = (how: 'close' | 'previous' | 'next' | 'fine', sure = false): void => {
    if (unsaved && !end && !sure) { setLeaving(how); return }
    setLeaving(null)
    if (how === 'close') onClose(); else if (how === 'fine') markFine(); else if (how === 'next') next(); else setAt(Math.max(0, at - 1))
  }
  const stay = (): void => { setLeaving(null); setTimeout(() => box.current?.querySelector('input')?.focus(), 0) }
  // Esc with the question up means Keep editing (Clara D3); the X or Esc with unsaved tags asks first, in a strip, with the photo and tags still in view
  const close = (): void => { if (leaving) stay(); else leave('close') }
  const chip = (t: string): void => setTags(prev => addTypedTags(prev, [t]).list)

  const of = Math.max(photos.length, (total ?? 0) - gone, at + 1)
  const heading = 'Add tags'
  const neighbors = [near?.before ? { label: 'Taken just before', ...near.before } : null, near?.after ? { label: 'Taken just after', ...near.after } : null]
    .filter((x): x is NonNullable<typeof x> => !!x && x.tags.length > 0)

  return (
    <Dialog label={heading} size="large" onClose={close} cardStyle={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={{ ...headingDialog, flex: 1 }}>{heading}</h2>
        {!end && p && <CardWalk count={`${(at + 1).toLocaleString('en-US')} of ${of.toLocaleString('en-US')}`} first={at === 0} last={at + 1 >= of} disabled={busy} waiting={!!leaving} onMove={by => leave(by > 0 ? 'next' : 'previous')} />}
        <CloseButton onClick={close} /></div>
      {/* Return adds a tag in the box, so ⌘Return is Save and next (Clara: two Returns must never save half-typed tags) */}
      <div style={styles.body} onKeyDown={e => { if (e.key === 'Enter' && e.metaKey && !end && !leaving) { e.preventDefault(); save(true) } }}>
        {last && (
          <div style={styles.saved} role="status">
            {last.queued ? `Queued: ${last.tags.join(', ')}. ${held ? 'Waits until you resume or stop the paused tag edit, at the top of the window.' : 'Saves after the current tag edit.'}` : `Saved: ${last.tags.join(', ')}.`}
            {last.runId !== undefined && !undoNote && <button style={styles.link} onClick={undo}>Undo</button>}
            {undoNote && <span> {undoWaits(line, undoing.current) || undoNote}</span>}
          </div>
        )}
        {end || !p ? <span style={styles.ok} role="status">That was the last photo in this list.</span> : (

          <div style={styles.row}>
            <div style={styles.photoCol}>
              {p.thumbUrl
                ? <img src={bigger(p.thumbUrl)} alt={`Photo: ${p.title || 'no title'}`} style={styles.photo} onError={e => { if (e.currentTarget.src !== p.thumbUrl) e.currentTarget.src = p.thumbUrl }} />
                : <div style={{ ...styles.photo, background: 'var(--ff-border)' }} />}
              <span style={SR_ONLY} aria-live="polite">{`Photo ${at + 1} of ${of.toLocaleString('en-US')}, ${p.title || 'no title'}${p.dateTaken ? `, taken ${p.dateTaken.slice(0, 10)}` : ''}`}</span>
              <span style={styles.title}>{p.title || '(no title)'}</span>
              <span style={styles.hint}>{p.dateTaken ? `Taken ${p.dateTaken.slice(0, 10)}` : 'No date taken'}</span>
            </div>
            <div style={styles.editCol} ref={box}>
              {!live ? <span style={styles.hint}>Reading this photo’s tags from Flickr…</span>
                : !live.ok ? <span style={styles.error} role="alert">{live.message}</span>
                : <>
                  {live.tags.length > 0 && <span style={styles.hint}>This photo has tags now: {live.tags.join(', ')}. Anything you add goes with them.</span>}
                  <TagBox tags={tags} onChange={setTags} draft={draft} onDraft={setDraft} placeholder="Type or paste tags" ariaLabel="Tags to add to this photo" autoFocus disabled={busy} />
                  <span style={styles.hint}>Press Return or type a comma after each tag. Nothing is sent to Flickr until you save.</span>
                  {adding.length > 0 && <span style={styles.hint}>Will add: {adding.join(', ')}</span>}
                  {tooMany && <span style={styles.error}>Flickr allows up to 75 tags on a photo. Remove some, then press Save.</span>}
                  {neighbors.map(n => (
                    <div key={n.label} style={styles.near}>
                      <span style={styles.hint}>{n.label}{n.title ? ` (${n.title})` : ''}. Press a tag to add it:</span>
                      <div style={styles.chips}>
                        {n.tags.slice(0, 30).map(t => {
                          const on = wanted.some(w => cleanTag(w) === cleanTag(t))
                          return <button key={t} style={{ ...styles.chip, ...(on ? styles.chipOn : {}) }} disabled={on} aria-label={on ? `${t}, added` : `Add ${t}`} onClick={() => chip(t)}>{on && <Icon name="check" size={12} />}{t}</button>
                        })}
                      </div>
                    </div>
                  ))}
                </>}
              {message && <div style={styles.error} role="alert">{message}</div>}
            </div>
          </div>
        )}
      </div>
      {leaving && !end && p && (
        <div style={styles.ask} role="alert">
          <span>The tags you typed aren’t saved.</span>
          <button style={quietBtn} autoFocus onClick={stay}>Keep editing</button>
          <button style={quietBtn} onClick={() => leave(leaving, true)}>{leaving === 'close' ? 'Close' : leaving === 'fine' ? 'Mark it fine' : 'Move on'} without saving</button>
        </div>
      )}
      <div style={styles.foot}>
        {end || !p ? <button style={primaryBtn} onClick={onClose}>Close</button>
          : <>
            {onFine && <button style={{ ...quietBtn, marginRight: 'auto' }} disabled={busy} title="Marks this photo fine, so it leaves No tags for good, and opens the next one" onClick={() => leave('fine')}>This one is fine, next</button>}
            <button style={{ ...quietBtn, opacity: unsaved && !tooMany && !busy ? 1 : 0.5 }} disabled={!unsaved || tooMany || busy} title={offWhy ?? 'Saves these tags and stays on this photo'} onClick={() => save(false)}>Save</button>
            <button style={{ ...primaryBtn, opacity: unsaved && !tooMany && !busy ? 1 : 0.5 }} disabled={!unsaved || tooMany || busy} title={offWhy ?? 'Saves these tags and opens the next photo (⌘Return)'} onClick={() => save(true)}>Save and next</button>
          </>}
      </div>
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', gap: 8, padding: '16px 24px 8px' },
  body: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0 },
  row: { display: 'flex', gap: 24, alignItems: 'flex-start' },
  photoCol: { display: 'flex', flexDirection: 'column', gap: 4, width: 240, flexShrink: 0 },
  photo: { width: 240, height: 240, objectFit: 'contain', borderRadius: 6, background: 'var(--ff-cream)', display: 'block' },
  title: { fontWeight: 700, overflowWrap: 'anywhere' },
  editCol: { display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minWidth: 0 },
  near: { display: 'flex', flexDirection: 'column', gap: 4 },
  chips: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  chip: { ...chipLook, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 },
  chipOn: { opacity: 0.6, cursor: 'default' },
  ask: { display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-end', padding: '8px 24px', borderTop: '1px solid var(--ff-border)', fontSize: 13, color: 'var(--ff-text)' },
  foot: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' },
  hint: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  saved: { fontSize: 13, color: 'var(--ff-navy)', display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' },
  link: { ...linkBtn, fontSize: 13, textDecoration: 'underline' },
  ok: { fontSize: 16, fontWeight: 700, color: 'var(--ff-navy)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' }
}
