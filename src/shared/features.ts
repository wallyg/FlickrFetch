// Whether changing tags on Flickr can be turned on. Off for 3.16: the key, the sign-in and the tag boxes ship first, and write access waits for
// the tag editor (3.17), so nobody grants FlickrFetch permission to change their account before there is anything to do with it. Everything that
// writes goes through canEdit(), which is false while this is off, so the permission cannot be switched on from the app or any screen.
export const EDITING_AVAILABLE = false
