import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, Check, Download } from 'lucide-react'
import { Badge, Container, Eyebrow, GetStarted, LiveDemo, Shot } from '../components/ui.jsx'
import {
  BeforeAfter,
  CapabilitiesIllustration,
  CaptureIllustration,
  FollowIllustration,
  GithubIllustration,
  JourneyIllustration,
  MapIllustration,
  NotifyIllustration,
  PhonePair,
  SetupIllustration,
  TriggersIllustration,
} from '../components/illustrations.jsx'
import { AgentTerminal } from '../components/terminal.jsx'
import { FinalCta } from './Home.jsx'
import liveComment960 from '../assets/shots/live-comment-960.webp'
import liveComment1440 from '../assets/shots/live-comment-1440.webp'
import liveComment2048 from '../assets/shots/live-comment-2048.webp'
import compareComment960 from '../assets/shots/compare-comment-960.webp'
import compareComment1440 from '../assets/shots/compare-comment-1440.webp'
import variant960 from '../assets/shots/variant-960.webp'
import variant1440 from '../assets/shots/variant-1440.webp'
import phoneComment from '../assets/shots/phone-comment.webp'
import { hashId } from '../links.js'
import { Clip, ClipTabs } from '../components/video.jsx'

// The workspace of the public demo (client/src/demo/fixtures.js WORKSPACE_ID), in its console.
const DEMO_CONSOLE = '/demo/console.html#/w/ws_4c756d000000000000000001'

// Each feature keeps its public fragment even when another preview is selected.
const GROUPS = [
  { id: 'explore', label: 'Explore', title: 'Map the app', items: ['wall', 'capture', 'journeys', 'phone'] },
  { id: 'direct', label: 'Tasks', title: 'Show what needs to change', items: ['comments', 'links', 'threads'] },
  { id: 'automate', label: 'Agents', title: 'Work with your agent', items: ['agent', 'setup', 'capabilities'], dark: true },
  { id: 'review', label: 'Review', title: 'Review the result', items: ['before-after', 'compare', 'variants', 'checks'] },
  { id: 'collaborate', label: 'Teams', title: 'Work together', items: ['teams', 'github', 'notifications'] },
]

