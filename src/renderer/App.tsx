import { forgetOverview } from './components/LibraryOverview'
import { forgetLibraryUpdate } from './ui/libraryUpdate'
import FineReasonHost from './components/FineReasonHost'
import React, { useEffect, useState } from 'react'
import type { AuthState, FlickrUser } from '../shared/types'
import LoginPage from './pages/LoginPage'
import MainPage from './pages/MainPage'

export default function App(): React.JSX.Element {
  const [authState, setAuthState] = useState<AuthState>({
    status: 'loading',
    user: null,
    error: null
  })

  // Shown on the sign-in page when Flickr took the sign-in back (the app was removed on Flickr, or another sign-in replaced it)
  const [notice, setNotice] = useState('')
  const TAKEN_BACK = 'Flickr took back FlickrFetch\'s sign-in, so you are signed out. Sign in again to carry on.'
  const KEY_MISMATCH = 'This sign-in was made with a different Flickr key than the one FlickrFetch is using now, so you are signed out. Sign in again to carry on.'
  const KEY_SPLIT = 'FlickrFetch now uses its shared key for viewing, so sign in once more. Your own key is kept, for editing only.'
  const KEY_SPLIT_EDITING = 'FlickrFetch now uses its shared key for viewing, so sign in once more. Your own key and your sign-in for editing are kept for editing.'
  useEffect(() => window.flickrAPI.onSignInTakenBack(() => setNotice(TAKEN_BACK)), [])
  useEffect(() => window.flickrAPI.onSignInKeyMismatch(() => setNotice(KEY_MISMATCH)), [])

  // On mount: check if already authenticated (token on disk from a previous session)
  useEffect(() => {
    window.flickrAPI.getAuthState().then(({ user, takenBack, keyMismatch, keySplit, editKept }) => {
      if (takenBack) setNotice(TAKEN_BACK)
      if (keyMismatch) setNotice(KEY_MISMATCH)
      if (keySplit) setNotice(editKept ? KEY_SPLIT_EDITING : KEY_SPLIT)
      setAuthState({
        status: user ? 'authenticated' : 'unauthenticated',
        user,
        error: null
      })
    }).catch(() => setAuthState({ status: 'unauthenticated', user: null, error: null }))   // never stay on the loading screen
  }, [])

  const handleAuthSuccess = (user: FlickrUser): void => {
    setNotice('')
    setAuthState({ status: 'authenticated', user, error: null })
  }

  // Sign out, and with removeData everything this account keeps on this Mac (#538). The sign-in page says what happened.
  const handleSignOut = async (removeData = false): Promise<void> => {
    const result = await window.flickrAPI.signOut(removeData).catch(() => null)
    // If the sign-out call failed and the sign-in is still saved, stay put and say so (code review)
    if (!result && (await window.flickrAPI.getAuthState().catch(() => ({ user: null }))).user) {
      window.alert('Couldn\'t finish signing out. Quit FlickrFetch, open it again, and try Sign out again.')
      return
    }
    const r = result ?? { removed: false, failed: removeData ? ['your data'] : [] }
    forgetLibraryUpdate()
    forgetOverview()   // the Health Check front page remembers its last answer; the next account must not see it
    setNotice(!removeData ? '' : r.failed.length === 0
      ? 'You\'re signed out, and your FlickrFetch data was removed from this Mac. Your downloaded photos and videos are still in their folder.'
      : `You're signed out, but FlickrFetch couldn't remove ${r.failed.length < 2 ? r.failed.join('') : `${r.failed.slice(0, -1).join(', ')} and ${r.failed[r.failed.length - 1]}`}. To finish, quit FlickrFetch and open it again. Sign in, then click Sign out and remove my data in Settings › General.`)
    setAuthState({ status: 'unauthenticated', user: null, error: null })
  }

  if (authState.status === 'loading') {
    return (
      <div style={styles.centered}>
        <p style={styles.loadingText}>Loading…</p>
      </div>
    )
  }

  if (authState.status === 'authenticated' && authState.user) {
    return <><MainPage user={authState.user} onSignOut={handleSignOut} /><FineReasonHost /></>
  }

  return (
    <LoginPage onAuthSuccess={handleAuthSuccess} notice={notice} />
  )
}

const styles: Record<string, React.CSSProperties> = {
  centered: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100vh',
  },
  loadingText: {
    color: 'var(--ff-text-secondary)',
    fontSize: '16px'
  }
}
