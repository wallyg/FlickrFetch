// What a tag's menu offers (#310), kept apart from the component so a test can read it.
export type TagMenuWhere = 'tags' | 'viewer' | 'health'

/** The lines of a tag's menu, in order. Pure, so a test can read what each screen offers. */
export function tagMenuLines(where: TagMenuWhere, count: number | undefined, hasPhoto: boolean, canEdit: boolean): string[] {
  const bare = where === 'health'
  const lines = bare ? ['In FlickrFetch', 'On Flickr', "In Flickr's organizer"] : ['Open in FlickrFetch', 'Open on Flickr', "Open in Flickr's organizer"]
  if (bare || !canEdit) return lines
  // Says what is edited and where: "all photos" sounded like the whole library (Paige, 3.32). With one photo, "all" and "this photo" are the same, so only one pair shows
  const all = count === undefined ? 'every photo that has it' : count === 1 ? 'its 1 photo' : `all ${count.toLocaleString('en-US')} photos`
  const onlyOne = count === 1 && hasPhoto
  if (!onlyOne) lines.push(`Edit this tag on ${all}…`)
  // Delete means every photo, Remove means some: one photo is Remove (Paige, 3.39)
  if (hasPhoto) lines.push('Edit this tag on this photo only…', 'Remove this tag from this photo…')
  if (!onlyOne) lines.push(`Delete this tag from ${all}…`)
  return lines
}
