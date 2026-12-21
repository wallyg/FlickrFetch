// Changing a photo's tags one at a time (3.38 fix pass), for photos that carry a tag someone else added. Saving the whole list (setTags) erases other
// people's tags (flickr-quirks, Editing 9), so on those photos FlickrFetch only adds and removes its own owner's tags, by id, and never sends anything else.
// This file is the plan only: what is still to do for a photo to reach a target list. It is worked out again from a fresh read before every step, so a run
// cut off between two calls picks up from what the photo really has (Vera W2), and Undo uses the same plan with the lists swapped (W6).

/** One tag as Flickr has it on a photo now: its id (for removeTag), spelling, Flickr's own clean name, who added it, and whether it's a machine tag. */
export interface LiveTag { id: string; raw: string; clean: string; author: string; machine: boolean }

export interface PerTagPlan {
  adds: string[]              // spellings in the target the photo doesn't have yet
  removes: LiveTag[]          // the owner's own tags the target doesn't have
  others: LiveTag[]           // tags someone else added that the target doesn't have: never removed (W1)
}

/** What's left to do for the photo's tags to match `target` (exact spellings). Only the owner's tags are ever removed. */
export function perTagPlan(tags: readonly LiveTag[], target: readonly string[], owner: string): PerTagPlan {
  const want = new Set(target)
  const have = new Set(tags.map(t => t.raw))
  const adds = [...new Set(target.filter(t => !have.has(t)))]
  const mine = (t: LiveTag): boolean => !!owner && t.author === owner
  return {
    adds,
    removes: tags.filter(t => mine(t) && !want.has(t.raw)),
    others: tags.filter(t => !mine(t) && !want.has(t.raw))
  }
}

/** True when the photo has every target spelling and none of the owner's tags outside it (other people's tags left aside). */
export const reached = (tags: readonly LiveTag[], target: readonly string[], owner: string): boolean => {
  const p = perTagPlan(tags, target, owner)
  return p.adds.length === 0 && p.removes.length === 0
}

/** Someone else added a tag on this photo, or it can't be told who did (machine tags too: setTags would put theirs back under the owner's name). */
export const hasOthersTags = (tags: readonly { author: string }[], owner: string): boolean => tags.some(t => t.author !== owner)   // a tag with no author counts as someone else's (Vera N5)

/** A tag id is only ever used on the photo it was read from: Flickr's full id is three numbers joined by dashes, the middle one the photo (flickr-quirks, Editing 9). */
export const idBelongsTo = (id: string, photoId: string): boolean => /^\d+-\d+-\d+$/.test(id) && id.split('-')[1] === photoId
