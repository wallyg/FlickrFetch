import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import BatchEditButton from './BatchEditButton'
import EditTagCard, { type EditTagStart } from './EditTagCard'
import EditTextCard, { type EditTextStart } from './EditTextCard'
import { useTextNews } from '../ui/textBus'
import { textFieldOf } from '../../shared/textEdit'
import TagMenu from './TagMenu'
import { NotFlaggedPill } from './NotFlagged'
import PhotoPeek from './PhotoPeek'
import { forgetOverview } from './LibraryOverview'
import { planLine, cutLong } from '../../shared/planLine'
import { ruleById } from '../../shared/cleanupRules'
import { planChanged, usePlanChanged } from '../ui/planBus'
import { editStart, counted, typedPhotos } from '../ui/tagFinding'
import { quietBtn, primaryBtn, selectedOn, linkBtn, headingCard } from '../ui/kit'
import type { AlbumFitPhoto, AuditOdd, AuditPlanRow, HealthPlan, HealthPlanGroup, HealthPlanItem, PlanReport, TagMode } from '../../shared/types'

// The Plan button in the Health Check toolbar and the box under it: everything you have parked to fix, from the photo, album and tag lists.
// Photos and albums are grouped by check (#343); each tag fix is its own line, since each is a different change. Edit tag… and, on title and
// description lines, Edit (#337) are what can change Flickr from here, and each shows what will change first.

interface Props {
  active: boolean       // the button shows on the Photos, Albums and Tags reports
  refreshKey: number    // changes when the library is rescanned or a check is switched
  onViewPhotos: (tags: string[], mode: TagMode) => void
}

const CONFIRM_OVER = 5   // removing a bigger group than this asks once more
const n = (count: number, unit: string): string => `${count.toLocaleString()} ${unit}${count === 1 ? '' : 's'}`