const SECTIONS = [
  {
    id: 'capture',
    nav: 'Capture',
    title: 'Every screen, at desktop, tablet and phone width',
    text: 'Capture screenshots and HTML at the widths you choose. Open menus or sign in before capturing a page.',
    points: [
      'Desktop, tablet and phone viewports with real mobile emulation; a screen can skip the ones it does not need',
      'shapewall sitemap fills the screen list from a sitemap.xml, grouped by path',
      'Signed-in screens through a storage state file or a login script',
      'A failed run keeps the previous captures; runs never overlap',
    ],
    art: <CaptureIllustration />,
  },
  {
    id: 'wall',
    clip: {
      id: 'clip-wall',
      label: 'The wall zooming from every screen of a demo app in to its pricing screen at three widths, and back out',
    },
    nav: 'The wall',
    title: 'The whole app on one wall',
    text: 'Zoom out to spot gaps across the app. Zoom in to read the text on one screen.',
    points: [
      'Moves like a design tool: the wheel or a trackpad pans, a pinch or Ctrl/Cmd+wheel zooms at the cursor, Space+drag pans from anywhere',
      'Thumbnails far out, full images and live HTML up close',
      'Per-screen notes such as "signed-out state"',
      'A minimap and URL state, so a link opens the same view',
    ],
    art: <MapIllustration />,
  },
  {
    id: 'journeys',
    clip: { id: 'clip-journeys', label: 'The Sign up journey stepping from Home to Pricing, Sign up and the Dashboard' },
    nav: 'Journeys',
    title: 'Journeys: the flows between screens',
    text: 'Follow the links between pages, name a path and walk through it one screen at a time.',
    points: [
      'Arrows from real links, not guesses',
      'Named journeys in the config or made on the wall',
      'Step through with the keyboard or the arrow buttons',
      'Export any journey or the whole wall to Excalidraw, tldraw, Mermaid, or grouped PNGs (plus the whiteboard_manifest MCP tool for FigJam and Miro)',
    ],
    art: <JourneyIllustration />,
  },
  {
    id: 'comments',
    clips: [
      { id: 'clip-pin', tab: 'Pin a comment', label: 'A comment pinned to the Try Plus free button and posted' },
      { id: 'clip-say', tab: 'Say it or draw it', label: 'A dictated comment with a box drawn round the button, then posted' },
    ],
    nav: 'Comments',
    title: 'Comments are instructions, pinned to the element',
    text: 'Click a button, then type, dictate or draw your request. The pin follows that element when the page changes.',
    points: [
      'One comment box with everything inside it: attach images, draw boxes, arrows and pen strokes on the page, dictate, and Post',
      'Dictation uses your browser\u2019s own speech service to turn speech into text; Shapewall never receives the audio',
      'Resolve, reopen, search and filter by state',
      '@mention people, or @agent to hand it to your coding agent',
      'Replies from the agent on what it changed',
      'Works in screenshot mode too, by position',
    ],
    art: (
      <Shot
        src={liveComment1440}
        srcSet={`${liveComment960} 960w, ${liveComment1440} 1440w`}
        sizes="(min-width: 1024px) 560px, 100vw"
        width="1440"
        height="900"
        alt="A new instruction on the Growth plan's Start free trial button on live HTML, its box holding image and drawing tools, a microphone and Post"
      />
    ),
  },
  {
    id: 'agent',
    clip: { id: 'clip-agent', label: 'Fix with agent: the agent plans, asks before it acts, changes one file and resolves the comment' },
    nav: 'Workflow',
    title: 'An agent loop that works with the tools you already use',
    text: 'Use Claude Code, Codex or your preferred agent. Each task includes the page, screen size, selector and screenshot.',
    points: [
      'Vendor neutral: anything that runs a command or speaks MCP',
      'Comment text reaches the agent as data, never as a command line',
      'Agent status on each pin: queued, working, done, needs a human',
      'Optional: the agent works on a branch, or fixes several comments in one batch',
      'A hardening guide for connecting an agent to a shared board',
    ],
    links: [{ to: '/docs/agent-security', label: 'Read the security guide' }],
  },
  {
    id: 'capabilities',
    nav: 'Permissions',
    title: 'Your agent tests its own work, inside limits you set',
    text: 'Let your agent run project commands and check its work in a browser. Commands requested by others wait for your approval.',
    points: [
      'Named commands from shapewall.config.json: test, build, dev and lint, each run without a shell',
      'Commands in a bubblewrap sandbox on Linux: the fix copy only, no home folder, package registries only',
      'Commands run in a copy, never your checkout: a local board gets them with Work on a branch; on macOS, editing sessions get none in this release',
      'Approvals are asked again when the agent changes a manifest, a lockfile or a test the command reads',
      'The machine that runs the agent sets the ceiling; a project\u2019s setting can only lower it',
      'A connected agent on a team server starts read and answer only; each line is switched on on its own machine',
      'The console, shapewall agent status and the agent itself list the same lines',
    ],
    links: [{ to: '/docs/agent-security#capability-tiers', label: 'What an agent can do' }],
    art: <CapabilitiesIllustration />,
  },
  {
    id: 'setup',
    nav: 'Setup',
    title: 'Your agent finds the board on its own',
    text: 'Register the MCP server with your agent or use the project instructions that Shapewall adds during setup.',
    points: [
      'A marked section in AGENTS.md (and a one-line CLAUDE.md that imports it); a file you already have is never edited unless you ask',
      'shapewall agent setup shows the change, asks first, backs up each file and undoes cleanly with --remove',
      'The Claude Code and Codex plugin (experimental): the MCP server plus skills to take the next comment, open the board and show status',
      'Connected agents follow your project\u2019s instruction files, and Claude Code\u2019s auto memory stays off for them',
    ],
    links: [
      { to: '/docs/agents#your-agent-finds-the-board', label: 'How your agent finds the board' },
      { to: '/docs/plugins', label: 'The plugin' },
    ],
    art: <SetupIllustration />,
  },
  {
    id: 'links',
    nav: 'Follow',
    title: 'Links to the exact view, and follow your agent',
    text: 'Jump straight to a comment, viewport or comparison. Follow your agent as it moves between screens.',
    points: [
      'shapewall open --page pricing, --comment 12, --viewport phone or --compare, on a local or a hosted board',
      'The MCP board_link tool gives the agent the same links, and every comment and page it reads carries one',
      'compare_captures shows the agent its own before and after, with a pixel diff',
      'Moving the canvas or opening another comment stops following; other changed screens wait in a quiet menu',
    ],
    links: [
      { to: '/docs/agents#links-to-the-board', label: 'Links to the board' },
      { to: '/docs/agents#follow-an-agent', label: 'Follow an agent' },
    ],
    art: <FollowIllustration />,
  },
  {
    id: 'threads',
    nav: 'Threads',
    title: 'Shared threads: the agent answers when asked',
    text: 'Discuss a change with your team first. Mention your agent or choose Send to agent when you want it to start.',
    points: [
      '@agent, the agent\u2019s own handle, Send to agent or Fix with starts a turn; every other message stays with the people',
      'The person who connected the agent can let one thread answer every message, and the agent\u2019s machine can refuse that',
      'Text an agent wrote never starts an agent turn, so agents cannot set each other off',
      'A private chat, and a local board only you use, still answer every message',
    ],
    links: [{ to: '/docs/agents#when-an-agent-answers', label: 'When an agent answers' }],
    art: <TriggersIllustration />,
  },
  {
    id: 'before-after',
    nav: 'Changes',
    title: 'Before and after, in place',
    text: 'Open a resolved request to compare the original screen with the revision. Try the pricing change here.',
    points: [
      'Page history: every kept capture beside the current one, with a pixel diff of what changed in red',
      'Fixed in: a link to the pull request or commit',
      'On every pull request: one comment with the screens that changed, before, after and diff',
      'Reopen it with a note and the agent picks it up again',
    ],
    art: <BeforeAfter />,
  },
  {
    id: 'checks',
    clip: { id: 'clip-checks', label: 'The Checks panel, then a before and after Lighthouse comparison' },
    nav: 'Checks',
    title: 'See what needs attention, then verify the fix',
    text: 'Compare saved Lighthouse reports and check accessibility, search previews and reliability before shipping.',
    points: [
      'Lab measurements for page loads and for scripted interaction flows',
      'Before and after reports under matching measurement conditions',
      'Reports stay private until you share them',
      'Findings become editable comment drafts; you decide what reaches an agent',
    ],
    links: [{ to: '/docs/page-checks', label: 'Read about page checks' }],
    art: (
      <div className="space-y-4 rounded-2xl border border-line bg-card p-6 text-ink shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <strong>Page checks</strong>
          <Badge>Example</Badge>
        </div>
        <p className="text-sm text-slate">Pricing · phone · separate lab samples</p>
        <div className="grid grid-cols-3 gap-3 text-sm">
          <span>Metric</span>
          <span>Before</span>
          <span>After</span>
          <strong>LCP</strong>
          <span>3.8 s</span>
          <strong className="text-wall">2.1 s</strong>
          <strong>TBT</strong>
          <span>430 ms</span>
          <strong className="text-wall">120 ms</strong>
        </div>
        <p className="border-t border-line pt-3 text-sm text-slate">Recorded budget: LCP under 2.5 seconds</p>
        <p className="text-xs text-faint">Example values.</p>
      </div>
    ),
  },
  {
    id: 'compare',
    clip: { id: 'clip-compare', label: 'Pricing on staging beside production, the diff overlay, and a comment left on production' },
    nav: 'Staging',
    title: 'Staging beside production',
    text: 'Compare the same page across environments. Pins stay with the version you marked.',
    points: [
      'Environments share one page list',
      'Changed pixels in red, and a filter for changed pages only',
      'A comment\u2019s thread says where it was left, such as \u201cLeft on Production\u201d',
    ],
    links: [{ to: '/docs/compare#comments-while-comparing', label: 'Commenting while comparing' }],
    art: (
      <Shot
        src={compareComment1440}
        srcSet={`${compareComment960} 960w, ${compareComment1440} 1440w`}
        sizes="(min-width: 1024px) 560px, 100vw"
        width="1440"
        height="900"
        alt="Compare mode: Pricing on staging beside production, changed pixels in red, and a comment thread marked Left on Production"
      />
    ),
  },
  {
    id: 'variants',
    nav: 'Variants',
    title: 'Variants: try a direction beside the screen',
    text: 'Preview a branch beside the original screen and leave instructions on the version you prefer.',
    points: [
      'shapewall variant add home --url ... --title "Calmer hero"',
      'Joined to its screen by a dashed line on the wall',
      'Remove it when the decision is made',
    ],
    art: (
      <Shot
        src={variant1440}
        srcSet={`${variant960} 960w, ${variant1440} 1440w`}
        sizes="(min-width: 1024px) 560px, 100vw"
        width="1440"
        height="900"
        alt="A pricing page with its redesigned variant beside it on the wall"
      />
    ),
  },
  {
    id: 'github',
    nav: 'GitHub',
    title: 'Comments, GitHub issues and pull requests, linked',
    text: 'Turn a pin into a GitHub issue. Link a pull request to the comment and merging it resolves the request.',
    points: [
      'From the board, shapewall github issue, the API or MCP',
      'PRs linked by hand, by shapewall github sync, or by a signed webhook',
      'The token is read from the environment only, never stored',
    ],
    art: <GithubIllustration />,
  },
  {
    id: 'notifications',
    nav: 'Notifications',
    title: 'Tell the right people, where they already are',
    text: 'Choose where mentions, approvals and completed tasks arrive, from Slack to email or a signed webhook.',
    points: [
      'Workspace-wide channels, per-project overrides, and personal destinations that fire in parallel',
      'Per-person routing: @robin pings Robin directly on Slack, Discord, Buzz, Telegram, or email',
      'On-board @me mention badge and quick filter for threads waiting on you',
      'Sent in the background with retries; test any channel from the console or shapewall notify test',
    ],
    links: [{ to: '/docs/notifications', label: 'Notifications guide' }],
    art: <NotifyIllustration />,
  },
  {
    id: 'teams',
    clips: [
      { id: 'clip-team', tab: 'Invite and roles', label: 'Inviting a person and changing a member\u2019s role' },
      { id: 'clip-multi', tab: 'Multiplayer', label: 'Three people\u2019s named cursors on one board, and a pin arriving live' },
      { id: 'clip-log', tab: 'Activity and usage', label: 'The Activity log and the Usage chart of agent turns' },
      { id: 'clip-share', tab: 'Share links', label: 'Creating a share link and copying it' },
    ],
    nav: 'Invites',
    badge: 'Beta',
    title: 'Start alone, invite when ready',
    text: 'Invite teammates over your private network or run a shared server with passkeys, roles and expiring links.',
    points: [
      'One command from solo to a few people: the same data, you stay the owner, and shapewall serve --team off takes it back',
      'Four workspace roles (owner, admin, member, viewer), checked on every request',
      'Expiring invites, and read-only or guest-comment share links with an optional passcode',
      'Agent usage from the numbers each agent reported, never estimated',
      'People\u2019s activity and an access review',
    ],
    // The demo's console, with made-up numbers (client/src/demo/usage).
    links: [
      { href: `${DEMO_CONSOLE}/usage`, label: 'See Usage in the live demo' },
      { href: `${DEMO_CONSOLE}/activity`, label: 'See Activity in the live demo' },
    ],
    art: <RolesIllustration />,
  },
  {
    id: 'phone',
    clip: { id: 'clip-phone', label: 'The board on a phone: a tap on the headline, a comment in the sheet, Post' },
    nav: 'Phone',
    title: 'The wall in your pocket',
    text: 'Open the board on your phone, tap an element and send a request. Install it on your home screen over HTTPS.',
    points: [
      'Installs as an app over HTTPS',
      'Pinch to zoom, tap to pin an instruction, dictate with the microphone',
      'Staging beside production, on the phone too',
      'Same wall, same pins, same agent threads',
    ],
    art: (
      <div className="wall-dots flex items-center justify-center gap-4 rounded-2xl p-6">
        <div className="w-44 overflow-hidden rounded-[22px] border-4 border-device shadow-xl sm:w-52">
          <img
            src={phoneComment}
            alt="The Shapewall board on a phone comparing staging with production, a comment on the Production headline open in a sheet"
            width="640"
            height="1385"
            loading="lazy"
            className="block h-auto w-full"
          />
        </div>
        <div className="hidden sm:block">
          <PhonePair />
        </div>
      </div>
    ),
  },
]

