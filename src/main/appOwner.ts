import { loadToken } from './auth'

// Some screens are for the person who makes FlickrFetch, not for everyone who uses it (#314). They are recognized by the Flickr account that is
// signed in. That account id is public on Flickr, so putting it here is no secret and gives nobody a way in: the screens only show numbers about
// this computer. The main process checks it, not just the screen, so a request from anyone else gets nothing.
export const APP_OWNER_NSID = '70323761@N00'

export function isAppOwner(): boolean {
  return loadToken()?.nsid === APP_OWNER_NSID
}
