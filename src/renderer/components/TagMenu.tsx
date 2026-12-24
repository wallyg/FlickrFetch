import { isSeparateTag } from '../ui/separateTags'
import { openTagCheck } from '../ui/openTagCheck'
import React, { useEffect, useRef, useState } from 'react'
import MoreMenu, { type MoreItem } from '../ui/MoreMenu'
import BatchEditButton from './BatchEditButton'
import { useTagPeek, libraryPhotoIds } from './useTagPeek'
import { listNames, hasKeptSymbol, searchMisses } from '../../shared/tags'
import { tagMenuLines, editLines, type TagMenuWhere } from '../../shared/tagMenu'
import type { EditTagStart } from './EditTagCard'
import { useRenameOffer } from '../ui/renames'

// One menu on every tag (#310). The Tags screen, Health Check and the photo viewer all use this, so a tag offers the same lines wherever it appears:
//   Open in FlickrFetch, Open on Flickr, Open in Flickr's organizer, then (when editing can be offered) Edit in FlickrFetch, Edit on Flickr and Delete.
//   where 'tags'   a ⋯ at the right of a Tags row, shown when the row is pointed at
//   where 'viewer' a ▾ beside a tag in the photo viewer, and a right-click on it; adds the "this photo" lines
//   where 'health' under a button that already says Open, so the lines drop the verb; the Edit lines are the buttons beside it
// Edit in FlickrFetch opens the edit card (which turns editing on first if it is off), so it says so until editing is on.

export interface TagMenuProps {
  tag: string                                   // the tag as the screen shows it; looked up by its clean form
  where: TagMenuWhere
  onShow: () => void                            // Open in FlickrFetch: the photos with this tag
  onEdit?: (start: EditTagStart) => void        // not given where nothing can be edited (somebody else's photo)
  count?: number                                // photos in your library with it, for the lines under the two Edit lines
  photo?: { id: string; tags: string[] }        // the photo being viewed: adds "this photo" lines
  flickrUrl?: string                            // this tag's page on Flickr, when the screen already knows it
  getIds?: () => Promise<string[]>              // the photos for the organizer, when the screen has its own list (a Health Check finding)
  faded?: boolean
  openSignal?: number
  offNote?: string                              // when given, the menu is off and this says why (several tags are ticked on the Tags screen)
  onRemoveSome?: () => void                     // Remove this tag from some photos… (#655): opens the tag's photos with Select photos on
  onFlickr?: () => void                         // Edit on Flickr… (#660): opens its card. Given wherever onEdit is
  onRemoveTheirs?: { label: string; note: string; off?: string; go: () => void }   // someone else added this tag to your photo: the one change offered is taking it off (#657)
  showOwn?: boolean                             // In FlickrFetch always shows the row's own photos (onShow), never the whole tag (#691)
}

/** Whether editing is on (so the Edit lines can say they will turn it on first). Read when the tag appears and again each time its menu opens; the card does the real checking. */
function useEditingOn(): [boolean, () => void] {
  const [on, setOn] = useState(true)   // until we know, say nothing
  const alive = useRef(true)
  const read = (): void => { void window.flickrAPI.getEditingStatus().then(e => { if (alive.current) setOn(e.on || !e.available) }).catch(() => undefined) }
  useEffect(() => { alive.current = true; read(); return () => { alive.current = false } }, [])
  return [on, read]
}

