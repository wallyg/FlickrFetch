import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import { createPortal } from 'react-dom'
import AuditOverview from './AuditOverview'
import { dash, SectionSwitch } from './DashboardParts'
import RuleRail, { RailHead, RailRow, ListHead, SortBox } from './RuleRail'
import { forgetOverview } from './LibraryOverview'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { GLUE_BOUNDARY_SOURCE } from '../../shared/tags'
import { fixTags } from '../../shared/tagEdit'
import { planLine, cutLong } from '../../shared/planLine'
import { logicOf, ruleById } from '../../shared/cleanupRules'
import type { CleanupRuleState } from '../../shared/cleanupRules'
import type { AlbumFitPhoto, AuditCategory, AuditClue, AuditFinding, AuditOdd, AuditPlanRow, AuditSort, AuditStatus, AuditSummary, OddCountStatus, TagMode } from '../../shared/types'
import { oddCountLabel, oddSpelled, readTime } from '../../shared/oddTags'
import { quietBtn, primaryBtn, selectedOn, filterInput, fieldBox, selectBox, linkBtn, chip as kitChip, headingCard } from '../ui/kit'
import BatchEditButton from './BatchEditButton'
import EditTagCard, { type EditTagStart } from './EditTagCard'
import TagMenu from './TagMenu'
import PhotoStrip from './PhotoStrip'
import PhotoPeek from './PhotoPeek'
import HoverNote from '../ui/HoverNote'
import { askFineReason } from '../ui/fineReason'
import BackToTop from '../ui/BackToTop'
import LoadFailed from './LoadFailed'

// The Audit view of the Tags tab: likely tag problems by type, each with an editable fix.
// Nothing here changes Flickr or your files. "Add to plan" builds a checklist to work through;
// "This one is fine" hides a finding for good (and can be undone).

interface AuditPanelProps {
  refreshKey: number   // changes when the tag list is rescanned
  onViewPhotos: (tags: string[], mode: TagMode) => void
  toolbarLeft?: HTMLElement | null    // where the Overview | Lists switch goes (the Cleanup toolbar)
  toolbarRight?: HTMLElement | null   // where the Plan button goes
  stateOf: (id: string) => CleanupRuleState   // Off / Warning / Issue for each check
  openRequest?: { category: AuditCategory; nonce: number } | null   // the front page asking for one list
}

const PAGE = 100

