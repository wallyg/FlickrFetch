import archiver from 'archiver'
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// Saving a download as one ZIP (#350, #809). It's written beside its place under a temporary name and takes the real name only when every file is
// in it, so a full disk or a problem partway never harms a ZIP that was already there.

export async function writeZip(from: string, to: string, manifest: object, signal?: AbortSignal): Promise<void> {
  const part = `${to}.flickrfetch-part`, wanted = readdirSync(from).length + 1   // + the list of what's inside
  try {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) { reject(new Error('Stopped.')); return }
      const output = createWriteStream(part), archive = archiver('zip', { zlib: { level: 6 } })
      let packed = 0
      const stop = (err: Error): void => { archive.abort(); output.destroy(); reject(err) }
      signal?.addEventListener('abort', () => stop(new Error('Stopped.')), { once: true })
      archive.on('entry', () => { packed++ })
      archive.on('warning', stop)   // a file it couldn't read is left out with only a warning: that isn't good enough here
      archive.on('error', stop)
      output.on('error', stop)
      output.on('close', () => (packed === wanted ? resolve() : reject(new Error(`Only ${packed} of ${wanted} files went into the ZIP.`))))
      archive.pipe(output)
      archive.directory(from, false)
      archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' })
      void archive.finalize()
    })
    renameSync(part, to)
  } catch (err) {
    try { if (existsSync(part)) unlinkSync(part) } catch { /* the error below says what happened */ }
    throw err
  }
}

// Photos on their way into a ZIP wait in a temporary folder. Its name says which running app it belongs to, so a copy of FlickrFetch started beside
// this one never clears it. One left behind by a crash or a forced quit is cleared at the next start: full-size photos don't stay on the disk.
const NAME = /^ff-zip-(?:(\d+)-)?\d+$/
export function tempZipFolder(base = tmpdir()): string {
  const folder = join(base, `ff-zip-${process.pid}-${Date.now()}`)
  mkdirSync(folder, { recursive: true })
  return folder
}
const running = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM' } }
/** Clears folders left by earlier downloads. all: this app's own too (when quitting, or signing out). Returns how many couldn't be removed. */
export function clearZipFolders(all = false, base = tmpdir()): number {
  let left = 0, names: string[] = []
  try { names = readdirSync(base) } catch { return 0 }
  for (const name of names) {
    const m = NAME.exec(name)
    if (!m) continue
    const pid = Number(m[1] ?? 0)
    if (pid === process.pid ? !all : pid > 0 && running(pid)) continue
    try { rmSync(join(base, name), { recursive: true, force: true }) } catch { left++ }
  }
  return left
}