export default function PlanBox({ active, refreshKey, onViewPhotos }: Props): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [tags, setTags] = useState<AuditPlanRow[]>([])
  const [health, setHealth] = useState<HealthPlan>({ groups: [], total: 0 })
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [asking, setAsking] = useState('')                          // the group waiting for a second press before it is removed
  const [editCard, setEditCard] = useState<EditTagStart | null>(null)
  const [textCard, setTextCard] = useState<EditTextStart | null>(null)   // one photo's title and description (#337)
  const [typedView, setTypedView] = useState<{ photos: AlbumFitPhoto[]; name: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const planRef = useRef<HTMLSpanElement>(null)
  const [planLeft, setPlanLeft] = useState(0)   // where the Plan box sits across from its button, kept inside the window on both sides (#326)
  const request = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    const mine = ++request.current
    try {
      const [t, h] = await Promise.all([window.flickrAPI.getAuditPlan(), window.flickrAPI.getHealthPlan()])
      if (mine !== request.current) return
      setTags(t); setHealth(h); setFailed(false)
    } catch { if (mine === request.current) setFailed(true) }
  }, [])

  useEffect(() => { if (active) void load(); else { setOpen(false); setAsking('') } }, [active, refreshKey, load])
  usePlanChanged(['tags', 'photos', 'albums'], () => { void load() })
  useTextNews(n => { if (active && open && n.text) void load() })   // a new title shows on its line at once, while the box is open (the list's own change message covers the rest)
  // Odd spellings counted while the box is open change its lines
  useEffect(() => window.flickrAPI.onOddCountProgress(s => { if (!s.running) void load() }), [load])

  // The box hangs from its button; a click elsewhere or Esc closes it
  useEffect(() => {
    if (!open) return
    // a click inside a photo viewer opened from a plan line (a garbled tag's photos) is not a click away: closing the box would close the viewer with it
    const away = (e: MouseEvent): void => { if (planRef.current && !planRef.current.contains(e.target as Node) && !(e.target as Element).closest?.('[data-ff-viewer]')) setOpen(false) }
    // Heard first (capture) and marked handled, so the same Esc doesn't also clear the rows selected in the list behind (3.30 review)
    // A photo viewer or a box opened from a plan line takes its own Esc first
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !document.querySelector('[data-ff-viewer], [data-dialog]')) { e.preventDefault(); setOpen(false) } }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc, true) }
  }, [open])

  // The Plan box is 600 px wide and hangs from its button. In a narrow window the toolbar wraps and the button sits at the left, so it is placed by where the button is, not pinned to the button's right edge (#326)
  useLayoutEffect(() => {
    if (!open || !planRef.current) return
    const place = (): void => {
      const r = planRef.current?.getBoundingClientRect()
      if (!r) return
      const w = Math.min(600, window.innerWidth - 48)
      setPlanLeft(Math.min(Math.max(r.right - w, 16), window.innerWidth - w - 16) - r.left)
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  const changed = async (): Promise<void> => { forgetOverview(); await load(); planChanged('box') }
  const removeTag = async (p: AuditPlanRow): Promise<void> => { await window.flickrAPI.setAuditStatus({ tag: p.tag, category: p.category, status: 'open' }); await changed() }
  const removeItem = async (g: HealthPlanGroup, id: string): Promise<void> => { await window.flickrAPI.setPlanItems({ report: g.report, condition: g.condition, ids: [id], status: 'open' }); await changed() }
  const removeGroup = async (g: HealthPlanGroup): Promise<void> => {
    const key = `${g.report}:${g.condition}`
    if (g.count > CONFIRM_OVER && asking !== key) { setAsking(key); return }
    setAsking('')
    await window.flickrAPI.removePlanGroup(g.report, g.condition); await changed()
  }
  const showTyped = (tag: string, odd: AuditOdd): void => { void typedPhotos(tag, odd).then(v => { if (v.photos.length) setTypedView(v) }).catch(() => undefined) }
  const toggle = (key: string): void => setExpanded(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next })

  const total = tags.length + health.total
  const textStart = (g: HealthPlanGroup, item: HealthPlanItem): EditTextStart => {
    const field = textFieldOf(g.condition) ?? 'title'
    return { target: { photoId: item.id, title: item.title, thumbUrl: item.thumbUrl }, focus: field, offerTitle: field === 'title' }
  }
  // What this plan can fix without leaving FlickrFetch, said once at the top
  const texts = health.groups.some(g => g.report === 'photos' && textFieldOf(g.condition))
  const here = tags.length && texts ? 'tags can also be fixed here, with Edit tag…, and titles and descriptions with Edit'
    : tags.length ? 'tags can also be fixed here, with Edit tag…' : texts ? 'titles and descriptions can also be fixed here, with Edit' : ''

  const removeButtons = (g: HealthPlanGroup, key: string): React.JSX.Element => (
    <span style={styles.right}>
      {asking === key && <button style={styles.secondaryBtn} onClick={() => setAsking('')}>Keep them</button>}
      <button style={styles.secondaryBtn} onClick={() => void removeGroup(g)}>{asking === key ? `Yes, remove all ${g.count.toLocaleString()}` : g.count === 1 ? 'Remove from plan' : 'Remove these from plan'}</button>
    </span>
  )

  const group = (g: HealthPlanGroup): React.JSX.Element => {
    const key = `${g.report}:${g.condition}`
    const isOpen = expanded.has(key)
    return (
      <div key={key} style={styles.planRow}>
        <div style={styles.head}>
          <button style={styles.group} aria-expanded={isOpen} onClick={() => toggle(key)}>
            <span aria-hidden style={styles.chev}><Icon name={isOpen ? 'chevronDown' : 'chevronRight'} /></span>
            <span style={styles.planText}>{g.name} · {n(g.count, g.unit)}{g.unflagged > 0 ? ` · ${g.unflagged.toLocaleString()} no longer flagged` : ''}</span>
          </button>
          {!g.organizer && removeButtons(g, key)}
        </div>
        {g.organizer && (
          <div style={styles.planActs}>
            <BatchEditButton inline key={`${key}|${g.count}`} style={styles.fixBtn} label={g.count === 1 ? "Open it in Flickr's organizer" : `Open all ${g.count.toLocaleString()} in Flickr's organizer`} getIds={() => window.flickrAPI.getPlanPhotoIds(g.report, g.condition)} />
            {removeButtons(g, key)}
          </div>
        )}
        {isOpen && (
          <div style={styles.kids}>
            {g.items.map(item => (
              <div key={item.id} style={styles.kid}>
                {item.thumbUrl ? <img src={item.thumbUrl} alt="" loading="lazy" style={styles.thumb} /> : <span style={styles.thumb} />}
                <span style={styles.kidText} title={item.title}>{cutLong(item.title)}</span>
                {item.unflagged && <NotFlaggedPill />}
                {g.condition === 'missing' && <BatchEditButton inline key={item.id} style={styles.fixBtn} label="Open the photos in Flickr's organizer" getIds={() => window.flickrAPI.getAlbumFitPhotoIds(item.id)} />}
                {g.report === 'photos' && textFieldOf(g.condition) && <button style={styles.link} aria-label={`Edit ${item.title}`} onClick={() => { setOpen(false); setTextCard(textStart(g, item)) }}>Edit</button>}
                <button style={styles.link} onClick={() => window.flickrAPI.openExternal(item.flickrUrl)}>Open on Flickr <Icon name="external" /></button>
                <button style={styles.link} aria-label={`Remove ${item.title} from plan`} onClick={() => void removeItem(g, item.id)}>Remove</button>
              </div>
            ))}
            {g.count > g.items.length && <div style={styles.muted}>Showing {g.items.length} of {g.count.toLocaleString()}. The In plan list under {g.report === 'photos' ? 'Photos' : 'Albums'} has them all.</div>}
          </div>
        )}
      </div>
    )
  }

  const section = (report: PlanReport, title: string): React.JSX.Element | null => {
    const mine = health.groups.filter(g => g.report === report)
    if (!mine.length) return null
    return <><div style={styles.section}>{title} · {mine.reduce((a, g) => a + g.count, 0).toLocaleString()}</div>{mine.map(group)}</>
  }

  const panel = open && (
    <div style={{ ...styles.planPop, left: planLeft }} role="dialog" aria-label="Your plan">
      <div style={styles.planTitle}>Your plan{total > 0 ? ` · ${total.toLocaleString()} to do on Flickr` : ''}</div>
      {failed ? <div style={styles.muted}>Couldn&apos;t load your plan. <button style={styles.link} onClick={() => void load()}>Try again</button></div>
        : total === 0 ? <div style={styles.muted}>Your plan is empty. Press Add to plan on a row to start it.</div> : (
          <>
            <div style={{ ...styles.muted, marginBottom: 6 }}>
              Fix these on Flickr{here ? ` (${here})` : ''}. After an Update, the ones you have done drop off this list by themselves.
            </div>
            {section('photos', 'Photos')}
            {section('albums', 'Albums')}
            {tags.length > 0 && <div style={styles.section}>Tags · {tags.length.toLocaleString()}</div>}
            {tags.map(p => (
              <div key={`${p.category}|${p.tag}`} style={styles.planRow}>
                <div style={styles.planLine}>
                  <span style={{ color: 'var(--ff-text-muted)' }}>○</span>
                  <span style={styles.planText} title={p.line}>{planLine(p.display, p.replacement, p.count, p.category, true, !!p.odd && p.odd.unread > 0)}</span>
                </div>
                <div style={styles.planActs}>
                  <span style={styles.planType} title="The kind of problem this came from">{ruleById(`tags:${p.category}`)?.name ?? p.category}</span>
                  {p.unflagged && <NotFlaggedPill />}
                  {p.category === 'missing'
                    ? <BatchEditButton label={`Add "${cutLong(p.display, 30)}" in Flickr's organizer`} style={styles.primaryBtn} getIds={() => window.flickrAPI.getAuditPhotoIds(p.tag, 'missing')} />
                    : <>
                      {!(p.odd && p.odd.unread === 0 && p.odd.found === 0) && <button style={styles.primaryBtn} title="Change this tag on your photos on Flickr, with the fix filled in. You see what will change first." onClick={() => { setOpen(false); setEditCard(editStart(p, p.replacement)) }}>Edit tag…</button>}
                      <TagMenu where="health" tag={p.display} flickrUrl={p.flickrUrl} onShow={() => { setOpen(false); if (counted(p.odd)) showTyped(p.tag, p.odd); else onViewPhotos([p.display], 'any') }} getIds={() => window.flickrAPI.getAuditPhotoIds(p.tag, p.category)} />
                    </>}
                  <button style={{ ...styles.secondaryBtn, marginLeft: 'auto' }} onClick={() => void removeTag(p)}>Remove from plan</button>
                </div>
              </div>
            ))}
            <div style={styles.footer}>
              <button style={styles.secondaryBtn} onClick={async () => { await window.flickrAPI.copyPlan(); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>{copied ? <><Icon name="check" /> Copied</> : 'Copy as checklist'}</button>
              <button style={styles.secondaryBtn} onClick={async () => { setSaved(await window.flickrAPI.savePlanCsv()) }}>Save as spreadsheet</button>
              {saved && <><span style={styles.muted}>Saved to {saved.split('/').pop()}</span><button style={styles.viewBtn} onClick={() => window.flickrAPI.showInFinder(saved)}>Show in Finder</button></>}
            </div>
          </>
        )}
    </div>
  )

  return (
    <>
      {textCard && <EditTextCard {...textCard} onClose={() => { setTextCard(null); void changed() }} />}
      {editCard && <EditTagCard initialFrom={editCard.from} initialTo={editCard.to} startDeleting={editCard.deleting} onlyPhoto={editCard.photo} typed={editCard.typed} onClose={() => setEditCard(null)} />}
      {typedView && <PhotoPeek photos={typedView.photos} start={0} sourceName={typedView.name} onClose={() => setTypedView(null)} />}
      {active && (
        <span ref={planRef} style={{ position: 'relative', display: 'inline-flex' }}>
          <button
            style={{ ...styles.planBtn, display: 'inline-flex', alignItems: 'center', gap: 6, ...(open ? selectedOn : {}) }}
            aria-expanded={open}
            onClick={() => { setAsking(''); if (!open) void load(); setOpen(o => !o) }}
          >
            Plan{total > 0 && <b style={styles.planBadge}>{total.toLocaleString()}</b>}
          </button>
          {panel}
        </span>
      )}
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  primaryBtn: { ...primaryBtn },
  secondaryBtn: { ...quietBtn },
  fixBtn: { ...quietBtn, border: '1px solid var(--ff-blue)', color: 'var(--ff-blue)', fontWeight: 700 },
  planBtn: { ...quietBtn, padding: '4px 12px' },
  viewBtn: { ...linkBtn, whiteSpace: 'nowrap', marginLeft: 'auto' },
  link: { ...linkBtn, whiteSpace: 'nowrap' },
  planPop: { position: 'absolute', top: 'calc(100% + 6px)', width: 600, maxWidth: 'calc(100vw - 48px)', maxHeight: '62vh', overflowY: 'auto', background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: 12, boxShadow: '0 10px 30px var(--ff-shadow-mid)', padding: '12px 16px', zIndex: 'var(--ff-z-menu)' },
  planBadge: { background: 'var(--ff-pink-action)', color: 'var(--ff-white)', borderRadius: 8, padding: '0 6px', fontSize: 12, fontWeight: 700 },
  planTitle: { ...headingCard, marginBottom: 4 },
  section: { fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--ff-navy)', margin: '12px 0 4px' },
  planType: { fontSize: 11, borderRadius: 8, padding: '0px 8px', background: 'var(--ff-tint)', color: 'var(--ff-pink-action)', whiteSpace: 'nowrap' },
  planRow: { padding: '8px 0', borderTop: '1px solid var(--ff-border)' },
  planActs: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6, paddingLeft: 16 },
  planLine: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, fontSize: 13, padding: '2px 0', color: 'var(--ff-text)' },
  planText: { flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' },   // a long tag wraps inside its own room instead of being squeezed beside the badge and buttons (#321)
  head: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  group: { display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 240px', minWidth: 0, textAlign: 'left', background: 'none', border: 'none', padding: '2px 0', fontSize: 13, fontWeight: 700, color: 'var(--ff-text)', cursor: 'pointer' },
  chev: { flex: 'none', alignSelf: 'center', display: 'inline-flex', color: 'var(--ff-text-secondary)' },
  right: { marginLeft: 'auto', display: 'inline-flex', gap: 6, flexWrap: 'wrap' },
  kids: { margin: '8px 0 0 16px', paddingLeft: 8, borderLeft: '2px solid var(--ff-border)', display: 'flex', flexDirection: 'column', gap: 6 },
  kid: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13, color: 'var(--ff-text)' },
  thumb: { width: 32, height: 32, borderRadius: 4, objectFit: 'cover', background: 'var(--ff-border)', flex: 'none' },
  kidText: { flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere' },
  footer: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap', borderTop: '1px solid var(--ff-border)', paddingTop: 8 }
}
