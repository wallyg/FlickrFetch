import { isAbsolute, resolve, sep, basename, join } from 'path'
import { realpathSync } from 'fs'

// Paths the page may hand back to the app (#539). The page only ever learns a path from the app itself: the download folder, a folder
// or file the person chose in one of the app's own Save or Choose dialogs, or a file saved inside the download folder. So a request
// from the page that names a path (Show in Finder, Try again into a folder, a new download folder) is honored only for those, and a
// page that was somehow made to ask for anything else gets nothing.

const picked = new Set<string>()

/** Notes a folder or file the person chose in one of the app's dialogs. Returns the path, so a dialog's answer can pass through it. */
export function notePicked<T extends string | null | undefined>(path: T): T {
  if (typeof path === 'string' && path && isAbsolute(path)) picked.add(resolve(path))
  return path
}

// The real place on disk, so a link inside an allowed folder can't point somewhere else (code review). A path that doesn't exist yet
// (a folder Try again will make) is checked by its nearest existing parent.
function real(path: string): string {
  let p = resolve(path), rest = ''
  for (let i = 0; i < 64; i++) {
    try { return resolve(realpathSync.native(p), rest) } catch { /* not there yet: try its parent */ }
    const up = resolve(p, '..')
    if (up === p) break
    rest = rest ? join(basename(p), rest) : basename(p)
    p = up
  }
  return resolve(path)
}
const within = (path: string, folder: string): boolean => {
  const f = resolve(folder)
  if (path === f || path.startsWith(f.endsWith(sep) ? f : f + sep)) {
    const rp = real(path), rf = real(f)
    return rp === rf || rp.startsWith(rf.endsWith(sep) ? rf : rf + sep)
  }
  return false
}

/** True when the page may name this path: inside the download folder, or a dialog's choice (or inside a folder chosen in one). */
export function pathAllowed(path: unknown, downloadFolder: string): path is string {
  if (typeof path !== 'string' || !path || !isAbsolute(path) || path.includes('\0')) return false
  const p = resolve(path)
  if (downloadFolder && within(p, downloadFolder)) return true
  for (const q of picked) if (within(p, q)) return true
  return false
}

/** True when this folder was chosen in the app's folder dialog (or is the one already saved), so it may become the download folder. */
export function folderChosen(path: unknown, current: string): path is string {
  if (typeof path !== 'string' || !path || !isAbsolute(path)) return false
  const p = resolve(path)
  return p === resolve(current || '/') || picked.has(p)
}

/** For tests only */
export function forgetPicked(): void { picked.clear() }