export default function TagMenu({ tag, where, onShow, onEdit, count, photo, flickrUrl, getIds, faded, openSignal, offNote, onRemoveSome, onFlickr, showOwn, onRemoveTheirs }: TagMenuProps): React.JSX.Element {
  const [editingOn, readEditing] = useEditingOn()
  const { show: showInViewer, peekNode } = useTagPeek()
  const [asked, setAsked] = useState(0)   // asked again as the menu opens, since an edit of the tag may have started or finished
  const offer = useRenameOffer(tag, !!onFlickr && asked > 0, asked)
  // The photos with this tag, from the library list. A tag may be listed under its clean form and under the form with its symbols kept.
  const libraryIds = async (): Promise<string[]> => getIds ? getIds() : libraryPhotoIds([listNames(tag)], 'any')
  const showHere = (): void => { if (showOwn) onShow(); else showInViewer([listNames(tag)], 'any', `Tag ${tag}`, onShow) }   // a row with its own photos shows those (#691)
  const lines = tagMenuLines(where, count, !!photo, !!onEdit)
  const tagPage = (): Promise<string> => flickrUrl ? Promise.resolve(flickrUrl) : window.flickrAPI.getTagFlickrUrl(tag)
  const openFlickr = (): void => {
    // Flickr's site, signed in, shows "no matches" on the tag page of a tag with a kept symbol in it (a garbled "Yaxcabã¡"), so that tag opens its newest photo, where Flickr lists the tags
    const url = hasKeptSymbol(tag)
      ? libraryIds().then(ids => ids.length ? window.flickrAPI.getPhotoCards([ids[0]]) : []).then(cards => cards[0]?.flickrUrl || tagPage())
      : tagPage()
    void url.then(u => { if (u) window.flickrAPI.openExternal(u) }).catch(() => undefined)
  }
  const note = editingOn ? undefined : 'turns on editing'
  const items: MoreItem[] = [
    { key: 'show', label: lines[0], onClick: searchMisses(tag) ? showHere : onShow },   // Flickr's search misses symbols and accents (3.36)
    { key: 'flickr', label: lines[1], external: true, onClick: openFlickr },
    {
      key: 'org', label: lines[2], onClick: () => undefined,
      node: <BatchEditButton style={styles.menuBtn} label={lines[2]} getIds={libraryIds} />
    }
  ]
  // A tag Flickr keeps apart from its usual spelling (#617) carries the Separate tag label, so someone looks here: its list is where it's fixed. Broken tags
  // and names written another way have no label, so nobody would (owner and Clara, 3.40 UAT): their lists are how those are found
  if (where !== 'health' && isSeparateTag(tag)) items.push({ key: 'openCheck', label: 'Open in Health Check', onClick: () => openTagCheck('pairs') })
  if (onRemoveTheirs) items.push({ key: 'removeTheirs', label: onRemoveTheirs.label, note: onRemoveTheirs.off ?? `${onRemoveTheirs.note}${editingOn ? '' : ' You’ll be asked to turn on editing first.'}`, disabled: !!onRemoveTheirs.off, rule: true, onClick: onRemoveTheirs.go })
  if (onEdit && where !== 'health') {
    const from = [tag]
    const onlyOne = count === 1 && !!photo   // one photo has the tag: "this photo only" would be the same as the pair, so tagMenuLines leaves it out
    const say = editLines(count, !!photo, editingOn, !!offer?.opened)
    let at = 3
    items.push({ key: 'editHere', label: lines[at++], note: say.here, rule: true, onClick: () => onEdit({ from }) })
    // There from the moment the menu opens, off until Flickr's answer is in, so nothing moves under the pointer. When it stays off, the line says why
    items.push({ key: 'editFlickr', label: lines[at++], external: true, note: offer && !offer.ok ? offer.message : say.flickr, disabled: !offer?.ok, onClick: () => onFlickr?.() })
    if (photo) {
      if (!onlyOne) items.push({ key: 'editOne', label: lines[at++], hint: note, rule: true, onClick: () => onEdit({ from, photo }) })
      items.push({ key: 'delOne', label: lines[at++], hint: note, onClick: () => onEdit({ from, deleting: true, photo }) })
    }
    // Remove from only the photos you pick, starting here (#655): the tag's photos open with Select photos on, and the red Remove button does the rest
    const some = !!onRemoveSome && (count ?? 2) > 1
    if (some) items.push({ key: 'removeSome', label: 'Remove this tag from some photos…', rule: true, onClick: onRemoveSome! })
    if (!onlyOne) items.push({ key: 'delAll', label: lines[at], hint: note, rule: !some, onClick: () => onEdit({ from, deleting: true }) })
  }
  const menu = where === 'health'
    ? <MoreMenu label="Open" items={items} />
    : <MoreMenu onOpen={() => { readEditing(); setAsked(n => n + 1) }} trigger={where === 'tags' ? 'dots' : 'arrow'} ariaLabel={`Menu for the tag ${tag}`} faded={faded} openSignal={openSignal} offNote={offNote} items={items} />
  return (
    <>
      {menu}
      {/* The viewer this opens sits inside a Tags row in React's tree, so its clicks would also tick the row: keep them here (#351) */}
      {peekNode && <span style={{ display: 'contents' }} onClick={e => e.stopPropagation()}>{peekNode}</span>}
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  menuBtn: { background: 'none', border: 'none', padding: '6px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer', textAlign: 'left', width: '100%' }
}
