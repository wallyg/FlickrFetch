import React from 'react'
import Icon from '../ui/Icon'
import type { DayPhoto, PrivacyScope } from '../../shared/types'
import { segGroup, segBtn, selectedOn } from '../ui/kit'
import { asButton } from '../ui/a11y'
import { PRIVACY_WORDS, privacyLevelOfNumber } from '../../shared/privacy'

// Small pieces shared by On This Day and the Timeline.

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export const pad2 = (n: number): string => String(n).padStart(2, '0')

export function hourLabel(h: number): string {
  return h === 12 ? 'noon' : `${(h % 12) || 12} ${h < 12 ? 'am' : 'pm'}`   // "noon", as the axis says (#508)
}

// "Not public" covers private, friends only, family only, and friends and family
export function ScopeToggle({ scope, counts, enabled, onChange }: {
  scope: PrivacyScope
  counts: { all: number; public: number; notPublic: number }
  enabled: boolean
  onChange: (s: PrivacyScope) => void
}): React.JSX.Element {
  const items: { key: PrivacyScope; label: string; n: number }[] = [
    { key: 'all', label: 'All', n: counts.all }, { key: 'public', label: 'Public', n: counts.public }, { key: 'notpublic', label: 'Not public', n: counts.notPublic }
  ]
  return (
    <div
      style={{ ...segGroup, opacity: enabled ? 1 : 0.55 }}
      title={enabled ? 'Not public means private, friends only, family only, or friends and family' : 'Needs one Rebuild of your library list (Health Check tab) to learn which photos are public'}
    >
      {items.map(i => (
        <button
          key={i.key}
          disabled={!enabled && i.key !== 'all'}
          style={{ ...segBtn, padding: '4px 12px', cursor: enabled || i.key === 'all' ? 'pointer' : 'default', ...(scope === i.key ? selectedOn : {}) }}
          onClick={() => onChange(i.key)}
        >
          {i.label}{enabled ? ` (${i.n.toLocaleString()})` : ''}
        </button>
      ))}
    </div>
  )
}

// A click opens the photo; in select mode (the Select photos button) a click ticks it instead, and every tile shows an empty tick circle to say so.
// The tile's own hover says who can see the photo, so the small padlock needn't be hit exactly (3.32 UAT). Someone else's photo (mine
// false) has no right-click menu: that menu is built from your own account
export function PhotoTile({ photo, selected, onClick, selectMode = false, mine = true }: { photo: DayPhoto; selected: boolean; onClick: () => void; selectMode?: boolean; mine?: boolean }): React.JSX.Element {
  const privacy = photo.privacy > 0 ? PRIVACY_WORDS[privacyLevelOfNumber(photo.privacy)] : ''
  return (
    <div
      {...asButton(onClick)}
      aria-pressed={selectMode ? selected : undefined}
      aria-label={`${photo.title || '(no title)'}${privacy ? `, ${privacy}` : ''}`}
      onContextMenu={e => { e.preventDefault(); if (mine) window.flickrAPI.showPhotoMenu(photo.id, photo.media) }}
      title={`${photo.title || '(no title)'}${privacy ? `\n${privacy}` : ''}\n${selectMode ? 'Click to select.' : 'Click to open.'}${mine ? ' Right-click for more.' : ''}`}
      style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', background: 'var(--ff-border)', cursor: 'pointer',
        outline: selected ? '3px solid var(--ff-pink)' : 'none', outlineOffset: -3 }}
    >
      {photo.privacy > 0 && (
        <span style={{ position: 'absolute', left: 5, top: 5, zIndex: 2, fontSize: 11, background: 'var(--ff-glass)', borderRadius: 8, padding: '0 4px' }} title={PRIVACY_WORDS[privacyLevelOfNumber(photo.privacy)]} role="img" aria-label={PRIVACY_WORDS[privacyLevelOfNumber(photo.privacy)]}><Icon name="lock" /></span>
      )}
      {photo.media === 'video' && (
        <span style={{ position: 'absolute', right: 5, bottom: 26, zIndex: 2, fontSize: 11, background: 'var(--ff-scrim-strong)', color: 'var(--ff-white)', borderRadius: 8, padding: '0px 6px' }} title="Video"><Icon name="play" /> Video</span>
      )}
      {selected ? (
        <span style={{ position: 'absolute', right: 5, top: 5, zIndex: 2, fontSize: 11, background: 'var(--ff-pink)', color: 'var(--ff-white)', borderRadius: 8, padding: '0 6px' }}><Icon name="check" /></span>
      ) : selectMode && (
        <span style={{ position: 'absolute', right: 5, top: 5, zIndex: 2, width: 18, height: 18, boxSizing: 'border-box', background: 'var(--ff-glass)', border: '2px solid var(--ff-white)', borderRadius: 50 }} aria-hidden="true" />
      )}
      <img src={photo.thumbUrl} alt="" loading="lazy" style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', display: 'block' }} />
      {/* A video always looks like a video, even when its picture is black or missing (#546) */}
      {photo.media === 'video' && <span aria-hidden="true" style={{ position: 'absolute', left: '50%', top: 'calc(50% - 10px)', transform: 'translate(-50%, -50%)', zIndex: 1, width: 32, height: 32, borderRadius: 50, background: 'var(--ff-scrim-strong)', color: 'var(--ff-white)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}><Icon name="play" /></span>}
      <span style={{ display: 'block', fontSize: 11, padding: '2px 4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', background: 'var(--ff-surface)', color: 'var(--ff-text)' }}>
        {photo.title || '(no title)'}
      </span>
    </div>
  )
}