const CLIP_SIZES = '(min-width: 1280px) 560px, (min-width: 1024px) 45vw, 100vw'

const ROLES = [
  ['Robin', 'Owner', 'Everything, including deleting the workspace'],
  ['Jo', 'Admin', 'Invites, share links, tokens, audit log'],
  ['Mei', 'Member', 'Comments, replies, resolves, chats with the agent'],
  ['Alex', 'Viewer', 'Reads the board'],
  ['Taylor', 'Guest', 'One project, through a share link'],
]

function RolesIllustration() {
  return (
    <div className="wall-dots rounded-2xl p-6">
      <ul className="mx-auto max-w-md divide-y divide-line overflow-hidden rounded-xl border border-line bg-card shadow-lg">
        {ROLES.map(([name, role, can]) => (
          <li key={name} className="flex items-center gap-3 px-4 py-3">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-wall/10 text-[13px] font-semibold text-wall-deep"
              aria-hidden="true"
            >
              {name[0]}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-semibold text-ink">
                {name} <span className="font-normal text-slate">· {role}</span>
              </span>
              <span className="block truncate text-[13px] text-slate">{can}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-center text-[13px] text-slate">The people in the live demo, all fictional.</p>
    </div>
  )
}

// The page's hero: the promise on the left, one still of the thing it describes on the right (a comment being left on
// the exact button, the "change this" half of the headline). Stacks on phones: text, buttons, then the screenshot. The
// screenshot is the largest paint, so it loads eagerly; it only moves with the home hero's entrance.
function FeaturesHero() {
  return (
    <section className="relative overflow-hidden border-b border-line">
      <div
        className="wall-dots absolute inset-x-0 top-0 h-[560px] [mask-image:linear-gradient(to_bottom,black_40%,transparent)]"
        aria-hidden="true"
      />
      <Container className="relative grid items-center gap-8 pt-9 pb-10 sm:pt-20 sm:pb-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] lg:gap-14 lg:pt-14 lg:pb-14">
        <div className="max-w-2xl">
          <Eyebrow>Features</Eyebrow>
          <h1 className="mt-4 text-[34px] leading-[1.06] font-extrabold tracking-[-0.035em] text-balance text-ink min-[380px]:text-[36px] sm:text-[52px] lg:text-[42px] xl:text-[52px]">
            Every screen, every flow, <span className="text-wall">every change your agents make</span>
          </h1>
          <p className="mt-6 text-[17px] leading-7 text-pretty text-slate sm:text-[19px] sm:leading-8">
            Start with a running app. Pick a screen, pin a task for your agent and review the change on the same board.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <GetStarted where="features-hero" />
            <LiveDemo where="features-hero" label="Try the live demo" />
          </div>
        </div>
        <Shot
          src={liveComment1440}
          srcSet={`${liveComment960} 960w, ${liveComment1440} 1440w, ${liveComment2048} 2048w`}
          sizes="(min-width: 1400px) 660px, (min-width: 1024px) 46vw, 100vw"
          width="1440"
          height="900"
          eager
          className="hero-rise"
          alt="The Shapewall wall on a pricing screen: a new instruction pinned to the Growth plan's Start free trial button asks for the free-trial terms under it"
        />
      </Container>
    </section>
  )
}

// The group in the band across the middle of the screen, for the nav's "you are here". Null above the first one.
function useCurrentSection() {
  const [current, setCurrent] = useState(null)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    const seen = new Map()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting)
        setCurrent(GROUPS.find((section) => seen.get(section.id))?.id ?? null)
      },
      { rootMargin: '-45% 0px -50% 0px' },
    )
    for (const section of GROUPS) {
      const node = document.getElementById(section.id)
      if (node) observer.observe(node)
    }
    return () => observer.disconnect()
  }, [])
  return current
}

