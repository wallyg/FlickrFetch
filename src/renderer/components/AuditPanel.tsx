import EditPair, { flickrStart, limitLine, overLimit } from './EditPair'
import RenameCard, { type FlickrEditStart } from './RenameCard'
import { useToTop } from '../hooks/useToTop'
import { RecentChanges } from './TitleFixes'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import AuditOverview from './AuditOverview'
import { dash, SectionSwitch } from './DashboardParts'
import RuleRail, { RailHead, RailRow, ListHead, SortBox, EmptyList, ALL_CLEAR_LINE } from './RuleRail'
import { listCount, emptyKind } from '../ui/listCount'
import ReasonMenu, { reasonLines, reasonChosen, filteredLine, type ReasonLine } from '../ui/ReasonMenu'
import { forgetOverview } from './LibraryOverview'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { DEBOUNCE, useDebouncedValue } from '../ui/useDebounce'
import { ROW_STATE, tagsInLine, useEditLine, type RowState } from '../ui/editLine'
import { GLUE_BOUNDARY_SOURCE, searchMisses, listNames, cleanTag } from '../../shared/tags'
import { planChanged, usePlanChanged } from '../ui/planBus'
import { editStart, counted, typedPhotos, nextAfter, CARD_PAGE } from '../ui/tagFinding'
import { logicOf, ruleById } from '../../shared/cleanupRules'
import type { CleanupRuleState } from '../../shared/cleanupRules'
import type { AlbumFitPhoto, AuditCategory, AuditClue, AuditFinding, AuditOdd, AuditSort, AuditStatus, AuditSummary, OddCountStatus, TagMode } from '../../shared/types'
import { oddCountLabel, countLine, twoCapsParts, twoCapsHint, REASON_GROUPS, LOOKALIKE_REASONS } from '../../shared/oddTags'
import { SR_ONLY } from '../ui/StatusDot'
import { quietBtn, primaryBtn, doThisBtn, selectedOn, filterInput, fieldBox, selectBox, fieldCompact, selectCompact, linkBtn, chip as kitChip, chipLabel, faded } from '../ui/kit'
import SelectBar, { tickRows } from './SelectBar'
import EditTagCard, { type EditTagStart } from './EditTagCard'
import TagMenu from './TagMenu'
import RowActions from './RowActions'
import NotFlagged from './NotFlagged'
import { useTagPeek } from './useTagPeek'
import PhotoStrip from './PhotoStrip'
import AddTagCard from './AddTagCard'
import PutBothCard from './PutBothCard'
import TagGroupCard from './TagGroupCard'
import { EditQueueBox } from './EditQueue'
import { GROUP_MAX_TAGS, isGroupCategory, tagsWord, type GroupCategory, type GroupPick } from '../../shared/tagGroup'
import Icon from '../ui/Icon'
import BrokenRow from './BrokenRow'
import { KIND_WORDS } from '../../shared/brokenNames'
import PhotoPeek from './PhotoPeek'
import HoverNote from '../ui/HoverNote'
import { askFineReason } from '../ui/fineReason'
import BackToTop from '../ui/BackToTop'
import LoadFailed from './LoadFailed'
import { useFineReasons, reasonLine } from '../ui/useFineReasons'

// The Audit view of the Tags tab: likely tag problems by type, each with an editable fix.
// Nothing here changes Flickr or your files. "Add to plan" builds a checklist to work through;
// "This one is fine" hides a finding for good (and can be undone).

interface AuditPanelProps {
  refreshKey: number   // changes when the tag list is rescanned
  onViewPhotos: (tags: string[], mode: TagMode) => void
  toolbarLeft?: HTMLElement | null    // where the Overview | Lists switch goes (the Cleanup toolbar)
  stateOf: (id: string) => CleanupRuleState   // Off / Warning / Issue for each check
  openRequest?: { category: AuditCategory; nonce: number } | null   // the front page asking for one list
}

const PAGE = 100

