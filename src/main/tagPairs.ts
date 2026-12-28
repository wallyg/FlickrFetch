import type Database from 'better-sqlite3'

// The list of a group of tags (#330, 3.45): which plain spelling goes on beside which tag, on which photo. Fixed when the group joins the queue, and only ever
// shorter after that (Vera, docs/reviews/security-3.44-start.md rules 20 to 32). It has its own table, and the edit's usual lists stay empty, so an older
// FlickrFetch that opens the same library finds nothing to do. It is never in a backup, and a restore clears it.

export interface TagPair { tag: string; category: string; keep: string; add: string; photoIds: string[] }   // tag: the Health Check row's own name

export function ensurePairs(d: Database.Database): void {
  d.exec(`
    CREATE TABLE IF NOT EXISTS tag_edit_pair (
      line_id INTEGER NOT NULL,             -- its number in the queue
      seq INTEGER NOT NULL,
      photo_id TEXT NOT NULL,
      run_id INTEGER,                       -- the edit, once it has started
      tag TEXT NOT NULL,
      category TEXT NOT NULL,
      keep TEXT NOT NULL,
      added TEXT NOT NULL,
      fine INTEGER NOT NULL DEFAULT 0,      -- 1: its row was marked as fine after the edit began, so no more photos get it
      PRIMARY KEY (line_id, seq, photo_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_tag_edit_pair_run ON tag_edit_pair(run_id, photo_id);
  `)
}
export function savePairs(d: Database.Database, lineId: number, pairs: readonly TagPair[]): void {
  const put = d.prepare('INSERT INTO tag_edit_pair (line_id, seq, photo_id, tag, category, keep, added) VALUES (?, ?, ?, ?, ?, ?, ?)')
  pairs.forEach((p, i) => { for (const id of p.photoIds) put.run(lineId, i, id, p.tag, p.category, p.keep, p.add) })
}
type By = 'line_id' | 'run_id'
/** Its tags, in the order they were checked. */
export const pairTags = (d: Database.Database, by: By, id: number): { tag: string; category: string; keep: string; add: string }[] =>
  d.prepare(`SELECT tag, category, keep, added AS "add" FROM tag_edit_pair WHERE ${by} = ? GROUP BY seq ORDER BY seq`).all(id) as { tag: string; category: string; keep: string; add: string }[]
export const pairPhotos = (d: Database.Database, lineId: number): string[] => d.prepare('SELECT photo_id FROM tag_edit_pair WHERE line_id = ? GROUP BY photo_id ORDER BY MIN(seq), photo_id DESC').pluck().all(lineId) as string[]
export const pairsOn = (d: Database.Database, runId: number, photoId: string): { keep: string; add: string }[] =>
  d.prepare('SELECT keep, added AS "add" FROM tag_edit_pair WHERE run_id = ? AND photo_id = ? AND fine = 0 ORDER BY seq').all(runId, photoId) as { keep: string; add: string }[]
export const pairsBegan = (d: Database.Database, lineId: number, runId: number): void => { d.prepare('UPDATE tag_edit_pair SET run_id = ? WHERE line_id = ?').run(runId, lineId) }
/** One that won't start: dropped, or taken off the queue. One that has started keeps its list, which names it. */
export const forgetPairs = (d: Database.Database, lineId: number): void => { d.prepare('DELETE FROM tag_edit_pair WHERE line_id = ? AND run_id IS NULL').run(lineId) }

/** Takes a tag marked as fine out of a group that waits. Returns how many photos are left. */
export function dropPair(d: Database.Database, lineId: number, tag: string, category: string): { photos: number; had: boolean } {
  const had = d.prepare('DELETE FROM tag_edit_pair WHERE line_id = ? AND run_id IS NULL AND tag = ? AND category = ?').run(lineId, tag, category).changes > 0
  return { had, photos: d.prepare('SELECT COUNT(DISTINCT photo_id) FROM tag_edit_pair WHERE line_id = ?').pluck().get(lineId) as number }
}
/** And out of one that has started: the photos it hasn't reached don't get it, and the ones left with no other tag to add aren't gone through at all. */
export function endPair(d: Database.Database, runId: number, tag: string, category: string): void {
  if (!d.prepare('UPDATE tag_edit_pair SET fine = 1 WHERE run_id = ? AND tag = ? AND category = ? AND fine = 0').run(runId, tag, category).changes) return
  d.prepare(`DELETE FROM tag_edit_row WHERE run_id = ? AND status = 'pending' AND photo_id NOT IN (SELECT photo_id FROM tag_edit_pair WHERE run_id = ? AND fine = 0)`).run(runId, runId)
}

const RIGHT = 'Already has these tags.'
/** The tags of an ended group whose photos all have the new one, so their rows can say so even when another tag's photo was left alone (Clara, 3.45). */
export function savedPairs(d: Database.Database, runId: number): string[] {
  const rows = d.prepare(`SELECT p.seq AS seq, p.keep AS keep, p.added AS added, p.fine AS fine, r.status AS status, r.after_json AS after, r.note AS note
    FROM tag_edit_pair p LEFT JOIN tag_edit_row r ON r.run_id = p.run_id AND r.photo_id = p.photo_id WHERE p.run_id = ? ORDER BY p.seq`).all(runId) as { seq: number; keep: string; added: string; fine: number; status: string | null; after: string | null; note: string | null }[]
  const ok = new Map<number, { keep: string; all: boolean }>()
  for (const r of rows) {
    const done = !r.fine && ((r.status === 'changed' && !!r.after && (JSON.parse(r.after) as string[]).includes(r.added)) || (r.status === 'skipped' && r.note === RIGHT)), was = ok.get(r.seq)
    ok.set(r.seq, { keep: r.keep, all: done && (was?.all ?? true) })
  }
  return [...ok.values()].filter(p => p.all).map(p => p.keep)
}
