import React, { useId, useState } from 'react'
import { linkBtn } from '../ui/kit'

// What every check says before an edit starts, the same for titles and tags (3.44, owner: "a bit much to digest"): only what you need to press the right
// button. The rest is one press away, under Details, and is read right after it.

/** What's true of every edit. one: it's about one photo. noUndo: it can't be undone, which the check says for itself. */
export const editDetails = (one: boolean, noUndo = false): string =>
  `Keep FlickrFetch open until this is done. You can go on using it. Flickr will show ${one ? 'this photo' : 'these photos'} as recently updated${noUndo ? '' : ', even after Undo'}.`

export default function EditFacts({ lead, behind, time, undo = 'You can undo it later.', details, style }: {
  lead?: string | false    // a warning that must be seen, such as titles that are folded away: never under Details
  behind?: string          // what it waits for (aheadLine)
  time?: string            // left out when it's under a minute
  undo?: string | false    // false: it can't be undone
  details: (string | false | undefined)[]
  style?: React.CSSProperties
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false), id = useId(), more = details.filter(Boolean).join(' ')
  if (!lead && !behind && !time && !undo && !more) return null
  return (
    <div style={{ ...styles.facts, ...style }}>
      {lead && <b>{lead}</b>}
      <span>{behind && <b role="status">{behind} </b>}{time && `Takes ${time}. `}{undo && `${undo} `}{more && <button style={styles.link} aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>{open ? 'Hide details' : 'Details'}</button>}</span>
      <span id={id} style={open ? undefined : { display: 'none' }}>{open && more}</span>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  facts: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: 'var(--ff-text)', lineHeight: 1.5 },
  link: { ...linkBtn, fontSize: 13 }
}
