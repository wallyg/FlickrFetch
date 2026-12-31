import React, { useEffect, useRef, useState } from 'react'
import type { AlbumFitPhoto, AlbumItem, AlbumKind, PlanStatus } from '../../shared/types'
import { countOf } from '../../shared/counts'
import { KIND_CHOICE } from '../../shared/albumFitWords'
import RowActions, { type RowPlace } from './RowActions'
import NotFlagged from './NotFlagged'
import { quietBtn, selectCompact, headingCard, faded } from '../ui/kit'
import PhotoStrip from './PhotoStrip'

// A row of the two album fit lists (3.48): one photo, or the photos of one album with the same problem. Short lines say which album it is in, why it's here
// and which album fits better. "Show the 12 photos" unfolds the photos, each with a checkbox, and every button acts on the checked ones (#589, #491).
// Nothing here changes Flickr.

// "Lakeport: Harbor is judged by place (the app's pick…). Change": what the album is about decides how its photos are judged. The same choice is in Settings, album by album.
function JudgedBy({ item, editing, onEdit, onChange }: { item: AlbumItem; editing: boolean; onEdit: (on: boolean) => void; onChange: (kind: AlbumKind | 'auto') => void }): React.JSX.Element | null {
  if (!item.albumId || !item.kind) return null
  return (
    <div style={styles.judged}>
      {editing ? (
        <>
          <label style={styles.judgeLabel}>Judge this album by
            <select autoFocus style={styles.select} value={item.kind} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); onEdit(false) } }} onChange={e => { onChange(e.target.value as AlbumKind); onEdit(false) }}>
              {(Object.keys(KIND_CHOICE) as AlbumKind[]).map(k => <option key={k} value={k}>{KIND_CHOICE[k]}</option>)}
            </select>
          </label>
          {!item.kindGuessed && <button style={styles.small} onClick={() => { onChange('auto'); onEdit(false) }}>Reset to the app&apos;s pick</button>}
          <button style={styles.small} onClick={() => onEdit(false)}>Cancel</button>
        </>
      ) : <span>{item.judged} <button data-f="change" style={styles.small} onClick={() => onEdit(true)}>Change</button></span>}
    </div>
  )
}

/** What the buttons of a row say: all of its photos, or how many of them are checked. `on` of `all`. */
export function fitLabels(check: 'misfit' | 'missing', on: number, all: number): { organizer: string; plan: string; unplan: string; fine: string; undo: string } {
  const n = on.toLocaleString('en-US'), one = all === 1, part = on < all
  const no = check === 'missing'
  return {
    organizer: one ? "Open in Flickr's organizer" : part ? `Open ${n} in Flickr's organizer` : `Open all ${n} in Flickr's organizer`,
    plan: part ? `Add ${n} to plan` : 'Add to plan', unplan: part ? `Remove ${n} from plan` : 'Remove from plan', undo: part ? `Undo ${n}` : 'Undo',
    fine: no ? (one ? "It doesn't belong" : part ? (on === 1 ? "This one doesn't belong" : `These ${n} don't belong`) : "These don't belong")
      : one ? 'This one is fine' : part ? (on === 1 ? 'This one is fine' : `These ${n} are fine`) : 'These are fine'
  }
}

