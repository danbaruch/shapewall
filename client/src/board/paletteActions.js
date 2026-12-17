import {
  Bot,
  Download,
  FileArchive,
  Flag,
  GitCompare,
  Keyboard,
  Map as MapIcon,
  Maximize,
  MessageSquarePlus,
  Upload,
  Waypoints,
} from 'lucide-react'

// The board's own actions in the command palette (Ctrl/Cmd+K), after pages,
// journeys and comments: what this person can do on this board right now.
export function boardPaletteActions({
  canComment,
  comparePair,
  commentMode,
  markPicked,
  setDraft,
  keepDraft,
  setCommentMode,
  showLinks,
  toggleLinks,
  canCompare,
  toggleCompare,
  wide,
  fitBoard,
  minimapOn,
  toggleMinimap,
  chatAvailable,
  reopenChat,
  canChecks,
  openChecks,
  openExportBundle = null,
  openImportBundle = null,
  openWhiteboardExport = null,
  openShortcuts = null,
}) {
  return [
    canComment
      ? {
          id: 'comment',
          label: commentMode ? 'Stop commenting' : 'Comment on a page',
          icon: MessageSquarePlus,
          keys: 'C',
          run: () => {
            markPicked()
            if (keepDraft()) return
            setDraft(null)
            setCommentMode((value) => !value)
          },
        }
      : null,
    { id: 'links', label: showLinks ? 'Hide links between pages' : 'Show links between pages', icon: Waypoints, run: toggleLinks },
    canCompare
      ? { id: 'compare', label: comparePair ? 'Leave compare mode' : 'Compare environments', icon: GitCompare, run: toggleCompare }
      : null,
    wide ? { id: 'fit', label: 'Fit the whole board', icon: Maximize, keys: 'Shift 1', run: fitBoard } : null,
    wide ? { id: 'minimap', label: minimapOn ? 'Hide the minimap' : 'Show the minimap', icon: MapIcon, run: toggleMinimap } : null,
    chatAvailable ? { id: 'agent', label: 'Chat with your agent', icon: Bot, run: reopenChat } : null,
    canChecks ? { id: 'checks', label: 'Open page checks', icon: Flag, run: () => openChecks() } : null,
    openExportBundle
      ? {
          id: 'bundle-export',
          label: 'Export board (.shapewall.zip)',
          icon: FileArchive,
          run: openExportBundle,
        }
      : null,
    openImportBundle
      ? {
          id: 'bundle-import',
          label: 'Import board (.shapewall.zip)',
          icon: Upload,
          run: openImportBundle,
        }
      : null,
    openWhiteboardExport
      ? {
          id: 'whiteboard-export',
          label: 'Export for whiteboard (Excalidraw, tldraw, Mermaid, PNGs)',
          icon: Download,
          run: openWhiteboardExport,
        }
      : null,
    openShortcuts ? { id: 'shortcuts', label: 'Keyboard shortcuts', icon: Keyboard, keys: '?', run: openShortcuts } : null,
  ].filter(Boolean)
}
