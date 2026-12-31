import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { countOf as countWith } from '../../shared/counts'
import { useToTop } from '../hooks/useToTop'
import { createPortal } from 'react-dom'
import type { CleanupRuleState } from '../../shared/cleanupRules'
import { ruleById, logicOf } from '../../shared/cleanupRules'
import SelectBar, { tickRows } from './SelectBar'
import { planChanged, usePlanChanged } from '../ui/planBus'
import { forgetOverview } from './LibraryOverview'
import { askFineReason } from '../ui/fineReason'
import ReasonMenu, { filteredLine, reasonChosen, type ReasonLine } from '../ui/ReasonMenu'
import StatusDot from '../ui/StatusDot'
import { ALBUM_CONDITIONS } from '../../shared/healthChecks'
import type { AlbumCondition, AlbumItem, AlbumKind, AlbumListPage, AlbumSort, AlbumSummary, MisfitReason, PlanStatus } from '../../shared/types'
import { dash, SectionSwitch, RingParts, pctLabel, COLORS, statusFill } from './DashboardParts'
import type { RingPart } from './DashboardParts'
import { FitRow } from './AlbumFitRows'
import { kindChanged } from '../../shared/albumFitWords'
import Icon from '../ui/Icon'
import RowActions, { type RowPlace } from './RowActions'
import NotFlagged from './NotFlagged'
import SuggestedChange from './SuggestedChange'
import { StrayTitle } from './MarkedTitle'
import { useTagPeek } from './useTagPeek'
import RuleRail, { RailHead, RailRow, ListHead, SortBox, EmptyList, ALL_CLEAR_LINE } from './RuleRail'
import { listCount, fitCount, emptyKind } from '../ui/listCount'
import { quietBtn, primaryBtn, putAsideBtn, chip as kitChip, filterInput, selectBox, linkBtn, headingCard, faded } from '../ui/kit'
import { asButton } from '../ui/a11y'
import BatchEditButton from './BatchEditButton'
import BackToTop from '../ui/BackToTop'
import LoadFailed from './LoadFailed'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { useFineReasons, reasonLine, reasonsLine } from '../ui/useFineReasons'

// The Albums report in Health Check: photos that are in no album, and albums that look wrong (empty, one photo, no description,
// same title, in no collection), worked out from the local album list. Nothing here changes Flickr.

interface Props {
  onOpenAlbum: (id: string, title: string, items: number) => void   // Open in FlickrFetch: the album's own screen, with a way back here
  refreshKey: number       // changes when the library is rescanned or a check is switched
  onFullRescan: () => void // the albums are read as part of a Rebuild
  toolbarLeft?: HTMLElement | null   // where the Summary | Lists switch goes (the Health Check toolbar)
  stateOf: (id: string) => CleanupRuleState   // Off / Warning / Issue for each check
  openRequest?: { condition: 'misfit' | 'missing'; album: { id: string; title: string }; nonce: number } | null   // Photos asking for one album's rows (#819)
}

const PAGE = 100
const STATUSES: { key: PlanStatus; label: string }[] = [{ key: 'open', label: 'Open' }, { key: 'plan', label: 'In plan' }, { key: 'fine', label: 'Marked fine' }]
// The checks in the two groups of the summary and the rail
const ALBUM_GROUP_ALBUMS: AlbumCondition[] = ['names', 'empty', 'noCollection', 'oneItem', 'noDesc', 'dupTitle']
const ALBUM_GROUP_PHOTOS: AlbumCondition[] = ['noAlbum', 'misfit', 'missing']
// The same names as the (i) note (Paige, 3.37)
const NONE: ReadonlySet<string> = new Set()
const REASONS: [MisfitReason, string][] = [['date', 'Time'], ['place', 'Distance'], ['tag', 'Subject'], ['wrong', 'Wrong place'], ['double', 'Two places']]
const INFO = (c: AlbumCondition): { name: string; blurb: string } => {
  const r = ruleById(`albums:${c}`)
  return { name: r?.name ?? c, blurb: r?.blurb ?? '' }
}

