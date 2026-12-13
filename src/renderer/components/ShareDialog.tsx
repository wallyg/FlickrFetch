import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import CloseButton from '../ui/CloseButton'
import { polaroidLayout, captionPlan, type TextKind } from '../ui/polaroid'
import { defaultCount, planPicks, SHUFFLE_MAX, type ShuffleMode } from '../ui/shuffle'
import { canShuffleKeeping, growTo, publicSwap, replaceChoices, shrinkTo, shuffleKeeping } from '../ui/collagePicks'
import { arrangementOff, cellsFor, cellsFit, maxPhotos, cropSource, panCrop, zoomCrop, hitTest, MAX_ZOOM, MIN_SIDE, type Layout, type Rect, type Crop } from '../ui/collage'
import { dayLinkText, type DayLinkYear } from '../../shared/dayLinks'
import Icon from '../ui/Icon'
import Dialog from '../ui/Dialog'
import type { DayPhoto } from '../../shared/types'
import logoImg from '../assets/logo-tray.png'
import { itemsLabel } from '../../shared/counts'
import { takenLine } from '../../shared/textEdit'
import { MONTHS } from './DateViewParts'
import { quietBtn, pillBtn, selectedOn, primaryBtn, selectCompact, chip as kitChip } from '../ui/kit'
import { mapColours } from '../ui/mapColours'

// Collage and card maker for On This Day: pick how many photos, a layout and a frame, then save or copy the
// picture. Drawn on a canvas here; nothing is uploaded anywhere. The frame colors come from the photos.

type Frame = 'polaroid' | 'matched' | 'paper' | 'gallery' | 'film' | 'brand'
type RGB = [number, number, number]

// In pairs that go together: Grid and Mosaic, Feature and Banner, Row and Column; the one built on the years last
const LAYOUTS: { key: Layout; label: string; tip: string; short: string }[] = [
  { key: 'grid', label: 'Grid', tip: 'Equal photos in neat rows', short: 'Equal, in rows' }, { key: 'mosaic', label: 'Mosaic', tip: 'Tiles of different sizes, no gaps', short: 'Mixed sizes' },
  { key: 'feature', label: 'Feature', tip: 'One big photo, the rest smaller beside it', short: 'One big, rest beside' }, { key: 'banner', label: 'Banner', tip: 'One wide photo on top, the rest in a row below', short: 'One wide on top' },
  { key: 'row', label: 'Row', tip: 'All the photos side by side', short: 'Side by side' }, { key: 'column', label: 'Column', tip: 'All the photos stacked, one under the next', short: 'Stacked' },
  { key: 'ladder', label: 'By year', tip: 'Grouped under a heading for each year, oldest first', short: 'A heading per year' }
]
const FRAMES: { key: Frame; label: string; tip: string }[] = [
  { key: 'polaroid', label: 'Polaroid', tip: 'White instant-photo cards on a background tinted from your photos' },
  { key: 'matched', label: 'Tinted', tip: 'Page and year tabs in a color made from your photos' },
  { key: 'paper', label: 'Paper', tip: 'A warm cream page with brown accents' }, { key: 'gallery', label: 'Gallery', tip: 'Near-black with thin outlines and gold accents' }, { key: 'film', label: 'Film', tip: 'Black with film sprocket holes and orange text' },
  { key: 'brand', label: 'FlickrFetch', tip: 'A cream page with a soft FlickrFetch wave behind the heading and along the bottom' }   // #464: never the default
]

const W = 1080
const REPLACE_PAGE = 60   // photos the Replace box shows at a time
const PAD = 56, HEADER_H = 282, BOTTOM = 40   // the picture's top margin, the header's height and the bottom margin
const FOOTER_H = 76                          // the footer line: your Flickr address, and "Made with FlickrFetch"

// Saved shapes (at standard size). 'auto' keeps the collage's own height; the others give the photos exactly the room
// between the header and the footer, and the layout adapts to it.
type Shape = 'auto' | 'square' | 'portrait' | 'story' | 'wide'
const SHAPES: { key: Shape; label: string; name: string; tip: string; w: number; h: number }[] = [
  { key: 'auto', label: 'Auto', name: '', tip: 'The height adjusts to fit the photos', w: 0, h: 0 }, { key: 'square', label: '1:1', name: 'Square', tip: 'Square', w: 1080, h: 1080 }, { key: 'portrait', label: '4:5', name: 'Portrait', tip: 'Portrait', w: 1080, h: 1350 },
  { key: 'story', label: '9:16', name: 'Story', tip: 'Story: a phone screen', w: 1080, h: 1920 }, { key: 'wide', label: '16:9', name: 'Wide', tip: 'Wide: a TV or computer screen', w: 1920, h: 1080 }
]
type Resolution = 'standard' | 'large'   // 1080 pixels wide, or twice that

// How strongly Tinted colors the page (#466): a clear color made from the photos' hue, never a near-white. Medium unless you choose.
type Tint = 'light' | 'medium' | 'strong'
const TINTS: { key: Tint; label: string; s: number; v: number }[] = [{ key: 'light', label: 'Light', s: 0.16, v: 0.97 }, { key: 'medium', label: 'Medium', s: 0.28, v: 0.95 }, { key: 'strong', label: 'Strong', s: 0.42, v: 0.92 }]

// The window opens with the style, layout, shape, size and tint used last (#465), kept on this Mac. Where the photos come from, how many,
// Public photos only and the photos themselves are not remembered. Anything unknown (a style that no longer exists) falls back to the default.
const LOOK_KEY = 'ff-collage-look'
type SavedLook = { frame: Frame; layout: Layout; shape: Shape; resolution: Resolution; tint: Tint }
const LOOK_DEFAULTS: SavedLook = { frame: 'polaroid', layout: 'feature', shape: 'auto', resolution: 'standard', tint: 'medium' }
function savedLook(): SavedLook {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? '{}') as Partial<Record<keyof SavedLook, unknown>>
    return {
      frame: FRAMES.find(f => f.key === v.frame)?.key ?? LOOK_DEFAULTS.frame,
      layout: LAYOUTS.find(l => l.key === v.layout)?.key ?? LOOK_DEFAULTS.layout,
      shape: SHAPES.find(sh => sh.key === v.shape)?.key ?? LOOK_DEFAULTS.shape,
      resolution: v.resolution === 'large' ? 'large' : 'standard',
      tint: TINTS.find(t => t.key === v.tint)?.key ?? LOOK_DEFAULTS.tint
    }
  } catch { return LOOK_DEFAULTS }
}

// ── small helpers ────────────────────────────────────────────────────────────

type LookPalette = { mat: RGB; text: RGB; accent: RGB; tint: RGB; tintText: RGB; tintTab: RGB }
// The colors of each look: Polaroid and Tinted take theirs from the photos, the others are fixed. Used to draw the picture and the small previews.
function lookTheme(frame: Frame, palette: LookPalette, brand: ReturnType<typeof mapColours>): { bg: string; fg: string; rule: string; tab: string; tabText: string; dark: boolean } {
  return {
    polaroid: { bg: css(palette.mat), fg: css(palette.text), rule: css(palette.accent), tab: css(palette.accent), tabText: brand.white, dark: false },
    matched: { bg: css(palette.tint), fg: css(palette.tintText), rule: css(palette.tintTab), tab: css(palette.tintTab), tabText: brand.white, dark: false },
    paper: { bg: '#faf6ee', fg: '#3b3a36', rule: '#8a7a5c', tab: '#8a7a5c', tabText: brand.white, dark: false },
    gallery: { bg: '#17181b', fg: '#e8e8ea', rule: '#e0b84a', tab: '#e0b84a', tabText: '#1a1a1a', dark: true },
    film: { bg: '#111111', fg: '#f2a65a', rule: '#f2a65a', tab: '#f2a65a', tabText: '#111111', dark: true },
    brand: { bg: brand.cream, fg: brand.navy, rule: brand.blue, tab: brand.blue, tabText: brand.white, dark: false }
  }[frame]
}

const B58 = '123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ'
// Flickr's short address for a photo: flic.kr/p/ plus the photo id written in base 58
function shortLink(photoId: string): string {
  let n = BigInt(photoId)
  let out = ''
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n }
  return `flic.kr/p/${out}`
}

const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map(i => Math.round(a[i] * (1 - t) + b[i] * t)) as RGB
const css = (c: RGB): string => `rgb(${c[0]}, ${c[1]}, ${c[2]})`

function toHsv([r, g, b]: RGB): [number, number, number] {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn
  let h = 0
  if (d > 0) {
    if (mx === r / 255) h = ((g - b) / 255 / d) % 6
    else if (mx === g / 255) h = (b - r) / 255 / d + 2
    else h = (r - g) / 255 / d + 4
    h *= 60; if (h < 0) h += 360
  }
  return [h, mx === 0 ? 0 : d / mx, mx]
}
function fromHsv(h: number, s: number, v: number): RGB {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

function averageColor(img: HTMLImageElement): RGB {
  const c = document.createElement('canvas'); c.width = 16; c.height = 16
  const ctx = c.getContext('2d')
  if (!ctx) return [128, 128, 128]
  ctx.drawImage(img, 0, 0, 16, 16)
  const d = ctx.getImageData(0, 0, 16, 16).data
  let r = 0, g = 0, b = 0, n = 0
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++ }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = src })
}

// The pictures in the local list are the small 150-pixel squares; ask for a bigger size and fall back
async function fetchBig(thumbUrl: string): Promise<HTMLImageElement | null> {
  for (const suffix of ['_b', '_c', '_z', '_m', '_q']) {
    const url = thumbUrl.replace(/_[a-z]\.jpg$/, `${suffix}.jpg`)
    const data = await window.flickrAPI.fetchShareImage(url)
    if (data) { const img = await loadImage(data); if (img) return img }
  }
  return null
}

// The photo fills its slot: the middle of it, or the part you moved and zoomed to (#270)
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, r: Rect, crop?: Crop): void {
  const c = cropSource(img.width, img.height, r, crop)
  ctx.drawImage(img, c.sx, c.sy, c.sw, c.sh, r.x, r.y, r.w, r.h)
}

// "5 years ago" for the header of a one-year collage
function yearAgo(year: string): string {
  const ago = new Date().getFullYear() - Number(year)
  return ago <= 0 ? 'this year' : `${ago} year${ago === 1 ? '' : 's'} ago`
}

// The FlickrFetch wave (#464): three soft layers, blue on the left to pink on the right, across the whole width between top and bottom.
// Drawn rather than taken from the wave picture, so it stays sharp at Large size and fits every shape.
// `ghost` draws it faint and fading out at its top and bottom, so it sits behind the heading's words with no hard edge (the top wave);
// without it the wave is full strength and runs to the bottom edge (the footer wave).
const WAVE_LAYERS = [{ base: 0.36, amp: 0.2, freq: 1.1, phase: 0.6, alpha: 0.22 }, { base: 0.52, amp: 0.18, freq: 1.6, phase: 2.4, alpha: 0.3 }, { base: 0.7, amp: 0.14, freq: 1.3, phase: 4.1, alpha: 0.45 }]
const GHOST = 0.4   // how strong the ghosted wave is, compared with the footer's
function drawWaves(ctx: CanvasRenderingContext2D, w: number, top: number, bottom: number, blue: string, pink: string, ghost = false): void {
  const h = bottom - top
  const m = ctx.getTransform().a   // the picture's scale (2 at Large), so the faded copy is as sharp as the rest
  const off = document.createElement('canvas'); off.width = Math.ceil(w * m); off.height = Math.ceil(h * m)
  const c = off.getContext('2d')
  if (!c) return
  c.scale(m, m)
  const grad = c.createLinearGradient(0, 0, w, 0); grad.addColorStop(0, blue); grad.addColorStop(1, pink)
  c.fillStyle = grad
  for (const l of WAVE_LAYERS) {
    c.globalAlpha = l.alpha * (ghost ? GHOST : 1); c.beginPath(); c.moveTo(0, h)
    for (let x = 0; x <= w; x += 6) c.lineTo(x, h * (l.base + l.amp * Math.sin((x / w) * Math.PI * 2 * l.freq + l.phase)))
    c.lineTo(w, h); c.closePath(); c.fill()
  }
  if (ghost) {   // fade out at the top and bottom
    c.globalAlpha = 1; c.globalCompositeOperation = 'destination-in'
    const fade = c.createLinearGradient(0, 0, 0, h)
    fade.addColorStop(0, 'transparent'); fade.addColorStop(0.45, blue); fade.addColorStop(0.7, blue); fade.addColorStop(1, 'transparent')
    c.fillStyle = fade; c.fillRect(0, 0, w, h)
  }
  ctx.drawImage(off, 0, top, w, h)
}

