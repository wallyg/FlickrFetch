import { loadToken } from './auth'
import { usingOwnKey } from './credentials'
import { EDITING_AVAILABLE } from '../shared/features'
import type { EditingStatus, FlickrTokenData } from '../shared/types'

// Whether FlickrFetch may change anything on your Flickr account (#95). Off unless you turned it on: that takes a key of your own and a
// sign-in that asked Flickr for permission to edit. Every call that writes to Flickr starts with requireEditing(), so editing cannot happen
// by accident from a screen that forgot to ask.

/** What Flickr says a sign-in may do, from the reply to flickr.auth.oauth.checkToken; null when the reply is not understood. 'delete' is more than we ask for, and is treated as 'write'. */
export function parsePerms(data: unknown): 'read' | 'write' | null {
  const perms = (data as { oauth?: { perms?: { _content?: unknown } } } | null)?.oauth?.perms?._content
  if (perms === 'read') return 'read'
  if (perms === 'write' || perms === 'delete') return 'write'
  return null
}

/** True when this sign-in has permission to edit and the key in use is your own. */
export function canEdit(token: FlickrTokenData | null, available: boolean = EDITING_AVAILABLE): boolean {
  return available && token?.perms === 'write' && usingOwnKey()
}

export function editingStatus(available: boolean = EDITING_AVAILABLE): EditingStatus {
  return { on: canEdit(loadToken(), available), hasOwnKey: usingOwnKey(), available, hasWriteSignIn: loadToken()?.perms === 'write' }
}

/** The sign-in to write with. Throws, in words for the person, when editing is off. */
export function requireEditing(available: boolean = EDITING_AVAILABLE): FlickrTokenData {
  if (!available) throw new Error("Editing isn't available yet.")
  const token = loadToken()
  if (!token || !canEdit(token, available)) throw new Error('Editing is off. Turn it on in Settings first.')
  return token
}
