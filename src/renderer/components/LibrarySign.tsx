import React, { useEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import { headingCard, linkBtn, pillBtn, quietBtn, primaryBtn } from '../ui/kit'
import { cancelLibraryUpdate, libraryBoxOpen, updateLibrary, useLibraryUpdate, type LibraryUpdate } from '../ui/libraryUpdate'
import { todayNews } from './TagScanParts'
import { SR_ONLY } from '../ui/StatusDot'

// The small sign at the top of the window while your library updates (#748, Clara). It takes the place of the large card that used to cover Tags and Health
// Check, so you can keep working. Press it for how far it is and Cancel. It goes away a few seconds after the update is done; a failure stays until you've looked.

const WORDS: Record<Exclude<LibraryUpdate['state'], 'none'>, string> = {
  updating: 'Updating library…', done: 'Library updated', waiting: 'Library update waiting', failed: 'Library not updated'
}
/** Why it failed, in plain words. Exported for the tests. */
export function failedWhy(error: string): string {
  const t = error.replace(/^Error invoking remote method '[^']+': /, '').replace(/^(?:[A-Za-z]*Error:\s*)+/, '').trim()
  if (!t || /network|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|timeout|socket|status code 5/i.test(t)) return 'FlickrFetch couldn’t reach Flickr. Check your internet connection, then press Try again.'
  return `The update stopped before it finished. Press Try again. Reason: ${t.length > 160 ? `${t.slice(0, 157)}…` : t}${/[.!?…]$/.test(t) ? '' : '.'}`
}

export default function LibrarySign({ words }: { words: boolean }): React.JSX.Element {   // words: there's room for them; if not, only the icon shows and the words are its name
  const u = useLibraryUpdate()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const close = (back = true): void => { setOpen(false); if (back) setTimeout(() => (button.current ?? document.querySelector<HTMLElement>('button[aria-label="History"]'))?.focus({ preventScroll: true }), 0) }   // or to History beside it, when the sign has gone
  useEffect(() => { if (u.state === 'none') setOpen(false) }, [u.state])
  useEffect(() => { libraryBoxOpen(open) }, [open])
  useEffect(() => {
    if (!open) return
    panel.current?.focus({ preventScroll: true })
    const away = (e: MouseEvent): void => { if (box.current && !box.current.contains(e.target as Node)) close(false) }
    // As on the Library button's panel: heard first and marked handled, so the same Esc doesn't also clear what's selected behind it
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !document.querySelector('[data-ff-viewer], [data-dialog]')) { e.preventDefault(); e.stopPropagation(); close() } }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc, true) }
  }, [open])
  const text = u.state === 'none' ? '' : WORDS[u.state]
  const p = u.progress, pct = p && p.pages > 0 ? Math.min(100, Math.round((p.page / p.pages) * 100)) : 0
  const news = u.status ? todayNews(u.status) : []
  return (
    <span ref={box} style={styles.wrap}>
      <span role="status" style={SR_ONLY}>{text}</span>   {/* read out once as it changes, never as the bar moves */}
      {u.state !== 'none' && (
        <button ref={button} style={words ? styles.pill : { ...styles.pill, padding: '4px 8px' }} aria-haspopup="dialog" aria-expanded={open} aria-label={`${text}. Shows details`} title={text} onClick={() => setOpen(o => !o)}>
          {u.state === 'done' || u.state === 'failed' ? <Icon name={u.state === 'done' ? 'check' : 'warning'} size={14} /> : <span className={u.state === 'updating' ? 'ff-turn' : undefined} data-motion="keep" style={{ display: 'inline-flex' }}><Icon name={u.state === 'updating' ? 'refresh' : 'clock'} size={14} /></span>}
          {words && <span style={styles.words}>{text}</span>}
        </button>
      )}
      {open && u.state !== 'none' && (
        <div ref={panel} tabIndex={-1} data-ff-panel="" role="dialog" aria-label={text} style={styles.panel}>
          {u.state === 'updating' && <>
            <div style={styles.head}>Updating your library list</div>
            {p && p.pages > 1 && <div style={styles.track} role="progressbar" aria-label="Library update" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><div style={{ ...styles.fill, width: `${pct}%` }} /></div>}   {/* one page of changes: a bar would sit empty, then be full */}
            <div>FlickrFetch keeps its own list of your Flickr photos. It’s checking Flickr for changes. You can keep working.</div>
            <div style={styles.foot}><button style={quietBtn} onClick={() => { cancelLibraryUpdate(); close() }}>Cancel the update</button></div>
          </>}
          {u.state === 'waiting' && <>
            <div style={styles.head}>Library update waiting</div>
            <div>FlickrFetch is still making the title changes you asked for. The update starts by itself when they’re done, or if you pause them.</div>
            <div style={styles.foot}><button style={quietBtn} onClick={() => { cancelLibraryUpdate(); close() }}>Cancel the update</button></div>
          </>}
          {u.state === 'done' && <>
            <div style={styles.head}>Library updated</div>
            {!u.status ? null : news.length === 0 ? <div>Nothing changed today.</div> : <div>Changes found today: {news.join(', ')}. Your library list is up to date.</div>}
          </>}
          {u.state === 'failed' && <>
            <div style={styles.head}>Library not updated</div>
            <div>{failedWhy(u.error)}</div>
            <div style={styles.foot}><button style={styles.link} onClick={() => close()}>Close</button><button style={primaryBtn} onClick={() => { close(); void updateLibrary() }}>Try again</button></div>
          </>}
        </div>
      )}
    </span>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { position: 'relative', display: 'inline-flex', flex: 'none' },
  pill: { ...pillBtn, borderRadius: 12, padding: '4px 12px', fontSize: 13 },
  words: { whiteSpace: 'nowrap' },
  panel: { position: 'absolute', top: 'calc(100% + 6px)', right: 0, width: 300, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.5, color: 'var(--ff-text)', background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: 12, boxShadow: '0 10px 30px var(--ff-shadow-mid)', padding: '12px 16px', zIndex: 'var(--ff-z-menu)' },
  head: { ...headingCard },
  track: { height: 8, background: 'var(--ff-border)', borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', background: 'var(--ff-pink)', transition: 'width 0.3s' },
  foot: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 },
  link: { ...linkBtn, fontSize: 13 }
}
