// Product pictures built from real captures of the bundled demo site (src/assets/shots, made by
// scripts/imagery.mjs). Labels are HTML, never baked into the images.
import { useRef, useState } from 'react'
import {
  Maximize2,
  X,
  AtSign,
  Bell,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Columns2,
  Eye,
  FileText,
  Globe,
  GitMerge,
  GitPullRequest,
  Hash,
  Link2,
  Mail,
  MessageSquare,
  MessagesSquare,
  Plug,
  Send,
  ShieldCheck,
  Terminal,
  Webhook,
} from 'lucide-react'
import { IconButton, ToggleGroup, cx } from './ui.jsx'
import home from '../assets/shots/page-home.webp'
import pricing from '../assets/shots/page-pricing.webp'
import login from '../assets/shots/page-login.webp'
import dashboard from '../assets/shots/page-dashboard.webp'
import homePhone from '../assets/shots/page-home-phone.webp'
import pricingPhone from '../assets/shots/page-pricing-phone.webp'
import loginPhone from '../assets/shots/page-login-phone.webp'
import dashboardPhone from '../assets/shots/page-dashboard-phone.webp'
import before from '../assets/shots/before.webp'
import after from '../assets/shots/after.webp'

function Tile({ src, label, phone = false, className, highlight = false, dim = false, crop = false }) {
  return (
    <figure
      className={cx(
        'overflow-hidden rounded-lg border bg-card transition-all duration-300',
        highlight ? 'border-pin shadow-[0_0_0_3px_rgb(245_158_11_/_0.35)]' : 'border-edge shadow-sm',
        dim && 'opacity-45',
        className,
      )}
    >
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        width={phone ? 300 : 640}
        height={phone ? 649 : 489}
        className={crop ? 'block aspect-[16/10] w-full object-cover object-top' : 'block h-auto w-full'}
      />
      {label ? (
        <figcaption className="border-t border-hairline px-2.5 py-1.5 text-[12px] font-medium text-slate">{label}</figcaption>
      ) : null}
    </figure>
  )
}

// Step 1: one page, captured at desktop and phone width.
export function CaptureIllustration() {
  return (
    <div className="wall-dots flex aspect-[4/3] items-end justify-center gap-3 rounded-2xl p-5 sm:p-6">
      <Tile src={home} label="Home · desktop" className="w-[68%]" />
      <Tile src={homePhone} label="Phone" phone className="w-[24%]" />
    </div>
  )
}

// Step 2: the whole product, grouped into sections.
export function MapIllustration() {
  const group = (title, children) => (
    <div className="rounded-xl border border-wall/25 bg-wall/[0.06] p-2.5">
      <p className="px-0.5 pb-2 text-[11.5px] font-semibold text-wall">{title}</p>
      <div className="grid gap-2">{children}</div>
    </div>
  )
  return (
    <div className="wall-dots grid aspect-[4/3] grid-cols-2 content-center items-center gap-3 overflow-hidden rounded-2xl p-5 sm:p-6">
      {group(
        'Marketing',
        <>
          <Tile src={home} crop />
          <Tile src={pricing} crop highlight />
        </>,
      )}
      {group(
        'App',
        <>
          <Tile src={login} crop />
          <Tile src={dashboard} crop />
        </>,
      )}
    </div>
  )
}

// The open-app journey in examples/demo-site/shapewall.config.json.
const STEPS = [
  { src: home, phone: homePhone, title: 'Home' },
  { src: pricing, phone: pricingPhone, title: 'Pricing' },
  { src: login, phone: loginPhone, title: 'Sign in' },
  { src: dashboard, phone: dashboardPhone, title: 'Dashboard' },
]

