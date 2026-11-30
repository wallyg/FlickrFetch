// Whether changing tags on Flickr can be turned on (#95). On from 3.17, when the tag editor arrived; before that it was off so nobody granted
// FlickrFetch permission to change their account while there was nothing to do with it. It stays here as the one switch that can turn editing
// off for every user in a release: everything that writes goes through canEdit(), which is false while this is off, so the permission cannot be
// switched on from the app or any screen. Even with this on, editing is off for each person until they turn it on in Settings.
export const EDITING_AVAILABLE = true
