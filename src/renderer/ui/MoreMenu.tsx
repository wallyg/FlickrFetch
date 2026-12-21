import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { quietBtn, smallBtn } from './kit'

// The "More" button at the end of a screen's action group (#257): the one main action stays out front, everything else is one click away here.
// An item that is plain (label and click) closes the menu; anything else you put inside (an item that has its own note, such as "Open in Flickr's organizer")
// stays as you give it, and the menu stays open while its note is showing, until you click elsewhere or press Esc.
export interface MoreItem { key: string; label: string; onClick: () => void; disabled?: boolean; title?: string; hint?: string; node?: React.ReactNode; rule?: boolean; external?: boolean }   // node: your own entry in this place (the organizer button, which carries its own note); rule: a thin line before this item; external: an arrow after the label, for a line that leaves the app for the browser   // hint: a few words in grey after the label, mostly to say why an item is off

// The same menu can also hang off a tag (#310): `trigger` 'dots' or 'arrow' is a small icon button instead of the word, `faded` keeps it out of sight until the row is
// pointed at (it still shows when it has keyboard focus or the menu is open), and `openSignal` opens it from outside (a right-click on the tag). Pressing it never
// reaches the row or tag it sits on, so it does not tick the row or open the photos.
interface MenuProps { items?: MoreItem[]; children?: React.ReactNode; label?: string; small?: boolean; trigger?: 'button' | 'dots' | 'arrow'; faded?: boolean; openSignal?: number; ariaLabel?: string; offNote?: string; onOpen?: () => void }

