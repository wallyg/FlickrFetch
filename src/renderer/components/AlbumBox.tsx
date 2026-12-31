import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import Icon from '../ui/Icon'
import type { MapAlbumHit } from '../../shared/types'
import { searchFold } from '../../shared/straighten'
import { sharedStyles } from './PhotoGridShared'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { quietBtn } from '../ui/kit'
import { steps } from '../ui/arrowSteps'

// The album box used by the Map, On This Day, the Timeline and Photos › Summary: type to find an album, press it in the list to pick it, or go through the
// list with the arrow keys and press Return (3.48). A picked album stays in the list with a tick, so the press answers on the spot; press it again to take it
// off. The picks are also shown (as chips) by whoever uses the box. It only reads the local library list.
// `go`: a box that opens one album, with a button for it that says so when no album has that name (#516).

const LIST_HEIGHT = 260

export interface PickedAlbum { id: string; title: string }

export default function AlbumBox({ chosen, onToggle, minWidth = 200, inputRef, go }: { chosen: PickedAlbum[]; onToggle: (a: PickedAlbum) => void; minWidth?: number; inputRef?: React.Ref<HTMLInputElement>; go?: string }): React.JSX.Element {
  const [text, setText] = useState('')
  const [hits, setHits] = useState<MapAlbumHit[]>([])
  const [focus, setFocus] = useState(false)
  const [active, setActive] = useState(-1)   // the album the arrow keys are on
  const [shut, setShut] = useState(false)    // Esc closes the list until you type or press an arrow key
  const [problem, setProblem] = useState('')
  const typed = useDebouncedValue(text, DEBOUNCE.albumSearch)
  const [hitsFor, setHitsFor] = useState<string | null>(null)   // the words the list answers; until it answers what's typed, the arrow keys wait
  const waiting = useRef(0)                  // arrow presses made before the list was ready: 1 is the first album, -1 the last
  const textNow = useRef(text)               // what is typed now: an answer to earlier letters must not use up the presses
  textNow.current = text
  const list = useRef<HTMLDivElement | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const [up, setUp] = useState(false)        // no room under the box (it's the last thing on Photos › Summary): the list opens above it
  const id = useId()

  // The albums that match what is typed (looked up only while the box has focus)
  useEffect(() => {
    if (!focus) return
    let alive = true
    const answer = (h: MapAlbumHit[]): void => {
      if (!alive) return
      const now = textNow.current === typed, presses = now ? waiting.current : 0
      if (now) waiting.current = 0
      flushSync(() => { setHits(h); setHitsFor(typed); setActive(steps(presses, h.length)) })   // drawn at once, so the next press sees this list
    }
    void window.flickrAPI.getMapAlbums(typed).then(answer, () => answer([]))
    return () => { alive = false }
  }, [typed, focus])
  useEffect(() => { if (active >= 0) list.current?.children[active]?.scrollIntoView({ block: 'nearest' }) }, [active])

  const isOn = (albumId: string): boolean => chosen.some(a => a.id === albumId)
  const pick = (h: MapAlbumHit): void => { setProblem(''); if (go) { setText(''); setShut(true) } onToggle({ id: h.id, title: h.title }) }
  // Return, or the button: the album the arrow keys are on, or else the one with this name, or else the first with this in its name
  const open = async (): Promise<void> => {
    if (ready && active >= 0 && hits[active]) { pick(hits[active]); return }
    const moved = waiting.current
    waiting.current = 0
    if (!text.trim() && !moved) { if (go) setProblem('Type an album name first.'); return }
    try {
      const found = await window.flickrAPI.getMapAlbums(text)
      const hit = moved ? found[steps(moved, found.length)] : found.find(h => searchFold(h.title.trim()) === searchFold(text.trim())) ?? found[0]
      if (hit) pick(hit); else if (go) setProblem('No album has that name.')
    } catch { if (go) setProblem('Couldn’t look for that album. Try again.') }
  }
  const ready = hitsFor === text
  const showing = focus && !shut && hits.length > 0
  useLayoutEffect(() => { const b = box.current?.getBoundingClientRect(); if (showing && b) setUp(b.bottom + LIST_HEIGHT > window.innerHeight && b.top > LIST_HEIGHT) }, [showing])
  const onKey = (e: React.KeyboardEvent): void => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (hits.length > 0 || !ready)) {
      e.preventDefault(); setShut(false)
      if (!ready) { waiting.current += e.key === 'ArrowDown' ? 1 : -1; return }
      setActive(a => (e.key === 'ArrowDown' ? (a + 1) % hits.length : a <= 0 ? hits.length - 1 : a - 1))
    } else if (e.key === 'Enter') { e.preventDefault(); void open() }
    else if (e.key === 'Escape' && showing) { e.preventDefault(); e.stopPropagation(); setShut(true); setActive(-1) }
  }
  return (
    <div ref={box} style={{ position: 'relative' }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setActive(-1); waiting.current = 0 } }}>   {/* going on to the button keeps the album the arrow keys are on */}
      <div style={go ? styles.goRow : undefined}>
        <div className="ff-search" style={sharedStyles.searchGroup}>
          <input ref={inputRef} style={{ ...sharedStyles.searchInput, minWidth }} type="text" placeholder={chosen.length > 0 ? `${chosen.length} picked. Find another…` : 'Find an album…'} value={text} aria-label="Find an album"
            role="combobox" aria-expanded={showing} aria-controls={`${id}list`} aria-autocomplete="list" aria-activedescendant={showing && active >= 0 ? `${id}${active}` : undefined} aria-describedby={problem ? `${id}problem` : undefined}
            onChange={e => { setText(e.target.value); setShut(false); setProblem(''); setActive(-1); waiting.current = 0 }} onKeyDown={onKey} onFocus={() => { setFocus(true); setShut(false); setHitsFor(null) }} onBlur={() => setFocus(false)} />
        </div>
        {go && <button style={quietBtn} onClick={() => void open()}>{go}</button>}
      </div>
      {problem && <div id={`${id}problem`} role="alert" style={styles.problem}>{problem}</div>}
      {showing && (
        <div ref={list} id={`${id}list`} style={{ ...styles.suggest, ...(up ? styles.suggestUp : {}) }} role="listbox" aria-label="Albums" aria-multiselectable={go ? undefined : true}>
          {hits.map((h, i) => (
            <button key={h.id} id={`${id}${i}`} tabIndex={-1} style={{ ...styles.suggestItem, ...(i === active ? styles.suggestActive : {}), ...(isOn(h.id) ? styles.suggestOn : {}) }} role="option" aria-selected={go ? i === active : isOn(h.id)}
              onMouseDown={e => { e.preventDefault(); pick(h) }}>
              {!go && <span style={styles.tick} aria-hidden="true">{isOn(h.id) ? <Icon name="check" /> : ''}</span>}
              <span style={{ overflowWrap: 'anywhere', flex: 1, textAlign: 'left' }}>{h.title || '(no title)'}</span>
              <span style={styles.suggestCount}>{h.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  goRow: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  problem: { fontSize: 12, color: 'var(--ff-error-ink)', marginTop: 4 },
  suggest: { position: 'absolute', top: '100%', left: 0, marginTop: 2, zIndex: 'var(--ff-z-menu)', minWidth: 300, maxHeight: LIST_HEIGHT, overflowY: 'auto', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, boxShadow: 'var(--ff-shadow-menu)', padding: 4 },
  suggestUp: { top: 'auto', bottom: '100%', marginTop: 0, marginBottom: 2 },
  suggestItem: { display: 'flex', alignItems: 'center', width: '100%', gap: 8, textAlign: 'left', border: 'none', background: 'none', padding: '6px 8px', borderRadius: 6, fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer' },
  suggestActive: { background: 'var(--ff-warm)', outline: '1px solid var(--ff-blue)', outlineOffset: -1 },
  suggestOn: { background: 'var(--ff-tint)', color: 'var(--ff-pink-action)' },
  tick: { width: 14, flex: 'none', fontWeight: 700 },
  suggestCount: { color: 'var(--ff-text-secondary)', flex: 'none' }
}
