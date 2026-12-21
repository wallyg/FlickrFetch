import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fieldBox, chipRemovable, smallBtn } from './kit'
import Icon from './Icon'
import { readTags, endsATag, addTypedTags, STRAY_QUOTE_NOTE } from '../../shared/tagEdit'

// The one tag box for the whole app (#315). Wherever you enter tags: type a tag and press Return, Tab or a comma and it becomes a chip; paste a
// list and each tag becomes a chip; Backspace on an empty box takes the last chip back; the cross on a chip removes it. Typing and pasting are read
// the same way (readTags in shared/tagEdit.ts): a space stays inside a tag ("golden gate" is one tag), a comma, semicolon, new line or tab ends one,
// and quotes only group words. Two entries that are the same tag on Flickr are added once, and the box says so.
//
// TagBox keeps its tags in a list. TagQueryBox (below) is the same box for a filter that keeps its tags as one comma-separated text.

export interface TagBoxProps {
  tags: string[]
  onChange: (tags: string[]) => void
  draft?: string                         // when given, the box shows this as the text being typed (the owner of the box can clear it)
  onDraft?: (draft: string) => void      // the text typed so far and not yet turned into a chip (a filter searches on it too)
  onSubmit?: () => void                  // Return pressed
  placeholder?: string
  ariaLabel?: string
  disabled?: boolean
  autoFocus?: boolean
  alsoHave?: readonly string[]           // tags that count as already there when two are compared (not shown)
  style?: React.CSSProperties
  bare?: boolean                         // no border of its own: it sits inside another box (the Tags box beside search, 3.37)
  oneLine?: boolean                      // chips stay on one line and scroll sideways, kept at the end; notes float below; Esc clears the typing, then leaves (the photo toolbars' Tags box, 3.37 UAT)
}

