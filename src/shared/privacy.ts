// Who can see a photo, from Flickr's three flags. One rule, used by the grids (for the Privacy filter and the badge) and by the album download,
// so "Friends & Family" on screen is the same set of photos the download takes.
export type PrivacyLevel = 'public' | 'friends' | 'family' | 'friendsFamily' | 'private'

export function privacyLevelOf(photo: { ispublic?: number; isfriend?: number; isfamily?: number }): PrivacyLevel {
  if (photo.ispublic === undefined || photo.ispublic === 1) return 'public'   // (a very old library list has no flags; #433)
  if (photo.isfriend === 1 && photo.isfamily === 1) return 'friendsFamily'
  if (photo.isfriend === 1) return 'friends'
  if (photo.isfamily === 1) return 'family'
  return 'private'
}

/** Flickr's three privacy flags from a photo record, when Flickr sent them. Someone else's photos come with them too: signed in, you can see
 *  their friends and family photos, so a Discover photo is not always public (#505). Missing flags stay missing, never "public". */
export function privacyFlagsFrom(p: Record<string, unknown>): { ispublic?: number; isfriend?: number; isfamily?: number } {
  const n = (v: unknown): number | undefined => (v === undefined || v === null || v === '' ? undefined : Number(v))
  return { ispublic: n(p.ispublic), isfriend: n(p.isfriend), isfamily: n(p.isfamily) }
}
