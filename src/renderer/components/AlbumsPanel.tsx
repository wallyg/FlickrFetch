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
import { MissingRow, JudgedBy } from './AlbumFitRows'
import RowActions, { type RowPlace } from './RowActions'
import NotFlagged from './NotFlagged'
import { useTagPeek } from './useTagPeek'
import RuleRail, { RailHead, RailRow, ListHead, SortBox, EmptyList, ALL_CLEAR_LINE } from './RuleRail'
import { listCount, emptyKind } from '../ui/listCount'
import { quietBtn, primaryBtn, filterInput, selectBox, linkBtn, headingCard, faded } from '../ui/kit'
import { asButton } from '../ui/a11y'
import BatchEditButton from './BatchEditButton'
import BackToTop from '../ui/BackToTop'
import LoadFailed from './LoadFailed'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { useFineReasons, reasonLine } from '../ui/useFineReasons'

// The Albums report in Health Check: photos that are in no album, and albums that look wrong (empty, one photo, no description,
// same title, in no collection), worked out from the local album list. Nothing here changes Flickr.

interface Props {
  onOpenAlbum: (id: string, title: string, items: number) => void   // Open in FlickrFetch: the album's own screen, with a way back here
  refreshKey: number       // changes when the library is rescanned or a check is switched
  onFullRescan: () => void // the albums are read as part of a Rebuild
  toolbarLeft?: HTMLElement | null   // where the Summary | Lists switch goes (the Health Check toolbar)
  stateOf: (id: string) => CleanupRuleState   // Off / Warning / Issue for each check
}

const PAGE = 100
const STATUSES: { key: PlanStatus; label: string }[] = [{ key: 'open', label: 'Open' }, { key: 'plan', label: 'In plan' }, { key: 'fine', label: 'Marked fine' }]
// The checks in the two groups of the summary and the rail
const ALBUM_GROUP_ALBUMS: AlbumCondition[] = ['empty', 'noCollection', 'oneItem', 'noDesc', 'dupTitle']
const ALBUM_GROUP_PHOTOS: AlbumCondition[] = ['noAlbum', 'misfit', 'missing']
// The same names as the (i) note (Paige, 3.37)
const REASONS: [MisfitReason, string][] = [['date', 'Time'], ['place', 'Distance'], ['tag', 'Subject'], ['wrong', 'Wrong place'], ['double', 'Two places']]
const INFO = (c: AlbumCondition): { name: string; blurb: string } => {
  const r = ruleById(`albums:${c}`)
  return { name: r?.name ?? c, blurb: r?.blurb ?? '' }
}

