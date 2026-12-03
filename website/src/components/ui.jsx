import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Indicator, Reveal, useIndicator } from './motion.jsx'
import { ArrowRight, Bot, Check, Copy, MousePointerClick } from 'lucide-react'
import { track } from '../analytics.js'
import { DEMO_URL } from '../routes.js'
import { ACCESS_LABEL, INSTALL_COMMAND, LAUNCHED } from '../launch.js'
import { AGENT_SETUP_PROMPT, QUICKSTART } from '../demo.js'

export const cx = (...parts) => parts.filter(Boolean).join(' ')

// Buttons share one set of variants and sizes, the same names as the board's
// kit (client/src/components/ui/button.jsx) in the site's brand colours. No
// class merging here, so each variant carries its own radius.
const BUTTON_VARIANTS = {
  primary: 'rounded-xl bg-wall text-on-wall shadow-sm shadow-wall/20 hover:bg-wall-deep',
  secondary: 'rounded-xl border border-line bg-card text-ink hover:border-line-strong hover:bg-sunk',
  'ghost-dark': 'rounded-xl border border-white/15 bg-white/5 text-white hover:bg-white/10',
  light: 'rounded-xl bg-white text-zinc-900 hover:bg-zinc-100',
  ghost: 'rounded-xl text-ink hover:bg-ink/5',
  quiet: 'rounded-lg text-faint hover:bg-sunk-2 hover:text-ink',
  'quiet-dark': 'rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white',
  'outline-dark': 'rounded-lg border border-white/15 text-zinc-300 hover:bg-white/10',
}
const BUTTON_SIZES = {
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-5 text-[15px]',
  icon: 'size-10',
  'icon-sm': 'size-9',
  'icon-lg': 'size-11',
}

export function buttonClass({ variant = 'primary', size = 'md', className } = {}) {
  return cx(
    'inline-flex shrink-0 items-center justify-center gap-2 font-semibold transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] select-none active:scale-[0.97] disabled:pointer-events-none disabled:opacity-35 motion-reduce:active:scale-100',
    BUTTON_VARIANTS[variant],
    BUTTON_SIZES[size],
    className,
  )
}

// A router link (`to`), a link (`href`) or, with neither, a button.
export function Button({ to, href, variant = 'primary', size = 'md', className, children, onClick, type = 'button', ...rest }) {
  const styles = buttonClass({ variant, size, className })
  if (!to && !href)
    return (
      <button type={type} className={styles} onClick={onClick} {...rest}>
        {children}
      </button>
    )
  if (to)
    return (
      <Link to={to} className={styles} onClick={onClick} {...rest}>
        {children}
      </Link>
    )
  return (
    <a href={href} className={styles} onClick={onClick} {...rest}>
      {children}
    </a>
  )
}

// An icon-only button: `label` is its accessible name.
export function IconButton({ label, variant = 'quiet', size = 'icon-sm', children, ...rest }) {
  return (
    <Button variant={variant} size={size} aria-label={label} {...rest}>
      {children}
    </Button>
  )
}

