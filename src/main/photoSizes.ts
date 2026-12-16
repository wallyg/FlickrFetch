import type Database from 'better-sqlite3'
import type { PhotoSize } from '../shared/types'
import type { PixelSize } from '../shared/duplicateSizes'

// The scan does not read pixel sizes, so they are asked from Flickr only for the photos on screen (Possible duplicates, #353), one call each, and kept.
// A size is kept against the thumbnail address: replacing the picture on Flickr changes it, so the size is asked again.

const AT_ONCE = 4
const GIVE_UP_AFTER = 5   // failures in a row: Flickr is not answering, so stop asking for now

/** The size of the file as uploaded, or of the largest copy Flickr offers when it does not give the original. */
export function uploadedSize(sizes: PhotoSize[]): PixelSize | null {
  const pictures = sizes.filter(s => s.media === 'photo' && s.width > 0 && s.height > 0)
  const best = pictures.find(s => s.label === 'Original') ?? [...pictures].sort((a, b) => b.width * b.height - a.width * a.height)[0]
  return best ? { width: best.width, height: best.height } : null
}

function ensureTable(db: Database.Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS photo_size (photo_id TEXT PRIMARY KEY, thumb_url TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL)')
}

/** Sizes for these photos: what is kept, plus whatever `ask` can add. A photo Flickr could not answer for is left out and asked again next time. */
export async function pixelSizes(db: Database.Database, ids: string[], ask: ((id: string) => Promise<PhotoSize[]>) | null): Promise<Record<string, PixelSize>> {
  ensureTable(db)
  const out: Record<string, PixelSize> = {}
  const missing: { id: string; thumb: string }[] = []
  const find = db.prepare(`SELECT p.thumb_url AS thumb, s.width, s.height FROM photo_meta p
    LEFT JOIN photo_size s ON s.photo_id = p.photo_id AND s.thumb_url = p.thumb_url WHERE p.photo_id = ?`)
  for (const id of new Set(ids)) {
    const row = find.get(id) as { thumb: string; width: number | null; height: number | null } | undefined
    if (!row) continue
    if (row.width && row.height) out[id] = { width: row.width, height: row.height }
    else missing.push({ id, thumb: row.thumb })
  }
  if (!ask) return out
  const keep = db.prepare('INSERT OR REPLACE INTO photo_size (photo_id, thumb_url, width, height) VALUES (?, ?, ?, ?)')
  let failures = 0, next = 0
  const worker = async (): Promise<void> => {
    while (next < missing.length && failures < GIVE_UP_AFTER) {
      const { id, thumb } = missing[next++]
      try {
        const size = uploadedSize(await ask(id))
        failures = 0
        if (!size) continue
        keep.run(id, thumb, size.width, size.height)
        out[id] = size
      } catch { failures++ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, missing.length) }, worker))
  return out
}

/** Makes sure the photo size table exists (a restore from a backup, #578, writes into it). */
export function ensurePhotoSizeTable(db: Database.Database): void { ensureTable(db) }
