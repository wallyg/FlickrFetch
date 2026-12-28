import type { CSSProperties } from 'react'

// The button and switch looks shared by the 3.5 pages, so every screen follows one rule:
//   primaryBtn  the one main action on a screen (pink)
//   quietBtn    everything else you can press (white with a grey edge)
//   selectedOn  added on top of a chip, segment or list row that is chosen (soft pink with a pink edge)
//   linkBtn     text-only actions (blue)
//   doThisBtn   the action on a row or card (outlined blue)
//   putAsideBtn dismiss or defer: grey underlined text
//   dangerBtn   delete or clear: the Secondary shape in red
// Titles are navy; navy is not used as a button colour.

// A marker the global hover and pressed wash looks for (index.html). A custom property is written into the style attribute word for word, so the wash
// finds every button built from these looks however the browser would otherwise write out its border.
const BOXED = { '--ff-box': '1' } as CSSProperties

export const primaryBtn: CSSProperties = {
  ...BOXED,
  background: 'var(--ff-pink-action)', color: 'var(--ff-white)', border: '1px solid var(--ff-pink-action)',
  borderRadius: 6, padding: '4px 12px', fontSize: 13, fontWeight: 700, cursor: 'pointer'
}

export const quietBtn: CSSProperties = {
  ...BOXED,
  background: 'var(--ff-surface)', color: 'var(--ff-text)', border: '1px solid var(--ff-line-strong)',
  borderRadius: 6, padding: '4px 12px', fontSize: 13, cursor: 'pointer'
}

// A small quiet button with an icon in front (the icon takes the blue; the label stays dark)
export const pillBtn: CSSProperties = {
  ...quietBtn, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 8px', fontSize: 12, whiteSpace: 'nowrap'
}

// The same, a size smaller, for a button that sits in a row of text or a narrow bar (the download bar, History, Settings lines)
export const smallBtn: CSSProperties = { ...quietBtn, padding: '2px 8px', fontSize: 12 }
// A plain button in a screen's top row beside Download all (Refresh): the same height as its neighbors (3.31 UAT: Refresh was the small size)
export const toolbarBtn: CSSProperties = { ...quietBtn, padding: '6px 12px', lineHeight: 1, display: 'inline-flex', alignItems: 'center', gap: 6 }

// The action on a row or card: outlined blue (Health Check rows, Backup, Album fit, the On This Day card)
export const doThisBtn: CSSProperties = { ...quietBtn, border: '1px solid var(--ff-blue)', color: 'var(--ff-blue)', fontWeight: 700 }

export const doThisSmallBtn: CSSProperties = { ...doThisBtn, padding: '2px 8px', fontSize: 12 }

// Dismiss or defer ("This one is fine", "Not now", "Undo")
export const putAsideBtn: CSSProperties = { background: 'none', border: 'none', padding: 0, fontSize: 12, color: 'var(--ff-text-secondary)', textDecoration: 'underline', cursor: 'pointer' }

// Delete or Clear: the Secondary shape with red words and edge
export const dangerBtn: CSSProperties = { ...quietBtn, color: 'var(--ff-error-ink)', border: '1px solid var(--ff-error-ink)' }

export const linkBtn: CSSProperties = {
  background: 'none', border: 'none', color: 'var(--ff-blue)', fontSize: 12, cursor: 'pointer', padding: 0
}

// A row marked fine is dimmed above its buttons only: dimming the whole card would also dim, and bury, its Open menu
export const faded = (status: string): CSSProperties | undefined => (status === 'fine' ? { opacity: 0.6 } : undefined)

// Works on a chip (has its own border) and on a segment inside a rounded group
export const selectedOn: CSSProperties = {
  background: 'var(--ff-tint)', color: 'var(--ff-pink-action)', fontWeight: 700,
  boxShadow: 'inset 0 0 0 1px var(--ff-pink)'
}

// Text boxes, number boxes and selects: one look (#237). The edge is the quiet button's edge, the corner is the button's corner.
// fieldBox is the standard size, fieldCompact sits inside a row of text or a settings line; selectBox and selectCompact add the pointer.
export const fieldBox: CSSProperties = {
  border: '1px solid var(--ff-line-strong)', borderRadius: 6, padding: '4px 8px', fontSize: 13, background: 'var(--ff-surface)', color: 'var(--ff-text)'
}
export const fieldCompact: CSSProperties = { ...fieldBox, padding: '2px 6px' }
export const selectBox: CSSProperties = { ...fieldBox, cursor: 'pointer' }
export const selectCompact: CSSProperties = { ...fieldCompact, cursor: 'pointer' }

// Marks a tab button, so its keyboard focus ring sits inside the tab instead of against the bar around it (index.html). Spread it into a tab's style.
export const tabMark = { '--ff-tab': '1' } as CSSProperties

// The chip family (#272). One chip you can press; selected is `selectedOn` on top of it. Three more looks: the number inside a chip, a chip you can
// remove (a tick-style filter with a cross), and a label that is not a control. Nothing types out its own pill.
export const chip: CSSProperties = {
  ...BOXED,
  border: '1px solid var(--ff-border)', borderRadius: 12, padding: '2px 12px', fontSize: 13,
  background: 'var(--ff-surface)', color: 'var(--ff-text)', cursor: 'pointer'
}
export const chipCount: CSSProperties = { fontWeight: 400, color: 'var(--ff-text-secondary)' }
export const chipRemovable: CSSProperties = {
  ...chip, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 4px 2px 8px',
  background: 'var(--ff-tint)', border: '1px solid var(--ff-pink)', color: 'var(--ff-pink-action)', cursor: 'default'
}
export const chipLabel: CSSProperties = {
  border: '1px solid var(--ff-border)', borderRadius: 12, padding: '0 8px', fontSize: 12,
  background: 'var(--ff-warm)', color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap'
}

export const segGroup: CSSProperties = {
  display: 'inline-flex', gap: 2, padding: 2, border: '1px solid var(--ff-line-strong)', borderRadius: 8, background: 'var(--ff-surface)'
}

export const segBtn: CSSProperties = {
  ['--ff-seg' as string]: 1,   // index.html lifts the one with the keyboard's ring over the button beside it, which cut the ring off (3.45 UAT)
  border: 'none', borderRadius: 6, padding: '4px 12px', fontSize: 13, color: 'var(--ff-text-secondary)', background: 'var(--ff-surface)', cursor: 'pointer'
}

export const railItem: CSSProperties = {
  display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 8px', borderRadius: 6, fontSize: 13, cursor: 'pointer', color: 'var(--ff-text)'
}

// The selected row changes colour and background only: a bolder weight made long names wrap onto a second line when selected
export const railSel: CSSProperties = { background: 'var(--ff-tint)', color: 'var(--ff-pink-action)' }

// A small text box for filtering a list
export const filterInput: CSSProperties = { ...fieldBox, width: '100%', boxSizing: 'border-box' }

// The heading looks (#272): three levels, one colour. headingScreen titles a screen or a dialog (18); headingDialog titles a small question (16);
// headingCard titles a card, a row or a group (14). Navy is the heading colour in the brand guide. A screen spreads one and adds only what is its own.
export const headingScreen: CSSProperties = { margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--ff-navy)' }
export const headingDialog: CSSProperties = { margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--ff-navy)' }
export const headingCard: CSSProperties = { margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--ff-navy)' }
