import { chipLabel, smallBtn } from '../ui/kit'
import React, { useState, useEffect, useMemo, useRef } from 'react'
import Icon from '../ui/Icon'
import { useFindShortcut } from '../hooks/useFindShortcut'
import type { FlickrCollection } from '../../shared/types'
import BackToTop from '../ui/BackToTop'

type SearchOperator = 'contains' | 'starts' | 'ends' | 'exact'

interface CollectionListProps {
  onCollectionSelect: (collection: FlickrCollection) => void
  active?: boolean   // this tab is showing (Cmd+F then jumps to the search box)
}

export default function CollectionList({ onCollectionSelect, active = true }: CollectionListProps): React.JSX.Element {
  const searchRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(active, searchRef)
  const [collections, setCollections] = useState<FlickrCollection[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOperator, setSearchOperator] = useState<SearchOperator>('contains')

  // Refresh (#480): the list loads once, so collections made or changed on Flickr since need a way in without restarting. The list stays on
  // screen while the new one loads; a failed refresh keeps it and says so.
  const [reloadKey, setReloadKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  useEffect(() => {
    if (reloadKey > 0) { setRefreshing(true); setRefreshNote(null) }
    window.flickrAPI.getCollectionTree()
      .then(c => { setCollections(c); setError(null) })
      .catch((err: unknown) => {
        if (reloadKey > 0 && !error) setRefreshNote('Couldn\u2019t refresh the collection list. Check your connection and try again.')
        else setError(err instanceof Error ? err.message : 'Couldn\'t load collections.')
      })
      .finally(() => { setLoading(false); setRefreshing(false) })
  }, [reloadKey])
  const refreshBtn = (
    <button
      style={{ ...smallBtn, display: 'inline-flex', alignItems: 'center', gap: 6 }}
      disabled={refreshing}
      title="Load the collection list again from Flickr, to show collections added or changed there since FlickrFetch opened"
      onClick={() => setReloadKey(k => k + 1)}
    >
      <Icon name="refresh" /> {refreshing ? 'Refreshing…' : 'Refresh'}
    </button>
  )

  const filteredCollections = useMemo(() => {
    if (!searchQuery.trim()) return collections
    const q = searchQuery.trim().toLowerCase()
    return collections.filter(col => {
      const t = col.title.toLowerCase()
      if (searchOperator === 'starts') return t.startsWith(q)
      if (searchOperator === 'ends') return t.endsWith(q)
      if (searchOperator === 'exact') return t === q
      return t.includes(q)
    })
  }, [collections, searchQuery, searchOperator])

  if (loading) {
    return <div style={styles.center}><p style={styles.message}>Loading collections…</p></div>
  }

  if (error) {
    return <div style={{ ...styles.center, flexDirection: 'column', gap: 8 }}><p style={styles.message}>{error}</p>{refreshBtn}</div>
  }

  if (collections.length === 0) {
    return <div style={{ ...styles.center, flexDirection: 'column', gap: 8 }}><p style={styles.message}>You have no collections on Flickr yet.</p>{refreshBtn}{refreshNote && <p role="alert" style={{ ...styles.message, color: 'var(--ff-error-ink)' }}>{refreshNote}</p>}</div>
  }

  return (
    <div style={styles.wrap}>
      <div style={styles.toolbar}>
        <div className="ff-search" style={styles.searchGroup}>
          <select
            style={styles.operatorSelect}
            value={searchOperator}
            onChange={e => setSearchOperator(e.target.value as SearchOperator)}
          >
            <option value="contains">Contains</option>
            <option value="starts">Starts with</option>
            <option value="ends">Ends with</option>
            <option value="exact">Exact</option>
          </select>
          <input
            ref={searchRef}
            style={styles.searchInput}
            type="text"
            placeholder="Search collections…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button style={styles.clearBtn} onClick={() => setSearchQuery('')}><Icon name="close" /></button>
          )}
        </div>
        <span style={styles.countLabel}>
          {searchQuery
            ? `${filteredCollections.length} of ${collections.length} collection${collections.length !== 1 ? 's' : ''}`
            : `${collections.length} collection${collections.length !== 1 ? 's' : ''}`}
        </span>
        {refreshNote && <span role="alert" style={{ ...styles.countLabel, color: 'var(--ff-error-ink)' }}>{refreshNote}</span>}
        {/* Refresh at the far right, in the same spot as on Photostream and Albums (#480) */}
        {refreshBtn}
      </div>

      <div style={styles.scroll}>
        {filteredCollections.length === 0 && searchQuery ? (
          <div style={styles.center}>
            <p style={styles.message}>No collections match "{searchQuery}".</p>
          </div>
        ) : (
          <div style={styles.grid}>
            {filteredCollections.map((col) => (
              <CollectionCard key={col.id} collection={col} onClick={() => onCollectionSelect(col)} />
            ))}
          </div>
        )}
        <BackToTop />
      </div>
    </div>
  )
}

function CollectionCard({ collection, onClick }: { collection: FlickrCollection; onClick: () => void }): React.JSX.Element {
  const albumCount = collection.sets.length
  const subCount = collection.collections.length
  return (
    <button style={styles.card} onClick={onClick}>
      <div style={styles.iconArea}>
        {collection.coverUrls.length > 0
          ? <CollageThumbnail urls={collection.coverUrls} />
          : <StackIcon />}
      </div>
      <div style={styles.info}>
        <span style={styles.title}>{collection.title}</span>
        <div style={styles.chips}>
          {albumCount > 0 && <span style={styles.chip}>{albumCount} album{albumCount !== 1 ? 's' : ''}</span>}
          {subCount > 0 && <span style={styles.chip}>{subCount} sub-collection{subCount !== 1 ? 's' : ''}</span>}
        </div>
      </div>
    </button>
  )
}

function CollageThumbnail({ urls }: { urls: string[] }): React.JSX.Element {
  const filled = [0, 1, 2, 3].map(i => urls[i % urls.length])
  return (
    <div style={styles.collage}>
      {filled.map((url, i) => (
        <img key={i} src={url} alt="" style={styles.collageCell} />
      ))}
    </div>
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

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflow: 'hidden'
  },
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 24px',
    borderBottom: '1px solid var(--ff-border)',
    flexShrink: 0
  },
  searchGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flex: 1
  },
  operatorSelect: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
    background: 'var(--ff-warm)',
    border: '1px solid var(--ff-line-strong)',
    borderRadius: '6px',
    padding: '4px 8px',
    cursor: 'pointer',
    flexShrink: 0
  },
  searchInput: {
    flex: 1,
    fontSize: '13px',
    padding: '4px 8px',
    border: '1px solid var(--ff-line-strong)',
    borderRadius: '6px',
    background: 'var(--ff-surface)',
    color: 'var(--ff-text)',
    outline: 'none'
  },
  clearBtn: {
    fontSize: '11px',
    color: 'var(--ff-text-secondary)',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    padding: '4px 6px',
    flexShrink: 0
  },
  countLabel: {
    fontSize: '12px',
    color: 'var(--ff-text-secondary)',
    whiteSpace: 'nowrap' as const,
    flexShrink: 0
  },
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
    flex: 1,
    overflowY: 'auto'
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
    gap: '16px',
    padding: '24px',
    boxSizing: 'border-box' as const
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
  info: {
    padding: '8px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px'
  },
  title: {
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
  chip: { ...chipLabel }
}
