import { useEffect, useRef } from 'react'

// The Plan box and the lists share one plan: whoever changes it says so, and the others read it again
export type PlanSource = 'box' | 'tags' | 'photos' | 'albums'
const listeners = new Set<(from: PlanSource) => void>()

export const planChanged = (from: PlanSource): void => listeners.forEach(l => l(from))

/** Calls `fn` when the plan is changed by one of `from`. */
export function usePlanChanged(from: readonly PlanSource[], fn: () => void): void {
  const latest = useRef({ from, fn })
  latest.current = { from, fn }
  useEffect(() => {
    const listen = (source: PlanSource): void => { if (latest.current.from.includes(source)) latest.current.fn() }
    listeners.add(listen)
    return () => { listeners.delete(listen) }
  }, [])
}