// A small price-tag icon (crisper and more consistent than an emoji)
function drawTagIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void {
  ctx.save(); ctx.translate(x, y); ctx.fillStyle = color; ctx.globalAlpha = 0.85
  const k = size / 20
  ctx.beginPath(); ctx.moveTo(1 * k, 2 * k); ctx.lineTo(10 * k, 2 * k); ctx.lineTo(19 * k, 11 * k); ctx.lineTo(11 * k, 19 * k); ctx.lineTo(2 * k, 10 * k); ctx.closePath()
  ctx.moveTo(8 * k, 7 * k); ctx.arc(6 * k, 7 * k, 2 * k, 0, Math.PI * 2)
  ctx.fill('evenodd')
  ctx.restore()
}

// ── component ────────────────────────────────────────────────────────────────

type Source = 'years' | 'year' | 'ticked' | 'any'   // one photo from each year, one year only, the photos you ticked on the page, or any photos from the day (#308)
interface ShareProps {
  years: { year: string; count: number }[]   // the day's years and how many photos (stills) each has, newest first
  candidates: DayPhoto[]      // every photo of the day that is loaded, for choosing and re-picking
  ticked: DayPhoto[]          // the photos you ticked on the page (stills)
  initialSource: Source
  initialYear?: string
  loadYear: (year: string) => Promise<DayPhoto[]>   // every still of one year
  defaultPublicOnly: boolean
  tag?: string                // set when the page is showing only photos with one tag
  month: number
  day: number
  onClose: () => void
}

