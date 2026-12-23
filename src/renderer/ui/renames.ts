import { useEffect, useState } from 'react'
import type { RenameOffer } from '../../shared/types'

/** Whether this tag can be changed on Flickr. Asked only when `on`, and again whenever `again` changes. */
export function useRenameOffer(tag: string, on: boolean, again: unknown = 0): RenameOffer | null {
  const [offer, setOffer] = useState<RenameOffer | null>(null)
  useEffect(() => {
    if (!on) { setOffer(null); return }
    let alive = true
    void window.flickrAPI.getRenameOffer(tag).then(o => { if (alive) setOffer(o) }).catch(() => { if (alive) setOffer(null) })
    return () => { alive = false }
  }, [tag, on, again])
  return offer
}
