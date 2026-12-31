import React, { useSyncExternalStore } from 'react'
import { ALBUM_SORTS, canSort, isAlbumSort, type AlbumSort, type ListedAlbum } from '../../shared/albumOrder'
import { sharedStyles } from './PhotoGridShared'

// The Sort menu on Albums and inside a collection (#468). One remembered choice for both, as the view buttons have.
const KEY = 'ff-album-sort'
function loadSort(): AlbumSort {
  try { const v = localStorage.getItem(KEY); return isAlbumSort(v) ? v : 'flickr' } catch { return 'flickr' }
}

let chosen: AlbumSort | null = null
const listeners = new Set<() => void>()
const watch = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
const current = (): AlbumSort => (chosen ??= loadSort())
function choose(s: AlbumSort): void {
  chosen = s
  try { localStorage.setItem(KEY, s) } catch { /* the choice still holds until the app closes */ }
  listeners.forEach(fn => fn())
}

export const useAlbumSort = (): [AlbumSort, (s: AlbumSort) => void] => [useSyncExternalStore(watch, current), choose]

export default function AlbumSortSelect({ sort, onSort, albums }: { sort: AlbumSort; onSort: (s: AlbumSort) => void; albums: ListedAlbum[] }): React.JSX.Element | null {
  if (albums.length < 2) return null
  return (
    <select style={sharedStyles.sortSelect} value={sort} aria-label="Sort albums" title="Changes only this list, not the order on Flickr" onChange={e => onSort(e.target.value as AlbumSort)}>
      {ALBUM_SORTS.map(s => <option key={s.id} value={s.id} disabled={!canSort(albums, s.needs)}>{s.label}</option>)}
    </select>
  )
}
