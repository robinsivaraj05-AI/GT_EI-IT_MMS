import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary'
import { installAuthFetch } from './utils/authFetch'

// The app script has loaded and runs — tell the boot guard in index.html
;(window as any).__mmsBooted?.()

// Attach the login token to every /api request (must run before the app renders)
installAuthFetch()

// Every report PDF download asks: with my e-signature / without signature
import('jspdf').then(m => import('./utils/reportSignature').then(r => r.installReportSignature(m.jsPDF || m.default))).catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
