import SeparateTagName from '../ui/SeparateTagName'
import { isSeparateTag, useSeparateTags } from '../ui/separateTags'
import RenameCard from './RenameCard'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import { countOf } from '../../shared/counts'
import type { TagRow, TagLetterGroup, TagListQuery, TagTextOperator, TagMode } from '../../shared/types'
import EmptyState from './EmptyState'
import { ScanLine, ScanProgressCard } from './TagScanParts'
import { useTagScan } from '../hooks/useTagScan'
import { quietBtn, selectedOn, segGroup, segBtn, primaryBtn as mainBtn, fieldBox, selectBox, linkBtn, chip as kitChip, chipLabel, chipRemovable, chipCount as chipCountLook, headingCard } from '../ui/kit'
import BackToTop from '../ui/BackToTop'
import EditTagCard, { type EditTagStart } from './EditTagCard'
import TagMenu from './TagMenu'
import { useTagPeek, libraryPhotoIds } from './useTagPeek'
import BatchEditButton from './BatchEditButton'
import { tagsAsText, tagCountLine, selectedCountLine, noPhotosLine, COUNTED_ONCE } from '../../shared/tagText'
import { searchMisses, sameTag } from '../../shared/tags'
import { OPERATOR_LABELS, TAG_SORTS } from './tagListShared'

// The Tags tab: browse every tag you have used, narrow by letter or by typing, pick some,
// and jump to the photos that have them. Everything here reads the local tag index, so it is
// instant; Flickr is only asked when you build or refresh the index.

interface TagsPanelProps {
  active: boolean   // true while the Tags tab is the one on screen
  onViewPhotos: (tags: string[], mode: TagMode, select?: boolean) => void   // select: open with Select photos on (#655)
  onOpenCleanup: () => void   // the audit and the photo health report live in the Cleanup tab
}

const ROW_HEIGHT = 38
const CHIP_HEIGHT = 28
const CHIP_ROWS = 4   // selected tags shown before the rest scroll
const PAGE_SIZE = 200
const OVERSCAN = 8
const BIG_LIST = 250   // a letter with more tags than this offers the next letter level


// What the letter strip selection means as a list query.
// levels: [] = all; ['#'] = digits; ['other']; ['s'], ['s','t'], ['s','t','other'], ['s',''] ...
function levelsToQuery(levels: string[]): Partial<TagListQuery> {
  if (levels.length === 0) return {}
  // # opens a row of digits: ['#'] = all digit tags; ['#','5'] = tags starting with 5; ['#','5','0'] = starting 50...
  if (levels[0] === '#') return levels.length === 1 ? { digits: true } : levelsToQuery(levels.slice(1))
  // Other opens a row of writing systems; Accented Latin opens one more row by plain letter (é under e)
  if (levels[0] === 'other') {
    if (levels.length === 1) return { other: true }
    return { other: true, script: levels[1], ...(levels[1] === 'latin' && levels[2] ? { base: levels[2] } : {}) }
  }
  const last = levels[levels.length - 1]
  if (last === 'other') return { prefix: levels.slice(0, -1).join(''), afterPrefix: 'other' }
  if (last === '') return { text: levels.slice(0, -1).join(''), operator: 'exact' }
  return { prefix: levels.join('') }
}

// Hover text for the "N spellings" badge. Flickr doesn't say how often each spelling is used, so this is a plain list.
function spellingTip(row: TagRow): string {
  const shown = row.spellings.slice(0, 12)
  const more = row.spellings.length - shown.length
  return `Typed ${row.variants} ways:\n${shown.map(s => `• ${s}`).join('\n')}${more > 0 ? `\n…and ${more} more` : ''}`
}

// With two or more rows ticked a row's menu is off: its lines work on one tag, and the Edit in FlickrFetch… and Open in FlickrFetch buttons at the bottom work on the ticked ones
const SEVERAL_TICKED = 'This menu works on one tag, and several are selected. Use Edit in FlickrFetch… or Open in FlickrFetch in the bar at the bottom, or press Clear selection there.'