// The words on the left of each row's box (the name and the description of each check come from the rules, shared with Tune checks)
const ROW_LABEL: Record<AuditCategory, string> = {
  glued: 'Becomes these tags',
  several: 'Split into',
  typo: 'Rename to',
  notwin: 'Keep both',
  noaccent: 'Keep both',
  junk: 'Retype as',
  lookalike: 'Retype as',
  pairs: 'Move photos to',
  runon: 'Split into',
  broken: '',
  sentence: 'Replace with',
  spelling: 'Use this spelling',
  usedonce: 'Replace with',
  generic: 'Replace with',
  numbers: 'Replace with',
  possessive: 'Use instead',
  plural: 'Use this tag',
  variant: 'Use this tag',   // the same kind of fix as Singular and plural (#691, Clara 1.4)
  missing: '',
  placetag: '',
  twocaps: 'Retype as',
  filename: 'Replace with'
}
// Only this check says something on a second line (the spellings that were typed); on the others it only repeated what the row already shows.
// Odd characters shows its reason beside the name (and can be filtered by it), Singular and plural its other form beside the box, Photos missing a tag its clues behind Why?
const SHOWS_EVIDENCE: AuditCategory[] = ['spelling', 'typo', 'pairs', 'filename']   // Possible typos says why, including a word in another language or a name (#406); File names and web addresses says which (UAT 3.36)
/** Sentence tags' description with the length the person set in place of the standard 75. */
export const sentenceBlurb = (blurb: string, min: number): string => blurb.replace(/^(.*?)75 or more letters and digits/, `$1${min.toLocaleString('en-US')} or more letters and digits`)
const CATEGORY_INFO: Record<AuditCategory, { name: string; blurb: string; label: string }> = Object.fromEntries(
  (Object.keys(ROW_LABEL) as AuditCategory[]).map(c => [c, { name: ruleById(`tags:${c}`)?.name ?? c, blurb: ruleById(`tags:${c}`)?.blurb ?? '', label: ROW_LABEL[c] }])
) as Record<AuditCategory, { name: string; blurb: string; label: string }>
// How sure a row is, in plain words. Neutral marks (green, amber and red already mean Fine, Warning and Issue). Shown only on the checks where it differs
// from row to row; on the others every row has the same level, so the mark would say nothing. The exact rule for each check is in its (i) note.
const CONF_VARIES: AuditCategory[] = ['glued', 'several', 'typo', 'runon', 'sentence', 'notwin', 'noaccent', 'spelling', 'plural', 'possessive', 'missing']
const CONF_LABEL: Record<string, string> = { high: 'Very likely', medium: 'Possible', low: 'Unlikely' }
// On two checks the lowest level means something milder than Unlikely, and says what
const LOW_LABEL: Partial<Record<AuditCategory, { label: string; hint: string }>> = {
  typo: { label: 'Less certain', hint: 'Less sure: a limit was loosened, or your Mac knows the word (in another language, or as a name). It may be on purpose. The line below says which.' },
  sentence: { label: 'Maybe a long name', hint: 'Mostly capitalized, so it may be a long name, or a list of names, that you meant.' }
}
const confLabel = (c: AuditCategory, level: string): string => (level === 'low' ? LOW_LABEL[c]?.label : undefined) ?? CONF_LABEL[level]
const confHint = (c: AuditCategory, level: string): string => (level === 'low' ? LOW_LABEL[c]?.hint : undefined) ?? CONFIDENCE_HINT[level]
const CONFIDENCE_HINT: Record<string, string> = {
  high: 'Very likely a real problem.',
  medium: 'Possible: worth a look, it could be on purpose.',
  low: 'Unlikely to be a problem: check before changing it.'
}
// What each clue means, for the Why? note on a Photos missing a tag row
const CLUE_TEXT: Record<AuditClue['key'], (n: string, top?: string) => string> = {
  pair: (n, top) => `${n} have a tag you always add together with this one, and this one with it${top ? ` (most often ${top})` : ''}`,
  habit: (n, top) => `${n} carry a tag that nearly always comes with this one${top ? ` (most often ${top})` : ''}`,
  album: n => `${n} are in an album where nearly every photo has this tag`,
  titlePlace: n => `${n} start their title with a place where nearly every photo has this tag, or with this tag itself`,
  titleArea: n => `${n === '1' ? '1 photo names this area in its title' : `${n} photos name this area in their title`} ("Place - Area: …"), and most of that place's photos have this tag`,
  near: n => `${n} were taken right beside photos that all have it`,
  titleName: n => `${n} have a title that contains its name`
}
// The left column groups the checks by what they are about (Issues first inside each group)
const TAG_GROUPS: { title: string; ids: string[] }[] = [
  { title: 'Typos and run-together words', ids: ['glued', 'several', 'runon', 'broken', 'sentence', 'typo', 'junk', 'pairs', 'lookalike', 'plural', 'variant', 'possessive', 'spelling', 'twocaps'].map(c => `tags:${c}`) },
  { title: 'Accents', ids: ['notwin', 'noaccent'].map(c => `tags:${c}`) },
  { title: 'Tags that say nothing', ids: ['generic', 'numbers', 'filename', 'usedonce'].map(c => `tags:${c}`) },
  { title: 'Gaps', ids: ['missing', 'placetag'].map(c => `tags:${c}`) }
]
const ALL_CATEGORIES: AuditCategory[] = ['glued', 'several', 'typo', 'junk', 'pairs', 'lookalike', 'runon', 'broken', 'sentence', 'notwin', 'noaccent', 'spelling', 'generic', 'numbers', 'filename', 'usedonce', 'plural', 'variant', 'possessive', 'missing', 'placetag', 'twocaps']   // variant right after plural: the rail follows this order inside a group (#691, Clara 1.2)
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

// Lookalike characters (3.36): a curly apostrophe or a long dash is easy to miss, so it's marked in the tag's name; an accent stored apart from its letter,
// or an invisible character, can't be seen at all, so those rows say so
const LOOKS_SAME = ['accent separate from its letter', 'invisible character']
const LOOKALIKE_MARK = /([\u2018\u2019\u201A\u201B\u201C\u201D\u2010-\u2015\u2212])/
function MarkedName({ text }: { text: string }): React.JSX.Element {
  const parts = text.split(LOOKALIKE_MARK)
  if (parts.length === 1) return <>{text}</>
  return <>{parts.map((p, i) => (i % 2 === 1 ? <mark key={i} style={styles.lookalike} title="A lookalike character: Flickr treats it as different from the usual one">{p}</mark> : p))}</>
}

// The slipped capitals marked like Lookalike characters' odd character, so "RIte" stands out from "Rite" (#661)
function TwoCapsName({ text }: { text: string }): React.JSX.Element {
  const parts = twoCapsParts(text)
  if (parts.length === 1) return <>{text}</>
  // The name stays readable, with hidden words after it (D10); the mark has no side padding, so the word doesn't look split (D9)
  return <>{parts.map((p, i) => (i % 2 === 1 ? <mark key={i} style={styles.inWord} title="Typed with two capitals at the start">{p}</mark> : p))}<span style={SR_ONLY}>{` (${twoCapsHint(text)})`}</span></>
}

