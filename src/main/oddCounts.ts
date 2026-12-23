import type Database from 'better-sqlite3'
import type { OddProgress } from '../shared/types'

// Which spelling each photo really has (#338). Flickr's photo lists give a tag only in its plain form, so the typed spellings of a photo are read one
// photo at a time (flickr.photos.getInfo) and kept in the library database. A photo is read again only when Flickr says it has changed since.

const readyDbs = new WeakSet<Database.Database>()
// seen_from and seen_to (3.40, #704): Flickr's change times that also fit this reading, in seconds. A tag edit moves a photo's change time itself, so what
// it read or wrote stays good when the next library update brings the new time, and your own edits don't send photos back to be counted.
export function oddTable(db: Database.Database): void {
  if (readyDbs.has(db)) return
  db.exec(`CREATE TABLE IF NOT EXISTS photo_raw (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, raws_json TEXT NOT NULL, seen_from INTEGER, seen_to INTEGER) WITHOUT ROWID`)
  const have = new Set((db.prepare('PRAGMA table_info(photo_raw)').all() as { name: string }[]).map(c => c.name))
  for (const c of ['seen_from', 'seen_to']) if (!have.has(c)) db.exec(`ALTER TABLE photo_raw ADD COLUMN ${c} INTEGER`)
  readyDbs.add(db)
}

/** Keeps the spellings a tag edit just read from a photo, so the counted lists know them without reading the photo again (Dana, 3.38: Lookalike rows
 *  left behind by earlier fixes clear themselves). Good for the photo's change time in the library list, and for the times in `seen`: Flickr's own
 *  change time when the photo was read, or the moments around the edit's save. A change made anywhere else moves the time again, and the photo is read again. */
export function rememberSpellings(db: Database.Database, photoId: string, raws: readonly string[], fits?: { from: number; to: number }): void {
  oddTable(db)
  const seen = (db.prepare('SELECT last_update FROM tag_indexed_photo WHERE photo_id = ?').get(photoId) as { last_update: number } | undefined)?.last_update
  if (seen === undefined) return
  db.prepare('INSERT OR REPLACE INTO photo_raw (photo_id, last_update, raws_json, seen_from, seen_to) VALUES (?, ?, ?, ?, ?)').run(photoId, seen, JSON.stringify(raws), fits?.from ?? null, fits?.to ?? null)
}
/** Around a save, in seconds: Flickr's clock and this Mac's can differ a little, and Flickr stamps the photo a moment after it answers. */
export const SAVE_SLACK_S = 5
export const savedAround = (startedMs: number, endedMs: number): { from: number; to: number } => ({ from: Math.floor(startedMs / 1000) - SAVE_SLACK_S, to: Math.ceil(endedMs / 1000) + SAVE_SLACK_S })

/** The photos on a tag that are known to carry one of these spellings (newest first), and the photos on it still to be read. */
export function oddPhotos(db: Database.Database, tagId: number, spellings: readonly string[]): { ids: string[]; unread: string[] } {
  const rows = db.prepare(`
    SELECT tp.photo_id AS id, CASE WHEN pr.last_update = COALESCE(ti.last_update, 0) OR ti.last_update BETWEEN pr.seen_from AND pr.seen_to THEN pr.raws_json END AS raws
    FROM tag_photo tp
    LEFT JOIN tag_indexed_photo ti ON ti.photo_id = tp.photo_id
    LEFT JOIN photo_raw pr ON pr.photo_id = tp.photo_id
    WHERE tp.tag_id = ?
    ORDER BY CAST(tp.photo_id AS INTEGER) DESC`).all(tagId) as { id: string; raws: string | null }[]
  const wanted = new Set(spellings)
  const ids: string[] = [], unread: string[] = []
  for (const r of rows) {
    if (r.raws === null) unread.push(r.id)
    else if ((JSON.parse(r.raws) as string[]).some(raw => wanted.has(raw))) ids.push(r.id)
  }
  return { ids, unread }
}

const FAILURES_IN_A_ROW = 5
export const STOPPED_MESSAGE = "Counting stopped because Flickr isn't answering. What was read is kept. It starts again after the next library update."

export interface CountOptions {
  read: (photoId: string) => Promise<string[]>   // the photo's tags as typed
  stopped: () => boolean
  progress: (p: OddProgress) => void
  paceMs: number
  hold?: () => Promise<void>                      // waits here before each photo while something else needs Flickr
  onFail?: (photoId: string) => void
  sleep?: (ms: number) => Promise<void>
}

/** Reads these photos one at a time and keeps their spellings. Stops when asked, or after several failures in a row; what was read stays. */
export async function readSpellings(db: Database.Database, photoIds: readonly string[], opts: CountOptions): Promise<OddProgress> {
  oddTable(db)
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
  const stamp = db.prepare('SELECT last_update FROM tag_indexed_photo WHERE photo_id = ?')
  const save = db.prepare('INSERT OR REPLACE INTO photo_raw (photo_id, last_update, raws_json) VALUES (?, ?, ?)')
  const total = photoIds.length
  let done = 0, failed = 0, inARow = 0
  const report = (running: boolean, message = ''): OddProgress => { const p = { running, done, total, message }; opts.progress(p); return p }
  report(true)
  for (const id of photoIds) {
    if (opts.hold) await opts.hold()
    if (opts.stopped()) return report(false)
    const started = Date.now()
    try {
      // The photo's change time is taken before reading, so a change made while it is being read gets it read again
      const seen = (stamp.get(id) as { last_update: number } | undefined)?.last_update ?? 0
      const raws = await opts.read(id)
      if (opts.stopped()) return report(false)
      save.run(id, seen, JSON.stringify(raws))
      inARow = 0
    } catch {
      if (opts.stopped()) return report(false)
      failed++
      opts.onFail?.(id)
      if (++inARow >= FAILURES_IN_A_ROW) return report(false, STOPPED_MESSAGE)
    }
    done++
    report(true)
    const wait = opts.paceMs - (Date.now() - started)
    if (wait > 0 && done < total) await sleep(wait)
  }
  return report(false, failed ? `${failed.toLocaleString('en-US')} photo${failed === 1 ? '' : 's'} couldn't be read. FlickrFetch tries again after the next library update.` : '')
}
