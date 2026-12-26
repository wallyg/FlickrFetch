import React, { useCallback, useEffect, useRef, useState } from 'react'
import EditTagCard from './EditTagCard'
import Icon from '../ui/Icon'
import { pillBtn } from '../ui/kit'
import { photosWord, toPutBack } from '../../shared/tagEdit'
import type { TagEditProgress } from '../../shared/types'

// The tag-edit pill, in the app's top bar on every screen (Clara's 3.38 queue review, the owner's go-ahead). It shows while an edit runs or is paused,
// while edits are queued (also in the moment between two of them), when a queued edit couldn't start, and when one finished with the card closed.
// Pressing it opens the Tag edits screen straight away: what's running with Pause and Stop (or Resume), the queue with Remove, what couldn't start with
// Dismiss, and edits that finished (owner, 3.38 UAT: a panel and then Show details was one step too many).

const GOING = ['running', 'undoing', 'paused', 'stopped']
const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** What the pill shows, and its icon. Words always, never color alone (3.37). '' when there is nothing to show. */
export function pillState(p: TagEditProgress | null): { text: string; icon: 'on' | 'paused' | 'check' | 'warning' | 'soon' | null } {
  if (!p) return { text: '', icon: null }
  const queued = p.waiting ? ` · ${p.waiting.toLocaleString('en-US')} queued` : ''   // edits lined up behind it (#489)
  const stuck = p.dropped ? ` · ${p.dropped.toLocaleString('en-US')} couldn't start` : ''   // kept short beside the rest (Paige)
  if (p.state === 'undoing') return { text: `Putting tags back · ${p.undone.toLocaleString('en-US')} of ${photosWord(p.undone + toPutBack(p))}${queued}${stuck}`, icon: 'on' }
  if (p.state === 'running') return { text: `${p.kind === 'others' ? 'Removing tags' : 'Editing tags'} · ${p.done.toLocaleString('en-US')} of ${photosWord(p.total)}${queued}${stuck}`, icon: 'on' }
  if (GOING.includes(p.state)) return { text: `${p.state === 'stopped' ? 'Tag edit stopped' : 'Tag edit paused'}${queued}${stuck}`, icon: 'paused' }
  // Finished: between two queued edits, while the library list updates, the queue is still there (3.38 UAT)
  if (p.waiting) return { text: `Tag edits${queued} · ${p.titlesFirst ? 'waiting for title fixes' : 'next starts in a moment'}${stuck}`, icon: 'soon' }
  if (p.dropped) return { text: plural(p.dropped, "tag edit couldn't start", "tag edits couldn't start"), icon: 'warning' }
  if (p.unseen) return { text: p.state === 'undone' ? 'Undo finished' : 'Tag edit finished', icon: 'check' }
  return { text: '', icon: null }
}
/** The pill's words alone (older callers and tests). */
export const pillText = (p: TagEditProgress | null): string => pillState(p).text

/** What VoiceOver hears when something changes: a start, a finish or a failure, never each photo as it ticks (Clara). */
export function newsOf(before: TagEditProgress | null, now: TagEditProgress): string {
  const label = now.label ?? 'A tag edit'
  if (now.state === 'running' && (before?.runId !== now.runId || before?.state !== 'running')) return `Started: ${label}`
  if (now.state === 'done' && before?.runId === now.runId && before.state !== 'done') return `${label} finished, ${photosWord(now.changed)} changed`
  if (now.state === 'undone' && before?.runId === now.runId && before.state !== 'undone') return `Undo finished: ${label}`
  if ((now.dropped ?? 0) > (before?.dropped ?? 0)) return (now.dropped ?? 0) - (before?.dropped ?? 0) === 1 ? "A queued tag edit couldn't start" : `${((now.dropped ?? 0) - (before?.dropped ?? 0)).toLocaleString('en-US')} queued tag edits couldn't start`
  return ''
}

/** onShown: told when the button comes and goes, so the top bar can make room for it. */
export default function TagEditPill({ onShown }: { onShown?: (shown: boolean) => void }): React.JSX.Element | null {
  const [progress, setProgress] = useState<TagEditProgress | null>(null)
  const [card, setCard] = useState(false)
  const [news, setNews] = useState('')
  const before = useRef<TagEditProgress | null>(null)
  const pillRef = useRef<HTMLButtonElement | null>(null)

  const take = useCallback((p: TagEditProgress | null): void => {
    if (p) { const n = newsOf(before.current, p); if (n) setNews(n) }
    before.current = p
    setProgress(p)
  }, [])
  // Always in the top bar, so asking for the status as the app opens also lets edits queued before a quit carry on (Clara)
  useEffect(() => {
    let alive = true
    void window.flickrAPI.getTagEditStatus().then(p => { if (alive) take(p) }).catch(() => undefined)
    const off = window.flickrAPI.onTagEditProgress(take)
    return () => { alive = false; off() }
  }, [take])

  const { text, icon } = pillState(progress)
  useEffect(() => { onShown?.(!!text) }, [!!text])
  const closeCard = (): void => {
    setCard(false)
    void window.flickrAPI.getTagEditStatus().then(take).catch(() => undefined)
    // Focus goes back to the pill, or to History beside it when the pill has gone (Clara, 3.38 fix pass)
    setTimeout(() => (pillRef.current ?? document.querySelector<HTMLElement>('button[aria-label="History"], button[title="History"]'))?.focus(), 0)
  }
  if (!text && !card) return <span aria-live="polite" style={styles.hidden}>{news}</span>
  return (
    <div style={styles.wrap}>
      <span aria-live="polite" style={styles.hidden}>{news}</span>
      {text && (
        <button ref={pillRef} style={styles.pill} onClick={() => setCard(true)} aria-haspopup="dialog" aria-label={`${text}. Opens Tag edits`} title={text}>
          {icon === 'check' ? <Icon name="check" size={14} /> : icon === 'warning' ? <Icon name="warning" size={14} /> : <span style={icon === 'paused' ? styles.dotOff : icon === 'soon' ? styles.dotSoon : styles.dotOn} aria-hidden="true" />}
          <span style={styles.pillText}>{text}</span>
        </button>
      )}
      {card && <EditTagCard activity onClose={closeCard} />}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { position: 'relative', minWidth: 0, flexShrink: 1 },   // the one part of the bar that gives way: its words end in … (Clara, 3.40)
  hidden: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' },
  pill: { ...pillBtn, borderRadius: 12, padding: '4px 12px', fontSize: 13, maxWidth: 'min(360px, 100%)', minWidth: 0 },
  pillText: { overflow: 'hidden', textOverflow: 'ellipsis' },
  dotOn: { flex: 'none', width: 8, height: 8, borderRadius: '50%', background: 'var(--ff-blue)' },
  dotSoon: { flex: 'none', width: 8, height: 8, borderRadius: '50%', border: '2px solid var(--ff-blue)', boxSizing: 'border-box' },
  dotOff: { flex: 'none', width: 8, height: 8, borderRadius: '50%', background: 'var(--ff-warning)' }
}
