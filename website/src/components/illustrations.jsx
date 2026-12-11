// Product pictures built from real captures of the bundled demo site (src/assets/shots, made by
// scripts/imagery.mjs). Labels are HTML, never baked into the images.
import { useState } from 'react'
import {
  ArrowRight,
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

// Journeys: a named path through real pages, stepped through one page at a time.
const STEPS = [
  { src: home, phone: homePhone, title: 'Home', link: 'Start free' },
  { src: pricing, phone: pricingPhone, title: 'Pricing', link: 'Try Plus free' },
  { src: login, phone: loginPhone, title: 'Sign in', link: 'Continue' },
  { src: dashboard, phone: dashboardPhone, title: 'Dashboard', link: null },
]

export function JourneyIllustration() {
  const [step, setStep] = useState(2)
  const last = STEPS.length - 1
  return (
    <div className="wall-dots-dark rounded-2xl border border-night-line p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="size-2.5 rounded-full bg-pin" aria-hidden="true" />
          <p className="text-[14px] font-semibold text-white">Journey: home to dashboard</p>
        </div>
        <div className="flex items-center gap-1.5">
          <IconButton
            variant="outline-dark"
            onClick={() => setStep((value) => Math.max(0, value - 1))}
            disabled={step === 0}
            label="Previous step"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </IconButton>
          <span className="min-w-14 text-center text-[13px] text-zinc-400 tabular-nums" aria-live="polite">
            Step {step + 1} of {STEPS.length}
          </span>
          <IconButton
            variant="outline-dark"
            onClick={() => setStep((value) => Math.min(last, value + 1))}
            disabled={step === last}
            label="Next step"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      <div className="mt-5 grid items-center gap-5 md:grid-cols-[1fr_1.7fr] md:gap-10">
        <ol className="grid grid-cols-2 gap-2 md:grid-cols-1 md:gap-3">
          {STEPS.map((item, index) => (
            <li key={item.title}>
              <button
                type="button"
                onClick={() => setStep(index)}
                aria-current={index === step ? 'step' : undefined}
                className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-white/15 bg-night-2 px-2 py-2 text-left text-xs font-semibold text-zinc-300 transition-colors hover:border-white/50 aria-[current=step]:border-pin aria-[current=step]:text-white sm:text-sm md:gap-4 md:p-3"
              >
                <span
                  className={cx(
                    'grid size-6 shrink-0 place-items-center rounded-full text-xs',
                    index === step ? 'bg-pin text-night' : 'bg-white/10',
                  )}
                >
                  {index + 1}
                </span>
                <img src={item.src} alt="" width="640" height="489" loading="lazy" className="hidden w-16 rounded-md md:block lg:w-24" />
                <span>
                  {item.title}
                  {item.link && (
                    <span className="mt-1 hidden items-center gap-1 text-xs font-normal text-zinc-400 lg:flex">
                      {item.link}
                      <ArrowRight className="size-3" aria-hidden="true" />
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <picture key={step} className="preview-rise mx-auto w-full max-w-[640px]">
          <source media="(max-width: 639px)" srcSet={STEPS[step].phone} />
          <img
            src={STEPS[step].src}
            alt={`Lumen Notes • ${STEPS[step].title}`}
            width="640"
            height="489"
            loading="lazy"
            className={cx(
              'w-full rounded-xl shadow-xl max-sm:aspect-[4/5] max-sm:object-cover',
              STEPS[step].src === login ? 'object-[center_55%]' : 'object-top',
            )}
          />
        </picture>
      </div>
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