// The words on the left of each row's box (the name and the description of each check come from the rules, shared with Tune checks)
const ROW_LABEL: Record<AuditCategory, string> = {
  glued: 'Becomes these tags',
  typo: 'Rename to',
  notwin: 'Keep both',
  noaccent: 'Keep both',
  junk: 'Retype as',
  runon: 'Split into',
  sentence: 'Replace with',
  spelling: 'Use this spelling',
  usedonce: 'Replace with',
  generic: 'Replace with',
  numbers: 'Replace with',
  possessive: 'Use instead',
  plural: 'Use this tag',
  missing: '',
  filename: 'Replace with'
}
// Only this check says something on a second line (the spellings that were typed); on the others it only repeated what the row already shows.
// Odd characters shows its reason beside the name (and can be filtered by it), Singular and plural its other form beside the box, Photos missing a tag its clues behind Why?
const SHOWS_EVIDENCE: AuditCategory[] = ['spelling']
const CATEGORY_INFO: Record<AuditCategory, { name: string; blurb: string; label: string }> = Object.fromEntries(
  (Object.keys(ROW_LABEL) as AuditCategory[]).map(c => [c, { name: ruleById(`tags:${c}`)?.name ?? c, blurb: ruleById(`tags:${c}`)?.blurb ?? '', label: ROW_LABEL[c] }])
) as Record<AuditCategory, { name: string; blurb: string; label: string }>
// How sure a row is, in plain words. Neutral marks (green, amber and red already mean Fine, Warning and Issue). Shown only on the checks where it differs
// from row to row; on the others every row has the same level, so the mark would say nothing. The exact rule for each check is in its (i) note.
const CONF_VARIES: AuditCategory[] = ['glued', 'typo', 'runon', 'sentence', 'notwin', 'noaccent', 'spelling', 'plural', 'possessive', 'missing']
const CONF_LABEL: Record<string, string> = { high: 'Very likely', medium: 'Possible', low: 'Unlikely' }
// On two checks the lowest level means something milder than Unlikely, and says what
const LOW_LABEL: Partial<Record<AuditCategory, { label: string; hint: string }>> = {
  typo: { label: 'Less certain', hint: 'Found by looking a little wider than usual: more of these are meant. See the (i) note for how this check decides.' },
  sentence: { label: 'Maybe a long name', hint: 'Mostly capitalized, so it may be a long name you meant. See the (i) note for how this check decides.' }
}
const confLabel = (c: AuditCategory, level: string): string => (level === 'low' ? LOW_LABEL[c]?.label : undefined) ?? CONF_LABEL[level]
const confHint = (c: AuditCategory, level: string): string => (level === 'low' ? LOW_LABEL[c]?.hint : undefined) ?? CONFIDENCE_HINT[level]
const CONFIDENCE_HINT: Record<string, string> = {
  high: 'Very likely a real problem. See the (i) note for how this check decides.',
  medium: 'Possible: worth a look, it could be on purpose. See the (i) note for how this check decides.',
  low: 'Unlikely to be a problem: check before changing it. See the (i) note for how this check decides.'
}
// What each clue means, for the Why? note on a Photos missing a tag row
const CLUE_TEXT: Record<AuditClue['key'], (n: string, top?: string) => string> = {
  habit: (n, top) => `${n} carry a tag that nearly always comes with this one${top ? ` (most often ${top})` : ''}`,
  album: n => `${n} are in an album where nearly every photo has this tag`,
  titlePlace: n => `${n} start their title with a place where nearly every photo has this tag`,
  near: n => `${n} were taken right beside photos that all have it`,
  titleName: n => `${n} have a title that contains its name`
}
// The left column groups the checks by what they are about (Issues first inside each group)
const TAG_GROUPS: { title: string; ids: string[] }[] = [
  { title: 'Typos and joined-up words', ids: ['glued', 'runon', 'sentence', 'typo', 'junk', 'plural', 'possessive', 'spelling'].map(c => `tags:${c}`) },
  { title: 'Accents', ids: ['notwin', 'noaccent'].map(c => `tags:${c}`) },
  { title: 'Tags that say nothing', ids: ['generic', 'numbers', 'filename', 'usedonce'].map(c => `tags:${c}`) },
  { title: 'Gaps', ids: ['missing'].map(c => `tags:${c}`) }
]
const ALL_CATEGORIES: AuditCategory[] = ['glued', 'typo', 'junk', 'runon', 'sentence', 'notwin', 'noaccent', 'spelling', 'generic', 'numbers', 'filename', 'usedonce', 'plural', 'possessive', 'missing']
const STATUS_LABELS: { key: AuditStatus; label: string }[] = [
  { key: 'open', label: 'Open' }, { key: 'plan', label: 'In plan' }, { key: 'fine', label: 'Marked fine' }
]

const GLUE_AT = new RegExp(GLUE_BOUNDARY_SOURCE)

function GluedName({ text }: { text: string }): React.JSX.Element {
  const parts = text.split(' ').map((word, i) => {
    const bits = word.split(GLUE_AT)
    return (
      <React.Fragment key={i}>
        {i > 0 ? ' ' : ''}
        {bits.map((b, j) => <React.Fragment key={j}>{j > 0 && <span style={styles.glue} />}{b}</React.Fragment>)}
      </React.Fragment>
    )
  })
  return <>{parts}</>
}

