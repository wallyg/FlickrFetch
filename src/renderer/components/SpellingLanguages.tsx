import React, { useEffect, useState } from 'react'

// Settings › Tune checks: the languages the spelling checks ask your Mac's spell checker in (#406). One list, shown under each check that uses it:
// Misspelled title, Possible typos and Tags run together. English is always asked. The choices are the languages this Mac's spell checker has.

// Names the app's built-in language list doesn't have (the Mac lists Najdi Arabic as "ars"); any other unnamed code says what it is
const MISSING_NAMES: Record<string, string> = { ars: 'Arabic (Najdi)' }
export const nameOf = (code: string): string => {
  let name = code
  try { name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code.replace('_', '-')) ?? code } catch { /* keep the code */ }
  return name.toLowerCase() !== code.toLowerCase().replace('_', '-') ? name : MISSING_NAMES[code] ?? `Language code ${code}`
}

const LANGUAGES_CHANGED = 'ff-spell-languages'

export default function SpellingLanguages(): React.JSX.Element {
  const [available, setAvailable] = useState<string[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  useEffect(() => {
    void window.flickrAPI.getSpellLanguages().then(r => { setAvailable(r.available); setChosen(r.chosen) }).catch(() => setAvailable([]))
    // The same list shows under three checks: a change in one shows in the others at once (#503)
    const follow = (e: Event): void => setChosen((e as CustomEvent<string[]>).detail)
    window.addEventListener(LANGUAGES_CHANGED, follow)
    return () => window.removeEventListener(LANGUAGES_CHANGED, follow)
  }, [])
  const toggle = (code: string, on: boolean): void => {
    const next = on ? [...chosen, code] : chosen.filter(c => c !== code)
    setChosen(next)
    window.dispatchEvent(new CustomEvent(LANGUAGES_CHANGED, { detail: next }))
    void window.flickrAPI.setSettings({ spellLanguages: next })
  }
  const list = (available ?? []).slice().sort((a, b) => (a === 'en' ? -1 : b === 'en' ? 1 : nameOf(a).localeCompare(nameOf(b))))
  return (
    <div style={styles.box}>
      <div style={styles.head}>Spelling languages</div>
      <div style={styles.small}>Before calling a word a typo, FlickrFetch asks your Mac’s spell checker in these languages. Misspelled title, Possible typos and Tags run together all use this one list.</div>
      <div style={styles.small}>If one of these languages knows a word, Misspelled title and Tags run together leave it alone. Possible typos still lists it, as Less certain, and names the language.</div>
      {available === null ? <div style={styles.small}>Loading your Mac’s languages…</div>
        : list.length === 0 ? <div style={styles.small}>Couldn’t read your Mac’s spell checker languages, so the checks use English, French, Spanish, Italian, German, Dutch, Portuguese and Hungarian. Close Settings and open it again to try again.</div>
        : (
          <div style={styles.grid} role="group" aria-label="Spelling languages">
            {list.map(code => (
              <label key={code} style={styles.option}>
                <input type="checkbox" checked={code === 'en' || chosen.includes(code)} disabled={code === 'en'} onChange={e => toggle(code, e.target.checked)} />
                {nameOf(code)}{code === 'en' ? ' (always)' : ''}
              </label>
            ))}
          </div>
        )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  box: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 },
  head: { fontSize: 12, fontWeight: 700, color: 'var(--ff-text)' },
  small: { fontSize: 12, color: 'var(--ff-text-muted)' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '4px 12px', fontSize: 12 },
  option: { display: 'flex', alignItems: 'center', gap: 6, color: 'var(--ff-text)' }
}
