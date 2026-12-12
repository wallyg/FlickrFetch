import { useEffect, useState } from 'react'
import type { FlickrPhoto } from '../../shared/types'

/** full = the full-quality file is saved; part = a smaller copy (Flickr held back the original) or a video saved without its original (#471) */
export type DownloadMark = 'full' | 'part'

/** Which of these photos have been downloaded, and whether in full (#471). Looks again whenever the download records change, so a clear, a
 *  reset or a finished download shows at once instead of after reopening the album (#474). Every grid that shows downloaded marks uses this. */
export function useDownloadMarks(photos: readonly FlickrPhoto[]): Record<string, DownloadMark> {
  const [version, setVersion] = useState(0)
  const [marks, setMarks] = useState<Record<string, DownloadMark>>({})
  useEffect(() => window.flickrAPI.onRecordsChanged(() => setVersion(v => v + 1)), [])
  useEffect(() => {
    if (photos.length === 0) { setMarks({}); return }
    let live = true
    window.flickrAPI.getPhotoRecordsBatch(photos.map(p => p.id))
      .then(records => {
        if (!live) return
        const next: Record<string, DownloadMark> = {}
        for (const [id, rec] of Object.entries(records)) next[id] = rec.sizeLimited ? 'part' : 'full'
        setMarks(next)
      })
      .catch(() => {})
    return () => { live = false }
  }, [photos, version])
  return marks
}
