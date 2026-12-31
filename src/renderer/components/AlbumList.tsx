import React, { useState, useEffect, useMemo, useRef } from 'react'
import { updateLibrary } from '../ui/libraryUpdate'
import Icon from '../ui/Icon'
import type { FlickrAlbum } from '../../shared/types'
import { GridIcon, ListIcon, NameSearch, loadAlbumViewMode, saveAlbumViewMode, type AlbumViewMode, type GridSize, sharedStyles } from './PhotoGridShared'
import BackToTop from '../ui/BackToTop'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { smallBtn, toolbarBtn } from '../ui/kit'
import { countOf } from '../../shared/counts'
import { albumItems, matchNames, sortAlbums, type NameSearchOp } from '../../shared/albumOrder'
import AlbumSortSelect, { useAlbumSort } from './AlbumSortSelect'

const GRID_COLUMNS: Record<GridSize, string> = {
  small:  'repeat(auto-fill, minmax(130px, 1fr))',
  medium: 'repeat(auto-fill, minmax(180px, 1fr))',
  large:  'repeat(auto-fill, minmax(240px, 1fr))'
}

const COVER_HEIGHT: Record<GridSize, string> = {
  small: '130px',
  medium: '180px',
  large: '240px'
}

interface AlbumListProps {
  onAlbumSelect: (album: FlickrAlbum) => void
  active?: boolean   // this tab is showing (Cmd+F then jumps to the search box)
  refreshSignal?: number   // goes up when ⌘R is pressed here (#748)
}