export default function AlbumsPanel({ refreshKey, onFullRescan, toolbarLeft, stateOf, onOpenAlbum }: Props): React.JSX.Element {
  const [summary, setSummary] = useState<AlbumSummary | null>(null)
  const [section, setSection] = useState<'overview' | 'lists'>('overview')
  const [condition, setCondition] = useState<AlbumCondition>('noAlbum')
  const [status, setStatus] = useState<PlanStatus>('open')
  const [sort, setSort] = useState<AlbumSort>('newest')
  const [reason, setReason] = useState<MisfitReason | ''>('')   // May not fit: show only one kind of reason
  const [reasons, setReasons] = useState<AlbumListPage['reasons']>(undefined)
  const [hot, setHot] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const typed = useDebouncedValue(search, search ? DEBOUNCE.typing : 0)   // typing waits a moment so every key does not search; clearing the box is at once
  const [rows, setRows] = useState<AlbumItem[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())   // rows ticked: for the plan, and for the batch editor on photo rows
  useEffect(() => { setSelected(new Set()) }, [condition, status, search, reason])   // ticks stay through a new sort (#487)
  const lastTick = useRef<string | null>(null)
  const fineWhy = useFineReasons(`albums:${condition}`, rows.map(r => r.id), status === 'fine')   // UX review 24
  useEffect(() => { setReason('') }, [condition, status])
  const misfitLines = useMemo((): ReasonLine[] => reasons ? [{ value: '', label: 'All', count: reasons.all }, ...REASONS.map(([k, label]) => ({ value: k, label, count: reasons[k] }))] : [], [reasons])
  const photoIdOf = (item: AlbumItem): string => item.id.split('|')[0]
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const requestRef = useRef(0)
  const filterRef = useRef<HTMLInputElement | null>(null)
  const { showList, peekNode } = useTagPeek()
  useFindShortcut(!!toolbarLeft && section === 'lists', filterRef)

  const loadSummary = useCallback(async () => { try { setSummary(await window.flickrAPI.getAlbumSummary()) } catch { /* the counts stay as they were */ } }, [])
  useEffect(() => { void loadSummary() }, [loadSummary, refreshKey])

  // If the chosen check gets switched off, move to one that is still on
  useEffect(() => {
    if (stateOf(`albums:${condition}`) !== 'off') return
    const next = ALBUM_CONDITIONS.find(c => stateOf(`albums:${c}`) !== 'off')
    if (next) setCondition(next)
  }, [condition, stateOf])

  const listRef = useToTop([condition, status, typed, sort, reason].join('|'))
  const loadRows = useCallback(async (offset: number): Promise<void> => {
    const req = ++requestRef.current
    if (offset === 0) setLoading(true)
    setFailed(false)
    try {
      const page = await window.flickrAPI.listAlbumItems({ condition, status, search: typed, sort, reason: condition === 'misfit' && reason ? reason : undefined, offset, limit: PAGE })
      if (req !== requestRef.current) return
      setRows(prev => (offset === 0 ? page.rows : [...prev, ...page.rows]))
      setTotal(page.total)
      if (page.reasons) setReasons(page.reasons)
      setLoading(false)
    } catch {
      if (req !== requestRef.current) return
      setFailed(true); setLoading(false)
    }
  }, [condition, status, typed, sort, reason])

  // Back from Summary to the same list, nothing changed: what's loaded stays, and so does your place (#679, 3.39 code review)
  const listsFor = useRef<{ load: unknown; refreshKey: unknown } | null>(null)
  useEffect(() => {
    if (!summary?.hasData || section !== 'lists') return
    if (listsFor.current?.load === loadRows && listsFor.current.refreshKey === refreshKey) return
    listsFor.current = { load: loadRows, refreshKey }
    void loadRows(0)
  }, [loadRows, refreshKey, section, summary?.hasData])

  // What an album is organised by decides how its photos are judged; the choice is kept on this computer
  const changeKind = async (albumId: string, kind: AlbumKind | 'auto'): Promise<void> => {
    await window.flickrAPI.setAlbumKind({ albumId, kind })
    await Promise.all([loadRows(0), loadSummary()])
  }

  const mark = async (item: AlbumItem, next: PlanStatus): Promise<void> => {
    await window.flickrAPI.setAlbumStatus({ id: item.id, condition, status: next })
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
    await window.flickrAPI.setPlanItems({ report: 'albums', condition, ids: [...selected], status: next })
    forgetOverview()
    setSelected(new Set())
    await Promise.all([loadRows(0), loadSummary()])
    planChanged('albums')
  }
  const ticksPlan = status === 'open' ? { label: 'Add to plan', run: () => void planTicked('plan') } : status === 'plan' ? { label: 'Remove from plan', run: () => void planTicked('open') } : undefined
  const tick = (id: string, on: boolean): void => setSelected(prev => { const next = new Set(prev); if (on) next.add(id); else next.delete(id); return next })
  usePlanChanged(['box'], () => { void loadSummary(); if (section === 'lists') void loadRows(0); else listsFor.current = null })   // read again on the way back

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
    return a ? [{ line: 'The album in FlickrFetch', button: 'Open album in FlickrFetch', inApp: true, go: () => onOpenAlbum(a.id, a.title, a.photos) }] : []
  }
  // Where each row is fixed, and the other places to look: a photo goes to Flickr's organizer, an album to its own page
  const rowPlaces = (item: AlbumItem): { fix: RowPlace; places: RowPlace[] } => {
    const page = (line: string, button: string, url: string, title?: string): RowPlace => ({ line, button, title, external: true, go: () => window.flickrAPI.openExternal(url) })
    if (!item.isPhoto) return { fix: page('The album on Flickr', 'Open on Flickr', item.flickrUrl), places: albumHere(item) }
    const photoHere: RowPlace = { line: 'The photo in FlickrFetch', button: 'Open photo in FlickrFetch', inApp: true, go: () => { const ids = [...new Set(rows.map(photoIdOf))]; showList(ids, ids.indexOf(photoIdOf(item)), INFO(condition).name, () => window.flickrAPI.openExternal(item.flickrUrl)) } }
    const places = [photoHere, ...albumHere(item), page('The photo on Flickr', condition === 'misfit' ? 'Open photo' : 'Open on Flickr', item.flickrUrl)]
    if (condition === 'misfit') places.push(page('The album on Flickr', 'Open album', item.albumUrl, "Opens the album's page on Flickr. Click Edit there to change the album or take the photo out."))
    return { fix: { line: "In Flickr's organizer", button: "Open in Flickr's organizer", key: item.id, ids: async () => [photoIdOf(item)] }, places }
  }

  const row = summary?.rows.find(r => r.condition === condition)
  const switcher = <SectionSwitch section={section} onChange={setSection} />
  const open = (c: AlbumCondition): void => { setCondition(c); setStatus('open'); setSearch(''); setSection('lists') }
  const countOf = (c: AlbumCondition): number => { const r = summary?.rows.find(x => x.condition === c); return r ? r.open + r.plan : 0 }   // the summary: everything still to fix, planned or not
  // The summary and the rail count photos for the two fit checks (a photo flagged twice counts once); the list has one row per album or per photo in an album
  // May not fit lists a photo once for each album it may not fit, so its rows can outnumber the photos the summary counts (UAT 3.30)
  const countLine = (): string => {
    // A reason picked in the menu is named, as on the other lists (3.37 UAT)
    const chosen = condition === 'misfit' && reason && total > 0 ? ` · Reason: ${reasonChosen(misfitLines, reason)}` : ''
    const plain = listCount(total, rows[0]?.isPhoto ? 'photo' : 'album', status) + chosen
    const photos = summary?.rows.find(x => x.condition === 'misfit')?.photos
    if (condition !== 'misfit' || status !== 'open' || search || reason || photos === undefined || photos >= total) return plain
    return `${listCount(photos, 'photo', 'open')} (${total.toLocaleString('en-US')} rows: a photo in more than one album it may not fit shows once for each)`
  }
  const countShown = (c: AlbumCondition): number => { const r = summary?.rows.find(x => x.condition === c); return (c === 'misfit' || c === 'missing') && r?.photos !== undefined ? r.photos : r?.open ?? 0 }   // the rail: what is open, outside the plan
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
                  if ((c === 'misfit' || c === 'missing') && r?.allPhotos !== undefined) return `${r.allPhotos.toLocaleString()} photos, in ${(r.allAlbums ?? 0).toLocaleString()} album${r.allAlbums === 1 ? '' : 's'}`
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
                  <h3 style={dash.cardTitle}>{title} <span style={dash.hint}>(click one to see its photos)</span></h3>
                  {list.map(b => (
                    <div key={`${b.condition}|${b.albumId}`} style={dash.item} {...asButton(() => { setCondition(b.condition); setStatus('open'); setSearch(b.title); setSection('lists') })}>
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
                onSelect={id => { setCondition(id.slice(7) as AlbumCondition); setStatus('open') }}
                offText="Every album check is switched off (Tune checks)."
              />
            </div>
            <div style={styles.rail}>
              <RailHead first>Show</RailHead>
              {STATUSES.map(st => <RailRow key={st.key} selected={status === st.key} label={st.label} count={row ? row[st.key] : 0} onSelect={() => setStatus(st.key)} />)}
              <RailHead>This list</RailHead>
              <button style={{ ...quietBtn, width: '100%' }} title="Save the rows shown as a spreadsheet" onClick={async () => { setSaved(await window.flickrAPI.saveAlbumCsv({ condition, status, search, sort, ...(condition === 'misfit' && reason ? { reason } : {}) })) }}>Export this list</button>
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
            <ListHead filter={<input ref={filterRef} style={{ ...filterInput, width: 240, minWidth: 160 }} placeholder="Filter by title…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Filter by title" />} sort={<span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>{condition === 'misfit' && reasons && (
              <ReasonMenu value={reason} onChange={v => setReason(v as MisfitReason | '')} lines={misfitLines}
                note="Each count is the number of rows on this list flagged for that reason. A row flagged for two reasons counts under each." />
            )}<SortBox<AlbumSort> value={sort} onChange={setSort} options={[
              { value: 'newest', label: condition === 'noAlbum' ? 'Newest taken first' : 'Newest first' },
              { value: 'oldest', label: condition === 'noAlbum' ? 'Oldest taken first' : 'Oldest first' },
              { value: 'title', label: 'Title A to Z' }, { value: 'titleDesc', label: 'Title Z to A' }]} /></span>} tip={logicOf(`albums:${condition}`)} count={loading && rows.length === 0 ? '' : countLine()}
              selectAll={{ ticked: selected.size, shown: rows.length, onAll: () => setSelected(new Set(rows.map(r => r.id))), onNone: () => setSelected(new Set()) }}>{INFO(condition).blurb}</ListHead>

            <div ref={listRef} style={styles.list}>
              {failed && rows.length === 0 ? <LoadFailed what="this list" onRetry={() => void loadRows(0)} />
                : loading && rows.length === 0 ? <div style={styles.muted}>Checking your albums…</div>
                : rows.length === 0 ? ((k => k === 'clear' ? <EmptyList clear title="Nothing left to review">{ALL_CLEAR_LINE}</EmptyList>
                : <EmptyList>{k === 'filtered' ? filteredLine({ search, reason: !!(condition === 'misfit' && reason) }) : k === 'plan' ? 'Nothing from this check is in your plan.' : 'Nothing marked fine yet.'}</EmptyList>)(emptyKind(status, !!search || !!(condition === 'misfit' && reason))))
                : rows.map(item => condition === 'missing' ? (
                  <MissingRow key={item.id} item={item} ticked={selected.has(item.id)} onTick={on => tick(item.id, on)} onStatus={next => void mark(item, next)} onKind={kind => void changeKind(item.albumId, kind)} here={albumHere(item)} />
                ) : (
                  <div key={item.id} style={{ ...styles.card, ...(selected.has(item.id) ? styles.cardOn : {}) }}>
                    <input type="checkbox" style={styles.tick} checked={selected.has(item.id)} aria-label={`Select ${item.title || (item.isPhoto ? 'this photo' : 'this album')}`}
                      onClick={e => { const on = e.currentTarget.checked, shift = e.shiftKey, last = lastTick.current; setSelected(prev => tickRows(prev, rows.map(r => r.id), item.id, on, shift, last)); lastTick.current = item.id }} onChange={() => undefined} />
                    {item.thumbUrl ? <img src={item.thumbUrl} alt="" loading="lazy" style={{ ...styles.thumb, ...faded(item.status) }} /> : <div style={{ ...styles.thumb, ...faded(item.status) }} />}
                    <div style={styles.cardBody}>
                      <div style={faded(item.status)}>
                      <div style={styles.title}>{item.title || '(no title)'}</div>
                      <div style={styles.muted}>{item.detail}</div>
                      {item.why && <div style={{ ...styles.muted, marginTop: 2 }}>{item.why}</div>}
                      {status === 'fine' && reasonLine(fineWhy[item.id]) && <div style={{ ...styles.muted, marginTop: 2 }}>{reasonLine(fineWhy[item.id])}</div>}
                      {item.unflagged && <NotFlagged />}
                      <JudgedBy item={item} onChange={kind => void changeKind(item.albumId, kind)} />
                      </div>
                      <div style={styles.actions}>
                        <RowActions status={item.status} onStatus={next => void mark(item, next)} unflagged={item.unflagged} {...rowPlaces(item)} />
                      </div>
                    </div>
                  </div>
                ))}
              {failed && rows.length > 0 && <LoadFailed what="more" onRetry={() => void loadRows(rows.length)} />}
              {rows.length < total && <button style={styles.moreBtn} onClick={() => void loadRows(rows.length)}>Show more ({(total - rows.length).toLocaleString()} left)</button>}
              {(() => { const photoIds = (): string[] => [...new Set([...selected].map(k => k.split('|')[0]))]; const ofPhotos = condition === 'noAlbum' || condition === 'misfit'
                return <SelectBar count={selected.size} unit={rows[0]?.isPhoto ? 'photo' : 'album'} photos={ofPhotos ? photoIds().length : undefined} shown={rows.length} ids={ofPhotos ? photoIds : undefined} plan={ticksPlan} onClear={() => setSelected(new Set())} onSelectAll={() => setSelected(new Set(rows.map(r => r.id)))} /> })()}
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
