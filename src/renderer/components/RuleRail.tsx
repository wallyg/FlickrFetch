import StatusDot from '../ui/StatusDot'
import { NewLabel, openedCheck, useNewChecks } from '../ui/newChecks'
import React, { useEffect, useState } from 'react'
import type { CleanupRuleState } from '../../shared/cleanupRules'
import { asButton } from '../ui/a11y'
import { railItem, railSel, linkBtn, headingCard } from '../ui/kit'
import RichNote from '../ui/RichNote'
import Icon from '../ui/Icon'

// The left column of a Health Check list view: the checks grouped under Issues and Warnings (Off ones are left out),
// and single rows such as the Open / Fix choices. Shared by the Tags and Photos lists.

export interface RailRule { id: string; name: string; count: number; pending?: boolean; pendingTip?: string }   // pending: needs a Rebuild before it can count, or whatever pendingTip says

export function RailHead({ children, first }: { children: React.ReactNode; first?: boolean }): React.JSX.Element {
  // A clear section title: small capitals in navy, with a thin line above every one after the first
  return (
    <div style={{
      fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--ff-navy)',
      padding: `${first ? 6 : 12}px 9px 5px`, ...(first ? {} : { marginTop: 8, borderTop: '1px solid var(--ff-border)' })
    }}>{children}</div>
  )
}

// The top of a list: the description in a soft panel across the full width, then a list bar with how many are in the list on the left
// and Reason / Sort on the right (3.27, "Description and empty-state spacing": the owner's layout D, 9 Dec).
// The description says what the list is, why it matters and what to do, in two or three lines; Show details opens the full rules right there
// (#452, 3.27: replaces the (i) hover). It stays open or shut as you move between checks.
// A Select all box on the list's count line (#557): before, Select all appeared only in the tray after the first tick. A dash when some rows are ticked
function SelectAllBox({ ticked, shown, onAll, onNone }: { ticked: number; shown: number; onAll: () => void; onNone: () => void }): React.JSX.Element {
  const all = ticked > 0 && ticked >= shown
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--ff-text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
      <input type="checkbox" checked={all} ref={el => { if (el) el.indeterminate = ticked > 0 && !all }} onChange={() => (all ? onNone() : onAll())} />
      {all ? 'Clear selection' : 'Select all'}   {/* the words on screen and the screen reader's name are the same (Paige, 3.32) */}
    </label>
  )
}

// filter: the list's filter box, on the count line beside what it changes (moved from the rail, 3.32 UAT: it's used often, and a filter left on now shows)
export function ListHead({ children, sort, tip, count, selectAll, filter, action }: { action?: React.ReactNode;   // action: a button for the whole list, beside its count (Fix all, #372)
  children: React.ReactNode; sort: React.ReactNode; tip?: string; count?: string; selectAll?: { ticked: number; shown: number; onAll: () => void; onNone: () => void }; filter?: React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ flexShrink: 0 }}>
      <div data-list-panel style={{ margin: '2px 0 0', padding: '12px 16px', borderRadius: 8, background: 'var(--ff-warm)', fontSize: 13, lineHeight: 1.6, color: 'var(--ff-text-secondary)' }}>
        {children}
        {tip && (
          <div>
            <button style={{ ...linkBtn, fontSize: 13, marginTop: 4 }} aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide details' : 'Show details'}</button>
            {/* The details scroll inside their own box: the top of a list doesn't scroll, so long details ran off the window (UAT 3.36) */}
            {open && <div data-list-details style={{ marginTop: 6, padding: '8px 12px', borderRadius: 8, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', color: 'var(--ff-text)', lineHeight: 1.5, maxHeight: '40vh', overflowY: 'auto' }}><RichNote text={tip} /></div>}
          </div>
        )}
      </div>
      <div data-list-bar style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '12px 0 8px', minHeight: 28, flexWrap: 'wrap' }}>
        {selectAll && selectAll.shown > 0 && <SelectAllBox {...selectAll} />}
        <span style={{ flex: action ? '0 1 auto' : '1 1 auto', fontSize: 13, fontWeight: 700, color: 'var(--ff-text)' }} aria-live="polite">{count ?? ''}</span>
        {action && <span style={{ flex: '1 1 auto', display: 'flex', alignItems: 'center', gap: 12 }}>{action}</span>}
        {filter}
        {sort}
      </div>
    </div>
  )
}

