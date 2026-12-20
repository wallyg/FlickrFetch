import React, { useEffect, useRef, useState, type RefObject } from 'react'
import { quietBtn, fieldCompact } from './kit'
import { searchFold } from '../../shared/straighten'

// Find on this page (3.37 UAT): ⌘F on the one-photo page opens this bar, as in a browser or the My audits window. It looks only inside `root`, so
// words in the screen behind never count. Return finds the next match, Shift+Return the one before, ⌘G and ⇧⌘G do the same, Esc closes it. Matches
// ignore capitals and accents, as the search boxes do. They are marked with the browser's highlight ranges, so the page itself is never changed.

const HL = 'ff-find', HL_NOW = 'ff-find-now'
type Highlights = { set: (k: string, v: unknown) => void; delete: (k: string) => void }
const highlights = (): Highlights | null => (globalThis as unknown as { CSS?: { highlights?: Highlights } }).CSS?.highlights ?? null
const Highlight = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight

function findRanges(root: HTMLElement, text: string): Range[] {
  const want = searchFold(text)
  if (!want) return []
  const out: Range[] = []
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.parentElement && n.parentElement.closest('[data-ff-findbar], script, style') ? NodeFilter.FILTER_REJECT : n.parentElement?.getClientRects().length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
  })
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const raw = n.nodeValue ?? ''
    // Fold one character at a time so a match maps back to where it sits in the real text
    const folded: string[] = [], at: number[] = []
    for (let i = 0; i < raw.length; i++) { const f = searchFold(raw[i]); for (const c of f) { folded.push(c); at.push(i) } }
    const hay = folded.join('')
    for (let i = hay.indexOf(want); i !== -1; i = hay.indexOf(want, i + Math.max(1, want.length))) {
      const r = document.createRange()
      r.setStart(n, at[i]); r.setEnd(n, at[i + want.length - 1] + 1)
      out.push(r)
    }
  }
  return out
}

export default function FindBar({ root, onClose }: { root: RefObject<HTMLElement | null>; onClose: () => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [ranges, setRanges] = useState<Range[]>([])
  const [now, setNow] = useState(0)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { box.current?.focus() }, [])

  // Look again a moment after typing stops, and whenever the page under it changes (the next photo, the description loading)
  useEffect(() => {
    const el = root.current
    if (!el) return
    let wait: ReturnType<typeof setTimeout> | undefined
    let first = true
    // A new word starts at the first match; a change on the page keeps your place when it can (3.37 UAT: Return kept snapping back to match 1)
    const look = (): void => { clearTimeout(wait); wait = setTimeout(() => { const r = findRanges(el, text); setRanges(r); setNow(i => (first ? 0 : Math.min(i, Math.max(0, r.length - 1)))); first = false }, 200) }
    look()
    // The bar's own counter is inside the page it watches, so its changes are ignored
    const mo = new MutationObserver(list => { if (list.some(m => !(m.target instanceof Node && (m.target.nodeType === 1 ? (m.target as Element) : m.target.parentElement)?.closest('[data-ff-findbar]')))) look() })
    mo.observe(el, { childList: true, subtree: true, characterData: true })
    return () => { clearTimeout(wait); mo.disconnect() }
  }, [root, text])

  useEffect(() => {
    const hl = highlights()
    if (!hl || !Highlight) return
    hl.set(HL, new Highlight(...ranges))
    const cur = ranges[now]
    if (cur) { hl.set(HL_NOW, new Highlight(cur)); cur.startContainer.parentElement?.scrollIntoView({ block: 'nearest' }) } else hl.delete(HL_NOW)
    return () => { hl.delete(HL); hl.delete(HL_NOW) }
  }, [ranges, now])

  const step = (back: boolean): void => { if (ranges.length) setNow(i => (i + (back ? ranges.length - 1 : 1)) % ranges.length) }
  // ⌘G / ⇧⌘G while the bar is open, wherever the keyboard is
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') { e.preventDefault(); e.stopPropagation(); step(e.shiftKey) } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return (
    <div data-ff-findbar="" role="search" style={styles.bar}>
      <input
        ref={box} type="search" value={text} placeholder="Find on this page" aria-label="Find on this page" style={styles.input}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey) }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
        }}
      />
      <span role="status" style={styles.count}>{!text ? '' : ranges.length ? `${now + 1} of ${ranges.length}` : 'Not found'}</span>
      <button style={quietBtn} onClick={onClose}>Done</button>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  // Top middle of the box it's placed in (the photo), so it never covers Back, the title or Edit (3.37 UAT)
  bar: { position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 'var(--ff-z-menu)' as unknown as number, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, boxShadow: 'var(--ff-shadow-menu)', fontSize: 13 },
  input: { ...fieldCompact, width: 220 },
  count: { minWidth: 64, color: 'var(--ff-text-secondary)', fontSize: 12 }
}
