import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import { useToTop } from '../hooks/useToTop'
import { createPortal } from 'react-dom'
import type { CleanupRuleState } from '../../shared/cleanupRules'
import type { DuplicateSort, HealthCondition, HealthPhoto, HealthSort, HealthSummary, PlanStatus, WordOffer } from '../../shared/types'
import HealthOverview from './HealthOverview'
import { dash, SectionSwitch } from './DashboardParts'
import RuleRail, { RailHead, RailRow, ListHead, SortBox, EmptyList, ALL_CLEAR_LINE } from './RuleRail'
import { listCount, emptyKind } from '../ui/listCount'
import { countOf } from '../../shared/counts'
import { forgetOverview } from './LibraryOverview'
import { quietBtn, primaryBtn, selectedOn, filterInput, linkBtn, chip as kitChip, chipLabel, headingCard, faded } from '../ui/kit'
import BatchEditButton from './BatchEditButton'
import RowActions, { type RowPlace } from './RowActions'
import NotFlagged from './NotFlagged'
import { useTagPeek } from './useTagPeek'
import BackToTop from '../ui/BackToTop'
import LoadFailed from './LoadFailed'
import { ruleById, logicOf } from '../../shared/cleanupRules'
import SelectBar, { tickRows } from './SelectBar'
import { planChanged, usePlanChanged } from '../ui/planBus'
import DuplicatesList from './DuplicatesList'
import type { PickedAlbum } from './AlbumBox'
import { askFineReason } from '../ui/fineReason'
import ReasonMenu, { reasonLines, reasonChosen, filteredLine } from '../ui/ReasonMenu'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { HEALTH_CONDITIONS } from '../../shared/healthChecks'
import EditTextCard, { type TextTarget } from './EditTextCard'
import TextUndoLine from './TextUndoLine'
import AddTagsCard from './AddTagsCard'
import SuggestedChange from './SuggestedChange'
import MarkedTitle from './MarkedTitle'
import { FixAllButton, FixWordButton, sharedWord, TitleCheckCard, RecentChanges } from './TitleFixes'
import { EditQueueBox } from './EditQueue'
import { ROW_STATE, useTitlesInLine } from '../ui/editLine'
import { inQueue, wordInLine } from '../../shared/editLine'
import { useFixBoxOpen, useTitleFixes } from '../ui/titleFixes'
import { titlesWord, GOING } from '../../shared/titleBatch'
import type { TitlePreviewReply } from '../../shared/titleBatch'
import { TIDY_KINDS, TIDY_LABEL } from '../../shared/titleTidy'
import { titleChanges } from '../../shared/titleDiff'
import { saidAs } from '../../shared/titleSpelling'
import { backgroundSaves, markOf, useTextNews } from '../ui/textBus'
import { textFieldOf } from '../../shared/textEdit'
import { appended, nextUnsaved, oneStep, withSaved, afterUpdate, type Held } from '../../shared/textWalk'
import { doThisBtn, putAsideBtn } from '../ui/kit'
import { useFineReasons, reasonLine } from '../ui/useFineReasons'

// The Health view of the Tags tab: photos with missing or weak metadata, by problem, as a to-do list
// to fix. On the title and description lists the fix is made here, with Edit (#337); the others are fixed on Flickr.

interface HealthPanelProps {
  refreshKey: number       // changes when the library is rescanned
  onFullRescan: () => void // for libraries scanned before this report existed
  toolbarLeft?: HTMLElement | null   // where the Overview | Lists switch goes (the Cleanup toolbar)
  stateOf: (id: string) => CleanupRuleState   // Off / Warning / Issue for each check
  openRequest?: { condition: HealthCondition; year?: string; nonce: number } | null   // the front page asking for one list
  needsRebuild?: boolean   // the library list was built before 3.6, so some checks cannot count yet
  onShowOnMap?: (lat: number, lon: number) => void   // opens the app's own Map on a suggested place
  onTuneCheck?: (id: string, part?: string) => void   // opens Settings on one check in Tune checks (#515)
  albumRequest?: { id: string; nonce: number } | null   // an album's own page asking what's flagged in it (#819)
  onUpdate?: () => void   // updates the library, for an album that isn't in it yet
  onSeeFit?: (condition: 'misfit' | 'missing', album: PickedAlbum, byKey: boolean) => void   // opens Albums on one album's photos that may not fit, or may be missing
  onTurnOn?: (id: string, state: CleanupRuleState) => void   // switches a check back on, when a link asked for one that is off
}

// The left column groups the checks by what they are about (Issues first inside each group)
const PHOTO_GROUPS: { title: string; ids: string[] }[] = [
  { title: 'Titles and descriptions', ids: ['title', 'titleGarbled', 'titleSpelling', 'titleSpacing', 'titleNumber', 'description', 'descLink', 'descCopy', 'descMarkup', 'descTags'].map(c => `photos:${c}`) },
  { title: 'Tags', ids: ['tags', 'tagsOne', 'tagsMany'].map(c => `photos:${c}`) },
  { title: 'Dates', ids: ['dateFuture', 'dateAfterUpload', 'datePlaceholder'].map(c => `photos:${c}`) },
  { title: 'Who can see it', ids: ['mayBePrivate'].map(c => `photos:${c}`) },
  { title: 'Locations', ids: ['location', 'locNull', 'locVague', 'locFar', 'locTitle'].map(c => `photos:${c}`) },
  { title: 'Duplicates', ids: ['duplicates'].map(c => `photos:${c}`) }
]
const PAGE = 100
const STATUSES: { key: PlanStatus; label: string }[] = [{ key: 'open', label: 'Open' }, { key: 'plan', label: 'In plan' }, { key: 'fine', label: 'Marked fine' }]

const INFO = (c: HealthCondition): { name: string; blurb: string } => {
  const r = ruleById(`photos:${c}`)
  return { name: r?.name ?? c, blurb: r?.blurb ?? '' }
}
const CONDITIONS = HEALTH_CONDITIONS