// An empty list: a quiet centered box in the list area, so it can't be read as part of the description above (same change).
// `clear` adds the green check for "nothing left": everything the check found is dealt with.
export const ALL_CLEAR_LINE = 'Everything this check found is fixed, in your plan, or marked fine.'
export function EmptyList({ title, children, clear }: { title?: string; children?: React.ReactNode; clear?: boolean }): React.JSX.Element {
  return (
    <div role="status" data-empty-list style={{ marginTop: 12, border: '1px dashed var(--ff-line-strong)', borderRadius: 12, padding: '32px 24px', textAlign: 'center', background: 'var(--ff-surface)' }}>
      {clear && <div aria-hidden="true" style={{ width: 34, height: 34, borderRadius: '50%', background: 'var(--ff-success-bg)', color: 'var(--ff-success-ink)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}><Icon name="check" size={18} /></div>}
      {title && <div style={{ ...headingCard, marginBottom: 2 }}>{title}</div>}
      {children && <div style={{ fontSize: 13, color: 'var(--ff-text-secondary)', maxWidth: 520, margin: '0 auto' }}>{children}</div>}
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

// The dot says Issue or Warning by its shape as well as its color, so it reads without color: filled for an Issue, a ring for a Warning (3.36 UAT)
export function RailRow({ selected, dim, label, count, pending, pendingTip, onSelect, dot, ring, isNew }: { selected: boolean; dim?: boolean; label: string; count: number; pending?: boolean; pendingTip?: string; onSelect: () => void; dot?: string; ring?: boolean; isNew?: boolean }): React.JSX.Element {
  return (
    <div style={{ ...railItem, ...(selected ? railSel : {}), opacity: dim && !selected ? 0.55 : 1 }} {...asButton(onSelect)} aria-current={selected ? 'true' : undefined}>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>{dot && <StatusDot issue={!ring} />}<span>{label}{isNew && <NewLabel />}</span></span>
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
  const isNew = useNewChecks()
  // Opening a new check's list takes its New label away (3.35)
  useEffect(() => { openedCheck(selectedId) }, [selectedId])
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
            {list.map(r => <RailRow key={r.id} selected={r.id === selectedId} dim={r.count === 0 || r.pending} label={r.name} isNew={isNew(r.id)} count={r.count} pending={r.pending} pendingTip={r.pendingTip} dot={stateOf(r.id) === 'on' ? 'issue' : 'warning'} ring={stateOf(r.id) !== 'on'} onSelect={() => onSelect(r.id)} />)}
          </React.Fragment>
        )
      })}
      {!allGroups && ([['on', 'Issues'], ['optional', 'Warnings']] as const).map(([st, heading]) => {
        const list = rules.filter(r => stateOf(r.id) === st)
        if (list.length === 0) return null
        return (
          <React.Fragment key={st}>
            <RailHead first={st === 'on'}>{heading}</RailHead>
            {list.map(r => <RailRow key={r.id} selected={r.id === selectedId} dim={r.count === 0 || r.pending} label={r.name} isNew={isNew(r.id)} count={r.count} pending={r.pending} pendingTip={r.pendingTip} onSelect={() => onSelect(r.id)} />)}
          </React.Fragment>
        )
      })}
      {rules.some(r => r.pending && !r.pendingTip && stateOf(r.id) !== 'off') && <div style={{ fontSize: 12, color: 'var(--ff-text-secondary)', padding: '8px 8px 4px', lineHeight: 1.45 }}>A dash means that check needs a Rebuild first.</div>}
      {rules.every(r => stateOf(r.id) === 'off') && <div style={{ fontSize: 13, color: 'var(--ff-text-secondary)', padding: 8 }}>{offText}</div>}
    </>
  )
}
