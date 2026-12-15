// Who can see a photo, from Flickr's three flags. One rule, used by the grids (for the Privacy filter and the badge) and by the album download,
// so "Friends and family" on screen is the same set of photos the download takes.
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

// The words for who can see a photo, one set everywhere: the viewer's badge, the grids' badges and the Timeline's padlock (Paige, 3.32 copy review)
export const PRIVACY_WORDS: Record<PrivacyLevel | 'unknown', string> = {
  public: 'Public', friends: 'Friends only', family: 'Family only', friendsFamily: 'Friends and family', private: 'Private', unknown: 'Privacy unknown'
}

/** The level from the library's privacy number: 0 public, 1 friends, 2 family, 3 friends and family, 4 private. */
export function privacyLevelOfNumber(n: number): PrivacyLevel {
  return n === 0 ? 'public' : n === 1 ? 'friends' : n === 2 ? 'family' : n === 3 ? 'friendsFamily' : 'private'
}

/** The hover text: who can see it, and on someone else's photo why you can. `owner` is their name, for someone else's photo. */
export function privacyHover(level: PrivacyLevel | 'unknown', owner?: string | null): string {
  if (level === 'public') return 'Anyone can see this on Flickr.'
  if (level === 'unknown') return 'Flickr didn’t say who can see this.'
  if (owner) {
    if (level === 'friends') return `${owner} shares this with friends only. You see it because you’re on their friends list.`
    if (level === 'family') return `${owner} shares this with family only. You see it because you’re on their family list.`
    if (level === 'friendsFamily') return `${owner} shares this with friends and family. You see it because you’re on one of those lists.`
    return `Only ${owner} can see this on Flickr.`
  }
  if (level === 'friends') return 'Only people you’ve marked as friends on Flickr can see this.'
  if (level === 'family') return 'Only people you’ve marked as family on Flickr can see this.'
  if (level === 'friendsFamily') return 'Only people you’ve marked as friends or family on Flickr can see this.'
  return 'Only you can see this.'
}
