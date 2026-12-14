import React, { useState, useRef, useEffect } from 'react'
import Icon from '../ui/Icon'
import { quietBtn } from '../ui/kit'

type SmartMode = 'all' | 'updated' | 'never-downloaded'

interface SmartDownloadButtonProps {
  label: string         // primary button label, e.g. "Download album" or "Download all"
  onDownload: (mode: SmartMode) => void
  disabled?: boolean
  quiet?: boolean       // the quiet look, for a screen where another button is the main one
}

export default function SmartDownloadButton({ label, onDownload, disabled, quiet }: SmartDownloadButtonProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  function choose(mode: SmartMode) {
    setOpen(false)
    onDownload(mode)
  }

  return (
    <div ref={ref} style={styles.wrapper}>
      <button
        style={{ ...(quiet ? styles.mainQuiet : styles.mainBtn), whiteSpace: 'nowrap', ...(disabled ? styles.disabled : {}) }}
        disabled={disabled}
        onClick={() => choose('all')}
      >
        {label}
      </button>
      <button
        style={{ ...(quiet ? styles.arrowQuiet : styles.arrowBtn), ...(disabled ? styles.disabled : {}) }}
        disabled={disabled}
        onClick={() => setOpen(v => !v)}
        aria-label="More download options"
      >
        <Icon name="chevronDown" />
      </button>

      {open && (
        <div style={styles.dropdown}>
          <button style={styles.item} onClick={() => choose('all')}>
            <span style={styles.itemTitle}>Download all</span>
            <span style={styles.itemDesc}>All photos in this source</span>
          </button>
          <div style={styles.divider} />
          <button style={styles.item} onClick={() => choose('updated')}>
            <span style={styles.itemTitle}>Download updated</span>
            <span style={styles.itemDesc}>Photos changed since last download</span>
          </button>
          <button style={styles.item} onClick={() => choose('never-downloaded')}>
            <span style={styles.itemTitle}>Download never downloaded</span>
            <span style={styles.itemDesc}>Only photos not yet downloaded</span>
          </button>
        </div>
      )}
    </div>
  )
}

const BTN_BG = 'var(--ff-pink-action)'

const styles: Record<string, React.CSSProperties> = {
  wrapper: {
    position: 'relative', display: 'inline-flex',
  },
  mainBtn: {
    background: BTN_BG, color: 'var(--ff-white)',
    border: 'none', borderRadius: '6px 0 0 6px',
    padding: '6px 12px', fontSize: 13, fontWeight: 400,
    cursor: 'pointer',
    lineHeight: 1,
  },
  arrowBtn: {
    background: BTN_BG, color: 'var(--ff-white)',
    border: 'none', borderLeft: '1px solid color-mix(in srgb, var(--ff-white) 25%, transparent)',
    borderRadius: '0 6px 6px 0',
    padding: '6px 8px', fontSize: 11,
    cursor: 'pointer',
    lineHeight: 1,
  },
  mainQuiet: { ...quietBtn, borderRadius: '6px 0 0 6px', padding: '6px 12px', lineHeight: 1 },
  arrowQuiet: { ...quietBtn, borderRadius: '0 6px 6px 0', borderLeft: 'none', padding: '6px 8px', fontSize: 11, lineHeight: 1 },
  disabled: {
    opacity: 0.5, cursor: 'not-allowed',
  },
  dropdown: {
    position: 'absolute', top: '100%', right: 0, zIndex: 'var(--ff-z-menu)',
    marginTop: 4,
    background: 'var(--ff-surface)',
    border: '1px solid var(--ff-border)',
    borderRadius: 8,
    boxShadow: '0 8px 24px var(--ff-shadow-soft)',
    minWidth: 240,
    overflow: 'hidden',
  },
  item: {
    display: 'flex', flexDirection: 'column', gap: 2,
    width: '100%', padding: '8px 12px',
    background: 'none', border: 'none', textAlign: 'left',
    cursor: 'pointer',
  },
  itemTitle: {
    fontSize: 13, fontWeight: 400, color: 'var(--ff-text)',
  },
  itemDesc: {
    fontSize: 11, color: 'var(--ff-text-muted)',
  },
  divider: {
    height: 1, background: 'var(--ff-grey-100)', margin: '2px 0',
  },
}
