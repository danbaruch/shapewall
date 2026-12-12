import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, Check } from 'lucide-react'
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
import { DEMO_URL } from '../routes.js'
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
      'Build a screen list from your sitemap',
      'Reuse a signed-in session across captures',
      'Keep the last good capture if a run fails',
    ],
    links: [{ to: '/docs/getting-started', label: 'Capture your first screen' }],
    art: <CaptureIllustration />,
  },
  {
    id: 'wall',
    clip: {
      id: 'clip-wall',
      label: 'Zoom out from Work orders to the full Brackwell board and back',
    },
    nav: 'The wall',
    title: 'The whole app on one wall',
    text: 'Zoom out to spot gaps across the app. Zoom in to read the text on one screen.',
    points: ['Find your place with the minimap', 'Inspect live HTML up close', 'Share a link to the exact view'],
    links: [{ href: DEMO_URL, label: 'Explore the live board' }],
    art: <MapIllustration />,
  },
  {
    id: 'journeys',
    clip: { id: 'clip-journeys', label: 'Follow the first five screens of the Work order to paid invoice journey' },
    nav: 'Journeys',
    title: 'Trace a flow across screens',
    text: 'Follow the links between pages, name a path and walk through it one screen at a time.',
    points: [
      'See arrows trace real links between pages',
      'Save a path and step through it with the keyboard',
      'Export a flow to Mermaid, Excalidraw or tldraw',
    ],
    links: [{ to: '/docs/journeys', label: 'Map a journey' }],
    art: <JourneyIllustration />,
  },
  {
    id: 'comments',
    clips: [
      { id: 'clip-pin', tab: 'Pin a comment', label: 'Pin a request for invoice reminders to the Export button' },
      { id: 'clip-say', tab: 'Say it or draw it', label: 'Dictate a request and draw a box around the overdue invoice total' },
    ],
    nav: 'Comments',
    title: 'Comments are instructions, pinned to the element',
    text: 'Click a button, then type, dictate or draw your request. The pin follows that element when the page changes.',
    points: [
      'Attach a screenshot or circle the problem',
      'Mention a teammate or hand the pin to @agent',
      'Read the agent’s reply on the same pin',
    ],
    links: [{ href: DEMO_URL, label: 'Try pinning a comment' }],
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
    clip: { id: 'clip-agent', label: 'Review the demo agent’s plan, approve the edit and read its reply on the pin' },
    nav: 'Workflow',
    title: 'An agent loop that works with the tools you already use',
    text: 'Use Claude Code, Codex or your preferred agent. Each task includes the page, screen size, selector and screenshot.',
    points: ['Track each request from the pin', 'Let the agent work on a separate branch', 'Group related fixes into one batch'],
    links: [{ to: '/docs/agents#agent-example', label: 'See what the agent receives' }],
  },
  {
    id: 'capabilities',
    nav: 'Permissions',
    title: 'Your agent tests its own work, inside limits you set',
    text: 'Let your agent run project commands and check its work in a browser. Commands requested by others wait for your approval.',
    points: [
      'Start connected team agents in read-only mode',
      'Choose which project commands can run',
      'Review changes to tests before they run again',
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
      'Preview changes before writing any files',
      'Keep a backup of your project instructions',
      'Remove the integration with one command',
    ],
    links: [
      { to: '/docs/agents#your-agent-finds-the-board', label: 'How your agent finds the board' },
      { to: '/docs/plugins', label: 'Explore the plugin' },
    ],
    art: <SetupIllustration />,
  },
  {
    id: 'links',
    nav: 'Follow',
    title: 'Follow your agent across the board',
    text: 'Jump straight to a comment, viewport or comparison. Follow your agent as it moves between screens.',
    points: ['Open the same view from a terminal or chat', 'Compare captures through MCP', 'Pan the board to stop following'],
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
      'Call a specific agent by its handle',
      'Get a reply to every message in private chat',
      'Keep agents from triggering each other',
    ],
    links: [{ to: '/docs/agents#when-an-agent-answers', label: 'When an agent answers' }],
    art: <TriggersIllustration />,
  },
  {
    id: 'before-after',
    nav: 'Changes',
    title: 'Before and after, in place',
    text: 'Open a resolved request to compare the original screen with the revision. Try the pricing change here.',
    points: ['Highlight changed pixels in red', 'Jump to the commit or pull request', 'Reopen the request with a follow-up note'],
    links: [{ to: '/docs/compare#page-history', label: 'Explore page history' }],
    art: <BeforeAfter />,
  },
  {
    id: 'checks',
    clip: { id: 'clip-checks', label: 'Review performance, accessibility and SEO findings in Checks' },
    nav: 'Checks',
    title: 'See what needs attention, then verify the fix',
    text: 'Compare saved Lighthouse reports and check accessibility, search previews and reliability before shipping.',
    points: [
      'Measure page loads and multi-step flows',
      'Compare results under matching conditions',
      'Turn a finding into a draft request for your agent',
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
    points: ['Use one screen list across environments', 'Filter the board to changed pages', 'See where each comment was left'],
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
    title: 'Compare two designs side by side',
    text: 'Preview a branch beside the original screen and leave instructions on the version you prefer.',
    points: ['Capture an alternative from any URL', 'Trace the dashed line back to the original', 'Remove the variant once you’ve decided'],
    links: [{ to: '/docs/compare#variants', label: 'Set up a variant' }],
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
    title: 'Close the loop on GitHub',
    text: 'Turn a pin into a GitHub issue. Link a pull request to the comment and merging it resolves the request.',
    points: [
      'Create issues from the board or through MCP',
      'Link a pull request by hand or sync automatically',
      'Keep your GitHub token out of project files',
    ],
    links: [{ to: '/docs/github', label: 'Connect GitHub' }],
    art: <GithubIllustration />,
  },
  {
    id: 'notifications',
    nav: 'Notifications',
    title: 'Tell the right people, where they already are',
    text: 'Choose where mentions, approvals and completed tasks arrive, from Slack to email or a signed webhook.',
    points: [
      'Set a default channel and override it per project',
      'Send mentions straight to each teammate',
      'Filter the board to threads that mention you',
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
    title: 'Start alone, invite when ready',
    text: 'Invite teammates over your private network or run a shared server with passkeys, roles and expiring links.',
    points: [
      'Choose who can view, comment or manage access',
      'Share a read-only link with a passcode',
      'Review team activity and agent usage',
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
    clip: { id: 'clip-phone', label: 'Pin a request to add photos to a checklist on a phone' },
    nav: 'Phone',
    title: 'The wall in your pocket',
    text: 'Open the board on your phone, tap an element and send a request. Install it on your home screen over HTTPS.',
    points: ['Pinch to zoom in on a screen', 'Dictate a request while you review', 'Pick up the same thread on desktop'],
    links: [{ href: DEMO_URL, label: 'Open the live board' }],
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
          <h3 className="mt-2 text-xl font-bold tracking-tight sm:text-2xl">{section.title}</h3>
          <p className={`mt-3 leading-7 ${dark ? 'text-zinc-300' : 'text-slate'}`}>{section.text}</p>
          <ul className={`mt-5 space-y-2 text-[15px] leading-6 ${dark ? 'text-zinc-300' : 'text-slate'}`}>
            {section.points.map((point) => (
              <li key={point} className="flex gap-2.5">
                <Check aria-hidden="true" className={`mt-1 size-4 shrink-0 ${dark ? 'text-wall-bright' : 'text-wall'}`} />
                {point}
              </li>
            ))}
          </ul>
          <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[15px] font-semibold">
            {section.links.map((link) => {
              const className = `inline-flex items-center gap-1.5 ${dark ? 'text-wall-bright hover:text-white' : 'text-wall hover:text-wall-deep'}`
              const body = (
                <>
                  {link.label}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </>
              )
              return link.to ? (
                <Link key={link.label} to={link.to} className={className}>
                  {body}
                </Link>
              ) : (
                <a key={link.label} href={link.href} className={className}>
                  {body}
                </a>
              )
            })}
          </p>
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