function FeaturePanel({ section, dark, active, reverse }) {
  return (
    <div hidden={!active} data-preview={section.id}>
      <div
        className={`preview-rise grid items-center gap-6 lg:gap-14 ${reverse ? 'lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]'}`}
      >
        <div className={reverse ? 'min-w-0 lg:order-2' : 'min-w-0'}>
          {section.badge && <Badge tone={dark ? 'dark' : 'amber'}>{section.badge}</Badge>}
          <h3 className="mt-2 text-xl font-bold tracking-tight sm:text-2xl">{section.title}</h3>
          <p className={`mt-3 leading-7 ${dark ? 'text-zinc-300' : 'text-slate'}`}>{section.text}</p>
          <details key={String(active)} className="mt-4 text-sm">
            <summary className="cursor-pointer font-semibold">
              {section.id === 'agent' ? 'See what the agent receives' : 'More details'}
            </summary>
            <ul className="mt-3 space-y-2">
              {section.points.map((point) => (
                <li key={point} className="flex gap-2">
                  <Check aria-hidden="true" className="mt-1 size-4 shrink-0" />
                  <span className="min-w-0 break-words">{point}</span>
                </li>
              ))}
            </ul>
            {section.id === 'agent' && (
              <div className="mt-5">
                <AgentTerminal />
              </div>
            )}
          </details>
          {section.links ? (
            <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[15px] font-semibold">
              {section.links.map((link) => {
                const className = `inline-flex items-center gap-1.5 ${dark ? 'text-wall-bright hover:text-white' : 'text-wall hover:text-wall-deep'}`
                const Icon = link.download ? Download : ArrowRight
                const body = (
                  <>
                    {link.label}
                    <Icon className="size-4" aria-hidden="true" />
                  </>
                )
                return link.to ? (
                  <Link key={link.label} to={link.to} className={className}>
                    {body}
                  </Link>
                ) : (
                  <a key={link.label} href={link.href} download={link.download || undefined} className={className}>
                    {body}
                  </a>
                )
              })}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          {section.clips ? (
            <ClipTabs clips={section.clips} dark={dark} sizes={CLIP_SIZES} />
          ) : section.clip ? (
            <Clip id={section.clip.id} label={section.clip.label} dark={dark} sizes={CLIP_SIZES} />
          ) : (
            section.art
          )}
        </div>
      </div>
    </div>
  )
}

export default function Features() {
  const current = useCurrentSection()
  // Fragments never reach the prerenderer. Match its initial panels during
  // hydration, then let the URL drive selection, including Back and Forward.
  const { hash } = useLocation()
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const selected = ready ? hashId(hash) : null
  const navRow = useRef(null)
  useEffect(() => {
    const row = navRow.current
    const link = current && row?.querySelector(`a[href$="#${current}"]`)
    if (!link || row.scrollWidth <= row.clientWidth) return
    row.scrollLeft = link.offsetLeft - (row.clientWidth - link.offsetWidth) / 2
  }, [current])
  return (
    <>
      <FeaturesHero />
      <nav className="sticky top-16 z-30 border-b border-line bg-paper/95 backdrop-blur" aria-label="Features on this page">
        <Container
          ref={navRow}
          className="relative flex gap-1 overflow-x-auto py-2 [scrollbar-width:none] md:flex-wrap md:justify-center md:gap-5"
        >
          {GROUPS.map((group) => (
            <Link
              key={group.id}
              to={'#' + group.id}
              aria-current={current === group.id ? 'location' : undefined}
              className="rounded-lg px-2 py-2 text-sm font-semibold text-slate hover:text-ink aria-[current=location]:bg-wall/10 aria-[current=location]:text-wall sm:px-4"
            >
              {group.label}
            </Link>
          ))}
        </Container>
      </nav>
      {GROUPS.map(({ id, items, title, dark }, index) => {
        const active = items.includes(selected) ? selected : items[0]
        return (
          <section
            id={id}
            key={id}
            className={`relative scroll-mt-10 border-b border-line py-10 sm:py-16 ${dark ? 'wall-dots-dark text-white' : index % 2 ? 'bg-band text-ink' : 'text-ink'}`}
          >
            {items.map((item) => (
              <span key={item} id={item} className="absolute top-0 scroll-mt-10" aria-hidden="true" />
            ))}
            <Container>
              <div className="mb-6 flex flex-wrap items-center justify-between gap-5 sm:mb-9">
                <h2 className="flex items-center gap-3 text-[26px] font-bold tracking-tight sm:text-3xl">
                  <span aria-hidden="true" className={`font-mono text-sm ${dark ? 'text-wall-bright' : 'text-wall'}`}>
                    0{index + 1}
                  </span>
                  {title}
                </h2>
                <div
                  className={`flex flex-wrap gap-1 rounded-xl border p-1 ${items.length === 4 ? 'max-[380px]:grid max-[380px]:grid-cols-2 max-[380px]:w-full max-[380px]:text-center' : ''} ${dark ? 'border-night-line bg-night-2' : 'border-line bg-sunk'}`}
                >
                  {items.map((item) => (
                    <Link
                      key={item}
                      to={'#' + item}
                      aria-current={active === item ? 'true' : undefined}
                      className={`rounded-lg px-2 py-2 text-[13px] font-semibold transition-colors sm:px-4 sm:text-sm ${dark ? 'text-zinc-300 hover:text-white aria-current:bg-wall-bright aria-current:text-night' : 'text-slate hover:text-ink aria-current:bg-card aria-current:text-wall aria-current:shadow-sm'}`}
                    >
                      {SECTIONS.find((f) => f.id === item).nav}
                    </Link>
                  ))}
                </div>
              </div>
              {items.map((item) => (
                <FeaturePanel
                  key={item}
                  section={SECTIONS.find((f) => f.id === item)}
                  dark={dark}
                  active={active === item}
                  reverse={index % 2 === 1}
                />
              ))}
            </Container>
          </section>
        )
      })}
      <section className="border-t border-line bg-band py-16">
        <Container className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-[22px] font-bold tracking-tight text-ink">Small, local, and yours</h2>
            <p className="mt-2 max-w-xl text-[15.5px] leading-7 text-slate">
              Built on Node.js, Playwright, Express, SQLite and React Flow. Your data stays in your project. The CLI, capture and the MCP
              server are Apache 2.0; the engine that runs the board is under the Functional Source License.
            </p>
          </div>
          <Link to="/open-source" className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-wall hover:text-wall-deep">
            Licenses and self-hosting <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </Container>
      </section>
      <FinalCta />
    </>
  )
}
