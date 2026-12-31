import React from 'react'
import { markSlips, markFixed, TIDY_KINDS, type TidyKind } from '../../shared/titleTidy'

// A title with its small slips marked where they are (#372, 3.42): two spaces, an empty part between commas, a curly mark, a hidden character, or the
// file number at the end. A change like that can hardly be seen in words, so the title itself shows it, and spaces are kept as they are. A screen
// reader hears what each mark is.

const was: React.CSSProperties = { background: 'var(--ff-warning-bg)', color: 'var(--ff-warning-text)', borderBottom: '2px solid var(--ff-warning)' }
const unseen: React.CSSProperties = { ...was, fontSize: 11, padding: '0 4px', borderRadius: 4, whiteSpace: 'nowrap' }

const now: React.CSSProperties = { background: 'var(--ff-success-bg)', color: 'var(--ff-success-ink)', borderBottom: '2px solid var(--ff-success-ink)' }
/** The title as it will be, with what changed marked in green (the check before many titles are fixed). */
export function FixedTitle({ before, after, kinds }: { before: string; after: string; kinds: readonly TidyKind[] }): React.JSX.Element {
  return <span style={{ whiteSpace: 'pre-wrap' }}>{markFixed(before, after, kinds).map((s, i) => (s.kind ? <mark key={i} style={now} aria-label={s.said}>{s.text}</mark> : <React.Fragment key={i}>{s.text}</React.Fragment>))}</span>
}

/** A tag that an edit puts on, in the same green. */
export const NewTag = ({ tag }: { tag: string }): React.JSX.Element => <mark style={{ ...now, whiteSpace: 'pre-wrap' }} aria-label={`${tag}, new`}>{tag}</mark>

/** The title as it will be once one misspelling is put right, with the new word marked wherever it is (#594). */
export function RespelledTitle({ title, words }: { title: string; words: readonly { at: number; end: number }[] }): React.JSX.Element {
  const out: React.ReactNode[] = []
  let at = 0
  for (const w of words) { out.push(title.slice(at, w.at), <mark key={w.at} style={now} aria-label={`${title.slice(w.at, w.end)}, new spelling`}>{title.slice(w.at, w.end)}</mark>); at = w.end }
  return <span style={{ whiteSpace: 'pre-wrap' }}>{out}{title.slice(at)}</span>
}

/** An album name with the space at its start or end marked, so it can be seen (#492). */
export function StrayTitle({ title }: { title: string }): React.JSX.Element {
  const [, start, text, end] = /^(\s*)([\s\S]*?)(\s*)$/.exec(title) ?? [, '', title, '']
  const mark = (t: string | undefined): React.ReactNode => (t ? <mark style={was} title="extra space" aria-label="extra space">{t}</mark> : null)
  return <span style={{ whiteSpace: 'pre-wrap' }}>{mark(start)}{text}{mark(end)}</span>
}

/** number: the file number at the end, with its dash. words: places of whole words a fix changes (changedWords), for the old title in the edit card. */
export default function MarkedTitle({ title, kinds = TIDY_KINDS, number, words = [] }: { title: string; kinds?: readonly TidyKind[]; number?: string; words?: readonly { at: number; end: number }[] }): React.JSX.Element {
  const end = number && title.trimEnd().endsWith(number) ? title.trimEnd().length - number.length : title.length
  const slips = (text: string, key: string): React.ReactNode => markSlips(text, kinds).map((s, i) => !s.kind ? <React.Fragment key={`${key}${i}`}>{s.text}</React.Fragment>
    : s.kind === 'hidden' ? <mark key={`${key}${i}`} style={unseen}>invisible character</mark>
    : <mark key={`${key}${i}`} style={was} title={s.said} aria-label={s.said}>{s.text}</mark>)
  // The words split the title; the slips are looked for in what lies between them
  const out: React.ReactNode[] = []
  let at = 0
  for (const w of words) {
    if (w.end > end) break
    out.push(slips(title.slice(at, w.at), `s${at}-`), <mark key={`w${w.at}`} style={was} title="changes" aria-label={`${title.slice(w.at, w.end)}, changes`}>{title.slice(w.at, w.end)}</mark>)
    at = w.end
  }
  return (
    <span style={{ whiteSpace: 'pre-wrap' }}>
      {out}{slips(title.slice(at, end), `s${at}-`)}
      {end < title.length && <mark style={was} title="file number" aria-label={`${title.slice(end)}, file number`}>{title.slice(end)}</mark>}
    </span>
  )
}
