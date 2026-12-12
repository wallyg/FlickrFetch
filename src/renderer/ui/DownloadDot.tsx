import React from 'react'
import type { DownloadMark } from '../hooks/useDownloadMarks'

// The downloaded mark (#471): a small green dot with a white ring, so it reads as a status and not as a button like the pink selection circle.
// Filled = saved in full. Hollow ring = partly saved: a smaller copy (Flickr held back the original) or a video saved without its original.
// On a tile it sits at the bottom right and stays while selecting (the selection circle is at the top right).

const SIZE = 12

export function DownloadDot({ mark, onTile = true }: { mark: DownloadMark; onTile?: boolean }): React.JSX.Element {
  const label = mark === 'full' ? 'Downloaded' : 'Partly downloaded: the original wasn\u2019t saved'
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      style={{
        ...(onTile ? { position: 'absolute', bottom: 8, right: 8, zIndex: 2 } : { display: 'inline-block', flexShrink: 0 }),
        width: SIZE, height: SIZE, borderRadius: '50%', boxSizing: 'border-box',
        boxShadow: `0 0 0 2px var(--ff-white)${onTile ? ', 0 1px 4px var(--ff-shadow-soft)' : ''}`,
        ...(mark === 'full'
          ? { background: 'var(--ff-success)' }
          : { background: 'var(--ff-white)', border: '3px solid var(--ff-success)' }),
      }}
    />
  )
}

/** Goes right after a hover title's last word, with no space between, when the tile has a dot: the last word then moves down a line only when
 *  it would end under the dot. Nothing else shifts and no room is kept free (#471). */
export function DotRoom(): React.JSX.Element {
  return <span aria-hidden="true" style={{ display: 'inline-block', width: SIZE + 6 }} />
}
