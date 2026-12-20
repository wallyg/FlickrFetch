import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import BatchEditButton from './BatchEditButton'
import type { AlbumFitPhoto, DayPhoto, DayView, KeptPerson, MapFilter, PrivacyScope } from '../../shared/types'
import { MONTHS, pad2, hourLabel, PhotoTile } from './DateViewParts'
import ShareDialog from './ShareDialog'
import PhotoPeek from './PhotoPeek'
import LoadFailed from './LoadFailed'
import DateFilterBar, { dateExtra, extraNote, openTitle, rangeOpts, type MediaChoice, type RangeOpts } from './DateFilterBar'
import type { PrivacyFilter } from './PhotoGridShared'
import type { PickedAlbum } from './AlbumBox'
import ScreenTop from '../ui/ScreenTop'
import MoreMenu from '../ui/MoreMenu'
import { primaryBtn, quietBtn, linkBtn, pillBtn, selectedOn, chip as kitChip, chipCount as chipCountLook } from '../ui/kit'
import BackToTop from '../ui/BackToTop'
import { asButton } from '../ui/a11y'
import { itemsLabel, countOf } from '../../shared/counts'
import DayMapCard from './DayMapCard'
import { useTileSize, TILE_MIN, TILE_MAX } from '../hooks/useTileSize'
import { DownloadIcon } from '../ui/icons'
import { dayPageUrl } from '../../shared/dayLinks'
import DateInput from '../ui/DateInput'
import { nameOf } from './KeptTabs'
import type { TheirDrill } from './PhotoPeek'

const iconBlue: React.CSSProperties = { color: 'var(--ff-blue)', display: 'inline-flex' }

// On This Day: photos taken on this date in other years, grouped by year. Built from the local photo list
// (dates, titles, thumbnails, privacy), so it opens instantly. Nothing here changes Flickr or your files.

interface Props {
  refreshKey: number   // changes when the library is rescanned
  jumpTo: { month: number; day: number; year?: number; nonce: number } | null   // set by See in On This Day in the Timeline
  onOpenRange: (from: string, to: string, opts: RangeOpts) => void
  onDownload: (photos: { id: string; title: string }[], title: string, note: string) => void
  onFullRescan: () => void
  onShowOnMap?: (filter: MapFilter, albums: { id: string; title: string }[]) => void   // opens the Map on these photos (#305)
  owner?: KeptPerson | null   // someone you keep (#415), shown on their page in Discover; null is your own photos
  onTheirDrill?: (d: TheirDrill) => void   // a tag or date clicked on one of their photos
}
const LEVEL: Record<PrivacyFilter, 0 | 1 | 2 | 3 | 4 | undefined> = { all: undefined, public: 0, friends: 1, family: 2, friendsFamily: 3, private: 4 }

const PREVIEW = 8   // photos shown per year before "Show all"

