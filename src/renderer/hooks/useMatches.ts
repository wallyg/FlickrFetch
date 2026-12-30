import { useEffect, useState } from 'react'
import { useLibraryUpdate } from '../ui/libraryUpdate'
import type { MatchCount, PhotoSearchParams, PickFilters } from '../../shared/types'

/** How many photos the search and filters find in the library list, for the number on Select all (#622). Null while it's being counted, or while off. */
export function useMatches(on: boolean, search: PhotoSearchParams, filters: PickFilters, sort: string): MatchCount | null {
  const [found, setFound] = useState<{ key: string; r: MatchCount } | null>(null)
  const lib = useLibraryUpdate(), done = lib.state === 'done'   // counted again once the library has updated
  const [records, setRecords] = useState(0)
  useEffect(() => window.flickrAPI.onRecordsChanged(() => setRecords(n => n + 1)), [])
  const key = JSON.stringify([search, filters])
  useEffect(() => {
    if (!on) return
    let live = true
    void window.flickrAPI.countMatches(search, filters, sort).then(r => { if (live) setFound({ key, r }) }).catch(() => { if (live) setFound({ key, r: { ok: false, no: 'off' } }) })
    return () => { live = false }
  }, [on, key, sort, done, filters.downloaded === 'all' ? 0 : records])
  return on && found?.key === key ? found.r : null
}
