import { createContext } from 'react'

// The board's recapture state for the sidebar's page tree (PagesTree.jsx):
// selection mode and its ticks, and each page's state while a job runs
// (hooks/useRecapture.js). Null where the board offers no recapture.
export const RecaptureContext = createContext(null)
