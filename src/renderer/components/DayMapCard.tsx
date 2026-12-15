import React, { useEffect, useRef, useState } from 'react'
import type { MapFilter, MapSpot } from '../../shared/types'
import { boundsOf, clusterSpots, fitView, worldCopies, worldPixel } from '../../shared/mapGeo'
import { loadOutline } from '../ui/mapOutline'
import { mapColours } from '../ui/mapColours'
import { asButton } from '../ui/a11y'

// A still picture of where some photos were taken, drawn the way the Map draws: the country outlines in the Map's colors, with its dots and
// numbered circles (#305). It has no drag, scroll or zoom, so scrolling the page over it never gets caught by a map. The whole picture is one
// button that opens the Map on the same photos. It stops zooming in at about country level, so a day spent in one town still shows where it is.

const CARD_MAX_ZOOM = 5
const radius = (count: number): number => (count <= 1 ? 5 : 10 + 4 * Math.log10(count))

export default function DayMapCard({ filter, label, onOpen, height = 150 }: { filter: MapFilter; label: string; onOpen?: () => void; height?: number }): React.JSX.Element {   // no onOpen: a picture only (someone else's photos, which the Map doesn't show, #415)
  const wrap = useRef<HTMLDivElement | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const [width, setWidth] = useState(440)
  const [outline, setOutline] = useState<Float32Array[]>([])
  const [spots, setSpots] = useState<MapSpot[] | null>(null)
  const key = JSON.stringify(filter)

  useEffect(() => { void loadOutline().then(setOutline) }, [])
  useEffect(() => {
    let live = true
    setSpots(null)   // the outline shows straight away; the dots are added when they arrive
    window.flickrAPI.getMapSpots(filter).then(r => { if (live) setSpots(r.spots) }).catch(() => { if (live) setSpots([]) })
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => { if (el.clientWidth > 0) setWidth(el.clientWidth) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const c = canvas.current
    const g = c?.getContext('2d')
    if (!c || !g) return
    const dpr = window.devicePixelRatio || 1
    c.width = Math.round(width * dpr); c.height = Math.round(height * dpr)
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const col = mapColours()
    const b = spots && spots.length ? boundsOf(spots) : null
    const view = b ? fitView(b, width, height, CARD_MAX_ZOOM, 0, 24) : { centre: { lat: 25, lon: 0 }, zoom: Math.max(0, Math.log2(width / 256)) }
    const mid = worldPixel(view.centre.lat, view.centre.lon, view.zoom)
    const corner = { x: mid.x - width / 2, y: mid.y - height / 2 }
    const world = 256 * 2 ** view.zoom
    g.fillStyle = col.water; g.fillRect(0, 0, width, height)
    g.fillStyle = col.land; g.strokeStyle = col.edge; g.lineWidth = 0.8
    const copies = worldCopies(corner.x, width, world)
    for (const k of copies) {
      for (const ring of outline) {
        g.beginPath()
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i] * world - corner.x + k * world, y = ring[i + 1] * world - corner.y
          if (i === 0) g.moveTo(x, y); else g.lineTo(x, y)
        }
        g.closePath(); g.fill(); g.stroke()
      }
    }
    g.font = '600 11px Lato, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
    for (const cl of clusterSpots(spots ?? [], view.zoom, 40)) {
      for (const k of copies) {
        const x = cl.x - corner.x + k * world, y = cl.y - corner.y
        if (x < -20 || x > width + 20 || y < -20 || y > height + 20) continue
        g.beginPath(); g.arc(x, y, radius(cl.n), 0, Math.PI * 2)
        g.fillStyle = cl.n === 1 ? col.navy : col.blue; g.globalAlpha = cl.n === 1 ? 1 : 0.88; g.fill(); g.globalAlpha = 1
        g.lineWidth = 1.5; g.strokeStyle = col.white; g.stroke()
        if (cl.n > 1) { g.fillStyle = col.white; g.fillText(cl.n > 999 ? `${Math.round(cl.n / 100) / 10}k` : String(cl.n), x, y + 0.5) }
      }
    }
  }, [width, height, outline, spots])

  return (
    <div ref={wrap} style={onOpen ? styles.wrap : { ...styles.wrap, cursor: 'default' }} {...(onOpen ? asButton(onOpen) : { role: 'img' })} aria-label={label} title={onOpen ? 'Open on the Map' : undefined}>
      <canvas ref={canvas} style={{ width: '100%', height, display: 'block', border: '1px solid var(--ff-border)', borderRadius: 6, boxSizing: 'border-box' }} aria-hidden="true" />
      {onOpen && <span style={styles.open} aria-hidden="true">Open on the Map ›</span>}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { position: 'relative', borderRadius: 6, overflow: 'hidden', cursor: 'pointer' },
  open: { position: 'absolute', right: 6, bottom: 6, background: 'color-mix(in srgb, var(--ff-surface) 92%, transparent)', border: '1px solid var(--ff-border)', borderRadius: 6, padding: '2px 8px', fontSize: 12, color: 'var(--ff-blue)', fontWeight: 700 }
}
