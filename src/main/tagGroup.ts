import { ipcMain } from 'electron'
import { dbGeneration } from './database'
import { logError } from './logSafe'
import { listedRows, stillFine } from './tagAudit'
import { photosWithTags, startGroup, tagsBusy } from './tagEdit'
import { ownerNsid } from './owner'
import { cleanTag } from '../shared/tags'
import { GROUP_MAX_PHOTOS, GROUP_MAX_TAGS, groupAdd, groupTyped, isGroupCategory, type GroupCategory, type GroupCheck, type GroupCheckReply, type GroupPick, type GroupTypedReply } from '../shared/tagGroup'
import type { TagEditStartReply } from '../shared/types'

// Checking several tags of one list before they're fixed together (#330, 3.45). The window says which list and which rows; everything else (which photos, what
// goes on beside each tag) is worked out here from the list as it is now, and kept here until Fix is pressed (Vera, rules 20 to 24).

interface Kept { id: number; opened: number; owner: string | null; category: GroupCategory; lines: { tag: string; keep: string; add: string; offered: string; photoIds: string[] }[]; photos: string[] }
let kept: Kept | null = null
let checks = 0
const OUT_OF_DATE = 'This check is out of date. Nothing was changed. Close it and press the button in the list again.'
const NOT_SURE = 'FlickrFetch couldn’t tell which tags to fix. Nothing was changed. Close this and check their boxes again.'
const failed = (err: unknown): { ok: false; message: string } => { logError('Could not check or start several tags together', err instanceof Error ? err.name : 'error'); return { ok: false, message: 'Something went wrong. Nothing was changed. Close this and try again.' } }

/** The rows asked for: 1 to 500 different tags, or nothing at all (never "all of them"). */
function picksOf(v: unknown): GroupPick[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > GROUP_MAX_TAGS) return null
  const ok = v.every((p: unknown) => { const o = p as GroupPick | null; return !!o && typeof o === 'object' && typeof o.tag === 'string' && o.tag !== '' && o.tag.length <= 300 && (o.box === undefined || (typeof o.box === 'string' && o.box.length <= 2000)) })
  return ok && new Set(v.map((p: GroupPick) => p.tag)).size === v.length ? v as GroupPick[] : null
}

export function checkGroup(category: unknown, asked: unknown): GroupCheckReply {
  kept = null
  const picks = picksOf(asked)
  if (!isGroupCategory(category) || !picks) return { ok: false, message: NOT_SURE }
  const rows = new Map(listedRows(category).map(f => [f.tag, f])), busy = tagsBusy(), left: GroupCheck['left'] = []
  const good: { tag: string; keep: string; add: string; offered: string }[] = []
  for (const p of picks) {
    const f = rows.get(p.tag), out = (why: string): void => { left.push({ tag: p.tag, name: f?.display ?? p.tag, why }) }
    if (!f || f.unflagged || f.status === 'fine') { out('It’s no longer in this list.'); continue }
    if (busy.has(cleanTag(f.display))) { out('It’s already in the queue.'); continue }
    const got = groupAdd(f.display, p.box ?? f.replacement, category)
    if ('why' in got) { out(got.why); continue }
    good.push({ tag: f.tag, keep: f.display, add: got.add, offered: got.add })
  }
  const carried = photosWithTags(good.map(g => g.tag)), byTag = new Map<string, string[]>(good.map(g => [g.tag, []])), addOf = new Map(good.map(g => [g.tag, cleanTag(g.add)]))
  for (const [id, tags] of carried) { const has = new Set(tags); for (const t of tags) if (addOf.has(t) && !has.has(addOf.get(t)!)) byTag.get(t)!.push(id) }
  const photos = new Map<string, number>(), lines: Kept['lines'] = []
  for (const g of good) {
    const photoIds = byTag.get(g.tag) ?? [], more = photoIds.filter(id => !photos.has(id))
    if (!photoIds.length) { left.push({ tag: g.tag, name: g.keep, why: 'All its photos have both tags already.' }); continue }
    if (photos.size + more.length > GROUP_MAX_PHOTOS) { left.push({ tag: g.tag, name: g.keep, why: photoIds.length > GROUP_MAX_PHOTOS ? `It’s on more than ${GROUP_MAX_PHOTOS.toLocaleString('en-US')} photos. Fix it on its own row.` : `One edit can change ${GROUP_MAX_PHOTOS.toLocaleString('en-US')} photos at most. Fix this one afterward.` }); continue }
    for (const id of more) photos.set(id, photos.size)
    lines.push({ ...g, photoIds })
  }
  kept = { id: ++checks, opened: dbGeneration(), owner: ownerNsid(), category, lines, photos: [...photos.keys()] }
  return { ok: true, check: { id: kept.id, category, left, lines: lines.map(l => ({ tag: l.tag, keep: l.keep, add: l.add, offered: l.offered, on: l.photoIds.map(id => photos.get(id)!) })) } }
}
const current = (checkId: unknown): Kept | null => (kept && kept.id === checkId && kept.opened === dbGeneration() && kept.owner === ownerNsid() ? kept : null)

