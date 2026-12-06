import { app, ipcMain, shell } from 'electron'
import { execFile } from 'child_process'
import { existsSync, realpathSync, statSync } from 'fs'
import { join } from 'path'
import type { MyAuditsResult } from '../shared/types'

// A link from Health Check to a personal audits page (#384). Some audits are too particular to one library to build into the app, so they live on
// a page its owner keeps for themself. The link shows only when that page is in FlickrFetch's data folder:
//   my-audits/index.html        the page (it may be a link to a page kept somewhere else)
//   my-audits/refresh.command   optional: run first, so the page reflects the latest Update; it should end with an error code if it fails
// Only that one script is ever run. No path comes from settings, from the page or from the screen.

export const AUDITS_FOLDER = 'my-audits'
export const AUDITS_PAGE = 'index.html'
export const AUDITS_SCRIPT = 'refresh.command'
export const REFRESH_LIMIT_MS = 2 * 60_000

const dataFolder = (): string => join(app.getPath('userData'), AUDITS_FOLDER)

/** The page to open, following a link to wherever it really is. null when there is none, or what is there is not a web page. */
export function auditsPage(folder: string = dataFolder()): string | null {
  try {
    const real = realpathSync(join(folder, AUDITS_PAGE))
    return /\.html?$/i.test(real) && statSync(real).isFile() ? real : null
  } catch { return null }
}

/** Runs the refresh script if there is one. True if it was there and failed or ran too long. */
function refreshFailed(folder: string, limit: number): Promise<boolean> {
  const script = join(folder, AUDITS_SCRIPT)
  if (!existsSync(script)) return Promise.resolve(false)
  return new Promise(done => {
    // NO_OPEN: the app opens the page itself once the script has finished
    execFile('/bin/bash', [script], { cwd: folder, timeout: limit, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, NO_OPEN: '1' } }, (err, _out, errorOutput) => {
      if (err) console.error('My audits refresh failed:', String(errorOutput).trim() || err.message)
      done(!!err)
    })
  })
}

let running: Promise<MyAuditsResult> | null = null

/** Refreshes the page and opens it. A failed refresh still opens the page as it was. A second press while one is under way joins it. */
export function openMyAudits(folder: string = dataFolder(), open: (path: string) => Promise<string> = p => shell.openPath(p), limit: number = REFRESH_LIMIT_MS): Promise<MyAuditsResult> {
  running ??= (async (): Promise<MyAuditsResult> => {
    if (!auditsPage(folder)) return { opened: false, refreshFailed: false }
    const failed = await refreshFailed(folder, limit)
    const page = auditsPage(folder)
    return { opened: !!page && (await open(page)) === '', refreshFailed: failed }   // openPath answers with an error message, empty when it opened
  })().finally(() => { running = null })
  return running
}

export function registerMyAuditsIpc(): void {
  ipcMain.handle('audits:hasMine', () => auditsPage() !== null)
  ipcMain.handle('audits:openMine', () => openMyAudits())
}
