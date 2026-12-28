import React, { useCallback, useEffect, useRef, useState } from 'react'
import EmptyState from './EmptyState'
import { EditQueueBox, TagDetails, UndoEditCard, undoAsk } from './EditQueue'
import { TitlesLeftCard } from './TitleFixes'
import { useFindShortcut } from '../hooks/useFindShortcut'
import { linkBtn, quietBtn, smallBtn } from '../ui/kit'
import { readEditLine, samePress, useEditLine } from '../ui/editLine'
import { undoTextEdit, useTextNews } from '../ui/textBus'
import { doneLine, lineLook, undoable, type LineDone } from '../../shared/editLine'
import { finishLines } from '../../shared/tagEdit'
import { CHANGES_PAGE, dayWord, singlesName, timeOf, type ChangesPage, type GroupChange, type SingleChange, type SinglesChange } from '../../shared/history'

// History's first tab (#783, 3.45), from the approved mock-up (docs/mockups/batch-tag-fixes-3.45.html): every title, description and tag FlickrFetch changed
// on Flickr, newest first, with Undo or the reason there is none. Undo of several asks first, one goes back with one press, as everywhere.

const N = (n: number): string => n.toLocaleString('en-US')
const FAILED = 'That didn’t work. Nothing was changed. Try again.'
const KIDS = 10   // of the titles edited one at a time, how many show before "Show the other 31"