export default function TagsPanel({ active, onViewPhotos, onOpenCleanup }: TagsPanelProps): React.JSX.Element {
  const { status, progress, scanError, scanning, startScan, startFullRescan } = useTagScan()
  useSeparateTags(active)   // which tags get the Separate tag mark, read again each time Tags opens (#617)

  // Browse controls
  const [levels, setLevels] = useState<string[]>([])
  const [text, setText] = useState('')
  const [operator, setOperator] = useState<TagTextOperator>('contains')
  const [sort, setSort] = useState<TagListQuery['sort']>('alpha')
  const [includeMachine, setIncludeMachine] = useState(false)
  const [strips, setStrips] = useState<{ prefix: string; groups: TagLetterGroup[] }[]>([])

  // List (virtualized: only the visible rows are drawn; pages are fetched as you scroll)
  const [total, setTotal] = useState(0)
  const [version, setVersion] = useState(0)
  const pagesRef = useRef<Map<number, TagRow[]>>(new Map())
  const requestedRef = useRef<Set<number>>(new Set())
  const queryKeyRef = useRef(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewHeight, setViewHeight] = useState(480)

  // Selection (kept when the filter changes, so tags can be gathered from several letters)
  const [selected, setSelected] = useState<Map<string, string>>(new Map())   // clean name → display
  const [renameTag, setRenameTag] = useState<string | null>(null)   // the Edit on Flickr card, open for this tag (#660)
  const [editCard, setEditCard] = useState<EditTagStart | null>(null)   // the Edit tag card, open with these tags to replace, or to delete (#311, #309)
  const [selectMode, setSelectMode] = useState<TagMode>('any')
  const { show: showInViewer, peekNode } = useTagPeek()
  // A tag with a symbol Flickr keeps (a garbled "Yaxcabã¡") cannot be found by Flickr's search, so a ticked set that has one opens from the library list in the viewer
  const viewTicked = (): void => {
    const tags = [...selected.values()]
    if (tags.some(searchMisses)) showInViewer([...selected.keys()].map(k => [k]), selectMode, `Tags: ${tags.join(', ')}`, () => onViewPhotos(tags, selectMode))
    else onViewPhotos(tags, selectMode)
  }
  const [matchCount, setMatchCount] = useState<number | null>(null)
  const [shared, setShared] = useState(false)   // some photo has more than one of the selected tags
  // The bar under the selected tags (#379): the tags on their own line, up to four rows, and the buttons in a fixed place under them.
  // The organizer's note is drawn on a line of its own above the buttons, so it never pushes them.
  const chipsBox = useRef<HTMLDivElement>(null)
  const [moreTags, setMoreTags] = useState(false)
  const [noteHost, setNoteHost] = useState<HTMLDivElement | null>(null)

  // Copy (the ticked tags) and Copy all (everything the search and letter match) put tag names on the clipboard (#359). The note goes after a moment.
  const [copied, setCopied] = useState<{ at: 'ticked' | 'all'; note: string } | null>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(copyTimer.current), [])
  const copyTags = async (at: 'ticked' | 'all', names: () => string[] | Promise<string[]>): Promise<void> => {
    let note: string
    try {
      const tags = await names()
      await navigator.clipboard.writeText(tagsAsText(tags))
      note = `Copied ${tags.length.toLocaleString('en-US')} tag${tags.length === 1 ? '' : 's'}`
    } catch { note = 'Couldn’t copy. Try again.' }
    clearTimeout(copyTimer.current)
    setCopied({ at, note })
    copyTimer.current = setTimeout(() => setCopied(null), 3000)
  }

  // Cmd+F (Ctrl+F on Windows) jumps to the find box. The list only draws the rows on screen,
  // so the browser's own find couldn't see most tags anyway; this searches all of them.
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && findRef.current) {
        e.preventDefault()
        findRef.current.focus()
        findRef.current.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, status?.hasIndex])

  // ── Letter strips ──────────────────────────────────────────────────────────
  const ready = !!status?.hasIndex
  const resultsVersion = status?.lastScanAt ?? 0   // changes after a scan, so lists reload

  const query: TagListQuery = useMemo(() => {
    const base: TagListQuery = { sort, includeMachine }
    const t = text.trim()
    // Typed text narrows within the chosen letter. ("Just this tag" is already an exact match, so typed text wins there.)
    return { ...base, ...levelsToQuery(levels), ...(t ? { text: t, operator } : {}) }
  }, [levels, text, operator, sort, includeMachine])
  useEffect(() => { setCopied(null) }, [query, selected])
  // Selected tags the search or letter now hides: the tray and the line above the list say so, so a selection never drops out of sight (Clara, 3.32 UAT)
  const [hiddenTicks, setHiddenTicks] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (selected.size === 0 || (!text.trim() && levels.length === 0)) { setHiddenTicks(new Set()); return }
    let live = true
    const t = setTimeout(() => {
      void window.flickrAPI.tagsShownOf(query, [...selected.values()]).then(names => {
        if (!live) return
        const shown = new Set(names)
        setHiddenTicks(new Set([...selected.values()].filter(d => !shown.has(d))))
      }).catch(() => undefined)
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [query, selected, text, levels])   // a "Copied" note is about what was on screen then

  useEffect(() => {
    if (!ready) return
    let cancelled = false
    void (async () => {
      // One strip per chosen level (so you can step back up), plus one more for the next level
      // down when the chosen letter still holds a long list.
      const out: { prefix: string; groups: TagLetterGroup[] }[] = []
      let prefix = ''
      for (let depth = 0; ; depth++) {
        const groups = await window.flickrAPI.getTagGroups(prefix, includeMachine)
        out.push({ prefix, groups })
        const key = levels[depth]
        if (key === undefined) break
        const isLast = depth + 1 === levels.length
        const count = groups.find(g => g.key === key)?.count ?? 0
        if (depth === 0 && key === '#') { prefix = '#'; continue }               // a row of digits
        if (depth === 0 && key === 'other') { prefix = 'other'; continue }       // a row of writing systems
        if (levels[0] === 'other') {
          if (depth === 1 && key === 'latin' && (!isLast || count > BIG_LIST)) { prefix = 'other:latin'; continue }   // accented letters by plain letter
          break
        }
        if (!/^[a-z0-9]$/.test(key)) break
        if (isLast && count <= BIG_LIST) break
        prefix = levels[0] === '#' && depth === 1 ? key : prefix + key     // after the digit row, prefixes are the digits themselves
      }
      if (!cancelled) setStrips(out)
    })()
    return () => { cancelled = true }
  }, [ready, levels, includeMachine, resultsVersion])

  // ── List loading ───────────────────────────────────────────────────────────
  const fetchPage = useCallback(async (pageIndex: number, key: number, q: TagListQuery): Promise<void> => {
    if (requestedRef.current.has(pageIndex)) return
    requestedRef.current.add(pageIndex)
    try {
      const res = await window.flickrAPI.listTags({ ...q, offset: pageIndex * PAGE_SIZE, limit: PAGE_SIZE })
      if (key !== queryKeyRef.current) return
      // After a library update the old rows stay on screen until the new first page is here, then are all replaced (3.38 UAT: the list flashed empty
      // between queued edits)
      if (pageIndex === 0 && softRef.current) { softRef.current = false; pagesRef.current = new Map() }
      pagesRef.current.set(pageIndex, res.rows)
      if (pageIndex === 0) setTotal(res.total)
      setVersion(v => v + 1)
    } catch {
      requestedRef.current.delete(pageIndex)
    }
  }, [])

  const lastQueryRef = useRef<TagListQuery | null>(null)
  const softRef = useRef(false)
  useEffect(() => {
    if (!ready) return
    queryKeyRef.current++
    requestedRef.current = new Set()
    if (lastQueryRef.current === query && pagesRef.current.size > 0) {
      // Same search, newer library list (an update after a tag edit): keep the rows and the place in the list, and swap in the new rows when they arrive
      softRef.current = true
      void fetchPage(0, queryKeyRef.current, query)
      return
    }
    // New query: forget cached pages, go back to the top, fetch the first page
    lastQueryRef.current = query
    softRef.current = false
    pagesRef.current = new Map()
    setTotal(0)
    setVersion(v => v + 1)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    setScrollTop(0)
    void fetchPage(0, queryKeyRef.current, query)
  }, [ready, query, resultsVersion, fetchPage])

  // Fetch whichever pages the visible rows fall on
  const firstRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const lastRow = Math.min(Math.max(total - 1, 0), Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + OVERSCAN)
  useEffect(() => {
    if (!ready || total === 0) return
    for (let p = Math.floor(firstRow / PAGE_SIZE); p <= Math.floor(lastRow / PAGE_SIZE); p++) {
      void fetchPage(p, queryKeyRef.current, query)
    }
  }, [ready, total, firstRow, lastRow, query, fetchPage])

  // The list is measured each time its box appears: during a library update the scan card takes its place, and the box that comes back is a new
  // one, so watching the old one left the height at 0 and only the first 9 rows drawn (3.39, owner)
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null)
  const listRef = useCallback((el: HTMLDivElement | null): void => { scrollRef.current = el; setListEl(el) }, [])
  useEffect(() => {
    const el = listEl
    if (!el) return
    const measure = (): void => setViewHeight(el.clientHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [listEl])

  // ── Selection ──────────────────────────────────────────────────────────────
  // A finished edit that changed photos lets go of its tags in the tray at once, instead of after the list's update (3.30, UX review). Cancel, closing
  // before a change and Undo all keep them ticked, and any other tags you gathered stay.
  const untickEdited = (edited: string[]): void => setSelected(prev => {
    const next = new Map([...prev].filter(([, display]) => !edited.some(e => sameTag(e, display))))
    return next.size === prev.size ? prev : next
  })
  const toggle = (row: TagRow): void => {
    setSelected(prev => {
      const next = new Map(prev)
      if (next.has(row.name)) next.delete(row.name)
      else next.set(row.name, row.display)
      return next
    })
  }

  useEffect(() => {
    // The old count and wording go at once, so a switch of Any / All or of the selection never shows the last answer for a moment (#386)
    setMatchCount(null); setShared(false)
    if (selected.size === 0) return
    let cancelled = false
    const t = setTimeout(() => {
      // One read for the count and whether photos carry more than one of the tags (#386: it was one request per selected tag)
      window.flickrAPI.countTagPhotosShared([...selected.keys()], selectMode)
        .then(r => { if (!cancelled) { setMatchCount(r.count); setShared(r.shared) } })
        .catch(() => { if (!cancelled) { setMatchCount(null); setShared(false) } })
    }, 150)
    return () => { cancelled = true; clearTimeout(t) }
  }, [selected, selectMode, resultsVersion])

  // Whether the selected tags run past the rows shown, looked at again when they or the window change
  useLayoutEffect(() => {
    const box = chipsBox.current
    if (!box) { setMoreTags(false); return }
    const look = (): void => setMoreTags(box.scrollHeight > box.clientHeight + 2)
    look()
    const watch = new ResizeObserver(look)
    watch.observe(box)
    return () => watch.disconnect()
  }, [selected, resultsVersion])   // the bar is built again after a list update, so it's watched again then too (#386)

  // After the list is read again (Update now), a ticked tag that no longer has any photo (one you just replaced with Edit tag) is un-ticked,
  // so the next Edit tag does not open with tags that are gone
  const selectedNow = useRef(selected)
  selectedNow.current = selected
  const seenVersion = useRef(resultsVersion)
  useEffect(() => {
    if (seenVersion.current === resultsVersion) return
    seenVersion.current = resultsVersion
    const names = [...selectedNow.current.keys()]
    if (names.length === 0) return
    let cancelled = false
    void window.flickrAPI.tagsWithNoPhotos(names).then(gone => {
      if (cancelled || gone.length === 0) return
      setSelected(prev => { const next = new Map(prev); gone.forEach(g => next.delete(g)); return next })
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [resultsVersion])

  const pickLevel = (depth: number, key: string): void => {
    const current = levels[depth]
    // Clicking the chosen chip again steps back up one level
    if (current === key) setLevels(levels.slice(0, depth))
    else setLevels([...levels.slice(0, depth), key])
  }

  const onTextChange = (value: string): void => setText(value)

  // ── Rendering ──────────────────────────────────────────────────────────────
  if (!status) return <div style={styles.center}><span style={styles.muted}>Loading…</span></div>

  if (scanning) return <ScanProgressCard progress={progress} />

  if (!ready) {
    return (
      <div style={styles.center}>
        <EmptyState
          title="Build your library list"
          body={"Flickr can't list tags by letter or count them, so FlickrFetch reads your photos once and keeps the tags on this computer. It takes a few minutes for a big library, and afterward browsing is instant."}
        >
          <button style={styles.primaryBtn} onClick={() => void startScan('full')}>Scan my photos</button>
          {progress?.phase === 'cancelled' && <div style={styles.muted}>Scan canceled. Nothing was saved.</div>}
          {scanError && <div style={styles.error}>{scanError}</div>}
        </EmptyState>
      </div>
    )
  }

  const rows: React.ReactNode[] = []
  for (let i = firstRow; i <= lastRow && total > 0; i++) {
    const row = pagesRef.current.get(Math.floor(i / PAGE_SIZE))?.[i % PAGE_SIZE]
    const top = i * ROW_HEIGHT
    if (!row) {
      rows.push(<div key={`s${i}`} style={{ ...styles.row, top, opacity: 0.4 }}><span style={styles.muted}>…</span></div>)
      continue
    }
    const isSel = selected.has(row.name)
    rows.push(
      <div key={row.name} style={{ ...styles.row, top, ...(isSel ? styles.rowSelected : {}) }} onClick={() => toggle(row)}>
        <input type="checkbox" checked={isSel} readOnly style={styles.check} aria-label={`Select ${row.display}`} />
        {/* A tag Flickr keeps apart from its usual spelling is marked, with a label and a note (#617); otherwise the hover says how Flickr stores it (Paige, 3.38) */}
        {isSeparateTag(row.display)
          ? <span style={styles.tagName}><SeparateTagName tag={row.display} /></span>
          : <span style={styles.tagName} title={row.display === row.name ? row.name : `${row.display}. Flickr stores it as ${row.name}.`}>{row.display}</span>}
        {row.variants > 1 && (
          <span style={styles.variantChip} title={spellingTip(row)}>{row.variants} spellings</span>
        )}
        <span style={{ flex: 1 }} />
        <span style={styles.count}>{row.count.toLocaleString()} photo{row.count === 1 ? '' : 's'}</span>
        <TagMenu where="tags" tag={row.display} count={row.count} offNote={selected.size >= 2 ? SEVERAL_TICKED : undefined} onShow={() => onViewPhotos([row.display], 'any')} onEdit={setEditCard} onFlickr={() => setRenameTag(row.display)} onRemoveSome={() => onViewPhotos([row.display], 'any', true)} />
      </div>
    )
  }

  const stripLabel = (g: TagLetterGroup, depth: number): string => {
    if (g.key === '') return `${g.label} (just this)`
    if (depth === 0) return g.key === '#' ? '#' : g.key === 'other' ? 'Other' : g.key.toUpperCase()
    return g.key === 'other' ? 'Other' : g.label
  }

  return (
    <div style={styles.wrap}>
      <ScanLine status={status} scanError={scanError} onRefresh={() => void startScan('refresh')} onFullRescan={() => void startFullRescan()} />
      <div style={styles.hint}>
        Looking for typos, stuck-together names or photos with no description? <button style={styles.linkBtn} onClick={onOpenCleanup}>Open Health Check ›</button>
      </div>

      <div style={styles.controls}>
        <div className="ff-search" style={styles.searchGroup}>
          <select style={styles.select} aria-label="How to match" value={operator} onChange={e => setOperator(e.target.value as TagTextOperator)}>
            {(Object.keys(OPERATOR_LABELS) as TagTextOperator[]).map(op => <option key={op} value={op}>{OPERATOR_LABELS[op]}</option>)}
          </select>
          <input
            ref={findRef}
            style={styles.input}
            type="text"
            placeholder="Find tags (spaces don't matter)"
            aria-label="Find tags"
            value={text}
            onChange={e => onTextChange(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { setText(''); e.currentTarget.blur() } }}
          />
          {text && <button style={styles.clearX} onClick={() => setText('')} aria-label="Clear the search"><Icon name="close" /></button>}
        </div>
        <div style={styles.optionGroup}>
          <select style={styles.select} aria-label="Sort" value={sort} onChange={e => setSort(e.target.value as NonNullable<TagListQuery['sort']>)}>
            {TAG_SORTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <label style={styles.checkLabel} title={"Machine tags look like camera:make=canon.\nApps add them."}>
            <input type="checkbox" checked={includeMachine} onChange={e => setIncludeMachine(e.target.checked)} /> Machine tags
          </label>
          <button style={styles.editBtn} onClick={() => setEditCard({ from: [...selected.values()] })} title={"Replace a tag with other tags, on every photo that has it.\nYou see what will change first, and can undo it."}>Edit a tag in FlickrFetch…</button>
        </div>
      </div>

      {(
        <div style={styles.strips}>
          {strips.map((strip, depth) => (
            <div key={strip.prefix || 'root'} style={styles.stripRow}>
              {depth === 0 && (
                <button style={{ ...styles.chip, ...(levels.length === 0 ? styles.chipActive : {}) }} aria-pressed={levels.length === 0} onClick={() => setLevels([])}>All</button>
              )}
              {strip.groups.map(g => {
                const active = levels[depth] === g.key
                return (
                  <button
                    key={g.key || '_bare'}
                    style={{ ...styles.chip, ...(active ? styles.chipActive : {}) }}
                    aria-pressed={active}
                    onClick={() => pickLevel(depth, g.key)}
                    title={`${g.count.toLocaleString()} tag${g.count === 1 ? '' : 's'}`}
                  >
                    {stripLabel(g, depth)}
                    <span style={styles.chipCount}>{g.count.toLocaleString()}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      )}

      <div style={styles.listInfo}>
        {tagCountLine(total, text, operator, levels.length > 0)}
        {hiddenTicks.size > 0 && <span style={styles.muted}> · {countOf(hiddenTicks.size, 'selected tag isn’t', 'selected tags aren’t')} shown by this search</span>}
        {levels.length > 0 && strips.length === levels.length + 1
          ? <span style={styles.muted}> · pick the next letter above to narrow further</span> : null}
        {total > 0 && (
          <button style={{ ...styles.linkBtn, marginLeft: 12 }} onClick={() => void copyTags('all', () => window.flickrAPI.listTagNames(query))}
            title={"Copies the names of all these tags, separated by commas.\nNothing needs to be selected."}>
            {total === 1 ? 'Copy this tag' : `Copy all ${total.toLocaleString('en-US')}`}
          </button>
        )}
        {copied?.at === 'all' && <span role="status" style={{ marginLeft: 8 }}>{copied.note}</span>}
      </div>

      <div ref={listRef} style={styles.list} onScroll={e => setScrollTop(e.currentTarget.scrollTop)}>
        {total === 0 ? (
          <div style={styles.emptyList}>No tags match. Try fewer letters, or clear the search.</div>
        ) : (
          <div style={{ position: 'relative', height: total * ROW_HEIGHT }}>{rows}</div>
        )}
        <BackToTop />
      </div>

      {selected.size > 0 && (
        <div style={styles.tray}>
          <div ref={chipsBox} style={styles.trayChips}>
            {[...selected.entries()].map(([name, display]) => (
              <span key={name} style={hiddenTicks.has(display) ? { ...styles.selChip, borderStyle: 'dashed' } : styles.selChip} title={hiddenTicks.has(display) ? 'Selected, but not shown by this search' : undefined}>
                {display}
                <button style={styles.selChipX} aria-label={`Unselect the tag “${display}”`} title={`Unselect the tag “${display}”`} onClick={() => setSelected(prev => { const n = new Map(prev); n.delete(name); return n })}><Icon name="close" /></button>
              </span>
            ))}
          </div>
          {moreTags && <div style={styles.moreTags}>Scroll to see all {selected.size.toLocaleString('en-US')} tags.</div>}
          <div ref={setNoteHost} style={styles.trayNote} />
          <div style={styles.trayRow}>
            <div style={styles.trayInfo}>
              {selected.size > 1 && (
                <div style={styles.segGroup} role="group" aria-label="Which photos">
                  {(['any', 'all'] as TagMode[]).map(m => (
                    <button key={m} style={{ ...styles.seg, ...(selectMode === m ? styles.segActive : {}) }} aria-pressed={selectMode === m} title={m === 'any' ? 'Photos with at least one of these tags.' : 'Photos with every one of these tags.'} onClick={() => setSelectMode(m)}>{m === 'any' ? 'Any of these tags' : 'All of these tags'}</button>
                  ))}
                </div>
              )}
              {matchCount === 0
                ? <span role="status" style={styles.nonePill}>{noPhotosLine(selected.size, selectMode)}</span>
                : <span style={styles.muted} role="status" title={shared ? COUNTED_ONCE : undefined}>{countOf(selected.size, 'tag')} selected{matchCount === null ? '' : ` · ${selectedCountLine(matchCount, shared)}`}</span>}
              {copied?.at === 'ticked' && <span role="status" style={styles.muted}>{copied.note}</span>}
            </div>
            <div style={styles.trayActions}>
              <button style={styles.linkBtn} onClick={() => setSelected(new Map())}>Clear selection</button>
              <button style={styles.secondaryBtn} onClick={() => void copyTags('ticked', () => [...selected.values()])} title="Copies the names of the selected tags, separated by commas.">Copy</button>
              <BatchEditButton key={`${selectMode}|${[...selected.keys()].join('|')}`} style={matchCount === 0 ? { ...styles.organizerBtn, ...offLook } : styles.organizerBtn} noteHost={noteHost} off={matchCount === 0 ? `Nothing to open. ${noPhotosLine(selected.size, selectMode)}.` : undefined} getIds={() => libraryPhotoIds([...selected.keys()].map(k => [k]), selectMode)} />
              <button style={styles.secondaryBtn} onClick={() => setEditCard({ from: [...selected.values()] })} title={"Replace the selected tags with other tags, or delete them, on every photo that has them.\nYou see what will change first.\nTo edit on Flickr, select one tag and use its menu."}>Edit in FlickrFetch…</button>
              {/* Stays on when the library list counts none (#387): the list may be out of date, and this asks Flickr */}
              <button style={styles.primaryBtn} title={matchCount === 0 ? `${noPhotosLine(selected.size, selectMode)} in your library list, but it may be out of date. This asks Flickr.` : 'Shows these photos here in FlickrFetch.'} onClick={viewTicked}>Open in FlickrFetch</button>
            </div>
          </div>
        </div>
      )}
      {peekNode}
      {renameTag && <RenameCard tag={renameTag} onClose={() => setRenameTag(null)} />}
      {editCard && <EditTagCard initialFrom={editCard.from} initialTo={editCard.to} startDeleting={editCard.deleting} onlyPhoto={editCard.photo} onClose={edited => { setEditCard(null); if (edited) untickEdited(edited) }} />}
    </div>
  )
}

// A button with nothing to open is plainly gray, the same for both, and keeps its size so nothing moves
const offLook: React.CSSProperties = { background: 'var(--ff-grey-100)', color: 'var(--ff-text-muted)', border: '1px solid var(--ff-line-strong)', opacity: 1 }

const styles: Record<string, React.CSSProperties> = {
  editBtn: { ...quietBtn, padding: '4px 12px' },
  wrap: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: 'var(--ff-cream)', overflow: 'hidden' },
  center: { height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--ff-cream)' },
  header: { display: 'flex', alignItems: 'center', gap: '8px', padding: '12px 24px 6px', fontSize: '13px', color: 'var(--ff-text)' },
  headline: { fontSize: '14px' },
  muted: { color: 'var(--ff-text-secondary)', fontSize: '13px' },
  error: { color: 'var(--ff-error)', fontSize: '13px', maxWidth: '420px' },
  notice: { margin: '0 24px 6px', padding: '8px 12px', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: '8px', fontSize: '13px', color: 'var(--ff-text-secondary)' },
  hint: { margin: '0 24px 4px', padding: '6px 12px', background: 'var(--ff-info-bg)', border: '1px solid var(--ff-info-line)', borderRadius: '8px', fontSize: '13px', color: 'var(--ff-text-secondary)' },
  controls: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', padding: '6px 24px' },
  searchGroup: { display: 'flex', alignItems: 'center', gap: '6px', flex: '1 1 340px', maxWidth: '620px', position: 'relative' },
  optionGroup: { display: 'flex', alignItems: 'center', gap: '12px' },
  select: { ...selectBox },
  input: { ...fieldBox, flex: 1, padding: '6px 24px 6px 8px' },
  clearX: { position: 'absolute', right: '8px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ff-text-muted)', fontSize: '12px' },
  checkLabel: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '13px', color: 'var(--ff-text-secondary)', cursor: 'pointer' },
  strips: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '4px 24px 2px' },
  stripRow: { display: 'flex', flexWrap: 'wrap', gap: '4px' },
  chip: { ...kitChip, display: 'inline-flex', alignItems: 'baseline', gap: 4, padding: '2px 8px', fontWeight: 700 },
  chipActive: { ...selectedOn },
  chipCount: { ...chipCountLook },
  listInfo: { padding: '8px 24px 4px', fontSize: '13px', color: 'var(--ff-text-secondary)' },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', margin: '0 24px 12px', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: '8px' },
  emptyList: { padding: '40px', textAlign: 'center', color: 'var(--ff-text-secondary)', fontSize: '13px' },
  row: { position: 'absolute', left: 0, right: 0, height: ROW_HEIGHT, display: 'flex', alignItems: 'center', gap: '8px', padding: '0 12px', borderBottom: '1px solid var(--ff-warm)', cursor: 'pointer', boxSizing: 'border-box' },
  rowSelected: { background: 'var(--ff-tint)' },
  check: { margin: 0, pointerEvents: 'none' },
  tagName: { fontSize: '14px', fontWeight: 700, color: 'var(--ff-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '55%' },
  // Information, not a warning: gray, so it doesn't read as the amber Separate tag beside it, which means the opposite (Clara, 3.38)
  variantChip: { ...chipLabel, background: 'var(--ff-grey-100)', color: 'var(--ff-text-secondary)', border: '1px solid transparent' },
  count: { fontSize: '13px', color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  tray: { display: 'flex', flexDirection: 'column', padding: '8px 24px', background: 'var(--ff-surface)', borderTop: '1px solid var(--ff-border)' },
  trayChips: { display: 'flex', flexWrap: 'wrap', alignContent: 'flex-start', gap: '6px', maxHeight: CHIP_ROWS * CHIP_HEIGHT + (CHIP_ROWS - 1) * 6, overflowY: 'auto', scrollSnapType: 'y mandatory' },   // scrolling stops between rows, so no tag is sliced
  moreTags: { marginTop: '4px', fontSize: '12px', color: 'var(--ff-text-secondary)' },
  trayNote: { display: 'flex', justifyContent: 'flex-end' },
  trayRow: { display: 'flex', alignItems: 'flex-end', flexWrap: 'wrap', gap: '8px 12px', marginTop: '8px' },   // bottoms line up, so the buttons stay put if the text beside them takes two lines
  trayInfo: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 12px', flex: '1 1 340px', minWidth: 0, minHeight: 32, whiteSpace: 'nowrap' },   // its width does not depend on what is in it
  nonePill: { background: 'var(--ff-warning-bg)', color: 'var(--ff-warning-text)', borderRadius: 8, padding: '2px 12px', fontSize: '13px', fontWeight: 700 },
  trayActions: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '12px', marginLeft: 'auto' },
  organizerBtn: { ...quietBtn, padding: '4px 12px', minWidth: 215 },   // the same width while it says Opening…
  selChip: { ...chipRemovable, height: CHIP_HEIGHT, boxSizing: 'border-box', scrollSnapAlign: 'start' },
  selChipX: { background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ff-pink-action)', fontSize: '11px' },
  segGroup: { ...segGroup },
  seg: { ...segBtn },
  segActive: { ...selectedOn },
  primaryBtn: { ...mainBtn },
  secondaryBtn: { ...quietBtn, padding: '4px 12px' },
  linkBtn: { ...linkBtn, fontSize: '13px' },
  progressCard: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', width: '360px', padding: '24px', background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: '12px' },
  cardTitle: { ...headingCard },
  barTrack: { width: '100%', height: '8px', background: 'var(--ff-border)', borderRadius: '4px', overflow: 'hidden' },
  barFill: { height: '100%', background: 'var(--ff-pink)', transition: 'width 0.3s' }
}
