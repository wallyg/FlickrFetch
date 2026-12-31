import React from 'react'
import Icon from '../ui/Icon'
import MoreMenu, { type MoreItem } from '../ui/MoreMenu'
import BatchEditButton from './BatchEditButton'
import { quietBtn, doThisBtn } from '../ui/kit'
import type { PlanStatus } from '../../shared/types'

// The one row of buttons on every Health Check finding (#345), so each list reads the same way:
//   the place to fix it · Add to plan (or Remove from plan) · This one is fine · Open ▾ (the other places to look)
// A row marked fine has only Undo and the places to look. Anything that unfolds the row (Show the photos) comes first.
// A row in your plan that its check no longer flags (#363) has only Remove from plan and the places to look: there is nothing left to fix or mark fine.

/** Somewhere a finding can be looked at or fixed: a page, or these photos in Flickr's organizer. */
export interface RowPlace {
  line: string                    // its line under Open
  button: string                  // its words on a button of its own
  go?: () => void
  ids?: () => Promise<string[]>   // instead of go: these photos, in Flickr's organizer
  external?: boolean              // go leaves for the browser (the organizer always does)
  inApp?: boolean                 // it opens here, in FlickrFetch: always the first line under Open (#346)
  title?: string
  rule?: boolean                  // a setting, not a place: last under Open, below a line
  key?: string                    // changes when the photos it would open change, so its note starts afresh
}

interface Props {
  status: PlanStatus
  onStatus: (next: PlanStatus) => void
  lead?: React.ReactNode          // unfolds the row; first, and not offered once the row is marked fine
  fix?: RowPlace                  // the place to fix it: the blue button
  edit?: React.ReactNode          // instead of fix, the two ways to change the tag (EditPair)
  noFix?: string                  // said where the fix button would be, while it has nothing to open
  places?: RowPlace[]             // the other places, under Open
  menu?: React.ReactNode          // a ready-made Open menu (a tag's), instead of places
  fineLabel?: string              // "Not duplicates"
  planLabel?: string              // "Add 5 to plan": the buttons act on the checked photos (#589)
  unplanLabel?: string
  undoLabel?: string
  leadOnFine?: boolean            // the photos can be looked at on a row marked fine too
  none?: string                   // nothing is checked: said in place of every button that would act on it
  planTitle?: string
  done?: React.ReactNode          // the change was just saved from here (#337): this, the button to change it again and the places to look
  unflagged?: boolean             // in your plan, but the check no longer flags it (#363)
}

function PlaceButton({ place, style }: { place: RowPlace; style: React.CSSProperties }): React.JSX.Element {
  if (place.ids) return <BatchEditButton inline key={place.key} style={style} label={place.button} getIds={place.ids} />
  return <button style={style} title={place.title} onClick={place.go}>{place.button}{place.external && <> <Icon name="external" /></>}</button>
}

const menuItem = (p: RowPlace): MoreItem => p.ids
  ? { key: p.line, label: p.line, onClick: () => undefined, node: <BatchEditButton key={p.key} style={styles.menuBtn} label={p.line} getIds={p.ids} /> }
  : { key: p.line, label: p.line, external: p.external, title: p.title, rule: p.rule, onClick: () => p.go?.() }

// Under Open: FlickrFetch first, then Flickr's pages, then Flickr's organizer, as a tag's menu has them
const rank = (p: RowPlace): number => (p.rule ? 3 : p.inApp ? 0 : p.ids ? 2 : 1)
const inOrder = (list: RowPlace[]): RowPlace[] => [...list].sort((a, b) => rank(a) - rank(b))

export default function RowActions({ status, onStatus, lead, fix, edit, noFix, places = [], menu, fineLabel = 'This one is fine', planLabel = 'Add to plan', unplanLabel = 'Remove from plan', undoLabel = 'Undo', leadOnFine, none, planTitle, done, unflagged }: Props): React.JSX.Element {
  if (done) return (
    <div style={styles.row}>
      {done}
      {edit}
      {menu ?? (places.length > 0 && <MoreMenu label="Open" items={inOrder(places).map(menuItem)} />)}
    </div>
  )
  if (status === 'fine') {
    const all = inOrder(fix ? [fix, ...places] : places)
    return (
      <div style={styles.row}>
        {leadOnFine && lead}
        {none ? <span style={styles.muted}>{none}</span> : <button style={quietBtn} onClick={() => onStatus('open')}>{undoLabel}</button>}
        {menu ?? (places.length === 0
          ? all.map(p => <PlaceButton key={p.line} place={p} style={quietBtn} />)
          : <MoreMenu label="Open" items={all.map(menuItem)} />)}
      </div>
    )
  }
  if (unflagged && status === 'plan') return (
    <div style={styles.row}>
      <button style={quietBtn} onClick={() => onStatus('open')}>Remove from plan</button>
      {menu ?? (places.length > 0 && <MoreMenu label="Open" items={inOrder(fix ? [fix, ...places] : places).map(menuItem)} />)}
    </div>
  )
  const rest = <>
    {status === 'open'
      ? <button style={quietBtn} title={planTitle} onClick={() => onStatus('plan')}>{planLabel}</button>
      : <button style={quietBtn} onClick={() => onStatus('open')}>{unplanLabel}</button>}
    <button style={quietBtn} onClick={() => onStatus('fine')}>{fineLabel}</button>
    {menu ?? (places.length > 0 && <MoreMenu label="Open" items={inOrder(places).map(menuItem)} />)}
  </>
  if (none) return (
    <div style={styles.row}>
      {lead}
      <span role="status" style={styles.muted}>{none}</span>
      {menu ?? (places.length > 0 && <MoreMenu label="Open" items={inOrder(places).map(menuItem)} />)}
    </div>
  )
  // Two ways to edit make five buttons, so in a narrow window they break into two tidy lines: the edits, then the rest (Clara M4)
  if (edit) return <div style={styles.row}><div style={styles.row}>{lead}{edit}</div><div style={styles.row}>{rest}</div></div>
  return (
    <div style={styles.row}>
      {lead}
      {edit ?? (noFix ? <span style={styles.muted}>{noFix}</span> : fix && <PlaceButton place={fix} style={doThisBtn} />)}
      {rest}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  row: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  menuBtn: { background: 'none', border: 'none', padding: '6px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer', textAlign: 'left', width: '100%' }
}
