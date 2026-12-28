import React, { useEffect, useLayoutEffect, useRef } from 'react'
import BatchEditButton from './BatchEditButton'
import { quietBtn, doThisBtn, primaryBtn } from '../ui/kit'

// The tray for ticked rows on every Health Check list (#487): it sits at the bottom of the list, like the Tags list's, so ticking a row never pushes
// the rows down. It says how many are ticked (and, for tags, how many photos), and offers Add to plan (or Remove from plan), the ticked photos in
// Flickr's organizer (FlickrFetch changes nothing itself), Select all shown and Clear selection. Esc clears the ticks when no box is open on top.

export type TrayUnit = 'photo' | 'album' | 'tag' | 'name'   // name: Names broken into pieces, a row is several tags (#690)
const plural = (n: number, word: string): string => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

/** What the tray says it holds: "3 photos selected", "2 albums selected", "3 tags selected · 2,400 photos". */
export function trayCount(count: number, unit: TrayUnit, photos?: number | null): string {
  if (unit === 'tag' || unit === 'name') return `${plural(count, unit)} selected${photos === undefined || photos === null ? '' : ` · ${plural(photos, 'photo')}`}`
  return `${plural(count, unit)} selected`
}
/** The organizer button: how many photos it opens, when that is known. short: beside a Fix button, so both fit on one line in a window of the usual width. */
export const organizerLabel = (photos: number | null | undefined, short = false): string =>
  photos === null || photos === undefined ? "Open in Flickr's organizer" : `Open ${short ? photos.toLocaleString() : plural(photos, 'photo')} in Flickr's organizer`

/** Ticks a row, or with Shift every row from the last one ticked to this one (#487). */
export function tickRows(prev: ReadonlySet<string>, order: readonly string[], key: string, on: boolean, shift: boolean, last: string | null): Set<string> {
  const next = new Set(prev)
  const a = last === null ? -1 : order.indexOf(last), b = order.indexOf(key)
  const keys = shift && a >= 0 && b >= 0 ? order.slice(Math.min(a, b), Math.max(a, b) + 1) : [key]
  for (const k of keys) { if (on) next.add(k); else next.delete(k) }
  return next
}

// While a tray shows, things pinned to the window's bottom (the On This Day card, the Why? bar) sit above it, not behind it. Only a tray you can
// see counts: a list on another tab stays loaded with its ticks, and its tray is hidden with it.
function liftAboveTray(): void {
  const h = Math.max(0, ...[...document.querySelectorAll<HTMLElement>('[data-select-tray]')].map(t => t.offsetHeight))
  if (h > 0) document.documentElement.style.setProperty('--ff-tray-lift', `${h + 8}px`)
  else document.documentElement.style.removeProperty('--ff-tray-lift')
}

export default function SelectBar({ count, shown, onSelectAll, onClear, ids, plan, fix, unit = 'photo', photos }: {
  count: number; shown: number; onSelectAll: () => void; onClear: () => void
  ids?: () => string[] | Promise<string[]>          // the ticked photos; left out for a list of albums
  plan?: { label: string; run: () => void }         // Add to plan or Remove from plan for everything ticked
  fix?: { label: string; run: () => void; wait?: string }   // Fix 12 titles… (#372): the main button when there is one. wait: why these rows can't be fixed together, shown in its place
  unit?: TrayUnit
  photos?: number | null                            // photos the ticked rows cover, when it differs from the count (tags); null while counting
}): React.JSX.Element | null {
  const trayRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (count === 0) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[data-dialog]')) return
      if (!trayRef.current?.offsetParent) return   // a list on a tab you are not looking at keeps its ticks
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'checkbox' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return   // Esc in a text box is that box's own
      onClear()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [count, onClear])
  useLayoutEffect(() => {
    const el = trayRef.current
    if (!el) return
    liftAboveTray()
    const watch = new ResizeObserver(liftAboveTray); watch.observe(el)
    return () => { watch.disconnect(); queueMicrotask(liftAboveTray) }
  }, [count])
  if (count === 0) return null
  const photoCount = unit === 'photo' ? count : photos
  return (
    <div data-select-tray ref={trayRef} style={styles.tray}>
      <b role="status">{trayCount(count, unit, photos)}</b>
      {/* Said in words, not by a dimmed button whose reason only shows on hover (Clara, 3.43) */}
      <span style={{ flex: 1, minWidth: fix?.wait ? 200 : 0, color: 'var(--ff-text-secondary)' }} role={fix?.wait ? 'status' : undefined}>{fix?.wait}</span>
      <button style={styles.link} onClick={onClear} title="Esc also clears the selection">Clear selection</button>
      {count < shown && <button style={styles.link} onClick={onSelectAll}>Select all {shown.toLocaleString()} shown</button>}
      {plan && <button style={quietBtn} onClick={plan.run}>{plan.label}</button>}
      {ids && <BatchEditButton inline key={count} style={fix ? quietBtn : doThisBtn} label={organizerLabel(photoCount, !!fix)} getIds={async () => ids()} />}
      {fix && !fix.wait && <button style={primaryBtn} title="Shows every change first" onClick={fix.run}>{fix.label}</button>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  tray: { position: 'sticky', bottom: 0, zIndex: 'var(--ff-z-sticky)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', padding: '8px 12px', marginTop: 8, background: 'var(--ff-tint)', border: '1px solid var(--ff-border)', borderRadius: 8, boxShadow: '0 -4px 12px var(--ff-shadow-mid)', fontSize: 13, color: 'var(--ff-text)' },
  link: { background: 'none', border: 'none', padding: 0, color: 'var(--ff-blue)', fontSize: 12, cursor: 'pointer' }
}