function FlowLines({ signedIn }) {
  const direct = signedIn ? 'text-wall-bright' : 'text-zinc-500'
  const viaLogin = signedIn ? 'text-zinc-500' : 'text-wall-bright'
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <svg
        viewBox="0 0 1000 300"
        preserveAspectRatio="none"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        className="hidden size-full md:block"
      >
        <g className="text-wall-bright">
          <path d="M190 100H267m-10 -7 10 7-10 7" />
          <circle cx="190" cy="100" r="4" fill="currentColor" />
        </g>
        <g className={viaLogin}>
          <path strokeDasharray={signedIn ? '5 6' : undefined} d="M460 100H536 M730 100H806" />
          <path d="M526 93l10 7-10 7 M796 93l10 7-10 7" />
          <circle cx="460" cy="100" r="4" fill="currentColor" />
          <circle cx="730" cy="100" r="4" fill="currentColor" />
        </g>
        <g className={direct}>
          <path strokeDasharray={signedIn ? undefined : '5 6'} d="M365 200V243Q365 268 390 268H880Q905 268 905 243V204" />
          <path d="M898 214l7-10 7 10" />
          <circle cx="365" cy="200" r="4" fill="currentColor" />
        </g>
      </svg>
      <span
        className={cx(
          'absolute top-[89.33%] left-[63.5%] hidden -translate-1/2 rounded-full bg-night px-3 py-1 text-xs font-semibold whitespace-nowrap md:block',
          signedIn ? 'text-wall-bright' : 'text-zinc-300',
        )}
      >
        Already signed in
      </span>
      <svg
        viewBox="0 0 400 500"
        preserveAspectRatio="none"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        className="size-full md:hidden"
      >
        <path className="text-wall-bright" d="M168 95H228m-10 -7 10 7-10 7" />
        <g className={viaLogin}>
          <path strokeDasharray={signedIn ? '5 6' : undefined} d="M316 190V305 M232 405H172" />
          <path d="M309 295l7 10 7-10 M182 398l-10 7 10 7" />
        </g>
        <g className={direct}>
          <path strokeDasharray={signedIn ? undefined : '5 6'} d="M275 190V230Q275 250 255 250H104Q84 250 84 270V305" />
          <path d="M77 295l7 10 7-10" />
        </g>
      </svg>
      <span
        className={cx(
          'absolute top-1/2 left-[45%] -translate-1/2 bg-night px-1.5 text-[11px] font-semibold whitespace-nowrap md:hidden',
          signedIn ? 'text-wall-bright' : 'text-zinc-300',
        )}
      >
        Signed in
      </span>
    </div>
  )
}

export function JourneyIllustration() {
  const [signedIn, setSignedIn] = useState(false)
  const [step, setStep] = useState(0)
  const dialog = useRef(null)
  const route = signedIn ? [0, 1, 3] : [0, 1, 2, 3]
  const position = route.indexOf(step)
  const open = (index) => {
    if (index === 2) setSignedIn(false)
    setStep(index)
    dialog.current.showModal()
  }
  return (
    <div className="wall-dots-dark rounded-2xl border border-night-line p-4 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
          <span className="size-2.5 rounded-full bg-wall-bright" aria-hidden="true" />
          Lumen Notes <span className="text-zinc-500">/</span> Open the app
        </div>
        <div role="group" aria-label="Visitor state" className="flex gap-1 rounded-xl border border-white/15 bg-night-2 p-1">
          {['Signed out', 'Signed in'].map((label, index) => (
            <button
              key={label}
              type="button"
              aria-pressed={signedIn === Boolean(index)}
              className="min-h-9 rounded-lg px-4 text-sm font-semibold text-zinc-300 transition-colors hover:text-white aria-pressed:bg-wall-bright aria-pressed:text-night"
              onClick={() => setSignedIn(Boolean(index))}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="relative mx-auto mt-6 aspect-[4/5] max-w-[450px] md:mt-9 md:aspect-[10/3] md:max-w-none">
        <FlowLines signedIn={signedIn} />
        <ol className="grid size-full grid-cols-[42%_42%] grid-rows-[38%_38%] content-between justify-between md:grid-cols-[repeat(4,19%)] md:grid-rows-[66.666%]">
          {STEPS.map((item, index) => {
            const order = route.indexOf(index)
            return (
              <li key={item.title} className={index === 2 ? 'max-md:col-start-2 max-md:row-start-2' : ''}>
                <button
                  type="button"
                  onClick={() => open(index)}
                  aria-haspopup="dialog"
                  className={cx(
                    'group flex size-full flex-col overflow-hidden rounded-xl border bg-night-2 text-left text-white transition-colors hover:border-wall-bright focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-wall-bright',
                    order < 0 ? 'border-white/15 opacity-60 hover:opacity-100' : 'border-wall-bright/60',
                  )}
                >
                  <span className="flex w-full flex-1 items-center gap-1.5 px-1.5 text-xs font-semibold sm:gap-2 sm:px-3 sm:text-sm">
                    <span className="grid size-4 shrink-0 place-items-center rounded-full bg-white/10 text-[10px] text-wall-bright sm:size-5 sm:text-xs">
                      {order < 0 ? '·' : order + 1}
                    </span>
                    {item.title}
                    <Maximize2 className="ml-auto hidden size-3.5 text-zinc-400 group-hover:text-white lg:block" aria-hidden="true" />
                  </span>
                  <img src={item.src} alt="" width="640" height="489" loading="lazy" className="block w-full" />
                </button>
              </li>
            )
          })}
        </ol>
      </div>
      <p aria-live="polite" className="mt-5 text-center text-sm leading-6 text-zinc-300">
        {signedIn ? 'Signed-in visitors go straight from Pricing to Dashboard.' : 'Signed-out visitors sign in after choosing a plan.'}
      </p>
      <dialog
        ref={dialog}
        aria-label="Journey screen"
        className="fixed inset-0 m-auto max-h-[90dvh] w-[min(92vw,680px)] rounded-2xl border border-night-line bg-night p-3 text-white backdrop:bg-black/70"
      >
        <div className="mb-3 flex items-center gap-1">
          <strong aria-live="polite" className="mr-auto pl-2 text-sm">
            {STEPS[step].title}
          </strong>
          <IconButton variant="outline-dark" label="Previous step" disabled={position <= 0} onClick={() => setStep(route[position - 1])}>
            <ChevronLeft className="size-4" />
          </IconButton>
          <IconButton
            variant="outline-dark"
            label="Next step"
            disabled={position === route.length - 1}
            onClick={() => setStep(route[position + 1])}
          >
            <ChevronRight className="size-4" />
          </IconButton>
          <IconButton variant="outline-dark" label="Close preview" onClick={() => dialog.current.close()}>
            <X className="size-4" />
          </IconButton>
        </div>
        <picture key={step} className="preview-rise block">
          <source media="(max-width: 639px)" srcSet={STEPS[step].phone} />
          <img
            src={STEPS[step].src}
            alt={`Lumen Notes • ${STEPS[step].title}`}
            width="640"
            height="489"
            loading="lazy"
            className={cx(
              'mx-auto w-full rounded-xl max-sm:aspect-[4/5] max-sm:max-w-[44dvh] max-sm:object-cover',
              STEPS[step].src === login ? 'object-[center_55%]' : 'object-top',
            )}
          />
        </picture>
      </dialog>
    </div>
  )
}

// Before and after on a resolved comment.
export function BeforeAfter() {
  const [view, setView] = useState('after')
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-card shadow-[0_12px_32px_-12px_rgb(15_40_38_/_0.22)]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-wall text-[12px] font-bold text-on-wall">1</span>
          <div className="min-w-0">
            <p className="text-[14.5px] leading-snug text-ink">Make the Plus button stand out more. Maybe show the yearly price too?</p>
            <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-wall">
              <Check className="size-3.5" aria-hidden="true" /> Resolved: bolder Plus card, yearly billing switch
            </p>
          </div>
        </div>
        <ToggleGroup
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { id: 'before', label: 'Before' },
            { id: 'after', label: 'After' },
          ]}
        />
      </div>
      <div className="relative">
        <img
          src={before}
          alt="The pricing page before the change"
          width="960"
          height="600"
          loading="lazy"
          className="block h-auto w-full"
        />
        <img
          src={after}
          alt="The pricing page after the change: a yearly switch and a highlighted Plus card"
          width="960"
          height="600"
          loading="lazy"
          className={cx(
            'absolute inset-0 block h-auto w-full transition-opacity duration-300',
            view === 'after' ? 'opacity-100' : 'opacity-0',
          )}
        />
        <span className="absolute top-3 left-3 rounded-md bg-zinc-900/80 px-2 py-1 text-[11px] font-semibold tracking-wide text-white uppercase">
          {view}
        </span>
      </div>
    </div>
  )
}