export default function ShareDialog({ years, candidates, ticked, initialSource, initialYear, loadYear, defaultPublicOnly, tag, month, day, onClose }: ShareProps): React.JSX.Element {
  const [publicOnly, setPublicOnly] = useState(defaultPublicOnly)
  const [opening] = useState(savedLook)
  const [layout, setLayout] = useState<Layout>(opening.layout)   // your choice; a layout that doesn't fit the photos is shown as the nearest one that does, and kept
  const [frame, setFrame] = useState<Frame>(opening.frame)
  const [shape, setShape] = useState<Shape>(opening.shape)
  const [resolution, setResolution] = useState<Resolution>(opening.resolution)
  const [tint, setTint] = useState<Tint>(opening.tint)
  useEffect(() => { try { localStorage.setItem(LOOK_KEY, JSON.stringify({ frame, layout, shape, resolution, tint })) } catch { /* not remembered, still works */ } }, [frame, layout, shape, resolution, tint])
  const [source, setSource] = useState<Source>(initialSource)
  const [year, setYear] = useState(initialYear ?? years[0]?.year ?? '')
  const [yearPool, setYearPool] = useState<Record<string, DayPhoto[]>>({})   // every still of a year, loaded when that year is chosen
  const [step, setStep] = useState(1)                                      // 1 Style, 2 Layout, 3 Photos
  const [nsid, setNsid] = useState('')
  const [profile, setProfile] = useState('')                            // the name in the picture's footer address (flickr.com/photos/<name>)
  const [hover, setHover] = useState<{ p: DayPhoto; left: number; top: number } | null>(null)   // the enlarged photo shown while you point at a small one
  // The enlarged photo, with its title and when it was taken: shown while you point at a small photo, or move to it with the keyboard (#467)
  const showCard = (e: React.SyntheticEvent<HTMLElement>, p: DayPhoto): void => { const r = e.currentTarget.getBoundingClientRect(); setHover({ p, left: r.right + 12, top: r.top }) }
  const focusCard = (e: React.FocusEvent<HTMLElement>, p: DayPhoto): void => { if (e.currentTarget.matches(':focus-visible')) showCard(e, p) }
  const clock = (p: DayPhoto): string => { const at = takenLine(p.dateTaken).split(' at ')[1]; return at ? `, ${at}` : '' }   // ", 6:42 PM" (none for a made-up midnight)
  const [moreBelow, setMoreBelow] = useState(false)                    // the step scrolls: show a fade at the bottom while there is more
  const scrollRef = useRef<HTMLDivElement>(null)
  const [crops, setCrops] = useState<Record<string, Crop>>({})          // how you moved and zoomed each photo (#270), by photo id
  const [selId, setSelId] = useState<string | null>(null)               // the selected photo: the toolbar shows over it, and it can be moved and zoomed
  const [zoomOpen, setZoomOpen] = useState(false)                       // the toolbar's Zoom row
  const [toolAt, setToolAt] = useState<{ x: number; top: number; bottom: number; w: number } | null>(null)   // where the selected photo sits in the preview, for the toolbar
  const previewRef = useRef<HTMLDivElement>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)             // the small photo another is being dragged over
  const [dragId, setDragId] = useState<string | null>(null)             // the small photo being dragged: it fades while it moves (#467)
  const [panning, setPanning] = useState(false)                         // a photo in the picture is being moved: the hand closes (#467)
  const [picker, setPicker] = useState<{ id: string; candidate: DayPhoto | null; year: string; shown: number; busy?: boolean; error?: string } | null>(null)   // the "replace this photo" box (#143): the year in its menu ('all' for every year), how many photos it shows, and while a photo loads
  const hitRef = useRef<{ id: string; x: number; y: number; w: number; h: number }[]>([])   // where each photo sits in the picture, for clicks
  const dragRef = useRef<{ id: string; x: number; y: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [, bump] = useState(0)
  const [note, setNote] = useState('')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const logoRef = useRef<HTMLImageElement | null>(null)
  const cache = useRef<Map<string, HTMLImageElement>>(new Map())   // bigger pictures already fetched, by photo id

  // One year only (#164): that year's photos, all of them, fetched when the year is chosen
  const onlyYear = source === 'year' ? year : undefined
  useEffect(() => {
    if (source !== 'year' || !year || yearPool[year]) return
    let cancelled = false
    void loadYear(year).then(list => { if (!cancelled) setYearPool(p => ({ ...p, [year]: list.filter(x => x.media !== 'video') })) }).catch(() => undefined)
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, year])

  // Every year of the day, loaded once when the window opens, so the counts in the menus match the photos you can pick (#458). Read from the library list on this Mac.
  useEffect(() => {
    let cancelled = false
    for (const y of years) {
      void loadYear(y.year).then(list => { if (!cancelled) setYearPool(p => (p[y.year] ? p : { ...p, [y.year]: list.filter(x => x.media !== 'video') })) }).catch(() => undefined)
    }
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const yearPhotos = (y: string): DayPhoto[] | undefined => { const all = yearPool[y]; return all && (publicOnly ? all.filter(p => p.privacy === 0) : all) }   // undefined until loaded
  const photoWord = (n: number): string => `${n.toLocaleString()} ${publicOnly ? 'public ' : ''}${n === 1 ? 'photo' : 'photos'}`

  // The photos to choose from; public ones only when asked. For each count, the photos it opens with (oldest first, spread evenly across the years).
  const mode: ShuffleMode = source
  // "Any year, at random" draws from every photo of every year once the years are loaded (they load when the window opens), the page's photos until then
  const allPool = useMemo(() => source === 'year' ? (yearPool[year] ?? candidates.filter(p => p.dateTaken.slice(0, 4) === year)) : source === 'ticked' ? ticked
    : source === 'any' && years.every(y => yearPool[y.year]) ? years.flatMap(y => yearPool[y.year]) : candidates,
    [source, year, years, yearPool, candidates, ticked])
  const poolPhotos = useMemo(() => publicOnly ? allPool.filter(p => p.privacy === 0) : allPool, [allPool, publicOnly])
  const plans = useMemo(() => Array.from({ length: SHUFFLE_MAX + 1 }, (_, n) => planPicks(mode, poolPhotos, n)), [mode, poolPhotos])
  const startCount = (src: Source, yr: string): number => defaultCount(src, years.length, src === 'year' ? (years.find(y => y.year === yr)?.count ?? 1) : src === 'any' ? years.reduce((t, y) => t + y.count, 0) : ticked.length)
  const [count, setCount] = useState(() => startCount(initialSource, initialYear ?? years[0]?.year ?? ''))
  // Changing where the photos come from starts again from a sensible count for it
  const chooseSource = (value: string): void => {
    const next: Source = value === 'years' ? 'years' : value === 'ticked' ? 'ticked' : value === 'any' ? 'any' : 'year'
    const nextYear = value.startsWith('y:') ? value.slice(2) : year
    setSource(next); setYear(nextYear); setCount(startCount(next, nextYear)); setSelId(null); setPicker(null)
    setWork(null); setKept([]); setAdded([])
  }

  // How many photos fit: no more than 8 (6 for Polaroid), and none smaller than MIN_SIDE of the picture's width, for this style, layout and shape
  const shapeInfo = SHAPES.find(x => x.key === shape) ?? SHAPES[0]
  const fixedShape = shapeInfo.key !== 'auto'
  const pictureW = fixedShape ? shapeInfo.w : W
  // The room the photos have for n of them: the picture's width inside its margins and, in a fixed shape, the height between the header and the footer
  function boxFor(n: number): { padX: number; cw: number; ch?: number; footerH: number } {
    const padX = frame === 'film' ? 92 : 56
    const footerH = FOOTER_H
    return { padX, cw: pictureW - 2 * padX, ch: fixedShape ? Math.max(120, shapeInfo.h - PAD - HEADER_H - footerH - BOTTOM) : undefined, footerH }
  }
  const yearsOf = (n: number): string[] => plans[Math.min(Math.max(n, 0), SHUFFLE_MAX)].map(p => p.dateTaken.slice(0, 4))
  const aspectFor = (n: number): number | undefined => { const b = boxFor(n); return b.ch ? b.cw / b.ch : undefined }
  const layoutWith = (l: Layout, n: number, ys: string[]): Layout => (arrangementOff(l, n, aspectFor(n), ys) ? 'grid' : l)   // a greyed arrangement draws as Grid
  const layoutFor = (l: Layout, n: number): Layout => layoutWith(l, n, yearsOf(n))   // for the photos planned for n (how many fit)
  const fitsCount = (n: number): boolean => {
    const b = boxFor(n)
    if (frame === 'polaroid') return polaroidLayout(n, b.cw, b.ch).w >= b.cw * MIN_SIDE
    const l = layoutFor(layout, n)
    if (l === 'column' && !fixedShape && n > 6) return false   // a tall stack of eight is more than a picture
    return cellsFit(cellsFor(l, n, b.cw, b.ch, yearsOf(n)), b.cw)
  }
  const maxCount = maxPhotos(poolPhotos.length, frame === 'polaroid', fitsCount)
  const shownCount = Math.min(Math.max(count, 1), Math.max(maxCount, 1), SHUFFLE_MAX)
  // The photos (3.29, see collagePicks.ts): the plan for the count until you change anything, then your own list, which only a change of
  // Photos from starts again. A style or shape that fits fewer hides some (the most recently added first, never a kept one) until there is room.
  const srcKey = `${source}|${year}`
  const [work, setWork] = useState<{ key: string; list: DayPhoto[] } | null>(null)
  const [kept, setKept] = useState<string[]>([])     // photos Shuffle leaves in place (📌); a photo you pick in Replace is kept too
  const [added, setAdded] = useState<string[]>([])   // photos added by More photos or +, newest last, so fewer takes them away first
  const keptSet = useMemo(() => new Set(kept), [kept])
  const picks = work && work.key === srcKey ? work.list : plans[Math.min(Math.max(count, 1), SHUFFLE_MAX)]
  const chosen = useMemo(() => shrinkTo(mode, picks, shownCount, keptSet, added), [mode, picks, shownCount, keptSet, added])
  // "Saved as…", "Picture copied" and the like belong to the picture they were about: any change to the picture clears them (#467)
  const pictureKey = JSON.stringify([chosen.map(p => p.id), layout, frame, shape, resolution, frame === 'matched' ? tint : '', crops])
  const lastPicture = useRef(pictureKey)
  useEffect(() => { if (lastPicture.current !== pictureKey) { lastPicture.current = pictureKey; setNote('') } }, [pictureKey])
  const shownYears = chosen.map(p => p.dateTaken.slice(0, 4))   // the years of the photos on screen, which a Shuffle, Replace or Swap can change
  const dateLabel = onlyYear ? `${MONTHS[month - 1]} ${day}, ${onlyYear}` : `${MONTHS[month - 1]} ${day}`
  const nonPublic = chosen.filter(p => p.privacy > 0).length
  const poolName = source === 'year' ? `the ${year} photos` : source === 'ticked' ? 'the photos you selected' : 'this day’s photos'   // for the empty preview
  // Why fewer photos show than you asked for: the look's own limit, the room in this look and shape, or simply not having that many photos
  const lookCap = frame === 'polaroid' ? 6 : 8
  const countNote = maxCount < Math.min(poolPhotos.length, lookCap) ? `Only ${maxCount} ${maxCount === 1 ? 'fits' : 'fit'} this style and shape. Try another to fit ${count}.`
    : poolPhotos.length < count ? `There ${poolPhotos.length === 1 ? 'is only 1 photo' : `are only ${poolPhotos.length} photos`} to choose from here.`
    : frame === 'polaroid' ? 'Polaroid fits up to 6.' : 'A collage fits up to 8.'

  // What the header says about the whole day (all of its photos, or only the public ones when that is ticked)
  const [facts, setFacts] = useState<{ total: number; videos: number; years: number; tags: string[]; yearList: DayLinkYear[] } | null>(null)   // tags: the day's most common, up to 8
  useEffect(() => {
    let cancelled = false
    void window.flickrAPI.getDayView({ month, day, scope: publicOnly ? 'public' : 'all', perYear: 1, tag }).then(v => {
      if (!cancelled) setFacts({ total: v.total, videos: v.videos, years: v.years.length, tags: v.insights.topTags.map(t => t.name), yearList: v.years.map(g => ({ year: g.year, count: g.count, videos: g.videos, photoId: g.count === 1 ? g.photos[0]?.id : undefined })) })
    })
    return () => { cancelled = true }
  }, [month, day, publicOnly, tag])

  // Whose Flickr pages the year links point to
  useEffect(() => {
    void window.flickrAPI.getAuthState().then(a => { setNsid(a.user?.nsid ?? ''); setProfile(a.user?.username || a.user?.nsid || '') }).catch(() => { setNsid(''); setProfile('') })
  }, [])

  // Load the bigger pictures (each one once) and the logo. The effect follows the list of photo ids, not the array
  // itself, so a redraw of the page behind the dialog never restarts the downloads.
  const [attempt, setAttempt] = useState(0)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const pickKey = picks.map(p => p.id).join(',')
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try { if (!logoRef.current) logoRef.current = await loadImage(logoImg) } catch { /* the mark is drawn without the logo */ }
      const need = picks.filter(p => !cache.current.has(p.id))
      if (need.length > 0) setProgress({ done: 0, total: need.length })
      await Promise.all(need.map(async p => {
        const img = await fetchBig(p.thumbUrl)
        if (img) cache.current.set(p.id, img)
        if (!cancelled) setProgress(pr => ({ ...pr, done: pr.done + 1 }))
      }))
      if (!cancelled) { setLoading(false); bump(v => v + 1) }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickKey, attempt])

  const ready = chosen.filter(p => cache.current.has(p.id))
  const images = cache.current

  // Colors picked from the photos: a soft paper tone, a dark text color, and an accent
  const palette = useMemo(() => {
    const avgs = ready.map(p => averageColor(images.get(p.id) as HTMLImageElement))
    const blend: RGB = avgs.length ? [0, 1, 2].map(i => Math.round(avgs.reduce((a, c) => a + c[i], 0) / avgs.length)) as RGB : [150, 140, 130]
    const [h, s] = toHsv(blend)
    const t = TINTS.find(x => x.key === tint) ?? TINTS[1]
    return { mat: mix(blend, [255, 255, 255], 0.8), text: mix(blend, [0, 0, 0], 0.62), accent: fromHsv(h, Math.min(1, s * 2.2 + 0.15), 0.58),
      tint: fromHsv(h, t.s, t.v), tintText: fromHsv(h, 0.55, 0.24), tintTab: fromHsv(h, 0.7, 0.48) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready.map(p => p.id).join(','), tint])

  // The picture as it will be saved: the collage drawn at 1x or 2x, in the chosen shape
  function compose(m: number, src: Map<string, HTMLImageElement> = images): HTMLCanvasElement | null {
    const off = document.createElement('canvas')
    return render(off, m, src) ? off : null
  }

  useEffect(() => {
    const view = canvasRef.current
    if (!view || loading || ready.length === 0) return
    const c = compose(1)
    if (!c) return
    view.width = c.width; view.height = c.height
    const vctx = view.getContext('2d')
    vctx?.drawImage(c, 0, 0)
    const sel = selId ? hitRef.current.find(h => h.id === selId) : undefined
    if (vctx && sel) { vctx.strokeStyle = mapColours().pink; vctx.lineWidth = 8; vctx.strokeRect(sel.x + 4, sel.y + 4, sel.w - 8, sel.h - 8) }   // shows which photo is selected; never saved
    if (vctx) {   // a pin on each kept photo, in the preview only
      for (const h of hitRef.current) {
        if (!keptSet.has(h.id)) continue
        const cx = h.x + h.w - 30, cy = h.y + 30
        vctx.fillStyle = mapColours().white; vctx.globalAlpha = 0.92; vctx.beginPath(); vctx.arc(cx, cy, 20, 0, Math.PI * 2); vctx.fill(); vctx.globalAlpha = 1
        vctx.font = '22px -apple-system, "Apple Color Emoji", sans-serif'; vctx.textAlign = 'center'; vctx.textBaseline = 'middle'; vctx.fillText('📌', cx, cy + 1)
      }
    }
    placeTool()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready.map(p => p.id).join(','), layout, frame, shape, profile, palette, loading, facts, crops, selId, onlyYear, keptSet])

  // Where the selected photo sits in the preview, so the toolbar can sit just above it. Measured after each drawing and when the window changes size.
  function placeTool(): void {
    const view = canvasRef.current, wrap = previewRef.current
    const hit = selId ? hitRef.current.find(h => h.id === selId) : undefined
    if (!view || !wrap || !hit || view.width === 0) { setToolAt(null); return }
    const vb = view.getBoundingClientRect(), wb = wrap.getBoundingClientRect(), k = vb.width / view.width
    setToolAt({ x: vb.left - wb.left + (hit.x + hit.w / 2) * k, top: vb.top - wb.top + hit.y * k, bottom: vb.top - wb.top + (hit.y + hit.h) * k, w: wb.width })
  }
  useEffect(() => {
    const wrap = previewRef.current
    if (!wrap) return
    const watch = new ResizeObserver(() => placeTool())
    watch.observe(wrap)
    return () => watch.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId, loading])

  // Esc steps back one thing at a time: the enlarged photo, then the Replace box, then the selection, and only then the window (#460).
  // It listens before the window's own Esc (capture), and a menu that is open handles its own Esc first.
  useEffect(() => {
    if (!hover && !picker && !selId) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (document.querySelector('[data-dock-menu]')) return   // an open Copy or Share menu closes on its own Esc, and nothing else does
      e.preventDefault(); e.stopPropagation()
      if (hover) setHover(null)
      else if (picker) setPicker(null)
      else { setSelId(null); setZoomOpen(false) }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [hover, picker, selId])

  const outW = (SHAPES.find(x => x.key === shape)?.w || W) * (resolution === 'large' ? 2 : 1)
  const outH = shape === 'auto' ? null : (SHAPES.find(x => x.key === shape)?.h ?? 0) * (resolution === 'large' ? 2 : 1)

  function render(canvas: HTMLCanvasElement, m = 1, src: Map<string, HTMLImageElement> = images): { H: number; bg: string } | null {
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const sh = SHAPES.find(x => x.key === shape) ?? SHAPES[0]
    const fixed = sh.key !== 'auto'
    const brand = mapColours()   // the brand colours and shadow, read from the page's tokens
    const OW = fixed ? sh.w : W   // canvas width at standard size
    const hits: typeof hitRef.current = []
    const theme = lookTheme(frame, palette, brand)
    const SANS = '-apple-system, "SF Pro Display", Helvetica, Arial, sans-serif'
    const setSpacing = (v: string): void => { (ctx as unknown as { letterSpacing: string }).letterSpacing = v }
    const n = ready.length
    const { padX, cw, footerH } = boxFor(n)
    const pad = PAD, headerH = HEADER_H, bottom = BOTTOM

    // Work out the sizes: a fixed shape gives the photos exactly the room between the header and the footer
    const bodyAvail = fixed ? Math.max(120, sh.h - pad - headerH - footerH - bottom) : undefined
    const pol = polaroidLayout(n, cw, bodyAvail)
    const lay = layoutWith(layout, n, ready.map(p => p.dateTaken.slice(0, 4)))
    const body = frame === 'polaroid' ? { rects: [] as Rect[], h: pol.total, heads: [] } : cellsFor(lay, n, cw, bodyAvail, ready.map(p => p.dateTaken.slice(0, 4)))
    const contentH = fixed ? (bodyAvail as number) : body.h
    const H = fixed ? sh.h : Math.ceil(pad + headerH + contentH + footerH + bottom)
    canvas.width = Math.round(OW * m); canvas.height = Math.round(H * m)
    ctx.setTransform(m, 0, 0, m, 0, 0)

    ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, OW, H)
    if (frame === 'brand') drawWaves(ctx, OW, pad - 20, pad + 124 + 50, brand.blue, brand.pink, true)   // ghosted behind the heading, faded before the line under it
    if (frame === 'film') {   // sprocket holes down both edges
      ctx.fillStyle = '#3a3a3a'
      for (let y = 22; y < H - 30; y += 46) { ctx.fillRect(30, y, 26, 26); ctx.fillRect(OW - 56, y, 26, 26) }
    }

    // Header: a calendar page with the date, the title, a line about the whole day, and a line of its most common tags
    const tileW = 116, tileH = 124, tx = padX, ty = pad
    ctx.save(); ctx.shadowColor = brand.shadow; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3
    ctx.fillStyle = brand.white; ctx.beginPath(); ctx.roundRect(tx, ty, tileW, tileH, 14); ctx.fill(); ctx.restore()
    ctx.save(); ctx.beginPath(); ctx.roundRect(tx, ty, tileW, tileH, 14); ctx.clip(); ctx.fillStyle = brand.pink; ctx.fillRect(tx, ty, tileW, 38); ctx.restore()
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = brand.white; ctx.font = `700 22px ${SANS}`; setSpacing('3.5px'); ctx.fillText(MONTHS[month - 1].slice(0, 3).toUpperCase(), tx + tileW / 2 + 1.75, ty + 27)
    setSpacing('0px'); ctx.fillStyle = brand.navy; ctx.font = `800 68px ${SANS}`; ctx.fillText(String(day), tx + tileW / 2, ty + 106)
    ctx.textAlign = 'left'
    const hx = tx + tileW + 36, hMax = OW - padX - hx
    ctx.fillStyle = theme.fg; ctx.font = `800 68px ${SANS}`; setSpacing('-1.5px'); ctx.fillText('On This Day', hx, ty + 66); setSpacing('0px')
    const nowYear = new Date().getFullYear()
    const years = ready.map(p => Number(p.dateTaken.slice(0, 4)))
    const ago = n === 1 ? nowYear - years[0] : 0
    const yearFacts = onlyYear ? facts?.yearList.find(g => g.year === onlyYear) : undefined
    const sinceYear = onlyYear ? nowYear - Number(onlyYear) : 0
    const line1 = onlyYear ? `${yearFacts ? itemsLabel(yearFacts.count, yearFacts.videos) : onlyYear} · ${sinceYear <= 0 ? 'this year' : `${sinceYear} year${sinceYear === 1 ? '' : 's'} ago`}`
      : n === 1 ? (ago <= 0 ? 'Today' : `${ago} year${ago === 1 ? '' : 's'} ago today`)
      : facts ? `${itemsLabel(facts.total, facts.videos)} from ${facts.years} year${facts.years === 1 ? '' : 's'}`
      : `${Math.min(...years)} to ${Math.max(...years)}`
    // The day's whole count (photos and videos), shrunk a little if a long line would not fit
    let l1Size = 31
    ctx.font = `700 ${l1Size}px ${SANS}`
    while (l1Size > 22 && ctx.measureText(line1).width > hMax) { l1Size -= 1; ctx.font = `700 ${l1Size}px ${SANS}` }
    ctx.globalAlpha = 0.95; ctx.fillText(line1, hx, ty + 118)
    if (n > 1 && !onlyYear && facts && facts.tags.length > 0) {
      // One row: up to five ordinary-length tags, spaced out; fewer only if the row would run out of room
      const iconW = 36
      ctx.font = `500 25px ${SANS}`; ctx.globalAlpha = 0.85
      const sep = '  ·  '
      let tags = facts.tags.filter(t => t.length <= 18).slice(0, 5)
      if (tags.length === 0) tags = facts.tags.slice(0, 1)
      while (tags.length > 1 && iconW + ctx.measureText(tags.join(sep)).width > hMax) tags = tags.slice(0, -1)
      let line = tags.join(sep)
      while (line.length > 3 && iconW + ctx.measureText(line).width > hMax) line = line.slice(0, -2) + '…'
      drawTagIcon(ctx, hx, ty + 142, 24, theme.fg)
      ctx.fillText(line, hx + iconW, ty + 162)
    }
    ctx.globalAlpha = 1
    const ruleY = pad + tileH + 62
    const grad = ctx.createLinearGradient(padX, 0, padX + cw, 0); grad.addColorStop(0, theme.rule); grad.addColorStop(1, brand.pink)
    ctx.fillStyle = grad; ctx.fillRect(padX, ruleY, cw, 4)

    const top = pad + headerH
    if (frame === 'polaroid') {
      const rot = [-2.2, 1.6, -1.2, 2.0, -1.7, 1.3]
      ready.forEach((p, i) => {
        const col = i % pol.cols, row = Math.floor(i / pol.cols)
        const inRow = row === pol.rows - 1 ? n - pol.cols * (pol.rows - 1) : pol.cols
        const off = (cw - (inRow * pol.w + pol.gx * (inRow - 1))) / 2
        const x = padX + off + col * (pol.w + pol.gx), y = top + pol.offY + row * (pol.h + pol.gy)
        const pw = pol.w
        ctx.save()
        ctx.translate(x + pw / 2, y + pol.h / 2); ctx.rotate((rot[i % 6] * Math.PI) / 180); ctx.translate(-pw / 2, -pol.h / 2)
        ctx.shadowColor = brand.shadow; ctx.shadowBlur = 16; ctx.shadowOffsetY = 5
        ctx.fillStyle = brand.white; ctx.fillRect(0, 0, pw, pol.h)
        ctx.shadowColor = 'transparent'
        drawCover(ctx, src.get(p.id) as HTMLImageElement, { x: pol.pad, y: pol.pad, w: pol.photoW, h: pol.photoH }, crops[p.id])
        hits.push({ id: p.id, x: x + pol.pad, y: y + pol.pad, w: pol.photoW, h: pol.photoH })   // (the slight tilt is ignored for clicks)
        // Caption: the year in big handwriting and how long ago. Sized and placed by captionPlan so no text touches another.
        const yr = p.dateTaken.slice(0, 4), yrsAgo = nowYear - Number(yr)
        const agoText = yrsAgo <= 0 ? 'this year' : `${yrsAgo} year${yrsAgo === 1 ? '' : 's'} ago`
        const fontOf = (kind: TextKind, size: number): string => kind === 'hand' ? `${size}px "Bradley Hand", "Segoe Print", "Comic Sans MS", cursive` : `${kind === 'sansBold' ? 600 : 500} ${size}px ${SANS}`
        const cap = captionPlan(pol, yr, agoText, null, (t, size, kind) => { ctx.font = fontOf(kind, size); return ctx.measureText(t).width })
        ctx.fillStyle = '#3a3a3a'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
        ctx.font = fontOf('hand', cap.yearSize); ctx.fillText(yr, cap.yearX, cap.yearBase)
        ctx.textAlign = 'right'
        ctx.font = fontOf('sansBold', cap.agoSize); ctx.fillStyle = '#666666'; ctx.fillText(agoText, cap.rightX, cap.agoBase)
        ctx.restore()
      })
    } else {
      ready.forEach((p, i) => {
        const r = body.rects[i]
        const rx = padX + r.x, ry = top + r.y
        drawCover(ctx, src.get(p.id) as HTMLImageElement, { x: rx, y: ry, w: r.w, h: r.h }, crops[p.id])
        hits.push({ id: p.id, x: rx, y: ry, w: r.w, h: r.h })
        if (frame === 'gallery') { ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2; ctx.strokeRect(rx, ry, r.w, r.h) }
        if (lay === 'ladder' && body.heads.length > 0) return   // the Year ladder has a heading over each year instead of a tab on each photo
        // A year tab on the corner of every photo, so each year sits with its picture
        const yr = p.dateTaken.slice(0, 4)
        ctx.font = `800 30px ${SANS}`
        const tw = ctx.measureText(yr).width + 34, th = 46, ty2 = ry + r.h - th - 18
        ctx.save(); ctx.shadowColor = brand.shadow; ctx.shadowBlur = 5; ctx.shadowOffsetY = 1
        ctx.fillStyle = theme.tab; ctx.beginPath(); ctx.roundRect(rx, ty2, tw, th, [0, 12, 12, 0]); ctx.fill(); ctx.restore()
        ctx.fillStyle = theme.tabText; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(yr, rx + 16, ty2 + th / 2 + 1)
        ctx.textBaseline = 'alphabetic'
      })
    }

    if (frame !== 'polaroid') {   // the Year ladder's headings, one over each band
      ctx.fillStyle = theme.fg; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.font = `800 30px ${SANS}`
      for (const h of body.heads) ctx.fillText(h.text, padX + h.x, top + h.y + 30)
    }
    hitRef.current = hits

    // Footer: your Flickr address on the left, a quiet "Made with FlickrFetch" (the blue and pink name) on the right
    {
      const fy = top + contentH + 62, left = padX, right = OW - padX   // 22 more than before, so the footer sits clear of the photos
      if (frame === 'brand') drawWaves(ctx, OW, H - 48, H, brand.blue, brand.pink)   // along the bottom edge, below the footer's words
      ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'
      ctx.font = `400 20px Lato, ${SANS}`
      const madeW = ctx.measureText('Made with ').width
      ctx.font = `700 26px Lato, ${SANS}`
      const flickrW = ctx.measureText('Flickr').width, fetchW = ctx.measureText('Fetch').width
      const brandX = right - madeW - flickrW - fetchW
      ctx.font = `400 20px Lato, ${SANS}`; ctx.fillStyle = theme.fg; ctx.globalAlpha = 0.7
      ctx.fillText('Made with ', brandX, fy); ctx.globalAlpha = 1
      ctx.font = `700 26px Lato, ${SANS}`
      ctx.fillStyle = theme.dark ? brand.white : brand.blue; ctx.fillText('Flickr', brandX + madeW, fy)
      ctx.fillStyle = brand.pink; ctx.fillText('Fetch', brandX + madeW + flickrW, fy)
      if (profile) {   // a long name is shortened so it never runs into the brand
        const full = `flickr.com/photos/${profile}`, room = brandX - left - 24
        ctx.font = `400 20px Lato, ${SANS}`; ctx.fillStyle = theme.fg; ctx.globalAlpha = 0.75
        let k = full.length
        while (k > 16 && ctx.measureText(k < full.length ? full.slice(0, k) + '…' : full).width > room) k--
        ctx.fillText(k < full.length ? full.slice(0, k) + '…' : full, left, fy); ctx.globalAlpha = 1
      }
    }
    return { H, bg: theme.bg }
  }

  // The words Share sends with the picture: a link for each year of the day (#267). Not while one tag is showing: Flickr's day pages cannot filter by tag.
  const yearLinksAvailable = !tag && !!nsid && !!facts && facts.yearList.length > 0
  const yearLinks = yearLinksAvailable ? dayLinkText(nsid, facts?.yearList ?? [], month, day, { onlyYear, everyone: publicOnly }) : ''

  // Changes to the photos (#143, 3.29). Every change makes the list your own; How many follows its length.
  const commit = (list: DayPhoto[]): void => { setWork({ key: srcKey, list }); setCount(Math.max(1, list.length)) }
  const swapPlaces = (a: string, b: string): void => {
    const i = picks.findIndex(p => p.id === a), j = picks.findIndex(p => p.id === b)
    if (i < 0 || j < 0 || i === j) return
    const list = picks.slice(); [list[i], list[j]] = [list[j], list[i]]
    commit(list)
  }
  // ◀ ▶: one place left or right among the photos in the picture
  const moveBy = (id: string, step: number): void => {
    const i = chosen.findIndex(p => p.id === id), other = chosen[i + step]
    if (i >= 0 && other) swapPlaces(id, other.id)
  }
  // How many, and the + after the small photos: more keeps every photo and adds new ones; fewer takes away the newest added first (#459)
  const resize = (n: number): string[] => {
    if (n <= picks.length) {
      const next = shrinkTo(mode, picks, n, keptSet, added)
      setAdded(a => a.filter(id => next.some(p => p.id === id))); setKept(k => k.filter(id => next.some(p => p.id === id)))
      if (selId && !next.some(p => p.id === selId)) setSelId(null)
      commit(next)
      return []
    }
    const grown = growTo(mode, poolPhotos, picks, n)
    setAdded(a => [...a, ...grown.added])
    commit(grown.list)
    return grown.added
  }
  const addPhoto = (): void => { const ids = resize(shownCount + 1); if (ids[0]) { setSelId(ids[0]); setPicker(null) } }
  const removePhoto = (id: string): void => {
    if (chosen.length <= 1) return
    const next = shrinkTo(mode, picks.filter(p => p.id !== id), chosen.length - 1, keptSet, added)   // photos hidden for room stay hidden: the picture has one fewer
    const ids = new Set(next.map(p => p.id))
    setKept(k => k.filter(x => ids.has(x))); setAdded(a => a.filter(x => ids.has(x))); setSelId(null)
    commit(next)
  }
  const toggleKeep = (id: string): void => setKept(k => (k.includes(id) ? k.filter(x => x !== id) : [...k, id]))
  // Replace keeps the new photo in the same place, and keeps it (📌) so a Shuffle doesn't swap it out again
  // While the photo loads, Use this one says Loading… and the box waits; a photo that can't load says so in the box (#467). Closing the box drops the change.
  const pendingReplace = useRef<string | null>(null)
  useEffect(() => { if (!picker) pendingReplace.current = null }, [picker])
  const picksNow = useRef(picks)   // the photos as they are now, for a Replace that finishes after a Shuffle or + made while its photo loaded
  picksNow.current = picks
  const replaceWith = async (id: string, cand: DayPhoto): Promise<void> => {
    if (!picks.some(p => p.id === id) || pendingReplace.current) return
    if (!cache.current.has(cand.id)) {
      pendingReplace.current = cand.id
      setPicker(pk => pk && { ...pk, candidate: cand, busy: true, error: '' })
      const img = await fetchBig(cand.thumbUrl)
      if (pendingReplace.current !== cand.id) return   // the box was closed meanwhile
      pendingReplace.current = null
      if (!img) { setPicker(pk => pk && { ...pk, busy: false, error: 'Couldn’t load that photo. Try another.' }); return }
      cache.current.set(cand.id, img)
    }
    const list = picksNow.current.slice()
    const at = list.findIndex(p => p.id === id)
    if (at < 0) { setPicker(null); return }   // the photo being replaced has gone meanwhile (a Shuffle)
    const dup = list.findIndex(p => p.id === cand.id)   // already further down the list (hidden for now): trade places so no photo appears twice
    if (dup >= 0) list[dup] = list[at]
    list[at] = cand
    setKept(k => [...k.filter(x => x !== id && x !== cand.id), cand.id]); setAdded(a => a.filter(x => x !== id))
    commit(list)
    setPicker(null); setSelId(cand.id); setZoomOpen(false)
  }
  const openReplace = (id: string): void => {   // opens on the year of the photo being replaced
    const p = picks.find(x => x.id === id)
    const from = document.activeElement
    opener.current = from instanceof HTMLElement && from !== document.body ? { el: from, slot: from.dataset.slot ?? null } : null
    setSelId(id); setPicker({ id, candidate: null, year: p ? p.dateTaken.slice(0, 4) : 'all', shown: REPLACE_PAGE }); setHover(null)
  }
  // Public photos only swaps out only the photos that aren't public; turning it off changes nothing in the picture
  const choosePublicOnly = (on: boolean): void => {
    setPublicOnly(on)
    if (!on || !work || work.key !== srcKey) return
    const next = publicSwap(mode, allPool.filter(p => p.privacy === 0), picks)
    const ids = new Set(next.map(p => p.id))
    setKept(k => k.filter(id => ids.has(id))); setAdded(a => a.filter(id => ids.has(id)))
    if (selId && !ids.has(selId)) setSelId(null)
    setPicker(null)
    if (next.length > 0) commit(next); else setWork(null)
  }
  // To replace a photo: every photo of the year picked in the box's menu, or of every year (only the collage's year, in a one-year collage).
  // Earliest first by time taken; photos already in the picture are left out, and the menu's counts are of exactly what the list shows (#458).
  const inPicture = useMemo(() => new Set(chosen.map(c => c.id)), [chosen])
  const replaceFrom = (ys: string[]): DayPhoto[] => replaceChoices({ years: ys, loaded: yearPool, fallback: candidates, inPicture, publicOnly })
  const pickerYear = picker?.year
  const others = useMemo(() => (pickerYear === undefined ? [] : replaceFrom(source === 'year' ? [year] : pickerYear === 'all' ? years.map(y => y.year) : [pickerYear])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pickerYear, source, year, years, yearPool, candidates, publicOnly, inPicture])
  const replaceCount = (y: string): number | null => (yearPool[y] ? replaceFrom([y]).length : null)   // null until the year is loaded
  const allLoaded = years.every(y => yearPool[y.year])

  // Click a photo in the picture to select it (the toolbar shows over it); drag it to move it inside its slot (#270); double-click to replace it
  const toPicture = (e: React.MouseEvent<HTMLCanvasElement>): { x: number; y: number; k: number } => {
    const box = e.currentTarget.getBoundingClientRect(), k = e.currentTarget.width / box.width
    return { x: (e.clientX - box.left) * k, y: (e.clientY - box.top) * k, k }
  }
  const pointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const pt = toPicture(e), i = hitTest(hitRef.current, pt.x, pt.y)
    if (i < 0) { setSelId(null); setPicker(null); return }
    const id = hitRef.current[i].id
    if (id !== selId) { setSelId(id); setZoomOpen(false) }
    if (picker && picker.id !== id) setPicker(null)
    dragRef.current = { id, x: e.clientX, y: e.clientY }
    setPanning(true)
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const pointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const d = dragRef.current
    if (!d) return
    const hit = hitRef.current.find(h => h.id === d.id), img = cache.current.get(d.id)
    if (!hit || !img) return
    const k = e.currentTarget.width / e.currentTarget.getBoundingClientRect().width
    const dx = (e.clientX - d.x) * k, dy = (e.clientY - d.y) * k
    dragRef.current = { id: d.id, x: e.clientX, y: e.clientY }
    setCrops(c => ({ ...c, [d.id]: panCrop(c[d.id], dx, dy, img.width, img.height, hit) }))
  }
  const pointerUp = (): void => { dragRef.current = null; setPanning(false) }
  const doubleClick = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    const pt = toPicture(e), i = hitTest(hitRef.current, pt.x, pt.y)
    if (i >= 0) openReplace(hitRef.current[i].id)
  }
  const selectThumb = (id: string): void => {
    if (id !== selId) { setSelId(id); setZoomOpen(false) }
    if (picker && picker.id !== id) setPicker(null)
  }
  const setZoom = (z: number): void => {
    const hit = hitRef.current.find(h => h.id === selId), img = selId ? cache.current.get(selId) : undefined
    if (!selId || !hit || !img) return
    setCrops(c => ({ ...c, [selId]: zoomCrop(c[selId], z, img.width, img.height, hit) }))
  }
  const resetCrop = (): void => { if (selId) setCrops(c => { const n = { ...c }; delete n[selId]; return n }) }
  const selPhoto = selId ? chosen.find(p => p.id === selId) : undefined
  const selIndex = selPhoto ? chosen.indexOf(selPhoto) : -1
  const pickerPhoto = picker ? picks.find(p => p.id === picker.id) : undefined

  // Keyboard and screen readers (#467). Opening the Replace box moves focus into it; closing it puts focus back where it was:
  // the photo in step 3 (the one now in its place, after a replace) or the photo's Replace… button. Focus that moved on by itself is left alone.
  const popRef = useRef<HTMLDivElement>(null)
  const popGridRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const toolRef = useRef<HTMLDivElement>(null)
  const opener = useRef<{ el: HTMLElement; slot: string | null } | null>(null)
  const pickerOpen = !!picker
  useEffect(() => {
    if (pickerOpen) { popRef.current?.focus(); return }
    const from = opener.current
    opener.current = null
    if (!from) return
    const now = document.activeElement
    if (now && now !== document.body && document.contains(now)) return
    const back = from.el.isConnected ? from.el
      : (from.slot !== null ? stripRef.current?.querySelector<HTMLElement>(`[data-slot="${from.slot}"]`) : null) ?? toolRef.current?.querySelector<HTMLElement>('button')
    back?.focus()
  }, [pickerOpen])
  // Each photo in the Replace box is named by its title and when it was taken, so 60 photos from one year don't all sound alike
  const photoName = (p: DayPhoto): string => `${p.title.trim() || 'Untitled'}, ${takenLine(p.dateTaken).replace(/^Taken/, 'taken') || p.dateTaken.slice(0, 4)}${p.privacy > 0 ? ', not public' : ''}`
  // While the Replace box is open, Tab and Shift-Tab go round inside it, so the keyboard can't land on the window's Close button by surprise (3.29 UAT)
  const keepTabInBox = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Tab') return
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('button, select, input, [tabindex="0"]')].filter(el => !(el as HTMLButtonElement).disabled)
    if (stops.length === 0) return
    const first = stops[0], last = stops[stops.length - 1], now = document.activeElement
    if (e.shiftKey && (now === first || now === e.currentTarget)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && now === last) { e.preventDefault(); first.focus() }
  }
  // Show more moves focus to the first photo it adds, so the keyboard carries on where the list grew
  const showMore = (): void => {
    if (!picker) return
    const from = picker.shown
    setPicker({ ...picker, shown: from + REPLACE_PAGE })
    requestAnimationFrame(() => popGridRef.current?.querySelectorAll<HTMLElement>('button')[from]?.focus())
  }
  // The three steps are tabs: Left and Right arrows move between them, Home and End jump to the first and last
  const tabIds = useId()
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const tabKey = (e: React.KeyboardEvent, i: number): void => {
    const n = e.key === 'ArrowRight' ? (i + 1) % 3 : e.key === 'ArrowLeft' ? (i + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1
    if (n < 0) return
    e.preventDefault()
    setStep(n + 1)
    tabRefs.current[n]?.focus()
  }

  // Asked before the picture or its links leave FlickrFetch. The sentence about links shows only when links go too.
  // Asked once for a set of photos: after Continue anyway, Save, Copy and Share don't ask again until the photos change (#467).
  // A yes to the picture covers its links too; a yes to the links alone (Copy links) doesn't cover the picture, whose question says who will see the photos.
  const privacyOkFor = useRef<{ photos: string; picture: boolean } | null>(null)
  const confirmPrivacy = async (send: 'picture' | 'pictureLinks' | 'links'): Promise<boolean> => {
    if (nonPublic === 0) return true
    const photoSet = chosen.map(p => p.id).sort().join(',')
    const okSoFar = privacyOkFor.current?.photos === photoSet ? privacyOkFor.current : null
    if (okSoFar && (okSoFar.picture || send === 'links')) return true
    const ok = await askPrivacy(send)
    if (ok) privacyOkFor.current = { photos: photoSet, picture: send !== 'links' || !!okSoFar?.picture }
    return ok
  }
  const askPrivacy = (send: 'picture' | 'pictureLinks' | 'links'): Promise<boolean> => {
    const them = nonPublic === 1 ? 'it' : 'them'
    const linkLine = `Only people who can see ${nonPublic === 1 ? 'that photo on Flickr can open its link' : 'those photos on Flickr can open their links'}.`
    return window.flickrAPI.confirm(
      chosen.length === 1 ? 'This photo isn’t public.' : `${nonPublic} of these ${chosen.length} photos ${nonPublic === 1 ? 'isn’t' : 'aren’t'} public.`,
      send === 'links' ? linkLine : `Anyone you send this picture to will see ${them}.${send === 'pictureLinks' ? `\n\n${linkLine}` : ''}`,
      'Continue anyway'
    )
  }
  // Large (2x) is worth sharper pictures than the 1024-pixel preview ones: ask Flickr for the 2048 or 1600 pixel size of
  // each chosen photo (never the original, which can be huge). A photo whose size cannot be fetched keeps the standard picture.
  const sharp = useRef<Map<string, HTMLImageElement>>(new Map())
  async function sharpPictures(): Promise<Map<string, HTMLImageElement>> {
    const out = new Map(cache.current)
    await Promise.all(ready.map(async p => {
      if (!sharp.current.has(p.id)) {
        try {
          const sizes = await window.flickrAPI.getSizes(p.id)
          const pick = ['Large 2048', 'Large 1600', 'Large'].map(l => sizes.find(s => s.label === l && s.media === 'photo')).find(Boolean)
          if (pick) {
            const data = await window.flickrAPI.fetchShareImage(pick.source)
            const img = data ? await loadImage(data) : null
            if (img) sharp.current.set(p.id, img)
          }
        } catch { /* the standard picture is used */ }
      }
      const s = sharp.current.get(p.id)
      if (s) out.set(p.id, s)
    }))
    return out
  }
  // The saved picture: at the chosen size and shape (the preview is always standard size)
  const dataUrl = async (): Promise<string> => {
    if (resolution === 'large') {
      setNote('Loading sharper photos…')
      try {
        const src = await sharpPictures()
        return compose(2, src)?.toDataURL('image/png') ?? ''
      } finally { setNote('') }
    }
    return compose(1)?.toDataURL('image/png') ?? ''
  }
  const fileName = (): string => `on-this-day-${MONTHS[month - 1].slice(0, 3)}-${day}${shape === 'auto' ? '' : '-' + shape}${resolution === 'large' ? '-large' : ''}.png`
  const shuffleNow = (): void => { setAdded([]); setSelId(null); setPicker(null); commit(shuffleKeeping(mode, poolPhotos, picks, keptSet)) }
  const shuffleOk = canShuffleKeeping(mode, poolPhotos, picks, keptSet)
  const canAdd = shownCount < maxCount && poolPhotos.some(p => !picks.some(q => q.id === p.id))
  // Save, Copy and Share one at a time: the button you pressed says what it's doing, and the others wait (#467)
  const [working, setWorking] = useState<'save' | 'copy' | 'share' | null>(null)
  const busyRef = useRef(false)
  const run = (kind: 'save' | 'copy' | 'share', act: () => Promise<void>) => async (): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true; setWorking(kind)
    try { await act() } finally { busyRef.current = false; setWorking(null) }
  }
  const save = async (): Promise<void> => {
    if (!(await confirmPrivacy('picture'))) return
    const path = await window.flickrAPI.saveShareImage(await dataUrl(), fileName())
    if (path) { const parts = path.split('/'), file = parts.pop(), folder = parts.pop(); setNote(folder ? `Saved “${file}” in the ${folder} folder.` : `Saved “${file}” on your Mac.`) }
  }
  const copy = async (): Promise<void> => {
    if (!(await confirmPrivacy('picture'))) return
    setNote((await window.flickrAPI.copyShareImage(await dataUrl())) ? 'Picture copied. Paste it into a message or post.' : 'Couldn’t copy the picture. Try again.')
  }
  // The Mac share sheet opens under the button. The privacy question comes first, as for Save and Copy.
  const share = async (box: DOMRect, withLinks: boolean): Promise<void> => {
    if (!(await confirmPrivacy(withLinks ? 'pictureLinks' : 'picture'))) return
    const ok = await window.flickrAPI.shareImage(await dataUrl(), fileName(), box.left, box.bottom + 4, withLinks ? yearLinks : '')
    if (!ok) setNote('Couldn’t open the Share menu. Try again.')
  }
  const copyLinks = async (): Promise<void> => {
    if (!(await confirmPrivacy('links'))) return
    const text = ready.map(p => `${p.dateTaken.slice(0, 4)}  ${p.title || 'untitled'}  https://${shortLink(p.id)}`).join('\n') + (yearLinks ? `\n\n${yearLinks}` : '')
    try { await navigator.clipboard.writeText(text); setNote('Links copied. Paste them next to the picture.') } catch { setNote('Couldn’t copy the links. Try again.') }
  }

  // A soft fade at the bottom of the left panel while there is more to scroll to
  const checkScroll = (): void => {
    const el = scrollRef.current
    if (el) setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 4)
  }
  useEffect(checkScroll)

  return (
    <Dialog label="Collage or card" width="min(1100px, 94vw)" onClose={onClose} onBackdrop={() => undefined} cardStyle={{ background: 'var(--ff-cream)', height: 'min(840px, 94vh)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={styles.head}>
          <b style={{ fontSize: 16, color: 'var(--ff-navy)' }}>Collage or card · {dateLabel}{onlyYear ? ` · ${yearAgo(onlyYear)}` : ''}</b>
          <CloseButton onClick={onClose} />
        </div>
        <div style={styles.body}>
          <div style={styles.controls}>
            <div style={styles.pinned}>
              <div style={styles.pinRow}>
                <span style={styles.label}>Photos from</span>
                <select style={{ ...selectCompact, flex: 1, minWidth: 0 }} aria-label="Photos from" value={source === 'year' ? `y:${year}` : source} onChange={e => chooseSource(e.target.value)}>
                  <option value="years">One photo from each year</option>
                  {years.length >= 2 && <option value="any">Any year, at random</option>}
                  {years.map(y => {
                    const n = yearPhotos(y.year)?.length ?? (publicOnly ? null : y.count)   // the photos that year's collage can use
                    return <option key={y.year} value={`y:${y.year}`} disabled={n === 0 && !(source === 'year' && year === y.year)}>{y.year} only{n === null ? '' : n === 0 ? ` · no ${publicOnly ? 'public ' : ''}photos` : ` · ${photoWord(n)}`}</option>
                  })}
                  {ticked.length >= 2 && <option value="ticked">The {ticked.length} photos you selected</option>}
                </select>
              </div>
              <div style={styles.pinRow}>
                <span style={styles.label}>How many</span>
                <button style={styles.step} aria-label="Fewer photos" disabled={shownCount <= 1} onClick={() => resize(Math.max(1, shownCount - 1))}>−</button>
                <b style={{ fontSize: 18, minWidth: 18, textAlign: 'center' }}>{shownCount}</b>
                <button style={styles.step} aria-label="More photos" disabled={shownCount >= maxCount} onClick={() => resize(Math.min(maxCount, shownCount + 1))}>+</button>
                <span style={styles.muted}>up to {maxCount}{maxCount < Math.min(poolPhotos.length, frame === 'polaroid' ? 6 : 8) ? ' for this style' : ''}</span>
              </div>
              {source === 'years' && shownCount > 1 && <div style={styles.muted} title="Years picked evenly from oldest to newest. Your oldest and newest years are always included.">Years: {[...new Set(chosen.map(p => p.dateTaken.slice(0, 4)))].sort().join(' · ')}</div>}
              {source === 'any' && shownCount > 1 && <div style={styles.muted} title="Picked at random from all of this day’s photos">Years: {[...new Set(shownYears)].sort().map(y => { const k = shownYears.filter(x => x === y).length; return k > 1 ? `${y} (${k} photos)` : y }).join(' · ')}</div>}
              {count > shownCount && <div style={styles.muted}>{countNote}</div>}
            </div>
            <div style={styles.tabs} role="tablist" aria-label="Steps">
              {['Style', 'Layout', 'Photos'].map((name, i) => (
                <button key={name} ref={el => { tabRefs.current[i] = el }} id={`${tabIds}-tab${i + 1}`} role="tab" aria-selected={step === i + 1} aria-controls={`${tabIds}-panel`} tabIndex={step === i + 1 ? 0 : -1}
                  style={{ ...styles.tab, ...(step === i + 1 ? styles.tabOn : {}) }} onClick={() => setStep(i + 1)} onKeyDown={e => tabKey(e, i)}>
                  <span style={{ ...styles.tabNum, ...(step === i + 1 ? styles.tabNumOn : {}) }}>{i + 1}</span>{name}
                </button>
              ))}
            </div>
            <div style={styles.muted}><b style={{ color: 'var(--ff-text)' }}>{FRAMES.find(f => f.key === frame)?.label}</b>
              {frame !== 'polaroid' && shownCount > 1 ? <> · <b style={{ color: 'var(--ff-text)' }}>{LAYOUTS.find(l => l.key === layoutWith(layout, shownCount, shownYears))?.label}</b></> : null}
              {' · '}<b style={{ color: 'var(--ff-text)' }}>{shapeInfo.name || shapeInfo.label}</b>{resolution === 'large' ? <> · <b style={{ color: 'var(--ff-text)' }}>Large</b></> : null}</div>
            <div ref={scrollRef} style={styles.scroll} onScroll={checkScroll} role="tabpanel" id={`${tabIds}-panel`} aria-labelledby={`${tabIds}-tab${step}`}>
              {step === 1 && (
                <>
                  <div style={styles.label}>Style</div>
                  <div style={styles.lookGrid}>
                    {FRAMES.map(f => (
                      <button key={f.key} style={{ ...styles.look, ...(frame === f.key ? styles.lookOn : {}) }} title={f.tip} aria-pressed={frame === f.key} onClick={() => setFrame(f.key)}>
                        <LookPreview look={f.key} theme={lookTheme(f.key, palette, mapColours())} thumbs={chosen.map(p => p.thumbUrl)} />
                        <b style={{ fontSize: 13 }}>{f.label}</b>
                      </button>
                    ))}
                  </div>
                  {frame === 'matched' && (   // only for Tinted: how much of the photos' color fills the page
                    <div style={styles.pinRow} role="group" aria-label="Tint" title="How strongly the photos’ color fills the page">
                      <span style={styles.label}>Tint</span>
                      <div style={styles.chips}>
                        {TINTS.map(t => <button key={t.key} style={{ ...styles.chip, ...(tint === t.key ? styles.chipOn : {}) }} aria-pressed={tint === t.key} onClick={() => setTint(t.key)}>{t.label}</button>)}
                      </div>
                    </div>
                  )}
                  <div style={styles.label}>Shape</div>
                  <div style={styles.shapeGrid}>
                    {SHAPES.map(sh => (
                      <button key={sh.key} style={{ ...styles.shapeBtn, ...(shape === sh.key ? styles.lookOn : {}) }} title={sh.tip} aria-pressed={shape === sh.key} onClick={() => setShape(sh.key)}>
                        <ShapeIcon w={sh.w} h={sh.h} />{sh.label}{sh.name && <span style={styles.shapeName}>{sh.name}</span>}
                      </button>
                    ))}
                  </div>
                  <div style={styles.chips} role="group" aria-label="Size">
                    <button style={{ ...styles.chip, ...(resolution === 'standard' ? styles.chipOn : {}) }} aria-pressed={resolution === 'standard'} onClick={() => setResolution('standard')}>Standard</button>
                    <button style={{ ...styles.chip, ...(resolution === 'large' ? styles.chipOn : {}) }} aria-pressed={resolution === 'large'} onClick={() => setResolution('large')}>Large (double size)</button>
                  </div>
                  <div style={styles.muted}>Saves {outW.toLocaleString()}{outH ? ` × ${outH.toLocaleString()} pixels` : ' pixels wide'}.{resolution === 'large' ? ' Large is double size and uses sharper copies from Flickr when available. The preview stays the same size.' : ''}</div>
                </>
              )}
              {step === 2 && (
                <>
                  {frame === 'polaroid' ? <div style={styles.muted}>Polaroid lays out the photos for you. To choose a layout, pick a different style in step 1.</div>
                    : shownCount < 2 ? <div style={styles.muted}>With one photo, there’s no layout to choose.</div>
                    : (
                      <div style={styles.cardGrid}>
                        {LAYOUTS.map(l => {
                          const why = arrangementOff(l.key, shownCount, aspectFor(shownCount), shownYears)
                          const bx = boxFor(shownCount)
                          const on = layoutWith(layout, shownCount, shownYears) === l.key
                          return (
                            <button key={l.key} disabled={!!why} aria-pressed={on} title={why || l.tip} style={{ ...styles.arrCard, ...(on ? styles.lookOn : {}), ...(why ? { opacity: 0.45, cursor: 'default' } : {}) }} onClick={() => setLayout(l.key)}>
                              <span style={styles.arrPic}><ArrangeIcon layout={l.key} n={shownCount} cw={bx.cw} ch={bx.ch} years={shownYears} width={90} height={40} /></span>
                              <b style={{ fontSize: 13 }}>{l.label}</b>
                              <span style={styles.muted}>{why || l.short}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                </>
              )}
              {step === 3 && (
                <>
                  <div style={styles.muted}>Click a photo to select it, or double-click to replace it.</div>
                  <div style={styles.strip} ref={stripRef}>
                    {chosen.map((p, i) => {
                      const yr = p.dateTaken.slice(0, 4), on = selId === p.id, isKept = keptSet.has(p.id)
                      return (
                        <button key={p.id} data-slot={i} draggable aria-pressed={on} style={{ ...styles.thumb, backgroundImage: `url(${p.thumbUrl})`, ...(on ? styles.thumbOn : {}), ...(dragId === p.id ? styles.thumbDragging : {}), ...(dropOn === p.id && dragId !== p.id ? styles.thumbDrop : {}) }}
                          title={`${yr}${isKept ? ', kept' : ''}. Click to select it, double-click to replace it, or drag it onto another photo to swap them.`} aria-label={`Photo ${i + 1}, ${yr}${clock(p)}${isKept ? ', kept' : ''}`}
                          onClick={() => selectThumb(p.id)}
                          onDoubleClick={() => openReplace(p.id)}
                          onMouseEnter={e => showCard(e, p)} onFocus={e => focusCard(e, p)}
                          onMouseLeave={() => setHover(null)} onBlur={() => setHover(null)}
                          onDragStart={e => { setHover(null); setDragId(p.id); e.dataTransfer.setData('text/plain', p.id); e.dataTransfer.effectAllowed = 'move' }}
                          onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = dragId === p.id ? 'none' : 'move'; if (dropOn !== p.id) setDropOn(p.id) }}
                          onDragLeave={() => setDropOn(d => (d === p.id ? null : d))}
                          onDragEnd={() => { setDropOn(null); setDragId(null) }}
                          onDrop={e => { e.preventDefault(); setDropOn(null); setDragId(null); const from = e.dataTransfer.getData('text/plain'); if (chosen.some(c => c.id === from)) { swapPlaces(from, p.id); setSelId(from) } }}>
                          <span style={styles.thumbYear}>{yr}</span>
                          {isKept && <span style={styles.thumbPin} aria-hidden="true">📌</span>}
                        </button>
                      )
                    })}
                    <button style={{ ...styles.thumb, ...styles.plus, ...(canAdd ? {} : styles.plusOff) }} disabled={!canAdd} aria-label="Add a photo" onClick={addPhoto}
                      title={canAdd ? 'Add a photo' : shownCount < maxCount ? 'There are no more photos to add' : `This style and shape fit ${maxCount}`}>+</button>
                  </div>
                  <div>
                    <button style={styles.btn} disabled={!shuffleOk} onClick={shuffleNow}
                      title={shuffleOk ? 'Pick a different set of photos' : chosen.every(p => keptSet.has(p.id)) ? 'Every photo is kept, so there is nothing to shuffle' : 'There is nothing else to pick from'}><Icon name="shuffle" /> Shuffle</button>
                  </div>
                  <div style={styles.muted}>{source === 'years' ? 'Shuffle picks other photos, one per year, always keeping your oldest and newest years.' : source === 'year' ? `Shuffle picks a different few of the photos from ${year}.` : source === 'any' ? 'Shuffle picks a new set from all of this day’s photos. Years with more photos are more likely to appear.' : 'Shuffle picks a different few of the photos you selected.'} Photos you keep (📌) stay where they are.</div>
                  <label style={styles.check} title="Leaves out any photo that is private, friends-only or family-only">
                    <input type="checkbox" checked={publicOnly} onChange={e => choosePublicOnly(e.target.checked)} /> Public photos only
                  </label>
                </>
              )}
            </div>
            {moreBelow && (
              <div style={styles.fade}>
                <button style={styles.more} onClick={() => scrollRef.current?.scrollBy({ top: 240, behavior: 'smooth' })}><Icon name="arrowDown" /> More below</button>
              </div>
            )}
            <div style={styles.dock}>
              {nonPublic > 0 && <div style={styles.warn} title="You’ll be asked before saving, copying or sharing"><Icon name="lock" /> {chosen.length === 1 ? 'This photo isn’t public.' : `${nonPublic} of ${chosen.length} photos ${nonPublic === 1 ? 'isn’t' : 'aren’t'} public.`} Anyone you send this to will see {nonPublic === 1 ? 'it' : 'them'}.</div>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'nowrap' }}>
                <button style={{ ...styles.primary, ...styles.dockBtn }} disabled={loading || ready.length === 0 || !!working} aria-busy={working === 'save'} title="Save the picture as a file" onClick={() => void run('save', save)()}><Icon name="download" /> {working === 'save' ? 'Saving…' : 'Save'}</button>
                <DockMenu label={working === 'copy' ? 'Copying…' : 'Copy'} icon="copy" disabled={ready.length === 0 || !!working} items={[
                  { key: 'image', label: 'Copy picture', disabled: loading, onClick: () => void run('copy', copy)() },
                  { key: 'links', label: 'Copy links', title: 'The photos’ Flickr links as text, to paste next to the picture', onClick: () => void run('copy', copyLinks)() }
                ]} />
                <DockMenu label={working === 'share' ? 'Sharing…' : 'Share'} icon="share" disabled={loading || ready.length === 0 || !!working} items={[
                  { key: 'with', label: onlyYear ? `Picture with link to ${onlyYear}` : 'Picture with links', disabled: !yearLinksAvailable,
                    title: yearLinksAvailable ? (onlyYear ? 'Sends the picture and a link to that day on your Flickr page' : 'Sends the picture and one line per year, each a link to that day on your Flickr page') : tag ? 'Links aren’t available while you’re showing one tag' : 'Sign in to Flickr to include links',
                    onClick: box => void run('share', () => share(box, true))() },
                  { key: 'only', label: 'Picture only', onClick: box => void run('share', () => share(box, false))() }
                ]} />
              </div>
              {note && <div style={styles.muted}>{note}</div>}
            </div>
          </div>
          <div ref={previewRef} style={styles.preview} onPointerDown={e => { if (e.target === e.currentTarget) { setSelId(null); setPicker(null) } }}>
            {loading ? <span style={styles.muted}>Loading the photos…{progress.total > 0 ? ` ${Math.min(progress.done, progress.total)} of ${progress.total}` : ''}</span>
              : picks.length === 0 ? <span style={styles.muted}>{publicOnly ? `None of ${poolName} are public. To use them, turn off Public photos only in step 3 (Photos).` : source === 'year' ? `There are no photos from ${year} to use.` : 'There are no photos from this day to use.'}</span>
              : ready.length === 0 ? <span style={{ ...styles.muted, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>Couldn’t load the photos. Check your internet connection, then click Try again.<button style={styles.btn} onClick={() => { setLoading(true); setAttempt(a => a + 1) }}>Try again</button></span>
              : <canvas ref={canvasRef} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', boxShadow: '0 2px 12px var(--ff-shadow-mid)', cursor: panning ? 'grabbing' : selId ? 'grab' : 'pointer', touchAction: 'none' }}
                  onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onDoubleClick={doubleClick} />}
            {picker && pickerPhoto && (
              <div ref={popRef} tabIndex={-1} style={styles.pop} role="dialog" aria-label={`Replace the ${pickerPhoto.dateTaken.slice(0, 4)} photo`} onKeyDown={keepTabInBox}>
                <div style={styles.popHead}>
                  <span style={{ ...styles.popNow, backgroundImage: `url(${pickerPhoto.thumbUrl})` }} aria-hidden="true" />
                  <b style={{ flex: 1 }}>Replace the {pickerPhoto.dateTaken.slice(0, 4)} photo</b>
                  <button style={styles.btn} onClick={() => setPicker(null)}>Cancel</button>
                  <button style={styles.primary} disabled={!picker.candidate || picker.busy} aria-busy={picker.busy} onClick={() => picker.candidate && void replaceWith(picker.id, picker.candidate)}>{picker.busy ? 'Loading…' : 'Use this one'}</button>
                </div>
                {source !== 'year' && years.length > 1 && (
                  <label style={styles.pinRow}>
                    <span style={styles.label}>Year</span>
                    <select style={{ ...selectCompact, flex: 1, minWidth: 0 }} value={picker.year} onChange={e => setPicker({ ...picker, year: e.target.value, shown: REPLACE_PAGE, candidate: null })}>
                      <option value="all">All years{allLoaded ? ` · ${photoWord(years.reduce((t, y) => t + (replaceCount(y.year) ?? 0), 0))}` : ''}</option>
                      {years.map(y => { const n = replaceCount(y.year); return <option key={y.year} value={y.year} disabled={n === 0 && picker.year !== y.year}>{y.year}{n === null ? '' : n === 0 ? ` · no other ${publicOnly ? 'public ' : ''}photos` : ` · ${photoWord(n)}`}</option> })}
                    </select>
                  </label>
                )}
                {picker.error && <div style={styles.warn} role="alert">{picker.error}</div>}
                <div style={styles.muted}>{others.length === 0 ? `There are no other ${publicOnly ? 'public ' : ''}photos from ${source === 'year' ? year : picker.year === 'all' ? 'this day' : picker.year}.` : 'Click a photo and choose Use this one, or double-click it. Photos already in the picture aren’t shown.'}</div>
                <div style={styles.popGrid} ref={popGridRef}>
                  {others.slice(0, picker.shown).map(p => (
                    <button key={p.id} style={{ ...styles.popThumb, backgroundImage: `url(${p.thumbUrl})`, ...(picker.candidate?.id === p.id ? styles.thumbOn : {}) }}
                      aria-label={photoName(p)} aria-pressed={picker.candidate?.id === p.id}
                      disabled={picker.busy} onClick={() => setPicker({ ...picker, candidate: p, error: '' })} onDoubleClick={() => void replaceWith(picker.id, p)}
                      onKeyDown={e => { if (e.key === 'Enter' && picker.candidate?.id === p.id) { e.preventDefault(); void replaceWith(picker.id, p) } }}
                      onMouseEnter={e => showCard(e, p)} onFocus={e => focusCard(e, p)} onMouseLeave={() => setHover(null)} onBlur={() => setHover(null)}>
                      <span style={styles.thumbYear}>{p.dateTaken.slice(0, 4)}</span>
                      {p.privacy > 0 && <span style={styles.thumbLock} aria-hidden="true"><Icon name="lock" /></span>}
                    </button>
                  ))}
                </div>
                {others.length > picker.shown && (
                  <button style={{ ...styles.btn, alignSelf: 'center' }} onClick={showMore}>
                    Show {Math.min(REPLACE_PAGE, others.length - picker.shown)} more · {(others.length - picker.shown).toLocaleString()} left
                  </button>
                )}
              </div>
            )}
            {selPhoto && !picker && toolAt && !loading && (() => {
              const isKept = keptSet.has(selPhoto.id), half = zoomOpen ? 170 : 160
              const left = Math.min(Math.max(toolAt.x, half + 4), Math.max(half + 4, toolAt.w - half - 4))
              const above = toolAt.top > (zoomOpen ? 100 : 52)   // room above the photo; if not, it sits just inside its top edge
              return (
                <div ref={toolRef} style={{ ...styles.tool, left, top: above ? toolAt.top - 8 : toolAt.top + 8, transform: `translate(-50%, ${above ? '-100%' : '0'})` }}
                  role="toolbar" aria-label={`The ${selPhoto.dateTaken.slice(0, 4)} photo`} onPointerDown={e => e.stopPropagation()}>
                  <div style={styles.toolRow}>
                    <button style={styles.toolBtn} onClick={() => openReplace(selPhoto.id)}>Replace…</button>
                    <button style={styles.toolBtn} disabled={chosen.length <= 1} title={chosen.length <= 1 ? 'A picture needs at least one photo' : 'Take this photo out of the picture'} onClick={() => removePhoto(selPhoto.id)}>Remove</button>
                    <button style={{ ...styles.toolBtn, ...(isKept ? styles.toolOn : {}) }} aria-pressed={isKept} title={isKept ? 'Kept: Shuffle leaves it where it is. Click to let Shuffle change it.' : 'Keep this photo when you shuffle'} onClick={() => toggleKeep(selPhoto.id)}>{isKept ? '📌 Kept' : 'Keep'}</button>
                    <span style={styles.toolSep} />
                    <button style={styles.toolBtn} aria-label="Move left" title="Move it one place left" disabled={selIndex <= 0} onClick={() => moveBy(selPhoto.id, -1)}>◀</button>
                    <button style={styles.toolBtn} aria-label="Move right" title="Move it one place right" disabled={selIndex < 0 || selIndex >= chosen.length - 1} onClick={() => moveBy(selPhoto.id, 1)}>▶</button>
                    <span style={styles.toolSep} />
                    <button style={{ ...styles.toolBtn, ...(zoomOpen ? styles.toolOn : {}) }} aria-pressed={zoomOpen} onClick={() => setZoomOpen(z => !z)}>Zoom</button>
                  </div>
                  {zoomOpen && (
                    <>
                      <div style={styles.toolRow}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>Zoom
                          <input type="range" min={100} max={MAX_ZOOM * 100} step={5} value={Math.round((crops[selPhoto.id]?.zoom ?? 1) * 100)} onChange={e => setZoom(Number(e.target.value) / 100)} aria-label="Zoom" style={{ width: 120 }} />
                          <span style={{ minWidth: 36 }}>{Math.round((crops[selPhoto.id]?.zoom ?? 1) * 100)}%</span>
                        </label>
                        <button style={styles.toolBtn} disabled={!crops[selPhoto.id]} onClick={resetCrop}>Reset</button>
                      </div>
                      <span style={styles.muted}>Drag the photo in the picture to move it in its frame.</span>
                    </>
                  )}
                </div>
              )
            })()}
          </div>
        </div>
        {hover && createPortal(
          <div style={{ ...styles.zoomCard, left: Math.max(8, Math.min(hover.left, window.innerWidth - 300)), top: Math.max(8, Math.min(hover.top, window.innerHeight - 320)) }} aria-hidden="true">
            <img src={cache.current.get(hover.p.id)?.src ?? hover.p.thumbUrl.replace(/_[a-z]\.jpg$/, '_n.jpg')} alt="" style={styles.zoomImg} />
            {hover.p.title && <div style={styles.zoomTitle}>{hover.p.title}</div>}
            <div style={styles.muted}>{takenLine(hover.p.dateTaken) || hover.p.dateTaken.slice(0, 4)}</div>
          </div>,
          document.body
        )}
</Dialog>
  )
}

// A button in the dock that opens a short menu upward (Copy, Share). Items get the button's box, so the Mac share sheet can open under it.
interface DockItem { key: string; label: string; onClick: (box: DOMRect) => void; disabled?: boolean; title?: string }
function DockMenu({ label, icon, items, disabled }: { label: string; icon: string; items: DockItem[]; disabled?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false) } }
    const onDown = (e: MouseEvent): void => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown)
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('mousedown', onDown) }
  }, [open])
  return (
    <div ref={wrap} style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex' }}>
      <button style={{ ...styles.btn, ...styles.dockBtn }} disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name={icon} /> {label} <Icon name="chevronDown" />
      </button>
      {open && (
        <div role="menu" data-dock-menu style={styles.dockMenu}>
          {items.map(it => (
            <button key={it.key} role="menuitem" style={{ ...styles.dockItem, ...(it.disabled ? { opacity: 0.5, cursor: 'default' } : {}) }} disabled={it.disabled} title={it.title}
              onClick={() => { const box = wrap.current?.getBoundingClientRect(); setOpen(false); if (box) it.onClick(box) }}>{it.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

// A drawing of an arrangement, made from the same layout code as the picture, for the photos and shape you have now
function ArrangeIcon({ layout, n, cw, ch, years, width = 26, height = 18 }: { layout: Layout; n: number; cw: number; ch?: number; years: string[]; width?: number; height?: number }): React.JSX.Element {
  const cells = cellsFor(layout, n, cw, ch, years)
  return (
    <svg width={width} height={height} viewBox={`0 0 ${cw} ${cells.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true" style={{ flexShrink: 0 }}>
      {cells.rects.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={cw * 0.015} fill="currentColor" fillOpacity={0.25} stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
      {cells.heads.map((h, i) => <rect key={`h${i}`} x={h.x} y={h.y + 6} width={cw * 0.3} height={cw * 0.04} fill="var(--ff-pink)" />)}
    </svg>
  )
}

// A drawing of a shape: a box with that proportion (a dashed one for Auto)
function ShapeIcon({ w, h }: { w: number; h: number }): React.JSX.Element {
  const a = w === 0 ? 0.8 : w / h
  const bw = a >= 1 ? 22 : 22 * a, bh = a >= 1 ? 22 / a : 22
  return (
    <svg width={26} height={26} viewBox="0 0 26 26" aria-hidden="true">
      <rect x={13 - bw / 2} y={13 - bh / 2} width={bw} height={bh} rx={2} fill="currentColor" fillOpacity={0.25} stroke="currentColor" strokeDasharray={w === 0 ? '3 2' : undefined} />
    </svg>
  )
}

// The FlickrFetch wave in a style's small preview: the same three layers as the picture, blue to pink
function PreviewWave({ top, height, ghost = false }: { top: string; height: string; ghost?: boolean }): React.JSX.Element {
  const id = useId()
  const wave = (base: number, amp: number, freq: number, phase: number): string => {
    let d = 'M0 20'
    for (let x = 0; x <= 100; x += 4) d += ` L${x} ${(20 * (base + amp * Math.sin((x / 100) * Math.PI * 2 * freq + phase))).toFixed(2)}`
    return `${d} L100 20 Z`
  }
  return (
    <svg style={{ position: 'absolute', left: 0, top, width: '100%', height, ...(ghost ? { opacity: GHOST, maskImage: 'linear-gradient(transparent, black 45%, black 70%, transparent)' } : {}) }} viewBox="0 0 100 20" preserveAspectRatio="none">
      <defs><linearGradient id={id}><stop offset="0" style={{ stopColor: 'var(--ff-blue)' }} /><stop offset="1" style={{ stopColor: 'var(--ff-pink)' }} /></linearGradient></defs>
      <path d={wave(0.36, 0.2, 1.1, 0.6)} fill={`url(#${id})`} opacity={0.22} />
      <path d={wave(0.52, 0.18, 1.6, 2.4)} fill={`url(#${id})`} opacity={0.3} />
      <path d={wave(0.7, 0.14, 1.3, 4.1)} fill={`url(#${id})`} opacity={0.45} />
    </svg>
  )
}

// A small preview of a look, made from the chosen photos and the look's own colors
function LookPreview({ look, theme, thumbs }: { look: Frame; theme: ReturnType<typeof lookTheme>; thumbs: string[] }): React.JSX.Element {
  const photo = (i: number): React.CSSProperties => ({ backgroundImage: thumbs.length ? `url(${thumbs[i % thumbs.length]})` : undefined, backgroundColor: 'var(--ff-warm)', backgroundSize: 'cover', backgroundPosition: 'center' })
  const slots = [[10, 18], [52, 18], [10, 56], [52, 56]]
  const tilt = [-3, 2.5, 2, -2.5]
  return (
    <span style={{ position: 'relative', display: 'block', width: '100%', aspectRatio: '3 / 2', background: theme.bg, borderRadius: 6, overflow: 'hidden' }} aria-hidden="true">
      {look === 'brand' && <><PreviewWave top="0" height="12%" ghost /><PreviewWave top="88%" height="12%" /></>}
      <i style={{ position: 'absolute', left: '10%', right: '10%', top: '8%', height: 2, background: theme.rule }} />
      {slots.map(([x, y], i) => look === 'polaroid' ? (
        <i key={i} style={{ position: 'absolute', left: `${x}%`, top: `${y - 6}%`, width: '38%', height: '46%', background: 'var(--ff-white)', boxShadow: '0 1px 3px var(--ff-shadow-mid)', transform: `rotate(${tilt[i]}deg)` }}>
          <b style={{ position: 'absolute', left: '8%', right: '8%', top: '8%', bottom: '24%', ...photo(i) }} />
        </i>
      ) : (
        <i key={i} style={{ position: 'absolute', left: `${x + (look === 'film' ? 4 : 0)}%`, top: `${y}%`, width: '36%', height: '30%', border: look === 'gallery' ? '1px solid color-mix(in srgb, var(--ff-white) 35%, transparent)' : undefined, ...photo(i) }}>
          <b style={{ position: 'absolute', left: 0, bottom: '10%', width: '40%', height: '20%', background: theme.tab }} />
        </i>
      ))}
      {look === 'film' && [0, 1, 2, 3, 4, 5, 6].map(n => (
        <React.Fragment key={n}>
          <i style={{ position: 'absolute', left: '3%', top: `${6 + n * 13}%`, width: '4%', height: '6%', background: theme.fg, opacity: 0.3 }} />
          <i style={{ position: 'absolute', right: '3%', top: `${6 + n * 13}%`, width: '4%', height: '6%', background: theme.fg, opacity: 0.3 }} />
        </React.Fragment>
      ))}
    </span>
  )
}

const styles: Record<string, React.CSSProperties> = {
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid var(--ff-border)' },
  x: { background: 'none', border: 'none', fontSize: 16, cursor: 'pointer', color: 'var(--ff-text-secondary)' },
  body: { flex: 1, minHeight: 0, display: 'flex', gap: 16, padding: 16 },
  controls: { width: 316, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 },
  pinned: { display: 'flex', flexDirection: 'column', gap: 6, background: 'var(--ff-white)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 8 },
  pinRow: { display: 'flex', alignItems: 'center', gap: 8 },
  tabs: { display: 'flex', gap: 4 },
  tab: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, border: 'none', background: 'none', color: 'var(--ff-text-secondary)', cursor: 'pointer', padding: '4px 0', borderBottom: '2px solid var(--ff-border)', fontSize: 12 },
  tabOn: { color: 'var(--ff-navy)', fontWeight: 700, borderBottom: '2px solid var(--ff-pink)' },   // a whole border, never borderColor: React leaves the old colour behind when a longhand is switched back off
  tabNum: { width: 20, height: 20, borderRadius: 50, background: 'var(--ff-border)', color: 'var(--ff-text)', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  tabNumOn: { background: 'var(--ff-navy)', color: 'var(--ff-white)' },
  lookGrid: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 },
  look: { ...quietBtn, border: '1px solid var(--ff-line-strong)', background: 'var(--ff-white)', borderRadius: 8, padding: 6, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, color: 'var(--ff-text)' },
  lookOn: { border: '1px solid var(--ff-pink)', boxShadow: 'inset 0 0 0 1px var(--ff-pink)', color: 'var(--ff-pink-action)' },
  shapeGrid: { display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 },
  shapeName: { fontSize: 11, color: 'var(--ff-text-secondary)' },
  shapeBtn: { ...quietBtn, border: '1px solid var(--ff-line-strong)', background: 'var(--ff-white)', borderRadius: 8, padding: '6px 2px', fontSize: 12, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, cursor: 'pointer', color: 'var(--ff-text)' },
  cardGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 },
  arrCard: { ...quietBtn, border: '1px solid var(--ff-line-strong)', background: 'var(--ff-white)', borderRadius: 8, padding: '6px 8px 8px', display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left', cursor: 'pointer', color: 'var(--ff-text)', minWidth: 0 },
  arrPic: { background: 'var(--ff-warm)', borderRadius: 6, height: 46, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  scroll: { flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, paddingRight: 6, paddingBottom: 8 },
  dock: { flexShrink: 0, borderTop: '1px solid var(--ff-border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 8 },
  fade: { flexShrink: 0, height: 36, marginTop: -36, marginRight: 6, pointerEvents: 'none', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 2, background: 'linear-gradient(to bottom, transparent, var(--ff-cream))' },
  more: { ...pillBtn, pointerEvents: 'auto', boxShadow: '0 1px 4px var(--ff-shadow-soft)' },
  chipDraw: { padding: '4px 8px', display: 'inline-flex', alignItems: 'center', gap: 6 },
  dockBtn: { flex: 1, minWidth: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, whiteSpace: 'nowrap', padding: '6px 8px' },
  dockMenu: { position: 'absolute', bottom: 'calc(100% + 4px)', left: 0, zIndex: 'var(--ff-z-menu)', minWidth: 200, background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: 8, boxShadow: '0 4px 16px var(--ff-shadow-soft)', padding: 4, display: 'flex', flexDirection: 'column', gap: 2 },
  dockItem: { display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', borderRadius: 6, padding: '6px 8px', fontSize: 13, color: 'var(--ff-text)', cursor: 'pointer' },
  num: { flexShrink: 0, width: 20, height: 20, borderRadius: '50%', background: 'var(--ff-navy)', color: 'var(--ff-white)', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 0 },
  preview: { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ece8e1', borderRadius: 8, padding: 12, overflow: 'hidden', position: 'relative' },
  strip: { display: 'flex', gap: 4, flexWrap: 'wrap' },
  thumb: { position: 'relative', width: 60, height: 60, padding: 0, border: '2px solid transparent', borderRadius: 4, cursor: 'grab', backgroundSize: 'cover', backgroundPosition: 'center', backgroundColor: 'var(--ff-warm)' },   // the small photos can be dragged
  thumbOn: { border: '2px solid var(--ff-pink)', boxShadow: '0 0 0 2px var(--ff-pink)' },
  thumbDrop: { border: '2px solid var(--ff-blue)', boxShadow: '0 0 0 2px var(--ff-blue)' },   // where a dragged photo will land: a full blue ring, not a faint dashed line
  thumbDragging: { opacity: 0.4 },
  thumbPin: { position: 'absolute', right: 2, top: 2, fontSize: 11, lineHeight: 1, background: 'var(--ff-white)', borderRadius: 50, padding: 2 },
  thumbLock: { position: 'absolute', right: 2, top: 2, display: 'flex', background: 'var(--ff-white)', color: 'var(--ff-text)', borderRadius: 50, padding: 2 },
  plus: { display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24, color: 'var(--ff-text-secondary)', background: 'var(--ff-white)', border: '2px dashed var(--ff-line-strong)', cursor: 'pointer' },
  plusOff: { opacity: 0.45, cursor: 'default' },
  popNow: { width: 36, height: 36, flexShrink: 0, borderRadius: 4, backgroundSize: 'cover', backgroundPosition: 'center', backgroundColor: 'var(--ff-warm)' },
  popHead: { position: 'sticky', top: -12, zIndex: 1, margin: '-12px -12px 0', padding: 12, background: 'var(--ff-white)', borderBottom: '1px solid var(--ff-border)', display: 'flex', alignItems: 'center', gap: 8 },
  zoomCard: { position: 'fixed', zIndex: 'var(--ff-z-hover)', width: 'max-content', maxWidth: 280, pointerEvents: 'none', background: 'var(--ff-white)', border: '1px solid var(--ff-border)', borderRadius: 8, boxShadow: '0 6px 20px var(--ff-shadow-mid)', padding: 6, display: 'flex', flexDirection: 'column', gap: 4 },
  zoomTitle: { fontSize: 12, fontWeight: 700, color: 'var(--ff-text)' },
  zoomImg: { display: 'block', maxWidth: 268, maxHeight: 268, objectFit: 'contain', borderRadius: 4 },
  thumbYear: { position: 'absolute', left: 2, bottom: 2, fontSize: 11, fontWeight: 700, lineHeight: '14px', padding: '0 4px', borderRadius: 8, color: 'var(--ff-white)', background: 'var(--ff-badge-bg)' },   // a dark pill, readable on a bright photo (#467)
  pop: { outline: 'none', position: 'absolute', left: 12, top: 12, zIndex: 'var(--ff-z-sticky)', width: 'min(560px, calc(100% - 24px))', maxHeight: 'calc(100% - 24px)', overflowY: 'auto', background: 'var(--ff-white)', border: '1px solid var(--ff-border)', borderRadius: 12, boxShadow: '0 6px 20px var(--ff-shadow-mid)', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 },
  popGrid: { display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 },
  popThumb: { position: 'relative', aspectRatio: '1', padding: 0, border: '2px solid transparent', borderRadius: 4, cursor: 'pointer', backgroundSize: 'cover', backgroundPosition: 'center', backgroundColor: 'var(--ff-warm)' },
  tool: { position: 'absolute', zIndex: 'var(--ff-z-sticky)', background: 'var(--ff-white)', border: '1px solid var(--ff-border)', borderRadius: 8, boxShadow: '0 6px 20px var(--ff-shadow-mid)', padding: 4, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, fontSize: 13, whiteSpace: 'nowrap' },
  toolRow: { display: 'flex', alignItems: 'center', gap: 2 },
  toolBtn: { ...quietBtn, border: 'none', background: 'none', padding: '4px 8px', fontSize: 13 },
  toolOn: { background: 'var(--ff-warm)' },
  toolSep: { width: 1, height: 18, background: 'var(--ff-border)', margin: '0 2px' },
  group: { display: 'flex', flexDirection: 'column', gap: 6 },
  label: { fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ff-text-secondary)' },
  muted: { fontSize: 12, color: 'var(--ff-text-secondary)' },
  chips: { display: 'flex', gap: 6, flexWrap: 'wrap' },
  chip: { ...kitChip },
  chipOn: { ...selectedOn },
  step: { ...quietBtn, width: 28, height: 28, padding: 0, fontSize: 16 },
  check: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--ff-text)' },
  warn: { background: '#fff7e6', border: '1px solid #f5d28b', borderRadius: 8, padding: '8px 8px', fontSize: 12 },
  primary: { ...primaryBtn },
  btn: { ...quietBtn, padding: '6px 12px' }
}
