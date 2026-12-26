import React, { useEffect, useRef, useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import PhotoStrip, { ADD_SHOWN } from './PhotoStrip'
import EditTagCard from './EditTagCard'
import { headingDialog, primaryBtn, quietBtn, fieldBox } from '../ui/kit'
import { photosWord, HELD_BY_PAUSED, HELD_BY_TITLES, type HeldBy } from '../../shared/tagEdit'
import type { AlbumFitPhoto, AuditCategory } from '../../shared/types'

// Add tag from a Health Check row (#412). Suggestions are guesses, so the card shows the photos that will get the tag before anything is sent, and you
// can untick any (Clara, 3.39). The main process works out the tag and the allowed photos from the row itself; this card only says which are ticked
// (Vera, 3.39 W1). The edit runs in the tag-edit queue like any other, with Undo.

/** What was typed, without quote marks around the whole of it: Flickr's own tag box wants "cog railway" in quotes, so typing it that way is fine (3.39 UAT). */
export const unquoted = (typed: string): string => { const t = typed.trim(); const m = /^["“](.*)["”]$/s.exec(t); return (m ? m[1] : t).trim() }

// Without a finding (the Photostream or album select bar, #684), you type the tag first; the main process checks the photos are in your library list.
export default function AddTagCard({ findingTag, category, tag: givenTag, ids, onClose }: {
  findingTag?: string                     // the row's key in its check
  category?: Extract<AuditCategory, 'missing' | 'placetag'>
  tag?: string                            // the tag as shown on the row; left out, you type it
  ids: string[]                           // the photos picked on the row
  onClose: (started: boolean) => void
}): React.JSX.Element {
  const [photos, setPhotos] = useState<AlbumFitPhoto[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set(ids))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [queued, setQueued] = useState<{ already: boolean; held?: HeldBy } | null>(null)
  const [running, setRunning] = useState(false)
  const [typed, setTyped] = useState('')
  const addBtn = useRef<HTMLButtonElement | null>(null)   // Return in the box moves here; only the button sends (Clara D7)
  const tag = givenTag ?? unquoted(typed)
  const [all, setAll] = useState(false)
  const [mine, setMine] = useState<number | null>(null)   // how many of the picked photos are in your library list (only those can be changed)
  // One tag at a time: a comma or straight double quote is said as you type, and Add waits (Clara C2)
  const typedProblem = givenTag === undefined && /,/.test(tag) ? 'One tag at a time. A comma would become part of the tag.' : givenTag === undefined && tag.includes('"') ? 'Flickr can’t take a tag with a straight double quote (") inside it. Remove the quote, then press Add.' : ''
  useEffect(() => {
    let alive = true
    void window.flickrAPI.getPhotoCards(ids).then(p => { if (alive) setPhotos(p) }).catch(() => { if (alive) setPhotos([]) })
    if (!findingTag) void window.flickrAPI.countInLibrary(ids).then(n => { if (alive) setMine(n) }).catch(() => undefined)   // Clara C3
    return () => { alive = false }
  }, [])
  const toggle = (id: string, on: boolean): void => setTicked(prev => { const n = new Set(prev); if (on) n.add(id); else n.delete(id); return n })
  const add = (): void => {
    setBusy(true); setMessage('')
    const start = findingTag && category ? window.flickrAPI.startAddTag(findingTag, category, [...ticked], true) : window.flickrAPI.startAddTagOnPhotos(tag, [...ticked], true)
    void start.then(r => {
      if (!r.ok) { setMessage(r.message); return }
      if (r.queued !== undefined) { setQueued({ already: !!r.already, held: r.heldBy }); return }
      setRunning(true)   // the Tag edits screen takes over, with Pause, Stop and Undo
    }).catch(() => setMessage("Couldn't start. Nothing was changed. Check your internet connection, then press Add again.")).finally(() => setBusy(false))
  }
  if (running) return <EditTagCard activity onClose={() => onClose(true)} />
  const n = ticked.size
  const canAdd = n > 0 && !!tag && !busy && !typedProblem
  const offWhy = !tag ? 'Type a tag first' : n === 0 ? 'Check at least one photo' : typedProblem || undefined   // why Add is off (Clara D4)
  const title = tag && !typedProblem ? `Add “${tag}” to ${photosWord(n)}` : `Add a tag to ${photosWord(n)}`   // a typed comma isn't named as a tag (Tess, 3.39)
  return (
    <Dialog label={title} size="large" onClose={() => onClose(!!queued)} cardStyle={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={() => onClose(!!queued)} /></div>
      <div style={styles.body}>
        {queued
          ? <span style={styles.ok} role="status">{queued.already ? 'Already in the queue.' : 'Added to the queue.'} {queued.held === 'titles' ? HELD_BY_TITLES : queued.held ? HELD_BY_PAUSED : 'It starts by itself when the tag edits ahead of it finish.'} You can close this.</span>
          : <>
            {givenTag === undefined && <input style={fieldBox} value={typed} autoFocus placeholder="Type a tag" aria-label="The tag to add" aria-describedby={typedProblem ? 'add-tag-problem' : undefined} aria-invalid={typedProblem ? true : undefined} maxLength={200} onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addBtn.current?.focus() } }} />}
            <span id="add-tag-problem" role="status" style={styles.error}>{typedProblem}</span>   {/* always in the page, so the error is read out as it appears (Clara D2, code review) */}
            <span style={styles.hint}>{tag && !typedProblem ? `These photos get the tag “${tag}”.` : 'These photos get the tag you type.'} Uncheck any that shouldn’t have it. Every other tag on them stays as it is, and you can usually undo this afterward.</span>
            {!photos ? <span style={styles.hint}>Loading photos…</span> : photos.length === 0 ? <span style={styles.error}>Couldn’t load the photos.</span> : <PhotoStrip photos={photos} ticked={ticked} onToggle={toggle} first={ADD_SHOWN} all={all} onAll={() => setAll(true)} />}
            {photos && photos.length > ADD_SHOWN && !all && <span style={styles.hint}>{(photos.length - ADD_SHOWN).toLocaleString('en-US')} of these aren’t shown. Press Show all to see them before you add.</span>}
            {mine !== null && mine < ids.length && <span style={styles.hint}>{ids.length - mine === 1 ? '1 of these isn’t' : `${(ids.length - mine).toLocaleString('en-US')} of these aren’t`} in your library list yet, so {ids.length - mine === 1 ? 'it’s' : 'they’re'} left out. To include {ids.length - mine === 1 ? 'it' : 'them'}, press the Library button on the Tags screen and choose Update now.</span>}
            {message && <div style={styles.error} role="alert">{message}</div>}
          </>}
      </div>
      <div style={styles.foot}>
        {queued
          ? <button style={primaryBtn} onClick={() => onClose(true)}>Close</button>
          : <><button style={quietBtn} onClick={() => onClose(false)}>Cancel</button>
            <button ref={addBtn} style={{ ...primaryBtn, opacity: canAdd ? 1 : 0.5 }} disabled={!canAdd} title={offWhy} onClick={add}>{n === 0 ? 'Add' : `Add to ${photosWord(n)}`}</button></>}
      </div>
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  body: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0 },
  foot: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)' },
  hint: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  ok: { fontSize: 16, fontWeight: 700, color: 'var(--ff-navy)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' }
}