export default function MoreMenu({ items = [], children, label = 'More', small = false, trigger = 'button', faded = false, openSignal = 0, ariaLabel, offNote, onOpen }: MenuProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  useEffect(() => { if (open) onOpen?.() }, [open])
  const [focused, setFocused] = useState(false)
  const [btnHot, setBtnHot] = useState(false)   // the pointer is on the small button: a gray square behind it says it is a button
  useEffect(() => { if (openSignal > 0 && !offNote) setOpen(true) }, [openSignal])   // offNote: the menu is off, and this says why (it stays visible so you can see it is there)
  useEffect(() => { if (offNote) setOpen(false) }, [offNote])
  const wrap = useRef<HTMLDivElement | null>(null)
  const menuEl = useRef<HTMLDivElement | null>(null)
  const [place, setPlace] = useState<{ left: number | null; minWidth: number; up: boolean } | null>(null)   // null: under the button, lined up with its right edge (the usual)
  const [hot, setHot] = useState<string | null>(null)   // the item under the pointer or the keyboard, so you can see what you are about to pick
  // The menu opens under the button, lined up with its right edge. Near the left edge of a narrow panel that would push it out past the panel, where it
  // gets cut off, so it lines up with the button's left edge instead; and if it would then run out past the panel's right edge, it is pulled back in.
  // It is worked out when the menu opens, and again when the menu changes size (a note appears inside it) or the window does.
  useLayoutEffect(() => {
    if (!open) { setPlace(null); setHot(null); return }
    const m = menuEl.current, w = wrap.current
    if (!m || !w) return
    const measure = (): void => {
      let lo = 0, hi = window.innerWidth, top = 0, bottom = window.innerHeight
      for (let el: HTMLElement | null = w.parentElement; el; el = el.parentElement) {
        if (getComputedStyle(el).overflowX !== 'visible') { const r = el.getBoundingClientRect(); lo = r.left; hi = r.right; top = r.top; bottom = r.bottom; break }
      }
      const gap = 4, btn = w.getBoundingClientRect()
      const kept = m.style.minWidth; m.style.minWidth = `${MENU_MIN}px`   // measure the menu at its natural width, whatever it was squeezed to before
      const width = m.offsetWidth
      m.style.minWidth = kept
      // Near the bottom of a list that scrolls (a tag row), the menu would run out of sight below it: it opens upward when there is room above
      const up = btn.bottom + gap + m.offsetHeight > bottom && btn.top - gap - m.offsetHeight >= top
      const next = ((): { left: number | null; minWidth: number; up: boolean } | null => {
        if (btn.right - width >= lo + gap) return up ? { left: null, minWidth: MENU_MIN, up } : null
        const minWidth = Math.min(MENU_MIN, hi - lo - gap * 2)
        const edge = Math.max(lo + gap, Math.min(btn.left, hi - gap - Math.min(width, minWidth)))
        return { left: edge - btn.left, minWidth, up }
      })()
      setPlace(prev => (prev === next || (prev && next && prev.left === next.left && prev.minWidth === next.minWidth && prev.up === next.up) ? prev : next))
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(m)
    window.addEventListener('resize', measure)
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure) }
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    const onDown = (e: MouseEvent): void => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown)
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('mousedown', onDown) }
  }, [open])
  return (
    <div ref={wrap} style={{ position: 'relative', display: 'inline-block' }} onClick={trigger === 'button' ? undefined : e => e.stopPropagation()}>
      {trigger === 'button'
        ? (
          <button style={{ ...(small ? smallBtn : quietBtn), display: 'inline-flex', alignItems: 'center', gap: 4 }} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
            {label} <Icon name="chevronDown" />
          </button>
        ) : (
          <button style={{ ...styles.iconBtn, ...(trigger === 'arrow' ? { width: 18, height: 18 } : { fontSize: 18 }), ...(!offNote && (btnHot || open) ? { background: 'var(--ff-wash-hover)', color: 'var(--ff-text)' } : {}), ...(offNote ? { opacity: 0.4, cursor: 'default' } : { opacity: faded && !open && !focused && !btnHot ? 0 : 1 }) }} onMouseEnter={() => setBtnHot(true)} onMouseLeave={() => setBtnHot(false)} aria-haspopup="menu" aria-expanded={open} aria-label={ariaLabel ?? label} aria-disabled={offNote ? true : undefined} title={offNote}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onClick={() => { if (!offNote) setOpen(o => !o) }}>
            <Icon name={trigger === 'dots' ? 'more' : 'chevronDown'} />
          </button>
        )}
      {open && (
        <div ref={menuEl} role="menu" data-open-menu style={place ? { ...styles.menu, ...(place.left === null ? {} : { right: 'auto', left: place.left }), ...(place.up ? { top: 'auto', bottom: 'calc(100% + 4px)' } : {}), minWidth: place.minWidth } : styles.menu}>
          {items.map(it => (
            <React.Fragment key={it.key}>
              {it.rule && <div role="separator" style={styles.rule} />}
              {it.node ?? (
                <button role="menuitem" style={hot === it.key && !it.disabled ? { ...styles.item, background: 'var(--ff-wash-hover)' } : styles.item} disabled={it.disabled} title={it.title} onMouseEnter={() => setHot(it.key)} onMouseLeave={() => setHot(null)} onFocus={() => setHot(it.key)} onBlur={() => setHot(null)} onClick={() => { setOpen(false); it.onClick() }}>{it.label}{it.external && <span aria-hidden style={{ marginLeft: 6 }}><Icon name="external" /></span>}{it.hint && <span style={styles.hint}>{it.hint}</span>}</button>
              )}
            </React.Fragment>
          ))}
          {children && <div style={styles.custom}>{children}</div>}
        </div>
      )}
    </div>
  )
}

const MENU_MIN = 220   // the menu is at least this wide

const styles: Record<string, React.CSSProperties> = {
  menu: {
    position: 'absolute', top: 'calc(100% + 4px)', right: 0, zIndex: 'var(--ff-z-menu)', minWidth: MENU_MIN,
    background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: 8, boxShadow: '0 4px 16px var(--ff-shadow-soft)', padding: 4,
    display: 'flex', flexDirection: 'column', gap: 2
  },
  iconBtn: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, padding: 0, border: 'none', borderRadius: 6, background: 'none', color: 'var(--ff-text-secondary)', cursor: 'pointer' },
  hint: { marginLeft: 8, fontSize: 12, color: 'var(--ff-text-secondary)' },
  item: { display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', borderRadius: 6, padding: '6px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer', whiteSpace: 'nowrap' },   // one line each; the menu grows to fit (Clara D8, 3.39)
  rule: { borderTop: '1px solid var(--ff-border)', margin: '2px 0' },
  custom: { padding: '2px 4px' }
}
