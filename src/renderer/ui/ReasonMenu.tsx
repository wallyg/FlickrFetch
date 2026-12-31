import React from 'react'
import { selectBox } from './kit'

// One Reason menu for every Health Check list (3.37, #611). Still a native Mac menu, so the keyboard and VoiceOver work as they always do.
// - Every line is a choice. A group's own line picks the whole group, and its reasons sit indented under it (no separate "All [group]" line).
// - Lines keep a fixed order, so the menu keeps its shape after a fix. A line at 0 shows dimmed and can't be picked, unless it's the one in force.
// A list can't build its own: a guard test checks that the Health Check lists use this one.

export interface ReasonLine { value: string; label: string; count: number; indent?: boolean }

const INDENT = '\u00A0\u00A0\u00A0\u00A0'

export default function ReasonMenu({ label = 'Reason', value, onChange, lines, note }: {
  label?: string; value: string; onChange: (v: string) => void; lines: ReasonLine[]; note?: string
}): React.JSX.Element {
  return (
    <label style={styles.box} title={note}>{label}
      <select style={styles.select} value={value} aria-label={label} onChange={e => onChange(e.target.value)}>
        {lines.map(l => (
          <option key={l.value} value={l.value} disabled={l.count === 0 && l.value !== value}>
            {l.indent ? INDENT : ''}{l.label} ({l.count.toLocaleString('en-US')})
          </option>
        ))}
      </select>
    </label>
  )
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** The lines for a menu: All first, then each group's line with its reasons indented under it, then reasons in no group, all in a fixed order. */
export function reasonLines(counts: Record<string, number>, order: { groups?: { key: string; label: string; reasons: string[] }[]; reasons?: string[]; labels?: Record<string, string>; allValue?: string }): ReasonLine[] {
  const labelOf = (k: string): string => order.labels?.[k] ?? cap(k)
  const n = (k: string): number => counts[k] ?? 0
  const grouped = new Set((order.groups ?? []).flatMap(g => g.reasons))
  const loose = (order.reasons ?? []).filter(k => !grouped.has(k))
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  const lines: ReasonLine[] = [{ value: order.allValue ?? '', label: 'All', count: total }]
  for (const g of order.groups ?? []) {
    lines.push({ value: `group:${g.key}`, label: g.label, count: g.reasons.reduce((a, k) => a + n(k), 0) })
    for (const k of g.reasons) lines.push({ value: k, label: labelOf(k), count: n(k), indent: true })
  }
  for (const k of loose) lines.push({ value: k, label: labelOf(k), count: n(k) })
  return lines
}

/** The words for the chosen line, for the count line ("· Reason: Curly apostrophe"). '' when nothing is narrowed. */
export function reasonChosen(lines: ReasonLine[], value: string, allValue = ''): string {
  if (value === allValue) return ''
  return lines.find(l => l.value === value)?.label ?? ''
}

/** What an empty list says when a filter, not the check, emptied it (Paige 2e): which filter, and how to see the whole list. */
export function filteredLine(f: { search?: string; year?: string | number; reason?: boolean; album?: string; menu?: string; emptied?: boolean }): string {   // emptied: what matched has just been dealt with here (#751)
  const menu = f.menu ?? 'Reason', none = f.emptied ? 'Nothing left here' : 'Nothing'
  const n = [!!f.search, !!f.year, f.album !== undefined, !!f.reason].filter(Boolean).length
  if (n > 1) {
    const steps = [f.search ? 'clear the filter box' : '', f.year ? 'press × on the year' : '', f.album !== undefined ? 'press × on the album' : '', f.reason ? `choose All in the ${menu} menu` : ''].filter(Boolean)
    const said = steps.length === 2 ? steps.join(' and ') : `${steps.slice(0, -1).join(', ')}, and ${steps[steps.length - 1]}`
    return `${none} matches your filters. To see the whole list, ${said}.`
  }
  if (f.reason) return `${f.emptied ? none : 'Nothing here'} has this ${menu === 'Reason' ? 'reason' : 'kind of spelling'}. Choose All in the ${menu} menu to see the whole list.`
  if (f.search) return `${none} matches “${f.search.trim()}”. Clear the filter box to see the whole list.`
  if (f.year) return `Nothing ${f.emptied ? 'left here was ' : ''}taken in ${f.year}${f.emptied ? '' : ' is on this list'}. Press × on Taken in ${f.year} to see every year.`
  if (f.album !== undefined) return `${none === 'Nothing' ? 'Nothing here is' : 'Nothing left here is'} in ${f.album || '(no title)'}. Press × on In ${f.album || '(no title)'} to see every album.`
  return 'Nothing on this list matches the filter.'
}

const styles: Record<string, React.CSSProperties> = {
  box: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ff-text-secondary)', maxWidth: '100%', minWidth: 0 },
  select: { ...selectBox, minWidth: 0, flex: '0 1 auto' },
}