export function TagBox({ tags, onChange, draft: draftProp, onDraft, onSubmit, placeholder, ariaLabel, disabled, autoFocus, alsoHave, style, bare, oneLine }: TagBoxProps): React.JSX.Element {
  const [typed, setTyped] = useState('')
  const draft = draftProp ?? typed
  const [note, setNote] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const row = useRef<HTMLDivElement>(null)
  // One line (3.37 UAT): while you're in the box it opens taller over what's below, showing every tag with its ×; when you leave it, it folds back
  // to one line with the newest tags in view and "+N" for the ones scrolled out of sight, so you can tell they are there
  const [open, setOpen] = useState(false)
  // Folded, only whole tags show: the newest ones that fit, after a "+N" of its own for the rest, never a tag cut in half (3.37 UAT). Each tag's
  // width is noted while it shows (a new tag always shows, at the end), so the count can be worked out without drawing the hidden ones
  const [hidden, setHidden] = useState(0)
  const widths = useRef(new Map<string, number>())
  // The window or the tab changing size re-fits the folded box, not only a change to the tags (3.37 code review)
  const [, setRefit] = useState(0)
  useEffect(() => {
    const el = row.current
    if (!oneLine || !el) return
    let last = el.clientWidth
    const ro = new ResizeObserver(() => { if (el.clientWidth !== last) { last = el.clientWidth; setRefit(n => n + 1) } })
    ro.observe(el)
    return () => ro.disconnect()
  }, [oneLine])
  useLayoutEffect(() => {
    const el = row.current
    if (!oneLine || !el) return
    el.querySelectorAll<HTMLElement>('[data-chip]').forEach(c => { if (c.offsetWidth > 0) widths.current.set(c.dataset.chip ?? '', c.offsetWidth) })
    if (open) { if (hidden !== 0) setHidden(0); return }
    const room = el.clientWidth - 80 - 4   // the typing space keeps 80
    let used = 0, fit = 0
    for (let i = tags.length - 1; i >= 0; i--) {
      const w = (widths.current.get(tags[i]) ?? 120) + 4
      const pill = i > 0 ? 40 : 0   // a "+N" is needed once any tag is left out
      if (used + w + pill > room && fit > 0) break
      used += w; fit++
    }
    const next = tags.length - fit
    if (next !== hidden) setHidden(next)
  })
  const setDraft = (d: string): void => { setTyped(d); onDraft?.(d) }

  const add = (texts: string[]): void => {
    const read = texts.map(readTags)
    const typed = read.flatMap(r => r.tags)
    const stray = read.some(r => r.strayQuote) ? [STRAY_QUOTE_NOTE] : []
    if (typed.length === 0) { setNote(stray.join(' ')); return }
    const r = addTypedTags(tags, typed, alsoHave)
    if (r.list.length !== tags.length) onChange(r.list)
    setNote([...stray, ...r.notes].join(' '))
  }
  const commit = (): void => { const text = draft; setDraft(''); if (text.trim()) add([text]) }

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, ...(oneLine ? { position: 'relative', minHeight: 26 } : {}), ...style }}
      onFocus={oneLine ? () => setOpen(true) : undefined}
      onBlur={oneLine ? e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false) } : undefined}
      // Esc from a tag's × or "+N" leaves the box and folds it, as it does from the typing space (Clara, 3.37 UAT)
      onKeyDown={oneLine ? e => { if (e.key === 'Escape' && e.target !== input.current) { e.stopPropagation(); (e.target as HTMLElement).blur?.(); setOpen(false) } } : undefined}
    >
      <div ref={row} className={oneLine && !open ? 'ff-oneline' : undefined} style={{ ...(bare ? { ...styles.box, border: 'none', background: 'transparent', boxShadow: 'none' } : styles.box), ...(oneLine ? (open ? styles.opened : styles.oneLine) : {}) }} onClick={() => input.current?.focus()}>
        {oneLine && !open && hidden > 0 && (
          <button style={styles.more} aria-label={`${hidden} more ${hidden === 1 ? 'tag' : 'tags'}: show them all`} title="Show all the tags you typed" onMouseDown={e => { e.preventDefault(); input.current?.focus() }} onFocus={() => input.current?.focus()}>+{hidden}</button>
        )}
        {tags.map((t, i) => (
          <span key={t} data-chip={t} style={oneLine ? { ...styles.chip, ...styles.chipOneLine, ...(!open && i < hidden ? { display: 'none' } : {}) } : styles.chip} title={oneLine ? t : undefined}>
            {oneLine ? <span style={styles.chipText}>{t}</span> : t}
            {!disabled && <button style={styles.x} aria-label={`Remove ${t}`} title="Remove" onClick={e => {
              e.stopPropagation(); onChange(tags.filter(x => x !== t)); setNote('')
              // The keyboard stays in the box: on the next tag's ×, or the typing space when it was the last (Clara C6)
              if (oneLine) { const next = tags[i + 1]; setTimeout(() => (row.current?.querySelector<HTMLButtonElement>(next ? `[data-chip="${CSS.escape(next)}"] button` : 'input') ?? input.current)?.focus(), 0) }
            }}><Icon name="close" /></button>}
          </span>
        ))}
        <input
          ref={input}
          style={oneLine ? { ...styles.input, minWidth: 80 } : styles.input}
          value={draft}
          disabled={disabled}
          autoFocus={autoFocus}
          placeholder={tags.length === 0 ? placeholder : undefined}
          aria-label={ariaLabel ?? 'Tags'}
          autoComplete="off"
          spellCheck={false}
          onChange={e => {
            const v = e.target.value
            // a comma or semicolon finishes the tag before it, unless it is inside a quoted phrase ("Washington, D.C.")
            if (endsATag(v)) { setDraft(''); add([v]) } else { setDraft(v) }
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); onSubmit?.() }
            else if (e.key === 'Tab' && !e.shiftKey && draft.trim()) { e.preventDefault(); commit() }
            else if (e.key === 'Escape' && oneLine) { if (draft) { e.stopPropagation(); setDraft(''); setNote('') } else e.currentTarget.blur() }
            else if (e.key === 'Backspace' && draft === '' && tags.length) { onChange(tags.slice(0, -1)); setNote('') }
          }}
          onPaste={e => {
            const text = e.clipboardData.getData('text')
            if (!text) return
            e.preventDefault()
            const half = draft; setDraft(''); add([half, text])   // half-typed text is its own tag, not run into the pasted list
          }}
          onBlur={() => { if (draft.trim()) commit() }}
        />
      </div>
      {/* One line: the area that reads the note out is always there, so a screen reader hears it; open, the note sits under the open box, not on the typing line */}
      {oneLine
        ? <span role="status" style={note ? { ...styles.noteFloat, ...(open ? { top: 'calc(100% + 6px + ' + Math.max(0, (row.current?.offsetHeight ?? 26) - 26) + 'px)' } : {}) } : styles.srOnlyNote}>{note}</span>
        : note && <span style={styles.note}>{note}</span>}
    </div>
  )
}

