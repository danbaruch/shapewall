// The app rail on the board (desktop): at the top the workspace switcher
// (BoardSwitcher.jsx: the workspace and project you are in, and the menu to
// go elsewhere), then search, the pages and journeys, and you at the bottom
// (account, appearance). See components/app-rail.jsx.

import { useEffect } from 'react'
import { Files, Route, Search, Share2 } from 'lucide-react'
import { PALETTE_KEY, PaletteTrigger } from './PageFinder'
import { AppRail, rememberLastBoard } from '../components/app-rail'
import { BoardProfile } from './BoardProfile'
import { BoardSwitcher, switcherKind } from './BoardSwitcher'
import { JourneysList } from './JourneysList'
import { PagesTree } from './PagesTree'
import { SidebarNav } from './SidebarNav'

// The rail's rows: no "Board" row (the switcher says where you are, the page
// tree is the board), no Workspace or Account rows (the switcher and the
// profile menu hold them). Sharing, where this board can be shared.
export function boardRailItems({ info, setShareOpen }) {
  const items = []
  if (info?.shareEnabled) items.push({ id: 'share', label: 'Share with your team', icon: Share2, onSelect: () => setShareOpen(true) })
  return items
}

export function BoardRail({
  info,
  localName,
  onOpenBuzz,
  demo,
  localSettingsAvailable,
  settingsAvailable,
  openSettings,
  setShareOpen,
  expanded,
  onToggle,
  pages,
  // The board's search (the command palette): a field at the top of the
  // expanded sidebar, an icon in the collapsed rail.
  openPalette = null,
  // Drawing mode: the collapsed rail's flyouts stay shut (AppRail).
  quiet = false,
}) {
  // So the console's rail can bring you back here: only your own boards
  // (not a share link, a guest's or a public one), and only the board in the
  // address, never anything else in it.
  const own = Boolean(info) && !info.guest && !info.public && !info.share
  const boardParam = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('board')
  useEffect(() => {
    if (!own) return
    rememberLastBoard(window.location.pathname + (boardParam ? '?board=' + encodeURIComponent(boardParam) : ''))
  }, [own, boardParam])
  const places = boardRailItems({ info, setShareOpen })
  // Collapsed: search is the rail's first icon (expanded, it is the field
  // above the page list, so it is not also a row of the menu).
  const items =
    openPalette && !expanded
      ? [
          {
            id: 'search',
            label: `Search (${PALETTE_KEY})`,
            icon: Search,
            onSelect: openPalette,
            'aria-haspopup': 'dialog',
            'data-sw-page-jump': 'true',
            'data-sw-palette-trigger': 'true',
          },
          ...places,
        ]
      : places
  // Collapsed, the pages and the journeys are an icon each: hover one (or
  // click, tap or press Enter) for its list in a flyout beside the rail. A
  // choice there closes the flyout; only the panel button and Ctrl+B expand
  // the sidebar. The Journeys icon has a dot while a journey is open.
  const journeysShown = Boolean(pages) && (pages.journeys?.length > 0 || pages.canEditJourneys)
  const pick = (close, fn) => (id) => {
    close()
    fn?.(id)
  }
  const sections =
    !expanded && pages
      ? [
          {
            id: 'pages',
            label: 'Pages',
            icon: Files,
            flyout: ({ close }) => (
              <PagesTree groups={pages.groups} comments={pages.comments} activePage={pages.activePage} onPage={pick(close, pages.onPage)} />
            ),
          },
          ...(journeysShown
            ? [
                {
                  id: 'journeys',
                  label: 'Journeys',
                  icon: Route,
                  dot: Boolean(pages.journeyId),
                  'data-sw-rail-journeys': pages.journeyId || 'none',
                  flyout: ({ close }) => (
                    <JourneysList
                      journeys={pages.journeys}
                      journeyId={pages.journeyId}
                      onJourney={pick(close, pages.onJourney)}
                      canEditJourneys={pages.canEditJourneys}
                      onNewJourney={pages.onNewJourney ? () => pick(close, pages.onNewJourney)() : null}
                    />
                  ),
                },
              ]
            : []),
        ]
      : []
  const logo = <img src="./favicon.svg" alt="" className="h-7 w-7" />
  return (
    <AppRail
      expanded={expanded}
      onToggle={onToggle}
      home="./"
      homeLabel="Shapewall"
      title={info?.project?.name || info?.title}
      logo={logo}
      switcher={
        switcherKind(info, localSettingsAvailable)
          ? (wide) => (
              <BoardSwitcher variant={wide ? 'rail' : 'icon'} info={info} localSettingsAvailable={localSettingsAvailable} logo={logo} />
            )
          : null
      }
      items={items}
      sections={sections}
      flyoutsDisabled={quiet}
      profile={(wide) => (
        <BoardProfile
          info={info}
          localName={localName}
          onOpenBuzz={onOpenBuzz}
          demo={demo}
          localSettingsAvailable={localSettingsAvailable}
          settingsAvailable={settingsAvailable}
          openSettings={openSettings}
          setShareOpen={setShareOpen}
          side="right"
          align="end"
          showName={wide}
          triggerClassName={wide ? 'w-full justify-start' : 'w-10 min-w-10 px-0'}
        />
      )}
    >
      {openPalette && expanded ? (
        <div className="pb-2">
          <PaletteTrigger onOpen={openPalette} />
        </div>
      ) : null}
      {pages ? <SidebarNav {...pages} /> : null}
    </AppRail>
  )
}
