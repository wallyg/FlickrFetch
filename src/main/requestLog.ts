// A count of the requests this computer has sent to Flickr, and the rule for answering "slow down" (HTTP 429).
// Flickr gives each API key about 3,600 requests an hour, shared by everyone using the key, and does not say how much is used.
// So this can only show what THIS computer used since FlickrFetch opened; it is never the whole key's total. Two keys, counted apart: the one
// built in, and your own when you edit.

import type { RequestStats } from '../shared/types'
export type { RequestStats }

const HOUR_MS = 3600 * 1000

/** Whose key a request used. Everything FlickrFetch looks at uses the one built in, shared by everyone; an edit's own requests use yours (#318). */
export type WhoseKey = 'shared' | 'own'

// Each key has its own allowance, so each has its own limit (#721, 3.50). Counting tags is work nobody waits for, on the key everyone shares: it
// leaves more than half free. Edits are on your own key, so nobody else is held up by them.
export const COUNTING = { key: 'shared', stop: 1500, resume: 1200 } as const
export const EDITING = { key: 'own', stop: 3000, resume: 2500 } as const
type Limit = typeof COUNTING | typeof EDITING
export const SLOW_DOWN_REST_MS = 15 * 60_000

export class RequestLog {
  private times: Record<WhoseKey, number[]> = { shared: [], own: [] }
  private methods = new Map<string, number>()
  private tally = new Map<string, { key: WhoseKey; method: string; count: number }>()
  private total = 0
  private slow = 0
  private slowAt = 0
  private full: Record<WhoseKey, boolean> = { shared: false, own: false }

  record(url: string, key: WhoseKey, now = Date.now()): void {
    this.total++
    this.times[key].push(now)
    if (this.times[key].length > 20000) this.times[key] = this.times[key].slice(-10000)
    const method = /[?&]method=([A-Za-z0-9_.]+)/.exec(url)?.[1] ?? 'other'
    this.methods.set(method, (this.methods.get(method) ?? 0) + 1)
    const t = this.tally.get(`${key}|${method}`)
    if (t) t.count++; else this.tally.set(`${key}|${method}`, { key, method, count: 1 })
  }

  recordSlowDown(now = Date.now()): void { this.slow++; this.slowAt = now }

  private shouldWait(limit: Limit, now: number): boolean {
    if (this.slowAt && now - this.slowAt < SLOW_DOWN_REST_MS) return true
    const used = this.times[limit.key].filter(t => now - t < HOUR_MS).length
    this.full[limit.key] = used >= (this.full[limit.key] ? limit.resume : limit.stop)
    return this.full[limit.key]
  }

  /** Whether counting tags, or a look nobody is waiting for (#704), should wait: Flickr said slow down in the last 15 minutes, or this computer has sent
   *  its part of an hour's shared requests. Once full it stays so until there's real room again, so the work doesn't start and stop at the edge (Vera, 3.40 W1). */
  countingShouldWait(now = Date.now()): boolean { return this.shouldWait(COUNTING, now) }

  /** The same for an edit going through many photos, which uses your own key. */
  editingShouldWait(now = Date.now()): boolean { return this.shouldWait(EDITING, now) }

  /** What was asked since the last time this was called (requestTally.ts). */
  takeTally(): { key: WhoseKey; method: string; count: number }[] {
    const out = [...this.tally.values()]
    this.tally.clear()
    return out
  }

  stats(now = Date.now()): RequestStats {
    for (const k of ['shared', 'own'] as const) this.times[k] = this.times[k].filter(t => now - t < HOUR_MS)
    const top = [...this.methods.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([method, count]) => ({ method, count }))
    return { lastHour: this.times.shared.length + this.times.own.length, sinceOpen: this.total, slowDowns: this.slow, top }
  }
}

export const MAX_SLOW_DOWN_RETRIES = 3
export const MAX_WAIT_MS = 60_000

/** How long to wait before trying again after Flickr says slow down: what Flickr asks for (Retry-After, in seconds) when it says, else 2, 4, 8 seconds. Never more than a minute. */
export function slowDownWaitMs(attempt: number, retryAfter?: string | number | null): number {
  const asked = Number(retryAfter)
  if (retryAfter !== undefined && retryAfter !== null && retryAfter !== '' && Number.isFinite(asked) && asked >= 0) return Math.min(asked * 1000, MAX_WAIT_MS)
  return Math.min(2000 * 2 ** Math.max(0, attempt), MAX_WAIT_MS)
}

export const isSlowDown = (status: number | undefined): boolean => status === 429
