import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { closeSync, existsSync, mkdirSync, openSync, writeSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { csvCell } from './csv'
import { getDb } from './database'
import { ownerNsid } from './owner'
import { notePicked } from './pickedPaths'
import { privacySaved } from './originalsGate'

// Library spreadsheets (#354): five linked CSV files about your own library, for a spreadsheet or an AI assistant. Everything comes from the list
// already on this computer, so no Flickr requests are made. The files link like a small database: photo_id and album_id are Flickr's own ids, and a tag
// is its plain (lowercase, no spaces) name. Location is left out unless asked for. The albums file starts with album_id, so a later import can read
// it back (#416).

export interface ExportFile { name: string; header: string[]; rows: () => Iterable<string[]> }
export interface LibraryExportResult { folder: string; files: number; photos: number }

const WHO_CAN_SEE = ['Public', 'Friends', 'Family', 'Friends and family', 'Only you']
const two = (n: number): string => String(n).padStart(2, '0')
const localDay = (d = new Date()): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
/** A Flickr time (seconds since 1970) as a local date and time, or empty. */
export const flickrTime = (seconds: number | null | undefined): string => {
  if (!seconds) return ''
  const d = new Date(seconds * 1000)
  return `${localDay(d)} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}
const num = (v: number | null | undefined): string => (v === null || v === undefined ? '' : String(v))

/** The five files, each read from the database row by row as it is written. */
export function libraryExportFiles(db: Database.Database, opts: { nsid: string; withLocation: boolean }): ExportFile[] {
  // A list made before 3.5 and never rebuilt has no privacy saved: say so instead of calling every photo Public (#433)
  const whoCanSee = privacySaved(db) ? (p: number): string => WHO_CAN_SEE[p] ?? '' : (): string => 'Unknown (run a Rebuild)'
  const photoUrl = (id: string): string => `https://www.flickr.com/photos/${opts.nsid}/${id}`
  const albumUrl = (id: string): string => `https://www.flickr.com/photos/${opts.nsid}/albums/${id}`
  return [
    {
      name: 'photos.csv',
      header: ['photo_id', 'title', 'date_taken', 'date_uploaded', 'media', 'who_can_see', 'flickr_url', ...(opts.withLocation ? ['latitude', 'longitude'] : [])],
      rows: function* () {
        const q = db.prepare('SELECT photo_id, title, date_taken, date_upload, media, privacy, latitude, longitude, has_location FROM photo_meta ORDER BY date_taken, photo_id')
        for (const p of q.iterate() as Iterable<{ photo_id: string; title: string; date_taken: string; date_upload: number | null; media: string; privacy: number; latitude: number | null; longitude: number | null; has_location: number }>) {
          yield [p.photo_id, csvCell(p.title ?? ''), p.date_taken ?? '', flickrTime(p.date_upload), p.media ?? 'photo', whoCanSee(p.privacy), photoUrl(p.photo_id),
            ...(opts.withLocation ? (p.has_location ? [num(p.latitude), num(p.longitude)] : ['', '']) : [])]
        }
      }
    },
    {
      name: 'albums.csv',
      header: ['album_id', 'title', 'description', 'photo_count', 'created', 'updated', 'flickr_url'],
      rows: function* () {
        const q = db.prepare('SELECT id, title, description, photo_count, date_create, date_update FROM album ORDER BY title COLLATE NOCASE, id')
        for (const a of q.iterate() as Iterable<{ id: string; title: string; description: string | null; photo_count: number; date_create: number | null; date_update: number | null }>) {
          yield [a.id, csvCell(a.title ?? ''), csvCell(a.description ?? ''), String(a.photo_count ?? 0), flickrTime(a.date_create), flickrTime(a.date_update), albumUrl(a.id)]
        }
      }
    },
    {
      name: 'album_photos.csv',
      header: ['album_id', 'photo_id'],
      rows: function* () {
        for (const r of db.prepare('SELECT album_id, photo_id FROM album_photo ORDER BY album_id, photo_id').iterate() as Iterable<{ album_id: string; photo_id: string }>) yield [r.album_id, r.photo_id]
      }
    },
    {
      name: 'tags.csv',
      header: ['tag', 'shown_as', 'spellings', 'photo_count'],
      rows: function* () {
        const q = db.prepare(`SELECT n.name, n.display, n.photo_count, (SELECT group_concat(r.raw, ' | ') FROM tag_raw r WHERE r.tag_id = n.id) AS spellings
                              FROM tag_names n WHERE n.photo_count > 0 ORDER BY n.photo_count DESC, n.name`)
        for (const t of q.iterate() as Iterable<{ name: string; display: string | null; photo_count: number; spellings: string | null }>) {
          yield [csvCell(t.name), csvCell(t.display ?? t.name), csvCell(t.spellings ?? t.display ?? t.name), String(t.photo_count)]
        }
      }
    },
    {
      name: 'photo_tags.csv',
      header: ['photo_id', 'tag'],
      rows: function* () {
        const q = db.prepare('SELECT tp.photo_id, n.name FROM tag_photo tp JOIN tag_names n ON n.id = tp.tag_id ORDER BY tp.photo_id, n.name')
        for (const r of q.iterate() as Iterable<{ photo_id: string; name: string }>) yield [r.photo_id, csvCell(r.name)]
      }
    }
  ]
}

export const ABOUT_FILE = 'About these files.txt'
export function aboutText(withLocation: boolean, when = new Date(), privacyKnown = true): string {
  return [
    `FlickrFetch library spreadsheets, made ${when.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}.`,
    'Made from the list of your photos on this computer, as of your last Update or Rebuild.',
    '',
    'The files link to each other:',
    '- photos.csv: one row per photo or video. photo_id is Flickr\'s id for it.',
    '- albums.csv: one row per album. album_id is Flickr\'s id for it.',
    '- album_photos.csv: which photo is in which album (album_id, photo_id). A photo can be in several albums.',
    '- tags.csv: one row per tag. "tag" is the plain form Flickr uses to match tags; "spellings" lists every way it is written on your photos.',
    '- photo_tags.csv: which tag is on which photo (photo_id, tag).',
    '',
    withLocation ? 'photos.csv includes each photo\'s latitude and longitude, where it has one. Take care where you share these files.' : 'Photo locations are left out.',
    privacyKnown ? 'who_can_see in photos.csv says whether a photo is public, or seen only by friends, family or you. Take care where you share these files.'
      : 'who_can_see in photos.csv says Unknown: this library list was made before FlickrFetch saved who can see each photo. Run a Rebuild in FlickrFetch, then save the spreadsheets again.'
  ].join('\n') + '\n'
}

// Starts each file with a byte-order mark so Excel reads it as UTF-8
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff)

