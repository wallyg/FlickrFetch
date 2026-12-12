import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SaveWindowState } from '../../shared/types'
import { headline, subline, pageLabel, summary } from '../../shared/saveWindowText'
import { primaryBtn, quietBtn, headingScreen, headingDialog, headingCard } from '../ui/kit'

// The save window's own page (#453, 3.28; mock-up boards 2 and 4–6). Flickr's page is not part of this page: it is a separate view the
// main process lays over the dark area (the "stage"), so nothing on Flickr's page can reach FlickrFetch. This page says where that area is.

export default function SaveWindowApp(): React.JSX.Element {
  const [s, setS] = useState<SaveWindowState | null>(null)
  const stage = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.flickrAPI.saveWindow.state().then(v => { if (v) setS(v) })
    return window.flickrAPI.saveWindow.onUpdate(setS)
  }, [])

  const ended = s?.phase === 'finished' || s?.phase === 'stopped'

  // Tell the main process where Flickr's page goes, now and whenever the window or the note below it changes size
  useLayoutEffect(() => {
    const el = stage.current
    if (!el || ended) return
    const place = (): void => { const r = el.getBoundingClientRect(); window.flickrAPI.saveWindow.placePage({ x: r.left, y: r.top, width: r.width, height: r.height }) }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(el)
    window.addEventListener('resize', place)
    return () => { watch.disconnect(); window.removeEventListener('resize', place) }
  }, [ended, !!s, s?.note?.kind, s?.note?.detail])   // !!s: the stage only exists once the first state has arrived (dev check)

  if (!s) return <div style={styles.page} />

  if (ended) {
    const sum = summary(s, s.folders.length === 1 ? s.folders[0] : null)
    return (
      <div style={{ ...styles.page, alignItems: 'center', justifyContent: 'center' }}>
        <div style={styles.card} role="status">
          <h1 style={headingScreen}>{sum.heading}</h1>
          <div style={styles.lines}>
            {sum.lines.map(l => (
              <div key={l.text} style={styles.line}><span aria-hidden="true" style={{ ...styles.dot, background: l.tone === 'good' ? 'var(--ff-success)' : l.tone === 'warn' ? 'var(--ff-warning)' : 'var(--ff-slate)' }} />{l.text}</div>
            ))}
          </div>
          {sum.where && <p style={styles.where}>{sum.where}</p>}
          <div style={styles.cardBtns}>
            {s.saved > 0 && <button style={quietBtn} onClick={() => window.flickrAPI.saveWindow.showInFinder()}>Show in Finder</button>}
            <button style={quietBtn} onClick={() => window.flickrAPI.saveWindow.openList()}>Go to Video originals</button>
            <button style={primaryBtn} onClick={() => window.flickrAPI.saveWindow.close()} autoFocus>Done</button>
          </div>
        </div>
      </div>
    )
  }

  const share = s.total > 0 ? Math.min(1, (s.index + (s.phase === 'saving' && s.totalBytes ? (s.receivedBytes ?? 0) / s.totalBytes : 0)) / s.total) : 0
  const note = s.note
  const noteLook = note?.kind === 'saved' ? styles.noteGood : note?.kind === 'smaller' || note?.kind === 'failed' ? styles.noteWarn : styles.noteInfo
  return (
    <div style={styles.page}>
      <div style={styles.bar}>
        <div style={styles.barText}>
          <div style={styles.headline}>{headline(s)}</div>
          <div style={styles.track} role="progressbar" aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.index} aria-label="Videos done"><div style={{ ...styles.fill, width: `${Math.round(share * 100)}%` }} /></div>
          <div style={styles.subline}>{subline(s)}</div>
        </div>
        <button style={quietBtn} disabled={s.phase === 'signin'} title={s.phase === 'signin' ? 'Sign in first' : 'Leave this video for later and open the next'} onClick={() => window.flickrAPI.saveWindow.skip()}>Skip</button>
        <button style={quietBtn} title="Keep what's saved and stop here" onClick={() => window.flickrAPI.saveWindow.stop()}>Stop</button>
      </div>
      <div style={styles.body}>
        <div style={styles.label}>{pageLabel(s)}</div>
        <div ref={stage} style={styles.stage} aria-label={pageLabel(s)} />
      </div>
      {note && (
        <div style={{ ...styles.note, ...noteLook }} role="status">
          <div style={styles.noteTitle}>{note.title}</div>
          <div style={styles.noteDetail}>{note.detail}</div>
        </div>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  page: { height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--ff-map-land)', color: 'var(--ff-text)' },
  bar: { display: 'flex', alignItems: 'center', gap: 16, padding: '12px 24px', background: 'var(--ff-navy)', color: 'var(--ff-white)' },
  barText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 },
  headline: { ...headingDialog, color: 'var(--ff-white)', overflowWrap: 'anywhere' },
  track: { height: 6, borderRadius: 4, background: 'var(--ff-text-secondary)', overflow: 'hidden' },
  fill: { height: '100%', background: 'var(--ff-pink)' },
  subline: { fontSize: 12, color: 'var(--ff-fine-fill)', lineHeight: 1.5 },
  body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8, padding: '16px 32px' },
  label: { fontSize: 12, fontWeight: 700, color: 'var(--ff-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.08em' },
  stage: { flex: 1, minHeight: 0, borderRadius: 8, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)' },
  note: { margin: '0 24px 16px', borderRadius: 8, padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 4 },
  noteGood: { background: 'var(--ff-success-bg)', border: '1px solid var(--ff-success)' },
  noteWarn: { background: 'var(--ff-warning-bg)', border: '1px solid var(--ff-warning)' },
  noteInfo: { background: 'var(--ff-info-bg)', border: '1px solid var(--ff-info-line)' },
  noteTitle: { ...headingCard, color: 'var(--ff-text)' },
  noteDetail: { fontSize: 13, lineHeight: 1.5 },
  card: { width: 520, maxWidth: 'calc(100% - 48px)', background: 'var(--ff-surface)', borderRadius: 12, boxShadow: 'var(--ff-shadow-menu)', padding: '24px', display: 'flex', flexDirection: 'column', gap: 16 },
  lines: { display: 'flex', flexDirection: 'column', gap: 6 },
  line: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 },
  dot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  where: { margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--ff-text-secondary)' },
  cardBtns: { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' },
}
