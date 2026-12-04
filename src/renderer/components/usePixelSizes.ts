import { useEffect, useRef, useState } from 'react'
import type { PixelSize } from '../../shared/duplicateSizes'
import type { DuplicateGroup } from '../../shared/types'

// Pixel sizes for the groups on screen, a few groups at a time so the first cards fill in while the rest are still being asked

const BATCH = 12

export function usePixelSizes(groups: DuplicateGroup[]): { sizes: Record<string, PixelSize>; asking: boolean } {
  const [sizes, setSizes] = useState<Record<string, PixelSize>>({})
  const [asking, setAsking] = useState(false)
  const have = useRef(sizes)
  have.current = sizes
  useEffect(() => {
    const wanted = groups.flatMap(g => g.photos.map(p => p.photoId)).filter(id => !have.current[id])
    if (!wanted.length) { setAsking(false); return }
    let dead = false
    setAsking(true)
    void (async () => {
      for (let i = 0; i < wanted.length && !dead; i += BATCH) {
        try {
          const got = await window.flickrAPI.getPixelSizes(wanted.slice(i, i + BATCH))
          if (!dead) setSizes(prev => ({ ...prev, ...got }))
        } catch { break }
      }
      if (!dead) setAsking(false)
    })()
    return () => { dead = true }
  }, [groups])
  return { sizes, asking }
}
