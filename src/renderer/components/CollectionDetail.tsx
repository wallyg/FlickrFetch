import { chipLabel, quietBtn } from '../ui/kit'
import React, { useMemo, useRef, useState } from 'react'
import type { FlickrCollection, FlickrSet } from '../../shared/types'
import { GridIcon, ListIcon, NameSearch, loadAlbumViewMode, saveAlbumViewMode, type AlbumViewMode, type GridSize, sharedStyles } from './PhotoGridShared'
import BackToTop from '../ui/BackToTop'
import EmptyState from './EmptyState'
import AlbumSortSelect, { useAlbumSort } from './AlbumSortSelect'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { countOf } from '../../shared/counts'
import { albumItems, canSort, matchNames, sortAlbums, ALBUM_SORTS, type NameSearchOp } from '../../shared/albumOrder'

interface CollectionDetailProps {
  collection: FlickrCollection
  onCollectionSelect: (collection: FlickrCollection) => void
  onSetSelect: (set: FlickrSet) => void
  active?: boolean   // this screen is showing (Cmd+F then goes to its search box)
}

export default function CollectionDetail({ collection, onCollectionSelect, onSetSelect, active = true }: CollectionDetailProps): React.JSX.Element {
  const hasSubCollections = collection.collections.length > 0
  const hasSets = collection.sets.length > 0
  const [viewMode, setViewMode] = useState<AlbumViewMode>(loadAlbumViewMode)

  const setAndSaveViewMode = (mode: AlbumViewMode): void => {
    setViewMode(mode)
    saveAlbumViewMode(mode)
  }

  // The same search, count and Sort as on Albums (#822). The search looks at this collection's own albums.
  const [query, setQuery] = useState('')
  const [op, setOp] = useState<NameSearchOp>('contains')
  const [sort, setSort] = useAlbumSort()
  const searchRef = useRef<HTMLInputElement | null>(null)
  const many = collection.sets.length > 1
  useFindShortcut(active && many, searchRef)
  // An order that needs the counts or dates falls back to Flickr's when they didn't load with the collections
  const order = canSort(collection.sets, ALBUM_SORTS.find(s => s.id === sort)?.needs) ? sort : 'flickr'
  const shown = useMemo(() => sortAlbums(matchNames(collection.sets, query, op), order), [collection.sets, query, op, order])

  if (!hasSubCollections && !hasSets) {
    return <div style={styles.center}><EmptyState title="This collection is empty" body="Albums added to it on Flickr will show up here." /></div>
  }

  return (
    <div style={styles.scroll}>
      {hasSubCollections && (
        <section>
          {hasSets && <p style={styles.sectionLabel}>Sub-collections</p>}
          <div style={styles.grid}>
            {collection.collections.map((sub) => (
              <SubCollectionCard key={sub.id} collection={sub} onClick={() => onCollectionSelect(sub)} />
            ))}
          </div>
        </section>
      )}

      {hasSets && (
        <section>
          <div style={styles.albumsHeader}>
            {hasSubCollections && <p style={{ ...styles.sectionLabel, margin: 0 }}>Albums</p>}
            {many && <NameSearch value={query} onChange={setQuery} op={op} onOp={setOp} placeholder="Search albums…" label="Search albums in this collection" inputRef={searchRef} />}
            <div style={styles.tools}>
            <span style={styles.count} role="status">{query.trim() ? `${shown.length.toLocaleString()} of ${countOf(collection.sets.length, 'album')}` : countOf(collection.sets.length, 'album')}</span>
            <div style={styles.sizerGroup}>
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
            <AlbumSortSelect sort={order} onSort={setSort} albums={collection.sets} />
            </div>
          </div>
          {shown.length === 0 ? (
            <EmptyState title={`No albums match "${query.trim()}"`} body="Only the albums in this collection are searched."><button style={quietBtn} onClick={() => setQuery('')}>Clear search</button></EmptyState>
          ) : viewMode === 'list' ? (
            <div style={styles.albumList}>
              {shown.map((set) => (
                <AlbumRow key={set.id} set={set} onClick={() => onSetSelect(set)} />
              ))}
            </div>
          ) : (
            <div style={{ ...styles.albumGrid, gridTemplateColumns: viewMode === 'small' ? 'repeat(auto-fill, minmax(130px, 1fr))' : viewMode === 'large' ? 'repeat(auto-fill, minmax(240px, 1fr))' : 'repeat(auto-fill, minmax(180px, 1fr))' }}>
              {shown.map((set) => (
                <AlbumGridCard key={set.id} set={set} gridSize={viewMode as GridSize} onClick={() => onSetSelect(set)} />
              ))}
            </div>
          )}
        </section>
      )}
      <BackToTop />
    </div>
  )
}

