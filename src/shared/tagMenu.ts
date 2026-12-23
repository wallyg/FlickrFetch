// What a tag's menu offers (#310), kept apart from the component so a test can read it.
import { editMinutes, timeWord } from './tagEdit'

export type TagMenuWhere = 'tags' | 'viewer' | 'health'

// Flickr took seconds on small tags; tags on thousands of photos still weren't done 45 minutes later (owner's edits, 21 Dec 2026), so no promise there
export const FLICKR_SLOW_OVER = 1000
// Flickr's page took tags on 5,360 to 16,742 photos off hundreds of photos and never put them back (owner's edits, December 2026), and across 57 changes on
// tags of 100 to 3,400 photos only 2 tags were lost. Off above this until Flickr says it's fixed (owner, 22 Dec 2026)
export const FLICKR_MAX_PHOTOS = 3000

export const EDIT_HERE = 'Edit in FlickrFetch…', EDIT_ON_FLICKR = 'Edit on Flickr…'

/** The lines of a tag's menu, in order. Pure, so a test can read what each screen offers. */
export function tagMenuLines(where: TagMenuWhere, count: number | undefined, hasPhoto: boolean, canEdit: boolean): string[] {
  const bare = where === 'health'
  const lines = bare ? ['In FlickrFetch', 'On Flickr', "In Flickr's organizer"] : ['Open in FlickrFetch', 'Open on Flickr', "Open in Flickr's organizer"]
  if (bare || !canEdit) return lines
  // The two ways to edit the whole tag, side by side on every tag (owner, 3.40 UAT): each has a line under it (editLines). With one photo, "all" and "this
  // photo" are the same, so only the pair and Remove show
  const all = count === undefined ? 'every photo that has it' : count === 1 ? 'its 1 photo' : `all ${count.toLocaleString('en-US')} photos`
  const onlyOne = count === 1 && hasPhoto
  lines.push(EDIT_HERE, EDIT_ON_FLICKR)
  // Delete means every photo, Remove means some: one photo is Remove (Paige, 3.39)
  if (hasPhoto && !onlyOne) lines.push('Edit this tag on this photo only…')
  if (hasPhoto) lines.push('Remove this tag from this photo…')
  if (!onlyOne) lines.push(`Delete this tag from ${all}…`)
  return lines
}

/** The gray line under each of the two: how many photos, how long, and whether it can be undone (Clara M1, M3). */
export function editLines(count: number | undefined, hasPhoto: boolean, editingOn: boolean, noUndo = false): { here: string; flickr: string } {
  const many = count === undefined ? 'Every photo with this tag' : `All ${count.toLocaleString('en-US')} photos`
  const setup = editingOn ? '' : ' Editing is off, so this turns it on first.'
  const undo = noUndo ? 'You won’t be able to undo it.' : 'You can undo it.'
  if (count === 1 && hasPhoto) return { here: `Only this photo has this tag. ${undo}${setup}`, flickr: 'Changes every photo with this tag. Right now that’s only this one. You can’t undo it.' }
  const time = count === undefined ? '' : `about ${timeWord(editMinutes(count))}`
  return {
    here: hasPhoto ? `${many}, not just this one.${time && ` A${time.slice(1)}.`} ${undo}${setup}` : `${count === 1 ? 'Its 1 photo' : many}${time && `, ${time}`}. ${undo}${setup}`,
    flickr: `${count === 1 ? 'Its 1 photo' : many}${hasPhoto ? ', not just this one' : ''}. ${count === undefined ? '' : count > FLICKR_SLOW_OVER ? 'Flickr may need a while. ' : 'Usually takes seconds. '}You can’t undo it.`
  }
}
