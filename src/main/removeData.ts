import { readFileSync, writeFileSync, existsSync, readdirSync } from 'fs'
import { rm } from 'fs/promises'
import { join, basename } from 'path'
import { LEGACY_DB, OWNER_NOTE } from './accountDb'
import { isNsid } from '../shared/nsid'

// "Sign out and remove my data" (#538, decided 15 Dec with Vera and Clara). Everything FlickrFetch keeps on this Mac for the account that is
// signing out goes; nothing else does.
//   Removed: the account's database file and its two side files (the library list with places, kept lists of other people's photos, Health
//   Check marks, spelling words, edit history and Undo, the download record), the shared map pictures, share pictures waiting in the temporary
//   folder, the On This Day reminder file, and any copy of the account's file kept from before an upgrade (name.db.before-…). The caller
//   also forgets the editing permission.
//   Kept: downloaded photos and videos, settings, your own Flickr key, the app's keychain entry (it locks every saved sign-in and key on this
//   Mac), other accounts' files, and the owner's My audits folder (hand-written rules that can't be recreated: kept until it can be backed
//   up, #578, decided 15 Dec).
// Runs only after the database is closed (endAccountSession).

/** This account's database file, found without claiming anything: accountDbFile would write the owner note, which must not happen here. */
export function accountFileOf(folder: string, nsid: string): { file: string; legacy: boolean } {
  let owner = ''
  try { owner = readFileSync(join(folder, OWNER_NOTE), 'utf-8').trim() } catch { /* no note */ }
  if (!owner || owner === nsid) return { file: join(folder, LEGACY_DB), legacy: true }
  return { file: join(folder, `flickrfetch-${nsid.replace(/[^A-Za-z0-9_-]/g, '_')}.db`), legacy: false }
}

// What the oldest account file's note says once its owner removed their data: nobody else takes the name (their own library would seem to
// vanish), and the owner gets a fresh file of their own next time
export const REMOVED_NOTE = 'removed'

export interface RemoveResult { failed: string[] }   // the kinds of thing that couldn't be removed, in words for the person

export async function removeAccountData(folder: string, nsid: string, tempFolder: string): Promise<RemoveResult> {
  const failed: string[] = []
  if (!isNsid(nsid)) return { failed: ['your library list'] }
  const { file, legacy } = accountFileOf(folder, nsid)
  const gone = async (path: string, what: string, recursive = false): Promise<void> => {
    try { await rm(path, { force: true, recursive }) } catch { if (!failed.includes(what)) failed.push(what) }
    if (existsSync(path) && !failed.includes(what)) failed.push(what)
  }
  for (const f of [file, `${file}-wal`, `${file}-shm`]) await gone(f, 'your library list')
  // Copies of the same file kept from before an upgrade (flickrfetch.db.before-3.22 and the like) hold the same library: they go too
  let names: string[] = []
  try { names = readdirSync(folder) } catch { /* nothing to list */ }
  for (const n of names) if (n.startsWith(`${basename(file)}.before-`)) await gone(join(folder, n), 'your library list')
  if (legacy) {
    try { writeFileSync(join(folder, OWNER_NOTE), REMOVED_NOTE, 'utf-8') } catch { failed.push('your library list') }
  }
  await gone(join(folder, 'map-tiles'), 'the saved maps', true)
  await gone(join(tempFolder, 'FlickrFetch-share'), 'the pictures waiting to be shared', true)
  await gone(join(folder, 'on-this-day.json'), 'the On This Day card setting')
  return { failed }
}
