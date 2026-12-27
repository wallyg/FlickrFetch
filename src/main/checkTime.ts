import type Database from 'better-sqlite3'
import { onDatabaseChange } from './database'

// Which library update Health Check's lists are about (#746, 3.43). An update saves the photos first; then the lists are worked out again a little at a
// time (freshChecks.ts). Until they're all ready, every check goes on answering for the update before, so no list is ever half new, and nothing waits.

type Stamp = 'last_scan_at' | 'albums_scanned_at'
let held: { db: Database.Database; at: Record<Stamp, string> } | null = null
onDatabaseChange(() => { held = null })

const saved = (db: Database.Database, key: Stamp): string => (db.prepare('SELECT value FROM tag_index_meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? ''

/** The time of the update the checks' answers belong to. */
export const checkTime = (db: Database.Database, key: Stamp): string => (held?.db === db ? held.at[key] : saved(db, key))
/** The two times as they are saved now. */
export const savedTimes = (db: Database.Database): Record<Stamp, string> => ({ last_scan_at: saved(db, 'last_scan_at'), albums_scanned_at: saved(db, 'albums_scanned_at') })
/** Keep answering for the update at these times. Nothing to keep before the very first one. */
export function holdChecks(db: Database.Database, at: Record<Stamp, string>): void { if (at.last_scan_at) held = { db, at } }
export function releaseChecks(): void { held = null }
/** Whether the lists are for an update that isn't the latest. */
export const checksHeld = (db: Database.Database): boolean => held?.db === db

// Counts the titles put into the library list by a save here, so a long look can tell that one changed while it was looking (Vera, 3.43)
let noted = 0
export const titleNoted = (): void => { noted++ }
export const titlesNoted = (): number => noted
