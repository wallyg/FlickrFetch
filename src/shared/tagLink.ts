// Where "On Flickr" sends you for one of your tags. Flickr's tag page (flickr.com/photos/<you>/tags/<tag>) works for plain tags, but says
// "no matches" for a tag with an accented or other non-English letter ("…nationaleetrégionale", UAT 3.27, 9 Dec), while Flickr's search of
// your own photos finds them. So such a tag goes to that search instead, for the tag only (tags=, checked on Flickr 9 Dec: the 57 photos),
// not every word in titles and descriptions. `cleanTag` is Flickr's lowercase, no-spaces form of the tag.
const part = (v: string): string => encodeURIComponent(v).replace(/%40/g, '@')   // an account id is like 12345678@N01: the @ stays

/** A Flickr search of one account's photos for one tag. Works where the tag page doesn't: accents, and garbled symbols ("ãledefrance", 15 found). */
export function tagSearchUrl(nsid: string, tag: string): string {
  return nsid ? `https://www.flickr.com/search/?user_id=${encodeURIComponent(nsid)}&tags=${encodeURIComponent(tag)}&view_all=1` : ''
}

export function tagPageUrl(nsid: string, cleanTag: string): string {
  if (!nsid) return ''
  if (/[^\x00-\x7F]/.test(cleanTag)) return tagSearchUrl(nsid, cleanTag)
  return `https://www.flickr.com/photos/${part(nsid)}/tags/${encodeURIComponent(cleanTag)}`
}
