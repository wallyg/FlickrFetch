import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import BatchEditButton from './BatchEditButton'
import EditTagCard, { type EditTagStart } from './EditTagCard'
import EditPair, { flickrStart, limitLine } from './EditPair'
import RenameCard, { type FlickrEditStart } from './RenameCard'
import AddTagCard from './AddTagCard'
import EditTextCard, { type EditTextStart } from './EditTextCard'
import { useTextNews } from '../ui/textBus'
import { textFieldOf } from '../../shared/textEdit'
import TagMenu from './TagMenu'
import { organizerLabel } from './SelectBar'
import PhotoPeek from './PhotoPeek'
import { forgetOverview } from './LibraryOverview'
import { planLine, cutLong } from '../../shared/planLine'
import { ruleById } from '../../shared/cleanupRules'
import { planChanged, usePlanChanged } from '../ui/planBus'
import { editStart, counted, typedPhotos } from '../ui/tagFinding'
import { quietBtn, primaryBtn, selectedOn, linkBtn, headingCard } from '../ui/kit'
import type { AlbumFitPhoto, AuditCategory, AuditOdd, AuditPlanRow, HealthPlan, HealthPlanGroup, HealthPlanItem, PlanClearToken, PlanDone, PlanReport, TagMode } from '../../shared/types'
import { DONE_UNFLAGGED_NOTE } from '../../shared/planLine'

// The Plan button in the Health Check toolbar and the box under it: everything you have parked to fix, from the photo, album and tag lists.
// Photos and albums are grouped by check (#343); each tag fix is its own line, since each is a different change. Edit in FlickrFetch… and, on title and
// description lines, Edit (#337) are what can change Flickr from here, and each shows what will change first.

interface Props {
  active: boolean       // the button shows on the Photos, Albums and Tags reports
  refreshKey: number    // changes when the library is rescanned or a check is switched
  onViewPhotos: (tags: string[], mode: TagMode) => void
}

const CONFIRM_OVER = 5   // removing a bigger group than this asks once more
const n = (count: number, unit: string): string => `${count.toLocaleString()} ${unit}${count === 1 ? '' : 's'}`

// A photo or an album's cover; an album with no cover, a photo that's gone from Flickr, or a tag has its icon instead of a blank square (#637)
function PlanPicture({ url, album, tag }: { url?: string; album?: boolean; tag?: boolean }): React.JSX.Element {
  const [broken, setBroken] = useState(false)
  if (url && !broken) return <img src={url} alt="" loading="lazy" style={styles.thumb} onError={() => setBroken(true)} />
  return <span aria-hidden style={{ ...styles.thumb, ...styles.noThumb }}><Icon name={album ? 'album' : tag ? 'tag' : 'photo'} size={18} /></span>
}

