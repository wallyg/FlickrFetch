// Finding leftover tags (#390): Flickr's search can list a photo under a tag the photo no longer has. A delete notices the photo has no tag to
// delete; only the search can say whether Flickr still lists it. The search is passed in, so this is tested without Flickr.

import { cleanTag, searchMisses } from '../shared/tags'

export interface Pick { photoId: string; tags: string[] }   // the tags the search lists this photo under, as typed for the delete

/** Whether Flickr's search can be asked about a tag. Not one with a symbol, mark or accent (the search would miss it or name a different tag, 3.36), nor one
 *  with no letter or number (the question would name no tag, and every photo would answer). */
export const canSearchFor = (tag: string): boolean => !!cleanTag(tag) && !searchMisses(tag)

/** Of the photos found without the tags, the ones the search still lists under at least one of them, in the order given. */
export async function findLeftovers(tags: readonly string[], missing: readonly string[], search: (tag: string, wanted: ReadonlySet<string>) => Promise<ReadonlySet<string>>): Promise<Pick[]> {
  const wanted = new Set(missing)
  const found = new Map<string, string[]>()
  for (const tag of tags.filter(canSearchFor)) {
    for (const id of await search(tag, wanted)) {
      if (!wanted.has(id)) continue
      const list = found.get(id)
      if (list) list.push(tag); else found.set(id, [tag])
    }
  }
  return missing.flatMap(id => { const list = found.get(id); return list ? [{ photoId: id, tags: list }] : [] })
}