export default function AlbumsPanel({ refreshKey, onFullRescan, toolbarLeft, stateOf, onOpenAlbum, openRequest }: Props): React.JSX.Element {
  const [summary, setSummary] = useState<AlbumSummary | null>(null)
  const [section, setSection] = useState<'overview' | 'lists'>('overview')
  const [condition, setCondition] = useState<AlbumCondition>('noAlbum')
  const [status, setStatus] = useState<PlanStatus>('open')
  const [sort, setSort] = useState<AlbumSort>('newest')
  const [reason, setReason] = useState<MisfitReason | ''>('')   // May not fit: show only one kind of reason
  const [reasons, setReasons] = useState<AlbumListPage['reasons']>(undefined)
  const [only, setOnly] = useState<{ id: string; title: string } | null>(null)   // the two fit checks: only this album's rows, from a card on Summary (#516)
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null)   // what a kind change did, or a mark that wasn't saved
  const [hot, setHot] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const typed = useDebouncedValue(search, search ? DEBOUNCE.typing : 0)   // typing waits a moment so every key does not search; clearing the box is at once
  const [rows, setRows] = useState<AlbumItem[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())   // rows ticked: for the plan, and for the batch editor on photo rows
  useEffect(() => { setSelected(new Set()) }, [condition, status, search, reason, only])   // ticks stay through a new sort (#487)
  const lastTick = useRef<string | null>(null)
  const fineWhy = useFineReasons(`albums:${condition}`, rows.flatMap(r => r.keys ?? [r.id]), status === 'fine')   // UX review 24
  const isFit = condition === 'misfit' || condition === 'missing'
  useEffect(() => { setReason('') }, [condition, status])
  useEffect(() => { setNote(null) }, [condition, status, only])
  const misfitLines = useMemo((): ReasonLine[] => reasons ? [{ value: '', label: 'All', count: reasons.all }, ...REASONS.map(([k, label]) => ({ value: k, label, count: reasons[k] }))] : [], [reasons])
  // Photos unchecked inside a row: every button leaves them out, the row's own and the bar's (#589). By row; a row forgets them when its photos change
  const [offOf, setOffOf] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map())
  const checkedKeys = (item: AlbumItem): string[] => { const off = offOf.get(item.id); return (item.keys ?? []).filter(k => !off?.has(k)) }
  const photosOf = (item: AlbumItem): string[] => item.keys?.map(k => k.split('|')[0]) ?? [item.id]
  const [total, setTotal] = useState(0)
  const [photos, setPhotos] = useState(0)   // the two fit checks: how many photos the rows hold
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const requestRef = useRef(0)
  const filterRef = useRef<HTMLInputElement | null>(null)
  const { showList, peekNode } = useTagPeek()
  useFindShortcut(!!toolbarLeft && section === 'lists', filterRef)

  const loadSummary = useCallback(async () => { try { setSummary(await window.flickrAPI.getAlbumSummary()) } catch { /* the counts stay as they were */ } }, [])
  useEffect(() => { void loadSummary() }, [loadSummary, refreshKey])

  useEffect(() => {
    if (!openRequest) return
    setCondition(openRequest.condition); setStatus('open'); setSearch(''); setOnly(openRequest.album); setSection('lists')
  }, [openRequest?.nonce])

  // If the chosen check gets switched off, move to one that is still on
  useEffect(() => {
    if (stateOf(`albums:${condition}`) !== 'off') return
    const next = ALBUM_CONDITIONS.find(c => stateOf(`albums:${c}`) !== 'off')
    if (next) setCondition(next)
  }, [condition, stateOf])

  const listKey = [condition, status, typed, sort, reason, only?.id ?? ''].join('|')
  const listRef = useToTop(listKey)
  const loaded = useRef({ key: '', count: 0 })   // how much of this list is loaded, so reading it again keeps your place
  useEffect(() => { loaded.current.count = rows.length }, [rows])
  const loadRows = useCallback(async (offset: number): Promise<void> => {
    const req = ++requestRef.current
    if (offset === 0) setLoading(true)
    setFailed(false)
    const limit = offset === 0 && loaded.current.key === listKey ? Math.min(500, Math.max(PAGE, loaded.current.count)) : PAGE
    try {
      const page = await window.flickrAPI.listAlbumItems({ condition, status, search: typed, sort, reason: condition === 'misfit' && reason ? reason : undefined, albumId: isFit ? only?.id : undefined, offset, limit })
      if (req !== requestRef.current) return
      loaded.current.key = listKey
      setPhotos(page.photos ?? 0)
      setRows(prev => (offset === 0 ? page.rows : [...prev, ...page.rows]))
      setTotal(page.total)
      if (page.reasons) setReasons(page.reasons)
      setLoading(false)
    } catch {
      if (req !== requestRef.current) return
      setFailed(true); setLoading(false)
    }
  }, [condition, status, typed, sort, reason, only])

  // Back from Summary to the same list, nothing changed: what's loaded stays, and so does your place (#679, 3.39 code review)
  const listsFor = useRef<{ load: unknown; refreshKey: unknown } | null>(null)
  useEffect(() => {
    if (!summary?.hasData || section !== 'lists') return
    if (listsFor.current?.load === loadRows && listsFor.current.refreshKey === refreshKey) return
    listsFor.current = { load: loadRows, refreshKey }
    void loadRows(0)
  }, [loadRows, refreshKey, section, summary?.hasData])

  // What an album is organised by decides how its photos are judged; the choice is kept on this computer
  // The keyboard, when a pressed button left with its row: the row now in its place, or the count line's box when none is left. A mouse keeps none of this
  const usingKeys = (): boolean => !!document.activeElement?.matches(':focus-visible')
  const keepKeys = (at: number): void => { requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body) return
    const left = listRef.current?.querySelectorAll<HTMLElement>('[data-fit-row] [data-f="pick"]')
    const el = left?.length ? left[Math.min(at, left.length - 1)] : filterRef.current
    el?.focus({ preventScroll: true }); if (left?.length) el?.scrollIntoView({ block: 'nearest' })
  }) }
  const changeKind = async (item: AlbumItem, kind: AlbumKind | 'auto'): Promise<void> => {
    const at = rows.indexOf(item), keyboard = usingKeys()
    const { albumId } = item, before = item.kindGuessed ? 'auto' as const : item.kind as AlbumKind, title = item.album?.title ?? ''
    try {
      const { left: gone, kind: now } = await window.flickrAPI.setAlbumKind({ albumId, kind }), left = gone[condition as 'misfit' | 'missing']
      setNote({ text: kindChanged(title, now, status === 'open' ? left : 0), undo: () => void (async () => {
        try { await window.flickrAPI.setAlbumKind({ albumId, kind: before }); setNote(null) } catch { setNote({ text: 'Couldn’t undo that. Try again.' }) }
        await afterMark()
      })() })
    } catch { setNote({ text: 'Couldn’t change how this album is judged. Try again.' }) }
    await afterMark()
    if (keyboard) keepKeys(at)
  }
  const afterMark = async (): Promise<void> => { forgetOverview(); await Promise.all([loadRows(0), loadSummary()]); planChanged('albums') }
  // Said when a mark wasn't saved: the row is still there, and nothing else would tell you (Clara, 3.48)
  const notSaved = (next: PlanStatus, was: PlanStatus, many: boolean): void => {
    const it = many ? 'them' : 'it'
    setNote({ text: `Couldn’t ${next === 'plan' ? `add ${it} to your plan` : next === 'fine' ? `mark ${it} fine` : was === 'plan' ? `take ${it} off your plan` : 'undo that'}. Try again.` })
  }
  // The two fit checks mark photos, not rows: the checked ones of the row that was pressed (#589)
  const markPhotos = async (item: AlbumItem, keys: string[], next: PlanStatus): Promise<void> => {
    const set = (status: PlanStatus): Promise<void> => window.flickrAPI.setAlbumStatus({ id: '', ids: keys, condition, status })
    const at = rows.indexOf(item), keyboard = usingKeys()
    setNote(null)
    try { await set(next) } catch { notSaved(next, item.status, keys.length > 1); return }
    setSelected(prev => { if (!prev.has(item.id)) return prev; const rest = new Set(prev); rest.delete(item.id); return rest })   // what stays on the row is what you left out, so it isn't selected any more
    if (next === 'fine') {
      const label = keys.length === 1 && item.keys?.length === 1 && item.isPhoto ? item.title || '(no title)' : keys.length === 1 ? `1 photo ${condition === 'misfit' ? 'in' : 'for'} ${item.album?.title || '(no title)'}` : ''
      askFineReason({ checkId: `albums:${condition}`, key: keys[0], keys, label, later: () => void markPhotos(item, keys, 'plan'),
        undo: () => void set(item.status).catch(() => notSaved('open', 'fine', false)).then(afterMark) })
    }
    await afterMark()
    if (keyboard) keepKeys(at)
  }

  const mark = async (item: AlbumItem, next: PlanStatus): Promise<void> => {
    setNote(null)
    try { await window.flickrAPI.setAlbumStatus({ id: item.id, condition, status: next }) } catch { notSaved(next, item.status, false); return }
    if (next === 'fine') askFineReason({ checkId: `albums:${condition}`, key: item.id, label: item.title || '(no title)', later: () => void mark(item, 'plan'),
      undo: () => void (async () => { await window.flickrAPI.setAlbumStatus({ id: item.id, condition, status: 'open' }); if (item.status === 'plan') await window.flickrAPI.setAlbumStatus({ id: item.id, condition, status: 'plan' }); await Promise.all([loadRows(0), loadSummary()]) })() })
    setRows(prev => prev.filter(r => r.id !== item.id))
    setSelected(prev => { if (!prev.has(item.id)) return prev; const next = new Set(prev); next.delete(item.id); return next })   // a row that left the list is no longer ticked
    setTotal(t => Math.max(0, t - 1))
    forgetOverview()
    await loadSummary()
    planChanged('albums')
  }
  // Everything ticked goes into the plan, or comes out of it
  const planTicked = async (next: 'open' | 'plan'): Promise<void> => {
    const ids = isFit ? rows.filter(r => selected.has(r.id)).flatMap(checkedKeys) : [...selected]
    setNote(null)
    try { await window.flickrAPI.setPlanItems({ report: 'albums', condition, ids, status: next }) } catch { notSaved(next, status, ids.length > 1); return }
    forgetOverview()
    setSelected(new Set())
    await Promise.all([loadRows(0), loadSummary()])
    planChanged('albums')
  }
  const ticksPlan = status === 'open' ? { label: 'Add to plan', run: () => void planTicked('plan') } : status === 'plan' ? { label: 'Remove from plan', run: () => void planTicked('open') } : undefined
  const tick = (id: string, on: boolean, shift: boolean): void => { const last = lastTick.current; setSelected(prev => tickRows(prev, rows.map(r => r.id), id, on, shift, last)); lastTick.current = id }
  // The Mac's spell checker answered after the counts had been given
  const spelled = useRef((): void => undefined)
  spelled.current = () => { forgetOverview(); void loadSummary(); if (condition === 'names') { if (section === 'lists') void loadRows(0); else listsFor.current = null } }
  useEffect(() => window.flickrAPI.onSpellingChecked(() => spelled.current()), [])
  usePlanChanged(['box'], () => { void loadSummary(); if (section === 'lists') void loadRows(0); else listsFor.current = null })   // read again on the way back

  // Names with an extra space are listed without the spell checker, so a list with rows in it says this too
  const spellingNote = condition !== 'names' || status !== 'open' || !summary?.spelling ? null
    : summary.spelling === 'checking' ? 'Still checking spelling. The list fills in when it’s done.' : 'Couldn’t reach your Mac’s spell checker, so this list isn’t complete. It tries again in a few minutes.'

  if (summary && !summary.hasData) {
    return (
      <div style={styles.empty}>
        <div style={styles.emptyTitle}>Your albums have not been read yet</div>
        <div style={styles.muted}>A Rebuild reads every album once, along with your photos. It takes a few minutes.</div>
        <button style={primaryBtn} onClick={onFullRescan}>Rebuild</button>
      </div>
    )
  }

  const albumHere = (item: AlbumItem): RowPlace[] => {
    const a = item.album
    return a ? [{ line: isFit ? 'Open album in FlickrFetch' : 'The album in FlickrFetch', button: 'Open album in FlickrFetch', inApp: true, go: () => onOpenAlbum(a.id, a.title, a.photos) }] : []
  }
  // Where each row is fixed, and the other places to look: a photo goes to Flickr's organizer, an album to its own page
  const rowPlaces = (item: AlbumItem): { fix: RowPlace; places: RowPlace[] } => {
    const page = (line: string, button: string, url: string, title?: string): RowPlace => ({ line, button, title, external: true, go: () => window.flickrAPI.openExternal(url) })
    if (!item.isPhoto) return { fix: page('The album on Flickr', 'Open on Flickr', item.flickrUrl), places: albumHere(item) }
    const photoHere: RowPlace = { line: 'The photo in FlickrFetch', button: 'Open photo in FlickrFetch', inApp: true, go: () => { const ids = [...new Set(rows.flatMap(photosOf))]; showList(ids, ids.indexOf(photosOf(item)[0]), INFO(condition).name, () => window.flickrAPI.openExternal(item.flickrUrl)) } }
    const places = [photoHere, ...albumHere(item), page('The photo on Flickr', 'Open on Flickr', item.flickrUrl)]
    return { fix: { line: "In Flickr's organizer", button: "Open in Flickr's organizer", key: item.id, ids: async () => [item.id] }, places }
  }
  // The two fit checks: the photo, when the row is one, and its album; each here and on Flickr
  const fitPlaces = (item: AlbumItem): RowPlace[] => {
    const alone = condition === 'misfit' && item.keys?.length === 1
    const page = (line: string, url: string, title?: string): RowPlace => ({ line, button: line, title, external: true, go: () => window.flickrAPI.openExternal(url) })
    return [
      ...(alone ? [{ line: 'Open photo in FlickrFetch', button: 'Open photo in FlickrFetch', inApp: true, go: () => { const ids = [...new Set(rows.flatMap(photosOf))]; showList(ids, ids.indexOf(photosOf(item)[0]), INFO(condition).name, () => window.flickrAPI.openExternal(item.flickrUrl)) } }] : []),
      ...albumHere(item), ...(alone ? [page('Open photo on Flickr', item.flickrUrl)] : []),
      page('Open album on Flickr', item.albumUrl, condition === 'misfit' ? "Opens the album's page on Flickr. Press Edit there to change the album or take the photo out." : undefined)
    ]
  }

  const row = summary?.rows.find(r => r.condition === condition)
  const switcher = <SectionSwitch section={section} onChange={setSection} />
  const open = (c: AlbumCondition): void => { setCondition(c); setStatus('open'); setSearch(''); setOnly(null); setSection('lists') }
  const countOf = (c: AlbumCondition): number => { const r = summary?.rows.find(x => x.condition === c); return r ? r.open + r.plan : 0 }   // the summary: everything still to fix, planned or not
  // The two fit checks count photos everywhere, each once, and say how many rows or albums hold them (#490)
  const countLine = (): string => {
    // A reason picked in the menu is named, as on the other lists (3.37 UAT)
    const chosen = condition === 'misfit' && reason && total > 0 ? ` · Reason: ${reasonChosen(misfitLines, reason)}` : ''
    return (isFit ? fitCount(photos, total, condition === 'misfit' ? 'row' : 'album', status) : listCount(total, rows[0]?.isPhoto ? 'photo' : 'album', status)) + chosen
  }
  const countShown = (c: AlbumCondition): number => { const r = summary?.rows.find(x => x.condition === c); return r?.open ?? 0 }   // the rail: what is open, outside the plan
  const unitOf = (c: AlbumCondition): string => (c === 'noAlbum' || c === 'misfit' || c === 'missing' ? 'photos' : 'albums')

  return (
    <div style={styles.wrap}>
      {peekNode}
      {toolbarLeft ? createPortal(switcher, toolbarLeft) : <div style={dash.switchRow}>{switcher}</div>}

      {section === 'overview' && (
        <div style={dash.wrap}>
          {!summary ? <div style={dash.card}><div style={dash.muted}>Counting…</div></div> : (
            <>
              {[
                { title: 'Your albums', whole: countWith(summary.albums, 'album'), g: summary.groups.albums, checks: ALBUM_GROUP_ALBUMS, unit: 'albums' },
                { title: 'Photos and their albums', whole: countWith(summary.photos, 'photo'), g: summary.groups.photos, checks: ALBUM_GROUP_PHOTOS, unit: 'photos' }
              ].map((grp, gi) => {
                const fineCount = Math.max(0, grp.g.total - grp.g.issue - grp.g.warning)
                const share = (n: number): number => (grp.g.total > 0 ? n / grp.g.total : 0)
                // Issue, Warning, No problems: the same order as the key and every other ring (Clara C3, 3.37)
                const parts: RingPart[] = [
                  { fraction: share(grp.g.issue), color: COLORS.open, n: grp.g.issue, short: 'issue', title: `${grp.g.issue.toLocaleString()} ${grp.unit} have an Issue` },
                  { fraction: share(grp.g.warning), color: COLORS.warn, n: grp.g.warning, short: 'warning', title: `${grp.g.warning.toLocaleString()} ${grp.unit} have a Warning` },
                  { fraction: share(fineCount), color: COLORS.fine, n: fineCount, short: 'no problems', title: `${fineCount.toLocaleString()} ${grp.unit} have no problems` }
                ]
                const live = grp.checks.filter(c => stateOf(`albums:${c}`) !== 'off').sort((x, y) => (stateOf(`albums:${x}`) === 'on' ? 0 : 1) - (stateOf(`albums:${y}`) === 'on' ? 0 : 1))
                const valueOf = (c: AlbumCondition): string => {
                  const r = summary.rows.find(x => x.condition === c)
                  if ((c === 'misfit' || c === 'missing') && r?.allPhotos !== undefined) return `${countWith(r.allPhotos, 'photo')}, in ${countWith(r.allAlbums ?? 0, 'album')}`
                  return `${countOf(c).toLocaleString()} ${unitOf(c) === 'photos' ? (countOf(c) === 1 ? 'photo' : 'photos') : (countOf(c) === 1 ? 'album' : 'albums')}`
                }
                return (
                  <div key={grp.title} style={{ ...dash.card, marginTop: gi === 0 ? 0 : 14 }}>
                    <h3 style={dash.cardTitle}>{grp.title} <span style={dash.hint}>{grp.whole}</span></h3>
                    <div style={dash.ringWrap}>
                      <RingParts label={pctLabel(1 - share(grp.g.issue))} parts={parts} active={gi === 0 ? hot : null} onActive={i => setHot(gi === 0 ? i : null)} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={styles.legendRow}>
                          <span><i style={{ ...styles.swatch, ...statusFill(COLORS.open) }} /><b>{grp.g.issue.toLocaleString()}</b> Issue</span>
                          <span><i style={{ ...styles.swatch, ...statusFill(COLORS.warn) }} /><b>{grp.g.warning.toLocaleString()}</b> Warning</span>
                          <span><i style={{ ...styles.swatch, ...statusFill(COLORS.fine) }} /><b>{fineCount.toLocaleString()}</b> No problems</span>
                        </div>
                        {live.length === 0 ? <div style={dash.muted}>Every check in this group is switched off (Tune checks).</div> : live.map(c => (
                          <div key={c} style={styles.checkRow} {...asButton(() => open(c))} title="Open this list">
                            <StatusDot issue={stateOf(`albums:${c}`) === 'on'} />
                            <span style={{ flex: 1, minWidth: 0 }}>{INFO(c).name}</span>
                            <span style={dash.muted}>{valueOf(c)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )
              })}
              {([['Albums with the most Issues', summary.issues], ['Albums with the most Warnings', summary.warnings]] as const).map(([title, list]) => list.length === 0 ? null : (
                <div key={title} style={{ ...dash.card, marginTop: 12 }}>
                  <h3 style={dash.cardTitle}>{title} <span style={dash.hint}>(press one to see its photos)</span></h3>
                  {list.map(b => (
                    <div key={`${b.condition}|${b.albumId}`} style={dash.item} {...asButton(() => { setCondition(b.condition); setStatus('open'); setSearch(''); setOnly({ id: b.albumId, title: b.title }); setSection('lists') })}>
                      <span>{b.title || '(no title)'}<span style={dash.pill}>{b.condition === 'missing' ? 'may be missing' : 'may not fit'}</span></span>
                      <span style={dash.muted}>{b.photos.toLocaleString()} photo{b.photos === 1 ? '' : 's'}</span>
                    </div>
                  ))}
                </div>
              ))}
            </>
          )}
        </div>
      )}
      {/* The lists stay built while Summary shows, only hidden, so going back to Lists keeps your place and scroll (#679) */}
      <div style={section === 'overview' ? { display: 'none' } : { display: 'contents' }}>
        <div style={styles.body}>
          <div style={styles.railCol}>
            <div style={styles.rail}>
              <RuleRail
                rules={ALBUM_CONDITIONS.map(c => ({ id: `albums:${c}`, name: INFO(c).name, count: countShown(c) }))}
                groups={[{ title: 'Your albums', ids: ALBUM_GROUP_ALBUMS.map(c => `albums:${c}`) }, { title: 'Photos and their albums', ids: ALBUM_GROUP_PHOTOS.map(c => `albums:${c}`) }]}
                stateOf={stateOf}
                selectedId={`albums:${condition}`}
                onSelect={id => { const c = id.slice(7) as AlbumCondition; setCondition(c); setStatus('open'); if (c !== 'misfit' && c !== 'missing') setOnly(null) }}
                offText="Every album check is switched off (Tune checks)."
              />
            </div>
            <div style={styles.rail}>
              <RailHead first>Show</RailHead>
              {STATUSES.map(st => <RailRow key={st.key} selected={status === st.key} label={st.label} count={row ? row[st.key] : 0} onSelect={() => setStatus(st.key)} />)}
              <RailHead>This list</RailHead>
              <button style={{ ...quietBtn, width: '100%' }} title="Save the rows shown as a spreadsheet" onClick={async () => { setSaved(await window.flickrAPI.saveAlbumCsv({ condition, status, search, sort, ...(condition === 'misfit' && reason ? { reason } : {}), ...(isFit && only ? { albumId: only.id } : {}) })) }}>Export this list</button>
              {condition === 'noAlbum' && (
                <div style={{ marginTop: 6 }}>
                  <BatchEditButton key={`${status}|${search}`} style={{ ...quietBtn, width: '100%' }}
                    getIds={() => window.flickrAPI.getAlbumPhotoIds({ condition, status, search, sort })} />
                </div>
              )}
              {saved && <div style={{ ...styles.muted, padding: '6px 8px 2px' }}>Saved to {saved.split('/').pop()} <button style={styles.linkBtn} onClick={() => window.flickrAPI.showInFinder(saved)}>Show in Finder</button></div>}
            </div>
          </div>

          <div style={styles.main}>
            {isFit && only && <div style={styles.statusRow}><button style={styles.statusChip} title="Show every album again" onClick={() => setOnly(null)}>In {only.title || '(no title)'} <Icon name="close" /></button></div>}
            <ListHead filter={<input ref={filterRef} style={{ ...filterInput, width: 240, minWidth: 160, flex: '1 1 216px', maxWidth: 240 }} placeholder={isFit ? 'Filter by title or album…' : 'Filter by title…'} value={search} onChange={e => setSearch(e.target.value)} aria-label={isFit ? 'Filter by title or album' : 'Filter by title'} />} sort={<span style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>{condition === 'misfit' && reasons && (
              <ReasonMenu value={reason} onChange={v => setReason(v as MisfitReason | '')} lines={misfitLines}
                note="Each count is the number of photos on this list with that reason. A photo with two reasons counts under each." />
            )}<SortBox<AlbumSort> value={sort} onChange={setSort} options={[
              { value: 'newest', label: condition === 'noAlbum' ? 'Newest taken first' : 'Newest first' },
              { value: 'oldest', label: condition === 'noAlbum' ? 'Oldest taken first' : 'Oldest first' },
              { value: 'title', label: 'Title A to Z' }, { value: 'titleDesc', label: 'Title Z to A' }]} /></span>} tip={logicOf(`albums:${condition}`)} count={loading && rows.length === 0 ? '' : countLine()}
              selectAll={{ ticked: isFit ? rows.filter(r => selected.has(r.id) && checkedKeys(r).length > 0).length : selected.size, shown: rows.length, onAll: () => setSelected(new Set(rows.map(r => r.id))), onNone: () => setSelected(new Set()) }}>{INFO(condition).blurb}</ListHead>

            {note && <div role="status" style={styles.note}><span>{note.text}</span>{note.undo && <button style={putAsideBtn} onClick={note.undo}>Undo</button>}</div>}
            {rows.length > 0 && spellingNote && <div role="status" style={{ ...styles.muted, padding: '0 0 8px' }}>{spellingNote}</div>}
            <div ref={listRef} style={styles.list}>
              {failed && rows.length === 0 ? <LoadFailed what="this list" onRetry={() => void loadRows(0)} />
                : loading && rows.length === 0 ? <div style={styles.muted}>Checking your albums…</div>
                : rows.length === 0 && isFit && only && !search && !reason && status === 'open' ? <EmptyList clear title={`Nothing to review in ${only.title || '(no title)'}`}><button style={quietBtn} onClick={() => setOnly(null)}>Show all albums</button></EmptyList>
                : rows.length === 0 && spellingNote ? <EmptyList>{spellingNote}</EmptyList>
                : rows.length === 0 ? ((k => k === 'clear' ? <EmptyList clear title="Nothing left to review">{ALL_CLEAR_LINE}</EmptyList>
                : <EmptyList>{k === 'filtered' ? filteredLine({ search, reason: !!(condition === 'misfit' && reason), album: isFit ? only?.title : undefined }) : k === 'plan' ? 'Nothing from this check is in your plan.' : 'Nothing marked fine yet.'}</EmptyList>)(emptyKind(status, !!search || !!(condition === 'misfit' && reason) || !!(isFit && only))))
                : rows.map(item => isFit && item.keys ? (
                  <FitRow key={item.id} item={item} check={condition === 'missing' ? 'missing' : 'misfit'} ticked={selected.has(item.id)} onTick={(on, shift) => tick(item.id, on, shift)} off={offOf.get(item.id) ?? NONE} onOff={keys => setOffOf(prev => new Map(prev).set(item.id, keys))}
                    onMark={(keys, next) => void markPhotos(item, keys, next)} onKind={kind => void changeKind(item, kind)} places={fitPlaces(item)} reason={status === 'fine' ? reasonsLine(item.keys.map(k => fineWhy[k])) : null} />
                ) : (
                  <div key={item.id} style={{ ...styles.card, ...(selected.has(item.id) ? styles.cardOn : {}) }}>
                    <input type="checkbox" style={styles.tick} checked={selected.has(item.id)} aria-label={`Select ${item.title || (item.isPhoto ? 'this photo' : 'this album')}`}
                      onClick={e => tick(item.id, e.currentTarget.checked, e.shiftKey)} onChange={() => undefined} />
                    {item.thumbUrl ? <img src={item.thumbUrl} alt="" loading="lazy" style={{ ...styles.thumb, ...faded(item.status) }} /> : <div style={{ ...styles.thumb, ...faded(item.status) }} />}
                    <div style={styles.cardBody}>
                      <div style={faded(item.status)}>
                      <div style={styles.title}>{item.stray ? <StrayTitle title={item.title} /> : item.title || '(no title)'}</div>
                      <div style={styles.muted}>{item.detail}</div>
                      {item.shouldRead && <div style={{ marginTop: 2 }}><SuggestedChange from={item.title.trim()} to={item.shouldRead} /><div style={styles.muted}>{item.why}</div></div>}
                      {status === 'fine' && reasonLine(fineWhy[item.id]) && <div style={{ ...styles.muted, marginTop: 2 }}>{reasonLine(fineWhy[item.id])}</div>}
                      {item.unflagged && <NotFlagged />}
                      </div>
                      <div style={styles.actions}>
                        <RowActions status={item.status} onStatus={next => void mark(item, next)} unflagged={item.unflagged} {...rowPlaces(item)} />
                      </div>
                    </div>
                  </div>
                ))}
              {failed && rows.length > 0 && <LoadFailed what="more" onRetry={() => void loadRows(rows.length)} />}
              {rows.length < total && <button style={styles.moreBtn} onClick={() => void loadRows(rows.length)}>Show more ({(total - rows.length).toLocaleString()} left)</button>}
              {(() => { const photoIds = (): string[] => [...new Set(rows.filter(r => selected.has(r.id)).flatMap(r => (r.keys ? checkedKeys(r).map(k => k.split('|')[0]) : [r.id])))]; const ofPhotos = condition === 'noAlbum' || isFit
                return <SelectBar count={ofPhotos ? photoIds().length : selected.size} unit={ofPhotos ? 'photo' : 'album'} shown={ofPhotos ? new Set(rows.flatMap(photosOf)).size : rows.length} ids={ofPhotos ? photoIds : undefined} plan={ticksPlan} onClear={() => setSelected(new Set())} onSelectAll={() => setSelected(new Set(rows.map(r => r.id)))} /> })()}
            </div>
            <BackToTop />
          </div>
        </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  empty: { padding: '60px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, textAlign: 'center', maxWidth: 520, margin: '0 auto' },
  emptyTitle: { ...headingCard },
  body: { flex: 1, minHeight: 0, display: 'flex', gap: 16, padding: '4px 24px 12px' },
  railCol: { width: 230, flexShrink: 0, alignSelf: 'flex-start', maxHeight: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 },
  rail: { flexShrink: 0, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 6 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  statusRow: { display: 'flex', marginBottom: 6, flexShrink: 0 },
  statusChip: { ...kitChip },
  note: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', flexShrink: 0, marginBottom: 8, padding: '8px 12px', borderRadius: 8, background: 'var(--ff-info-bg)', border: '1px solid var(--ff-info-line)', fontSize: 13, color: 'var(--ff-text)' },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 },
  card: { display: 'flex', gap: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 8, marginBottom: 8 },
  cardOn: { background: 'var(--ff-tint)' },   // a ticked row has the soft pink selected look (#487)
  tick: { alignSelf: 'flex-start', marginTop: 4, flexShrink: 0, cursor: 'pointer' },
  thumb: { width: 76, height: 76, borderRadius: 6, objectFit: 'cover', background: 'var(--ff-border)', flexShrink: 0 },
  cardBody: { flex: 1, minWidth: 0 },
  title: { ...headingCard, overflowWrap: 'anywhere' },
  actions: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  linkBtn: { ...linkBtn },
  moreBtn: { ...quietBtn, width: '100%', marginBottom: 12 },
  legendRow: { display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, color: 'var(--ff-text-secondary)', marginBottom: 6 },
  swatch: { display: 'inline-block', width: 10, height: 10, borderRadius: 4, marginRight: 6, verticalAlign: -1 },
  dot: { width: 8, height: 8, borderRadius: '50%', flex: 'none' },
  checkRow: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 0', borderTop: '1px solid var(--ff-warm)', fontSize: 14, cursor: 'pointer', color: 'var(--ff-text)' },
  reasonBox: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ff-text-secondary)' },
  reasonSelect: { ...selectBox }
}