function SubCollectionCard({ collection, onClick }: { collection: FlickrCollection; onClick: () => void }): React.JSX.Element {
  const albumCount = collection.sets.length
  const subCount = collection.collections.length
  const hasCover = collection.coverUrls && collection.coverUrls.length > 0
  return (
    <button style={styles.card} onClick={onClick}>
      <div style={styles.iconArea}>
        {hasCover ? (
          <div style={styles.collage}>
            {[0, 1, 2, 3].map(i => collection.coverUrls[i % collection.coverUrls.length]).map((url, i) => (
              <img key={i} src={url} alt="" style={styles.collageCell} />
            ))}
          </div>
        ) : (
          <StackIcon />
        )}
      </div>
      <div style={styles.cardInfo}>
        <span style={styles.cardTitle}>{collection.title}</span>
        <div style={styles.chips}>
          {albumCount > 0 && <span style={styles.chip}>{albumCount} album{albumCount !== 1 ? 's' : ''}</span>}
          {subCount > 0 && <span style={styles.chip}>{subCount} sub-collection{subCount !== 1 ? 's' : ''}</span>}
        </div>
      </div>
    </button>
  )
}

function StackIcon(): React.JSX.Element {
  return (
    <svg width="54" height="44" viewBox="0 0 54 44" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="14" y="14" width="38" height="28" rx="5" fill="var(--ff-text-muted)" stroke="var(--ff-shadow-soft)" strokeWidth="1.5"/>
      <rect x="8"  y="8"  width="38" height="28" rx="5" fill="var(--ff-text-muted)" stroke="var(--ff-shadow-soft)" strokeWidth="1.5"/>
      <rect x="2"  y="2"  width="38" height="28" rx="5" fill="var(--ff-white)" stroke="var(--ff-shadow-soft)" strokeWidth="1.5"/>
    </svg>
  )
}

function AlbumGridCard({ set, gridSize, onClick }: { set: FlickrSet; gridSize: GridSize; onClick: () => void }): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  const height = gridSize === 'small' ? '130px' : gridSize === 'large' ? '240px' : '180px'
  return (
    <button
      style={{ ...styles.albumCard, ...(hovered ? styles.albumCardHover : {}) }}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div style={{ ...styles.albumCardIcon, height }}>
        {set.coverPhotoUrl
          ? <img src={set.coverPhotoUrl} alt="" style={styles.albumCardCover} />
          : <StackIcon />
        }
      </div>
      <div style={styles.albumCardInfo}>
        <span style={styles.albumCardTitle}>{set.title}</span>
        {set.photoCount !== undefined && <span style={styles.count}>{albumItems(set)}</span>}
      </div>
    </button>
  )
}