export default function HealthPanel({ refreshKey, onFullRescan, toolbarLeft, stateOf, openRequest, needsRebuild, onShowOnMap, onTurnOn, onTuneCheck, albumRequest, onUpdate, onSeeFit }: HealthPanelProps): React.JSX.Element {
  const [summary, setSummary] = useState<HealthSummary | null>(null)
  const [section, setSection] = useState<'overview' | 'lists'>('overview')
  const [condition, setCondition] = useState<HealthCondition>('title')
  const [year, setYear] = useState('')   // set by clicking a cluster on the overview
  const [album, setAlbum] = useState<PickedAlbum | null>(null)   // only this album's photos, on every check, until you press its × (#516)
  const [albumSummary, setAlbumSummary] = useState<HealthSummary | null>(null)   // the left column's counts for that album
  const [search, setSearch] = useState('')
  const typed = useDebouncedValue(search, search ? DEBOUNCE.typing : 0)   // typing waits a moment so every key does not search; clearing the box is at once
  const [status, setStatus] = useState<PlanStatus>('open')
  const [planTick, setPlanTick] = useState(0)   // goes up when the Plan box changes the plan
  const [sort, setSort] = useState<HealthSort>('newest')
  const [reason, setReason] = useState('')   // No title or camera-file title, Unknown or default date: show only one kind
  const [reasons, setReasons] = useState<Record<string, number> | undefined>(undefined)
  const [dupSort, setDupSort] = useState<DuplicateSort>('gap')   // Possible duplicates is ordered its own way
  const [rows, setRows] = useState<HealthPhoto[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())   // photos ticked for the batch editor
  useEffect(() => { setSelected(new Set()) }, [condition, status, search, reason, year, album])   // ticks clear when the list changes, and stay through a new sort (#487)
  const lastTick = useRef<string | null>(null)
  const fineWhy = useFineReasons(`photos:${condition}`, rows.map(r => r.photoId), status === 'fine')   // UX review 24
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [publicNote, setPublicNote] = useState<{ what: string; left: number; takeBack: () => Promise<void>; photoId: string } | null>(null)   // May not be meant to be public: a tag (#373) or an album (#601) just said to be fine, with Undo
  const requestRef = useRef(0)
  const filterRef = useRef<HTMLInputElement | null>(null)
  const { showList, peekNode } = useTagPeek()   // Open in FlickrFetch: the viewer over this list, stepping through its rows
  // Titles and descriptions changed here (#337): the card that is open, and the rows saved since you came to this list
  const [editText, setEditText] = useState<TextTarget | null>(null)
  // No tags: Add tags… walks the list one photo at a time (#145). The list is taken as it is when the card opens, and saved rows stay put, saying
  // what was added, until you leave the list (Clara: nothing jumps under your pointer)
  const [addTags, setAddTags] = useState<{ list: HealthPhoto[]; at: number; total: number } | null>(null)
  const [added, setAdded] = useState<Record<string, string[]>>({})
  const [kept, setKept] = useState<Map<string, Held<HealthPhoto>>>(new Map())
  const keptRef = useRef(kept)
  const keep = (next: Map<string, Held<HealthPhoto>>): void => { keptRef.current = next; setKept(next) }
  const listKey = [condition, status, year, album?.id ?? '', typed, sort, reason, section].join('|')
  const [emptied, setEmptied] = useState(false)   // rows left this list here since it was opened: then an empty one isn't a search that found nothing (#751)
  useEffect(() => { keep(new Map()); setAdded({}); setEmptied(false) }, [listKey])
  const loaded = useRef({ key: '', count: 0 })   // how much of this list is loaded, so reading it again keeps your place
  const shown = withSaved(rows, kept)
  const shownRef = useRef(shown)
  shownRef.current = shown
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const totalRef = useRef(total)
  const leftList = useRef(0)   // photos taken out of what was read because they were saved: a walk reading on checks it did not change mid-read (#407)
  totalRef.current = total
  const walkFrom = useRef(0)
  const addedRef = useRef(added)
  addedRef.current = added
  // Add tags… reads on when it gets to the end of what is loaded (3.39 code review), so the walk covers the whole list. Read from a little before
  // where the loaded rows end, because photos given tags leave the list as the library list updates; rows already loaded are skipped.
  // Pages that hold only photos the walk already has are read past, until new ones turn up or the list ends.
  const moreForAddTags = async (have: ReadonlySet<string>): Promise<HealthPhoto[]> => {
    for (let offset = Math.max(0, rowsRef.current.length - Object.keys(addedRef.current).length); ; offset += PAGE) {
      const page = await window.flickrAPI.listHealthPhotos({ condition, status, search: typed, sort, year: year || undefined, album: album?.id, reason: REASON_MENU[condition] && reason ? reason : undefined, offset, limit: PAGE })
      const more = appended(rowsRef.current, page.rows)
      if (more.length > rowsRef.current.length) { rowsRef.current = more; setRows(more) }
      const fresh = page.rows.filter(r => !have.has(r.photoId))
      if (fresh.length || page.rows.length < PAGE || offset + PAGE >= page.total) return fresh
    }
  }
  useEffect(() => { loaded.current.count = rows.length }, [rows])
  useFindShortcut(!!toolbarLeft && section === 'lists', filterRef)   // Cmd+F while this list is showing goes to the Filter box

  const summaryAsk = useRef(0)   // only the latest answer counts, or one album's numbers could show beside another's list
  const loadSummary = useCallback(async () => {
    const mine = ++summaryAsk.current
    try {
      const [all, one] = await Promise.all([window.flickrAPI.getHealthSummary(), album ? window.flickrAPI.getHealthSummary(album.id) : null])
      if (mine !== summaryAsk.current) return
      setSummary(all); setAlbumSummary(one)
    } catch { /* the counts stay as they were */ }
  }, [album])
  // An album opened from Summary: on the check that was pressed, or the first with something to review in it
  const openAlbum = async (a: PickedAlbum, c?: HealthCondition): Promise<void> => {
    let first = c
    if (!first) {
      const s = await window.flickrAPI.getHealthSummary(a.id).catch(() => null)
      const order = PHOTO_GROUPS.flatMap(g => g.ids).filter(id => stateOf(id) !== 'off').map(id => id.slice(7) as HealthCondition)
      const has = (x: HealthCondition): boolean => (s?.rows.find(r => r.condition === x)?.open ?? 0) > 0
      first = order.find(x => stateOf(`photos:${x}`) === 'on' && has(x)) ?? order.find(has)
    }
    setNotHere(null); setAlbumSummary(null); setAlbum(a); setYear(''); setSearch(''); setReason(''); setStatus('open')
    if (first) setCondition(first)
    setSection('lists')
  }
  useEffect(() => { void loadSummary() }, [loadSummary, refreshKey])
  // See what's flagged, from an album's page (#819). One made since the last update isn't in the library: that is said, never "Nothing to review", and it
  // opens by itself once an update has brought it in
  const [notHere, setNotHere] = useState<{ id: string; why: 'new' | 'unread' | 'failed' } | null>(null)
  const albumAsk = useRef(0)
  const [finding, setFinding] = useState(!!albumRequest)   // until that album is open, not the whole library's list, which would show for a moment and change
  const lookUp = async (id: string): Promise<void> => {
    const mine = ++albumAsk.current
    const a = await window.flickrAPI.lookUpAlbum(id).catch(() => null)
    if (mine !== albumAsk.current) return
    setOffAsked(null)
    if (a?.known) { await openAlbum({ id: a.id, title: a.title }); if (mine === albumAsk.current) setFinding(false); return }
    setNotHere({ id, why: !a ? 'failed' : a.read ? 'new' : 'unread' }); setAlbum(null); setSection('lists'); setFinding(false)
  }
  useEffect(() => {
    if (!albumRequest) return
    setFinding(true)
    setRows([]); setTotal(0); setLoading(true)
    void lookUp(albumRequest.id)
  }, [albumRequest?.nonce])
  useEffect(() => { if (notHere) void lookUp(notHere.id) }, [refreshKey])
  // The album's own problems are on Albums, so a line here says how many and leads there
  const [ownFit, setOwnFit] = useState<{ id: string; misfit: number; missing: number } | null>(null)
  useEffect(() => {
    if (!album) { setOwnFit(null); return }
    if (!toolbarLeft) return   // read again each time Photos comes back: See them leads to Albums, where those photos get marked
    let alive = true
    void window.flickrAPI.lookUpAlbum(album.id).then(a => { if (alive) setOwnFit(a) }, () => { if (alive) setOwnFit(null) })
    return () => { alive = false }
  }, [album, refreshKey, !!toolbarLeft])

  // If the chosen check gets switched off, move to one that is still on
  useEffect(() => {
    if (stateOf(`photos:${condition}`) !== 'off') return
    const next = CONDITIONS.find(c => stateOf(`photos:${c}`) !== 'off')
    if (next) setCondition(next)
  }, [condition, stateOf])

  // The front page asks for one list. When that check is switched off, say so and offer to turn it on, rather than quietly showing another list (#351)
  const [offAsked, setOffAsked] = useState<HealthCondition | null>(null)
  useEffect(() => {
    if (!openRequest) return
    const off = stateOf(`photos:${openRequest.condition}`) === 'off'
    setOffAsked(off ? openRequest.condition : null)
    if (!off) setCondition(openRequest.condition)
    setStatus('open'); setYear(off ? '' : openRequest.year ?? ''); setAlbum(null); setNotHere(null); setSection('lists')
  }, [openRequest?.nonce])
  useEffect(() => {   // turned on: show the list that was asked for
    if (offAsked && stateOf(`photos:${offAsked}`) !== 'off') { setCondition(offAsked); setOffAsked(null) }
  }, [offAsked, stateOf])
  const turnOn = (c: HealthCondition): void => { const d = ruleById(`photos:${c}`)?.defaultState ?? 'optional'; onTurnOn?.(`photos:${c}`, d === 'off' ? 'optional' : d) }

  const refreshRef = useRef(refreshKey)
  refreshRef.current = refreshKey
  const editsLeft = useRef(false)   // a tag edit was running, paused or waiting when the list was last read (#741)
  const [readFor, setReadFor] = useState(refreshKey)   // the library update the list on screen was last read after (#741)
  const listRef = useToTop([condition, status, year, album?.id ?? '', typed, sort, reason].join('|'))
  const loadRows = useCallback(async (offset: number): Promise<void> => {
    if (condition === 'duplicates') { setRows([]); setTotal(0); setLoading(false); return }   // groups are read by DuplicatesList
    const req = ++requestRef.current, after = refreshRef.current
    if (offset === 0) setLoading(true)
    setFailed(false)
    const key = [condition, status, year, album?.id ?? '', typed, sort, reason].join('|')
    const limit = offset === 0 && loaded.current.key === key ? Math.min(500, Math.max(PAGE, loaded.current.count)) : PAGE
    try {
      const page = await window.flickrAPI.listHealthPhotos({ condition, status, search: typed, sort, year: year || undefined, album: album?.id, reason: REASON_MENU[condition] && reason ? reason : undefined, offset, limit })
      const left = offset === 0 && Object.keys(addedRef.current).length > 0 && await window.flickrAPI.getEditLine()
        .then(l => !!l && (l.now?.kind === 'tags' || inQueue(l).some(w => w.kind === 'tags'))).catch(() => false)
      if (req !== requestRef.current) return
      loaded.current.key = key
      setRows(prev => (offset === 0 ? page.rows : appended(prev, page.rows)))
      setTotal(page.total)
      setReasons(page.reasons)
      if (reason && page.reasons && !(reason in page.reasons)) setReason('')   // a kind turned off in Tune checks is not in the menu any more
      setLoading(false)
      if (offset === 0) { editsLeft.current = left; setReadFor(after) }
    } catch {
      if (req !== requestRef.current) return
      setFailed(true); setLoading(false)
    }
  }, [condition, status, year, album?.id, typed, sort, reason])
  // A tag said to be fine to be public: its photos leave the list at once, with a line saying how many and an Undo (#373)
  // The pressed row stays where it is with the note and Undo, and the list keeps how far it was opened (Clara C5); the others it clears leave
  const publicOk = async (p: HealthPhoto, what: string, set: (ok: boolean) => Promise<void>): Promise<void> => {
    const before = total
    const at = shownRef.current.findIndex(r => r.photoId === p.photoId)
    if (at >= 0) keep(new Map(keptRef.current).set(p.photoId, { row: p, at }))
    await set(true)
    const page = await window.flickrAPI.listHealthPhotos({ condition, status, search: typed, sort, year: year || undefined, album: album?.id, reason: REASON_MENU[condition] && reason ? reason : undefined, offset: 0, limit: 1 })   // the same filters as the list, so the count is right (code review)
    setPublicNote({ what, left: Math.max(0, before - page.total), takeBack: () => set(false), photoId: p.photoId })
    await Promise.all([loadRows(0), loadSummary()])
  }
  useEffect(() => { setReason(''); setPublicNote(null) }, [condition, status])
  const reasonMenuLines = useMemo(() => REASON_MENU[condition] && reasons
    ? reasonLines(reasons, { reasons: REASON_MENU[condition]!.options.map(([k]) => k).filter(k => k in reasons), labels: Object.fromEntries(REASON_MENU[condition]!.options) }) : [], [condition, reasons])

  useEffect(() => {
    if (summary && !summary.hasData) return
    if (!finding) void loadRows(0)
  }, [loadRows, refreshKey, summary?.hasData, finding])

  const mark = async (p: HealthPhoto, next: PlanStatus): Promise<void> => {
    await window.flickrAPI.setHealthStatus({ photoId: p.photoId, condition, status: next })
    if (keptRef.current.has(p.photoId)) { const rest = new Map(keptRef.current); rest.delete(p.photoId); keep(rest) }   // it leaves the list like any other
    if (next === 'fine') askFineReason({ checkId: `photos:${condition}`, key: p.photoId, label: p.title || '(no title)', later: () => void mark(p, 'plan'),
      undo: () => void (async () => { await window.flickrAPI.setHealthStatus({ photoId: p.photoId, condition, status: 'open' }); if (p.status === 'plan') await window.flickrAPI.setHealthStatus({ photoId: p.photoId, condition, status: 'plan' }); forgetOverview(); await Promise.all([loadRows(0), loadSummary()]) })() })
    forgetOverview()
    setRows(prev => prev.filter(r => r.photoId !== p.photoId)); setEmptied(true)
    setSelected(prev => { if (!prev.has(p.photoId)) return prev; const next = new Set(prev); next.delete(p.photoId); return next })   // a photo that left the list is no longer ticked
    setTotal(t => Math.max(0, t - 1))
    // A spelling accepted (or taken back) moves every photo whose title has it, not only this one
    if (condition === 'titleSpelling' && (next === 'fine' || p.status === 'fine')) { setSelected(new Set()); await loadRows(0) }
    await loadSummary()
    planChanged('photos')
  }
  // Everything ticked goes into the plan, or comes out of it
  const planTicked = async (next: 'open' | 'plan'): Promise<void> => {
    await window.flickrAPI.setPlanItems({ report: 'photos', condition, ids: [...selected], status: next })
    forgetOverview()
    keep(new Map([...keptRef.current].filter(([id]) => !selected.has(id))))
    setSelected(new Set()); setPlanTick(t => t + 1)
    await Promise.all([loadRows(0), loadSummary()])
    planChanged('photos')
  }
  const ticksPlan = status === 'open' ? { label: 'Add to plan', run: () => void planTicked('plan') } : status === 'plan' ? { label: 'Remove from plan', run: () => void planTicked('open') } : undefined
  // A slow spell check finished: the counts, and this list if it is that one, are read again
  const spelled = useRef<() => void>(() => undefined)
  spelled.current = () => { forgetOverview(); void loadSummary(); if (condition === 'titleSpelling') void loadRows(0) }
  useEffect(() => window.flickrAPI.onSpellingChecked(() => spelled.current()), [])
  usePlanChanged(['box'], () => { setPlanTick(t => t + 1); void loadSummary(); void loadRows(0) })

  const textField = textFieldOf(condition)
  const tagsList = condition === 'tags' && status !== 'fine'   // No tags: Add tags… is the row's main button (#145)
  // Rows fixed here stay while you work down the list and go at the next library update, as on every other list (#741). They wait for the list to be read
  // again, and for an open Edit title or Add tags card, or the box of a fix of many titles (#751), to close, so nothing goes behind it. One with something to say about its save stays, and so does one
  // given tags that aren't on it yet because a tag edit is still running or waiting.
  const dueRows = useRef<{ key: number; ids: Set<string> } | null>(null)
  useEffect(() => { dueRows.current = { key: refreshKey, ids: new Set([...(dueRows.current?.ids ?? []), ...keptRef.current.keys()]) } }, [refreshKey])
  const fixBox = useFixBoxOpen()
  useEffect(() => {
    const due = dueRows.current
    if (!due || readFor !== due.key || editText || addTags || fixBox) return
    dueRows.current = null
    const listed = new Set(rowsRef.current.map(r => r.photoId))
    const next = afterUpdate(keptRef.current, due.ids, id => {
      const mark = textField ? markOf(id) : undefined
      return !!mark?.note || mark?.sure === false || (!!addedRef.current[id] && listed.has(id) && editsLeft.current)
    })
    if (next === keptRef.current) return
    const gone = [...keptRef.current.keys()].filter(id => !next.has(id))
    keep(next); setEmptied(true)
    setAdded(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => !gone.includes(id))))
    setPublicNote(n => (n && gone.includes(n.photoId) ? null : n))
    setSelected(prev => (gone.some(id => prev.has(id) && !listed.has(id)) ? new Set([...prev].filter(id => !gone.includes(id) || listed.has(id))) : prev))
  }, [readFor, refreshKey, editText, addTags, textField, fixBox])
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(settle.current), [])
  useTextNews(news => {
    const at = shownRef.current.findIndex(r => r.photoId === news.photoId)
    if (at < 0) return
    const title = news.text?.title
    const retitle = (r: HealthPhoto): HealthPhoto => (title === undefined || r.photoId !== news.photoId ? r : { ...r, title })
    if (title !== undefined) setRows(prev => prev.map(retitle))
    const held = keptRef.current.get(news.photoId)
    if (!textField || !(news.changed || held)) { if (held && title !== undefined) keep(new Map(keptRef.current).set(news.photoId, { ...held, row: retitle(held.row) })); return }
    keep(new Map(keptRef.current).set(news.photoId, { row: retitle(held?.row ?? shownRef.current[at]), at: held?.at ?? at }))
    if (!news.changed) return
    // A photo just saved has left the open list: it is taken out of what was read (it stays on screen as a saved row), so reading on starts in the right place
    if (status === 'open' && news.mark?.editId != null && rowsRef.current.some(r => r.photoId === news.photoId)) {
      rowsRef.current = rowsRef.current.filter(r => r.photoId !== news.photoId)
      leftList.current++
      totalRef.current = Math.max(0, totalRef.current - 1)
      setRows(rowsRef.current); setTotal(totalRef.current)
    }
    if (news.many) return   // one of many titles being fixed: the list is read again once, when they end or pause
    // Reading the list, the counts and the plan again waits for a pause, so a run of Save and next does it once at the end, not once for every photo
    clearTimeout(settle.current)
    settle.current = setTimeout(() => { forgetOverview(); void loadRows(0); void loadSummary(); planChanged('photos') }, 1200)
  })
  // Fix many titles at once (#372): the check, then its progress
  const [fixing, setFixing] = useState<{ load: () => Promise<TitlePreviewReply> } | 'progress' | null>(null)
  const fixes = useTitleFixes()
  const fixGoing = !!fixes && GOING.includes(fixes.state), wasGoing = useRef(fixGoing)
  useEffect(() => { if (wasGoing.current && !fixGoing) { forgetOverview(); void loadRows(0); void loadSummary(); planChanged('photos') } wasGoing.current = fixGoing }, [fixGoing])
  const canFixAll = condition === 'titleSpacing' && status === 'open'
  const fixAll = (): void => setFixing({ load: () => window.flickrAPI.checkAllTitles({ condition, status, search: typed, sort, year: year || undefined, album: album?.id, reason: reason || undefined }) })
  const fixTicked = (): void => { const ids = [...selected]; setFixing({ load: () => window.flickrAPI.checkTitles(ids) }) }
  // One misspelling in many titles (#594): from a row, every title that has it; from the bar at the bottom, only the ones ticked. A row saved since is left out
  const canFixWord = condition === 'titleSpelling' && status !== 'fine'
  // Titles in the queue: their row says Queued, and the fix it's queued for isn't offered again (#765)
  const inLine = useTitlesInLine()
  const queuedFor = (p: HealthPhoto, o: WordOffer): boolean => !!inLine[p.photoId]?.includes(wordInLine(o))
  // How many titles are in the queue for each misspelling, or for spacing, so a button that fixes several counts only what's left (Clara, 3.44)
  const queuedIn = useMemo(() => { const n = new Map<string, number>(); for (const keys of Object.values(inLine)) for (const k of keys) n.set(k, (n.get(k) ?? 0) + 1); return n }, [inLine])
  const leftOf = (o: WordOffer): WordOffer => { const n = queuedIn.get(wordInLine(o)) ?? 0; return n ? { ...o, photos: Math.max(1, o.photos - n), some: true } : o }
  const wordsLeft = (p: HealthPhoto): WordOffer[] => (p.words ?? []).filter(o => !queuedFor(p, o)).map(leftOf)
  const fixWord = (o: WordOffer): void => setFixing({ load: () => window.flickrAPI.checkWord(o.word, o.to, o.place) })
  // This spelling is fine, from the check: only that word is accepted, in every title, with the same bar and Undo as on a row
  const wordFine = (key: string, word: string, photoId: string): void => {
    const again = async (): Promise<void> => { forgetOverview(); await Promise.all([loadRows(0), loadSummary()]); planChanged('photos') }
    setFixing(null); setSelected(new Set()); setEmptied(true)
    askFineReason({ checkId: 'photos:titleSpelling', key: photoId, label: word, undo: () => void window.flickrAPI.forgetAcceptedWord(key).then(again) })
    void again()
  }
  const savedRow = (id: string): boolean => kept.has(id) && (markOf(id)?.editId ?? null) !== null
  const barFix = (): { label: string; run: () => void; wait?: string } | undefined => {
    if (canFixAll) return { label: `Fix ${titlesWord(selected.size)}…`, run: fixTicked }
    if (!canFixWord || !selected.size) return undefined
    const ticked = shown.filter(r => selected.has(r.photoId) && !savedRow(r.photoId)), found = sharedWord(ticked.map(r => ({ ...r, words: wordsLeft(r) }))), ids = ticked.map(r => r.photoId)
    if (ticked.length && ticked.every(r => (r.words ?? []).length > 0 && wordsLeft(r).length === 0)) return { label: `Fix ${titlesWord(ticked.length)}…`, run: () => undefined, wait: 'These titles are in the queue already' }
    if ('why' in found) return ticked.length ? { label: `Fix ${titlesWord(ticked.length)}…`, run: () => undefined, wait: found.why } : undefined
    const { offer, named } = found
    return { label: `Fix ${named ? `“${saidAs(offer).from}” in ` : ''}${titlesWord(ids.length)}…`, run: () => setFixing({ load: () => window.flickrAPI.checkWordIn(offer.word, offer.to, ids, offer.place) }) }
  }
  const target = (p: HealthPhoto): TextTarget => ({ photoId: p.photoId, title: p.title, thumbUrl: p.thumbUrl, dateTaken: p.dateTaken, ...(condition === 'locTitle' && p.hint ? { note: p.hint } : {}) })
  const walk = {
    next: (after: string): Promise<TextTarget | null> => walk.look(after, (list, from) => nextUnsaved(list, after, from, new Set(keptRef.current.keys()))),
    step: async (here: string, by: 1 | -1): Promise<TextTarget | null> => {
      const find = (list: HealthPhoto[], from: number): HealthPhoto | null => oneStep(list, here, from, by)
      if (by > 0) return walk.look(here, find)
      const found = find(shownRef.current, walkFrom.current)
      return found ? target(found) : null
    },
    ends: (photoId: string): { first: boolean; last: boolean } => {
      const at = shownRef.current.findIndex(r => r.photoId === photoId)
      return { first: at === 0, last: at >= 0 && at === shownRef.current.length - 1 && rowsRef.current.length >= totalRef.current }
    },
    look: async (after: string, pick: (list: HealthPhoto[], from: number) => HealthPhoto | null): Promise<TextTarget | null> => {
      const at = shownRef.current.findIndex(r => r.photoId === after)
      if (at >= 0) walkFrom.current = at
      let list = shownRef.current
      for (;;) {
        const found = pick(list, walkFrom.current)
        if (found) return target(found)
        // None left in what is loaded: read on, if the list has more
        // Saves still on their way take photos out of the list as they land, which moves where the next page starts: read on once they have
        // landed, and read again if one lands while the page is on its way (#407)
        await backgroundSaves().idle()
        const removed = leftList.current
        const offset = rowsRef.current.length
        if (offset >= totalRef.current) return null
        const page = await window.flickrAPI.listHealthPhotos({ condition, status, search: typed, sort, year: year || undefined, album: album?.id, reason: REASON_MENU[condition] && reason ? reason : undefined, offset, limit: PAGE })
        if (leftList.current !== removed) { list = withSaved(rowsRef.current, keptRef.current); continue }
        const more = appended(rowsRef.current, page.rows)
        if (more.length === rowsRef.current.length) return null
        rowsRef.current = more
        setRows(more)
        list = withSaved(more, keptRef.current)
      }
    },
    count: (photoId: string): string => {
      const at = shownRef.current.findIndex(r => r.photoId === photoId)
      const all = totalRef.current + (shownRef.current.length - rowsRef.current.length)
      return at < 0 ? '' : `${(at + 1).toLocaleString('en-US')} of ${all.toLocaleString('en-US')}`
    }
  }


  if (summary && !summary.hasData) {
    return (
      <div style={styles.empty}>
        <div style={styles.emptyTitle}>One more scan needed</div>
        <div style={styles.muted}>
          Your library list was made by an older version of FlickrFetch. A Rebuild reads every photo once more, this time also noting titles, descriptions, locations and thumbnails. It takes a few minutes.
        </div>
        <button style={styles.primaryBtn} onClick={onFullRescan}>Rebuild</button>
      </div>
    )
  }

  // A photo is fixed on its own page, or on the title and description lists here with Edit; FlickrFetch's viewer, Flickr, the organizer and any map hint are under Open
  const photoPage = (p: HealthPhoto): RowPlace => ({ line: 'On Flickr', button: 'Open on Flickr', external: true, go: () => window.flickrAPI.openExternal(p.flickrUrl) })
  const otherPlaces = (p: HealthPhoto): RowPlace[] => {
    const here: RowPlace = { line: 'In FlickrFetch', button: 'Open in FlickrFetch', inApp: true, go: () => showList(shown.map(r => r.photoId), shown.findIndex(r => r.photoId === p.photoId), INFO(condition).name, () => window.flickrAPI.openExternal(p.flickrUrl)) }
    const list: RowPlace[] = [here, { line: "In Flickr's organizer", button: "Open in Flickr's organizer", key: p.photoId, ids: async () => [p.photoId] }]
    const geo = p.hintGeo
    if (geo && onShowOnMap) list.push({ line: 'On the map in FlickrFetch', button: 'Show on the map', inApp: true, title: 'Opens the Map tab on this place, with a mark', go: () => onShowOnMap(geo.lat, geo.lon) })
    else if (p.hintMapUrl) list.push({ line: 'On a map in your browser', button: 'Show on a map', external: true, go: () => window.flickrAPI.openExternal(p.hintMapUrl as string) })
    return list
  }

  const counts = album ? albumSummary : summary
  const row = counts?.rows.find(r => r.condition === condition)
  // This list is empty, but another one may not be: then it says only that
  const elsewhere = !!album && (!!albumSummary?.rows.some(r => r.open > 0 && stateOf(`photos:${r.condition}`) !== 'off')
    || (ownFit?.id === album.id && (['misfit', 'missing'] as const).some(c => ownFit[c] > 0 && stateOf(`albums:${c}`) !== 'off')))
  const inName = album?.title || '(no title)'
  const noneInAlbum = <EmptyList clear title={elsewhere ? `No photos in ${inName} have this problem` : `Nothing to review in ${inName}`}>{elsewhere && <p style={{ margin: '0 0 12px' }}>Other checks did find something in this album.</p>}<button style={styles.secondaryBtn} onClick={() => setAlbum(null)}>Show all albums</button></EmptyList>
  const fineLabel = condition === 'titleSpelling' ? 'This spelling is fine' : undefined

  const sectionSwitch = <SectionSwitch section={section} onChange={setSection} />

  return (
    <div style={styles.wrap}>
      {peekNode}
      {addTags && <AddTagsCard photos={addTags.list} start={addTags.at} total={addTags.total} more={moreForAddTags} onClose={() => setAddTags(null)}
        onSaved={s => {
          setAdded(prev => ({ ...prev, [s.photoId]: [...(prev[s.photoId] ?? []), ...s.tags] }))
          const at = shownRef.current.findIndex(r => r.photoId === s.photoId)
          if (at >= 0 && !keptRef.current.has(s.photoId)) keep(new Map(keptRef.current).set(s.photoId, { row: shownRef.current[at], at }))
        }}
        onFine={status === 'fine' ? undefined : async id => { const row = shownRef.current.find(r => r.photoId === id); if (row) await mark(row, 'fine') }} />}
      {editText && textField && <EditTextCard target={editText} focus={textField} offerTitle={textField === 'title'} walk={walk} onClose={() => setEditText(null)}
        fine={status === 'fine' ? undefined : { label: fineLabel ?? 'This one is fine', mark: async id => {
          const at = shownRef.current.findIndex(r => r.photoId === id)
          if (at < 0) return
          walkFrom.current = at
          await mark(shownRef.current[at], 'fine')
        } }} />}
      {fixing === 'progress' ? <EditQueueBox onClose={() => setFixing(null)} /> : fixing && <TitleCheckCard load={fixing.load} onClose={() => setFixing(null)} onStarted={() => { setSelected(new Set()); setFixing('progress') }} onFine={wordFine} />}
      {toolbarLeft ? createPortal(sectionSwitch, toolbarLeft) : <div style={dash.switchRow}>{sectionSwitch}</div>}

      {finding && <div style={{ ...styles.muted, padding: 24, textAlign: 'center' }}>Loading…</div>}
      {section === 'overview' && !finding && (
        <HealthOverview refreshKey={refreshKey} onOpenList={(c, y) => { setCondition(c); setStatus('open'); setYear(y ?? ''); setAlbum(null); setNotHere(null); setSection('lists') }} onOpenAlbum={(a, c) => void openAlbum(a, c)} />
      )}
      {/* The lists stay built while Summary shows, only hidden, so going back to Lists keeps your place and scroll (#679) */}
      <div style={section === 'overview' || finding ? { display: 'none' } : { display: 'contents' }}>
      <div style={styles.body}>
        <div style={styles.railCol}>
        <div style={styles.rail}>
          <RuleRail
            rules={CONDITIONS.map(c => ({ id: `photos:${c}`, name: INFO(c).name, count: counts?.rows.find(x => x.condition === c)?.open ?? 0, pending: !!needsRebuild && !!ruleById(`photos:${c}`)?.needsRebuild }))}
            stateOf={stateOf}
            selectedId={`photos:${condition}`}
            onSelect={id => { setCondition(id.slice(7) as HealthCondition); setStatus('open'); setYear(''); setNotHere(null) }}
            offText="Every photo check is switched off (Tune checks)."
            groups={PHOTO_GROUPS}
          />
        </div>

        <div style={styles.rail}>
          <RailHead first>Show</RailHead>
          {STATUSES.map(st => <RailRow key={st.key} selected={status === st.key} label={st.label} count={year && st.key === status ? total : row ? row[st.key] : 0} onSelect={() => setStatus(st.key)} />)}
          <RailHead>This list</RailHead>
          <button style={{ ...styles.secondaryBtn, width: '100%' }} title="Save the rows shown as a spreadsheet" onClick={async () => { setSaved(await window.flickrAPI.saveHealthCsv({ condition, status, search, sort, year: year || undefined, album: album?.id, reason: REASON_MENU[condition] && reason ? reason : undefined })) }}>Export this list</button>
          <div style={{ marginTop: 6 }}>
            <BatchEditButton key={`${condition}|${status}|${search}|${year}|${album?.id ?? ''}`} style={{ ...styles.secondaryBtn, width: '100%' }}
              getIds={() => window.flickrAPI.getHealthPhotoIds({ condition, status, search, sort, year: year || undefined, album: album?.id, reason: REASON_MENU[condition] && reason ? reason : undefined })} />
          </div>
          {saved && <div style={{ ...styles.muted, padding: '6px 8px 2px' }}>Saved to {saved.split('/').pop()} <button style={styles.linkBtn} onClick={() => window.flickrAPI.showInFinder(saved)}>Show in Finder</button></div>}
        </div>
        </div>

        <div style={styles.main}>
          {notHere ? (
            <EmptyList title={{ new: 'This album isn’t in your library yet', unread: 'Your albums haven’t been read yet', failed: 'Couldn’t look up this album' }[notHere.why]}>
              {{ new: 'It was probably made since your last update. Press Update, and any problems in it will show here.', unread: 'A Rebuild reads every album once, along with your photos. It takes a few minutes.', failed: 'FlickrFetch couldn’t read its list of your albums. Press Try again.' }[notHere.why]}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
                <button style={styles.secondaryBtn} onClick={{ new: onUpdate, unread: onFullRescan, failed: () => void lookUp(notHere.id) }[notHere.why]}>{{ new: 'Update', unread: 'Rebuild', failed: 'Try again' }[notHere.why]}</button>
                <button style={styles.secondaryBtn} onClick={() => setNotHere(null)}>Show all albums</button>
              </div>
            </EmptyList>
          ) : <>
          {offAsked && stateOf(`photos:${offAsked}`) === 'off' && (
            <div role="status" style={{ ...styles.muted, padding: '0 0 12px' }}>
              The “{INFO(offAsked).name}” check is switched off, so its list isn't shown.{' '}
              {onTurnOn && <button style={styles.linkBtn} onClick={() => turnOn(offAsked)}>Turn it on</button>}
            </div>
          )}
          {year && <div style={styles.statusRow}><button style={styles.statusChip} title="Show every year again" onClick={() => setYear('')}>Taken in {year} <Icon name="close" /></button></div>}
          {album && <div style={styles.statusRow}><button style={styles.statusChip} title="Show every album again" onClick={() => setAlbum(null)}>In {album.title || '(no title)'} <Icon name="close" /></button></div>}
          {album && ownFit?.id === album.id && (['misfit', 'missing'] as const).filter(c => ownFit[c] > 0 && stateOf(`albums:${c}`) !== 'off').map(c => (
            <p key={c} style={{ ...styles.muted, margin: '0 0 6px' }}>
              {countOf(ownFit[c], 'photo')} {c === 'misfit' ? 'may not fit this album' : 'may be missing from this album'}. <button style={styles.linkBtn} onClick={e => onSeeFit?.(c, album, e.detail === 0)}>See {ownFit[c] === 1 ? 'it' : 'them'}</button>
            </p>
          ))}
          <ListHead filter={<input ref={filterRef} style={{ ...filterInput, width: 240, minWidth: 160 }} placeholder="Filter by title…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Filter by title" />} sort={REASON_MENU[condition] && reasons ? (
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 12px', alignItems: 'center', maxWidth: '100%' }}>   {/* a narrow window puts Sort under Reason, not past the edge (Tess, 3.49) */}
              <ReasonMenu value={reason} onChange={setReason} lines={reasonMenuLines} />
              <SortBox<HealthSort> value={sort} onChange={setSort} options={[
                { value: 'newest', label: 'Newest taken first' }, { value: 'oldest', label: 'Oldest taken first' },
                { value: 'title', label: 'Title A to Z' }, { value: 'titleDesc', label: 'Title Z to A' }]} />
            </span>
          ) : condition === 'duplicates'
            ? <SortBox<DuplicateSort> value={dupSort} onChange={setDupSort} options={[{ value: 'gap', label: 'Biggest gap between uploads' }, { value: 'newest', label: 'Newest taken first' }, { value: 'oldest', label: 'Oldest taken first' }]} />
            : <SortBox<HealthSort> value={sort} onChange={setSort} options={[
            { value: 'newest', label: 'Newest taken first' }, { value: 'oldest', label: 'Oldest taken first' },
            { value: 'title', label: 'Title A to Z' }, { value: 'titleDesc', label: 'Title Z to A' }]} />} tip={logicOf(`photos:${condition}`)} count={condition === 'duplicates' || (loading && shown.length === 0) ? '' : `${listCount(total, 'photo', status)}${reason && total > 0 ? ` · Reason: ${reasonChosen(reasonMenuLines, reason)}` : ''}`}
            selectAll={condition === 'duplicates' ? undefined : { ticked: selected.size, shown: shown.length, onAll: () => setSelected(new Set(shown.map(r => r.photoId))), onNone: () => setSelected(new Set()) }}
            action={condition === 'titleSpacing' || condition === 'titleSpelling' ? <>{canFixAll && total > 0 && <FixAllButton total={total} queued={search || year || album || reason ? shown.filter(p => inLine[p.photoId]?.includes('spacing')).length : queuedIn.get('spacing') ?? 0} onPress={fixAll} />}<RecentChanges /></> : undefined}>{INFO(condition).blurb}</ListHead>

          {condition === 'titleSpelling' && status === 'fine' && onTuneCheck && <div style={{ marginBottom: 8 }}><button style={styles.linkBtn} onClick={() => onTuneCheck('photos:titleSpelling', 'accepted')}>See every spelling you said is fine</button></div>}
          {condition === 'duplicates' && <DuplicatesList status={status} search={search} album={album?.id} nothing={album && status === 'open' ? noneInAlbum : undefined} sort={dupSort} selected={selected} setSelected={setSelected} refreshKey={refreshKey} planTick={planTick} onTicked={ticksPlan} onChanged={() => { void loadSummary(); planChanged('photos') }} />}
          {condition !== 'duplicates' && <div ref={listRef} style={styles.list}>
            {failed && shown.length === 0 ? <LoadFailed what="this list" onRetry={() => void loadRows(0)} />
              : loading && shown.length === 0 ? <div style={styles.muted}>Checking your photos…</div>
              : shown.length === 0 ? (condition === 'titleSpelling' && summary?.spelling === 'unavailable' ? <EmptyList>Couldn't reach your Mac's spell checker, so this list isn't complete. It tries again in a few minutes.</EmptyList>
                : condition === 'titleSpelling' && summary?.spelling === 'checking' ? <EmptyList>Still checking spelling. The list fills in when it's done.</EmptyList>
                : needsRebuild && ruleById(`photos:${condition}`)?.needsRebuild ? <EmptyList>This check needs a Rebuild before it can find anything. Press Rebuild in the notice at the top.</EmptyList>
                : album && status === 'open' && !search && !(REASON_MENU[condition] && reason) ? noneInAlbum
                : (k => k === 'clear' ? <EmptyList clear title="Nothing left to review">{ALL_CLEAR_LINE}</EmptyList>
                : <EmptyList>{k === 'filtered' ? filteredLine({ search, year, album: album?.title, reason: !!(REASON_MENU[condition] && reason), emptied }) : k === 'plan' ? 'Nothing from this check is in your plan.' : 'Nothing marked fine yet.'}</EmptyList>)(emptyKind(status, !!search || !!year || !!album || !!(REASON_MENU[condition] && reason))))
              : shown.map(p => {
                // Saved here since you came to this list (#337): the row says so and offers Undo, instead of what the check said about the old text
                const held = kept.has(p.photoId)
                const done = savedRow(p.photoId)
                const offer = canFixWord && !done && !p.unflagged ? wordsLeft(p)[0] : undefined
                const waits = done ? [] : canFixWord ? (p.words ?? []).filter(o => queuedFor(p, o)).map(o => ((p.words ?? []).length > 1 || p.otherSlip ? `“${saidAs(o).from}”: ` : '')) : condition === 'titleSpacing' && inLine[p.photoId]?.includes('spacing') ? [''] : []
                const groupFix = !!offer && offer.photos > 1   // then fixing them all is the blue button, not Edit title… (#766)
                return (
                <div key={p.photoId} style={{ ...styles.card, ...(selected.has(p.photoId) ? styles.cardOn : {}) }}>
                  <input type="checkbox" style={styles.tick} checked={selected.has(p.photoId)} aria-label={`Select ${p.title || 'this photo'}`}
                    onClick={e => { const on = e.currentTarget.checked, shift = e.shiftKey, last = lastTick.current; setSelected(prev => tickRows(prev, shown.map(r => r.photoId), p.photoId, on, shift, last)); lastTick.current = p.photoId }} onChange={() => undefined} />
                  {p.thumbUrl ? <img src={p.thumbUrl} alt="" loading="lazy" style={{ ...styles.thumb, ...faded(p.status) }} /> : <div style={{ ...styles.thumb, ...faded(p.status) }} />}
                  <div style={styles.cardBody}>
                    <div style={faded(p.status)}>
                    <div style={styles.l1}>
                      <span style={styles.title}>{!done && (p.slips || p.endNumber) ? <MarkedTitle title={p.title} kinds={p.slips ?? []} number={p.endNumber} /> : p.title || '(no title)'}</span>
                      {p.kind && !done && (condition !== 'titleSpelling' || p.kind === 'Less certain') && <span style={styles.pill}>{p.kind}</span>}
                    </div>
                    <div style={styles.muted}>{p.dateTaken ? `Taken ${p.dateTaken.slice(0, 10)}` : 'No date taken'}{p.tags === undefined ? '' : ` · ${p.tags} tag${p.tags === 1 ? '' : 's'}`}</div>
                    {p.shouldRead && !done && titleChanges(p.title, p.shouldRead).length > 0 ? <div style={{ marginTop: 2 }}><SuggestedChange from={p.title} to={p.shouldRead} />{p.why && <div style={styles.muted}>{p.why}</div>}</div>
                      : p.hint && !done && <div style={{ ...styles.muted, marginTop: 2 }}>{p.hint}</div>}
                    {publicNote && publicNote.photoId === p.photoId && condition === 'mayBePrivate' ? (
                      <div role="status" style={{ ...styles.muted, display: 'flex', gap: 12, alignItems: 'baseline', marginTop: 2 }}>
                        <span>{publicNote.what} {publicNote.left === 1 ? '1 photo' : `${publicNote.left.toLocaleString()} photos`} left this list, this one included.</span>
                        <button style={putAsideBtn} onClick={() => { const takeBack = publicNote.takeBack; setPublicNote(null); keep(new Map([...keptRef.current].filter(([id]) => id !== p.photoId))); void takeBack().then(() => Promise.all([loadRows(0), loadSummary()])) }}>Undo</button>
                      </div>
                    ) : (p.publicTags || p.publicAlbum) && status === 'open' && !done && (
                      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 2 }}>
                        {p.publicTags?.map(t => <button key={t} style={putAsideBtn} title={`Every photo listed only because of "${t}" leaves this list. You can take it back in Tune checks.`} onClick={() => void publicOk(p, `"${t}" is fine to be public.`, ok => window.flickrAPI.setPublicOk(t, ok))}>"{t}" is fine to be public</button>)}
                        {p.publicAlbum && (a => <button style={putAsideBtn} title={`Every photo listed only because it's in "${a.title}" leaves this list. You can take it back in Tune checks.`} onClick={() => void publicOk(p, `Public photos in "${a.title}" are fine.`, ok => window.flickrAPI.setPublicOkAlbum(a.id, ok))}>Public photos in "{a.title}" are fine</button>)(p.publicAlbum)}
                      </div>
                    )}
                    {!done && p.unflagged && <NotFlagged />}
                    {status === 'fine' && reasonLine(fineWhy[p.photoId]) && <div style={{ ...styles.muted, marginTop: 2 }}>{reasonLine(fineWhy[p.photoId])}</div>}
                    </div>
                    <div style={styles.actions}>
                      <RowActions status={p.status} onStatus={next => void mark(p, next)} fineLabel={fineLabel} unflagged={p.unflagged}
                        fix={textField || tagsList ? undefined : photoPage(p)}
                        edit={textField ? <>
                            <button style={p.clue === 'location' || groupFix || waits.length ? quietBtn : doThisBtn} aria-label={`${textField === 'title' ? 'Edit title…' : 'Edit description…'} ${p.title || '(no title)'}`} onClick={() => setEditText(target(p))}>{textField === 'title' ? 'Edit title…' : 'Edit description…'}</button>
                            {waits.map(w => <span key={w} style={styles.queuedLabel} role="status" title={ROW_STATE.queued.why}>{w}{ROW_STATE.queued.text}</span>)}
                            {offer && groupFix && <FixWordButton offer={offer} named={!!p.otherSlip || waits.length > 0} onPress={() => fixWord(offer)} />}
                            {/* Far from the place its title names: either can be wrong, and the pin is moved on Flickr. That button is blue only when the photos taken around it say so (#548) */}
                            {condition === 'locTitle' && <button style={p.clue === 'location' ? doThisBtn : quietBtn} onClick={photoPage(p).go}>Open on Flickr <Icon name="external" /></button>}
                          </>
                          : tagsList && !added[p.photoId] ? <button style={doThisBtn} onClick={() => setAddTags({ list: shown, at: Math.max(0, shown.findIndex(r => r.photoId === p.photoId)), total: total + (shown.length - rows.length) })}>Add tags…</button> : undefined}
                        places={condition === 'locTitle' ? otherPlaces(p) : textField || tagsList ? [...otherPlaces(p), photoPage(p)] : otherPlaces(p)}
                        done={done && p.status !== 'fine' ? <TextUndoLine photoId={p.photoId} /> : undefined} />
                    </div>
                    {held && !done && !!textField && <div style={{ marginTop: 8 }}><TextUndoLine photoId={p.photoId} /></div>}
                    {tagsList && added[p.photoId] && <div style={{ ...styles.muted, marginTop: 8 }} role="status">Tags added: {added[p.photoId].join(', ')}</div>}
                  </div>
                </div>
              ) })}
            {failed && shown.length > 0 && <LoadFailed what="more" onRetry={() => void loadRows(rows.length)} />}
            {rows.length < total && <button style={styles.moreBtn} onClick={() => void loadRows(rows.length)}>Show more ({(total - rows.length).toLocaleString()} left)</button>}
            <SelectBar count={selected.size} shown={shown.length} ids={() => [...selected]} plan={ticksPlan} fix={barFix()} onClear={() => setSelected(new Set())} onSelectAll={() => setSelected(new Set(shown.map(r => r.photoId)))} />
          </div>}
          <BackToTop />
          </>}
        </div>
      </div>
      </div>
    </div>
  )
}