/** Change… in the check: the spelling typed for one tag. Only its accents may differ from the tag it goes beside. */
export function typeInGroup(checkId: unknown, tag: unknown, typed: unknown): GroupTypedReply {
  const k = current(checkId), line = k?.lines.find(l => l.tag === tag)
  if (!k || !line || typeof typed !== 'string' || typed.length > 2000) return { ok: false, message: OUT_OF_DATE }
  const got = groupTyped(line.keep, typed)
  if ('why' in got) return { ok: false, message: got.why }
  line.add = got.add
  const at = new Map(k.photos.map((id, i) => [id, i]))
  return { ok: true, line: { tag: line.tag, keep: line.keep, add: line.add, offered: line.offered, on: line.photoIds.map(id => at.get(id)!) } }
}

/** Fix 8 tags: starts exactly what was on the screen, or nothing (rule 22). adds: the spelling shown for each tag, in order. */
export function startChecked(checkId: unknown, leaveOut: unknown, tags: unknown, photos: unknown, adds: unknown): TagEditStartReply {
  const k = current(checkId)
  if (!k || !Array.isArray(leaveOut) || !Array.isArray(adds)) return { ok: false, message: OUT_OF_DATE }
  const out = new Set<unknown>(leaveOut), lines = k.lines.filter(l => !out.has(l.tag))
  if (out.size !== k.lines.length - lines.length || lines.length !== tags || !lines.length) return { ok: false, message: OUT_OF_DATE }
  if (new Set(lines.flatMap(l => l.photoIds)).size !== photos || adds.length !== lines.length || lines.some((l, i) => l.add !== adds[i])) return { ok: false, message: OUT_OF_DATE }
  const busy = tagsBusy()   // queued from another screen, or marked as fine, since the check was opened
  if (lines.some(l => busy.has(cleanTag(l.keep)) || stillFine(l.tag, k.category))) return { ok: false, message: OUT_OF_DATE }
  const r = startGroup(lines.map(l => ({ tag: l.tag, category: k.category, keep: l.keep, add: l.add, photoIds: l.photoIds })))
  if (r.ok) kept = null
  return r
}

export function registerTagGroupIpc(): void {
  ipcMain.handle('tagGroup:check', (_e, category: unknown, picks: unknown): GroupCheckReply => { try { return checkGroup(category, picks) } catch (err) { return failed(err) } })
  ipcMain.handle('tagGroup:type', (_e, checkId: unknown, tag: unknown, typed: unknown): GroupTypedReply => { try { return typeInGroup(checkId, tag, typed) } catch (err) { return failed(err) } })
  ipcMain.handle('tagGroup:start', (_e, checkId: unknown, leaveOut: unknown, tags: unknown, photos: unknown, adds: unknown): TagEditStartReply => { try { return startChecked(checkId, leaveOut, tags, photos, adds) } catch (err) { return failed(err) } })
}
