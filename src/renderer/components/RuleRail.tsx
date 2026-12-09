import React, { useState } from 'react'
import type { CleanupRuleState } from '../../shared/cleanupRules'
import { asButton } from '../ui/a11y'
import { railItem, railSel, linkBtn } from '../ui/kit'
import Icon from '../ui/Icon'
import RichNote from '../ui/RichNote'

// The left column of a Health Check list view: the checks grouped under Issues and Warnings (Off ones are left out),
// and single rows such as the Open / Fix choices. Shared by the Tags and Photos lists.

export interface RailRule { id: string; name: string; count: number; pending?: boolean }   // pending: needs a Rebuild before it can count

export function RailHead({ children, first }: { children: React.ReactNode; first?: boolean }): React.JSX.Element {
  // A clear section title: small capitals in navy, with a thin line above every one after the first
  return (
    <div style={{
      fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--ff-navy)',
      padding: `${first ? 6 : 12}px 9px 5px`, ...(first ? {} : { marginTop: 8, borderTop: '1px solid var(--ff-border)' })
    }}>{children}</div>
  )
}

// The list's heading: what the check means, in a note of its own, with how the list is ordered beside it. The check's name is already
// selected in the left column, so it isn't repeated here; the info mark and the pale blue note panel are what set the description apart, from
// the list below and from an empty list's message (3.27 UAT).
// The description says what the list is, why it matters and what to do, in two or three lines; Show details opens the full rules right there
// (#452, 3.27: replaces the (i) hover). It stays open or shut as you move between checks.
export function ListHead({ children, sort, tip }: { children: React.ReactNode; sort: React.ReactNode; tip?: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, margin: '2px 0 12px' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: 8, padding: '8px 12px', borderRadius: 8, background: 'var(--ff-info-bg)', border: '1px solid var(--ff-info-line)' }}>
        <span style={{ color: 'var(--ff-blue)', flexShrink: 0, marginTop: 2 }} aria-hidden><Icon name="info" size={16} /></span>
        <div style={{ minWidth: 0, maxWidth: 760, fontSize: 13, lineHeight: 1.5, color: 'var(--ff-text)' }}>
          {children}
          {tip && (
            <div>
              <button style={{ ...linkBtn, fontSize: 13, marginTop: 4 }} aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide details' : 'Show details'}</button>
              {open && <div style={{ marginTop: 6, padding: '8px 12px', borderRadius: 8, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', color: 'var(--ff-text)' }}><RichNote text={tip} /></div>}
            </div>
          )}
        </div>
      </div>
      {sort}
    </div>
  )
}

// An empty list, said in a box of its own under the heading (as Backup has since 3.26), so it doesn't read as more of the description.
// good: nothing left to fix, said as good news. Otherwise a plain note (nothing in your plan yet, a check still waiting on something).
export function ListEmpty({ good, children }: { good?: boolean; children: React.ReactNode }): React.JSX.Element {
  return (
    <div role="status" style={{
      display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderRadius: 8, fontSize: 14,
      ...(good ? { background: 'var(--ff-success-bg)', color: 'var(--ff-success-ink)', fontWeight: 700 } : { background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', color: 'var(--ff-text-secondary)' })
    }}>
      <Icon name={good ? 'check' : 'info'} size={18} />
      <span>{children}</span>
    </div>
  )
}

export function SortBox<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }): React.JSX.Element {
  return (
    <label style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ff-text-secondary)' }}>
      Sort
      <select value={value} onChange={e => onChange(e.target.value as T)} title="How this list is ordered" aria-label="Sort this list"
        style={{ border: '1px solid var(--ff-border)', borderRadius: 6, padding: '4px 8px', fontSize: 13, background: 'var(--ff-surface)', color: 'var(--ff-text)' }}>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

export function RailRow({ selected, dim, label, count, pending, pendingTip, onSelect, dot }: { selected: boolean; dim?: boolean; label: string; count: number; pending?: boolean; pendingTip?: string; onSelect: () => void; dot?: string }): React.JSX.Element {
  return (
    <div style={{ ...railItem, ...(selected ? railSel : {}), opacity: dim && !selected ? 0.55 : 1 }} {...asButton(onSelect)} aria-current={selected ? 'true' : undefined}>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>{dot && <i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: dot, flex: 'none', display: 'inline-block' }} />}{label}</span>
      {pending ? <b style={{ fontWeight: 700 }} title={pendingTip ?? 'This check needs a Rebuild before it can count'}>–</b> : <b style={{ fontWeight: 700 }}>{count.toLocaleString()}</b>}
    </div>
  )
}

export default function RuleRail({ rules, stateOf, selectedId, onSelect, offText, groups }: {
  rules: RailRule[]
  stateOf: (id: string) => CleanupRuleState
  selectedId: string
  onSelect: (id: string) => void
  offText: string
  groups?: { title: string; ids: string[] }[]   // when given, the checks are grouped by what they are about (Issues first inside each group, marked by a dot) instead of under Issues and Warnings
}): React.JSX.Element {
  let shown = 0
  // A check that no group names still gets drawn, under a last group, so it can never go missing from the column
  const named = new Set((groups ?? []).flatMap(g => g.ids))
  const spare = rules.filter(r => !named.has(r.id))
  const allGroups = groups && spare.length > 0 ? [...groups, { title: 'More checks', ids: spare.map(r => r.id) }] : groups
  return (
    <>
      {allGroups && allGroups.map(g => {
        const list = rules.filter(r => g.ids.includes(r.id) && stateOf(r.id) !== 'off').sort((a, b) => (stateOf(a.id) === 'on' ? 0 : 1) - (stateOf(b.id) === 'on' ? 0 : 1))
        if (list.length === 0) return null
        return (
          <React.Fragment key={g.title}>
            <RailHead first={shown++ === 0}>{g.title}</RailHead>
            {list.map(r => <RailRow key={r.id} selected={r.id === selectedId} dim={r.count === 0 || r.pending} label={r.name} count={r.count} pending={r.pending} dot={stateOf(r.id) === 'on' ? 'var(--ff-error)' : 'var(--ff-warning)'} onSelect={() => onSelect(r.id)} />)}
          </React.Fragment>
        )
      })}
      {!allGroups && ([['on', 'Issues'], ['optional', 'Warnings']] as const).map(([st, heading]) => {
        const list = rules.filter(r => stateOf(r.id) === st)
        if (list.length === 0) return null
        return (
          <React.Fragment key={st}>
            <RailHead first={st === 'on'}>{heading}</RailHead>
            {list.map(r => <RailRow key={r.id} selected={r.id === selectedId} dim={r.count === 0 || r.pending} label={r.name} count={r.count} pending={r.pending} onSelect={() => onSelect(r.id)} />)}
          </React.Fragment>
        )
      })}
      {rules.some(r => r.pending && stateOf(r.id) !== 'off') && <div style={{ fontSize: 12, color: 'var(--ff-text-secondary)', padding: '8px 8px 4px', lineHeight: 1.45 }}>A dash means that check needs a Rebuild first.</div>}
      {rules.every(r => stateOf(r.id) === 'off') && <div style={{ fontSize: 13, color: 'var(--ff-text-secondary)', padding: 8 }}>{offText}</div>}
    </>
  )
}
