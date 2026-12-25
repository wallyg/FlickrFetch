import React from 'react'

// The one Issue/Warning dot (3.37, #612, Clara C2). It says which by shape as well as color, so it reads without color: filled for an Issue, a ring for a
// Warning (the 3.36 rail fix, now shared). It uses the darker Issue red the charts use, which stays clearer of amber, and says its kind to a screen
// reader as hidden text. A guard test keeps every Issue/Warning dot in the app coming from here.

export const SR_ONLY: React.CSSProperties = { position: 'absolute', width: 1, height: 1, padding: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', clipPath: 'inset(50%)', whiteSpace: 'nowrap', border: 0 }

export default function StatusDot({ issue, size = 8 }: { issue: boolean; size?: number }): React.JSX.Element {
  const color = issue ? 'var(--ff-error-ink)' : 'var(--ff-warning)'
  return (
    <span style={{ position: 'relative', display: 'inline-flex', flex: 'none', alignSelf: 'center' }}>   {/* relative: the hidden word stays with its dot, or a long list of dots makes the whole screen taller (#695) */}
      <i aria-hidden="true" style={{ width: size, height: size, borderRadius: '50%', boxSizing: 'border-box', display: 'inline-block', ...(issue ? { background: color } : { border: `2px solid ${color}`, background: 'transparent' }) }} />
      <span style={SR_ONLY}>{issue ? 'Issue' : 'Warning'}</span>
    </span>
  )
}
