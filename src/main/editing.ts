import { loadToken, loadEditToken, signInMatchesKey } from './auth'
import { hasEditingKey } from './credentials'
import { EDITING_AVAILABLE } from '../shared/features'
import type { EditingStatus, FlickrTokenData } from '../shared/types'

// Whether FlickrFetch may change anything on your Flickr account (#95). Off unless you turned it on: that takes a key of your own and a
// sign-in, made with that key, that asked Flickr for permission to edit (#318: viewing never uses either). Every call that writes to Flickr starts
// with requireEditing(), so editing cannot happen by accident from a screen that forgot to ask.

/** What Flickr says a sign-in may do, from the reply to flickr.auth.oauth.checkToken; null when the reply is not understood. 'delete' is more than we ask for, and is treated as 'write'. */
export function parsePerms(data: unknown): 'read' | 'write' | null {
  const perms = (data as { oauth?: { perms?: { _content?: unknown } } } | null)?.oauth?.perms?._content
  if (perms === 'read') return 'read'
  if (perms === 'write' || perms === 'delete') return 'write'
  return null
}

/** A sign-in that has permission to edit and was made with the key of your own that is saved now. */
const canWrite = (token: FlickrTokenData | null): token is FlickrTokenData => token?.perms === 'write' && signInMatchesKey(token, 'edit')

/** True when editing is offered and this sign-in can write with the saved key. */
export function canEdit(token: FlickrTokenData | null, available: boolean = EDITING_AVAILABLE): boolean {
  return available && canWrite(token)
}

/** The sign-in that allows changes, only while the same account is signed in for viewing (#538): never while nobody is signed in, and never
 *  for a different account. Sign out keeps it on this Mac (decided 15 Dec); Sign out and remove my data forgets it. */
export function editSignIn(): FlickrTokenData | null {
  const edit = loadEditToken()
  const read = loadToken()
  return edit && read && read.nsid === edit.nsid ? edit : null
}

export function editingStatus(available: boolean = EDITING_AVAILABLE): EditingStatus {
  const edit = editSignIn()
  return { on: canEdit(edit, available), hasOwnKey: hasEditingKey(), available, hasWriteSignIn: canWrite(edit) }
}

/** The sign-in to write with. Throws, in words for the person, when editing is off. */
export function requireEditing(available: boolean = EDITING_AVAILABLE): FlickrTokenData {
  if (!available) throw new Error("Editing isn't available yet.")
  const token = editSignIn()
  if (!token || !canEdit(token, available)) throw new Error('Editing is off. Turn it on in Settings › General › Flickr access first.')
  return token
}