export default function AlbumList({ onAlbumSelect, active = true, refreshSignal = 0 }: AlbumListProps): React.JSX.Element {
  const searchRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(active, searchRef)
  const [albums, setAlbums] = useState<FlickrAlbum[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingAll, setLoadingAll] = useState(false)   // the first pages are showing and the rest are on their way
  const [notAll, setNotAll] = useState(false)   // the list on screen isn't all of them (#822): said beside it, with Try again
  const [sort, setSort] = useAlbumSort()
  const [viewMode, setViewMode] = useState<AlbumViewMode>(loadAlbumViewMode)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOperator, setSearchOperator] = useState<NameSearchOp>('contains')
  const [tooltip, setTooltip] = useState<{ title: string; x: number; y: number } | null>(null)
  // Refresh (#470): the list loads once when the app opens, so albums made on Flickr since need a way in without restarting
  const [reloadKey, setReloadKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  const reload = (): void => setReloadKey(k => k + 1)
  useEffect(() => { if (refreshSignal > 0 && !refreshing && !loadingAll && !loading) reload() }, [refreshSignal])

  const setAndSaveViewMode = (mode: AlbumViewMode): void => {
    setViewMode(mode)
    saveAlbumViewMode(mode)
  }

  const have = useRef(0)   // how many are on screen now, for the load below
  have.current = albums.length
  useEffect(() => {
    let cancelled = false
    const loadAll = async (): Promise<void> => {
      // A refresh keeps the list on screen until the whole new one is here, so a failure part way never leaves less than there was (#822)
      const keep = have.current > 0
      if (keep) setRefreshing(true); else setLoading(true)
      setRefreshNote(null)
      const found = new Map<string, FlickrAlbum>()
      try {
        let said = 0
        for (let p = 1, pages = 1; p <= pages; p++) {
          const next = await window.flickrAPI.getAlbums(p)
          if (cancelled) return
          for (const a of next.albums) if (!found.has(a.id)) found.set(a.id, a)
          pages = next.pages
          said = next.total
          if (!keep) { setAlbums([...found.values()]); setTotal(said); setLoading(false); setLoadingAll(p < pages) }
        }
        // Fewer than Flickr says there are, without an error: the ones already here stay too
        if (keep) { setAlbums(prev => (found.size < said ? [...found.values(), ...prev.filter(a => !found.has(a.id))] : [...found.values()])); setTotal(said) }
        setNotAll(found.size < said)
      } catch {
        if (cancelled) return
        if (keep) setRefreshNote('Couldn\u2019t refresh the album list. Check your connection and try again.')
        else setNotAll(true)
      }
      setLoading(false); setLoadingAll(false); setRefreshing(false)
    }
    void loadAll()
    return () => { cancelled = true }
  }, [reloadKey])

  const waiting = loadingAll && sort !== 'flickr'   // sorted only once they're all here, or albums would jump about as they arrive (#468)
  const shown = useMemo(() => sortAlbums(matchNames(albums, searchQuery, searchOperator), sort), [albums, searchQuery, searchOperator, sort])

  const refreshBtn = (
    <button
      style={toolbarBtn}
      disabled={refreshing || loadingAll}
      title="Load your albums again from Flickr and update your library list (⌘R)"
      onClick={() => { reload(); void updateLibrary() }}
    >
      <Icon name="refresh" /> {refreshing ? 'Refreshing…' : 'Refresh'}
    </button>
  )

  if (loading) return <div style={styles.scroll}><Placeholders /></div>

  if (albums.length === 0) {
    return (
      <div style={{ ...styles.center, flexDirection: 'column', gap: 8 }}>
        {notAll
          ? <><p role="alert" style={styles.message}>Couldn’t load your albums. Check your connection and try again.</p><button style={toolbarBtn} onClick={reload}>Try again</button></>
          : <><p style={styles.message}>You have no albums on Flickr yet.</p>{refreshBtn}</>}
        {refreshNote && !notAll && <p role="alert" style={{ ...styles.message, color: 'var(--ff-error-ink)' }}>{refreshNote}</p>}
      </div>
    )
  }

  const gridSize = viewMode === 'list' ? 'medium' : viewMode

  return (
    <div style={styles.scroll}>
      <div style={styles.toolbar}>
        <NameSearch value={searchQuery} onChange={setSearchQuery} op={searchOperator} onOp={setSearchOperator} placeholder="Search albums…" label="Search albums" inputRef={searchRef} />
        <div style={styles.rightGroup}>
          {refreshNote && !notAll && <span role="alert" style={{ ...styles.countLabel, color: 'var(--ff-error-ink)' }}>{refreshNote}</span>}
          {notAll && <span role="alert" style={{ ...styles.countLabel, color: 'var(--ff-error-ink)' }}>Couldn’t load all your albums.</span>}
          {notAll && !refreshing && <button style={smallBtn} onClick={reload}>Try again</button>}
          <span style={styles.countLabel} role="status">
            {loadingAll || notAll
              ? `${albums.length.toLocaleString()} of ${total.toLocaleString()} loaded${loadingAll ? '…' : ''}`
              : searchQuery.trim() ? `${shown.length.toLocaleString()} of ${countOf(albums.length, 'album')}` : countOf(albums.length, 'album')}
          </span>
          <div style={styles.segGroupDensity}>
            <button
              style={{ ...styles.densityBtn, ...(viewMode === 'list' ? sharedStyles.densityBtnActive : {}) }}
              aria-pressed={viewMode === 'list'} aria-label="List view"
              onClick={() => setAndSaveViewMode('list')}
              title="List view"
            >
              <ListIcon />
            </button>
            {(['small', 'medium', 'large'] as GridSize[]).map(v => (
              <button
                key={v}
                style={{ ...styles.densityBtn, ...(viewMode === v ? sharedStyles.densityBtnActive : {}) }}
                aria-pressed={viewMode === v} aria-label={v === 'small' ? 'Small grid' : v === 'medium' ? 'Medium grid' : 'Large grid'}
                onClick={() => setAndSaveViewMode(v)}
                title={v === 'small' ? 'Small grid' : v === 'medium' ? 'Medium grid' : 'Large grid'}
              >
                <GridIcon size={v} />
              </button>
            ))}
          </div>
          <AlbumSortSelect sort={sort} onSort={setSort} albums={albums} />
          {/* Refresh sits at the far right, in the same spot as on Photostream and Collections (#480) */}
          {refreshBtn}
        </div>
      </div>
      {waiting && <Placeholders />}
      {!waiting && shown.length === 0 && searchQuery && (
        <div style={{ padding: '48px 24px', textAlign: 'center' }}>
          <p style={{ color: 'var(--ff-text-secondary)', fontSize: '14px', margin: '0 0 12px' }}>No albums match "{searchQuery}".</p>
          <button style={{ background: 'none', border: '1px solid var(--ff-line-strong)', borderRadius: '6px', padding: '6px 16px', fontSize: '13px', color: 'var(--ff-text-secondary)', cursor: 'pointer' }} onClick={() => setSearchQuery('')}>
            Clear search
          </button>
        </div>
      )}
      {waiting ? null : viewMode === 'list' ? (
        <div style={styles.listContainer}>
          {shown.map((album) => (
            <AlbumListRow key={album.id} album={album} onClick={() => onAlbumSelect(album)} />
          ))}
        </div>
      ) : (
        <div style={{ ...styles.grid, gridTemplateColumns: GRID_COLUMNS[gridSize] }}>
          {shown.map((album) => (
            <button
              key={album.id}
              style={styles.card}
              onClick={() => onAlbumSelect(album)}
            >
              <div style={{ ...styles.coverWrap, height: COVER_HEIGHT[gridSize] }}>
                <img
                  src={album.coverPhotoUrl}
                  alt={album.title}
                  style={styles.cover}
                  onError={(e) => { e.currentTarget.style.background = 'var(--ff-line-strong)' }}
                />
              </div>
              <div style={styles.info}>
                <span
                  style={styles.title}
                  onMouseEnter={(e) => {
                    const el = e.currentTarget
                    if (el.scrollWidth > el.clientWidth) {
                      const r = el.getBoundingClientRect()
                      setTooltip({ title: album.title, x: r.left, y: r.top })
                    }
                  }}
                  onMouseLeave={() => setTooltip(null)}
                >{album.title}</span>
                <span style={styles.count}>
                  {albumItems(album)}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
      {tooltip && (
        <div style={{ position: 'fixed', left: tooltip.x, top: tooltip.y - 4, transform: 'translateY(-100%)', background: 'color-mix(in srgb, var(--ff-text) 92%, transparent)', color: 'var(--ff-white)', padding: '4px 8px', borderRadius: '6px', fontSize: '12px', whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 'var(--ff-z-hover)', maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {tooltip.title}
        </div>
      )}
      <BackToTop />
    </div>
  )
}

// Gray cards while albums load
function Placeholders(): React.JSX.Element {
  return (
    <>
      <style>{`@keyframes ff-al-shimmer { 0%,100% { opacity: 0.55; } 50% { opacity: 1; } }`}</style>
      <div style={{ ...styles.grid, gridTemplateColumns: GRID_COLUMNS['medium'], padding: '16px' }}>
        {Array.from({ length: 18 }, (_, i) => (
          <div key={i} style={{ borderRadius: '8px', overflow: 'hidden', animation: `ff-al-shimmer 1.4s ease-in-out infinite`, animationDelay: `${(i % 6) * 0.08}s` }}>
            <div style={{ height: '180px', background: 'var(--ff-border)' }} />
            <div style={{ padding: '8px 12px', background: 'var(--ff-grey-100)' }}>
              <div style={{ height: '12px', background: 'var(--ff-border)', borderRadius: '4px', marginBottom: '6px', width: '75%' }} />
              <div style={{ height: '10px', background: 'var(--ff-border)', borderRadius: '4px', width: '45%' }} />
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

function AlbumListRow({ album, onClick }: { album: FlickrAlbum; onClick: () => void }): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  return (
    <button
      style={{ ...styles.listRow, ...(hovered ? styles.listRowHover : {}) }}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div style={styles.listThumb}>
        <img src={album.coverPhotoUrl} alt="" style={styles.listThumbImg} onError={(e) => { e.currentTarget.style.display = 'none' }} />
      </div>
      <div style={styles.listInfo}>
        <span style={styles.listTitle}>{album.title}</span>
        <span style={styles.listCount}>
          {albumItems(album)}
        </span>
      </div>
      <span style={styles.listChevron}>›</span>
    </button>
  )
}

const styles: Record<string, React.CSSProperties> = {
  center: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%'
  },
  message: {
    color: 'var(--ff-text-secondary)',
    fontSize: '14px'
  },
  scroll: {
    height: '100%',
    overflowY: 'auto'
  },
  toolbar: {
    display: 'flex',
    flexWrap: 'wrap',   // two lines in a small window (#468)
    alignItems: 'center',
    gap: '8px',
    padding: '8px 16px 8px',
    position: 'sticky' as const,
    top: 0,
    zIndex: 'var(--ff-z-sticky)',
    backgroundColor: 'var(--ff-grey-100)',
    borderBottom: '1px solid var(--ff-border)',
  },
  rightGroup: {
    marginLeft: 'auto',
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: '8px',
    maxWidth: '100%',
  },
  countLabel: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
  },
  searchGroup: {
    display: 'flex', alignItems: 'center',
    border: '1px solid var(--ff-line-strong)', borderRadius: '6px',
    overflow: 'hidden', backgroundColor: 'var(--ff-surface)'
  },
  operatorSelect: {
    background: 'var(--ff-grey-100)', border: 'none', borderRight: '1px solid var(--ff-line-strong)',
    padding: '4px 6px', fontSize: '11px', color: 'var(--ff-text-secondary)', cursor: 'pointer',
    outline: 'none'
  },
  searchInput: {
    border: 'none', outline: 'none', padding: '4px 8px',
    fontSize: '12px', color: 'var(--ff-text)', minWidth: '160px', background: 'transparent'
  },
  searchClearBtn: {
    background: 'none', border: 'none', padding: '0 6px',
    fontSize: '11px', color: 'var(--ff-text-secondary)', cursor: 'pointer'
  },
  segGroupDensity: { display: 'flex', gap: '2px' },
  densityBtn: { background: 'none', border: 'none', padding: '4px 4px', cursor: 'pointer', borderRadius: '6px', display: 'flex', alignItems: 'center', color: 'var(--ff-text-secondary)' },
  grid: {
    display: 'grid',
    gap: '16px',
    padding: '16px 16px 24px',
    boxSizing: 'border-box' as const
  },
  card: {
    display: 'block',
    width: '100%',
    background: 'var(--ff-surface)',
    border: '1px solid var(--ff-border)',
    borderRadius: '8px',
    overflow: 'hidden',
    cursor: 'pointer',
    textAlign: 'left' as const,
    padding: 0,
    transition: 'box-shadow 0.15s'
  },
  coverWrap: {
    width: '100%',
    overflow: 'hidden',
    background: 'var(--ff-grey-100)'
  },
  cover: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block'
  },
  info: {
    padding: '8px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px'
  },
  title: {
    fontSize: '13px',
    fontWeight: '700',
    color: 'var(--ff-text)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  count: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)'
  },
  listContainer: {
    display: 'flex',
    flexDirection: 'column',
    padding: '8px 0',
  },
  listRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '8px 16px',
    background: 'var(--ff-surface)',
    border: 'none',
    borderBottom: '1px solid var(--ff-warm)',
    cursor: 'pointer',
    textAlign: 'left' as const,
    width: '100%',
    transition: 'background 0.1s',
  },
  listRowHover: {
    background: 'var(--ff-cream)',
  },
  listThumb: {
    width: '44px',
    height: '44px',
    borderRadius: '6px',
    overflow: 'hidden',
    background: 'var(--ff-grey-100)',
    flexShrink: 0,
  },
  listThumbImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover' as const,
    display: 'block',
  },
  listInfo: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    overflow: 'hidden',
    minWidth: 0,
  },
  listTitle: {
    fontSize: '13px',
    fontWeight: '700',
    color: 'var(--ff-text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  listCount: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
  },
  listChevron: {
    fontSize: '18px',
    color: 'var(--ff-text-muted)',
    flexShrink: 0,
    lineHeight: 1,
  },
}
