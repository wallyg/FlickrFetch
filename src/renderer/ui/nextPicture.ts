// The large picture on a photo's page, loaded before it is needed (#736): the next photo's is ready when you press Next, and one you have just seen is ready when
// you go back. The address comes from the thumbnail's, since Flickr names the two alike (checked on 22 photos and videos, small ones too), so it costs no
// Flickr request. Only the picture is loaded ahead: tags, title and the rest are always read fresh when the photo opens.

/** The large picture's address, from the square thumbnail's; null when the thumbnail isn't named the usual way. */
export function largeUrl(thumb: string): string | null {
  return /^https:\/\/live\.staticflickr\.com\/[^?#]+_q\.jpg$/.test(thumb) ? thumb.replace(/_q\.jpg$/, '_b.jpg') : null
}

const KEEP = 4   // the photo on screen, the next one and a couple just seen

/** Longest side of the picture once it is loaded and ready to draw. */
type Load = (url: string) => Promise<{ longest: number; image?: unknown }>
const loadImage: Load = async url => {
  const image = new Image()
  image.src = url
  await image.decode()
  return { longest: Math.max(image.naturalWidth, image.naturalHeight), image }
}

export interface Pictures {
  /** The large picture's address when it is loaded already. */
  ready: (thumb: string) => string | undefined
  /** Loads it; answers its address, or null when there isn't one to use. Never throws. */
  prepare: (thumb: string) => Promise<string | null>
}

export function pictures(load: Load = loadImage): Pictures {
  const done = new Map<string, unknown>()   // newest last; holding the image keeps it ready to draw
  const going = new Map<string, Promise<string | null>>()
  const keep = (url: string, image: unknown): void => {
    done.delete(url); done.set(url, image)
    while (done.size > KEEP) done.delete(done.keys().next().value as string)
  }
  return {
    ready: thumb => { const url = largeUrl(thumb); return url && done.has(url) ? url : undefined },
    prepare: thumb => {
      const url = largeUrl(thumb)
      if (!url) return Promise.resolve(null)
      if (done.has(url)) { keep(url, done.get(url)); return Promise.resolve(url) }
      const already = going.get(url)
      if (already) return already
      const run = load(url).then(({ longest, image }) => {
        if (longest <= 500) return null   // Flickr's "photo unavailable" picture, or no larger than the photo grid's
        keep(url, image)
        return url
      }).catch(() => null).finally(() => { going.delete(url) })
      going.set(url, run)
      return run
    }
  }
}
