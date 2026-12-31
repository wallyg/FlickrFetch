import React, { useCallback, useEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import { useToTop } from '../hooks/useToTop'
import SelectBar, { tickRows } from './SelectBar'
import { EmptyList, ALL_CLEAR_LINE } from './RuleRail'
import RowActions from './RowActions'
import NotFlagged from './NotFlagged'
import { usePixelSizes } from './usePixelSizes'
import { SIZE_LABEL, SIZE_NOTE, isLargest, sizeText, sizeVerdict, wholeThumb } from '../../shared/duplicateSizes'
import { useTagPeek } from './useTagPeek'
import { forgetOverview } from './LibraryOverview'
import { askFineReason } from '../ui/fineReason'
import { linkBtn, headingCard, faded } from '../ui/kit'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import type { DuplicateGroup, DuplicatePhoto, DuplicateSort, PlanStatus } from '../../shared/types'

// The list under Photos > Possible duplicates (#157): one card per group of photos with the same date and time taken, uploaded at different times,
// shown side by side so it is clear which to keep. "Not duplicates" marks every photo in the group as fine. Nothing here deletes anything:
// the result is a list to deal with on Flickr.

const PAGE = 30

interface Props {
  status: PlanStatus
  search: string
  album?: string          // only groups with a photo in this album (#516)
  nothing?: React.ReactNode   // what an empty list says while an album narrows it
  sort: DuplicateSort
  selected: Set<string>
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>
  refreshKey: number
  onChanged: () => void   // a group moved between Open, In plan and Marked fine: the counts need reading again
  planTick: number        // goes up when the plan was changed elsewhere
  onTicked?: { label: string; run: () => void }   // Add to plan or Remove from plan for the ticked photos
}

const PRIVACY = ['Public', 'Friends', 'Family', 'Friends and family', 'Private']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "2005-09-09 05:24:01" -> "9 Sep 2005, 05:24:01" (read as written: the camera's own clock, no time zone)
function takenText(taken: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2}:\d{2})/.exec(taken)
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}, ${m[4]}` : taken
}
function uploadedText(sec: number): string {
  const d = new Date(sec * 1000)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}
function gapText(s: number): string {
  const n = (x: number, unit: string): string => `${x} ${unit}${x === 1 ? '' : 's'}`
  if (s < 3600) return n(Math.max(1, Math.round(s / 60)), 'minute')
  if (s < 2 * 86400) return n(Math.round(s / 3600), 'hour')
  if (s < 90 * 86400) return n(Math.round(s / 86400), 'day')
  if (s < 2 * 365 * 86400) return n(Math.round(s / (30.44 * 86400)), 'month')
  return `${(s / (365.25 * 86400)).toFixed(1)} years`
}
const sameTitle = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

export default function DuplicatesList({ status, search, album, nothing, sort, selected, setSelected, refreshKey, planTick, onTicked, onChanged }: Props): React.JSX.Element {
  const listRef = useToTop([status, search, album ?? '', sort].join('|'))
  const [groups, setGroups] = useState<DuplicateGroup[]>([])
  const [total, setTotal] = useState(0)
  const [photoTotal, setPhotoTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const { showList, peekNode } = useTagPeek()   // Open in FlickrFetch: the group's photos in the viewer
  const typed = useDebouncedValue(search, search ? DEBOUNCE.typing : 0)   // typing waits a moment so every key does not search; clearing the box is at once
  const { sizes, asking } = usePixelSizes(groups)

  const load = useCallback(async (offset: number, stale: () => boolean): Promise<void> => {
    if (offset === 0) { setLoading(true); setFailed(false) }
    try {
      const page = await window.flickrAPI.getDuplicateGroups({ status, search: typed, album, sort, offset, limit: PAGE })
      if (stale()) return
      setGroups(prev => (offset === 0 ? page.groups : [...prev, ...page.groups]))
      setTotal(page.total); setPhotoTotal(page.photos)
    } catch {
      if (!stale()) setFailed(true)
    } finally {
      if (!stale()) setLoading(false)
    }
  }, [status, typed, album, sort])

  useEffect(() => {
    let dead = false
    void load(0, () => dead)
    return () => { dead = true }
  }, [load, refreshKey, attempt, planTick])

  const mark = async (g: DuplicateGroup, next: PlanStatus): Promise<void> => {
    setNotice(null)
    try {
      // Moving a group in or out of the plan leaves alone any photo in it that was marked fine on its own
      const photos = next === 'fine' || status === 'fine' ? g.photos : g.photos.filter(p => p.status !== 'fine')
      await Promise.all(photos.map(p => window.flickrAPI.setHealthStatus({ photoId: p.photoId, condition: 'duplicates', status: next })))
    } catch {
      // Some of the photos may have been marked and some not: read the list again so it shows what is true
      setNotice('Couldn\'t update some photos in that group. The list is reloaded.')
      setAttempt(n => n + 1)
      onChanged()
      return
    }
    if (next === 'fine') askFineReason({ checkId: 'photos:duplicates', key: g.photos[0].photoId, label: g.photos[0].title || takenText(g.taken),
      undo: () => void (async () => { await Promise.all(g.photos.filter(p => p.status !== 'fine').map(async p => { await window.flickrAPI.setHealthStatus({ photoId: p.photoId, condition: 'duplicates', status: 'open' }); if (p.status === 'plan') await window.flickrAPI.setHealthStatus({ photoId: p.photoId, condition: 'duplicates', status: 'plan' }) })); setAttempt(n => n + 1); onChanged() })() })
    forgetOverview()
    setGroups(prev => prev.filter(x => x !== g))
    setSelected(prev => { const n = new Set(prev); g.photos.forEach(p => n.delete(p.photoId)); return n })
    setTotal(t => Math.max(0, t - 1))
    onChanged()
  }
  const lastTick = useRef<string | null>(null)   // Shift-click ticks every photo from the last one ticked (#487)
  const shown = groups.reduce((n, g) => n + g.photos.length, 0)

  if (loading && groups.length === 0) return <div style={styles.muted}>Checking for duplicates…</div>
  if (failed) return <div style={styles.muted}>Couldn't load this. <button style={styles.link} onClick={() => setAttempt(n => n + 1)}>Try again</button></div>
  if (groups.length === 0 && nothing && !search) return <>{nothing}</>
  if (groups.length === 0) return status === 'open' && !search ? <EmptyList clear title="No possible duplicates left to review">{ALL_CLEAR_LINE}</EmptyList>
    : <EmptyList>{search ? 'Nothing on this list matches the filter.' : status === 'plan' ? 'Nothing from this check is in your plan.' : status === 'open' ? 'No possible duplicates left to review.' : 'Nothing marked fine yet.'}</EmptyList>

  return (
    <>
      {peekNode}
      <div style={styles.summary}>{total.toLocaleString()} group{total === 1 ? '' : 's'} · {photoTotal.toLocaleString()} photos{notice ? ` · ${notice}` : ''}</div>
      <div ref={listRef} style={styles.list}>
        {groups.map(g => {
          const first = g.photos[0]
          const groupSizes = g.photos.map(p => sizes[p.photoId])
          const verdict = sizeVerdict(groupSizes)
          return (
            <section key={`${g.taken}|${g.unflagged ? 'gone' : ''}`} style={styles.group}>
              <div style={styles.ghead}>
                <span style={{ ...styles.gtitle, ...faded(status) }}>Taken {takenText(g.taken)}</span>
                <span style={{ ...styles.muted, ...faded(status) }}>{g.photos.length} photo{g.photos.length === 1 ? '' : 's'}{g.unflagged ? '' : ` · first to last upload ${gapText(g.gapSeconds)} apart`}</span>
                {verdict && <span style={{ ...styles.badge, ...faded(status) }} title={SIZE_NOTE[verdict]}>{SIZE_LABEL[verdict]}</span>}
                <span style={styles.gact}>
                  <RowActions status={status} onStatus={next => void mark(g, next)} fineLabel="Not duplicates" unflagged={g.unflagged}
                    fix={{ line: "In Flickr's organizer", button: `Open in Flickr's organizer (${g.photos.length})`, key: g.taken, ids: async () => g.photos.map(p => p.photoId) }}
                    places={[{ line: 'In FlickrFetch', button: 'Open in FlickrFetch', inApp: true, go: () => showList(g.photos.map(p => p.photoId), 0, `Possible duplicates, taken ${takenText(g.taken)}`, () => window.flickrAPI.openExternal(first.flickrUrl)) }]} />
                </span>
              </div>
              {g.unflagged && <div style={{ marginBottom: 8 }}><NotFlagged /></div>}
              <div style={{ ...styles.tiles, ...faded(status) }}>
                {g.photos.map((p: DuplicatePhoto, i) => (
                  <div key={p.photoId} style={{ ...styles.tile, ...(selected.has(p.photoId) ? styles.tileOn : {}) }}>
                    <div style={styles.top}>
                      <input type="checkbox" style={styles.tick} checked={selected.has(p.photoId)} aria-label={`Select ${p.title || 'this photo'}`}
                        onClick={e => { const on = e.currentTarget.checked, shift = e.shiftKey, last = lastTick.current; setSelected(prev => tickRows(prev, groups.flatMap(x => x.photos.map(y => y.photoId)), p.photoId, on, shift, last)); lastTick.current = p.photoId }} onChange={() => undefined} />
                      {p.thumbUrl
                        ? <img src={wholeThumb(p.thumbUrl)} alt="" loading="lazy" style={styles.thumb} onError={e => { if (e.currentTarget.src !== p.thumbUrl) e.currentTarget.src = p.thumbUrl }} />
                        : <div style={styles.thumb} />}
                    </div>
                    <div style={styles.title}>{p.title || '(no title)'}</div>
                    <div style={styles.size}>{sizes[p.photoId] ? `${sizeText(sizes[p.photoId])} pixels` : asking ? 'Checking size…' : 'Size not available'}</div>
                    <div style={styles.muted}>Uploaded {uploadedText(p.uploadedAt)}</div>
                    <div style={styles.muted}>{p.tags} tag{p.tags === 1 ? '' : 's'}{p.albums === null ? '' : ` · ${p.albums} album${p.albums === 1 ? '' : 's'}`} · {PRIVACY[p.privacy] ?? 'Private'}</div>
                    <div style={styles.foot}>
                      {isLargest(sizes[p.photoId], groupSizes) && <span style={styles.badge}>Largest</span>}
                      {!g.unflagged && i === 0 && <span style={{ ...styles.badge, ...styles.badgeFirst }}>First upload</span>}
                      {!g.unflagged && i > 0 && !sameTitle(p.title, first.title) && <span style={styles.badge}>Different title</span>}
                      <button style={styles.open} onClick={() => window.flickrAPI.openExternal(p.flickrUrl)}>Open on Flickr <Icon name="external" /></button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )
        })}
        {groups.length < total && <button style={styles.more} onClick={() => void load(groups.length, () => false)}>Show more ({(total - groups.length).toLocaleString()} left)</button>}
        <SelectBar count={selected.size} shown={shown} ids={() => [...selected]} plan={onTicked} onClear={() => setSelected(new Set())} onSelectAll={() => setSelected(new Set(groups.flatMap(g => g.photos.map(p => p.photoId))))} />
      </div>
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  muted: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  summary: { fontSize: 12, color: 'var(--ff-text-secondary)', margin: '0 0 8px' },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 },
  group: { background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: '8px 12px', marginBottom: 8 },
  ghead: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 8px', marginBottom: 8 },
  gtitle: { ...headingCard },
  gact: { marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
  tiles: { display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' },
  tile: { border: '1px solid var(--ff-border)', borderRadius: 8, padding: 8, minWidth: 0, background: 'var(--ff-surface)' },
  tileOn: { border: '1px solid var(--ff-blue)', background: 'color-mix(in srgb, var(--ff-blue) 6%, transparent)' },
  top: { display: 'flex', gap: 8, alignItems: 'flex-start' },
  tick: { marginTop: 2, flexShrink: 0, cursor: 'pointer' },
  thumb: { flex: 1, minWidth: 0, height: 160, borderRadius: 6, objectFit: 'contain', background: 'var(--ff-border)' },
  size: { fontSize: 12, color: 'var(--ff-text)' },
  title: { fontSize: 13, fontWeight: 700, color: 'var(--ff-text)', marginTop: 6, overflowWrap: 'anywhere' },
  foot: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' },
  badge: { fontSize: 11, borderRadius: 8, padding: '0px 8px', background: 'var(--ff-border)', color: 'var(--ff-text-secondary)' },
  badgeFirst: { background: 'var(--ff-success-bg)', color: 'var(--ff-success)' },
  open: { ...linkBtn, marginLeft: 'auto' },
  link: { background: 'none', border: 'none', color: 'var(--ff-blue)', cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline', padding: 0 },
  more: { width: '100%', padding: 8, background: 'none', border: '1px dashed var(--ff-line-strong)', borderRadius: 8, color: 'var(--ff-text-secondary)', fontSize: 13, cursor: 'pointer', marginBottom: 12 }
}
