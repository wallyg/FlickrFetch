import type Database from 'better-sqlite3'

// How long a download will take (#116, 3.26). FlickrFetch times each download as it runs (paused time left out) and estimates from the last
// few. Until one has been timed there is no estimate. Time per file (asking Flickr, writing metadata) and time per byte (the transfer itself)
// are worked out together, so a download of small photos and one of big videos are both estimated fairly.

export const SPEED_DDL = `CREATE TABLE IF NOT EXISTS download_speed (
  finished_at INTEGER NOT NULL,
  files INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  seconds REAL NOT NULL
)`

export const RECENT = 20          // downloads the estimate is made from
const KEEP = 50                   // downloads kept
export const MIN_FILES = 3        // a shorter download says little about speed
export const MIN_SECONDS = 1   // 5 seconds left a first small download untimed (3.26 UAT)

export interface TimedDownload { files: number; bytes: number; seconds: number }

/** Notes how long a finished download took. Too-short ones are left out. */
export function noteSpeed(db: Database.Database, t: TimedDownload, now = Date.now()): void {
  if (t.files < MIN_FILES || t.seconds < MIN_SECONDS) return
  db.exec(SPEED_DDL)
  db.prepare('INSERT INTO download_speed (finished_at, files, bytes, seconds) VALUES (?, ?, ?, ?)').run(now, t.files, t.bytes, t.seconds)
  db.prepare(`DELETE FROM download_speed WHERE rowid NOT IN (SELECT rowid FROM download_speed ORDER BY finished_at DESC LIMIT ${KEEP})`).run()
}

/** Seconds per file and per megabyte that best explain these downloads. Falls back to one rate when they can't be told apart. */
export function speedFrom(rows: readonly TimedDownload[]): { perFile: number; perMB: number } | null {
  if (rows.length === 0) return null
  const mb = (b: number): number => b / 1024 ** 2
  let nn = 0, nb = 0, bb = 0, nt = 0, bt = 0, t = 0, n = 0, b = 0
  for (const r of rows) {
    const B = mb(r.bytes)
    nn += r.files * r.files; nb += r.files * B; bb += B * B; nt += r.files * r.seconds; bt += B * r.seconds
    t += r.seconds; n += r.files; b += B
  }
  const det = nn * bb - nb * nb
  if (rows.length >= 3 && det > 1e-9 * nn * bb) {
    const perFile = (nt * bb - bt * nb) / det
    const perMB = (bt * nn - nt * nb) / det
    if (perFile >= 0 && perMB >= 0) return { perFile, perMB }
  }
  return b > 0 ? { perFile: 0, perMB: t / b } : { perFile: t / n, perMB: 0 }
}

/** About how many seconds a download of this many files and bytes will take, from recent downloads; null until one has been timed. */
export function estimateSeconds(db: Database.Database, files: number, bytes: number | null): number | null {
  db.exec(SPEED_DDL)
  const rows = db.prepare(`SELECT files, bytes, seconds FROM download_speed ORDER BY finished_at DESC LIMIT ${RECENT}`).all() as TimedDownload[]
  const speed = speedFrom(rows)
  if (!speed) return null
  if (bytes === null) return files * rows.reduce((a, r) => a + r.seconds, 0) / rows.reduce((a, r) => a + r.files, 0)   // size unknown: by files alone
  return files * speed.perFile + (bytes / 1024 ** 2) * speed.perMB
}
