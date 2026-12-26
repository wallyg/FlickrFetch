import type Database from 'better-sqlite3'
import { loadSettings } from './settings'
import { titleSlips, tidyKindsOn, tidyMask, TIDY_DEFAULT, type TidyKind } from '../shared/titleTidy'

// Health Check > Photos > Spacing and punctuation in title (#372, 3.42): which kinds are looked for, and which of them you said are fine on a photo.
// "This one is fine" is kept for each kind: a title you kept for its curly quotes is still listed if it gets two spaces. The check took in "Curly
// quotes or apostrophes in title" (3.36), so marks made there carry over as marks for curly quotes. Nothing here changes Flickr.

export const TIDY = 'titleSpacing'
const OLD = 'titleCurly'

const exists = (db: Database.Database, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)

export function ensureTidyTables(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS title_tidy_fine (photo_id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (photo_id, kind))`)
}

/** The kinds the check looks for (Tune checks). If you had switched the old curly quotes check off, curly quotes start unchecked here. */
export function kindsOn(settings: { titleTidy?: { kinds?: string[] }; cleanupRules?: Record<string, unknown> } = loadSettings()): TidyKind[] {
  const saved = settings.titleTidy?.kinds
  if (saved === undefined && settings.cleanupRules?.[`photos:${OLD}`] === 'off') return TIDY_DEFAULT.filter(k => k !== 'curly')
  return tidyKindsOn(saved)
}
export const kindsMask = (): number => tidyMask(kindsOn())

/** Moves what was kept under the old curly quotes check to this one: marks, reasons, and the record of fixes. Safe to run again (a restored backup). */
export function carryOverCurly(db: Database.Database): void {
  ensureTidyTables(db)
  db.transaction(() => {
    if (exists(db, 'photo_health_state')) {
      db.prepare(`INSERT OR IGNORE INTO title_tidy_fine (photo_id, kind, at) SELECT photo_id, 'curly', updated_at FROM photo_health_state WHERE condition = ? AND status = 'fine'`).run(OLD)
      db.prepare('UPDATE OR IGNORE photo_health_state SET condition = ? WHERE condition = ?').run(TIDY, OLD)
      db.prepare('DELETE FROM photo_health_state WHERE condition = ?').run(OLD)
    }
    for (const table of ['fine_reason', 'health_seen', 'health_fix']) {
      if (!exists(db, table)) continue
      db.prepare(`UPDATE OR IGNORE ${table} SET check_id = ? WHERE check_id = ?`).run(`photos:${TIDY}`, `photos:${OLD}`)
      if (table !== 'health_fix') db.prepare(`DELETE FROM ${table} WHERE check_id = ?`).run(`photos:${OLD}`)
    }
  })()
}

/** The kinds you said are fine, by photo. */
export function fineKinds(db: Database.Database, photoIds?: readonly string[]): Map<string, Set<TidyKind>> {
  const out = new Map<string, Set<TidyKind>>()
  const add = (rows: { id: string; kind: TidyKind }[]): void => { for (const r of rows) { const s = out.get(r.id); if (s) s.add(r.kind); else out.set(r.id, new Set([r.kind])) } }
  if (!photoIds) { add(db.prepare('SELECT photo_id AS id, kind FROM title_tidy_fine').all() as { id: string; kind: TidyKind }[]); return out }
  const one = db.prepare('SELECT photo_id AS id, kind FROM title_tidy_fine WHERE photo_id = ?')
  for (const id of photoIds) add(one.all(id) as { id: string; kind: TidyKind }[])
  return out
}

/** A photo is Marked fine exactly when every slip its title has now is one you said is fine: puts the marks in line with the titles as they are. */
export function syncTidyFine(db: Database.Database, on: readonly TidyKind[] = kindsOn()): void {
  const rows = db.prepare(`SELECT p.photo_id AS id, p.title, s.status FROM photo_meta p LEFT JOIN photo_health_state s ON s.photo_id = p.photo_id AND s.condition = '${TIDY}'
    WHERE p.photo_id IN (SELECT photo_id FROM title_tidy_fine UNION SELECT photo_id FROM photo_health_state WHERE condition = '${TIDY}' AND status = 'fine')`).all() as { id: string; title: string; status: string | null }[]
  if (!rows.length) return
  const fine = fineKinds(db)
  const mark: string[] = [], unmark: string[] = []
  for (const r of rows) {
    const now = titleSlips(r.title).filter(k => on.includes(k))
    if (!now.length) continue
    const all = now.every(k => fine.get(r.id)?.has(k))
    if (all && r.status === null) mark.push(r.id)
    else if (!all && r.status === 'fine') unmark.push(r.id)
  }
  if (!mark.length && !unmark.length) return
  const put = db.prepare(`INSERT OR IGNORE INTO photo_health_state (photo_id, condition, status, updated_at) VALUES (?, '${TIDY}', 'fine', ?)`)
  const drop = db.prepare(`DELETE FROM photo_health_state WHERE photo_id = ? AND condition = '${TIDY}' AND status = 'fine'`)
  db.transaction(() => { for (const id of mark) put.run(id, Date.now()); for (const id of unmark) drop.run(id) })()
}

/** Says the slips a photo's title has now are fine, or takes that back. */
export function setTidyFine(db: Database.Database, photoId: string, fine: boolean): void {
  const title = (db.prepare('SELECT title FROM photo_meta WHERE photo_id = ?').get(photoId) as { title: string } | undefined)?.title ?? ''
  const on = kindsOn()
  const put = db.prepare('INSERT OR REPLACE INTO title_tidy_fine (photo_id, kind, at) VALUES (?, ?, ?)')
  const drop = db.prepare('DELETE FROM title_tidy_fine WHERE photo_id = ? AND kind = ?')
  for (const k of titleSlips(title)) if (on.includes(k)) { if (fine) put.run(photoId, k, Date.now()); else drop.run(photoId, k) }
}

/** The kinds to put right in one photo's title: looked for, and not ones you said are fine there. */
export function kindsToFix(db: Database.Database, photoId: string): TidyKind[] {
  ensureTidyTables(db)   // a photo's own page can ask before Health Check has been opened
  const kept = fineKinds(db, [photoId]).get(photoId)
  return kindsOn().filter(k => !kept?.has(k))
}
