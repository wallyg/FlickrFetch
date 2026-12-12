import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import SaveWindowApp from './components/SaveWindowApp'
import ErrorBoundary from './ui/ErrorBoundary'
import HoverCardHost from './ui/HoverCardHost'
import '@fontsource/lato/400.css'
import '@fontsource/lato/700.css'
import '@fontsource/lato/400-italic.css'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary scope="app">
      {/* The same page serves the save window for video originals (#453), opened with #save-window */}
      {window.location.hash === '#save-window' ? <SaveWindowApp /> : <App />}
    </ErrorBoundary>
    <HoverCardHost />
  </React.StrictMode>
)