// Lets the window and a running download carry on between chunks (#426): a big library has about a million photo-tag lines
const breathe = (): Promise<void> => new Promise(r => setImmediate(r))

/** Writes the files into a new folder inside `parent`, a few thousand lines at a time, letting the app carry on between chunks (#426). The
 *  files go into a hidden folder first, renamed to its real name only when every file is written; if anything fails, that folder is deleted, so
 *  a half-written folder is never left behind (#427). Returns the folder and how many photos went in. */
export async function writeLibraryExport(db: Database.Database, parent: string, opts: { nsid: string; withLocation: boolean }, when = new Date()): Promise<LibraryExportResult> {
  const base = `FlickrFetch library ${localDay(when)}`
  let folder = join(parent, base)
  for (let n = 2; existsSync(folder); n++) folder = join(parent, `${base} (${n})`)
  const partial = join(parent, `.${base} (being saved ${Date.now()})`)
  mkdirSync(partial, { recursive: true })
  try {
    const files = libraryExportFiles(db, opts)
    let photos = 0
    for (const f of files) {
      const fd = openSync(join(partial, f.name), 'w')
      try {
        writeSync(fd, BYTE_ORDER_MARK + f.header.join(',') + '\n')
        let chunk: string[] = []
        for (const row of f.rows()) {
          chunk.push(row.join(','))
          if (f.name === 'photos.csv') photos++
          if (chunk.length >= 5000) { writeSync(fd, chunk.join('\n') + '\n'); chunk = []; await breathe() }
        }
        if (chunk.length) writeSync(fd, chunk.join('\n') + '\n')
      } finally { closeSync(fd) }
    }
    const about = openSync(join(partial, ABOUT_FILE), 'w')
    try { writeSync(about, aboutText(opts.withLocation, when, privacySaved(db))) } finally { closeSync(about) }
    for (let n = 2; existsSync(folder); n++) folder = join(parent, `${base} (${n})`)   // a folder of that name made meanwhile
    renameSync(partial, folder)
    return { folder, files: files.length, photos }
  } catch (err) {
    try { rmSync(partial, { recursive: true, force: true }) } catch { /* nothing more to do */ }   // only the folder this save made
    throw err
  }
}

export function registerLibraryExportIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('library:exportSpreadsheets', async (_e, withLocation: boolean): Promise<LibraryExportResult | null> => {
    const db = getDb()
    const nsid = ownerNsid()
    if (!db || !nsid) return null
    const win = getWindow()
    const options: Electron.OpenDialogOptions = { title: 'Choose where to save the spreadsheets', buttonLabel: 'Save here', defaultPath: app.getPath('downloads'), properties: ['openDirectory', 'createDirectory'] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    notePicked(picked.filePaths[0])
    try {
      const result = await writeLibraryExport(db, picked.filePaths[0], { nsid, withLocation: !!withLocation })
      shell.showItemInFolder(result.folder)
      return result
    } catch (err) {
      const box = { type: 'error' as const, message: 'Couldn\'t save the spreadsheets', detail: err instanceof Error ? err.message : String(err) }
      if (win) await dialog.showMessageBox(win, box); else await dialog.showMessageBox(box)
      return null
    }
  })
}
