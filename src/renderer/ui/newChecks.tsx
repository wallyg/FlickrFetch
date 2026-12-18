import React, { useEffect, useState } from 'react'
import { CLEANUP_RULES } from '../../shared/cleanupRules'

// A check added in a recent version shows a small New label in the list column, the summary bars and Tune checks, until you open its list once
// or 30 days have passed since you first saw it, whichever comes first (3.35, the owner's call: releases come often, so not "until the next version").
// When each one was first seen and whether it was opened are kept in the settings file (newChecks).

const DAYS = 30
const DAY_MS = 86_400_000
const CHANGED = 'ff-new-checks'
export const NEW_CHECK_IDS: string[] = CLEANUP_RULES.filter(r => r.added).map(r => r.id)
type Seen = Record<string, { first: number; opened?: boolean }>

let seen: Seen | null = null
let loading: Promise<Seen> | null = null
function load(): Promise<Seen> {
  loading ??= window.flickrAPI.getSettings().then(s => {
    const now = Date.now()
    const got: Seen = { ...((s.newChecks as Seen | undefined) ?? {}) }
    let added = false
    for (const id of NEW_CHECK_IDS) if (!got[id]) { got[id] = { first: now }; added = true }
    seen = got
    if (added) void window.flickrAPI.setSettings({ newChecks: got })
    return got
  }).catch(() => (seen = {}))
  return loading
}

export const isNewCheck = (id: string, s: Seen | null = seen, now = Date.now()): boolean => {
  const e = s?.[id]
  return !!e && !e.opened && now - e.first < DAYS * DAY_MS
}

/** Says a new check's list was opened, so its New label goes away everywhere. */
export function openedCheck(id: string): void {
  void load().then(() => {   // waits for the saved labels, so a list opened right after the app starts counts too (3.35 code review)
    if (!seen || !isNewCheck(id)) return
    seen = { ...seen, [id]: { ...seen[id], opened: true } }
    void window.flickrAPI.setSettings({ newChecks: seen })
    window.dispatchEvent(new Event(CHANGED))
  })
}

/** Re-renders when the New labels change; answers whether a check is new. */
export function useNewChecks(): (id: string) => boolean {
  const [, bump] = useState(0)
  useEffect(() => {
    let alive = true
    if (NEW_CHECK_IDS.length) void load().then(() => { if (alive) bump(n => n + 1) })
    const on = (): void => bump(n => n + 1)
    window.addEventListener(CHANGED, on)
    return () => { alive = false; window.removeEventListener(CHANGED, on) }
  }, [])
  return id => isNewCheck(id)
}

export function NewLabel(): React.JSX.Element {
  return <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.3, textTransform: 'uppercase', borderRadius: 6, padding: '0 6px', marginLeft: 6, background: 'var(--ff-accent-soft, var(--ff-tint))', color: 'var(--ff-accent, var(--ff-text))', whiteSpace: 'nowrap', verticalAlign: 'middle' }} title="New in this version. The label goes away once you open this check's list, or after 30 days.">New</span>
}
