// Flickr limits a key of your own to searching your own photos: asked for anyone else's, it answers code 22 ("This API key can only search the
// calling user's own photos"). The built-in key has no such limit. Every screen that shows Flickr's message would show that raw sentence, so it is
// replaced once, here, with one that says what to do.

export const OWN_KEY_LIMIT_CODE = 22

export const OWN_KEY_LIMIT_MESSAGE =
  "Flickr only lets your own key search your own photos, so other people's photos can't load while it's in use. To browse Discover, switch back to the built-in key in Settings, General."

/** The message to show in place of Flickr's own, or null to leave Flickr's answer as it is. Only the photo search has this limit, so when the
 *  address of the call is given, an answer to any other method is left alone. */
export function ownKeyLimitMessage(data: unknown, usingOwnKey: boolean, url?: string): string | null {
  if (!usingOwnKey || typeof data !== 'object' || data === null) return null
  if (url !== undefined && !url.includes('method=flickr.photos.search')) return null
  const d = data as { stat?: unknown; code?: unknown }
  return d.stat === 'fail' && Number(d.code) === OWN_KEY_LIMIT_CODE ? OWN_KEY_LIMIT_MESSAGE : null
}