// What an empty list says when its check has never found anything here (#691, Clara 2.2)
const NEVER_FOUND: Partial<Record<AuditCategory, string>> = {
  broken: 'Nothing here needs a look right now. This check learns your names from tags of two or more words on at least 5 of your photos, so in a small library it may find none.',
  variant: 'Nothing here needs a look right now. This check learns your usual way of writing a name from a tag on at least 10 of your photos, and it knows only English ways, such as St. and Saint, & and "and", Theatre and Theater.'
}
const OTHER = '\u0000other'   // the picker's "Type a different tag…" choice
// A Photos missing a tag row: the tag, how sure, how many photos may need it, why (on hover), and the photos themselves on request.
// No country or state tag uses the same row (#303): the place's tag, its photos, and the first time, a line to confirm the tag or pick another.
function MissingRow({ f, onChange, onShow, onConfirm, addState }: { f: AuditFinding; onChange: (f: AuditFinding, next: 'open' | 'plan' | 'fine') => void; onShow: () => void; onConfirm?: (tag: string) => void; addState?: RowState }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [photos, setPhotos] = useState<AlbumFitPhoto[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  // A confirmed or changed tag changes which photos need it: read them again, so Add never sends ones that already have it (3.35 code review)
  useEffect(() => { setPhotos(null); setTicked(new Set()) }, [f.display, f.count])
  useEffect(() => {
    if (!open || photos) return
    let alive = true
    void window.flickrAPI.getAuditPhotoIds(f.tag, f.category).then(ids => window.flickrAPI.getPhotoCards(ids))
      .then(p => { if (alive) { setPhotos(p); setTicked(new Set(p.map(x => x.photoId))) } }).catch(() => { if (alive) setPhotos([]) })
    return () => { alive = false }
  }, [open, photos, f.tag])
  const toggle = (id: string, on: boolean): void => setTicked(prev => { const n = new Set(prev); if (on) n.add(id); else n.delete(id); return n })
  const place = f.place
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')
  const why = place
    ? ['# Why these photos', `You tagged ${place.share}% of your photos taken in ${place.name} with "${f.display}".`].join('\n')
    : ['# Why these photos', ...(f.clues ?? []).map(c => `- ${CLUE_TEXT[c.key](c.n.toLocaleString(), c.top)}`), 'A photo can have several of these. A tag is suggested only when at least two of these reasons agree, or when one is a pair of tags you always add together, or when the title names the area.'].join('\n')
  const unconfirmed = !!place && !place.confirmed && !f.unflagged
  const picking = open && photos !== null
  const [adding, setAdding] = useState<string[] | null>(null)   // the photos the Add card opens with (#412)
  const pickedCount = picking ? ticked.size : f.count
  const startAdd = (): void => { void (picking ? Promise.resolve([...ticked]) : window.flickrAPI.getAuditPhotoIds(f.tag, f.category)).then(ids => { if (ids.length) setAdding(ids) }).catch(() => undefined) }
  return (
    <div style={styles.card}>
      <div style={faded(f.status)}>
      <div style={styles.l1}>
        <span style={styles.tagName}>{place ? place.name : f.display}</span>   {/* No country or state tag: the row is the place (3.35 UAT) */}
        {!f.unflagged && CONF_VARIES.includes('missing') && <span title={confHint('missing', f.confidence)} style={{ ...styles.pill, ...(f.confidence === 'high' ? styles.confVery : f.confidence === 'low' ? styles.pillLow : styles.confPossible) }}>{confLabel('missing', f.confidence)}</span>}
        {!f.unflagged && <span style={styles.count}>{place ? `${f.count.toLocaleString()} ${place.publicOnly ? 'public ' : ''}photo${f.count === 1 ? '' : 's'} without "${f.display}"` : `${f.count.toLocaleString()} photo${f.count === 1 ? '' : 's'} may need it`}</span>}
      </div>
      {unconfirmed && onConfirm && (
        <div style={styles.confirm} role="group" aria-label={`Your tag for ${place.name}`}>
          <span>Your tag for {place.name} seems to be <b>"{f.display}"</b>.{place.tags.length > 1 ? ` A photo with ${place.tags.filter(t => t !== f.display).map(t => `"${t}"`).join(' or ')} counts too.` : ''}</span>
          <button style={styles.secondaryBtn} onClick={() => onConfirm(f.display)}>That's right</button>
          {pick === OTHER ? (
            <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input style={fieldCompact} value={other} autoFocus placeholder={`Your tag for ${place.name}`} aria-label={`Your tag for ${place.name}`} onChange={e => setOther(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && other.trim()) onConfirm(other.trim()); if (e.key === 'Escape') setPick('') }} />
              <button style={styles.secondaryBtn} disabled={!other.trim()} onClick={() => onConfirm(other.trim())}>Use it</button>
            </span>
          ) : (
            <select style={selectCompact} value={pick} aria-label={`Pick another tag for ${place.name}`} onChange={e => { setPick(e.target.value); if (e.target.value && e.target.value !== OTHER) onConfirm(e.target.value) }}>
              <option value="">Pick another tag…</option>
              {place.tags.filter(t => t !== f.display).map(t => <option key={t} value={t}>{t}</option>)}
              <option value={OTHER}>Type a different tag…</option>
            </select>
          )}
        </div>
      )}
      {f.unflagged ? <NotFlagged /> : <div style={styles.ev}><HoverNote text={why} block={false}>Why these photos?</HoverNote></div>}
      {open && (!photos ? <div style={{ ...styles.muted, marginTop: 8 }}>Loading photos…</div> : <PhotoStrip photos={photos} ticked={ticked} onToggle={toggle} />)}
      </div>
      <div style={styles.actions}>
        <RowActions status={f.status} onStatus={next => onChange(f, next)} unflagged={f.unflagged}
          planTitle="Add it to your plan until you have added the tag. It leaves the plan by itself after an Update, once no photo needs it."
          lead={f.unflagged ? undefined : <button style={styles.secondaryBtn} aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide the photos' : `Show the ${f.count.toLocaleString()} photo${f.count === 1 ? '' : 's'}`}</button>}
          noFix={unconfirmed ? 'Press That\'s right or Pick another tag to add it' : picking && ticked.size === 0 ? (photos && photos.length === 0 ? 'Couldn\'t load the photos.' : 'Select a photo to add the tag') : undefined}
          // Add the tag from FlickrFetch, after seeing the photos (#412); Flickr's organizer moves under Open (owner, 3.39 moved-controls list)
          edit={addState ? <span style={styles.queuedLabel} role="status" title={ROW_STATE[addState].why}>{ROW_STATE[addState].text}</span>
            : f.unflagged || unconfirmed || (picking && ticked.size === 0) ? undefined
            : <button style={doThisBtn} title={`Shows the photos first. You can uncheck any, and Undo takes the tag off again.`} onClick={startAdd}>{`Add "${f.display}" to ${pickedCount.toLocaleString()} photo${pickedCount === 1 ? '' : 's'}…`}</button>}
          places={[
            { line: 'This tag in FlickrFetch', button: 'Open in FlickrFetch', inApp: true, go: onShow },
            ...(f.unflagged ? [] : [{ line: pickedCount === 1 ? "The photo in Flickr's organizer" : `The ${pickedCount.toLocaleString()} photos in Flickr's organizer`, button: "Open in Flickr's organizer", key: `${f.tag}|${picking ? ticked.size : 'all'}`,
              ids: () => (picking ? Promise.resolve([...ticked]) : window.flickrAPI.getAuditPhotoIds(f.tag, f.category)) }]),
            ...(f.flickrUrl && !place ? [{ line: 'This tag on Flickr', button: 'Open on Flickr', title: "Open this tag's page on your Flickr account", external: true, go: () => window.flickrAPI.openExternal(f.flickrUrl) }] : [])
          ]} />
      </div>
      {adding && <AddTagCard findingTag={f.tag} category={f.category === 'placetag' ? 'placetag' : 'missing'} tag={f.display} ids={adding} onClose={() => setAdding(null)} />}
    </div>
  )
}

const TOO_MANY = { wait: `One edit can fix ${GROUP_MAX_TAGS} tags at most. Uncheck some to fix the rest together.` }

export default function AuditPanel({ refreshKey, onViewPhotos, toolbarLeft, stateOf, openRequest }: AuditPanelProps): React.JSX.Element {
  const [summary, setSummary] = useState<AuditSummary | null>(null)
  const [section, setSection] = useState<'overview' | 'lists'>('overview')
  const [category, setCategory] = useState<AuditCategory>('glued')
  const [status, setStatus] = useState<AuditStatus>('open')
  const [sort, setSort] = useState<AuditSort>('suggested')
  // How sure a row is only differs from row to row on some checks; on the rest there is nothing to sort by, so those lists keep Suggested order
  const sureSort = CONF_VARIES.includes(category)
  const sortNow: AuditSort = (!sureSort && sort === 'unsure') || (category !== 'sentence' && sort === 'longest') ? 'suggested' : sort
  const [search, setSearch] = useState('')
  const typed = useDebouncedValue(search, search ? DEBOUNCE.typing : 0)   // typing waits a moment so every key does not search; clearing the box is at once
  const [reason, setReason] = useState('')   // Odd characters: show only one kind of problem
  const [reasons, setReasons] = useState<Record<string, number> | undefined>(undefined)
  const [rows, setRows] = useState<AuditFinding[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [flickrCard, setFlickrCard] = useState<FlickrEditStart | null>(null)   // Edit on Flickr…, opened from a row with its fix filled in (#660)
  const [editCard, setEditCard] = useState<EditTagStart | null>(null)   // the Edit tag card, opened from a finding with its fix filled in (#312)
  const [editAt, setEditAt] = useState<{ key: string; at: number; n: number } | null>(null)   // which row it was opened from, for Fix the next typo (#408)
  const [listSaved, setListSaved] = useState<string | null>(null)  // last list spreadsheet
  const requestRef = useRef(0)
  const pickedStart = useRef(false)
  const filterRef = useRef<HTMLInputElement | null>(null)
  useFindShortcut(!!toolbarLeft && section === 'lists', filterRef)   // Cmd+F while this list is showing goes to the Filter box

  // Sentence tags' description says the length you set, not the standard 75 (UAT 3.30, Clara); it is read again with each summary, as after Settings closes
  const [sentenceMin, setSentenceMin] = useState(75)
  const loadSummary = useCallback(async () => {
    const s = await window.flickrAPI.getAuditSummary()
    setSummary(s)
    void window.flickrAPI.getSettings().then(st => { const n = Number(st.healthSentenceMin); if (Number.isFinite(n) && n >= 20 && n <= 200) setSentenceMin(Math.round(n)) }).catch(() => undefined)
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
    setReason('')   // a kind chosen earlier could hide the row this was opened for (Clara, 3.40 M1)
  }, [openRequest?.nonce])

  // Reading the list again after a change (a new scan, a fix, the Plan box) keeps as many rows as were showing, so Show more doesn't snap back,
  // and while it reads, the rows' buttons wait ("Updating the list…"), so a click can't land on a row that is about to move (#436)
  const shown = useRef(0)
  shown.current = rows.length
  const [updating, setUpdating] = useState(false)
  const listRef = useToTop([category, status, sortNow, typed, reason].join('|'))
  const loadRows = useCallback(async (offset: number, keep = false): Promise<void> => {
    const req = ++requestRef.current
    const again = offset === 0 && keep && shown.current > 0
    if (offset === 0 && !again) setLoading(true)
    if (again) setUpdating(true)
    setFailed(false)
    try {
      const page = await window.flickrAPI.listAuditFindings({ category, status, search: typed, sort: sortNow, reason: (category === 'junk' || category === 'lookalike' || category === 'broken' || category === 'spelling') && reason ? reason : undefined, offset, limit: again ? Math.max(PAGE, shown.current) : PAGE })
      if (req !== requestRef.current) return
      setRows(prev => (offset === 0 ? page.rows : [...prev, ...page.rows]))
      setTotal(page.total)
      setReasons(page.reasons)
      setLoading(false); setUpdating(false)
    } catch {
      if (req !== requestRef.current) return
      setFailed(true); setLoading(false); setUpdating(false)
    }
  }, [category, status, sortNow, typed, reason])
  // One Reason menu on every list (3.37, #611): Odd characters and Lookalike characters say Reason; Typed more than one way says Spellings and still
  // opens on Spacing or punctuation differs (its All is first, but not the default)
  const menu = useMemo((): { label: string; lines: ReasonLine[]; allValue: string } | null => {
    if (!reasons) return null
    if (category === 'junk') return { label: 'Reason', allValue: '', lines: reasonLines(reasons, { groups: REASON_GROUPS, reasons: Object.keys(reasons).sort() }) }
    if (category === 'lookalike') return { label: 'Reason', allValue: '', lines: reasonLines(reasons, { reasons: LOOKALIKE_REASONS }) }
    if (category === 'broken') return { label: 'Kind', allValue: '', lines: reasonLines(reasons, { reasons: Object.values(KIND_WORDS) }) }
    if (category === 'spelling') return { label: 'Spellings', allValue: 'all', lines: [
      { value: 'all', label: 'All', count: (reasons.other ?? 0) + (reasons.caps ?? 0) },
      { value: '', label: 'Spacing or punctuation differs', count: reasons.other ?? 0 },
      { value: 'caps', label: 'Only capitals differ', count: reasons.caps ?? 0 },
    ] }
    return null
  }, [reasons, category])
  const narrowed = !!menu && reason !== menu.allValue
  const chosen = menu && narrowed ? reasonChosen(menu.lines, reason, menu.allValue) : ''
  useEffect(() => { setReason('') }, [category, status])


  // A new check, filter or sort starts from the top; a new scan of the same list keeps the rows that were showing
  const lastLoad = useRef(loadRows)
  useEffect(() => {
    const same = lastLoad.current === loadRows
    lastLoad.current = loadRows
    void loadRows(0, same)
  }, [loadRows, refreshKey])

  // Fixes in the queue, so their rows say Queued until their turn, then Saving… and Saved to Flickr (#669, #765). A Put both edit keeps its tag and adds the other, so both rows say it
  const editLine = useEditLine(), inLine = useMemo(() => tagsInLine(editLine), [editLine])
  const [putBoth, setPutBoth] = useState<{ a: string; b: string } | null>(null)   // Put both on every photo (owner, 3.39 UAT)

  // A check that never found anything says why, instead of "everything is fixed" (#691, Clara 2.2): nothing open, planned or marked fine
  const sumRow = summary?.rows.find(r => r.category === category)
  const neverFound = !!sumRow && sumRow.open === 0 && sumRow.plan === 0 && sumRow.fine === 0 && category in NEVER_FOUND
  // The lists that can only tell which photos use a spelling by reading them. Counting runs by itself after every library update, one list after another
  // (#704, owner, 3.40): the bar says what it is doing about this list, and there is nothing to press but Stop
  const [oddCount, setOddCount] = useState<OddCountStatus | null>(null)
  const [typedView, setTypedView] = useState<{ photos: AlbumFitPhoto[]; name: string } | null>(null)   // only the photos spelled the odd way
  const scope = category === 'junk' || category === 'twocaps' || category === 'possessive' || category === 'lookalike' ? category : undefined
  const counts = scope !== undefined
  useEffect(() => {
    if (!counts) return
    let alive = true
    void window.flickrAPI.startOddCount().then(() => window.flickrAPI.getOddCountStatus(scope)).then(s => { if (alive) setOddCount(s) }).catch(() => undefined)
    return () => { alive = false }
  }, [category, status, total, refreshKey])
  useEffect(() => {
    setOddCount(null)
    if (counts) return () => { void window.flickrAPI.oddCountSeen(scope).catch(() => undefined) }   // what a finished count said stays until you leave the list
    return undefined
  }, [category])
  const ticks = useRef(0)
  const afterRead = useRef<(going: boolean) => void>(() => undefined)
  afterRead.current = going => {
    ticks.current++
    // While another list is counted, this one's line only needs a look now and then
    if (counts && (!going || oddCount?.running || !oddCount || ticks.current % 10 === 0)) void window.flickrAPI.getOddCountStatus(scope).then(setOddCount).catch(() => undefined)
    if (!going) { forgetOverview(); void loadSummary() }
    if (counts && (!going || (ticks.current % 20 === 0 && rows.length === 0))) void loadRows(0, true)   // rows stay put while counting runs (#436); an empty list fills in as photos are read
  }
  useEffect(() => window.flickrAPI.onOddCountProgress(s => afterRead.current(s.running)), [])
  // Names you usually write another way (#691, Clara 1.5): In FlickrFetch shows the row's own photos, the ones with the rare form alone, as its count says
  const showOwn = (f: AuditFinding): void => { void (async () => {
    const ids = await window.flickrAPI.getAuditPhotoIds(f.tag, f.category)
    const photos: AlbumFitPhoto[] = []
    for (let i = 0; i < ids.length; i += CARD_PAGE) photos.push(...await window.flickrAPI.getPhotoCards(ids.slice(i, i + CARD_PAGE)))
    if (photos.length) setTypedView({ photos, name: f.category === 'broken' ? f.replacement ? `${f.display}, likely meant ${f.replacement}` : f.display : `Tagged ${f.display}, not ${f.replacement}` })
  })().catch(() => undefined) }
  const showTyped = (tag: string, odd: AuditOdd, category?: AuditCategory): void => { void typedPhotos(tag, odd, category).then(v => { if (v.photos.length) setTypedView(v) }).catch(() => undefined) }
  const countSays = oddCount ? countLine(oddCount) : ''
  const countBar = counts && status !== 'fine' && oddCount && (countSays || oddCount.message) ? (
    <div style={styles.countBar}>
      <span style={{ flex: '1 1 320px', minWidth: 0 }}>
        {countSays}
        {oddCount.message ? <span style={{ display: 'block' }} role="status">{oddCount.message}</span> : null}
      </span>
      {oddCount.running && <button style={styles.secondaryBtn} title="Stops counting until the next library update" onClick={() => void window.flickrAPI.stopOddCount()}>Stop</button>}
    </div>
  ) : null

  // Open in FlickrFetch on a Photos missing a tag row, as a tag's menu does it: a tag with a kept symbol opens from the library list
  const tagPeek = useTagPeek()
  const showTag = (display: string): void => {
    if (searchMisses(display)) tagPeek.show([listNames(display)], 'any', `Tag ${display}`, () => onViewPhotos([display], 'any'))
    else onViewPhotos([display], 'any')
  }
  const keyOf = (f: AuditFinding): string => `${f.category}|${f.tag}`
  // Ticking several rows (#487): the tray at the bottom says how many tags and photos, puts them in or out of your plan, or opens all their photos
  // in Flickr's organizer at once. Ticks clear when the list changes and stay through a new sort. Photos missing a tag has its own photo ticks.
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const lastTick = useRef<string | null>(null)
  const pickRow = (e: React.MouseEvent<HTMLInputElement>, key: string): void => { const on = e.currentTarget.checked, shift = e.shiftKey, last = lastTick.current; setTicked(prev => tickRows(prev, rows.map(keyOf), key, on, shift, last)); lastTick.current = key }
  // Update now on a Names broken into pieces row, after fixing its photos in Flickr's organizer (#690, Clara F4)
  const fineWhy = useFineReasons(`tags:${category}`, rows.map(keyOf), status === 'fine')   // your reason on each Marked fine row (UX review 24)
  useEffect(() => { setTicked(new Set()) }, [category, status, typed, reason])
  useEffect(() => { setTicked(prev => { const here = new Set(rows.map(keyOf)); const next = new Set([...prev].filter(k => here.has(k))); return next.size === prev.size ? prev : next }) }, [rows])   // a row that leaves is no longer ticked
  const [tickIds, setTickIds] = useState<string[] | null>(null)   // every photo of the ticked rows, once counted
  useEffect(() => {
    setTickIds(null)
    if (ticked.size === 0) return
    let alive = true
    const picked = rows.filter(r => ticked.has(keyOf(r)))
    void Promise.all(picked.map(f => window.flickrAPI.getAuditPhotoIds(f.tag, f.category))).then(lists => { if (alive) setTickIds([...new Set(lists.flat())]) }).catch(() => undefined)
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticked])
  // Fix 8 tags… (#330): the accent lists can add the other spelling to several tags' photos in one edit
  const [group, setGroup] = useState<{ category: GroupCategory; picks: GroupPick[] } | null>(null), [queueBox, setQueueBox] = useState(false)
  const checkGroup = (): void => {
    if (isGroupCategory(category)) setGroup({ category, picks: rows.filter(r => ticked.has(keyOf(r))).map(f => { const box = drafts[keyOf(f)]; return box === undefined || box === f.replacement ? { tag: f.tag } : { tag: f.tag, box } }) })
  }
  const planTicked = async (next: 'plan' | 'open'): Promise<void> => {
    const picked = rows.filter(r => ticked.has(keyOf(r)))
    for (const f of picked) await window.flickrAPI.setAuditStatus({ tag: f.tag, category: f.category, status: next, replacement: drafts[keyOf(f)] ?? f.replacement })
    setTicked(new Set()); forgetOverview(); await loadSummary(); await loadRows(0, true); planChanged('tags')
  }
  const canEdit = (f: AuditFinding): boolean => f.category !== 'missing' && f.category !== 'placetag' && f.category !== 'broken' && !overLimit(f, drafts[keyOf(f)] ?? f.replacement) && !(f.odd && f.odd.unread === 0 && f.odd.found === 0)
  const openEdit = (f: AuditFinding, at: number): void => {
    setEditAt(prev => ({ key: keyOf(f), at, n: (prev?.n ?? 0) + 1 }))
    setEditCard(editStart(f, drafts[keyOf(f)] ?? f.replacement))
  }
  // The finding after the one the card was opened from: the row below it, or, once the list has been read again without it, the row now in its place
  // While walking with Change and next (#410), rows just sent are not offered again before the list is read again without them
  const [walk, setWalk] = useState<{ on: boolean; sent: Set<string> }>({ on: false, sent: new Set() })
  const nextFinding = editCard && editAt ? nextAfter(rows, keyOf, editAt, f => canEdit(f) && !walk.sent.has(f.display)) : null
  const change = async (f: AuditFinding, next: 'open' | 'plan' | 'fine'): Promise<void> => {
    const twins = await window.flickrAPI.setAuditStatus({ tag: f.tag, category: f.category, status: next, replacement: drafts[keyOf(f)] ?? f.replacement })
    if (next === 'fine') askFineReason({ checkId: `tags:${f.category}`, key: `${f.category}|${f.tag}`, label: [f.display, ...twins.map(t => t.display)].join(' and '),
      ...(f.category === 'typo' && f.replacement ? { pair: [f.display, f.replacement] as [string, string] } : {}), later: () => void change(f, 'plan'),
      undo: () => void (async () => { const back = { tag: f.tag, category: f.category, replacement: drafts[keyOf(f)] ?? f.replacement }; await window.flickrAPI.setAuditStatus({ ...back, status: 'open' }); if (f.status === 'plan') await window.flickrAPI.setAuditStatus({ ...back, status: 'plan' }); forgetOverview(); await loadSummary(); await loadRows(0, true); planChanged('tags') })() })
    forgetOverview()
    setRows(prev => prev.filter(r => keyOf(r) !== keyOf(f)))   // it moves to another status list
    setTotal(t => Math.max(0, t - 1))
    await loadSummary()
    planChanged('tags')
    if (twins.length) void loadRows(0, true)   // its accent twin moved with it
  }

  const row = summary?.rows.find(r => r.category === category)
  // The Plan box took a tag off the plan: the lists and counts are read again
  usePlanChanged(['box'], () => { forgetOverview(); void loadSummary(); void loadRows(0, true) })
  // The Mac's spell checker answered about tag words in your spelling languages (#406)
  const reread = useRef<() => void>(() => undefined)
  reread.current = () => { forgetOverview(); void loadSummary(); void loadRows(0, true) }
  useEffect(() => window.flickrAPI.onTagSpellingChecked(() => reread.current()), [])
  const info = CATEGORY_INFO[category]

  const sectionSwitch = <SectionSwitch section={section} onChange={setSection} />
  if (summary && !summary.hasIndex) {
    return <div style={styles.empty}>Build your library list first: press the Library button at the top.</div>
  }

  return (
    <div style={styles.wrap}>
      {editCard && <EditTagCard key={editAt?.n} initialFrom={editCard.from} initialTo={editCard.to} startDeleting={editCard.deleting} onlyPhoto={editCard.photo} typed={editCard.typed} straight
        next={nextFinding ? { label: category === 'typo' ? 'Fix the next typo' : 'Fix the next one', go: (walking, sent) => { if (walking) setWalk(w => ({ on: true, sent: new Set([...w.sent, ...(sent ?? [])]) })); openEdit(nextFinding.row, nextFinding.at) } } : undefined}
        walking={walk.on}
        onClose={() => { setEditCard(null); setEditAt(null); setWalk({ on: false, sent: new Set() }) }} />}
      {group && <TagGroupCard category={group.category} picks={group.picks} onClose={() => setGroup(null)} onStarted={() => { setGroup(null); setTicked(new Set()); setQueueBox(true) }} />}
      {queueBox && <EditQueueBox onClose={() => setQueueBox(false)} />}
      {flickrCard && <RenameCard {...flickrCard} onClose={() => setFlickrCard(null)} />}
      {tagPeek.peekNode}
      {typedView && <PhotoPeek photos={typedView.photos} start={0} sourceName={typedView.name} onClose={() => setTypedView(null)} />}
      {putBoth && <PutBothCard a={putBoth.a} b={putBoth.b} onClose={() => setPutBoth(null)} />}
      {toolbarLeft ? createPortal(sectionSwitch, toolbarLeft) : <div style={dash.switchRow}>{sectionSwitch}</div>}

      {section === 'overview' && (
        <AuditOverview refreshKey={refreshKey} onOpenList={(c, st) => { setCategory(c); setStatus(st); setSection('lists') }} />
      )}
      {/* The lists stay built while Summary shows, only hidden, so going back to Lists keeps your place and scroll (#679) */}
      <div style={section === 'overview' ? { display: 'none' } : { display: 'contents' }}>
      <div style={styles.body}>
        <div style={styles.railCol}>
        <div style={styles.rail}>
          <RuleRail
            rules={ALL_CATEGORIES.map(c => ({ id: `tags:${c}`, name: CATEGORY_INFO[c].name, count: summary?.rows.find(x => x.category === c)?.open ?? 0, ...(!summary || summary.pending?.includes(c) ? { pending: true, pendingTip: 'Being worked out. It takes a few seconds.' } : {}) }))}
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
          <RailHead>This list</RailHead>
          <button style={{ ...styles.secondaryBtn, width: '100%' }} title="Save the rows shown as a spreadsheet" onClick={async () => { setListSaved(await window.flickrAPI.saveAuditListCsv({ category, status, search, sort: sortNow, reason: menu && reason ? reason : undefined })) }}>Export this list</button>
          {listSaved && <div style={{ ...styles.muted, padding: '6px 8px 2px' }}>Saved to {listSaved.split('/').pop()} <button style={{ ...styles.viewBtn, marginLeft: 0 }} onClick={() => window.flickrAPI.showInFinder(listSaved)}>Show in Finder</button></div>}
        </div>
        </div>

        <div style={styles.main}>
          <ListHead filter={<span style={{ position: 'relative', display: 'inline-flex' }}><input ref={filterRef} style={{ ...filterInput, width: 240, minWidth: 160, paddingRight: 32 }} placeholder="Filter this list…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Filter this list" />{search && <button style={styles.clearX} onClick={() => { setSearch(''); filterRef.current?.focus() }} aria-label="Clear the filter"><Icon name="close" /></button>}</span>} selectAll={category === 'missing' || category === 'placetag' ? undefined : { ticked: ticked.size, shown: rows.length, onAll: () => setTicked(new Set(rows.map(keyOf))), onNone: () => setTicked(new Set()) }} sort={<span style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>{menu && <ReasonMenu label={menu.label} value={reason} onChange={setReason} lines={menu.lines} />}<SortBox<AuditSort> value={sortNow} onChange={setSort} options={[
            ...(sureSort ? [{ value: 'suggested' as const, label: 'Most sure first' }, { value: 'unsure' as const, label: 'Least sure first' }] : [{ value: 'suggested' as const, label: category === 'broken' ? 'Uploaded together' : 'Suggested order' }]), ...(category === 'sentence' ? [{ value: 'longest' as const, label: 'Longest first' }] : []), { value: 'most', label: 'Most photos' }, { value: 'fewest', label: 'Fewest photos' },
            { value: 'alpha', label: 'A to Z' }, { value: 'alphaDesc', label: 'Z to A' }]} /></span>} tip={logicOf(`tags:${category}`)} count={loading && rows.length === 0 ? '' : `${listCount(total, category === 'placetag' ? 'place' : category === 'broken' ? 'name' : 'tag', status)}${chosen && total > 0 ? ` · ${menu?.label}: ${chosen}` : ''}${updating ? ' · Updating…' : ''}`} action={<RecentChanges />}>
            {category === 'sentence' ? sentenceBlurb(info.blurb, sentenceMin) : info.blurb}
          </ListHead>
          {countBar}

          <div ref={listRef} style={styles.list}>
            {failed && rows.length === 0 ? <LoadFailed what="this list" onRetry={() => void loadRows(0)} />
              : rows.length === 0 && (loading || summary?.pending?.includes(category)) ? <div style={styles.muted}>Checking your tags…</div>
              : rows.length === 0 ? ((k => k === 'clear' && neverFound ? <EmptyList clear title="Nothing to review">{NEVER_FOUND[category]}</EmptyList>
                : k === 'clear' ? <EmptyList clear title="Nothing left to review">{ALL_CLEAR_LINE}</EmptyList>
                : <EmptyList>{k === 'filtered' ? filteredLine({ search, reason: narrowed, menu: menu?.label }) : k === 'plan' ? 'Nothing from this check is in your plan.' : 'Nothing marked fine yet.'}</EmptyList>)(emptyKind(status, !!search || narrowed)))
              : rows.map(f => {
                const key = keyOf(f)
                if (category === 'missing') return <MissingRow key={key} f={f} addState={inLine.adds.get(cleanTag(f.display))} onChange={(x, st) => void change(x, st)} onShow={() => showTag(f.display)} />
                if (category === 'placetag') return <MissingRow key={key} f={f} addState={inLine.adds.get(cleanTag(f.display))} onChange={(x, st) => void change(x, st)} onShow={() => showTag(f.display)} onConfirm={tag => { if (f.place) void window.flickrAPI.confirmPlaceTag(f.place.key, tag).then(() => loadRows(0)) }} />
                if (category === 'broken') return (
                  <div key={key} style={{ ...styles.card, ...styles.cardRow, ...(ticked.has(key) ? styles.cardOn : {}) }}>
                    <input type="checkbox" style={styles.tick} checked={ticked.has(key)} aria-label={`Select ${f.display}`} onClick={e => pickRow(e, key)} onChange={() => undefined} />
                    <div style={{ flex: 1, minWidth: 0, ...(updating ? styles.dim : {}) }} title={updating ? 'Updating the list…' : undefined} onClickCapture={updating ? e => { e.preventDefault(); e.stopPropagation() } : undefined}>
                      <BrokenRow f={f} reason={status === 'fine' ? reasonLine(fineWhy[key]) : null} onChange={(x, st) => void change(x, st)} onShow={() => showOwn(f)} onFilter={name => { setReason(''); setSearch(name) }} />
                    </div>
                  </div>
                )
                const state = inLine.edits.get(cleanTag(f.display))
                return (
                  <div key={key} style={{ ...styles.card, ...styles.cardRow, ...(ticked.has(key) ? styles.cardOn : {}) }}>
                    <input type="checkbox" style={styles.tick} checked={ticked.has(key)} aria-label={`Select ${f.display}`}
                      onClick={e => pickRow(e, key)} onChange={() => undefined} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={faded(f.status)}>
                    <div style={styles.l1}>
                      <span style={styles.tagName}>{category === 'glued' ? <GluedName text={f.display} /> : category === 'junk' || category === 'pairs' || category === 'lookalike' ? <MarkedName text={f.display} /> : category === 'twocaps' ? <TwoCapsName text={f.display} /> : f.display}</span>
                      {!f.unflagged && CONF_VARIES.includes(category) && <span title={confHint(category, f.confidence)} style={{ ...styles.pill, ...(f.confidence === 'high' ? styles.confVery : f.confidence === 'low' ? styles.pillLow : styles.confPossible) }}>{confLabel(category, f.confidence)}</span>}
                      {(category === 'junk' || category === 'lookalike') && <span style={styles.reasonLabel}>{f.evidence}</span>}
                      {category === 'sentence' && <span style={styles.reasonLabel} title="Counted the way Flickr stores a tag: spaces and punctuation don’t count. You can change the length in Settings › Health Check › Tune checks.">{f.tag.length.toLocaleString()} letters and digits</span>}
                      <span style={f.odd ? styles.countLong : styles.count}>{f.odd ? oddCountLabel(f.odd) : `${f.count.toLocaleString()} photo${f.count === 1 ? '' : 's'}`}</span>
                    </div>
                    {category === 'lookalike' && LOOKS_SAME.includes(f.evidence) && <div style={styles.muted}>Looks the same, but Flickr sees a different tag.</div>}
                    <div style={styles.l2}>
                      <label style={styles.muted}>{info.label}</label>
                      <input
                        style={styles.input}
                        value={drafts[key] ?? f.replacement}
                        placeholder={f.replacement === '' ? 'New name, or leave empty to delete' : undefined}
                        onChange={e => setDrafts(d => ({ ...d, [key]: e.target.value }))}
                        aria-label={`${info.label || 'Replace with'}, for ${f.display}`}   // says which tag the box is for (Clara C1, 3.39)
                      />
                      {(category === 'plural' || category === 'variant') && <span style={styles.besideBox}>{f.evidence}</span>}
                    </div>
                    {f.unflagged && <NotFlagged />}
                    {status === 'fine' && reasonLine(fineWhy[key]) && <div style={styles.ev}>{reasonLine(fineWhy[key])}</div>}
                    {SHOWS_EVIDENCE.includes(category) && !f.unflagged && <div style={styles.ev}>{f.evidence}{f.spellings.length > 1 && category === 'spelling' ? ` · ${f.spellings.join(' · ')}${f.moreSpellings ? ` · and ${f.moreSpellings} more` : ''}` : ''}</div>}
                    </div>
                    {status !== 'fine' && !f.unflagged && limitLine(f, drafts[key] ?? f.replacement) && <div style={styles.ev}>{limitLine(f, drafts[key] ?? f.replacement)}</div>}
                    <div style={{ ...styles.actions, ...(updating ? styles.dim : {}) }} title={updating ? 'Updating the list…' : undefined}>
                      <div style={updating ? styles.waiting : styles.asIs} onClickCapture={updating ? e => { e.preventDefault(); e.stopPropagation() } : undefined}>
                      <RowActions status={f.status} onStatus={next => void change(f, next)} unflagged={f.unflagged}
                        edit={state ? <span style={styles.queuedLabel} role="status" title={ROW_STATE[state].why}>{ROW_STATE[state].text}</span>
                          : f.odd && f.odd.unread === 0 && f.odd.found === 0 ? null
                          : <>
                            <EditPair f={f} box={drafts[key] ?? f.replacement} onEdit={() => openEdit(f, rows.indexOf(f))} onFlickr={() => setFlickrCard(flickrStart(f, drafts[key] ?? f.replacement))} />
                            {(f.category === 'variant' || f.category === 'plural') && f.replacement && <button style={styles.secondaryBtn} title="Puts both tags on every photo that has either, so a search for either finds them all. You see the counts first." onClick={() => setPutBoth({ a: f.display, b: (drafts[key] ?? f.replacement).trim() || f.replacement })}>Put both on every photo…</button>}
                          </>}
                        menu={<TagMenu where="health" tag={f.display} flickrUrl={f.flickrUrl} showOwn={f.category === 'variant'} onShow={() => { if (f.category === 'variant') showOwn(f); else if (counted(f.odd)) showTyped(f.tag, f.odd, f.category); else onViewPhotos([f.display], 'any') }} getIds={() => window.flickrAPI.getAuditPhotoIds(f.tag, f.category)} />} />
                      </div>
                    </div>
                    </div>
                  </div>
                )
              })}
            {failed && rows.length > 0 && <LoadFailed what="more" onRetry={() => void loadRows(rows.length)} />}
            {rows.length < total && <button style={styles.moreBtn} onClick={() => void loadRows(rows.length)}>Show more ({(total - rows.length).toLocaleString()} left)</button>}
            {category !== 'missing' && category !== 'placetag' && <SelectBar unit={category === 'broken' ? 'name' : 'tag'} count={ticked.size} photos={tickIds?.length ?? null} shown={rows.length} ids={() => tickIds ?? Promise.all(rows.filter(r => ticked.has(keyOf(r))).map(f => window.flickrAPI.getAuditPhotoIds(f.tag, f.category))).then(lists => [...new Set(lists.flat())])}
              plan={status === 'open' ? { label: 'Add to plan', run: () => void planTicked('plan') } : status === 'plan' ? { label: 'Remove from plan', run: () => void planTicked('open') } : undefined}
              fix={isGroupCategory(category) && status !== 'fine' ? { label: `Fix ${tagsWord(ticked.size)}…`, run: checkGroup, ...(ticked.size > GROUP_MAX_TAGS ? TOO_MANY : {}) } : undefined}
              onClear={() => setTicked(new Set())} onSelectAll={() => setTicked(new Set(rows.map(keyOf)))} />}
            <BackToTop />
          </div>
        </div>
      </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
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
  cardRow: { display: 'flex', alignItems: 'flex-start', gap: 8 },
  cardOn: { background: 'var(--ff-tint)' },   // a ticked row has the soft pink selected look (#487)
  tick: { marginTop: 4, flex: 'none' },
  l1: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  tagName: { fontSize: 14, fontWeight: 700, color: 'var(--ff-text)', overflowWrap: 'anywhere' },
  glue: { display: 'inline-block', width: 2, height: 15, background: 'var(--ff-error)', verticalAlign: -3, margin: '0 0px' },
  pill: { fontSize: 11, borderRadius: 8, padding: '0px 8px' },
  confVery: { background: 'var(--ff-navy)', color: 'var(--ff-white)' },
  confPossible: { background: 'transparent', color: 'var(--ff-navy)', boxShadow: 'inset 0 0 0 1px var(--ff-navy)' },
  pillLow: { background: 'var(--ff-border)', color: 'var(--ff-text-secondary)' },
  queuedLabel: { ...chipLabel, alignSelf: 'center' },   // a label, not a button (Clara D6)
  reasonLabel: { fontSize: 12, color: 'var(--ff-text-secondary)', background: 'var(--ff-warm)', borderRadius: 8, padding: '0px 8px' },
  reasonBox: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ff-text-secondary)' },
  reasonSelect: { ...selectBox },
  count: { marginLeft: 'auto', fontSize: 12, color: 'var(--ff-text-secondary)', whiteSpace: 'nowrap' },
  countLong: { marginLeft: 'auto', fontSize: 12, color: 'var(--ff-text-secondary)', textAlign: 'right', overflowWrap: 'anywhere' },
  clearX: { position: 'absolute', right: 4, top: 0, bottom: 0, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ff-text-secondary)', fontSize: 12 },
  countBar: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 12, color: 'var(--ff-text)', background: 'var(--ff-tint)', border: '1px solid var(--ff-border)', borderRadius: 8, padding: '8px 12px', marginBottom: 8 },
  l2: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  besideBox: { fontSize: 13, color: 'var(--ff-text-secondary)', minWidth: 240 },   // one width for the note beside the box, so the boxes' right edges line up (Clara C4, 3.39)
  input: { ...fieldBox, flex: 1, minWidth: 220 },
  ev: { fontSize: 12, color: 'var(--ff-text-secondary)', marginTop: 6, overflowWrap: 'anywhere' },
  actions: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  primaryBtn: { ...primaryBtn },
  waiting: { display: 'contents', pointerEvents: 'none' },   // the row's buttons while the list is read again (#436); the hover note stays on the row. A key press on a focused button is stopped by onClickCapture
  dim: { opacity: 0.5 },
  asIs: { display: 'contents' },
  secondaryBtn: { ...quietBtn },
  // A pale wash alone was too faint: bold and a dotted underline mark the character without color (Clara C9, 3.37), as suggested fixes are marked
  inWord: { background: 'var(--ff-warning-bg)', color: 'inherit', fontWeight: 700, textDecoration: 'underline dotted', textUnderlineOffset: 3 },
  lookalike: { background: 'var(--ff-warning-bg)', color: 'inherit', borderRadius: 4, padding: '0 2px', fontWeight: 700, textDecoration: 'underline dotted', textUnderlineOffset: 3 },
  confirm: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8, padding: '8px 12px', borderRadius: 8, background: 'var(--ff-tint)', fontSize: 13 },
  viewBtn: { ...linkBtn, whiteSpace: 'nowrap', marginLeft: 'auto' },
  moreBtn: { width: '100%', padding: 8, background: 'none', border: '1px dashed var(--ff-line-strong)', borderRadius: 8, color: 'var(--ff-text-secondary)', fontSize: 13, cursor: 'pointer', marginBottom: 12 },
}
