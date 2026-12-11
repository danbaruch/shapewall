import { useRef, useState } from 'react'
import { api } from '../../lib/api'

// "Capture now": the confirm dialog's state and the request. `env` captures
// one environment, `pages` only those pages; neither: the whole board.
// startCapture resolves to whether the capture started.
export function useCapture({ boardId, view, setBusy, setNotice, setPolling }) {
  const [captureConfirm, setCaptureConfirm] = useState(false)
  // One start at a time, whatever else the board's busy flag is doing.
  const starting = useRef(false)
  const startCapture = async (env = null, pages = null) => {
    if (starting.current) return false
    starting.current = true
    setBusy(true)
    try {
      const result = await api.post(`/api/boards/${encodeURIComponent(boardId)}/capture`, {
        ...(env ? { env } : {}),
        ...(pages ? { pages } : {}),
      })
      setNotice({ tone: 'info', text: result.message || 'Capture started.' })
      setPolling(true)
      view.refetch()
      return true
    } catch (error) {
      setNotice({ tone: 'bad', text: error.message || 'The capture did not start.' })
      return false
    } finally {
      starting.current = false
      setBusy(false)
      setCaptureConfirm(false)
    }
  }
  return { captureConfirm, setCaptureConfirm, startCapture }
}
