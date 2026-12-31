import { useNewChecks } from '../ui/newChecks'
import React, { useEffect, useState } from 'react'
import { countOf } from '../../shared/counts'
import type { HealthCondition, HealthOverview as Overview } from '../../shared/types'
import { BarRow, Counts, RingParts, StatusLegend, COLORS, dash, pctLabel, statusFill } from './DashboardParts'
import { percent } from '../../shared/dashboardInsights'
import type { RingPart, StatusRow } from './DashboardParts'
import { asButton } from '../ui/a11y'
import { selectedOn, chip as chipBase } from '../ui/kit'
import { ruleById } from '../../shared/cleanupRules'
import AlbumBox, { type PickedAlbum } from './AlbumBox'

// The dashboard side of the metadata health report: how complete the library is, which gaps are
// biggest, how they spread across the years, and where they bunch up.

const NAMES = (c: HealthCondition): string => ruleById(`photos:${c}`)?.name ?? c
const PHRASES = (c: HealthCondition): string => ruleById(`photos:${c}`)?.phrase ?? c
type Metric = 'anyGap' | HealthCondition

export default function HealthOverview({ refreshKey, onOpenList, onOpenAlbum }: { refreshKey: number; onOpenList: (condition: HealthCondition, year?: string) => void; onOpenAlbum: (album: PickedAlbum, condition?: HealthCondition) => void }): React.JSX.Element {
  const isNew = useNewChecks()
  const [data, setData] = useState<Overview | null>(null)
  const [metric, setMetric] = useState<Metric>('anyGap')
  const [hot, setHot] = useState<number | null>(null)   // the ring part under the mouse
  const [more, setMore] = useState(false)               // Best places to start: five, or all
  const [moreAlbums, setMoreAlbums] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let stale = false   // an older answer arriving after a newer request is ignored
    setFailed(false)
    void window.flickrAPI.getHealthOverview().then(d => { if (!stale) setData(d) }).catch(() => { if (!stale) setFailed(true) })
    return () => { stale = true }
  }, [refreshKey, attempt])
  useEffect(() => window.flickrAPI.onSpellingChecked(() => setAttempt(n => n + 1)), [])   // a slow spell check finished

  if (!data) return <div style={dash.wrap}><span style={dash.muted}>{failed ? <>Couldn't load this. <button style={{ background: 'none', border: 'none', color: 'var(--ff-blue)', cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline', padding: 0 }} onClick={() => setAttempt(n => n + 1)}>Try again</button></> : 'Checking your photos…'}</span></div>
  if (!data.hasData) return <div style={dash.wrap}><span style={dash.muted}>Build your library list first: press the Library button at the top.</span></div>

  const fmt = (n: number): string => n.toLocaleString()
  const pct = percent   // the same wording everywhere (UAT 3.30)
  const frac = (n: number): number => (data.photos > 0 ? n / data.photos : 0)
  const mk = (n: number, color: string, short: string, legend: string): RingPart =>
    ({ n, color, short, fraction: frac(n), title: `${countOf(n, 'photo')} (${pct(n, data.photos)} of your library): ${legend.toLowerCase()}` })
  const fineN = Math.max(0, data.photos - data.withGap - data.warnOnly)
  const ringParts: RingPart[] = [
    mk(data.withGap, COLORS.open, 'issue', 'With an Issue'),
    mk(data.warnOnly, COLORS.warn, 'warning', 'Only a Warning'),
    mk(fineN, COLORS.fine, 'no problems', 'No problems')
  ]
  const legend: StatusRow[] = [
    { color: COLORS.open, label: 'Issue', photos: data.withGap, share: pct(data.withGap, data.photos), tip: data.twoOrMore > 0 ? `${fmt(data.twoOrMore)} of these have more than one problem` : 'Photos with a problem from a check set to Issue' },
    { color: COLORS.warn, label: 'Warning', photos: data.warnOnly, share: pct(data.warnOnly, data.photos), tip: 'Photos with no Issue, only a problem from a check set to Warning. Warnings aren\'t counted in the percentage' },
    { color: COLORS.fine, label: 'No problems', photos: fineN, share: pct(fineN, data.photos), tip: 'No problems found' }
  ]
  const stacked = metric === 'anyGap'   // All gaps: red = photos with an Issue gap, amber = photos with only a Warning gap
  const checkColor = (c: HealthCondition): string => (data.byType.find(t => t.condition === c)?.state === 'on' ? COLORS.open : COLORS.warn)   // one check: red when it is an Issue, amber when a Warning
  const share = (e: Overview['byYear'][number]): number => (e.total > 0 ? ((metric === 'anyGap' ? e.anyGap : e.by[metric]) + (stacked ? e.warnOnly : 0)) / e.total : 0)
  const reliable = data.byYear.filter(e => e.total >= 100)   // years with fewer photos are left out: their shares would jump around
  const topShare = Math.max(0.0001, ...reliable.map(share))
  const sortedTypes = data.byType.filter(t => t.state === 'on' && t.open > 0).sort((a, b) => b.open - a.open)
  const optionalTypes = data.byType.filter(t => t.state === 'optional' && t.open > 0).sort((a, b) => b.open - a.open)
  // Buttons for the four biggest checks; the rest are in a list
  const byBiggest = [...data.byType].sort((a, b) => b.open - a.open).map(t => t.condition)
  const quick = byBiggest.slice(0, 4)
  const rest = byBiggest.slice(4)
  const maxType = Math.max(1, ...sortedTypes.map(t => t.open))
  const maxOptionalType = Math.max(1, ...optionalTypes.map(t => t.open))

  const clusters = more ? data.clusters : data.clusters.slice(0, 5)

  return (
    <div style={dash.wrap}>
      <div style={dash.card}>
        <h3 style={dash.cardTitle}>How healthy are your photos?</h3>
        <div style={dash.ringWrap}>
          <RingParts label={pctLabel(data.photos > 0 ? data.complete / data.photos : 1)} sub="without an Issue" parts={ringParts} active={hot} onActive={setHot} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={dash.big}><b style={{ ...dash.bigNum, display: 'inline', marginRight: 6 }}>{fmt(data.photos)}</b>photos in your library</div>
            <StatusLegend rows={legend} withTags={false} />
            <div style={{ ...dash.muted, marginTop: 8 }}>Each photo is counted once, under its worst problem.</div>
          </div>
        </div>
      </div>

      <div style={{ ...dash.card, marginTop: 12 }}>
        <h3 style={dash.cardTitle}>Issues by type</h3>
        {sortedTypes.length === 0 && <span style={dash.muted}>No check is set to Issue (see Tune checks).</span>}
        {sortedTypes.map(t => (
          <BarRow key={t.condition} isNew={isNew(`photos:${t.condition}`)} name={NAMES(t.condition)} max={maxType} squeeze number={<Counts photos={t.open} />} onClick={() => onOpenList(t.condition)}
            parts={[{ value: t.open, color: COLORS.open, title: countOf(t.open, 'photo') }]} />
        ))}
        {sortedTypes.length > 1 && <div style={{ ...dash.muted, marginTop: 8 }}>
          Bar length is photos, on a squeezed scale so small rows stay visible. Compare the numbers, not the bars.
        </div>}
      </div>

      {optionalTypes.length > 0 && (
        <div style={{ ...dash.card, marginTop: 12 }}>
          <h3 style={dash.cardTitle}>Warnings by type <span style={dash.hint}>(not counted in the percentage)</span></h3>
          {optionalTypes.map(t => (
            <BarRow key={t.condition} isNew={isNew(`photos:${t.condition}`)} name={NAMES(t.condition)} max={maxOptionalType} squeeze number={<Counts photos={t.open} />} onClick={() => onOpenList(t.condition)}
              parts={[{ value: t.open, color: COLORS.warn, title: countOf(t.open, 'photo') }]} />
          ))}
        </div>
      )}

      <div style={dash.grid}>
        <div style={dash.card}>
          <h3 style={dash.cardTitle}>Problems by year taken <span style={dash.hint}>(share of that year's photos; years under 100 photos left out)</span></h3>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <button style={{ ...styles.chip, ...(metric === 'anyGap' ? styles.chipOn : {}) }} onClick={() => setMetric('anyGap')}>All problems</button>
            {quick.map(c => (
              <button key={c} style={{ ...styles.chip, ...(metric === c ? styles.chipOn : {}) }} onClick={() => setMetric(c)}>{NAMES(c)}</button>
            ))}
            {rest.length > 0 && (
              <select style={{ ...styles.chip, ...(rest.includes(metric as HealthCondition) ? styles.chipOn : {}) }} value={rest.includes(metric as HealthCondition) ? metric : ''} aria-label="Another check"
                onChange={e => { if (e.target.value) setMetric(e.target.value as HealthCondition) }}>
                <option value="">More checks…</option>
                {rest.map(c => <option key={c} value={c}>{NAMES(c)}</option>)}
              </select>
            )}
          </div>
          <div style={styles.years} role="img" aria-label="Bars by year showing the share of photos with the chosen problem">
            {reliable.map(e => {
              const tall = Math.max(2, (share(e) / topShare) * 100)
              if (!stacked) {
                return (
                  <div key={e.year} title={`${e.year}: ${Math.round(share(e) * 100)}% (${fmt(e.by[metric])} of ${fmt(e.total)})`}
                    style={{ ...styles.bar, height: `${tall}%`, ...statusFill(checkColor(metric as HealthCondition)) }} />
                )
              }
              const parts = e.anyGap + e.warnOnly || 1
              return (
                <div key={e.year} style={{ ...styles.bar, ...styles.stack, height: `${tall}%` }}
                  title={`${e.year}: ${Math.round(share(e) * 100)}% have a problem (${fmt(e.anyGap)} with an Issue, ${fmt(e.warnOnly)} with only a Warning, out of ${countOf(e.total, 'photo')})`}>
                  <i style={{ flex: `${(e.warnOnly / parts) * 100} 0 0`, ...statusFill(COLORS.warn), display: 'block' }} />
                  <i style={{ flex: `${(e.anyGap / parts) * 100} 0 0`, ...statusFill(COLORS.open), display: 'block' }} />
                </div>
              )
            })}
          </div>
          {stacked && (
            <div style={styles.key}>
              <span style={swatch(COLORS.open)} /> Has an Issue
              <span style={{ ...swatch(COLORS.warn), marginLeft: 12 }} /> Only a Warning
            </div>
          )}
          {!stacked && <div style={styles.key}>This check is set to {data.byType.find(t => t.condition === metric)?.state === 'on' ? 'Issue' : 'Warning'} in Tune checks.</div>}
          <div style={styles.axis}>
            <span>{reliable[0]?.year}</span>
            <span>{reliable[Math.floor(reliable.length / 2)]?.year}</span>
            <span>{reliable[reliable.length - 1]?.year}</span>
          </div>
        </div>
        <div style={dash.card}>
          <h3 style={dash.cardTitle}>Years that stand out <span style={dash.hint}>(a problem much more common in one year than the others)</span></h3>
          {data.clusters.length === 0 && <span style={dash.muted}>No year stands out.</span>}
          {clusters.map(c => (
            <div key={`${c.condition}|${c.year}`} style={dash.item} {...asButton(() => onOpenList(c.condition, c.year))}>
              <span>{c.year}: {PHRASES(c.condition)}<div style={dash.muted}>{pct(c.count, c.total)} of that year's photos</div></span>
              <b style={{ whiteSpace: 'nowrap' }}>{countOf(c.count, 'photo')}</b>
            </div>
          ))}
          {data.clusters.length > 5 && (
            <button style={{ ...styles.chip, marginTop: 8 }} onClick={() => setMore(m => !m)}>{more ? 'Show fewer' : `Show ${data.clusters.length - 5} more`}</button>
          )}
        </div>
        {/* What one album needs, across every check: the lists then show only that album (#516) */}
        <div style={dash.card}>
          <h3 style={dash.cardTitle}>Albums that stand out <span style={dash.hint}>(a problem much more common in one album than the others)</span></h3>
          {data.albums.length === 0 && <span style={dash.muted}>No album stands out.</span>}
          {(moreAlbums ? data.albums : data.albums.slice(0, 5)).map(a => (
            <div key={`${a.condition}|${a.albumId}`} style={dash.item} {...asButton(() => onOpenAlbum({ id: a.albumId, title: a.title }, a.condition))}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{a.title || '(no title)'}<div>{((p: string) => p.charAt(0).toUpperCase() + p.slice(1))(PHRASES(a.condition))}</div><div style={dash.muted}>{countOf(a.count, 'photo')}, {pct(a.count, a.total)} of the album</div></span>
            </div>
          ))}
          {data.albums.length > 5 && (
            <button style={{ ...styles.chip, marginTop: 8 }} onClick={() => setMoreAlbums(m => !m)}>{moreAlbums ? 'Show fewer' : `Show ${data.albums.length - 5} more`}</button>
          )}
          <div style={styles.another}>
            <span style={dash.muted}>Check another album</span>
            <AlbumBox chosen={[]} onToggle={a => onOpenAlbum(a)} minWidth={150} go="Show its problems" />
          </div>
        </div>
      </div>

    </div>
  )
}

const swatch = (c: string): React.CSSProperties => ({ width: 10, height: 10, borderRadius: 4, ...statusFill(c), display: 'inline-block' })

const styles: Record<string, React.CSSProperties> = {
  years: { display: 'flex', alignItems: 'flex-end', gap: 2, height: 130 },
  bar: { flex: 1, minWidth: 4, borderRadius: '3px 3px 0 0' },
  stack: { display: 'flex', flexDirection: 'column', gap: 2, overflow: 'hidden' },   // the white gap between Issue and Warning (brand guide)
  key: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 8 },
  axis: { display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ff-text-secondary)', marginTop: 4 },
  another: { display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--ff-warm)', marginTop: 8, paddingTop: 8 },
  chip: { ...chipBase, fontSize: 12, padding: '2px 8px' },
  chipOn: { ...selectedOn }
}
