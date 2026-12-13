import React, { useEffect, useRef, useState } from 'react'
import { fieldBox, chipRemovable } from './kit'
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
}

export function TagBox({ tags, onChange, draft: draftProp, onDraft, onSubmit, placeholder, ariaLabel, disabled, autoFocus, alsoHave, style }: TagBoxProps): React.JSX.Element {
  const [typed, setTyped] = useState('')
  const draft = draftProp ?? typed
  const [note, setNote] = useState('')
  const input = useRef<HTMLInputElement>(null)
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, ...style }}>
      <div style={styles.box} onClick={() => input.current?.focus()}>
        {tags.map(t => (
          <span key={t} style={styles.chip}>
            {t}
            {!disabled && <button style={styles.x} aria-label={`Remove ${t}`} title="Remove" onClick={e => { e.stopPropagation(); onChange(tags.filter(x => x !== t)); setNote('') }}><Icon name="close" /></button>}
          </span>
        ))}
        <input
          ref={input}
          style={styles.input}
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
      {note && <span style={styles.note}>{note}</span>}
    </div>
  )
}

const parseTags = (value: string): string[] => value.split(',').map(t => t.trim()).filter(Boolean)
const joinTags = (tags: string[], draft: string): string => [...tags, draft.trim()].filter(Boolean).join(', ')

/** The tag box for a filter that keeps its tags as one text, "paris, travel": the text always includes what is being typed, so a filter that searches as you type keeps working. `onTagsChange` fires only when a chip is added or removed (for a filter that searches on that, not on every key). */
export function TagQueryBox({ value, onChange, onTagsChange, onSubmit, placeholder, ariaLabel, minWidth = 160, style }: {
  value: string; onChange: (value: string) => void; onTagsChange?: (value: string) => void; onSubmit?: () => void; placeholder?: string; ariaLabel?: string; minWidth?: number; style?: React.CSSProperties
}): React.JSX.Element {
  const [tags, setTags] = useState<string[]>(() => parseTags(value))
  const [draft, setDraft] = useState('')
  // The latest of each, for the moments when the box changes both in one go
  const latest = useRef({ tags, draft })
  const update = (nextTags: string[], nextDraft: string): void => {
    latest.current = { tags: nextTags, draft: nextDraft }
    setTags(nextTags); setDraft(nextDraft)
    onChange(joinTags(nextTags, nextDraft))
  }
  // The filter changed the text itself (Clear all, a tag chosen on another screen): start from that
  useEffect(() => {
    if (value !== joinTags(latest.current.tags, latest.current.draft)) { latest.current = { tags: parseTags(value), draft: '' }; setTags(latest.current.tags); setDraft('') }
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
    />
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { ...fieldBox, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, padding: '2px 6px', minHeight: 26, boxSizing: 'border-box', cursor: 'text' },
  chip: { ...chipRemovable },
  x: { background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', display: 'inline-flex', alignItems: 'center' },
  input: { flex: 1, minWidth: 90, border: 'none', outline: 'none', background: 'transparent', color: 'var(--ff-text)', fontSize: 13, padding: '2px 0' },
  note: { fontSize: 12, color: 'var(--ff-text-secondary)' }
}