export function PhonePair() {
  return (
    <div className="flex justify-center gap-3">
      <Tile src={homePhone} phone className="w-36 sm:w-40" />
      <Tile src={pricingPhone} phone className="w-36 sm:w-40" />
    </div>
  )
}

// GitHub connect: a comment becomes an issue, a pull request names it, the merge resolves it.
// A short list of steps on the dotted wall background: GitHub, agent setup, links and follow, chat triggers.
function Steps({ steps }) {
  return (
    <div className="wall-dots rounded-2xl p-4 sm:p-6">
      <ol className="space-y-3">
        {steps.map((step) => (
          <li
            key={step.title}
            className="flex items-start gap-3 rounded-xl border border-line bg-card px-4 py-3 shadow-sm shadow-black/[0.03]"
          >
            <step.icon className={cx('mt-0.5 size-4.5 shrink-0', step.tone)} aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[14.5px] font-semibold break-words text-ink">{step.title}</p>
              <p className="mt-0.5 text-[13.5px] leading-5 break-words text-slate">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

// Agents find the board: the project's instruction file, the MCP server registration or the plugin, then the work.
export function SetupIllustration() {
  return (
    <Steps
      steps={[
        {
          icon: FileText,
          tone: 'text-wall',
          title: 'shapewall init',
          text: 'Adds a short Shapewall section to AGENTS.md, so any agent knows the board is there.',
        },
        {
          icon: Plug,
          tone: 'text-wall',
          title: 'shapewall agent setup',
          text: 'Registers the MCP server with Claude Code and Codex. Shows the change and asks first.',
        },
        {
          icon: Bot,
          tone: 'text-wall',
          title: 'Or the plugin',
          text: 'The same MCP server plus skills: take the next comment, open the board, show status.',
        },
        {
          icon: Check,
          tone: 'text-merged',
          title: '3 open comments on Pricing',
          text: 'Your agent finds the work, builds it and replies on the board.',
        },
      ]}
    />
  )
}

// Links and follow mode: one link to the exact view, then the board following an agent through its work.
export function FollowIllustration() {
  return (
    <Steps
      steps={[
        {
          icon: Link2,
          tone: 'text-wall',
          title: 'shapewall open --comment 12',
          text: 'A link to the board, a page, a comment, a screen size or a before and after.',
        },
        { icon: Eye, tone: 'text-pin-ink', title: 'Follow agent', text: 'The board flies to each comment your agent takes.' },
        {
          icon: Columns2,
          tone: 'text-merged',
          title: 'Pricing, before and after',
          text: 'After the agent recaptures, the screen it changed opens side by side.',
        },
      ]}
    />
  )
}

// Shared threads: people talk to each other, and the agent answers when someone asks it to.
export function TriggersIllustration() {
  return (
    <Steps
      steps={[
        {
          icon: MessagesSquare,
          tone: 'text-slate',
          title: 'Robin: should the trial be 14 days?',
          text: 'Kept in the thread for people. The agent does not start.',
        },
        {
          icon: AtSign,
          tone: 'text-pin-ink',
          title: 'Mei: @builder make it 14 days',
          text: 'A mention starts a turn, with the thread so far as context.',
        },
        {
          icon: Send,
          tone: 'text-wall',
          title: 'Send to agent',
          text: 'Or press the button beside Send. Text an agent wrote never starts another turn.',
        },
      ]}
    />
  )
}

// What an agent can do: one turn's lines, as the console's What it can do card shows them.
export function CapabilitiesIllustration() {
  return (
    <Steps
      steps={[
        {
          icon: ShieldCheck,
          tone: 'text-merged',
          title: 'Solo: only you wrote this turn',
          text: 'The tier comes from who wrote it. Anyone else on the turn makes it open.',
        },
        {
          icon: Terminal,
          tone: 'text-wall',
          title: 'run_named_command test',
          text: 'Runs in an OS sandbox in the fix copy: no home folder, package registries only.',
        },
        {
          icon: Globe,
          tone: 'text-wall',
          title: 'browser_navigate /pricing',
          text: 'A throwaway headless browser that opens only your app, removed when the task ends.',
        },
        {
          icon: MessageSquare,
          tone: 'text-pin-ink',
          title: 'Open turn: Run "npm test"?',
          text: 'When someone else wrote the turn, each command waits for a card on the board.',
        },
      ]}
    />
  )
}

export function GithubIllustration() {
  const steps = [
    { icon: MessageSquare, tone: 'text-pin-ink', title: 'Comment #12 on Pricing', text: 'Make the Plus button stand out more.' },
    { icon: CircleDot, tone: 'text-wall', title: 'Issue #45 opened', text: 'Comment text, page, element and a screenshot crop.' },
    { icon: GitPullRequest, tone: 'text-wall', title: 'Pull request #46', text: 'Its description says shapewall:12.' },
    { icon: GitMerge, tone: 'text-merged', title: 'Merged', text: 'Comment #12 resolved, with the PR as its fix.' },
  ]
  return <Steps steps={steps} />
}

// Notifications: one comment event, fanned out to the channels a board has.
export function NotifyIllustration() {
  const channels = [
    { icon: Hash, name: 'Slack', text: 'Robin commented on Pricing (desktop)' },
    { icon: MessageSquare, name: 'Discord', text: 'Comment #12 resolved' },
    { icon: Mail, name: 'Email', text: '@sam, you were mentioned on Pricing' },
    { icon: Webhook, name: 'Webhook', text: 'comment.created, signed with HMAC-SHA256' },
  ]
  return (
    <div className="wall-dots rounded-2xl p-4 sm:p-6">
      <div className="flex items-center gap-2 rounded-xl border border-pin/60 bg-card px-4 py-3 text-[14px] font-semibold text-ink shadow-sm">
        <Bell className="size-4.5 shrink-0 text-pin-ink" aria-hidden="true" /> A comment changes
      </div>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {channels.map((channel) => (
          <li key={channel.name} className="rounded-xl border border-line bg-card px-4 py-3 shadow-sm shadow-black/[0.03]">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-wall">
              <channel.icon className="size-4 shrink-0" aria-hidden="true" /> {channel.name}
            </p>
            <p className="mt-1 text-[13.5px] leading-5 text-slate">{channel.text}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}
