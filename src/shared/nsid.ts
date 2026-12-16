// The one check that a value is a Flickr account ID, like 12345678@N02 (#556: it was copied in five places).
export const NSID = /^[\w-]+@N\d+$/
export function isNsid(v: unknown): v is string { return typeof v === 'string' && v.length <= 40 && NSID.test(v) }

// A picture address from Flickr (a buddy icon or photo), never another site
export function isFlickrPicture(url: unknown): url is string {
  return typeof url === 'string' && url.length <= 500 && /^https:\/\/([\w-]+\.)*(staticflickr|flickr)\.com\//.test(url)
}