export default function PlanBox({ active, refreshKey, onViewPhotos }: Props): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [tags, setTags] = useState<AuditPlanRow[]>([])
  const [health, setHealth] = useState<HealthPlan>({ groups: [], total: 0 })
  const [done, setDone] = useState<PlanDone>({ items: [], total: 0 })   // the Done group (3.37, #620)
  const [cleared, setCleared] = useState<{ token: PlanClearToken; count: number } | null>(null)   // Clear done just pressed: Undo shows for a few seconds
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const titleRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [asking, setAsking] = useState('')                          // the group waiting for a second press before it is removed
  const [editCard, setEditCard] = useState<EditTagStart | null>(null)
  const [flickrCard, setFlickrCard] = useState<FlickrEditStart | null>(null)
  const [adding, setAdding] = useState<{ tag: string; display: string; category: 'missing' | 'placetag'; ids: string[] } | null>(null)   // Add tag (#412)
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
      const [t, h, d] = await Promise.all([window.flickrAPI.getAuditPlan(), window.flickrAPI.getHealthPlan(), window.flickrAPI.getPlanDone()])
      if (mine !== request.current) return
      setTags(t); setHealth(h); setDone(d); setFailed(false)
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
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !document.querySelector('[data-ff-viewer], [data-dialog]')) { e.preventDefault(); setOpen(false); buttonRef.current?.focus() } }   // focus goes back to Plan (Clara P8)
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
  const removeItem = async (g: HealthPlanGroup, item: HealthPlanItem): Promise<void> => { await window.flickrAPI.setPlanItems({ report: g.report, condition: g.condition, ids: item.ids ?? [item.id], status: 'open' }); await changed() }
  const removeGroup = async (g: HealthPlanGroup): Promise<void> => {
    const key = `${g.report}:${g.condition}`
    if (g.count > CONFIRM_OVER && asking !== key) { setAsking(key); return }
    setAsking('')
    await window.flickrAPI.removePlanGroup(g.report, g.condition); await changed()
  }
  const showTyped = (tag: string, odd: AuditOdd, category?: AuditCategory): void => { void typedPhotos(tag, odd, category).then(v => { if (v.photos.length) setTypedView(v) }).catch(() => undefined) }
  const toggle = (key: string): void => setExpanded(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next })

  // The count, the badge and the title count to-dos only; what no longer needs doing is under Done (3.37, #620)
  const todoTags = tags.filter(t => !t.unflagged)
  const total = todoTags.length + health.total
  const clearAll = async (): Promise<void> => {
    const token = await window.flickrAPI.clearPlanDone()
    if (!token) return
    if (clearTimer.current) clearTimeout(clearTimer.current)
    setCleared({ token, count: done.total })
    clearTimer.current = setTimeout(() => setCleared(null), 10_000)
    await changed()
  }
  const undoClear = async (): Promise<void> => {
    if (!cleared) return
    if (clearTimer.current) clearTimeout(clearTimer.current)
    const { token } = cleared
    setCleared(null)
    await window.flickrAPI.undoPlanClear(token)
    await changed()
  }
  useEffect(() => () => { if (clearTimer.current) clearTimeout(clearTimer.current) }, [])
  // On open, the box's title takes focus, so a keyboard or VoiceOver user knows it opened (Clara P8)
  useEffect(() => { if (open) setTimeout(() => titleRef.current?.focus(), 0) }, [open])
  const textStart = (g: HealthPlanGroup, item: HealthPlanItem): EditTextStart => {
    const field = textFieldOf(g.condition) ?? 'title'
    return { target: { photoId: item.id, title: item.title, thumbUrl: item.thumbUrl }, focus: field, offerTitle: field === 'title' }
  }
  // What this plan can fix without leaving FlickrFetch, said once at the top
  const texts = health.groups.some(g => g.report === 'photos' && textFieldOf(g.condition))
  // Paige's 3.37 cold read: where to fix first, then when a fix moves to Done
  const intro = todoTags.length && texts ? 'Fix tags with Edit in FlickrFetch…, and titles and descriptions with Edit. You can also fix any of them on Flickr. Fixes made here move to Done soon after they finish. Fixes made on Flickr move there after your library list updates.'
    : todoTags.length ? 'Fix these here with Edit in FlickrFetch…, or on Flickr. Fixes made here move to Done soon after they finish. Fixes made on Flickr move there after your library list updates.'
    : texts ? 'Fix these here with Edit, or on Flickr. Fixes made here move to Done soon after they finish. Fixes made on Flickr move there after your library list updates.'
    : 'Fix these on Flickr. They move to Done after your library list updates.'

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
            <span style={styles.planText}>{g.name} · {n(g.count, g.unit)}</span>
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
                <PlanPicture url={item.thumbUrl} album={item.album} />
                {/* May not fit and May be missing say what to do, for the photos you picked, and open just those (#589) */}
                <span style={item.ids ? styles.kidJob : styles.kidText} title={item.title}>{item.ids ? item.title : cutLong(item.title)}</span>
                {item.ids && !(g.organizer && g.lines === 1) && <BatchEditButton inline key={item.ids.join('|')} style={styles.fixBtn} label={item.ids.length === 1 ? "Open in Flickr's organizer" : `Open ${item.ids.length.toLocaleString()} in Flickr's organizer`} getIds={async () => item.ids!.map(k => k.split('|')[0])} />}
                {g.report === 'photos' && textFieldOf(g.condition) && <button style={styles.link} aria-label={`Edit ${item.title}`} onClick={() => { setOpen(false); setTextCard(textStart(g, item)) }}>Edit</button>}
                {!item.ids && <button style={styles.link} onClick={() => window.flickrAPI.openExternal(item.flickrUrl)}>Open on Flickr <Icon name="external" /></button>}
                <button style={styles.link} aria-label={`Remove ${item.title} from plan`} onClick={() => void removeItem(g, item)}>Remove</button>
              </div>
            ))}
            {g.lines > g.items.length && <div style={styles.muted}>Showing {g.items.length} of {g.lines.toLocaleString()}. The In plan list under {g.report === 'photos' ? 'Photos' : 'Albums'} has them all.</div>}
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

  const doneOpen = expanded.has('done')
  const doneGroup = (done.total > 0 || cleared) && (
    <div style={styles.planRow}>
      <div style={styles.head}>
        {done.total > 0 && (
          <button style={styles.group} aria-expanded={doneOpen} onClick={() => toggle('done')}>
            <span aria-hidden style={styles.chev}><Icon name={doneOpen ? 'chevronDown' : 'chevronRight'} /></span>
            <span style={styles.planText}>Done · {done.total.toLocaleString()}</span>
          </button>
        )}
        {cleared ? (
          <span role="status" style={{ ...styles.muted, ...styles.right }}>Cleared {cleared.count.toLocaleString()}. <button style={styles.link} onClick={() => void undoClear()}>Undo</button></span>
        ) : done.total > 0 && <span style={styles.right}><button style={styles.secondaryBtn} onClick={() => void clearAll()}>Clear done</button></span>}
      </div>
      {doneOpen && done.total > 0 && (
        <div style={styles.kids}>
          <div style={styles.muted}>Fixed, deleted from Flickr, or no longer flagged. Clear done removes them all from your plan.</div>
          {done.items.map(d => (
            // Fixed columns, the same on every row: mark · picture (an icon for a tag, or an album with no cover) · title over what happened · kind · link.
            // Nothing wraps into the next column (3.37 UAT: long reasons pushed Open on Flickr onto a line of its own)
            <div key={d.key} style={styles.doneRow}>
              <span aria-hidden style={{ ...styles.doneMark, ...(d.kind === 'unflagged' ? styles.doneMarkQuiet : {}) }}><Icon name={d.kind === 'unflagged' ? 'minus' : 'check'} /></span>
              <PlanPicture url={d.thumbUrl} album={d.album} tag={d.report === 'tags'} />
              <span style={styles.doneText}>
                <span style={styles.oneLine} title={d.title}>{d.title}</span>
                <span style={styles.doneDetail} title={d.kind === 'unflagged' ? DONE_UNFLAGGED_NOTE : undefined}>{d.detail}</span>   {/* may wrap, so a date is never cut short (3.37 UAT) */}
              </span>
              <span style={{ ...styles.planType, ...styles.oneLine, maxWidth: 200 }} title={`The kind of problem this came from: ${d.checkName}`}>{d.checkName}</span>
              {d.flickrUrl ? <button style={styles.link} onClick={() => window.flickrAPI.openExternal(d.flickrUrl!)}>Open on Flickr <Icon name="external" /></button> : <span />}
            </div>
          ))}
          {done.total > done.items.length && <div style={styles.muted}>Showing {done.items.length} of {done.total.toLocaleString()}. Clear done clears them all.</div>}
        </div>
      )}
    </div>
  )

  const panel = open && (
    <div style={{ ...styles.planPop, left: planLeft }} role="dialog" aria-label="Your plan">
      <div ref={titleRef} tabIndex={-1} style={{ ...styles.planTitle, outline: 'none' }}>Your plan · {total > 0 ? `${total.toLocaleString()} to do` : 'nothing to do'}</div>
      {failed ? <div style={styles.muted}>Couldn&apos;t load your plan. <button style={styles.link} onClick={() => void load()}>Try again</button></div>
        : total === 0 && done.total === 0 && !cleared ? <div style={styles.muted}>Your plan is empty. Press Add to plan on any Health Check row to start one.</div>
        : total === 0 ? <><div style={{ ...styles.muted, marginBottom: 6 }}>Nothing to do. {done.total > 0 ? 'Your recent fixes are under Done.' : ''}</div>{doneGroup}</> : (
          <>
            <div style={{ ...styles.muted, marginBottom: 6 }}>
              {intro}
            </div>
            {section('photos', 'Photos')}
            {section('albums', 'Albums')}
            {todoTags.length > 0 && <div style={styles.section}>Tags · {todoTags.length.toLocaleString()}</div>}
            {todoTags.map(p => (
              <div key={`${p.category}|${p.tag}`} style={styles.planRow}>
                <div style={styles.planLine}>
                  <span style={{ color: 'var(--ff-text-muted)' }}>○</span>
                  <span style={styles.planText} title={p.line}>{planLine(p.display, p.replacement, p.count, p.category, true, !!p.odd && p.odd.unread > 0)}</span>
                </div>
                {limitLine(p, p.replacement) && <div style={styles.muted}>{limitLine(p, p.replacement)}</div>}
                <div style={styles.planActs}>
                  <span style={styles.planType} title="The kind of problem this came from">{ruleById(`tags:${p.category}`)?.name ?? p.category}</span>
                  {p.category === 'missing' || p.category === 'placetag'
                    // Add the tag from FlickrFetch after seeing the photos (#412); Flickr's organizer is under the tag's menu (owner, 3.39 moved-controls list)
                    ? <>
                      <button style={styles.primaryBtn} title="Shows the photos first. You can uncheck any, and Undo takes the tag off again." onClick={() => { const cat = p.category === 'placetag' ? 'placetag' : 'missing'; void window.flickrAPI.getAuditPhotoIds(p.tag, cat).then(ids => { if (ids.length) { setOpen(false); setAdding({ tag: p.tag, display: p.display, category: cat, ids }) } }).catch(() => undefined) }}>{`Add "${cutLong(p.display, 30)}"…`}</button>
                      <TagMenu where="health" tag={p.display} flickrUrl={p.flickrUrl} onShow={() => { setOpen(false); onViewPhotos([p.display], 'any') }} getIds={() => window.flickrAPI.getAuditPhotoIds(p.tag, p.category)} />
                    </>
                    // Several tags at once, so they're retyped in Flickr's organizer, on only the row's photos (#690)
                    : p.category === 'broken' ? <BatchEditButton inline style={styles.primaryBtn} label={organizerLabel(p.count)} getIds={() => window.flickrAPI.getAuditPhotoIds(p.tag, p.category)} />
                    : <>
                      {!(p.odd && p.odd.unread === 0 && p.odd.found === 0) && <EditPair f={p} box={p.replacement}
                        onEdit={() => { setOpen(false); setEditCard(editStart(p, p.replacement)) }} onFlickr={() => { setOpen(false); setFlickrCard(flickrStart(p, p.replacement)) }} />}
                      <TagMenu where="health" tag={p.display} flickrUrl={p.flickrUrl} onShow={() => { setOpen(false); if (counted(p.odd)) showTyped(p.tag, p.odd, p.category); else onViewPhotos([p.display], 'any') }} getIds={() => window.flickrAPI.getAuditPhotoIds(p.tag, p.category)} />
                    </>}
                  <button style={{ ...styles.secondaryBtn, marginLeft: 'auto' }} onClick={() => void removeTag(p)}>Remove from plan</button>
                </div>
              </div>
            ))}
            {doneGroup}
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
      {adding && <AddTagCard findingTag={adding.tag} category={adding.category} tag={adding.display} ids={adding.ids} onClose={() => setAdding(null)} />}
      {flickrCard && <RenameCard {...flickrCard} onClose={() => setFlickrCard(null)} />}
      {editCard && <EditTagCard initialFrom={editCard.from} initialTo={editCard.to} startDeleting={editCard.deleting} onlyPhoto={editCard.photo} typed={editCard.typed} onClose={() => setEditCard(null)} />}
      {typedView && <PhotoPeek photos={typedView.photos} start={0} sourceName={typedView.name} onClose={() => setTypedView(null)} />}
      {active && (
        <span ref={planRef} style={{ position: 'relative', display: 'inline-flex' }}>
          <button
            ref={buttonRef}
            style={{ ...styles.planBtn, display: 'inline-flex', alignItems: 'center', gap: 6, ...(open ? selectedOn : {}) }}
            aria-expanded={open}
            aria-label={total > 0 ? `Plan, ${total.toLocaleString()} to do` : 'Plan'}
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
  kidJob: { flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' },
  noThumb: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ff-text-secondary)' },
  doneMark: { flex: 'none', display: 'inline-flex', color: 'var(--ff-success-ink, var(--ff-text))' },
  doneMarkQuiet: { color: 'var(--ff-text-muted)' },
  doneDetail: { color: 'var(--ff-text-secondary)', fontSize: 12 },
  doneRow: { display: 'grid', gridTemplateColumns: '16px 32px minmax(0, 1fr) auto 104px', alignItems: 'center', columnGap: 8, fontSize: 13, color: 'var(--ff-text)' },
  doneText: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  oneLine: { display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  footer: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap', borderTop: '1px solid var(--ff-border)', paddingTop: 8 }
}