// The checks with a Reason menu: its choices, as the main process names them (#368)
const REASON_MENU: Partial<Record<HealthCondition, { options: [string, string][] }>> = {
  title: { options: [['none', 'No title'], ['camera', 'Camera-file title']] },
  titleSpacing: { options: TIDY_KINDS.map(k => [k, TIDY_LABEL[k]]) },
  datePlaceholder: { options: [['unknown', 'Date unknown'], ['default', 'Default date (like January 1, 1970)'], ['reset', 'Camera clock reset (January 1)']] }
}

const styles: Record<string, React.CSSProperties> = {
  queuedLabel: { ...chipLabel, alignSelf: 'center' },   // a label, not a button, as on the tag lists
  wrap: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  top: { display: 'flex', alignItems: 'center', padding: '6px 24px' },
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  empty: { padding: '60px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, textAlign: 'center', maxWidth: 520, margin: '0 auto' },
  emptyTitle: { ...headingCard },
  body: { flex: 1, minHeight: 0, display: 'flex', gap: 16, padding: '4px 24px 12px' },
  railCol: { width: 230, flexShrink: 0, alignSelf: 'flex-start', maxHeight: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 },   // long lists of checks scroll inside this column
  rail: { flexShrink: 0, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 6 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  statusRow: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' },
  statusChip: { ...kitChip },
  statusChipOn: { ...selectedOn },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 },
  card: { display: 'flex', gap: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 8, marginBottom: 8 },
  cardOn: { background: 'var(--ff-tint)' },   // a ticked row has the soft pink selected look (#487)
  tick: { alignSelf: 'flex-start', marginTop: 4, flexShrink: 0, cursor: 'pointer' },
  thumb: { width: 76, height: 76, borderRadius: 6, objectFit: 'cover', background: 'var(--ff-border)', flexShrink: 0 },
  cardBody: { flex: 1, minWidth: 0 },
  l1: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { ...headingCard, overflowWrap: 'anywhere' },
  pill: { fontSize: 11, borderRadius: 8, padding: '0px 8px', background: 'var(--ff-warning-bg)', color: 'var(--ff-warning-text)' },
  actions: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  primaryBtn: { ...primaryBtn },
  secondaryBtn: { ...quietBtn },
  linkBtn: { ...linkBtn },
  moreBtn: { width: '100%', padding: 8, background: 'none', border: '1px dashed var(--ff-line-strong)', borderRadius: 8, color: 'var(--ff-text-secondary)', fontSize: 13, cursor: 'pointer', marginBottom: 12 }
}