function AlbumRow({ set, onClick }: { set: FlickrSet; onClick: () => void }): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  return (
    <button
      style={{ ...styles.albumRow, ...(hovered ? styles.albumRowHover : {}) }}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div style={styles.albumThumb}>
        {set.coverPhotoUrl
          ? <img src={set.coverPhotoUrl} alt="" style={styles.albumThumbImg} />
          : <svg width="18" height="18" viewBox="0 0 18 18" fill="none"><rect x="1" y="3" width="14" height="12" rx="2" fill="var(--ff-line-strong)" /><rect x="3" y="1" width="14" height="12" rx="2" fill="var(--ff-border)" stroke="var(--ff-text-muted)" strokeWidth="0.75" /></svg>
        }
      </div>
      <span style={styles.albumRowTitle}>{set.title}</span>
      {set.photoCount !== undefined && <span style={styles.count}>{albumItems(set)}</span>}
      <span style={styles.albumRowChevron}>›</span>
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
  scroll: {
    height: '100%',
    overflowY: 'auto',
    padding: '24px',
    boxSizing: 'border-box'
  },
  sectionLabel: {
    fontSize: '11px',
    fontWeight: '700',
    color: 'var(--ff-text-secondary)',
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
    margin: '0 0 12px 0'
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
    gap: '16px',
    marginBottom: '32px'
  },
  card: {
    display: 'block',
    width: '100%',
    background: 'var(--ff-surface)',
    border: '1px solid var(--ff-border)',
    borderRadius: '12px',
    overflow: 'hidden',
    cursor: 'pointer',
    textAlign: 'left',
    padding: 0
  },
  iconArea: {
    width: '100%',
    aspectRatio: '1',
    background: 'var(--ff-grey-100)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative'
  },
  collage: {
    position: 'absolute',
    inset: 0,
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gridTemplateRows: '1fr 1fr',
  },
  collageCell: {
    width: '100%',
    height: '100%',
    objectFit: 'cover' as const,
    display: 'block'
  },
  cardInfo: {
    padding: '8px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px'
  },
  cardTitle: {
    fontSize: '13px',
    fontWeight: '700',
    color: 'var(--ff-text)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  chips: {
    display: 'flex',
    gap: '4px',
    flexWrap: 'wrap' as const
  },
  chip: { ...chipLabel },
  tools: { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: '8px', marginLeft: 'auto', maxWidth: '100%' },
  count: { fontSize: '12px', color: 'var(--ff-text-secondary)' },
  albumsHeader: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '12px',
  },
  sizerGroup: {
    display: 'flex',
    gap: '2px',
  },
  densityBtn: {
    background: 'none',
    border: 'none',
    padding: '4px 4px',
    cursor: 'pointer',
    borderRadius: '6px',
    display: 'flex',
    alignItems: 'center',
    color: 'var(--ff-text-secondary)',
  },
  albumGrid: {
    display: 'grid',
    gap: '12px',
  },
  albumCard: {
    display: 'block',
    width: '100%',
    background: 'var(--ff-surface)',
    border: '1px solid var(--ff-border)',
    borderRadius: '8px',
    overflow: 'hidden',
    cursor: 'pointer',
    textAlign: 'left' as const,
    padding: 0,
  },
  albumCardHover: {
    background: 'var(--ff-cream)',
  },
  albumCardIcon: {
    width: '100%',
    background: 'var(--ff-grey-100)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumCardCover: {
    width: '100%',
    height: '100%',
    objectFit: 'cover' as const,
    display: 'block',
  },
  albumCardInfo: {
    padding: '8px 8px',
  },
  albumCardTitle: {
    fontSize: '12px',
    fontWeight: '700' as const,
    color: 'var(--ff-text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
    display: 'block',
  },
  albumList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px'
  },
  albumRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '8px 12px',
    background: 'var(--ff-surface)',
    border: '1px solid var(--ff-border)',
    borderRadius: '8px',
    cursor: 'pointer',
    textAlign: 'left',
    width: '100%',
    transition: 'background 0.1s'
  },
  albumRowHover: {
    background: 'var(--ff-cream)'
  },
  albumThumb: {
    width: '44px',
    height: '44px',
    borderRadius: '6px',
    overflow: 'hidden',
    background: 'var(--ff-grey-100)',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumThumbImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover' as const,
    display: 'block',
  },
  albumRowTitle: {
    flex: 1,
    fontSize: '13px',
    color: 'var(--ff-text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  albumRowChevron: {
    fontSize: '16px',
    color: 'var(--ff-text-muted)',
    flexShrink: 0
  }
}
