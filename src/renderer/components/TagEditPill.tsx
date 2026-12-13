import React, { useEffect, useState } from 'react'
import EditTagCard from './EditTagCard'
import { pillBtn } from '../ui/kit'
import { photosWord, toPutBack } from '../../shared/tagEdit'
import type { TagEditProgress } from '../../shared/types'

// A small pill in the Health Check and Tags toolbars while a tag edit is running, or waiting paused, with the Edit tag card closed (3.30 review).
// A big edit takes minutes and the card says it can be closed, so without this nothing in the app would show that one is going on.
// Clicking it opens the Edit tag card on that edit.

const SHOWN = ['running', 'undoing', 'paused', 'stopped']

/** The pill's words for an edit, or '' when there is nothing to show. */
export function pillText(p: TagEditProgress | null): string {
  if (!p || !SHOWN.includes(p.state)) return ''
  if (p.state === 'undoing') return `Putting tags back · ${p.undone.toLocaleString('en-US')} of ${photosWord(p.undone + toPutBack(p))}`
  if (p.state === 'running') return `Editing tags · ${p.done.toLocaleString('en-US')} of ${photosWord(p.total)}`
  return p.state === 'stopped' ? 'Tag edit stopped' : 'Tag edit paused'
}

export default function TagEditPill(): React.JSX.Element | null {
  const [progress, setProgress] = useState<TagEditProgress | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let alive = true
    void window.flickrAPI.getTagEditStatus().then(p => { if (alive) setProgress(p) }).catch(() => undefined)
    const off = window.flickrAPI.onTagEditProgress(setProgress)
    return () => { alive = false; off() }
  }, [])
  const text = pillText(progress)
  if (!text && !open) return null
  const tags = progress?.from?.join(', ') ?? ''
  return (
    <>
      {text && (
        <button style={styles.pill} onClick={() => setOpen(true)} aria-label={`${text}${tags ? `: ${tags}` : ''}. Open Edit tag`}
          title={`${tags ? `${tags}. ` : ''}${progress?.state === 'running' || progress?.state === 'undoing' ? 'Click to see it, pause it or stop it.' : 'Click to resume it, finish it here or discard it.'}`}>
          <span style={progress?.state === 'running' || progress?.state === 'undoing' ? styles.dotOn : styles.dotOff} aria-hidden="true" />{text}
        </button>
      )}
      {open && <EditTagCard onClose={() => setOpen(false)} />}
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  pill: { ...pillBtn, borderRadius: 12 },
  dotOn: { width: 8, height: 8, borderRadius: '50%', background: 'var(--ff-blue)' },
  dotOff: { width: 8, height: 8, borderRadius: '50%', background: 'var(--ff-warning)' }
}