// One choice out of a few (the board kit's ToggleGroup). options: [{ id, label }]. The chosen fill slides between them.
export function ToggleGroup({ label, options, value, onChange, className }) {
  const { measured, box, itemRef } = useIndicator(value)
  return (
    <div
      className={cx('relative flex rounded-lg border border-line bg-sunk p-0.5 text-[13px] font-medium', className)}
      role="group"
      aria-label={label}
    >
      <Indicator box={box} className="rounded-md bg-card shadow-sm" />
      {options.map((option) => (
        <button
          key={option.id}
          ref={itemRef(option.id)}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={value === option.id}
          className={cx(
            'relative h-8 rounded-md px-3 transition-colors',
            value === option.id ? 'text-ink' : 'text-slate hover:text-ink',
            value === option.id && !measured && 'bg-card shadow-sm',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function GetStarted({ where, size = 'lg', variant = 'primary', label = 'Get started' }) {
  return (
    <Button to="/docs/getting-started" size={size} variant={variant} onClick={() => track('get-started', { where })}>
      {label}
      <ArrowRight className="size-4" aria-hidden="true" />
    </Button>
  )
}

// The live demo is a separate static app, so a full page load, not a router link.
export function LiveDemo({ where, size = 'lg', variant = 'secondary', label = 'Live demo' }) {
  return (
    <Button href={DEMO_URL} size={size} variant={variant} onClick={() => track('live-demo', { where })}>
      <MousePointerClick className="size-[18px]" aria-hidden="true" /> {label}
    </Button>
  )
}

// The install command, selectable and copyable. Before launch (no command yet) it is the one place besides the hero
// badge that says the repository is invite only.
export function InstallCommand({ dark = false, where, command = INSTALL_COMMAND, className }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1800)
      track('copy-install-command', { where })
    } catch {
      // Clipboard blocked: the text is still selectable.
    }
  }
  if (!command)
    return (
      <div
        className={cx(
          'w-full max-w-sm rounded-xl border p-4 text-left',
          dark ? 'border-white/15 bg-white/5' : 'border-line bg-card',
          className,
        )}
      >
        <p className={cx('text-[14px] font-semibold', dark ? 'text-white' : 'text-ink')}>{ACCESS_LABEL}</p>
        <p className={cx('mt-1 text-[13px] leading-6', dark ? 'text-zinc-400' : 'text-slate')}>
          The repository is invite only. The install steps work for invited GitHub accounts.
        </p>
        <Link
          to="/docs/getting-started#install"
          className={cx('mt-2 inline-flex min-h-11 items-center gap-2 text-[14px] font-semibold', dark ? 'text-wall-bright' : 'text-wall')}
        >
          Install steps <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    )
  return (
    <div
      className={cx(
        'flex min-h-12 w-full max-w-lg min-w-0 items-center gap-3 rounded-xl border pr-0.5 pl-4 text-left font-mono text-[14px]',
        dark ? 'border-white/15 bg-white/5 text-zinc-100' : 'border-line bg-card text-ink shadow-sm shadow-black/[0.03]',
        className,
      )}
    >
      <span className={dark ? 'text-wall-bright' : 'text-wall'} aria-hidden="true">
        $
      </span>
      {/* Wraps on a narrow phone rather than hiding the end of the command. */}
      <code className="block min-w-0 flex-1 py-2 leading-snug break-words select-all">{command}</code>
      <IconButton
        variant={dark ? 'quiet-dark' : 'quiet'}
        size="icon-lg"
        onClick={copy}
        label={copied ? 'Copied' : 'Copy the install command'}
      >
        {copied ? <Check className="size-4 text-wall-bright" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      </IconButton>
    </div>
  )
}

// The first commands, copyable as one block: what a visitor runs in their own app's folder, with the app running.
// Before launch there is nothing public to run, so it is the same early access box as InstallCommand.
export function Quickstart({ where, className, dark = false }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  if (!INSTALL_COMMAND) return <InstallCommand dark={dark} where={where} className={className} />
  const text = QUICKSTART.map((step) => step.command).join('\n')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1800)
      track('copy-install-command', { where })
    } catch {
      // Clipboard blocked: the text is still selectable.
    }
  }
  return (
    <div
      data-quickstart=""
      className={cx(
        'w-full max-w-3xl min-w-0 overflow-hidden rounded-2xl bg-night text-left ring-1 shadow-xl',
        dark ? 'ring-white/15 shadow-black/30' : 'ring-code-edge shadow-black/10',
        className,
      )}
    >
      <div className="flex items-center gap-3 border-b border-night-line py-1 pr-1 pl-4">
        <p className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-zinc-400">
          <span className="text-zinc-200">Quickstart</span> · in your app&apos;s folder
          <span className="hidden sm:inline">, with the app running</span>
        </p>
        <IconButton variant="quiet-dark" size="icon-lg" onClick={copy} label={copied ? 'Copied' : 'Copy the four commands'}>
          {copied ? <Check className="size-4 text-wall-bright" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
        </IconButton>
      </div>
      {/* Long commands wrap (with a hanging indent) instead of scrolling, so a phone shows all four in full. */}
      <pre className="px-4 py-3 font-mono text-[13px] leading-6 whitespace-pre-wrap text-zinc-200 sm:text-[13.5px]">
        <code className="block select-all">
          {QUICKSTART.map((step) => (
            <span key={step.command} className="block pl-[2ch] -indent-[2ch]">
              <span className="text-wall-bright select-none" aria-hidden="true">
                {'$ '}
              </span>
              {step.command}
              <span className="hidden text-zinc-400 select-none md:inline">
                {'  '}# {step.note}
              </span>
            </span>
          ))}
        </code>
      </pre>
    </div>
  )
}

// Ready-to-paste prompt pointing a coding agent at /setup.md. Hidden before launch (SHAPEWALL_LAUNCHED=0).
export function AgentSetupPrompt({ where, className }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  if (!LAUNCHED) return null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(AGENT_SETUP_PROMPT)
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1800)
      track('copy-agent-setup-prompt', { where })
    } catch {
      // Clipboard blocked: the prompt text is still selectable.
    }
  }
  return (
    <div data-agent-setup="" className={cx('rounded-2xl border border-wall/30 bg-card p-5 shadow-sm shadow-black/[0.03]', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-2 text-[14.5px] font-semibold text-ink">
          <Bot className="size-4 text-wall" aria-hidden="true" /> Set up with your coding agent
        </p>
        <div className="flex items-center gap-3 text-[13px]">
          <a href="/setup.md" className="font-medium text-wall hover:text-wall-deep">
            Read setup.md
          </a>
          <a href="/llms.txt" className="text-faint hover:text-ink">
            llms.txt
          </a>
        </div>
      </div>
      <p className="mt-1.5 text-[14px] leading-6 text-slate">
        Paste this into Claude Code, Codex, Cursor or Antigravity. It inspects your repo, asks what is not obvious, configures Shapewall and
        opens the wall.
      </p>
      <div className="mt-3 flex flex-col gap-2.5 rounded-xl border border-line bg-sunk px-3.5 py-2.5 sm:flex-row sm:items-start sm:gap-3">
        <code className="min-w-0 flex-1 font-mono text-[13px] leading-6 break-words text-ink select-all">{AGENT_SETUP_PROMPT}</code>
        <Button
          variant="secondary"
          size="md"
          onClick={copy}
          className="h-9 w-full shrink-0 px-3 text-[13px] sm:w-auto"
          aria-label={copied ? 'Copied agent setup prompt' : 'Copy agent setup prompt'}
        >
          {copied ? <Check className="size-3.5 text-wall" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </Button>
      </div>
    </div>
  )
}

// Compact one-line variant under the home page Quickstart box.
export function AgentSetupLine({ where, className }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  if (!LAUNCHED) return null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(AGENT_SETUP_PROMPT)
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1800)
      track('copy-agent-setup-prompt', { where })
    } catch {
      // Clipboard blocked: setup.md link stays available.
    }
  }
  return (
    <p data-agent-setup="" className={cx('flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13px] text-slate', className)}>
      <span className="inline-flex items-center gap-1.5">
        <Bot className="size-3.5 text-wall" aria-hidden="true" />
        Or let your coding agent set it up:
      </span>
      <button
        type="button"
        onClick={copy}
        className="inline-flex items-center gap-1 font-medium text-wall hover:text-wall-deep focus-visible:outline-2 focus-visible:outline-wall"
      >
        {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
        {copied ? 'Prompt copied' : 'Copy setup prompt'}
      </button>
      <span className="text-faint" aria-hidden="true">
        ·
      </span>
      <a href="/setup.md" className="font-medium text-slate underline-offset-4 hover:text-ink hover:underline">
        setup.md
      </a>
    </p>
  )
}

// A product screenshot. `src` is an imported asset; `srcSet` optional.
export function Shot({ src, srcSet, sizes, alt, width, height, className, eager = false, bar = true, children }) {
  return (
    <figure className={cx('shot', children && 'relative', className)}>
      {bar ? (
        <div className="flex h-7 items-center gap-1.5 border-b border-hairline bg-sunk px-3" aria-hidden="true">
          <span className="size-2.5 rounded-full bg-line-strong" />
          <span className="size-2.5 rounded-full bg-line-strong" />
          <span className="size-2.5 rounded-full bg-line-strong" />
        </div>
      ) : null}
      <img
        src={src}
        srcSet={srcSet}
        sizes={sizes}
        alt={alt}
        width={width}
        height={height}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={eager ? 'high' : undefined}
      />
      {children}
    </figure>
  )
}

export function Eyebrow({ children, dark = false }) {
  return <p className={cx('text-[13px] font-semibold tracking-wide uppercase', dark ? 'text-wall-bright' : 'text-wall')}>{children}</p>
}

export function SectionHead({ eyebrow, title, children, dark = false, center = false }) {
  return (
    <Reveal className={cx('max-w-2xl', center && 'mx-auto text-center')}>
      {eyebrow ? <Eyebrow dark={dark}>{eyebrow}</Eyebrow> : null}
      <h2
        className={cx(
          'mt-3 text-[28px] leading-[1.15] font-bold tracking-[-0.02em] text-balance sm:text-4xl',
          dark ? 'text-white' : 'text-ink',
        )}
      >
        {title}
      </h2>
      {children ? <p className={cx('mt-4 text-[17px] leading-7 text-pretty', dark ? 'text-zinc-400' : 'text-slate')}>{children}</p> : null}
    </Reveal>
  )
}

export function Badge({ children, tone = 'teal' }) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-wide whitespace-nowrap uppercase',
        tone === 'teal' && 'bg-wall-tint text-wall-deep',
        tone === 'amber' && 'bg-pin-tint text-pin-ink',
        tone === 'zinc' && 'bg-sunk-2 text-slate',
        tone === 'dark' && 'bg-white/10 text-wall-bright',
      )}
    >
      {children}
    </span>
  )
}

export function Container({ className, children, ref }) {
  const width = /(^|\s)max-w-/.test(className || '') ? '' : 'max-w-6xl'
  return (
    <div ref={ref} className={cx('mx-auto w-full px-5 sm:px-8', width, className)}>
      {children}
    </div>
  )
}
