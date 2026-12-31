import { useEffect, useState } from 'react'

// On a Marked fine list, the reason you gave for each row, read from this computer (UX review 24). Rows with no saved reason just don't show one.
export function useFineReasons(checkId: string, keys: string[], on: boolean): Record<string, string> {
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const joined = on ? keys.join('\n') : ''
  useEffect(() => {
    if (!joined) { setReasons({}); return }
    let alive = true
    void window.flickrAPI.getFineReasons(checkId, joined.split('\n')).then(r => { if (alive) setReasons(r) }).catch(() => undefined)
    return () => { alive = false }
  }, [checkId, joined])
  return reasons
}

/** The muted line under a Marked fine row. */
export const reasonsLine = (reasons: (string | undefined)[]): string | null => {
  const all = [...new Set(reasons.filter((r): r is string => !!r).map(r => r.replace(/[.\s]+$/, '')))]
  return all.length > 1 ? `Your reasons: ${all.join(' · ')}` : reasonLine(all[0])
}
export const reasonLine = (reason: string | undefined): string | null => (reason ? `Your reason: ${reason.replace(/[.\s]+$/, '')}` : null)
