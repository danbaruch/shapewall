import { useEffect } from 'react'
import { Dialog, Kbd } from '../components/ui'
import { isEditable } from './navigation'

// The board's keyboard shortcuts in one place (B-19). "?" (Shift+/) opens
// it when focus is not in a text field and nothing modal is open. Keep the
// list in step with the handlers it names: BoardTools.jsx (V, H, C),
// CanvasControls.jsx (zoom and Fit), navigation.js (Space, cards),
// hooks/useShortcuts.js (C, J, Esc), ThreadPopover.jsx (arrows on a thread),
// Board.jsx (Ctrl/Cmd+K, Esc), the app sidebar (Ctrl/Cmd+B).
const mac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '')

export function shortcutGroups({ journeys = false, canComment = true } = {}) {
  const mod = mac() ? '⌘' : 'Ctrl'
  return [
    {
      title: 'Tools',
      items: [
        [['V'], 'Select'],
        [['H'], 'Hand: drag to move around'],
        canComment ? [['C'], 'Comment mode on or off'] : null,
        [['Esc'], 'Back to Select, or close what is open'],
      ],
    },
    {
      title: 'Moving around',
      items: [
        [['Space', 'drag'], 'Pan the board'],
        [['+'], 'Zoom in'],
        [['-'], 'Zoom out'],
        [['Shift', '1'], 'Fit the whole board'],
        [['Shift', '0'], 'Zoom to 100%'],
        [['Tab'], 'Next page card'],
        [['Enter'], 'Open the focused card'],
        [['←', '→'], 'Step through a card’s pins and buttons'],
      ],
    },
    {
      title: 'Finding things',
      items: [
        [[mod, 'K'], 'Search pages, journeys, comments and actions'],
        journeys ? [['J'], 'Next journey (Shift+J: previous)'] : null,
        journeys ? [['←', '→'], 'Previous or next step of a journey'] : null,
        [['←', '→'], 'Previous or next thread, while one is open'],
        [[mod, 'B'], 'Show or hide the sidebar'],
        [['?'], 'This list'],
      ],
    },
  ].map((group) => ({ ...group, items: group.items.filter(Boolean) }))
}

// "?" opens the sheet: not while typing, and not over another dialog, menu or list.
export function useShortcutsKey(setOpen) {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== '?' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
      if (isEditable(event.target)) return
      if (document.querySelector('[role="dialog"]:not([data-sw-thread-popover]), [role="alertdialog"], [role="menu"], [role="listbox"]'))
        return
      event.preventDefault()
      setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])
}

export function ShortcutsSheet({ open, onClose, journeys, canComment }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" size="md">
      <div className="grid gap-5 sm:grid-cols-2" data-sw-shortcuts="true">
        {shortcutGroups({ journeys, canComment }).map((group) => (
          <section key={group.title} aria-label={group.title}>
            <h3 className="mb-1.5 text-xs font-semibold text-muted">{group.title}</h3>
            <dl className="space-y-1">
              {group.items.map(([keys, label]) => (
                <div key={`${keys.join('+')}|${label}`} className="flex items-center justify-between gap-3 text-sm">
                  <dt className="min-w-0 text-fg">{label}</dt>
                  <dd className="flex shrink-0 items-center gap-1">
                    {keys.map((key) => (
                      <Kbd key={key} className="h-5 min-w-5 text-xs">
                        {key}
                      </Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  )
}
