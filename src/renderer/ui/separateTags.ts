import { useEffect, useState } from 'react'
import { flickrForm } from '../../shared/tags'

// Which tags get the Separate tag mark (#617, smoke test 3.38): only those whose twin is also one of your tags and whose Same words in two tags row is
// still open. Read once from the library list and shared by the Tags screen, the photo viewer and the tag menu; each screen asks again when it opens.

let names: Set<string> = new Set()
let variants: Set<string> = new Set()   // tags listed in Names you usually write another way (#691): their menu offers Fix in Health Check too
const listeners = new Set<() => void>()

/** Reads the list again, then redraws every screen that shows the mark. */
export function refreshSeparateTags(): void {
  void Promise.all([window.flickrAPI.getSeparateTags(), window.flickrAPI.getVariantTags().catch(() => [] as string[])]).then(([list, usual]) => {
    names = new Set(list)
    variants = new Set(usual)
    listeners.forEach(f => f())
  }).catch(() => undefined)
}

/** Whether this tag (as typed or as Flickr names it) gets the mark. */
export const isSeparateTag = (tag: string): boolean => names.size > 0 && names.has(flickrForm(tag))

/** Whether this tag is listed in Names you usually write another way (#691). */
export const isVariantTag = (tag: string): boolean => variants.size > 0 && variants.has(flickrForm(tag))

/** Redraws the caller when the list changes; pass refresh to read it again as the screen opens. */
export function useSeparateTags(refresh = false): void {
  const [, bump] = useState(0)
  useEffect(() => {
    const f = (): void => bump(n => n + 1)
    listeners.add(f)
    if (refresh) refreshSeparateTags()
    return () => { listeners.delete(f) }
  }, [refresh])
}
