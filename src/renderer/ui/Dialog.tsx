import React, { useEffect, useId, useRef, useState } from 'react'
import { depthOf, isTopDialog, nextFocusIndex, popDialog, pushDialog } from './dialogStack'
import { viewerOver } from './viewerStack'

// The one shell for every dialog (#236): the dimmed backdrop, the card, and the behaviour a dialog must have.
//   - Esc closes the dialog on top (and only that one); clicking the backdrop closes it too.
//   - Focus moves into the dialog when it opens, Tab stays inside it (also when the focused button goes away), and focus goes back to where it was when it closes.
//   - Sizes: small 360 (a question), medium 480, wide 640 (Settings, long text), large 720; or give a width of your own.
// The dialog's own contents (header, body, buttons) stay in the component; use <CloseButton> in its header.

export type DialogSize = 'small' | 'medium' | 'wide' | 'large'
const WIDTH: Record<DialogSize, number> = { small: 360, medium: 480, wide: 640, large: 720 }
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** Esc closes this screen if it is the one on top (a dialog or a side panel). */
export function useEscapeToClose(onClose: () => void, active = true, onOpen?: (depth: number, id: number) => void): void {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    if (!active) return
    const id = pushDialog()
    onOpen?.(depthOf(id), id)
    // preventDefault marks the key as taken: a photo viewer behind this dialog may hear the same press after the dialog has gone (#399)
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && isTopDialog(id) && !viewerOver(id)) { e.preventDefault(); e.stopPropagation(); ref.current() } }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); popDialog(id) }
  }, [active])
}

export default function Dialog({ label, onClose, onBackdrop, size = 'medium', width, side = false, cardStyle, children }: {
  label: string                    // what a screen reader calls it
  onClose: () => void
  onBackdrop?: () => void          // a click outside the card; closes it unless this says otherwise (a card holding typed text asks first)
  size?: DialogSize
  width?: number | string          // instead of a size
  side?: boolean                   // a panel down the right side, as tall as the window (History)
  cardStyle?: React.CSSProperties  // what this dialog needs beyond the shell (padding, a fixed height, its own scrolling)
  children: React.ReactNode
}): React.JSX.Element {
  // Noted before the box is drawn: a box whose first field takes the keyboard by itself would otherwise remember that field, and closing it lost your place (Tess, 3.47)
  const opener = useRef(typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null)
  const field = useRef<HTMLElement | null>(null)
  const card = useRef<HTMLDivElement | null>(null)
  const downOnBackdrop = useRef(false)
  const labelId = useId()
  const [depth, setDepth] = useState(1)   // 1 for the first dialog open; each one opened over it sits one layer higher
  const me = useRef(0)
  useEscapeToClose(onClose, true, (d, id) => { setDepth(d); me.current = id })

  useEffect(() => {
    const before = opener.current
    const el = card.current
    if (el?.contains(document.activeElement)) field.current = document.activeElement as HTMLElement   // a field that took the keyboard by itself keeps it, also when React opens the box twice (dev)
    else (field.current && el?.contains(field.current) ? field.current : el)?.focus()
    // What opened it may be gone or off by now, such as Fix 12 titles… once they are fixed (#754): then the list's own link that says what was done,
    // or the button for edits at the top of the window, or your picture there (a box opened from its menu, smoke test 3.44). A screen still open under this
    // one, such as History, comes first: those are all behind it (Clara, 3.45)
    // Only one you can see: Health Check stays in the page while another screen shows, and a hidden button can't take the keyboard (Tess, 3.45)
    const seen = (n: HTMLElement): boolean => n.getClientRects().length > 0
    const first = (where: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(where)].find(seen)
    const home = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('[data-dialog]')].filter(o => o !== el && seen(o)).pop() ?? first('[data-focus-home]') ?? first('[data-focus-top]') ?? first('[data-focus-account]')
    return () => { (before && document.contains(before) && !before.matches(':disabled') && before !== document.body && seen(before) ? before : home())?.focus() }
  }, [])
  // When the focused button goes away (a screen inside the dialog changes, like Pause turning into Resume), focus comes back to the card instead of
  // dropping to the page, so the next Tab stays inside (#664, Clara 3.38)
  useEffect(() => {
    const el = card.current
    if (!el) return
    const onOut = (e: FocusEvent): void => {
      if (e.relatedTarget) return
      setTimeout(() => { if (card.current && document.activeElement === document.body) card.current.focus() }, 0)
    }
    el.addEventListener('focusout', onOut)
    return () => el.removeEventListener('focusout', onOut)
  }, [])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Tab' || !card.current || viewerOver(me.current)) return
    const items = [...card.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(n => n.offsetParent !== null)
    const at = items.indexOf(document.activeElement as HTMLElement)
    const to = nextFocusIndex(at, items.length, e.shiftKey)
    if (to < 0) { e.preventDefault(); card.current.focus(); return }
    // let the browser handle the ordinary steps; take over only at the two ends so focus cannot leave
    if ((!e.shiftKey && at === items.length - 1) || (e.shiftKey && (at <= 0))) { e.preventDefault(); items[to].focus() }
  }

  return (
    <div style={{ ...overlay, ...(side ? overlaySide : {}), zIndex: `calc(var(--ff-z-dialog) + ${depth})` }} onMouseDown={e => { downOnBackdrop.current = e.target === e.currentTarget }} onClick={e => { if (downOnBackdrop.current && e.target === e.currentTarget) (onBackdrop ?? onClose)() }} onKeyDown={onKeyDown}>
      <div ref={card} data-dialog role="dialog" aria-modal="true" aria-label={label} id={labelId} tabIndex={-1}
        style={{ ...cardBase, width: width ?? WIDTH[size], ...(side ? cardSide : {}), ...cardStyle }}>
        {children}
      </div>
    </div>
  )
}

const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'var(--ff-scrim)', zIndex: 'var(--ff-z-dialog)', display: 'flex', alignItems: 'center', justifyContent: 'center'
}
const overlaySide: React.CSSProperties = { alignItems: 'stretch', justifyContent: 'flex-end' }
const cardSide: React.CSSProperties = { height: '100vh', maxHeight: '100vh', borderRadius: 0, boxShadow: '-4px 0 24px var(--ff-shadow-soft)', display: 'flex', flexDirection: 'column' }
const cardBase: React.CSSProperties = {
  background: 'var(--ff-surface)', borderRadius: 12, maxWidth: '92vw', maxHeight: '90vh', boxShadow: '0 12px 40px var(--ff-shadow-strong)'
}
