import React, { useState } from 'react'
import Dialog from '../ui/Dialog'
import CloseButton from '../ui/CloseButton'
import Icon from '../ui/Icon'
import { TagBox } from '../ui/TagBox'
import { headingDialog, primaryBtn, quietBtn } from '../ui/kit'
import { addTypedTags, parseTypedEntry, photosWord } from '../../shared/tagEdit'
import { asTyped } from '../../shared/brokenNames'
import { newNamesFor } from '../../shared/renameNames'
import { FLICKR_SLOW_OVER } from '../../shared/tagMenu'
import { useRenameOffer } from '../ui/renames'

// Edit on Flickr (#660, Clara F8 to F10 and the 3.40 two-ways review): Flickr's own page changes a tag on every photo at once. This card says what will
// happen and opens the page in the browser with the new name copied, and that's all: your next library update brings in the change (owner, 3.40 UAT).

export interface FlickrEditStart {
  tag: string
  to?: string[]                                // the new name, filled in; it can still be changed
  onPhoto?: number                             // opened from one photo: how many of your photos have the tag (0 when that isn't known)
  row?: { photos: number; spelled: string }    // opened from a Health Check row that is about only these photos (Clara M5)
}
export default function RenameCard({ tag, to, onPhoto, row, onClose }: FlickrEditStart & { onClose: (opened: boolean) => void }): React.JSX.Element {
  const offer = useRenameOffer(tag, true)
  const [names, setNames] = useState<string[]>(to ?? [])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const list = addTypedTags(names, parseTypedEntry(draft)).list
  const shown = offer?.ok ? offer.shown : tag
  const go = (): void => {
    if (busy) return
    setBusy(true); setMessage('')
    void window.flickrAPI.openRenamePage(tag, list).then(r => { if (r.ok) onClose(true); else { setMessage(r.message); setBusy(false) } }).catch(() => { setMessage('Couldn’t open Flickr. Nothing was changed. Try again.'); setBusy(false) })
  }
  const close = (): void => onClose(false)
  // Neither a click outside nor Esc throws away a typed name; Esc first clears a half-typed one, as in Edit tag (Clara S3)
  const typed = !!draft || names.join('\u0000') !== (to ?? []).join('\u0000')
  const escape = (): void => { if (draft) setDraft(''); else if (!typed) close() }
  const title = `Edit “${shown}” on Flickr`
  const usable = offer?.ok ? newNamesFor(list) : null
  const problem = usable && 'message' in usable ? usable.message : ''   // said while you type, not only after the button (Tess, 3.40)
  const can = !!offer?.ok && !problem && !busy
  return (
    <Dialog label={title} size="medium" onClose={escape} onBackdrop={typed ? () => undefined : close} cardStyle={{ padding: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <div style={styles.head}><h2 style={headingDialog}>{title}</h2><CloseButton onClick={close} /></div>
      <div style={styles.body}>
        {!offer ? <span style={styles.hint}>Loading…</span> : !offer.ok ? <span role="alert">{offer.message}</span> : <>
          {onPhoto !== undefined && onPhoto !== 1 && <span>This changes {onPhoto > 1 ? `all ${onPhoto.toLocaleString('en-US')} of` : 'all'} your photos with this tag, not just the one you were looking at. To change only that photo, press Cancel, then choose Edit this tag on this photo only… in the tag’s menu.</span>}
          {row && row.photos < offer.photos && <span>This row is about the {photosWord(row.photos)} typed {row.spelled}, but a change on Flickr’s page is for all {photosWord(offer.photos)} with this tag.</span>}
          <span>This opens Flickr’s page for {shown} in your browser. {offer.photos === 1 ? 'The 1 photo with this tag gets the new name.' : `All ${photosWord(offer.photos)} with this tag get the new name, even where the tag is typed differently now.`} {offer.photos > FLICKR_SLOW_OVER ? 'With this many photos, Flickr may need a while.' : 'It usually takes seconds.'}</span>
          <div style={styles.line}><span style={styles.word}>New name</span>
            <TagBox tags={names} onChange={setNames} draft={draft} onDraft={setDraft} placeholder="Type the new name" ariaLabel="New name" autoFocus={!to?.length} style={{ flex: 1 }} />
          </div>
          {problem && list.length > 0 && <span role="status" style={styles.error}>{problem}</span>}
          <ol style={styles.steps}>
            {offer.account && <li>In your browser, sign in to Flickr as {offer.account}. The page doesn’t open for any other account.</li>}
            <li>Press Copy name and open Flickr. FlickrFetch copies the new name for you{!problem ? <>: <b>{asTyped(list)}</b></> : ''}.{!problem && list.some(t => /[\s,]/.test(t)) ? ' Keep the quotation marks. They won’t show in the tag, but without them Flickr makes a separate tag of each word.' : ''} This card closes when your browser opens, so read the next step first.</li>
            <li>On Flickr’s page, paste the new name in place of the old one and press Save. Press OK when Flickr asks if you’re sure.</li>
          </ol>
          <span>That’s all. Once Flickr finishes, FlickrFetch shows the new name after your library’s next update. Until then, you may still see the old one.</span>
          <div style={styles.warn} role="note">FlickrFetch can’t undo a change made on Flickr. Once Flickr’s page opens, you also can’t undo tag edits you’ve already made in FlickrFetch, or new edits you make to this tag before your library shows the new name. This is true even if you change nothing on Flickr. If someone else added this tag to one of your photos, Flickr may not change it there.</div>
          {message && <div role="alert" style={styles.error}>{message}</div>}
        </>}
      </div>
      <div style={styles.foot}>
        {offer && !offer.ok ? <button style={primaryBtn} onClick={close}>Close</button>
          : <><button style={quietBtn} onClick={close}>Cancel</button><button style={{ ...primaryBtn, opacity: can ? 1 : 0.5 }} disabled={!can} title={problem || undefined} onClick={go}>Copy name and open Flickr <span aria-hidden><Icon name="external" /></span></button></>}
      </div>
    </Dialog>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px 8px' },
  body: { display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 16px', fontSize: 13, color: 'var(--ff-text)', overflowY: 'auto', minHeight: 0, lineHeight: 1.5, overflowWrap: 'anywhere' },
  foot: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '12px 24px', borderTop: '1px solid var(--ff-border)', whiteSpace: 'nowrap' },
  line: { display: 'flex', alignItems: 'flex-start', gap: 8 },
  word: { paddingTop: 4, fontWeight: 700, color: 'var(--ff-navy)', whiteSpace: 'nowrap' },
  steps: { margin: 0, paddingLeft: 24, display: 'flex', flexDirection: 'column', gap: 4 },
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' },
  warn: { fontSize: 12, color: 'var(--ff-warning-text)', background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)', borderRadius: 6, padding: '8px 12px' }
}
