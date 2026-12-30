import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import BatchEditButton from './BatchEditButton'
import MoreMenu, { type MoreItem } from '../ui/MoreMenu'
import Icon from '../ui/Icon'
import { primaryBtn, quietBtn, dangerBtn } from '../ui/kit'
import { countOf } from '../../shared/counts'
import { MAX_SELECTED, OVER_LIMIT } from '../../shared/pick'
import type { PhotoPicker } from '../hooks/usePhotoSelection'

// The bar over the photos while you're picking them, on the Photostream and in an album (#674, #700, 3.47): one line at every width. The number stands once, at
// the start, and is never cut; only a long tag name shortens. What doesn't fit moves into the menu at the end, the least used first. It's measured, not
// guessed from the window's width: "2,659 selected · 2,559 not shown here" needs far more room than "2 selected" (3.47 smoke test).

export interface AllChoice { label: string; title: string; busy?: boolean; go: () => void }

export default function PhotoSelectBar({ sel, all, hint, onDownload, onAdd, onRemove, onDone }: {
  sel: PhotoPicker
  all: AllChoice | null       // Select all, with its number; null when there is nothing to select
  hint?: string | null        // the tag to take off, when you came here from Remove this tag from some photos…
  onDownload: () => void; onAdd: () => void; onRemove: () => void; onDone: () => void
}): React.JSX.Element {
  const [w, setW] = useState(1200)
  const [less, setLess] = useState(0)   // how much has moved into the menu: 1 Select all, once it has them all, 2 the organizer, 3 the tag buttons, 4 Clear
  const el = useRef<HTMLDivElement | null>(null), obs = useRef<ResizeObserver | null>(null)
  const bar = useCallback((node: HTMLDivElement | null) => {
    el.current = node; obs.current?.disconnect(); obs.current = null
    if (!node) return
    setW(node.clientWidth)
    obs.current = new ResizeObserver(() => setW(node.clientWidth)); obs.current.observe(node)
  }, [])
  const [notes, setNotes] = useState<HTMLElement | null>(null)   // the organizer's "Opened part 1 of 2" stands under the bar, so it never pushes a button
  const n = sel.ids.size, over = n > MAX_SELECTED, tag = sel.tag
  // Everything is tried first each time the words or the width change, then one step less until the line fits: all before the screen is drawn, so nothing jumps
  const words = [w, n, sel.hidden, tag, sel.note, all?.label, over].join('|')
  useLayoutEffect(() => setLess(0), [words])
  useLayoutEffect(() => { if (less < 4 && n > 0 && el.current && el.current.scrollWidth > el.current.clientWidth) setLess(less + 1) }, [words, less])
  const taken = useMemo(() => !!sel.frozen && [...sel.frozen.ids].every(id => sel.ids.has(id)), [sel.frozen, sel.ids])
  const allOut = taken && less >= 1, organizerIn = n > 0 && less >= 2, editIn = n > 0 ? less >= 3 : w <= 700, clearIn = n > 0 && less >= 4
  // Clear and Select all can take themselves off the bar: the keyboard then goes to Done, never nowhere
  const doneBtn = useRef<HTMLButtonElement | null>(null), pressed = useRef(false)
  useLayoutEffect(() => { if (pressed.current && (!document.activeElement || document.activeElement === document.body)) doneBtn.current?.focus({ preventScroll: true }); if (!all?.busy) pressed.current = false }, [n, less, all?.busy])
  const press = (go: () => void) => (): void => { pressed.current = true; go() }
  const removeTitle = `${tag ? `Remove “${tag}” from ${countOf(n, 'photo')}` : `Choose a tag to take off ${countOf(n, 'photo')}`}. You see what changes first, and can undo it.`
  const addTitle = 'Type a tag and see the photos first. Every other tag stays, and Undo can take it off again.'
  const note = (key: string): MoreItem => ({ key, label: '', onClick: () => undefined, node: <p style={styles.inMenu}>{OVER_LIMIT}</p> })
  const items: MoreItem[] = [
    ...(clearIn ? [{ key: 'clear', label: 'Clear selection', onClick: sel.clear }] : []),
    { key: 'organizer', label: '', onClick: () => undefined, node: <BatchEditButton style={styles.menuLine} getIds={async () => [...sel.ids]} /> },
    ...(!editIn ? [] : over ? [note('over')] : [
      { key: 'add', label: 'Add a tag…', title: addTitle, onClick: onAdd },
      { key: 'remove', label: tag ? `Remove “${tag.length > 28 ? `${tag.slice(0, 27)}…` : tag}”…` : 'Remove a tag…', title: removeTitle, onClick: onRemove }])
  ]
  const say = n > 0 ? '' : sel.note || (hint ? (editIn ? `Select the photos that shouldn’t have the tag “${hint}”, then press ⋯.` : `Select the photos that shouldn’t have the tag “${hint}”, then press Remove “${hint}”.`)
    : editIn ? 'Press photos to select them.' : 'Press photos to select them. Hold Shift to select a range.')
  // In a narrow window these words get a line of their own: cut short, "shouldn’t have" read as "should" (Tess, 3.47)
  const below = w <= 900 && !!say && (!!sel.note || !!hint)
  const sayIt = <span style={n > 0 ? styles.count : { ...styles.say, ...(sel.note ? styles.amber : {}), ...(below ? styles.whole : {}) }} role="status" title={say || undefined}>
    {n > 0 ? <><b style={styles.number}>{n.toLocaleString('en-US')}</b> selected{sel.hidden > 0 && <>{' · '}<span style={styles.amber}>{`${sel.hidden.toLocaleString('en-US')} not shown${clearIn ? '' : ' here'}`}</span></>}</> : say}
  </span>
  // Select photos goes away as this bar comes, so the keyboard moves here
  useLayoutEffect(() => { if (document.activeElement === document.body) doneBtn.current?.focus({ preventScroll: true }) }, [])
  return (
    <div>
      <div ref={bar} style={styles.bar} data-select-bar>
        {!below && sayIt}
        <button style={{ ...primaryBtn, ...styles.fixed, ...(n === 0 ? styles.off : {}) }} disabled={n === 0} aria-label={n > 0 ? `Download ${countOf(n, 'photo')}` : 'Download'} onClick={onDownload}><Icon name="arrowDown" /> Download</button>
        <button ref={doneBtn} style={styles.done} title={n > 0 ? 'Stop selecting. Esc clears the selection first, then stops' : 'Stop selecting (Esc)'} onClick={onDone}>{n > 0 ? 'Done' : 'Cancel'}</button>
        <span style={{ flex: 1 }} />
        {all && !allOut && !(clearIn && sel.frozen) && <button style={{ ...quietBtn, ...styles.fixed }} title={all.title} disabled={all.busy} onClick={press(all.go)}>{all.label}</button>}
        {n > 0 && !clearIn && <button style={{ ...quietBtn, ...styles.fixed }} title="Clear the selection (Esc)" onClick={press(sel.clear)}>Clear</button>}
        {n > 0 && !organizerIn && <BatchEditButton label="Open in organizer" noteHost={notes} style={{ ...quietBtn, ...styles.fixed }} getIds={async () => [...sel.ids]} />}
        {n > 0 && !editIn && over && <span style={{ ...styles.fixed, ...styles.amber, fontSize: 13 }} title={OVER_LIMIT}>{w > 1150 ? OVER_LIMIT : 'Tags: 5,000 photos at most'}</span>}
        {n > 0 && !editIn && !over && <>
          <button style={{ ...quietBtn, ...styles.fixed }} title={addTitle} onClick={onAdd}>Add a tag…</button>
          <button style={{ ...dangerBtn, ...(tag ? styles.remove : styles.fixed) }} title={removeTitle} aria-label={tag ? `Remove “${tag}” from ${countOf(n, 'photo')}…` : `Remove a tag from ${countOf(n, 'photo')}…`} onClick={onRemove}>
            {tag ? <><span>Remove “</span><span style={styles.cut}>{tag}</span><span>”…</span></> : 'Remove a tag…'}
          </button></>}
        {n > 0 && organizerIn && <MoreMenu trigger="dots" outlined ariaLabel="More for the selected photos" items={items} />}
      </div>
      {below && <div style={{ ...styles.notes, padding: '6px 24px 8px' }}>{sayIt}</div>}
      {n > 0 && !organizerIn && <div ref={setNotes} style={styles.notes} />}
      {n > 0 && sel.note && <div style={{ ...styles.notes, padding: '6px 24px 8px', fontSize: 13 }} role="alert"><span style={styles.amber}>{sel.note}</span></div>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  bar: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 24px', minHeight: 40, backgroundColor: 'var(--ff-surface)', borderBottom: '1px solid var(--ff-border)' },
  count: { flexShrink: 0, whiteSpace: 'nowrap', fontSize: 13, color: 'var(--ff-text-secondary)' },
  number: { color: 'var(--ff-text)' },
  amber: { backgroundColor: 'var(--ff-warning-bg)', color: 'var(--ff-warning-text)', borderRadius: 6, padding: '2px 8px' },   // what you can't see, and why something went away or isn't there
  say: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, color: 'var(--ff-text-secondary)' },
  whole: { display: 'inline-block', whiteSpace: 'normal' },
  fixed: { flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' },
  off: { opacity: 0.5, cursor: 'not-allowed' },
  done: { background: 'none', border: 'none', padding: '4px 8px', fontSize: 13, fontWeight: 700, color: 'var(--ff-text-secondary)', cursor: 'pointer', flexShrink: 0 },
  remove: { minWidth: 130, maxWidth: 230, display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' },
  cut: { overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
  notes: { backgroundColor: 'var(--ff-surface)', padding: '0 24px' },
  menuLine: { background: 'none', border: 'none', padding: '6px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer', textAlign: 'left', width: '100%', whiteSpace: 'nowrap' },
  inMenu: { margin: 0, padding: '6px 8px', fontSize: 13, color: 'var(--ff-text-secondary)', whiteSpace: 'normal', maxWidth: 240 }
}
