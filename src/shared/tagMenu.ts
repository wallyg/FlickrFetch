// What a tag's menu offers (#310), kept apart from the component so a test can read it.
export type TagMenuWhere = 'tags' | 'viewer' | 'health'

/** The lines of a tag's menu, in order. Pure, so a test can read what each screen offers. */
export function tagMenuLines(where: TagMenuWhere, count: number | undefined, hasPhoto: boolean, canEdit: boolean): string[] {
  const bare = where === 'health'
  const lines = bare ? ['In FlickrFetch', 'On Flickr', "In Flickr's organizer"] : ['Open in FlickrFetch', 'Open on Flickr', "Open in Flickr's organizer"]
  if (bare || !canEdit) return lines
  const all = count === undefined ? 'all photos' : `all ${count.toLocaleString('en-US')} photo${count === 1 ? '' : 's'}`
  lines.push(`Edit on ${all}…`)
  if (hasPhoto) lines.push('Edit on this photo…', 'Delete from this photo…')
  lines.push(`Delete from ${all}…`)
  return lines
}