// A Photos missing a tag row: the tag, how sure, how many photos may need it, why (on hover), and the photos themselves on request
function MissingRow({ f, onChange }: { f: AuditFinding; onChange: (f: AuditFinding, next: 'open' | 'plan' | 'fine') => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [photos, setPhotos] = useState<AlbumFitPhoto[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!open || photos) return
    let alive = true
    void window.flickrAPI.getAuditPhotoIds(f.tag, 'missing').then(ids => window.flickrAPI.getPhotoCards(ids))
      .then(p => { if (alive) { setPhotos(p); setTicked(new Set(p.map(x => x.photoId))) } }).catch(() => { if (alive) setPhotos([]) })
    return () => { alive = false }
  }, [open, photos, f.tag])
  const toggle = (id: string, on: boolean): void => setTicked(prev => { const n = new Set(prev); if (on) n.add(id); else n.delete(id); return n })
  const why = ['# Why these photos', ...(f.clues ?? []).map(c => `- ${CLUE_TEXT[c.key](c.n.toLocaleString(), c.top)}`), 'A photo can have several of these. A tag is suggested only when at least two agree.'].join('\n')
  const picking = open && photos !== null
  return (
    <div style={{ ...styles.card, ...(f.status === 'fine' ? { opacity: 0.6 } : {}) }}>
      <div style={styles.l1}>
        <span style={styles.tagName}>{f.display}</span>
        {CONF_VARIES.includes('missing') && <span title={confHint('missing', f.confidence)} style={{ ...styles.pill, ...(f.confidence === 'high' ? styles.confVery : f.confidence === 'low' ? styles.pillLow : styles.confPossible) }}>{confLabel('missing', f.confidence)}</span>}
        <span style={styles.count}>{f.count.toLocaleString()} photo{f.count === 1 ? '' : 's'} may need it</span>
      </div>
      <div style={styles.ev}><HoverNote text={why} block={false}>Why these photos?</HoverNote></div>
      {open && (!photos ? <div style={{ ...styles.muted, marginTop: 8 }}>Loading photos…</div> : <PhotoStrip photos={photos} ticked={ticked} onToggle={toggle} />)}
      <div style={styles.actions}>
        {f.status === 'open' && (
          <>
            <button style={styles.secondaryBtn} aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide the photos' : `Show the ${f.count.toLocaleString()} photo${f.count === 1 ? '' : 's'}`}</button>
            {picking && ticked.size === 0
              ? <span style={styles.muted}>{photos && photos.length === 0 ? 'Couldn\'t load the photos.' : 'Tick a photo to add the tag in Flickr\'s organizer'}</span>
              : <BatchEditButton key={`${f.tag}|${picking ? ticked.size : 'all'}`} label={picking ? `Add "${f.display}" to ${ticked.size.toLocaleString()} in Flickr's organizer` : `Add "${f.display}" in Flickr's organizer`} style={styles.secondaryBtn}
                  getIds={() => (picking ? Promise.resolve([...ticked]) : window.flickrAPI.getAuditPhotoIds(f.tag, 'missing'))} />}
            <button style={styles.secondaryBtn} title="Park it on your plan until you have added the tag. It drops off the plan by itself after an Update once no photo needs it." onClick={() => onChange(f, 'plan')}>Add to plan</button>
            <button style={styles.secondaryBtn} onClick={() => onChange(f, 'fine')}>This one is fine</button>
          </>
        )}
        {(f.status === 'fine' || f.status === 'plan') && <button style={styles.secondaryBtn} onClick={() => onChange(f, 'open')}>{f.status === 'plan' ? 'Remove from plan' : 'Undo'}</button>}
        {f.flickrUrl && <button style={styles.secondaryBtn} title="Open this tag's page on your Flickr account" onClick={() => window.flickrAPI.openExternal(f.flickrUrl)}>Open on Flickr <Icon name="external" /></button>}
      </div>
    </div>
  )
}

