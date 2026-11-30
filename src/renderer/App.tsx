import { forgetOverview } from './components/LibraryOverview'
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
  useEffect(() => window.flickrAPI.onSignInTakenBack(() => setNotice(TAKEN_BACK)), [])
  useEffect(() => window.flickrAPI.onSignInKeyMismatch(() => setNotice(KEY_MISMATCH)), [])

  // On mount: check if already authenticated (token on disk from a previous session)
  useEffect(() => {
    window.flickrAPI.getAuthState().then(({ user, takenBack, keyMismatch }) => {
      if (takenBack) setNotice(TAKEN_BACK)
      if (keyMismatch) setNotice(KEY_MISMATCH)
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

  const handleSignOut = (): void => {
    window.flickrAPI.signOut().then(() => {
      forgetOverview()   // the Health Check front page remembers its last answer; the next account must not see it
      setAuthState({ status: 'unauthenticated', user: null, error: null })
    })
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
