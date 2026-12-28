import { cleanTag } from './tags'
import { fixTags, onlyAccentsDiffer } from './tagEdit'

// Several tags of one Health Check list fixed together (#330, 3.45): each keeps its tag and gets the same name with other accents beside it. What the check box
// and the main process both know; the main process works out every line (Vera, docs/reviews/security-3.44-start.md rules 20 to 24, as changed in 3.45).

export type GroupCategory = 'notwin' | 'noaccent'
export const isGroupCategory = (c: unknown): c is GroupCategory => c === 'notwin' || c === 'noaccent'
export const GROUP_MAX_TAGS = 500       // rows checked at once
export const GROUP_MAX_PHOTOS = 1000    // photos in one edit, each counted once

/** One tag's fix. on: which of the check's photos it is about, as numbers from 0, so the box can count a photo with two of the tags once. offered: what the row or its box said. */
export interface GroupLine { tag: string; keep: string; add: string; offered: string; on: number[] }
export interface GroupCheck { id: number; category: GroupCategory; lines: GroupLine[]; left: { tag: string; name: string; why: string }[] }
export type GroupCheckReply = { ok: true; check: GroupCheck } | { ok: false; message: string }
export type GroupTypedReply = { ok: true; line: GroupLine } | { ok: false; message: string }
/** What the window sends to open one: a row's tag, and the text in its box when it was changed. */
export interface GroupPick { tag: string; box?: string }

const N = (n: number): string => n.toLocaleString('en-US')
export const tagsWord = (n: number): string => `${N(n)} ${n === 1 ? 'tag' : 'tags'}`

/** The one tag a row's box adds beside the tag it keeps, or why this row can't be fixed together with others. */
export function groupAdd(keep: string, box: string, category: string): { add: string } | { why: string } {
  // A tag with a comma in its own name, such as a caption, reads as several in the box; the row's own suggestion is still exactly the tag and its plain spelling
  if (box.startsWith(`${keep}, `) && onlyAccentsDiffer(keep, box.slice(keep.length + 2))) return { add: box.slice(keep.length + 2) }
  const typed = fixTags(box, category), others = typed.filter(t => cleanTag(t) !== cleanTag(keep))
  if (others.length === typed.length) return { why: `This would take “${keep}” off its photos. Fix it on its own row.` }
  if (others.length === 0) return { why: 'Its box has no tag to add.' }
  if (others.length > 1) return { why: 'Its box has more than one tag to add. Fix it on its own row.' }
  return onlyAccentsDiffer(keep, others[0]) ? { add: others[0] } : { why: `“${others[0]}” isn’t the same name with other accents. Fix it on its own row.` }
}
/** A spelling typed in the check, for one tag. */
export function groupTyped(keep: string, typed: string): { add: string } | { why: string } {
  const add = typed.replace(/\s+/g, ' ').trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim()
  if (!add) return { why: 'Type the tag to add.' }
  if (add === keep) return { why: 'That’s the tag it already has. Type it with other accents.' }
  return onlyAccentsDiffer(keep, add) ? { add } : { why: `Only the accents can differ from “${keep}”. To add another tag, fix it on its own row.` }
}
/** How many photos these lines cover, each counted once. */
export const groupPhotos = (lines: readonly Pick<GroupLine, 'on'>[]): number => new Set(lines.flatMap(l => l.on)).size