export default function AuditPanel({ refreshKey, onViewPhotos, toolbarLeft, toolbarRight, stateOf, openRequest }: AuditPanelProps): React.JSX.Element {
  const [summary, setSummary] = useState<AuditSummary | null>(null)
  const [section, setSection] = useState<'overview' | 'lists'>('overview')
  const [category, setCategory] = useState<AuditCategory>('glued')
  const [status, setStatus] = useState<AuditStatus>('open')
  const [sort, setSort] = useState<AuditSort>('suggested')
  // How sure a row is only differs from row to row on some checks; on the rest there is nothing to sort by, so those lists keep Suggested order
  const sureSort = CONF_VARIES.includes(category)
  const sortNow: AuditSort = !sureSort && sort === 'unsure' ? 'suggested' : sort
  const [search, setSearch] = useState('')
  const typed = useDebouncedValue(search, search ? DEBOUNCE.typing : 0)   // typing waits a moment so every key does not search; clearing the box is at once
  const [reason, setReason] = useState('')   // Odd characters: show only one kind of problem
  const [reasons, setReasons] = useState<Record<string, number> | undefined>(undefined)
  const [rows, setRows] = useState<AuditFinding[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [editCard, setEditCard] = useState<EditTagStart | null>(null)   // the Edit tag card, opened from a finding with its fix filled in (#312)
  const [plan, setPlan] = useState<AuditPlanRow[] | null>(null)   // null = plan box closed
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)          // last plan spreadsheet
  const [listSaved, setListSaved] = useState<string | null>(null)  // last list spreadsheet
  const requestRef = useRef(0)
  const pickedStart = useRef(false)
  const planRef = useRef<HTMLSpanElement>(null)
  const [planLeft, setPlanLeft] = useState(0)   // where the Plan box sits across from its button, kept inside the window on both sides (#326)
  const filterRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(!!toolbarLeft && section === 'lists', filterRef)   // Cmd+F while this list is showing goes to the Filter box

  const loadSummary = useCallback(async () => {
    const s = await window.flickrAPI.getAuditSummary()
    setSummary(s)
    return s
  }, [])

  // First look: open on the first type that has something to review
  useEffect(() => {
    setLoading(true)
    void loadSummary().then(s => {
      if (!pickedStart.current) {
        pickedStart.current = true
        const first = s.rows.find(r => ALL_CATEGORIES.includes(r.category) && stateOf(`tags:${r.category}`) === 'on' && r.open > 0)
        if (first) setCategory(first.category)
      }
    }).catch(() => { /* the counts stay empty; the list below says if it could not load */ })
  }, [loadSummary, refreshKey])

  // If the chosen check gets switched off, move to one that is still on
  useEffect(() => {
    if (stateOf(`tags:${category}`) !== 'off') return
    const next = ALL_CATEGORIES.find(c => stateOf(`tags:${c}`) !== 'off')
    if (next) setCategory(next)
  }, [category, stateOf])

  // The front page asks for one list
  useEffect(() => {
    if (!openRequest) return
    pickedStart.current = true   // a list that was asked for beats the first-look choice, even when this panel is only now opening
    setCategory(openRequest.category); setStatus('open'); setSection('lists')
  }, [openRequest?.nonce])

  const loadRows = useCallback(async (offset: number): Promise<void> => {
    const req = ++requestRef.current
    if (offset === 0) setLoading(true)
    setFailed(false)
    try {
      const page = await window.flickrAPI.listAuditFindings({ category, status, search: typed, sort: sortNow, reason: category === 'junk' && reason ? reason : undefined, offset, limit: PAGE })
      if (req !== requestRef.current) return
      setRows(prev => (offset === 0 ? page.rows : [...prev, ...page.rows]))
      setTotal(page.total)
      setReasons(page.reasons)
      setLoading(false)
    } catch {
      if (req !== requestRef.current) return
      setFailed(true); setLoading(false)
    }
  }, [category, status, sortNow, typed, reason])
  useEffect(() => { setReason('') }, [category, status])


  useEffect(() => {
    void loadRows(0)
  }, [loadRows, refreshKey])

  // When the report is hidden (its toolbar slot is handed away), the panel closes
  useEffect(() => { if (!toolbarRight) setPlan(null) }, [toolbarRight])

  // The plan panel hangs from its button; a click elsewhere or Esc closes it
  useEffect(() => {
    if (!plan) return
    // a click inside a photo viewer opened from a plan line (a garbled tag's photos) is not a click away: closing the box would close the viewer with it
    const away = (e: MouseEvent): void => { if (planRef.current && !planRef.current.contains(e.target as Node) && !(e.target as Element).closest?.('[data-ff-viewer]')) setPlan(null) }
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') setPlan(null) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [plan !== null])

  const refreshPlan = useCallback(async () => { setPlan(await window.flickrAPI.getAuditPlan()) }, [])

  // The Plan box is 600 px wide and hangs from its button. In a narrow window the toolbar wraps and the button sits at the left, so it is placed by where the button is, not pinned to the button's right edge (#326)
  useLayoutEffect(() => {
    if (!plan || !planRef.current) return
    const place = (): void => {
      const r = planRef.current?.getBoundingClientRect()
      if (!r) return
      const w = Math.min(600, window.innerWidth - 48)
      setPlanLeft(Math.min(Math.max(r.right - w, 16), window.innerWidth - w - 16) - r.left)
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [plan !== null])

  // The ✕ on a line in the Plan box: back to Open, without hunting for the list it came from
  const removeFromPlan = async (p: AuditPlanRow): Promise<void> => {
    await window.flickrAPI.setAuditStatus({ tag: p.tag, category: p.category, status: 'open' })
    forgetOverview()
    await loadSummary()
    await refreshPlan()
    void loadRows(0)
  }

  // Odd characters on tags that are also typed normally: their photos are counted by reading them, when asked (#338)
  const [oddCount, setOddCount] = useState<OddCountStatus | null>(null)
  const [oddNote, setOddNote] = useState('')
  const [typedView, setTypedView] = useState<{ photos: AlbumFitPhoto[]; name: string } | null>(null)   // only the photos spelled the odd way
  useEffect(() => {
    if (category !== 'junk') return
    let alive = true
    void window.flickrAPI.getOddCountStatus().then(s => { if (alive) setOddCount(s) }).catch(() => undefined)
    return () => { alive = false }
  }, [category, status, total, refreshKey])
  const afterRead = useRef<(s: OddCountStatus) => void>(() => undefined)
  afterRead.current = s => {
    setOddCount(s)
    if (!s.running) { forgetOverview(); void loadSummary(); if (plan) void refreshPlan() }
    if (category === 'junk' && (!s.running || (s.done % 20 === 0 && rows.length <= PAGE))) void loadRows(0)   // rows fill in as their photos are read
  }
  useEffect(() => window.flickrAPI.onOddCountProgress(s => afterRead.current(s)), [])
  const startCount = (): void => {
    setOddNote('')
    void window.flickrAPI.startOddCount().then(r => { if (!r.ok) setOddNote(r.message) }).catch(() => setOddNote("Counting couldn't start. Try again."))
  }
  const showTyped = (tag: string, odd: AuditOdd): void => {
    void window.flickrAPI.getAuditPhotoIds(tag, 'junk').then(ids => window.flickrAPI.getPhotoCards(ids))
      .then(photos => { if (photos.length) setTypedView({ photos, name: `Spelled ${oddSpelled(odd)}` }) }).catch(() => undefined)
  }
  const counted = (odd?: AuditOdd): odd is AuditOdd => !!odd && odd.unread === 0 && odd.found > 0
  const countBar = category === 'junk' && status !== 'fine' && oddCount && (oddCount.running || oddCount.toRead > 0 || oddCount.message || oddNote) ? (
    <div style={styles.countBar}>
      <span style={{ flex: '1 1 320px', minWidth: 0 }}>
        {oddCount.running ? `Counting odd spellings: ${oddCount.done.toLocaleString()} of ${oddCount.total.toLocaleString()} photos. You can keep working.`
          : oddCount.toRead > 0 ? `${oddCount.rows.toLocaleString()} row${oddCount.rows === 1 ? ' is' : 's are'} not counted yet, so ${oddCount.rows === 1 ? 'its number includes' : 'their numbers include'} photos spelled normally. Counting reads ${oddCount.toRead.toLocaleString()} photo${oddCount.toRead === 1 ? '' : 's'} from Flickr, ${readTime(oddCount.toRead)}, and changes nothing.` : ''}
        {!oddCount.running && (oddNote || oddCount.message) ? <span style={{ display: 'block' }} role="status">{oddNote || oddCount.message}</span> : null}
      </span>
      {oddCount.running
        ? <button style={styles.secondaryBtn} onClick={() => void window.flickrAPI.stopOddCount()}>Stop</button>
        : oddCount.toRead > 0 && <button style={styles.primaryBtn} onClick={startCount}>Count odd spellings</button>}
    </div>
  ) : null

  const keyOf = (f: AuditFinding): string => `${f.category}|${f.tag}`
  // What Edit tag… opens with: this tag to replace, the fix in the box (as edited) in its place; a fix of nothing opens on Delete (#312)
  const editStart = (f: { tag: string; display: string; category: AuditCategory; odd?: AuditOdd }, fix: string): EditTagStart => {
    const to = fixTags(fix, f.category)
    const typed = f.odd ? { typed: { tag: f.tag, spelled: oddSpelled(f.odd), counted: f.odd.unread === 0 } } : {}
    return to.length === 0 ? { from: [f.display], deleting: true, ...typed } : { from: [f.display], to, ...typed }
  }
  const change = async (f: AuditFinding, next: 'open' | 'plan' | 'fine'): Promise<void> => {
    const twins = await window.flickrAPI.setAuditStatus({ tag: f.tag, category: f.category, status: next, replacement: drafts[keyOf(f)] ?? f.replacement })
    if (next === 'fine') askFineReason({ checkId: `tags:${f.category}`, key: `${f.category}|${f.tag}`, label: [f.display, ...twins.map(t => t.display)].join(' and ') })
    forgetOverview()
    setRows(prev => prev.filter(r => keyOf(r) !== keyOf(f)))   // it moves to another status list
    setTotal(t => Math.max(0, t - 1))
    await loadSummary()
    if (plan) await refreshPlan()
    if (twins.length) void loadRows(0)   // its accent twin moved with it
  }

  const row = summary?.rows.find(r => r.category === category)
  const planCount = summary ? summary.rows.reduce((n, r) => n + r.plan, 0) : 0
  const info = CATEGORY_INFO[category]

  const sectionSwitch = <SectionSwitch section={section} onChange={setSection} />
  const planPanel = plan && (
    <div style={{ ...styles.planPop, left: planLeft }} role="dialog" aria-label="Your plan">
          <div style={styles.planTitle}>Your plan{planCount > 0 ? ` · ${planCount} to do on Flickr` : ''}</div>
          {plan.length === 0 ? <div style={styles.muted}>Your plan is empty. Press Add to plan on a row to start it.</div> : (
            <>
              <div style={{ ...styles.muted, marginBottom: 6 }}>
                Fix these here with Edit tag…, or do them on Flickr (your Flickr page, Tags section, or the Organizr). After an Update, the ones you have done drop off this list by themselves.
              </div>
              {plan.map(p => (
                <div key={`${p.category}|${p.tag}`} style={styles.planRow}>
                  <div style={styles.planLine}>
                    <span style={{ color: 'var(--ff-text-muted)' }}>○</span>
                    <span style={styles.planText} title={p.line}>{planLine(p.display, p.replacement, p.count, p.category, true, !!p.odd && p.odd.unread > 0)}</span>
                  </div>
                  <div style={styles.planActs}>
                    <span style={styles.planType} title="The kind of problem this came from">{CATEGORY_INFO[p.category].name}</span>
                    {p.category === 'missing'
                      ? <BatchEditButton label={`Add "${cutLong(p.display, 30)}" in Flickr's organizer`} style={styles.primaryBtn} getIds={() => window.flickrAPI.getAuditPhotoIds(p.tag, 'missing')} />
                      : <>
                        {!(p.odd && p.odd.unread === 0 && p.odd.found === 0) && <button style={styles.primaryBtn} title="Change this tag on your photos on Flickr, with the fix filled in. You see what will change first." onClick={() => { setPlan(null); setEditCard(editStart(p, p.replacement)) }}>Edit tag…</button>}
                        <TagMenu where="health" tag={p.display} flickrUrl={p.flickrUrl} onShow={() => { setPlan(null); if (counted(p.odd)) showTyped(p.tag, p.odd); else onViewPhotos([p.display], 'any') }} getIds={() => window.flickrAPI.getAuditPhotoIds(p.tag, p.category)} />
                      </>}
                    <button style={{ ...styles.secondaryBtn, marginLeft: 'auto' }} onClick={() => void removeFromPlan(p)}>Remove from plan</button>
                  </div>
                </div>
              ))}
              <div style={styles.actions}>
                <button style={styles.secondaryBtn} onClick={async () => { await window.flickrAPI.copyAuditPlan(); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>{copied ? <><Icon name="check" /> Copied</> : 'Copy as checklist'}</button>
                <button style={styles.secondaryBtn} onClick={async () => { setSaved(await window.flickrAPI.saveAuditPlanCsv()) }}>Save as spreadsheet</button>
                {saved && <><span style={styles.muted}>Saved to {saved.split('/').pop()}</span><button style={styles.viewBtn} onClick={() => window.flickrAPI.showInFinder(saved)}>Show in Finder</button></>}
              </div>
            </>
          )}
    </div>
  )
  const planButton = (
    <span ref={planRef} style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        style={{ ...styles.planBtn, display: 'inline-flex', alignItems: 'center', gap: 6, ...(plan ? selectedOn : {}) }}
        aria-expanded={!!plan}
        onClick={() => { if (plan) setPlan(null); else void refreshPlan() }}
      >
        Plan{planCount > 0 && <b style={styles.planBadge}>{planCount}</b>}
      </button>
      {planPanel}
    </span>
  )

  if (summary && !summary.hasIndex) {
    return <div style={styles.empty}>Build your library list first (Health Check tab, or Tags tab), then come back to check it.</div>
  }

  return (
    <div style={styles.wrap}>
      {editCard && <EditTagCard initialFrom={editCard.from} initialTo={editCard.to} startDeleting={editCard.deleting} onlyPhoto={editCard.photo} typed={editCard.typed} onClose={() => setEditCard(null)} />}
      {typedView && <PhotoPeek photos={typedView.photos} start={0} sourceName={typedView.name} onClose={() => setTypedView(null)} />}
      {toolbarLeft ? createPortal(sectionSwitch, toolbarLeft) : <div style={dash.switchRow}>{sectionSwitch}</div>}
      {toolbarRight ? createPortal(planButton, toolbarRight) : <div style={styles.top}><div style={{ flex: 1 }} />{planButton}</div>}

      {section === 'overview' ? (
        <AuditOverview refreshKey={refreshKey} onOpenList={c => { setCategory(c); setStatus('open'); setSection('lists') }} />
      ) : (
      <div style={styles.body}>
        <div style={styles.railCol}>
        <div style={styles.rail}>
          <RuleRail
            rules={ALL_CATEGORIES.map(c => ({ id: `tags:${c}`, name: CATEGORY_INFO[c].name, count: summary?.rows.find(x => x.category === c)?.open ?? 0 }))}
            stateOf={stateOf}
            selectedId={`tags:${category}`}
            onSelect={id => { setCategory(id.slice(5) as AuditCategory); setStatus('open') }}
            offText="Every tag check is switched off (Tune checks)."
            groups={TAG_GROUPS}
          />
        </div>

        <div style={styles.rail}>
          <RailHead first>Show</RailHead>
          {STATUS_LABELS.map(st => <RailRow key={st.key} selected={status === st.key} label={st.label} count={row ? row[st.key] : 0} onSelect={() => setStatus(st.key)} />)}
          <RailHead>Filter</RailHead>
          <input ref={filterRef} style={filterInput} placeholder="Filter this list…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Filter this list" />
          <RailHead>This list</RailHead>
          <button style={{ ...styles.secondaryBtn, width: '100%' }} title="Save every row of this list as a spreadsheet" onClick={async () => { setListSaved(await window.flickrAPI.saveAuditListCsv({ category, status, search, sort: sortNow, reason: category === 'junk' && reason ? reason : undefined })) }}>Export this list</button>
          {listSaved && <div style={{ ...styles.muted, padding: '6px 8px 2px' }}>Saved to {listSaved.split('/').pop()} <button style={{ ...styles.viewBtn, marginLeft: 0 }} onClick={() => window.flickrAPI.showInFinder(listSaved)}>Show in Finder</button></div>}
        </div>
        </div>

        <div style={styles.main}>
          <ListHead sort={<span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>{category === 'junk' && reasons && (
            <label style={styles.reasonBox}>Reason
              <select style={styles.reasonSelect} value={reason} aria-label="Show only one kind of problem" onChange={e => setReason(e.target.value)}>
                <option value="">All ({Object.values(reasons).reduce((n, x) => n + x, 0).toLocaleString()})</option>
                {Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => <option key={k} value={k}>{k.charAt(0).toUpperCase() + k.slice(1)} ({n.toLocaleString()})</option>)}
              </select>
            </label>
          )}<SortBox<AuditSort> value={sortNow} onChange={setSort} options={[
            ...(sureSort ? [{ value: 'suggested' as const, label: 'Most sure first' }, { value: 'unsure' as const, label: 'Least sure first' }] : [{ value: 'suggested' as const, label: 'Suggested order' }]), { value: 'most', label: 'Most photos' }, { value: 'fewest', label: 'Fewest photos' },
            { value: 'alpha', label: 'A to Z' }, { value: 'alphaDesc', label: 'Z to A' }]} /></span>} tip={logicOf(`tags:${category}`)}>
            {info.blurb}
          </ListHead>
          {countBar}

          <div style={styles.list}>
            {failed && rows.length === 0 ? <LoadFailed what="this list" onRetry={() => void loadRows(0)} />
              : loading && rows.length === 0 ? <div style={styles.muted}>Checking your tags…</div>
              : rows.length === 0 ? <div style={styles.muted}>{status === 'open' ? 'Nothing left to review.' : 'Nothing marked fine yet.'}</div>
              : rows.map(f => {
                const key = keyOf(f)
                if (category === 'missing') return <MissingRow key={key} f={f} onChange={(x, st) => void change(x, st)} />
                return (
                  <div key={key} style={{ ...styles.card, ...(f.status === 'fine' ? { opacity: 0.6 } : {}) }}>
                    <div style={styles.l1}>
                      <span style={styles.tagName}>{category === 'glued' ? <GluedName text={f.display} /> : f.display}</span>
                      {CONF_VARIES.includes(category) && <span title={confHint(category, f.confidence)} style={{ ...styles.pill, ...(f.confidence === 'high' ? styles.confVery : f.confidence === 'low' ? styles.pillLow : styles.confPossible) }}>{confLabel(category, f.confidence)}</span>}
                      {category === 'junk' && <span style={styles.reasonLabel}>{f.evidence}</span>}
                      <span style={f.odd ? styles.countLong : styles.count}>{f.odd ? oddCountLabel(f.odd) : `${f.count.toLocaleString()} photo${f.count === 1 ? '' : 's'}`}</span>
                    </div>
                    <div style={styles.l2}>
                      <label style={styles.muted}>{info.label}</label>
                      <input
                        style={styles.input}
                        value={drafts[key] ?? f.replacement}
                        placeholder={f.replacement === '' ? 'Leave empty to delete this tag' : undefined}
                        onChange={e => setDrafts(d => ({ ...d, [key]: e.target.value }))}
                        aria-label="Edit the replacement tags"
                      />
                      {category === 'plural' && <span style={styles.muted}>{f.evidence}</span>}
                    </div>
                    {SHOWS_EVIDENCE.includes(category) && <div style={styles.ev}>{f.evidence}{f.spellings.length > 1 && category === 'spelling' ? ` · ${f.spellings.join(' · ')}` : ''}</div>}
                    <div style={styles.actions}>
                      {f.status === 'open' && (
                        <>
                          {!(f.odd && f.odd.unread === 0 && f.odd.found === 0) && <button style={styles.primaryBtn} title="Change this tag on your photos on Flickr, with the fix filled in. You see what will change first." onClick={() => setEditCard(editStart(f, drafts[key] ?? f.replacement))}>Edit tag…</button>}
                          <button style={styles.secondaryBtn} onClick={() => void change(f, 'plan')}>Add to plan</button>
                          <button style={styles.secondaryBtn} onClick={() => void change(f, 'fine')}>This one is fine</button>
                        </>
                      )}
                      {(f.status === 'plan' || f.status === 'fine') && (
                        <button style={styles.secondaryBtn} onClick={() => void change(f, 'open')}>{f.status === 'plan' ? 'Remove from plan' : 'Undo'}</button>
                      )}
                      <TagMenu where="health" tag={f.display} flickrUrl={f.flickrUrl} onShow={() => { if (counted(f.odd)) showTyped(f.tag, f.odd); else onViewPhotos([f.display], 'any') }} getIds={() => window.flickrAPI.getAuditPhotoIds(f.tag, f.category)} />
                    </div>
                  </div>
                )
              })}
            {failed && rows.length > 0 && <LoadFailed what="more" onRetry={() => void loadRows(rows.length)} />}
            {rows.length < total && <button style={styles.moreBtn} onClick={() => void loadRows(rows.length)}>Show more ({(total - rows.length).toLocaleString()} left)</button>}
            <BackToTop />
          </div>
        </div>
      </div>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  top: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 24px' },
  muted: { fontSize: 13, color: 'var(--ff-text-secondary)' },
  empty: { padding: 40, textAlign: 'center', fontSize: 13, color: 'var(--ff-text-secondary)' },
  body: { flex: 1, minHeight: 0, display: 'flex', gap: 16, padding: '4px 24px 12px' },
  railCol: { width: 230, flexShrink: 0, alignSelf: 'flex-start', maxHeight: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 },   // long lists of checks scroll inside this column
  rail: { flexShrink: 0, background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: 6 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  statusRow: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' },
  statusChip: { ...kitChip },
  statusChipOn: { ...selectedOn },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 },
  card: { background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: '8px 12px', marginBottom: 8 },
  l1: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  tagName: { fontSize: 14, fontWeight: 700, color: 'var(--ff-text)', overflowWrap: 'anywhere' },
  glue: { display: 'inline-block', width: 2, height: 15, background: 'var(--ff-error)', verticalAlign: -3, margin: '0 0px' },
  pill: { fontSize: 11, borderRadius: 8, padding: '0px 8px' },
  confVery: { background: 'var(--ff-navy)', color: 'var(--ff-white)' },
  confPossible: { background: 'transparent', color: 'var(--ff-navy)', boxShadow: 'inset 0 0 0 1px var(--ff-navy)' },
  pillLow: { background: 'var(--ff-border)', color: 'var(--ff-text-secondary)' },
  reasonLabel: { fontSize: 12, color: 'var(--ff-text-secondary)', background: 'var(--ff-warm)', borderRadius: 8, padding: '0px 8px' },
  reasonBox: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ff-text-secondary)' },
  reasonSelect: { ...selectBox },
  count: { marginLeft: 'auto', fontSize: 12, color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap' },
  countLong: { marginLeft: 'auto', fontSize: 12, color: 'var(--ff-text-secondary)', textAlign: 'right', overflowWrap: 'anywhere' },
  countBar: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 12, color: 'var(--ff-text)', background: 'var(--ff-tint)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: '8px 12px', marginBottom: 8 },
  l2: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  input: { ...fieldBox, flex: 1, minWidth: 220 },
  ev: { fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 6, overflowWrap: 'anywhere' },
  actions: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  primaryBtn: { ...primaryBtn },
  secondaryBtn: { ...quietBtn },
  planBtn: { ...quietBtn, padding: '4px 12px' },
  viewBtn: { ...linkBtn, whiteSpace: 'nowrap', marginLeft: 'auto' },
  moreBtn: { width: '100%', padding: 8, background: 'none', border: '1px dashed var(--ff-line-strong)', borderRadius: 8, color: 'var(--ff-text-secondary)', fontSize: 13, cursor: 'pointer', marginBottom: 12 },
  planPop: { position: 'absolute', top: 'calc(100% + 6px)', width: 600, maxWidth: 'calc(100vw - 48px)', maxHeight: '62vh', overflowY: 'auto', background: 'var(--ff-surface)', border: '1px solid var(--ff-line-strong)', borderRadius: 12, boxShadow: '0 10px 30px var(--ff-shadow-mid)', padding: '12px 16px', zIndex: 'var(--ff-z-menu)' },
  planBadge: { background: 'var(--ff-pink-action)', color: 'var(--ff-white)', borderRadius: 8, padding: '0 6px', fontSize: 12, fontWeight: 700 },
  planTitle: { ...headingCard, marginBottom: 4 },
  planType: { fontSize: 11, borderRadius: 8, padding: '0px 8px', background: 'var(--ff-tint)', color: 'var(--ff-pink-action)', whiteSpace: 'nowrap' },
  planRow: { padding: '8px 0', borderTop: '1px solid var(--ff-border)' },
  planActs: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6, paddingLeft: 16 },
  planLine: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, fontSize: 13, padding: '2px 0', color: 'var(--ff-text)' },
  planText: { flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }   // a long tag wraps inside its own room instead of being squeezed beside the badge and buttons (#321)
}
