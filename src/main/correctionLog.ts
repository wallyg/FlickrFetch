import { ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { getDb } from './database'
import { csvCell, saveCsvFile } from './csv'
import { ruleById } from '../shared/cleanupRules'
import { cleanTag } from '../shared/tags'
import { fixCount, fixRows, goneCount } from './fixRecord'

// A permanent log of tag corrections (#322), kept to calibrate the tag checks later. "This one is fine" shows where a check was wrong; a
// correction shows where it was right, and what you did instead of what it suggested. A correction is noticed when a tag a check had flagged
// is gone after the next scan of your tags: you fixed it with a plan item, with Edit tag, or on Flickr itself. Nothing here is ever deleted
// by the checks, and nothing leaves this computer.

export const SOURCE_PLAN = 'plan item'
export const SOURCE_EDIT = 'edit run'
export const SOURCE_OUTSIDE = 'outside the app, or the tag was removed'

// Checks that stop flagging a tag for reasons other than a fix (a rule or number changed, the tag got more photos), so for these a tag counts as
// corrected only when it is gone altogether. 'missing' is not logged at all: its answer moves with the album scan, not with a correction.
const NEEDS_TAG_GONE: ReadonlySet<string> = new Set(['glued', 'several', 'runon', 'sentence', 'plural', 'variant', 'possessive', 'generic', 'usedonce', 'typo', 'noaccent'])   // typo and noaccent compare photo counts, so they also stop flagging a tag that merely gained photos. A fix of noaccent keeps the plain tag, so having the accented one counts too (#770)
const NOT_LOGGED: ReadonlySet<string> = new Set(['missing', 'broken'])   // broken: its rows are about several tags, and its answer moves with your other tags (#690), so only a row you planned is noted, for the plan's Done group

export interface Flagged { tag: string; category: string; display: string; suggested: string; count: number }
export interface PlanDropped { tag_name: string; category: string; replacement: string | null; display: string | null; photo_count: number | null }

export function ensureCorrectionTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tag_correction (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      check_id TEXT NOT NULL,        -- the tag check: glued, typo, noaccent ...
      tag_name TEXT NOT NULL,        -- the tag in its plain form
      display TEXT,                  -- the tag as it was shown
      suggested TEXT,                -- what the check suggested ('' when it suggested nothing)
      used TEXT,                     -- what you used instead ('' when not known)
      source TEXT NOT NULL,
      photo_count INTEGER
    );
    CREATE TABLE IF NOT EXISTS tag_correction_state (
      key TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tag_finding_seen (
      tag_name TEXT NOT NULL,
      category TEXT NOT NULL,
      display TEXT,
      suggested TEXT,
      photo_count INTEGER,
      settings_key TEXT NOT NULL,
      PRIMARY KEY (tag_name, category)
    );
  `)
}

/** What an edit run put in this tag's place, looking only at runs that did something since the checks were last looked at (`since`): an older run is not what fixed it now. */
function usedByEditRun(db: Database.Database, tagName: string, since: number): string | null {
  let rows: { from_json: string; to_json: string }[]
  const sql = (when: string): string => `SELECT from_json, to_json FROM tag_edit_run WHERE state IN ('done', 'paused', 'stopped') AND ${when} >= ? ORDER BY id DESC`
  try { rows = db.prepare(sql('COALESCE(touched, created)')).all(since) as { from_json: string; to_json: string }[] } catch {
    try { rows = db.prepare(sql('created')).all(since) as { from_json: string; to_json: string }[] } catch { return null }   // no edit has ever run
  }
  for (const r of rows) {
    try {
      if ((JSON.parse(r.from_json) as string[]).some(t => cleanTag(t) === tagName)) return (JSON.parse(r.to_json) as string[]).join(', ')
    } catch { /* an unreadable run is skipped */ }
  }
  // A group of tags keeps its list in its own table (#330). It counts once a photo was seen with both tags; one that put nothing on fixed nothing (Vera, rule 33)
  try {
    const p = db.prepare(`SELECT p.keep AS keep, p.added AS added, p.tag AS tag FROM tag_edit_pair p JOIN tag_edit_run r ON r.id = p.run_id JOIN tag_edit_row w ON w.run_id = p.run_id AND w.photo_id = p.photo_id
      WHERE p.tag = ? AND w.status = 'changed' AND r.state IN ('done', 'paused', 'stopped') AND COALESCE(r.touched, r.created) >= ? ORDER BY r.id DESC LIMIT 1`).get(tagName, since) as { keep: string; added: string } | undefined
    if (p) return `${p.keep}, ${p.added}`
  } catch { /* no group has ever run */ }
  return null
}

/**
 * Notes which tags a check had flagged that are now corrected, then remembers what is flagged now. Called after the checks are worked out.
 * `flagged` is what the checks found this time (with the suggestion as the check made it, not as edited), `tagNames` every tag that still has
 * photos, `settingsKey` identifies the rules and numbers the checks ran with, and `planDropped` the plan items that just dropped off the plan.
 * When the rules or numbers changed since the last time, nothing is logged: a changed answer is not a correction.
 */
export function noteCorrections(db: Database.Database, flagged: Flagged[], tagNames: ReadonlySet<string>, settingsKey: string, planDropped: PlanDropped[], now: number = Date.now(), accented: ReadonlyMap<string, string> = new Map()): number {   // accented: plain spelling → the accented tag you have now
  ensureCorrectionTables(db)
  const before = db.prepare('SELECT tag_name, category, display, suggested, photo_count, settings_key FROM tag_finding_seen').all() as { tag_name: string; category: string; display: string | null; suggested: string | null; photo_count: number | null; settings_key: string }[]
  const seen = new Map(before.map(b => [`${b.tag_name}|${b.category}`, b]))
  const since = (db.prepare("SELECT value FROM tag_correction_state WHERE key = 'noted_at'").get() as { value: number } | undefined)?.value ?? 0
  const stillFlagged = new Set(flagged.map(f => `${f.tag}|${f.category}`))
  const insert = db.prepare('INSERT INTO tag_correction (at, check_id, tag_name, display, suggested, used, source, photo_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  let logged = 0
  const done = new Set<string>()
  const write = (check: string, tag: string, display: string | null, suggested: string | null, used: string, source: string, count: number | null): void => {
    insert.run(now, check, tag, display ?? tag, suggested ?? '', used, source, count)
    done.add(`${tag}|${check}`); logged++
  }
  db.transaction(() => {
    // A plan item that dropped off: what you put in the plan is what you used
    for (const p of planDropped) {
      if (p.category === 'missing') continue
      const prev = seen.get(`${p.tag_name}|${p.category}`)
      write(p.category, p.tag_name, p.display ?? prev?.display ?? null, prev?.suggested ?? null, p.replacement ?? '', SOURCE_PLAN, p.photo_count ?? prev?.photo_count ?? null)
    }
    // A tag that was flagged and is not now: corrected, when the checks ran with the same rules as last time
    if (before.length && before[0].settings_key === settingsKey) {
      for (const b of before) {
        const key = `${b.tag_name}|${b.category}`
        if (done.has(key) || stillFlagged.has(key) || NOT_LOGGED.has(b.category)) continue
        const gone = !tagNames.has(b.tag_name), nowAccented = b.category === 'noaccent' ? accented.get(b.tag_name) : undefined
        if (NEEDS_TAG_GONE.has(b.category) && !gone && !nowAccented) continue
        // An odd spelling already logged as a finished plan item is not logged again when Flickr later drops it from your list (#338)
        if (b.category === 'junk' && db.prepare("SELECT 1 FROM tag_correction WHERE check_id = 'junk' AND tag_name = ? AND display = ? AND source = ?").get(b.tag_name, b.display ?? b.tag_name, SOURCE_PLAN)) continue
        const run = usedByEditRun(db, b.tag_name, since)
        write(b.category, b.tag_name, b.display, b.suggested, run ?? nowAccented ?? '', run !== null ? SOURCE_EDIT : SOURCE_OUTSIDE, b.photo_count)
      }
    }
    db.prepare("INSERT OR REPLACE INTO tag_correction_state (key, value) VALUES ('noted_at', ?)").run(now)
    db.prepare('DELETE FROM tag_finding_seen').run()
    const add = db.prepare('INSERT OR REPLACE INTO tag_finding_seen (tag_name, category, display, suggested, photo_count, settings_key) VALUES (?, ?, ?, ?, ?, ?)')
    for (const f of flagged) if (!NOT_LOGGED.has(f.category)) add.run(f.tag, f.category, f.display, f.suggested, f.count, settingsKey)
  })()
  return logged
}

/** A plan item finished without the check changing its mind: its photos were counted and none is typed that way any more (#338). */
export function noteDonePlan(db: Database.Database, planDone: PlanDropped[], now: number = Date.now()): void {
  ensureCorrectionTables(db)
  const seen = db.prepare('SELECT suggested FROM tag_finding_seen WHERE tag_name = ? AND category = ?')
  const insert = db.prepare('INSERT INTO tag_correction (at, check_id, tag_name, display, suggested, used, source, photo_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  db.transaction(() => {
    for (const p of planDone) insert.run(now, p.category, p.tag_name, p.display ?? p.tag_name, (seen.get(p.tag_name, p.category) as { suggested: string | null } | undefined)?.suggested ?? '', p.replacement ?? '', SOURCE_PLAN, p.photo_count)
  })()
}

function corrDb(): Database.Database {
  const db = getDb()
  if (!db) throw new Error('Database is not open')
  ensureCorrectionTables(db)
  return db
}

export function correctionCount(): number {
  const db = corrDb()
  return (db.prepare('SELECT COUNT(*) AS n FROM tag_correction').get() as { n: number }).n + fixCount(db)
}

/** Tags, photos and albums in one list, newest first (#344). */
export function allCorrectionRows(db: Database.Database = corrDb()): string[][] {
  return correctionRows(db).concat(fixRows(db, csvCell)).sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
}

export function correctionRows(db: Database.Database = corrDb()): string[][] {
  const rows = db.prepare('SELECT at, check_id, display, tag_name, suggested, used, source, photo_count FROM tag_correction ORDER BY at DESC, id DESC').all() as { at: number; check_id: string; display: string | null; tag_name: string; suggested: string | null; used: string | null; source: string; photo_count: number | null }[]
  return rows.map(r => [new Date(r.at).toISOString().slice(0, 10), csvCell(ruleById(`tags:${r.check_id}`)?.name ?? r.check_id), csvCell(r.display || r.tag_name), csvCell(r.suggested ?? ''), csvCell(r.used ?? ''), csvCell(r.source), String(r.photo_count ?? ''), csvCell(r.check_id)])
}

export function registerCorrectionIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('corrections:count', () => ({ fixes: correctionCount(), gone: goneCount(corrDb()) }))   // photos that left the library are counted apart (#517)
  ipcMain.handle('corrections:saveCsv', () => saveCsvFile(getWindow, 'health-check-fixes.csv', ['Date', 'Check', 'Item', 'Suggested, or what was there', 'What you used, or what changed', 'How it was fixed', 'Photos', 'Check id'], allCorrectionRows()))
}
