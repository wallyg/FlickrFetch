import { existsSync, statSync } from 'fs'
import { basename, join } from 'path'
import type { ConflictBehavior } from '../shared/types'

// Which name a downloaded photo takes in its folder (#350, 3.46). A name that's taken is only ever given up by an older copy of the same photo:
// first the photo number written inside the file says whose it is, then the newest download record for that folder and name. When neither says it's
// this photo's, the file stays and the new one gets a number. Before, only the name was looked at, so with Overwrite a new photo could replace a
// different one with the same title. Downloads, Try again and the video save window all use this one function.

/** How to find out whose file something is. The app's own way is in whoseFile.ts; a test can stand in for it. */
export interface WhoseFile {
  inside: (path: string) => Promise<string | null>        // the photo number inside the file; fails when it can't be read
  recorded: (path: string) => string | null               // the photo the newest download record for this folder and name is about
  namesOf: (photoId: string, folder: string) => string[]  // the file names this photo was saved under in this folder
}

/** Whose a file is. The two answers differ when the number inside and the newest record disagree, or the file can't be read: then nobody may
 *  replace it, but Skip still goes by the record. */
interface Owner { toReplace: string | null; toSkip: string | null }
/** What one download knows about its files: the ones it saved, and the ones it has already looked at, each with its stamp from that moment. */
export interface FileBook { saved: Map<string, string>; seen: Map<string, { stamp: string; owner: Promise<Owner> }> }
export const newBook = (): FileBook => ({ saved: new Map(), seen: new Map() })

// The Mac doesn't tell capitals apart, nor an accent stored in one piece from one stored in two
const key = (path: string): string => path.normalize('NFC').toLowerCase()
export function noteSaved(book: FileBook, path: string, photoId: string): void { book.saved.set(key(path), photoId); book.seen.delete(key(path)) }

/** A file as it was when it was looked at: a different stamp later means something else wrote it meanwhile. Null = no such file. */
export function stampOf(path: string): string | null {
  try { const s = statSync(path); return `${s.ino}:${s.size}:${s.mtimeMs}` } catch { return null }
}

export type Place = { path: string; replaces: string | null } | null   // replaces: the stamp of the older copy it takes the place of. Null place = leave this photo out

const LAST = 99_999
export async function placeFor(o: { folder: string; name: string; ext: string; photoId: string; behavior: ConflictBehavior; book: FileBook; whose: WhoseFile }): Promise<Place> {
  const { folder, book, whose, photoId } = o
  const at = (n: number): string => join(folder, n === 1 ? `${o.name}.${o.ext}` : `${o.name}_${n}.${o.ext}`)
  const look = (p: string, stamp: string): Promise<Owner> => {
    const k = key(p), mine = book.saved.get(k)
    if (mine !== undefined) return Promise.resolve({ toReplace: mine, toSkip: mine })
    const known = book.seen.get(k)
    if (known?.stamp === stamp) return known.owner   // changed since it was looked at: looked at again
    const owner = whose.inside(p).then(id => {
      const record = whose.recorded(p)
      return id === null ? { toReplace: record, toSkip: record } : { toReplace: record === null || record === id ? id : null, toSkip: record ?? id }
    }, () => ({ toReplace: null, toSkip: whose.recorded(p) }))
    book.seen.set(k, { stamp, owner })
    return owner
  }
  // replaces: the file as it was when it was looked at, so one changed since then is noticed just before the swap
  const own = (path: string, stamp: string): Place => (o.behavior === 'skip' ? null : { path, replaces: stamp })
  const side = o.behavior === 'skip' ? 'toSkip' : 'toReplace'

  if (o.behavior !== 'rename' && photoId) {
    // Its own copy from before, wherever it is among the numbered names, so downloading again doesn't add another
    const stem = key(o.name), ext = key(`.${o.ext}`)
    for (const saved of whose.namesOf(photoId, folder)) {
      const k = key(basename(saved))
      if (!k.startsWith(stem) || !k.endsWith(ext) || !/^(_\d+)?$/.test(k.slice(stem.length, k.length - ext.length))) continue
      const path = join(folder, basename(saved))
      const stamp = stampOf(path)
      if (stamp && (await look(path, stamp))[side] === photoId) return own(path, stamp)
    }
  }
  for (let n = 1; n <= LAST; n++) {
    const path = at(n)
    const stamp = stampOf(path)
    if (!stamp) { if (!book.saved.has(key(path))) return { path, replaces: null }; continue }
    if (o.behavior === 'rename') continue
    const owner = (await look(path, stamp))[side]
    if (owner === photoId && photoId) return own(path, stamp)
    // Skip: a file nobody can name may well be this photo's (saved before FlickrFetch noted that), so it's left out as before
    if (o.behavior === 'skip' && owner === null) return null
  }
  throw new Error(`${LAST} files in the folder already have this name. Add the photo number to file names in Settings, then try again.`)
}

/** The first free name for a file, adding _2, _3 and so on. Nothing that exists is ever given. */
export function freeName(path: string): string {
  if (!existsSync(path)) return path
  const dot = basename(path).lastIndexOf('.') > 0 ? path.lastIndexOf('.') : path.length
  for (let n = 2; ; n++) { const p = `${path.slice(0, dot)}_${n}${path.slice(dot)}`; if (!existsSync(p)) return p }
}

export interface Measured { width: number; height: number }
/** True when the copy already in the folder should stay because the new one is smaller. The same size in pixels but a much smaller file is one
 *  Flickr made again, not the original. A video's saved original always stays when what came is Flickr's copy. */
export function keepOlder(o: { media: 'photo' | 'video'; label: string; originalSaved?: boolean; older: { size: Measured | null; bytes: number }; newer: { size: Measured | null; bytes: number } }): boolean {
  if (o.media === 'video') { if (o.label === 'Video Original') return false; if (o.originalSaved) return true }
  const area = (m: Measured | null): number => (m ? m.width * m.height : 0)
  const was = area(o.older.size), is = area(o.newer.size)
  if (was > 0 && is > 0 && was !== is) return is < was
  if (o.label === 'Original') return false
  return o.older.bytes - o.newer.bytes > 64 * 1024 && o.newer.bytes < o.older.bytes * 0.9
}