export default function ChangesList(): React.JSX.Element {
  const line = useEditLine(), search = useRef<HTMLInputElement | null>(null)
  const [typed, setTyped] = useState(''), [find, setFind] = useState('')
  const [page, setPage] = useState<ChangesPage | null>(null), [failed, setFailed] = useState<'' | 'list' | 'more'>(''), [more, setMore] = useState(false)
  const [asking, setAsking] = useState<GroupChange | null>(null), [left, setLeft] = useState<LineDone | null>(null), [box, setBox] = useState(false)
  useFindShortcut(true, search)
  useEffect(() => { const t = setTimeout(() => { setFind(typed.trim()) }, 200); return () => clearTimeout(t) }, [typed])
  const asked = useRef(0), had = useRef(0), was = useRef('')   // had: how many lines are on screen, so reading them again keeps the ones Show more brought
  const read = useCallback(async (): Promise<void> => {
    const mine = ++asked.current, n = was.current === find ? Math.max(CHANGES_PAGE, had.current) : CHANGES_PAGE
    let p: ChangesPage | null = null
    try { p = await window.flickrAPI.getChanges(n, find) } catch { /* said below */ }
    if (mine !== asked.current) return   // something newer was asked for since
    setMore(false); setFailed(p ? '' : 'list'); if (p) { setPage(p); had.current = p.rows.length; was.current = find }
  }, [find])
  const firstNew = useRef(-1), newRow = useRef<HTMLDivElement | null>(null)   // Show more goes away with the last lines, so the keyboard goes to the first of them
  useEffect(() => { if (firstNew.current >= 0) { firstNew.current = -1; newRow.current?.focus({ preventScroll: true }) } }, [page])
  const readMore = async (): Promise<void> => {
    if (more) return
    const mine = ++asked.current, from = had.current
    setMore(true)
    let p: ChangesPage | null = null
    try { p = await window.flickrAPI.getChanges(CHANGES_PAGE, find, from) } catch { /* said below */ }
    if (mine !== asked.current) return
    setMore(false); setFailed(p ? '' : 'more'); if (p) { const next = p; if (!next.more && next.rows.length) firstNew.current = from; had.current = from + next.rows.length; setPage(o => ({ ...next, rows: [...o?.rows ?? [], ...next.rows] })) }
  }
  // Read again when an edit starts, ends or joins the queue, so a line never offers an Undo that has begun
  const key = `${line.now?.id}|${line.now?.going}|${line.waiting.map(w => `${w.id}${w.removed ? 'r' : ''}`).join()}|${line.finished.map(d => d.id).join()}`
  useEffect(() => { void read() }, [read, key])
  useTextNews(n => { if (n.changed && !n.many) void read() })

  if (failed && !page) return <p style={styles.empty}>Couldn’t load this. <button style={{ ...linkBtn, fontSize: 'inherit' }} onClick={() => { setFailed(''); void read() }}>Try again</button></p>
  if (!page) return <p style={styles.empty}>Loading…</p>
  // Not while the answer to a search just cleared is still here: the box would go, and the keyboard with it (Tess, 3.45)
  if (!page.rows.length && !find && !typed && !was.current) return <EmptyState title="Nothing changed yet" body="When you fix a title or tag in FlickrFetch, it shows here with Undo." />
  let day = ''
  return (
    <>
      <div style={styles.find}><input ref={search} type="search" style={styles.input} placeholder="Find a tag or title…" aria-label="Find a tag or title" value={typed} onChange={e => setTyped(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape' && typed) { e.preventDefault(); e.stopPropagation(); setTyped('') } }} /></div>
      <div style={styles.body}>
        {failed === 'list' && <p style={styles.hint} role="status">Couldn’t read this list again, so it may be out of date. <button style={styles.link} onClick={() => void read()}>Try again</button></p>}
        {page.rows.map((r, i) => {
          const d = dayWord(r.at), head = d === day ? null : <h3 style={styles.day}>{day = d}</h3>
          return <div key={r.key} ref={i === firstNew.current ? newRow : undefined} tabIndex={-1} style={{ outline: 'none' }}>{head}{r.how === 'group' ? <GroupRow r={r} onAsk={() => setAsking(r.rest ? { ...r, done: { ...r.done, back: false } } : r)} onLeft={() => setLeft(r.done)} onStarted={() => { void readEditLine(); setBox(true) }} /> : <SinglesRow r={r} finding={!!find} />}</div>
        })}
        {find && !page.rows.length && <p style={styles.hint}>No changes match “{find}”.</p>}
        {page.more && <div style={{ padding: '12px 0' }}><button style={{ ...quietBtn, opacity: more ? 0.5 : 1 }} aria-disabled={more || undefined} onClick={() => void readMore()}>{more ? 'Loading…' : 'Show more'}</button>{failed === 'more' && <span role="status"> Couldn’t load more. Try again.</span>}</div>}
        <p style={styles.hint}>Changes you make on Flickr itself aren’t listed.{page.restoredAt && !page.more ? ` You restored a backup on ${new Date(page.restoredAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Titles fixed together before that are listed one by one, because backups don’t save which ones went together.` : ''}</p>
      </div>
      {asking && <UndoEditCard edit={undoAsk(asking.done)} onClose={() => setAsking(null)} onStarted={() => { setAsking(null); void readEditLine(); setBox(true) }} go={() => window.flickrAPI.undoChange(asking.done.kind, asking.done.ref, undoable(asking.done))} />}
      {left?.titles && <TitlesLeftCard p={left.titles} onClose={() => setLeft(null)} />}
      {box && <EditQueueBox onClose={() => setBox(false)} />}
    </>
  )
}

/** Many photos or titles changed together. */
function GroupRow({ r, onAsk, onLeft, onStarted }: { r: GroupChange; onAsk: () => void; onLeft: () => void; onStarted: () => void }): React.JSX.Element {
  const d = r.done, p = d.tags, n = r.rest ?? undoable(d), { main, rest } = doneLine(d), pressed = useRef(0)
  const [open, setOpen] = useState(false), [message, setMessage] = useState('')
  const more = !!p && r.inQueue !== 'edit' && finishLines(p).length > 1
  const onePress = n === 1 && p?.kind !== 'others'
  const undo = (): void => {
    if (!onePress) { onAsk(); return }
    if (samePress(pressed)) return
    setMessage('')
    void window.flickrAPI.undoChange(d.kind, d.ref, n).then(a => { if (a.ok) onStarted(); else setMessage(a.message) }).catch(() => setMessage(FAILED))
  }
  const said = r.undoneAt !== undefined ? (r.undoneAt ? `Undone ${dayWord(r.undoneAt).replace(/^[TY]/, c => c.toLowerCase())}` : 'Undone') : r.inQueue === 'undoing' ? 'Being undone' : r.inQueue === 'queued' ? 'Undo queued' : r.inQueue === 'edit' ? 'Not finished yet' : ''
  return (
    <div style={styles.row}>
      <div style={styles.top}><b style={styles.name3} title={d.name.length > 120 ? d.name : undefined}>{d.name}</b><span style={styles.time}>{timeOf(r.at)}</span></div>
      <div style={styles.line}>
        <span style={styles.words}>{r.inQueue === 'edit' ? '' : <>{main.replace(/^([\d,]+ photos?) changed$/, p?.adds ? 'Tags added to $1' : 'Tags changed on $1')}{!open && rest}</>}
          {r.inQueue !== 'edit' && d.titles && lineLook(d) > 0 && <> <button style={styles.link} aria-label={`See which titles: ${d.name}`} onClick={onLeft}>See which</button></>}
          {more && <> <button style={styles.link} aria-expanded={open} aria-label={`${open ? 'Hide details' : 'See details'}: ${d.name}`} onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'See details'}</button></>}</span>
        {said && <span style={styles.said}>{said}</span>}
        {(!said || !!r.rest) && n > 0 && !d.undoOff && <button style={styles.undo} aria-label={`${r.rest ? 'Undo the rest' : 'Undo'}: ${d.name}`} onClick={undo}>{r.rest ? 'Undo the rest' : 'Undo'}{onePress ? '' : '…'}</button>}
      </div>
      {!said && n > 0 && d.undoOff && <div style={styles.hint2}>{/undo/i.test(d.undoOff) ? d.undoOff : `Can’t be undone: ${d.undoOff[0].toLowerCase()}${d.undoOff.slice(1)}`}</div>}
      {open && p && <TagDetails d={{ ...d, tags: p }} past onMessage={setMessage} />}
      {message && <div style={styles.error} role="alert">{message}</div>}
    </div>
  )
}

/** Titles and descriptions saved one at a time. One on its own is one line; several, one line that opens. */
function SinglesRow({ r, finding }: { r: SinglesChange; finding: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false), [all, setAll] = useState(false), next = useRef<HTMLDivElement | null>(null)
  useEffect(() => { if (all) next.current?.focus({ preventScroll: true }) }, [all])   // its button has gone, so the keyboard goes to the first one it brought
  if (r.items.length === 1) return <div style={styles.row}><OneRow i={r.items[0]} time /></div>
  const shown = open || finding, list = shown ? (all ? r.items : r.items.slice(0, KIDS)) : [], name = singlesName(r.items)
  return (
    <div style={styles.row}>
      <div style={styles.top}><b style={styles.name}>{name}</b><span style={styles.time}>{timeOf(r.at)}</span></div>
      {!finding && <div><button style={styles.link} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'}: ${name}`} onClick={() => setOpen(!open)}>{open ? 'Hide them' : 'Show them'}</button></div>}
      {list.map((i, at) => <div key={i.editId} ref={at === KIDS ? next : undefined} tabIndex={-1} style={{ ...styles.kid, outline: 'none' }}><OneRow i={i} /></div>)}
      {shown && !all && r.items.length > KIDS && <div style={styles.kid}><button style={styles.link} onClick={() => setAll(true)}>Show the other {N(r.items.length - KIDS)}</button></div>}
    </div>
  )
}
function OneRow({ i, time = false }: { i: SingleChange; time?: boolean }): React.JSX.Element {
  const [busy, setBusy] = useState(false), [note, setNote] = useState('')
  // Undo goes away once it's done, so the keyboard goes to the word that says so, unless you've moved on (as on a photo's own page)
  const pressed = useRef(false), word = useRef<HTMLSpanElement | null>(null)
  useEffect(() => {
    const at = document.activeElement
    if (i.undone && pressed.current && (!at || at === document.body || at.matches('[data-dialog]'))) word.current?.focus({ preventScroll: true })
    if (i.undone) pressed.current = false
  }, [i.undone])
  const undo = async (): Promise<void> => { if (busy) return; pressed.current = true; setBusy(true); setNote(''); setNote(await undoTextEdit(i.photoId, i.editId)); setBusy(false) }
  return (
    <>
      {time && <div style={styles.top}><b style={styles.name}>“{i.title}”</b><span style={styles.time}>{timeOf(i.at)}</span></div>}
      <div style={styles.line}>
        <span style={styles.words}>{time ? i.what : <>“{i.title}”{i.what === 'Title edited' ? '' : <span style={styles.time}> · {i.what}</span>}</>}</span>
        {i.undone ? <span ref={word} tabIndex={-1} role="status" style={styles.said}>Undone</span> : !i.no && <button style={{ ...styles.undo, opacity: busy ? 0.5 : 1 }} aria-disabled={busy || undefined} aria-label={`Undo: ${i.title}`} onClick={() => void undo()}>{busy ? 'Undoing…' : 'Undo'}</button>}
      </div>
      {i.no && <div style={styles.hint2}>{i.no}</div>}
      {note && <div style={styles.error} role="alert">{note}</div>}
    </>
  )
}

const styles: Record<string, React.CSSProperties> = {
  empty: { padding: '24px 16px', color: 'var(--ff-text-muted)', fontSize: 13, lineHeight: 1.5, margin: 0 },
  find: { padding: '12px 16px 8px', borderBottom: '1px solid var(--ff-border)' },
  input: { width: '100%', boxSizing: 'border-box', border: '1px solid var(--ff-line-strong)', borderRadius: 6, padding: '6px 8px', fontSize: 13 },
  body: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 16px 16px', fontSize: 13, color: 'var(--ff-text)', lineHeight: 1.5 },
  day: { margin: '16px 0 0', fontSize: 12, fontWeight: 700, color: 'var(--ff-text-secondary)' },
  row: { padding: '8px 0', borderBottom: '1px solid var(--ff-border)' },
  top: { display: 'flex', alignItems: 'baseline', gap: 12 },
  name: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
  name3: { flex: 1, minWidth: 0, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' },   // an edit of many tags names them all
  time: { flex: 'none', fontSize: 12, color: 'var(--ff-text-secondary)' },
  line: { display: 'flex', alignItems: 'center', gap: 12, minHeight: 28 },
  words: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
  said: { flex: 'none', fontSize: 12, color: 'var(--ff-text-secondary)' },
  undo: { ...smallBtn, flex: 'none' },
  link: { ...linkBtn, fontSize: 13 },
  kid: { padding: '4px 0 0 16px' },
  hint: { margin: '12px 0 0', color: 'var(--ff-text-secondary)' },
  hint2: { color: 'var(--ff-text-secondary)' },
  error: { fontSize: 12, color: 'var(--ff-error-ink)' }
}
