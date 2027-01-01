import type Database from 'better-sqlite3'
import type { RequestLog, WhoseKey } from './requestLog'

// How many requests each day, by key and by what was asked (3.50), so the shared key's use is known rather than worked out. Numbers and Flickr's own
// method names only: no photo, tag, person or address. This Mac only: never sent anywhere, and not in backups.
const KEEP_DAYS = 90
const DDL = 'CREATE TABLE IF NOT EXISTS request_day (day TEXT NOT NULL, key TEXT NOT NULL, method TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, key, method)) WITHOUT ROWID'
const localDay = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** Adds what was asked since the last time to today's numbers. */
export function saveRequests(db: Database.Database, log: RequestLog, now = Date.now()): void {
  const taken = log.takeTally()
  if (taken.length === 0) return
  db.exec(DDL)
  const add = db.prepare('INSERT INTO request_day (day, key, method, n) VALUES (?, ?, ?, ?) ON CONFLICT(day, key, method) DO UPDATE SET n = n + excluded.n')
  db.transaction(() => {
    for (const t of taken) add.run(localDay(now), t.key, t.method, t.count)
    db.prepare('DELETE FROM request_day WHERE day < ?').run(localDay(now - KEEP_DAYS * 86_400_000))
  })()
}

/** Today's requests with each key. */
export function requestsToday(db: Database.Database, now = Date.now()): Record<WhoseKey, number> {
  db.exec(DDL)
  const rows = db.prepare('SELECT key, SUM(n) AS n FROM request_day WHERE day = ? GROUP BY key').all(localDay(now)) as { key: WhoseKey; n: number }[]
  return { shared: rows.find(r => r.key === 'shared')?.n ?? 0, own: rows.find(r => r.key === 'own')?.n ?? 0 }
}
