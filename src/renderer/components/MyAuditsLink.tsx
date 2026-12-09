import React, { useEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import { quietBtn } from '../ui/kit'

// "My audits" in the Health Check toolbar (#384): there only when a personal audits page is in FlickrFetch's data folder, so most people never
// see it. It brings the page up to date, then opens it in its own FlickrFetch window (3.27, #451). A button like its neighbors, and like them just an icon in a narrow window.

// What the button is, for people who see it without knowing (3.26): Health Check's own checks are the same for everyone; this page holds checks
// made just for your library, and lives outside the app
export const MY_AUDITS_TIP = 'My audits: extra checks set up just for your library. Opens in its own window.'

const NOT_OPENED = "Couldn't open your audits page"
const NOT_REFRESHED = "Couldn't refresh it, so this is the page from last time"

/** Whether there is a personal audits page. Looked for again whenever the window comes back to the front, so setting one up does not need a restart. */
export function useMyAudits(): boolean {
  const [there, setThere] = useState(false)
  useEffect(() => {
    let alive = true
    const look = (): void => { void window.flickrAPI.hasMyAudits().then(v => { if (alive) setThere(v) }).catch(() => undefined) }
    look()
    window.addEventListener('focus', look)
    return () => { alive = false; window.removeEventListener('focus', look) }
  }, [])
  return there
}

export default function MyAuditsLink({ narrow }: { narrow?: boolean }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const open = async (): Promise<void> => {
    setBusy(true); setProblem('')
    let said = NOT_OPENED
    try {
      const r = await window.flickrAPI.openMyAudits()
      said = !r.opened ? NOT_OPENED : r.refreshFailed ? NOT_REFRESHED : ''
    } catch { /* said already holds the answer */ }
    if (alive.current) { setProblem(said); setBusy(false) }
  }

  return (
    <span style={styles.wrap}>
      <button style={styles.button} disabled={busy} aria-label="My audits" title={MY_AUDITS_TIP} onClick={() => void open()}>
        <span style={styles.inside}><Icon name={busy ? 'refresh' : 'audits'} size={narrow ? 20 : 17} />{narrow ? '' : busy ? 'Refreshing…' : 'My audits'}</span>
      </button>
      {problem && <span role="status" style={styles.problem}>{problem}</span>}
    </span>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: 'inline-flex', alignItems: 'center', gap: 8 },
  button: { ...quietBtn, whiteSpace: 'nowrap' },
  inside: { display: 'inline-flex', alignItems: 'center', gap: 6 },
  problem: { fontSize: 12, color: 'var(--ff-text-secondary)' }
}
