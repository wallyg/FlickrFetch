import { openSync, readSync, closeSync, fstatSync } from 'fs'

// Small readers for the save window (#453): what a caught video download is, from its address and from the file itself.

/** The video's Flickr ID in a download address (live.staticflickr.com/video/<id>/<secret>/<name>), or null when it isn't a Flickr video file. */
export function videoIdFromUrl(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' || !/(^|\.)staticflickr\.com$/i.test(u.hostname)) return null
    const m = u.pathname.match(/^\/video\/(\d+)\//)
    return m ? m[1] : null
  } catch { return null }
}

/** True when Flickr's address is the original file (".../orig.mov"), not one of its re-made copies (".../1080p.mp4", "700.mp4"). */
export function isOriginalVideoUrl(url: string): boolean {
  try { return /\/orig\.[a-z0-9]{2,4}$/i.test(new URL(url).pathname) } catch { return false }
}

/** The file kind from the address ("mov" for .../orig.mov), or from the file name the browser was given; null when neither says. */
export function videoExtension(url: string, fileName = ''): string | null {
  const pick = (s: string): string | null => { const m = s.match(/\.([a-z0-9]{2,4})$/i); return m ? m[1].toLowerCase() : null }
  try { return pick(new URL(url).pathname) ?? pick(fileName) } catch { return pick(fileName) }
}

type Read = (pos: number, len: number) => Buffer

// QuickTime and MP4 files are a tree of boxes: 4 bytes of size, 4 of name, then the contents (a size of 1 means an 8-byte size follows).
function* boxes(read: Read, start: number, end: number): Generator<{ type: string; at: number; body: number; end: number }> {
  let pos = start
  while (pos + 8 <= end) {
    const head = read(pos, 16)
    if (head.length < 8) return
    let size = head.readUInt32BE(0)
    const type = head.toString('latin1', 4, 8)
    let body = pos + 8
    if (size === 1) { if (head.length < 16) return; size = Number(head.readBigUInt64BE(8)); body = pos + 16 }
    else if (size === 0) size = end - pos
    if (size < 8 || pos + size > end) return
    yield { type, at: pos, body, end: pos + size }
    pos += size
  }
}

/** The picture size of a video file as it plays (an upright iPhone video is stored sideways and turned: 1080 × 1920), read from the
 *  video track's header without reading the whole file. Null when the file isn't QuickTime/MP4 or has no picture track. */
export function videoDimsFrom(read: Read, length: number): { width: number; height: number } | null {
  for (const top of boxes(read, 0, length)) {
    if (top.type !== 'moov') continue
    for (const trak of boxes(read, top.body, top.end)) {
      if (trak.type !== 'trak') continue
      for (const box of boxes(read, trak.body, trak.end)) {
        if (box.type !== 'tkhd') continue
        const b = read(box.body, box.end - box.body)
        const version = b[0]
        const matrixAt = version === 1 ? 52 : 40   // after version/flags, times, track ID, duration, layer, volume
        if (b.length < matrixAt + 44) break
        const w = b.readUInt32BE(matrixAt + 36) / 65536
        const h = b.readUInt32BE(matrixAt + 40) / 65536
        if (w <= 0 || h <= 0) break   // a sound track: no picture
        const turned = b.readInt32BE(matrixAt + 4) !== 0   // a quarter turn puts a value in the matrix's second place
        const width = Math.round(turned ? h : w), height = Math.round(turned ? w : h)
        return { width, height }
      }
    }
  }
  return null
}

export function readVideoDims(filePath: string): { width: number; height: number } | null {
  try {
    const fd = openSync(filePath, 'r')
    try {
      const length = fstatSync(fd).size
      return videoDimsFrom((pos, len) => { const b = Buffer.alloc(Math.max(0, Math.min(len, length - pos))); return b.subarray(0, readSync(fd, b, 0, b.length, pos)) }, length)
    } finally { closeSync(fd) }
  } catch { return null }
}
