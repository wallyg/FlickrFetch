import React from 'react'
import BatchEditButton from './BatchEditButton'
import { quietBtn } from '../ui/kit'

// Shown above a list once some rows are ticked: how many, select all that are showing, clear, Add to plan (or Remove from plan), and for photos
// the button that sends the ticked ones to Flickr's batch editor (FlickrFetch changes nothing itself).

export default function SelectBar({ count, shown, onSelectAll, onClear, ids, plan }: {
  count: number; shown: number; onSelectAll: () => void; onClear: () => void
  ids?: () => string[]                              // the ticked photos; left out for a list of albums
  plan?: { label: string; run: () => void }         // Add to plan or Remove from plan for everything ticked
}): React.JSX.Element | null {
  if (count === 0) return null
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '6px 8px', margin: '0 0 8px', background: 'var(--ff-tint)', border: '1px solid var(--ff-border)', borderRadius: 8, fontSize: 13, color: 'var(--ff-text)' }}>
      <b>{count.toLocaleString()} selected</b>
      {plan && <button style={blue} onClick={plan.run}>{plan.label}</button>}
      {ids && <BatchEditButton inline key={count} style={blue} label="Open selected in Flickr's organizer" getIds={async () => ids()} />}
      {count < shown && <button style={link} onClick={onSelectAll}>Select all {shown.toLocaleString()} showing</button>}
      <button style={link} onClick={onClear}>Clear</button>
    </div>
  )
}

const blue: React.CSSProperties = { ...quietBtn, border: '1px solid var(--ff-blue)', color: 'var(--ff-blue)', fontWeight: 700 }
const link: React.CSSProperties = { background: 'none', border: 'none', padding: 0, color: 'var(--ff-blue)', fontSize: 12, cursor: 'pointer' }