export default function OnThisDayPanel({ refreshKey, jumpTo, onOpenRange, onDownload, onFullRescan, onShowOnMap: showOnMapProp, owner = null, onTheirDrill }: Props): React.JSX.Element {
  // Someone else's photos (#415): their kept list, with your own tools hidden (the Map, the collage, the organizer, editing, your albums)
  const mine = owner === null
  const onShowOnMap = mine ? showOnMapProp : undefined
  const [tileSize, setTileSize] = useTileSize()
  const now = new Date()
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [day, setDay] = useState(now.getDate())
  const scope: PrivacyScope = 'all'   // the privacy choice is one of the filters now (six levels, as on the other tabs)
  const [privacy, setPrivacy] = useState<PrivacyFilter>('all')
  const [tag, setTag] = useState<{ key: string; label: string } | null>(null)   // show only photos with this tag
  const [media, setMedia] = useState<MediaChoice>('all')   // All, Photos or Videos
  const [albums, setAlbums] = useState<PickedAlbum[]>([])   // only photos in any of these albums
  const extra = useMemo(() => { const x = dateExtra(mine ? media : media, mine ? albums : [], privacy); return owner ? { ...(x ?? {}), owner: owner.nsid } : x }, [media, albums, privacy, owner, mine])

  const [data, setData] = useState<DayView | null>(null)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, DayPhoto[]>>({})
  const [allYears, setAllYears] = useState(false)   // Across the years: the five biggest years, or every year
  const [selected, setSelected] = useState<Map<string, DayPhoto>>(new Map())
  const [share, setShare] = useState<{ source: 'years' | 'year' | 'ticked'; year?: string } | null>(null)   // the collage maker, opened for one of three sources
  const [nsid, setNsid] = useState('')   // your account, for "On Flickr"
  const pageNsid = owner ? owner.nsid : nsid   // whose Flickr pages "On Flickr" opens: someone you keep has their own (#415)
  const [selectMode, setSelectMode] = useState(false)   // Select photos: a click ticks a photo; otherwise a click opens it
  const [peek, setPeek] = useState<string | null>(null)   // the photo open in the viewer, by id
  const [insightsOpen, setInsightsOpen] = useState<boolean>(() => { try { return localStorage.getItem('ff-otd-insights') === 'open' } catch { return false } })   // the insights fold into one line; remembered
  const toggleInsights = (): void => setInsightsOpen(o => { try { localStorage.setItem('ff-otd-insights', o ? 'closed' : 'open') } catch { /* not remembered, still works */ } return !o })
  const reqRef = useRef(0)
  const viewRef = useRef(0)   // changes whenever the day or a filter does, so a slow "Show all" for the day you left is ignored
  const dateRef = useRef<HTMLInputElement>(null)
  const handledJump = useRef(0)
  // The insights band measures its own width (Clara, 3.31 UAT): four columns when there is room, two by two in a narrower window, one when small
  const [bandW, setBandW] = useState(1000)
  const bandObs = useRef<ResizeObserver | null>(null)
  const bandRef = useCallback((el: HTMLDivElement | null) => {
    bandObs.current?.disconnect(); bandObs.current = null
    if (!el) return
    setBandW(el.clientWidth)
    const ro = new ResizeObserver(() => setBandW(el.clientWidth))
    ro.observe(el); bandObs.current = ro
  }, [])
  const [pendingYear, setPendingYear] = useState<number | null>(null)

  const load = useCallback(async () => {
    const req = ++reqRef.current
    setFailed(false)
    try {
      const v = await window.flickrAPI.getDayView({ month, day, scope, perYear: 12, tag: tag?.key, ...extra })
      if (req !== reqRef.current) return
      setData(v)
    } catch {
      if (req === reqRef.current) setFailed(true)
    }
  }, [month, day, scope, tag, extra])

  useEffect(() => { void load() }, [load, refreshKey])
  useEffect(() => { void window.flickrAPI.getAuthState().then(a => setNsid(a.user?.nsid ?? '')).catch(() => setNsid('')) }, [])
  useEffect(() => { viewRef.current++; setExpanded({}); setSelected(new Map()); setSelectMode(false); setPeek(null) }, [month, day, scope, tag, extra])
  useEffect(() => { setAllYears(false) }, [month, day])   // a new day starts on its top five years

  // See in On This Day (from a Timeline day) lands here on that date
  useEffect(() => {
    if (!jumpTo || handledJump.current === jumpTo.nonce) return
    handledJump.current = jumpTo.nonce
    changeDay(jumpTo.month, jumpTo.day)
    setPendingYear(jumpTo.year ?? null)
  }, [jumpTo])
  useEffect(() => {
    if (pendingYear === null || !data || data.month !== month || data.day !== day) return
    document.getElementById(`otd-year-${pendingYear}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    setPendingYear(null)
  }, [pendingYear, data, month, day])

  // A tag filter belongs to one day, so changing the day clears it in the same step (one load, not two)
  const changeDay = (m: number, d: number): void => { setTag(null); setMonth(m); setDay(d) }
  const step = (to: { month: number; day: number }): void => changeDay(to.month, to.day)
  const goToday = (): void => { const d = new Date(); changeDay(d.getMonth() + 1, d.getDate()) }

  const showAll = async (year: string): Promise<void> => {
    const view = viewRef.current
    const all = await window.flickrAPI.getDayPhotos({ month, day, year, scope, offset: 0, limit: 1000, tag: tag?.key, ...extra })
    if (view !== viewRef.current) return
    setExpanded(e => ({ ...e, [year]: all }))
  }
  const toggle = (p: DayPhoto): void => setSelected(prev => { const n = new Map(prev); if (n.has(p.id)) n.delete(p.id); else n.set(p.id, p); return n })

  const dateLabel = `${MONTHS[month - 1]} ${day}`
  const scopeNote = (tag ? ` (tagged ${tag.label})` : '') + extraNote(media, mine ? albums : [], privacy)
  // Another person's photos start clean: your albums don't apply, and a tag picked for someone else may not be theirs
  const ownerKey = owner?.nsid ?? ''
  useEffect(() => { setTag(null); setAlbums([]) }, [ownerKey])
  const download = async (year?: string): Promise<void> => {
    const photos = await window.flickrAPI.getDatePhotoIds({ kind: 'day', month, day, year, scope, tag: tag?.key, ...extra })
    if (photos.length === 0) return
    onDownload(photos, `On This Day, ${dateLabel}${year ? ` ${year}` : ''}`, `Photos taken on ${dateLabel}${year ? `, ${year}` : ' in every year'}${scopeNote}`)
  }
  const downloadSelected = (): void => {
    const photos = [...selected.values()].map(p => ({ id: p.id, title: p.title }))
    onDownload(photos, `On This Day, ${dateLabel} (selected)`, 'Only the photos you selected')
  }
  const openYear = (year: string): void => onOpenRange(`${year}-${pad2(month)}-${pad2(day)}`, `${year}-${pad2(month)}-${pad2(day)}`, rangeOpts(extra, tag?.label))

  // The collage maker has one door, with three sources inside it (one photo from each year, one year only, the photos you ticked). Videos are left out.
  const isStill = (p: DayPhoto): boolean => p.media !== 'video'
  const pickedStills = [...selected.values()].filter(isStill)
  const startShare = (source: 'years' | 'year' | 'ticked', year?: string): void => { if (data) setShare({ source, year }) }
  // One year's photos, all of them, so the maker can pick, replace and shuffle among every one (#164)
  const loadYearStills = async (year: string): Promise<DayPhoto[]> => {
    const all = await window.flickrAPI.getDayPhotos({ month, day, year, scope, offset: 0, limit: 1000, tag: tag?.key, ...extra })
    return all.filter(isStill)
  }

  // The photos the viewer steps through, in the order they are on the page (newest year first)
  const peekList = useMemo<AlbumFitPhoto[]>(() => (data ? data.years.flatMap(y => expanded[y.year] ?? y.photos.slice(0, PREVIEW)).map(p => ({ photoId: p.id, title: p.title, thumbUrl: p.thumbUrl, flickrUrl: '', privacy: p.privacy, dateTaken: p.dateTaken, media: p.media })) : []), [data, expanded])

  // One list that only changes when the photos do, so the collage maker is not restarted by every redraw of the page
  const candidates = useMemo(() => (data ? data.years.flatMap(y => expanded[y.year] ?? y.photos).filter(p => p.media !== 'video') : []), [data, expanded])

  const whose = owner ? `${nameOf(owner)}’s` : 'your'
  if (!data) return <div style={styles.pad}>{failed ? <LoadFailed what={`${whose} photos`} onRetry={() => void load()} /> : <span style={styles.muted}>Loading {whose} photos…</span>}</div>
  // Someone else's list with no dates to show is never a reason to rebuild your library (3.32 code review)
  if (!data.hasData && owner) return <div style={styles.pad}><span style={styles.muted}>None of {nameOf(owner)}’s photos say when they were taken, so there’s nothing to show here.</span></div>
  if (!data.hasData) return <div style={styles.pad}><span style={styles.muted}>On This Day needs your photos' dates, and FlickrFetch hasn't read them yet. Press Open Health Check, then press the Library button at the top and choose Rebuild from scratch.</span> <button style={linkBtn} onClick={onFullRescan}>Open Health Check ›</button></div>

  const ins = data.insights
  const isToday = month === now.getMonth() + 1 && day === now.getDate()
  // The same photos on the Map: this month and day in every year, with the day's filters (on today, this year's photos are left out, as here)
  const mapFilter: MapFilter = {
    monthDay: month * 100 + day, ...(isToday ? { skipYear: now.getFullYear() } : {}),
    ...(media !== 'all' ? { media } : {}), ...(LEVEL[privacy] !== undefined ? { privacy: LEVEL[privacy] } : {}),
    ...(albums.length ? { albumIds: albums.map(a => a.id) } : {}), ...(tag ? { tags: [tag.key], tagMode: 'any' as const } : {})
  }
  const showDayOnMap = (): void => onShowOnMap?.(mapFilter, albums.map(a => ({ id: a.id, title: a.title })))
  const showYearOnMap = (year: string): void => { const d = Number(`${year}${pad2(month)}${pad2(day)}`); const { monthDay: _m, skipYear: _s, ...rest } = mapFilter; onShowOnMap?.({ ...rest, dateField: 'taken', dateFrom: d, dateTo: d }, albums.map(a => ({ id: a.id, title: a.title }))) }
  const located = ins.withLocation
  const locatedText = located === 0 ? 'None have a location' : located === data.total ? (located === 1 ? 'This photo has a location' : `All ${located.toLocaleString()} have a location`) : `${located.toLocaleString()} of ${data.total.toLocaleString()} have a location`   // "All 239", not "239 of 239" (Clara, 3.31 UAT)
  const zeroNote = ins.atZero ? ` ${countOf(ins.atZero, 'more is', 'more are')} placed at 0, 0, a spot in the ocean that almost always means a wrong location.` : ''
  const byCount = [...data.years].sort((a, b) => b.count - a.count)
  const topYear = byCount[0]
  const TOP_YEARS = 8   // the years have a column of their own, so up to 8 fit (Clara, 3.31 UAT)
  const manyYears = data.years.length > TOP_YEARS
  // The five years with the most photos (still shown newest first), or every year once asked
  const yearRows = manyYears && !allYears ? byCount.slice(0, TOP_YEARS).sort((a, b) => Number(b.year) - Number(a.year)) : data.years
  const maxHour = Math.max(1, ...ins.hourCounts)
  const peakHour = ins.hourCounts.indexOf(maxHour)
  const hasHours = ins.hourCounts.some(n => n > 0)
  // The one-line version of the insights, shown while they are folded
  const insightsLine = [
    `${itemsLabel(data.total, data.videos)} from ${countOf(data.years.length, 'year')}`,
    data.years.length > 1 && topYear ? `most in ${topYear.year} (${topYear.count.toLocaleString()})` : null,
    ins.topTags.length > 0 ? `top tags: ${ins.topTags.slice(0, 3).map(t => t.name).join(', ')}` : null,
    hasHours ? `busiest around ${hourLabel(peakHour)}` : null
  ].filter(Boolean).join(' · ')
  const openPicker = (): void => {
    const el = dateRef.current
    if (!el) return
    try { el.showPicker() } catch { el.focus(); el.click() }
  }

  return (
    <div style={styles.wrap}>
      <div style={{ borderBottom: '1px solid var(--ff-line-strong)', paddingBottom: 12, marginBottom: 8 }}>
      <ScreenTop
        context={<>
        <button style={styles.bigTile} onClick={openPicker} title="Pick any date; only the month and day are used" aria-label="Pick a date">
          <div style={styles.bigMonth}>{MONTHS[month - 1].slice(0, 3).toUpperCase()}</div>
          <div style={styles.bigDay}>{day}</div>
        </button>
        <div style={styles.headText}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
            <span style={styles.title}>On This Day</span>
            <span style={styles.count} title="Uses the date each photo was taken">{itemsLabel(data.total, data.videos)}<span style={styles.countNote}>{scopeNote}</span></span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, position: 'relative', flexWrap: 'wrap' }}>
            <div style={styles.navSeg}>
              {/* Seek, like a car radio (3.32 UAT): jump past empty days to the nearest date with photos. The arrows still step one day */}
              <button style={styles.navBtn} disabled={!data.seekPrev} onClick={() => data.seekPrev && step(data.seekPrev)}
                title={data.seekPrev ? `Go back to ${MONTHS[data.seekPrev.month - 1]} ${data.seekPrev.day}, the nearest earlier date with photos (${itemsLabel(data.seekPrev.count, data.seekPrev.videos ?? 0)})` : 'No other date has photos'}
                aria-label={data.seekPrev ? `Back to the nearest date with photos, ${MONTHS[data.seekPrev.month - 1]} ${data.seekPrev.day}` : 'No other date has photos'}>« {data.seekPrev ? `${MONTHS[data.seekPrev.month - 1].slice(0, 3)} ${data.seekPrev.day}` : ''}</button>
              <button style={styles.navBtn} onClick={() => step(data.prev)}>‹ {isToday ? 'Yesterday' : 'Previous day'} <span style={styles.muted}>({data.prev.count.toLocaleString()})</span></button>
              <button style={styles.navBtn} onClick={openPicker} title="Pick any date; only the month and day are used"><Icon name="calendar" /> Jump to date…</button>
              <button style={styles.navBtn} onClick={() => step(data.next)}>{isToday ? 'Tomorrow' : 'Next day'} <span style={styles.muted}>({data.next.count.toLocaleString()})</span> ›</button>
              <button style={{ ...styles.navBtn, borderRight: 'none' }} disabled={!data.seekNext} onClick={() => data.seekNext && step(data.seekNext)}
                title={data.seekNext ? `Go ahead to ${MONTHS[data.seekNext.month - 1]} ${data.seekNext.day}, the nearest later date with photos (${itemsLabel(data.seekNext.count, data.seekNext.videos ?? 0)})` : 'No other date has photos'}
                aria-label={data.seekNext ? `Ahead to the nearest date with photos, ${MONTHS[data.seekNext.month - 1]} ${data.seekNext.day}` : 'No other date has photos'}>{data.seekNext ? `${MONTHS[data.seekNext.month - 1].slice(0, 3)} ${data.seekNext.day}` : ''} »</button>
            </div>
            {!isToday && <button style={quietBtn} onClick={goToday}>Today</button>}
            <DateInput
              ref={dateRef}
              aria-label="Jump to date"
              tabIndex={-1}
              style={{ position: 'absolute', left: 0, top: '100%', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
              onChange={e => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(e.target.value); if (m) changeDay(Number(m[1]), Number(m[2])) }}
            />
          </div>
        </div>
        </>}
        actions={<>
          {mine && <button style={styles.cta} disabled={data.total - data.videos === 0} onClick={() => startShare('years')} title={data.videos > 0 ? 'Videos are left out of collages' : undefined}>
            <span style={styles.stack} aria-hidden="true"><s style={{ ...styles.stackCard, left: 0, top: 3, transform: 'rotate(-12deg)' }} /><s style={{ ...styles.stackCard, left: 6, top: 0, transform: 'rotate(3deg)' }} /><s style={{ ...styles.stackCard, left: 12, top: 3, transform: 'rotate(15deg)' }} /></span>
            Make a collage
          </button>}
          <button style={{ ...pillBtn, padding: '4px 12px', fontSize: 13 }} disabled={data.total === 0} onClick={() => void download()}><span style={iconBlue}><DownloadIcon /></span>Download all {data.total.toLocaleString()}</button>
          {!selectMode && <button style={{ ...pillBtn, padding: '4px 12px', fontSize: 13 }} disabled={data.total === 0} onClick={() => setSelectMode(true)} title="Select photos to make a collage or download them"><span style={iconBlue}><Icon name="check" /></span>Select photos</button>}
          <MoreMenu label="Open" items={[
            ...(mine ? [{ key: 'map', label: 'On the Map', disabled: located === 0 || !onShowOnMap, onClick: showDayOnMap, title: located === 0 ? 'None of these photos have a location' : `${dateLabel} in every year, on the Map` }] : []),
            { key: 'flickr', label: 'On Flickr', hint: 'pick a year', disabled: true, onClick: () => undefined, title: 'Flickr cannot show this day across every year. Use Open on a year below.' }
          ]}>
            {mine && <BatchEditButton style={styles.menuBtn} label="In Flickr's organizer" getIds={async () => (await window.flickrAPI.getDatePhotoIds({ kind: 'day', month, day, scope, tag: tag?.key, ...extra })).map(p => p.id)} />}
          </MoreMenu>
        </>}
        filters={<>
        <DateFilterBar media={media} onMedia={setMedia} privacy={privacy} onPrivacy={setPrivacy} albums={mine ? albums : []} onAlbums={setAlbums} hideAlbums={!mine}
          levels={data.levels} hasCatalog={data.hasCatalog} onOpenHealth={onFullRescan}
          onClearAll={() => { setMedia('all'); setPrivacy('all'); setAlbums([]); setTag(null) }} />
        </>}
        info={<>
        {data.hasCatalog && <span style={styles.muted}><Icon name="lock" /> marks photos that are not public. The numbers on {isToday ? 'Yesterday and Tomorrow' : 'Previous day and Next day'} count only photos that match your filters.</span>}
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title={`Photo size: ${tileSize}px`}>
          <span style={styles.muted}>Photo size</span>
          <input type="range" min={TILE_MIN} max={TILE_MAX} step={5} value={tileSize} onChange={e => setTileSize(Number(e.target.value))} style={{ width: 110 }} aria-label="Photo size" />
        </label>
        </>}
      />
      </div>

      {tag && (
        <div style={styles.row}>
          <span style={{ ...styles.tagChip, ...selectedOn, cursor: 'default' }}>Only photos tagged {tag.label}
            <button style={{ ...linkBtn, marginLeft: 8, color: 'var(--ff-pink-action)' }} onClick={() => setTag(null)} aria-label="Show all photos again"><Icon name="close" /></button>
          </span>
          <span style={styles.muted}>The counts, years and insights include only photos with this tag.</span>
        </div>
      )}

      {selectMode && (
        <div style={{ ...styles.row, justifyContent: 'flex-end' }}>
          {/* The same words on every select row, as on the Photostream, albums and the Timeline (3.32 UAT) */}
          <span style={styles.muted} role="status">{selected.size > 0 ? `${countOf(selected.size, 'photo')} selected` : 'Click photos to select them.'}</span>
          {(() => {
            const shown = data.years.flatMap(g => expanded[g.year] ?? g.photos.slice(0, PREVIEW))
            return shown.length > 0 && selected.size < shown.length
              ? <button style={pillBtn} title={`Select the ${countOf(shown.length, 'photo')} shown below.`} onClick={() => setSelected(new Map(shown.map(p => [p.id, p] as const)))}>Select all {shown.length.toLocaleString()} shown</button>
              : null
          })()}
          {mine && <button style={pillBtn} onClick={() => startShare('ticked')} disabled={pickedStills.length < 2} title={pickedStills.length < selected.size ? 'Videos are left out of collages' : 'Make a collage from the photos you selected'}><span style={iconBlue}><Icon name="collage" /></span>Collage</button>}
          <button style={pillBtn} disabled={selected.size === 0} onClick={downloadSelected}><span style={iconBlue}><DownloadIcon /></span>{selected.size > 0 ? `Download ${countOf(selected.size, 'photo')}` : 'Download selected'}</button>
          <MoreMenu label="Open" items={[
            { key: 'app', label: 'In FlickrFetch', hint: 'not for selected photos', disabled: true, onClick: () => undefined, title: 'FlickrFetch opens a date, not a hand-picked set of photos' },
            { key: 'flickr', label: 'On Flickr', hint: 'not for selected photos', disabled: true, onClick: () => undefined, title: 'Flickr has no page for a hand-picked set of photos' }
          ]}>
            {mine && <BatchEditButton style={styles.menuBtn} label="In Flickr's organizer" getIds={async () => [...selected.values()].map(p => p.id)} />}
          </MoreMenu>
          {selected.size > 0 && <button style={linkBtn} onClick={() => setSelected(new Map())}>Clear selection</button>}
          <button style={pillBtn} onClick={() => { setSelectMode(false); setSelected(new Map()) }}>Done</button>
        </div>
      )}

      {data.total === 0 ? (
        <div style={{ ...styles.muted, padding: '24px 4px' }}>
          {tag || media !== 'all' || privacy !== 'all' || albums.length > 0
            ? <>No photos on {dateLabel} match your filters. Change a filter, or <button style={linkBtn} onClick={() => { setMedia('all'); setPrivacy('all'); setAlbums([]); setTag(null) }}>Clear all</button>.</>
            : data.seekPrev && data.seekNext
              // Point to the seek buttons, which land on photos; the one-day arrows often don't for someone who posts now and then (3.32 dev check)
              ? <>No photos were taken on {dateLabel} in any year. Click « {MONTHS[data.seekPrev.month - 1].slice(0, 3)} {data.seekPrev.day} or {MONTHS[data.seekNext.month - 1].slice(0, 3)} {data.seekNext.day} » to go to the nearest date with photos, or Jump to date.</>
              : <>No photos were taken on {dateLabel} in any year. Try ‹ {isToday ? 'Yesterday' : 'Previous day'} or {isToday ? 'Tomorrow' : 'Next day'} ›, or Jump to date.</>}
        </div>
      ) : (
        <>
          <div style={styles.insightsBar}>
            {insightsOpen ? <span style={{ ...styles.muted, flex: 1 }}>Insights for {dateLabel}</span> : (
              <span style={styles.insightsLine}>{insightsLine} · {located > 0 && onShowOnMap
                ? <button style={{ ...linkBtn, fontSize: 12 }} onClick={showDayOnMap} title="Open these photos on the Map">{locatedText}</button>
                : locatedText}</span>
            )}
            <button style={{ ...linkBtn, display: 'inline-flex', alignItems: 'center', gap: 4 }} aria-expanded={insightsOpen} onClick={toggleInsights}>
              {insightsOpen ? 'Hide insights' : 'Show insights'}<span style={{ display: 'inline-flex', transform: insightsOpen ? 'rotate(180deg)' : undefined }}><Icon name="chevronDown" /></span>
            </button>
          </div>
          {insightsOpen && <div ref={bandRef} style={{ ...styles.insights, gridTemplateColumns: bandW >= 830 ? BAND_WIDE : bandW >= 440 ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)' }}>
            {/* Years, tags, time of day and places side by side (owner and Clara, 3.31 UAT). All four show on every day, so the band holds still
                as you step through days; an empty one says so in a line */}
            <Insight icon={<Icon name="calendar" />} title="Across the years">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {yearRows.map(g => (
                  <div key={g.year} style={styles.yearBar} {...asButton(() => document.getElementById(`otd-year-${g.year}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))} title={`${countOf(g.count, 'photo')} in ${g.year}. Click to jump there.`}>
                    <span style={{ width: 34, color: 'var(--ff-text)' }}>{g.year}</span>
                    <span style={{ flex: 1, minWidth: 0 }}><i style={{ display: 'block', height: 8, borderRadius: 6, width: `${Math.max(3, (g.count / (topYear?.count || 1)) * 100)}%`, background: g === topYear ? 'var(--ff-pink)' : '#e6b0cb' }} /></span>
                    <span style={{ color: 'var(--ff-text-secondary)', textAlign: 'right', whiteSpace: 'nowrap' }}>{g.count.toLocaleString()}{g === topYear && data.years.length > 1 ? ' · most' : ''}</span>
                  </div>
                ))}
              </div>
              {manyYears && (
                <button style={{ ...linkBtn, marginTop: 6, alignSelf: 'flex-start' }} onClick={() => setAllYears(a => !a)}>{allYears ? `Show only the top ${TOP_YEARS} years` : `Show all ${data.years.length} years`}</button>
              )}
            </Insight>
            <Insight icon={<Icon name="tag" />} title="Most-used tags">
              {ins.topTags.length === 0 ? <span style={styles.muted}>None of these photos have tags.</span> : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>{ins.topTags.slice(0, 6).map(t => {
                  const on = tag?.key === t.key
                  return (
                    <button key={t.key} aria-pressed={on} style={{ ...styles.tagChip, ...(on ? selectedOn : {}) }} title={on ? 'Show all photos again' : `Show only photos tagged ${t.name}`} onClick={() => setTag(on ? null : { key: t.key, label: t.name })}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{t.name}</span><span style={styles.tagCount}>{t.count.toLocaleString()}</span>
                    </button>
                  )
                })}</div>
              )}
            </Insight>
            <Insight icon={<Icon name="clock" />} title="Time of day">
              {!hasHours ? <span style={styles.muted}>None of these photos show what time they were taken.</span> : <>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 40 }}>
                  {ins.hourCounts.map((n, h) => <i key={h} title={`${hourLabel(h)}: ${countOf(n, 'photo')}`} style={{ flex: 1, display: 'block', height: Math.max(2, (n / maxHour) * 40), borderRadius: '2px 2px 0 0', background: h === peakHour ? 'var(--ff-navy)' : '#b8c4dc' }} />)}
                </div>
                {/* Each label sits under its own hour. Spread edge to edge, "6 pm" stood under 11 pm (3.31 UAT) */}
                <div style={styles.hourAxis} aria-hidden="true">
                  {HOUR_MARKS.map(h => <span key={h} style={{ position: 'absolute', left: `${hourCentre(h)}%`, transform: h === 0 ? 'translateX(-4px)' : 'translateX(-50%)', whiteSpace: 'nowrap' }}>{hourLabel(h)}</span>)}
                </div>
                <div style={{ marginTop: 6 }}>Busiest around {hourLabel(peakHour)} ({countOf(maxHour, 'photo')}).</div>
              </>}
            </Insight>
            {/* Places: a still picture of where the day's photos were taken, which opens the Map (#305). No map when none have a location */}
            <Insight icon={<Icon name="pin" />} title="Places">
              {located > 0 && (onShowOnMap || !mine) && <DayMapCard filter={mine ? mapFilter : { ...mapFilter, owner: owner?.nsid }} onOpen={mine ? showDayOnMap : undefined} label={mine ? `Map of ${countOf(located, 'photo')} from ${dateLabel}. Opens the Map.` : `Map of ${countOf(located, 'photo')} from ${dateLabel}.`} />}
              <div style={{ marginTop: located > 0 ? 6 : 0 }}>{located === 0 ? `None of the ${data.total.toLocaleString()} have a location.` : `${locatedText}.`}{zeroNote}</div>
            </Insight>
          </div>}

          <div style={styles.sectionRule}><span>Photos by year</span><i style={{ flex: 1, height: 1, background: 'var(--ff-line-strong)' }} /></div>

          {data.years.map((g, yi) => {
            const shown = expanded[g.year] ?? g.photos.slice(0, PREVIEW)
            const ago = new Date().getFullYear() - Number(g.year)
            return (
              <div key={g.year} id={`otd-year-${g.year}`} style={yi === 0 ? { margin: '16px 0 4px' } : { margin: '24px 0 4px', paddingTop: 16, borderTop: '1px solid var(--ff-line-strong)' }}>
                <div style={styles.yearHead}>
                  <b style={{ fontSize: 16 }}>{g.year}</b>
                  <span style={styles.muted}>{ago === 0 ? 'this year' : `${ago} year${ago === 1 ? '' : 's'} ago`} · {itemsLabel(g.count, g.videos)}</span>
                  <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                    {mine && g.count - g.videos >= 2 && <button style={pillBtn} onClick={() => startShare('year', g.year)} title={`Make a collage from the photos taken on ${dateLabel}, ${g.year}`}><span style={iconBlue}><Icon name="collage" /></span>Collage</button>}
                    <button style={pillBtn} onClick={() => void download(g.year)} title={g.count === 1 ? `Download the ${g.videos ? 'video' : 'photo'} taken on ${dateLabel}, ${g.year}` : `Download the ${itemsLabel(g.count, g.videos)} taken on ${dateLabel}, ${g.year}`}><span style={iconBlue}><DownloadIcon /></span>Download</button>
                    <MoreMenu label="Open" items={[
                      ...(mine ? [{ key: 'app', label: 'In FlickrFetch', onClick: () => openYear(g.year), title: openTitle(extra, 'that date') }] : []),
                      ...(onShowOnMap && located > 0 ? [{ key: 'map', label: 'On the Map', onClick: () => showYearOnMap(g.year), title: `${dateLabel}, ${g.year}, on the Map` }] : []),
                      { key: 'flickr', label: 'On Flickr', hint: tag ? 'not with a tag' : undefined, disabled: !pageNsid || !!tag, onClick: () => window.flickrAPI.openExternal(dayPageUrl(pageNsid, g.year, month, day)), title: tag ? "Flickr's date pages cannot show one tag" : !pageNsid ? 'Sign in to Flickr to open this' : mine ? `Open your Flickr page to see photos taken on ${dateLabel}, ${g.year}.` : `Open ${owner ? `${nameOf(owner)}’s` : 'their'} Flickr page to see photos taken on ${dateLabel}, ${g.year}.` }
                    ]}>
                      {mine && <BatchEditButton style={styles.menuBtn} label="In Flickr's organizer" getIds={async () => (await window.flickrAPI.getDatePhotoIds({ kind: 'day', month, day, year: g.year, scope, tag: tag?.key, ...extra })).map(p => p.id)} />}
                    </MoreMenu>
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${tileSize}px, 1fr))`, gap: 8 }}>
                  {shown.map(p => <PhotoTile key={p.id} mine={mine} photo={p} selected={selected.has(p.id)} selectMode={selectMode} onClick={() => (selectMode ? toggle(p) : setPeek(p.id))} />)}
                  {!expanded[g.year] && g.count > PREVIEW && (
                    <button style={styles.more} onClick={() => void showAll(g.year)}>Show all {g.count.toLocaleString()}</button>
                  )}
                </div>
              </div>
            )
          })}
        </>
      )}

      <BackToTop />

      {peek && peekList.length > 0 && <PhotoPeek inPane notMine={!mine} onTheirDrill={mine ? undefined : onTheirDrill} photos={peekList} start={Math.max(0, peekList.findIndex(p => p.photoId === peek))} sourceName={`On This Day, ${dateLabel}`} onClose={() => setPeek(null)} />}

      {share && (
        <ShareDialog
          years={data.years.map(y => ({ year: y.year, count: y.count - y.videos })).filter(y => y.count > 0)}
          candidates={candidates}
          ticked={pickedStills}
          initialSource={share.source}
          initialYear={share.year}
          loadYear={loadYearStills}
          tag={tag?.key}
          defaultPublicOnly={privacy === 'public'}
          month={month}
          day={day}
          onClose={() => setShare(null)}
        />
      )}
    </div>
  )
}

// Clara's widths (3.31 UAT): years, tags, time of day, then the map, which keeps about the size it had
const BAND_WIDE = 'minmax(180px, 1fr) minmax(160px, 1fr) minmax(200px, 1.2fr) minmax(260px, 1.6fr)'
const HOUR_MARKS = [0, 6, 12, 18]
/** Where an hour's bar sits across the chart, in percent: the middle of bar h of 24. */
export const hourCentre = (h: number): number => ((h + 0.5) / 24) * 100

function Insight({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{ background: 'var(--ff-warm)', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: 'var(--ff-text)', minWidth: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
      <b style={{ display: 'block', fontSize: 11, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--ff-text-secondary)', marginBottom: 8 }}>{icon} {title}</b>
      {children}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { height: '100%', boxSizing: 'border-box', overflowY: 'auto', padding: '8px 24px 24px' },   // the tab pane is a fixed box, so this panel scrolls inside it
  pad: { padding: '40px 24px' },
  muted: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  hero: { display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '4px 0 12px', borderBottom: '1px solid var(--ff-line-strong)' },
  bigTile: { width: 72, flexShrink: 0, borderRadius: 12, overflow: 'hidden', background: 'var(--ff-surface)', boxShadow: '0 3px 12px color-mix(in srgb, var(--ff-navy) 22%, transparent)', textAlign: 'center', border: 'none', padding: 0, cursor: 'pointer' },
  bigMonth: { background: 'var(--ff-pink)', color: 'var(--ff-white)', fontSize: 12, fontWeight: 700, letterSpacing: '0.2em', padding: '4px 0 4px' },
  bigDay: { fontSize: 38, fontWeight: 700, color: 'var(--ff-navy)', lineHeight: '48px' },
  headText: { flex: '1 1 auto', minWidth: 0 },
  menuBtn: { background: 'none', border: 'none', padding: '6px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer', textAlign: 'left', width: '100%' },   // its own width, so the buttons wrap under it in a narrow window instead of squeezing the day buttons
  title: { fontSize: 24, fontWeight: 700, letterSpacing: '-0.5px', color: 'var(--ff-navy)', lineHeight: 1.1 },
  count: { fontSize: 16, fontWeight: 700, color: 'var(--ff-text)' },
  countNote: { fontSize: 13, fontWeight: 400, color: 'var(--ff-text-secondary)', marginLeft: 6 },
  actions: { display: 'flex', flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  navSeg: { display: 'inline-flex', flexShrink: 0, border: '1px solid var(--ff-line-strong)', borderRadius: 8, background: 'var(--ff-surface)', overflow: 'hidden' },   // never squeezed: the Today button wraps below instead
  navBtn: { background: 'var(--ff-surface)', border: 'none', borderRight: '1px solid var(--ff-border)', padding: '4px 12px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer', whiteSpace: 'nowrap' },
  cta: { ...primaryBtn, display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 12px 4px 12px' },   // the Main button, the same size as the buttons beside it, with a small picture as its icon (#251)
  stack: { position: 'relative', width: 26, height: 16, flexShrink: 0, display: 'block', marginLeft: 2 },   // room for the tilted left card, so it never touches the button's edge
  stackCard: { position: 'absolute', width: 13, height: 15, background: 'linear-gradient(135deg, #f0b15a, #6f93b8)', border: '1px solid var(--ff-white)', borderBottomWidth: 3, borderRadius: 4, boxShadow: '0 1px 2px var(--ff-shadow-strong)', display: 'block' },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '12px 0 8px' },
  insightsBar: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: 'var(--ff-warm)', borderRadius: 8, padding: '6px 12px', margin: '4px 0' },
  insightsLine: { flex: 1, minWidth: 200, fontSize: 12, color: 'var(--ff-text-secondary)' },
  hourAxis: { position: 'relative', height: 14, fontSize: 11, color: 'var(--ff-text-secondary)', marginTop: 2 },
  insights: { display: 'grid', gap: 8, margin: '4px 0', alignItems: 'stretch' },   // columns set by the band's width; cards stretch to one height
  yearBar: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' },
  tagCount: { ...chipCountLook, marginLeft: 4, fontSize: 12, whiteSpace: 'nowrap' },
  chips: { display: 'flex', gap: 4, flexWrap: 'wrap' },
  tagChip: { ...kitChip, padding: '2px 8px', fontSize: 12, textAlign: 'left', width: '100%', display: 'flex', justifyContent: 'space-between', gap: 8, boxSizing: 'border-box' },
  sectionRule: { display: 'flex', alignItems: 'center', gap: 8, margin: '24px 0 2px', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ff-text-secondary)' },
  yearHead: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 },
  
  more: { display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px dashed var(--ff-line-strong)', borderRadius: 8, color: 'var(--ff-text-secondary)', fontSize: 12, minHeight: 120, background: 'transparent', cursor: 'pointer' }
}
