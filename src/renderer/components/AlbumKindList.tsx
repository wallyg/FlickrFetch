import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { countOf } from '../../shared/counts'
import { KIND_CHOICE } from '../../shared/albumFitWords'
import { searchFold } from '../../shared/straighten'
import type { AlbumKind, AlbumKindRow } from '../../shared/types'
import { filterInput, selectCompact } from '../ui/kit'
import Icon from '../ui/Icon'

// Settings > Album Checks (part of Health Check). What an album is about decides how May not fit and May be missing judge its photos:
// Date (a trip or event), Place (one area), Subject (a shared tag) or Don't check. The app picks one for every album;
// a choice here replaces the pick for that album only, and Reset goes back to the app's pick as it is now (the pick is worked out again
// from the album every time; only your choices are kept, on this computer). A small icon says where each choice came from (#260).

const PICK: Record<AlbumKind, string> = { date: 'pick date', place: 'pick place', tag: 'pick subject', anything: 'not check it' }
const PAGE = 60

export default function AlbumKindList(): React.JSX.Element {
  const [rows, setRows] = useState<AlbumKindRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [search, setSearch] = useState('')
  const [changedOnly, setChangedOnly] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const [notSaved, setNotSaved] = useState('')

  const load = useCallback(() => {
    setFailed(false)
    void window.flickrAPI.getAlbumKinds().then(setRows).catch(() => setFailed(true))
  }, [])
  useEffect(load, [load])

  const set = async (albumId: string, kind: AlbumKind | 'auto'): Promise<void> => {
    setNotSaved('')
    try { await window.flickrAPI.setAlbumKind({ albumId, kind }) } catch { setNotSaved(albumId) }
    load()
  }

  const changed = useMemo(() => (rows ?? []).filter(r => r.overridden).length, [rows])
  const list = useMemo(() => {
    const q = searchFold(search.trim())
    return (rows ?? []).filter(r => (!changedOnly || r.overridden) && (!q || searchFold(r.title).includes(q)))
  }, [rows, search, changedOnly])
  useEffect(() => { setShown(PAGE) }, [search, changedOnly])

  if (failed) return <div style={styles.muted}>Couldn't load this. <button style={styles.link} onClick={load}>Try again</button></div>
  if (!rows) return <div style={styles.muted}>Loading your albums…</div>
  if (rows.length === 0) return <div style={styles.muted}>No albums yet. Rebuild your library list to read them.</div>

  return (
    <div style={styles.box}>
      <div style={styles.muted}>The app picks how each album is judged. Change one here and only that album changes. {countOf(rows.length, 'album')}, {changed.toLocaleString()} chosen by you.</div>
      <div style={styles.bar}>
        <input style={{ ...filterInput, maxWidth: 260 }} placeholder="Find an album…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Find an album" />
        <label style={styles.check}><input type="checkbox" checked={changedOnly} onChange={e => setChangedOnly(e.target.checked)} /> Only the ones I chose</label>
      </div>
      {list.length === 0 ? <div style={styles.muted}>No album matches your search.</div> : (
        <div>
          {list.slice(0, shown).map(r => (
            <div key={r.albumId} style={styles.row}>
              <div style={{ minWidth: 0 }}>
                <div style={styles.title}>{r.title || '(no title)'} <span style={styles.count}>{r.photos.toLocaleString()} photo{r.photos === 1 ? '' : 's'}</span></div>
                <div style={styles.muted}>
                  {r.overridden ? `You chose this. The app would ${PICK[r.pick]}${r.kind === r.pick ? ' too' : ''}. ` : ''}{r.why}
                </div>
                {notSaved === r.albumId && <div role="alert" style={styles.problem}>Couldn't save that. Try again.</div>}
              </div>
              <div style={styles.choice}>
                <span style={styles.origin} title={r.overridden ? 'You chose this' : "The app's pick"} aria-label={r.overridden ? 'You chose this' : "The app's pick"}><Icon name={r.overridden ? 'person' : 'computer'} size={16} /></span>
                <select style={styles.select} value={r.kind} aria-label={`How ${r.title || 'this album'} is judged`} onChange={e => void set(r.albumId, e.target.value as AlbumKind)}>
                  {(['date', 'place', 'tag', 'anything'] as AlbumKind[]).map(k => <option key={k} value={k}>{KIND_CHOICE[k]}</option>)}
                </select>
                <span style={styles.resetSlot}>{r.overridden && <button style={styles.link} onClick={() => void set(r.albumId, 'auto')}>Reset</button>}</span>
              </div>
            </div>
          ))}
          {list.length > shown && <button style={styles.link} onClick={() => setShown(n => n + PAGE)}>Show more ({(list.length - shown).toLocaleString()} left)</button>}
        </div>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { display: 'flex', flexDirection: 'column', gap: 8 },
  muted: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  problem: { fontSize: 12, color: 'var(--ff-error-ink)' },
  bar: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  check: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ff-text)', cursor: 'pointer' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderTop: '1px solid var(--ff-warm)' },
  title: { fontSize: 13, fontWeight: 700, color: 'var(--ff-text)', overflowWrap: 'anywhere' },
  count: { fontWeight: 400, color: 'var(--ff-text-secondary)' },
  choice: { display: 'flex', alignItems: 'center', gap: 8, flex: 'none' },
  origin: { display: 'inline-flex', color: 'var(--ff-text-secondary)' },
  resetSlot: { width: 40, textAlign: 'right' },
  select: { ...selectCompact, fontSize: 12 },
  link: { background: 'none', border: 'none', padding: 0, fontSize: 12, color: 'var(--ff-blue)', textDecoration: 'underline', cursor: 'pointer' }
}