const parseTags = (value: string): string[] => value.split(',').map(t => t.trim()).filter(Boolean)
const joinTags = (tags: string[], draft: string): string => [...tags, draft.trim()].filter(Boolean).join(', ')

/** The tag box for a filter that keeps its tags as one text, "paris, travel": the text always includes what is being typed, so a filter that searches as you type keeps working. `onTagsChange` fires only when a chip is added or removed (for a filter that searches on that, not on every key). */
export function TagQueryBox({ value, onChange, onTagsChange, onSubmit, placeholder, ariaLabel, minWidth = 160, style, bare, oneLine, chipsOnly }: {
  value: string; onChange: (value: string) => void; onTagsChange?: (value: string) => void; onSubmit?: () => void; placeholder?: string; ariaLabel?: string; minWidth?: number; style?: React.CSSProperties; bare?: boolean
  oneLine?: boolean
  chipsOnly?: boolean   // value holds the chips only, never the half-typed word: a tag counts once it becomes a chip (the photo toolbars, 3.37 UAT)
}): React.JSX.Element {
  const [tags, setTags] = useState<string[]>(() => parseTags(value))
  const [draft, setDraft] = useState('')
  // The latest of each, for the moments when the box changes both in one go
  const latest = useRef({ tags, draft })
  const shown = (t: string[], d: string): string => joinTags(t, chipsOnly ? '' : d)
  const update = (nextTags: string[], nextDraft: string): void => {
    const before = shown(latest.current.tags, latest.current.draft)
    latest.current = { tags: nextTags, draft: nextDraft }
    setTags(nextTags); setDraft(nextDraft)
    const now = shown(nextTags, nextDraft)
    if (!chipsOnly || now !== before) onChange(now)
  }
  // The filter changed the text itself (Clear all, a tag chosen on another screen): start from that
  useEffect(() => {
    if (value !== shown(latest.current.tags, latest.current.draft)) {
      const keep = chipsOnly && value !== ''   // Clear all empties the typing too
      latest.current = { tags: parseTags(value), draft: keep ? latest.current.draft : '' }; setTags(latest.current.tags); if (!keep) setDraft('')
    }
  }, [value])
  return (
    <TagBox
      tags={tags}
      onChange={next => { update(next, latest.current.draft); onTagsChange?.(joinTags(next, latest.current.draft)) }}
      draft={draft}
      onDraft={d => update(latest.current.tags, d)}
      onSubmit={onSubmit}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      style={{ minWidth, ...style }}
      bare={bare}
      oneLine={oneLine}
    />
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { ...fieldBox, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, padding: '2px 6px', minHeight: 26, boxSizing: 'border-box', cursor: 'text' },
  chip: { ...chipRemovable },
  x: { background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', display: 'inline-flex', alignItems: 'center' },
  input: { flex: 1, minWidth: 90, border: 'none', outline: 'none', background: 'transparent', color: 'var(--ff-text)', fontSize: 13, padding: '2px 0' },
  note: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  srOnlyNote: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' },
  oneLine: { flexWrap: 'nowrap', overflowX: 'auto', scrollbarWidth: 'none', whiteSpace: 'nowrap' },
  chipOneLine: { flex: 'none', maxWidth: 160 },
  // Open: the same box, taller, floating over what's below; every tag wraps onto as many lines as it needs. It starts where the box starts, inside the
  // field, so it never covers the "Tags" label, and a plain border: the field around it already shows the blue focus ring (#658)
  opened: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 'var(--ff-z-menu)' as unknown as number, flexWrap: 'wrap', overflowY: 'auto', maxHeight: 240, background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: 6, padding: '2px 6px', boxShadow: 'var(--ff-shadow-menu)' },
  more: { ...smallBtn, flex: 'none', borderRadius: 12, padding: '0 6px' },
  chipText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  // Floats under the box, so the toolbar row keeps its height; read out when it appears
  noteFloat: { position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 'var(--ff-z-menu)' as unknown as number, maxWidth: 320, whiteSpace: 'normal', fontSize: 12, color: 'var(--ff-text)', backgroundColor: 'var(--ff-surface)', outline: '1px solid var(--ff-border)', borderRadius: 6, padding: '6px 8px', boxShadow: 'var(--ff-shadow-menu)' }
}
