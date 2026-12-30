import React, { useMemo, useRef, useState } from 'react'
import { quietBtn, segGroup, segBtn, selectedOn, fieldBox } from '../ui/kit'
import Icon from '../ui/Icon'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { countOf } from '../../shared/counts'
import { TAG_SORTS, tagsToPick, type PickSort } from './tagListShared'

// The list in "Remove a tag from N photos" (#560), with a search and a sort (#747). The search matches the way the Tags screen does. Every tag on the
// photos can be found; only the first PICK_ROWS are drawn, because 5,000 photos can carry thousands of tags.
const PICK_ROWS = 1000
const SORTS = TAG_SORTS.filter((s): s is { value: PickSort; label: string } => s.value === 'count' || s.value === 'alpha')
let lastSort: PickSort = 'count'   // kept until the app closes, so taking off several tags doesn't mean picking the order each time

export default function PickTag({ tags, photos, onPick }: { tags: { tag: string; photos: number }[]; photos: number; onPick: (tag: string) => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [sort, setSort] = useState<PickSort>(lastSort)
  const find = useRef<HTMLInputElement>(null)
  useFindShortcut(true, find)
  const found = useMemo(() => tagsToPick(tags, text, sort), [tags, text, sort])
  const rows = found.slice(0, PICK_ROWS)
  const on = (n: number): string => (n === photos ? (n === 1 ? 'on it' : `on all ${n.toLocaleString('en-US')}`) : `on ${n.toLocaleString('en-US')} of ${photos.toLocaleString('en-US')}`)
  return (
    <>
      {tags.length > 1 && (
        <div style={styles.controls}>
          <div className="ff-search" style={styles.search}>
            <input ref={find} style={styles.input} type="text" placeholder="Find a tag" aria-label="Find a tag" value={text} onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape' && text) { e.stopPropagation(); setText('') } }} />
            {text && <button style={styles.clear} onClick={() => { setText(''); find.current?.focus() }} aria-label="Clear the search"><Icon name="close" /></button>}
          </div>
          <div style={segGroup} role="radiogroup" aria-label="Sort">
            {SORTS.map(s => <button key={s.value} role="radio" aria-checked={sort === s.value} style={{ ...segBtn, ...(sort === s.value ? selectedOn : {}) }} onClick={() => { lastSort = s.value; setSort(s.value) }}>{s.label}</button>)}
          </div>
        </div>
      )}
      <span role="status" style={styles.hint}>
        {found.length === 0 ? 'No tags match. Try fewer letters, or clear the search.'
          : found.length > rows.length ? `Showing the first ${rows.length.toLocaleString('en-US')} of ${countOf(found.length, 'tag')}. Search to find the rest.`
          : text.trim() ? `${countOf(found.length, 'tag')} found.` : ''}
      </span>
      <div role="radiogroup" aria-label="The tag to remove" style={{ ...styles.list, ...(tags.length > 6 ? { height: 240 } : {}) }}>
        {rows.map(t => <button key={t.tag} role="radio" aria-checked={false} style={styles.row} onClick={() => onPick(t.tag)}><span style={styles.name}>{t.tag}</span><span style={styles.count}>{on(t.photos)}</span></button>)}
      </div>
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  controls: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  search: { flex: '1 1 180px', position: 'relative', display: 'flex', alignItems: 'center' },
  input: { ...fieldBox, width: '100%', boxSizing: 'border-box', paddingRight: 24 },
  clear: { position: 'absolute', right: 8, background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--ff-text-muted)', fontSize: 12 },
  hint: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  // One height while you type, so the card doesn't jump as the list gets shorter
  list: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 240, overflowY: 'auto' },
  row: { ...quietBtn, flexShrink: 0, display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 12px', fontSize: 13, textAlign: 'left' },
  name: { minWidth: 0, overflowWrap: 'anywhere' },
  count: { flexShrink: 0, fontSize: 12, color: 'var(--ff-text-secondary)' }
}