export function FitRow({ item, check, ticked, onTick, off, onOff, onMark, onKind, places, reason }: {
  item: AlbumItem; check: 'misfit' | 'missing'; ticked: boolean; onTick: (on: boolean, shift: boolean) => void
  off: ReadonlySet<string>; onOff: (keys: Set<string>) => void   // the photos unchecked here, kept by the list so the bar at the bottom leaves them out too. They aren't remembered
  onMark: (keys: string[], next: PlanStatus) => void; onKind: (kind: AlbumKind | 'auto') => void
  places: RowPlace[]          // where else to look: the photo (a row of one) and the album
  reason?: string | null      // Marked fine: the reason you gave
}): React.JSX.Element {
  const keys = item.keys ?? [], all = keys.length, sig = keys.join('\n')
  const photoOf = (key: string): string => key.slice(0, key.indexOf('|'))
  const canOpen = (all > 1 || check === 'missing') && !item.unflagged
  const [wantOpen, setOpen] = useState(false)
  const open = wantOpen && canOpen
  const [photos, setPhotos] = useState<AlbumFitPhoto[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [editing, setEditing] = useState(false)
  // A button that goes away when it's pressed hands the keyboard to the one that takes its place
  const root = useRef<HTMLDivElement | null>(null), next = useRef('')
  useEffect(() => {
    if (!next.current) return
    const el = root.current?.querySelector<HTMLElement>(`[data-f="${next.current}"]`) ?? root.current?.querySelector<HTMLElement>('[data-f="pick"]')
    next.current = ''
    el?.focus({ preventScroll: true })
  })
  const show = (yes: boolean): void => { next.current = yes ? 'hide' : 'show'; setOpen(yes) }
  const edit = (yes: boolean): void => { if (!yes) next.current = 'change'; setEditing(yes) }

  // Some of its photos were just marked and left, or an update brought new ones: every photo is checked again
  useEffect(() => { if (off.size) onOff(new Set()); setFailed(false); setPhotos(null) }, [sig])
  useEffect(() => {
    if (!open || photos || failed) return
    let alive = true
    void window.flickrAPI.getAlbumFitPhotos(keys).then(p => { if (alive) { if (p.length) setPhotos(p); else setFailed(true) } }).catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [open, photos, failed, sig])

  const on = keys.filter(k => !off.has(k))   // hidden again, the photos you unchecked are still left out, and the buttons say how many
  const picked = ticked && on.length > 0     // with every photo unchecked there's nothing to act on, so the row doesn't look selected
  const words = fitLabels(check, on.length, all)
  const toggle = (id: string, yes: boolean): void => onOff(new Set(keys.filter(k => (photoOf(k) === id ? !yes : off.has(k)))))
  const settled = check === 'missing' && item.status === 'fine'
  const why = item.why.split('\n').filter(Boolean)
  const fields: { label: string; text: string; note?: string; strong?: boolean }[] = [
    ...(check === 'misfit' && all === 1 && item.album ? [{ label: 'Now in', text: item.album.title || '(no title)' }] : []),
    // May be missing: the first line says how they were found, and the rest shows with the photos. Once you've said they don't belong, only the open row says it
    ...(why.length && !(settled && !open) ? [{ label: settled ? 'Why suggested' : 'Why', text: (check === 'missing' && !open ? why.slice(0, 1) : why).join('\n') }] : []),
    ...(item.better ? [{ label: 'Better fit', text: item.better.title || '(no title)', note: item.better.note, strong: true }] : [])
  ]
  const name = item.title || '(no title)'

  return (
    <div ref={root} data-fit-row style={{ ...styles.card, ...(picked ? styles.cardOn : {}) }}>
      <input data-f="pick" type="checkbox" style={styles.tick} checked={picked} aria-label={`Select ${name}`} onClick={e => { if (e.currentTarget.checked && on.length === 0) onOff(new Set()); onTick(e.currentTarget.checked, e.shiftKey) }} onChange={() => undefined} />
      {item.thumbUrl ? <img src={item.thumbUrl} alt="" loading="lazy" style={{ ...styles.thumb, ...faded(item.status) }} /> : <div style={{ ...styles.thumb, ...faded(item.status) }} />}
      <div style={styles.body}>
        <div style={faded(item.status)}>
          <div style={styles.title}>{name}</div>
          {item.detail && <div style={styles.muted}>{item.detail}</div>}
          {fields.length > 0 && <dl style={styles.fields}>{fields.map(f => (
            <div key={f.label} style={styles.field}>
              <dt style={styles.label}>{f.label}</dt>
              <dd style={{ ...styles.value, ...(f.strong ? { fontWeight: 700 } : {}) }}>{f.text}{f.note && <span style={styles.note}> {f.note}</span>}</dd>
            </div>
          ))}</dl>}
          {reason && <div style={{ ...styles.muted, marginTop: 2 }}>{reason}</div>}
          {item.unflagged && <NotFlagged />}
        </div>
        {open && (
          <>
            {item.description && <div style={styles.description} title={item.description}>{item.description}</div>}
            <div style={styles.picks}>
              <button style={styles.small} data-f="hide" aria-expanded onClick={() => show(false)}>Hide the {all === 1 ? 'photo' : 'photos'}</button>
              {all > 1 && <>
                <span role="status">{on.length.toLocaleString('en-US')} of {all.toLocaleString('en-US')} checked</span>
                <button style={styles.small} onClick={() => onOff(new Set())}>Check all</button>
                <button style={styles.small} onClick={() => onOff(new Set(keys))}>Uncheck all</button>
              </>}
            </div>
            {failed ? <div style={{ ...styles.muted, marginTop: 8 }}>Couldn’t load the photos. <button style={styles.small} onClick={() => setFailed(false)}>Try again</button></div>
              : !photos ? <div style={{ ...styles.muted, marginTop: 8 }}>Loading photos…</div>
              : <PhotoStrip photos={photos} ticked={new Set(on.map(photoOf))} onToggle={toggle} leaveOut source={check === 'misfit' ? 'Photos that may not fit' : 'Suggested photos'} />}
          </>
        )}
        {(open || editing) && <JudgedBy item={item} editing={editing} onEdit={edit} onChange={onKind} />}
        <div style={styles.actions}>
          <RowActions status={item.status} onStatus={to => onMark(on, to)} unflagged={item.unflagged}
            lead={canOpen && !open ? <button style={quietBtn} data-f="show" aria-expanded={false} onClick={() => show(true)}>Show the {all === 1 ? 'photo' : countOf(all, 'photo')}</button> : undefined} leadOnFine
            none={on.length === 0 ? 'Check at least one photo.' : undefined}
            fix={{ line: "In Flickr's organizer", button: words.organizer, key: on.join('\n'), ids: () => Promise.resolve(on.map(photoOf)) }}
            planLabel={words.plan} unplanLabel={words.unplan} fineLabel={words.fine} undoLabel={words.undo}
            places={[...places, ...(canOpen || item.unflagged ? [] : [{ line: 'Change how this album is judged…', button: 'Change', rule: true, go: () => edit(true) }])]} />
        </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  card: { display: 'flex', gap: 12, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 8, marginBottom: 8 },
  cardOn: { background: 'var(--ff-tint)' },   // a ticked row has the soft pink selected look (#487)
  thumb: { width: 76, height: 76, borderRadius: 6, objectFit: 'cover', background: 'var(--ff-border)', flexShrink: 0 },
  tick: { alignSelf: 'flex-start', marginTop: 4, flexShrink: 0, cursor: 'pointer' },
  body: { flex: 1, minWidth: 0 },
  title: { ...headingCard, overflowWrap: 'anywhere' },
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  fields: { margin: '6px 0 0', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 2 },
  field: { display: 'flex', flexWrap: 'wrap', columnGap: 12 },   // the words drop below their label when there's little room beside it
  label: { minWidth: 64, flexShrink: 0, color: 'var(--ff-text-secondary)' },
  value: { flex: '1 1 180px', margin: 0, minWidth: 0, whiteSpace: 'pre-line', overflowWrap: 'anywhere', color: 'var(--ff-text)' },
  note: { fontWeight: 400, color: 'var(--ff-text-secondary)' },
  description: { fontSize: 13, color: 'var(--ff-text-secondary)', marginTop: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  picks: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 8, fontSize: 12, color: 'var(--ff-text-secondary)' },
  judged: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8, fontSize: 12, color: 'var(--ff-text-secondary)' },
  judgeLabel: { display: 'inline-flex', alignItems: 'center', gap: 8 },
  select: { ...selectCompact, fontSize: 12 },
  small: { background: 'none', border: 'none', padding: 0, fontSize: 12, color: 'var(--ff-blue)', textDecoration: 'underline', cursor: 'pointer' },
  actions: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }
}
