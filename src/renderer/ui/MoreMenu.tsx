import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { quietBtn, smallBtn } from './kit'

// The "More" button at the end of a screen's action group (#257): the one main action stays out front, everything else is one click away here.
// An item that is plain (label and click) closes the menu; anything else you put inside (an item that has its own note, such as "Open in Flickr's organizer")
// stays as you give it, and the menu stays open while its note is showing, until you click elsewhere or press Esc.
export interface MoreItem { key: string; label: string; onClick: () => void; disabled?: boolean; title?: string; hint?: string }   // hint: a few words in grey after the label, mostly to say why an item is off

export default function MoreMenu({ items = [], children, label = 'More', small = false }: { items?: MoreItem[]; children?: React.ReactNode; label?: string; small?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement | null>(null)
  const menuEl = useRef<HTMLDivElement | null>(null)
  const [place, setPlace] = useState<{ left: number; minWidth: number } | null>(null)   // null: lined up with the button's right edge (the usual)
  const [hot, setHot] = useState<string | null>(null)   // the item under the pointer or the keyboard, so you can see what you are about to pick
  // The menu opens under the button, lined up with its right edge. Near the left edge of a narrow panel that would push it out past the panel, where it
  // gets cut off, so it lines up with the button's left edge instead; and if it would then run out past the panel's right edge, it is pulled back in.
  // It is worked out when the menu opens, and again when the menu changes size (a note appears inside it) or the window does.
  useLayoutEffect(() => {
    if (!open) { setPlace(null); setHot(null); return }
    const m = menuEl.current, w = wrap.current
    if (!m || !w) return
    const measure = (): void => {
      let lo = 0, hi = window.innerWidth
      for (let el: HTMLElement | null = w.parentElement; el; el = el.parentElement) {
        if (getComputedStyle(el).overflowX !== 'visible') { const r = el.getBoundingClientRect(); lo = r.left; hi = r.right; break }
      }
      const gap = 4, btn = w.getBoundingClientRect()
      const kept = m.style.minWidth; m.style.minWidth = `${MENU_MIN}px`   // measure the menu at its natural width, whatever it was squeezed to before
      const width = m.offsetWidth
      m.style.minWidth = kept
      const next = ((): { left: number; minWidth: number } | null => {
        if (btn.right - width >= lo + gap) return null
        const minWidth = Math.min(MENU_MIN, hi - lo - gap * 2)
        const edge = Math.max(lo + gap, Math.min(btn.left, hi - gap - Math.min(width, minWidth)))
        return { left: edge - btn.left, minWidth }
      })()
      setPlace(prev => (prev === next || (prev && next && prev.left === next.left && prev.minWidth === next.minWidth) ? prev : next))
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
    <div ref={wrap} style={{ position: 'relative', display: 'inline-block' }}>
      <button style={{ ...(small ? smallBtn : quietBtn), display: 'inline-flex', alignItems: 'center', gap: 4 }} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {label} <Icon name="chevronDown" />
      </button>
      {open && (
        <div ref={menuEl} role="menu" style={place ? { ...styles.menu, right: 'auto', left: place.left, minWidth: place.minWidth } : styles.menu}>
          {items.map(it => (
            <button key={it.key} role="menuitem" style={hot === it.key && !it.disabled ? { ...styles.item, background: 'var(--ff-wash-hover)' } : styles.item} disabled={it.disabled} title={it.title} onMouseEnter={() => setHot(it.key)} onMouseLeave={() => setHot(null)} onFocus={() => setHot(it.key)} onBlur={() => setHot(null)} onClick={() => { setOpen(false); it.onClick() }}>{it.label}{it.hint && <span style={styles.hint}>{it.hint}</span>}</button>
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
  hint: { marginLeft: 8, fontSize: 12, color: 'var(--ff-text-secondary)' },
  item: { display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', borderRadius: 6, padding: '6px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer' },
  custom: { padding: '2px 4px' }
}
