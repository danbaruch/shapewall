// Small pieces of the composer: mention and file chips, queued messages,
// follow-up chips, the help card, the usage ring, the agent's option menus
// (model, thinking, more), and the "Allow for this chat" list in Chat settings.

import { useState } from 'react'
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  FileText,
  Pencil,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
  Tooltip,
} from '../components/ui'
import { cn } from '../lib/utils'
import { MENTION_ICONS } from './ComposerInput'
import { useEdgeFade } from '../lib/edgeFade'
import {
  HELP_LINES,
  compactOptionsLabel,
  currentLabel,
  formatBytes,
  modelSections,
  optionGroups,
  usageSummary,
  valueLabel,
} from './composerModel.js'

const chipClass = 'inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-line bg-surface-2 pl-2 text-xs text-fg'

function RemoveButton({ label, onClick, touch }) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-(--motion-fast) hover:bg-surface hover:text-fg',
        touch ? 'h-11 w-11 -my-3' : 'h-6 w-6',
      )}
      aria-label={label}
      onClick={onClick}
    >
      <X size={12} aria-hidden="true" />
    </button>
  )
}

// Mentions picked with "@": on the composer (removable) and on a sent message.
export function MentionChips({ items, onRemove = null, touch = false, className }) {
  if (!items?.length) return null
  return (
    <ul className={cn('flex flex-wrap gap-1.5', className)} aria-label="Mentioned" data-sw-chat-mentions="true">
      {items.map((item) => {
        const Icon = MENTION_ICONS[item.kind] || AtSign
        return (
          <li
            key={`${item.kind}:${item.id}`}
            className={cn(chipClass, !onRemove && 'pr-2', touch && onRemove && 'py-0.5')}
            data-sw-chat-mention={`${item.kind}:${item.id}`}
          >
            <Icon size={12} className="shrink-0 text-accent" aria-hidden="true" />
            <span className="sr-only">{item.kind}: </span>
            <span className="min-w-0 truncate">{item.label}</span>
            {onRemove ? <RemoveButton label={`Remove ${item.label}`} onClick={() => onRemove(item)} touch={touch} /> : null}
          </li>
        )
      })}
    </ul>
  )
}

// Text files attached to a message.
export function FileChips({ items, onRemove = null, touch = false, className }) {
  if (!items?.length) return null
  return (
    <ul className={cn('flex flex-wrap gap-1.5', className)} aria-label="Text files" data-sw-chat-files="true">
      {items.map((item) => (
        <li
          key={item.id || item.name}
          className={cn(chipClass, 'rounded-md', !onRemove && 'pr-2', touch && onRemove && 'py-0.5')}
          data-sw-chat-file-chip={item.name}
        >
          <FileText size={12} className="shrink-0 text-muted" aria-hidden="true" />
          <span className="min-w-0 truncate font-medium">{item.name}</span>
          <span className="shrink-0 text-faint tabular-nums">{formatBytes(item.bytes)}</span>
          {onRemove ? <RemoveButton label={`Remove ${item.name}`} onClick={() => onRemove(item)} touch={touch} /> : null}
        </li>
      ))}
    </ul>
  )
}

// Messages written while the agent answers: sent one by one when it
// finishes. Edit puts one back in the box; Remove drops it.
export function QueuedMessages({ items, onEdit, onRemove, touch }) {
  if (!items?.length) return null
  return (
    <div className="mb-2 space-y-1" data-sw-chat-queue={items.length}>
      <p className="flex items-center gap-1 px-1 text-caption text-muted">
        <Clock size={11} aria-hidden="true" /> Queued: sends when the answer finishes
      </p>
      <ol className="space-y-1">
        {items.map((item, index) => (
          <li
            key={item.id}
            className="flex items-center gap-1 rounded-lg border border-dashed border-line bg-surface-2/60 py-0.5 pr-0.5 pl-2.5 text-ui text-fg"
            data-sw-chat-queued={index}
          >
            <span className="min-w-0 flex-1 truncate">
              {item.text ||
                (item.fix ? 'Fix this comment' : `${item.mentions.length + item.files.length + item.attachments.length} attached`)}
            </span>
            <IconButton
              size={touch ? 'icon' : 'icon-xs'}
              label="Edit queued message"
              onClick={() => onEdit(item)}
              data-sw-chat-queued-edit={index}
            >
              <Pencil size={12} aria-hidden="true" />
            </IconButton>
            <IconButton
              size={touch ? 'icon' : 'icon-xs'}
              label="Remove queued message"
              onClick={() => onRemove(item)}
              data-sw-chat-queued-remove={index}
            >
              <X size={12} aria-hidden="true" />
            </IconButton>
          </li>
        ))}
      </ol>
    </div>
  )
}

// Chips above the box: starter prompts, or follow-ups after an answer.
// On a phone they scroll sideways in one row, faded at an edge with more
// behind it (lib/edgeFade.js).
export function PromptChips({ items, onPick, touch, label, hook }) {
  const fade = useEdgeFade(touch ? (items || []).join('\n') : null)
  if (!items?.length) return null
  return (
    <div
      ref={touch ? fade.ref : undefined}
      onScroll={touch ? fade.onScroll : undefined}
      className={cn('mb-2 flex gap-1.5', touch ? '-mx-3 overflow-x-auto px-3 pb-1 [scrollbar-width:none]' : 'flex-wrap')}
      style={touch ? fade.style : undefined}
      role="group"
      aria-label={label}
      data-sw-chat-chips="true"
      data-sw-chat-chips-fade={touch && fade.style ? 'true' : undefined}
    >
      {items.map((text) => (
        <Button
          key={text}
          size={touch ? 'touch' : 'xs'}
          variant="secondary"
          className="max-w-full shrink-0 animate-fade-in rounded-full font-normal text-fg"
          onClick={() => onPick(text)}
          {...{ [hook]: 'true' }}
        >
          <span className="truncate">{text}</span>
        </Button>
      ))}
    </div>
  )
}

// /help: what the box understands. Local to this panel; nothing is sent.
export function HelpCard({ onClose, touch }) {
  return (
    <div className="mb-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2 text-xs" role="note" data-sw-chat-help="true">
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="font-medium text-fg">What you can type</p>
        <IconButton size={touch ? 'icon' : 'icon-xs'} label="Close help" onClick={onClose} data-sw-chat-help-close="true">
          <X size={12} aria-hidden="true" />
        </IconButton>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
        {HELP_LINES.map(([key, text]) => (
          <div key={key} className="contents">
            <dt className="font-mono font-medium text-fg">{key}</dt>
            <dd className="text-muted">{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

// A pie slice from 12 o'clock, clockwise, for `percent` of a circle.
function pieSlice(center, radius, percent) {
  const angle = (Math.min(99.99, percent) / 100) * 2 * Math.PI
  const x = center + radius * Math.sin(angle)
  const y = center - radius * Math.cos(angle)
  return `M ${center} ${center} L ${center} ${center - radius} A ${radius} ${radius} 0 ${angle > Math.PI ? 1 : 0} 1 ${x} ${y} Z`
}

// Context used and the last answer's tokens, when the backend reports them.
// Below this much of the context used, the pie alone: "1%" next to it reads as noise.
const USAGE_NUMBER_AT = 50
export function UsageRing({ usage, touch }) {
  const summary = usageSummary(usage)
  if (!summary) return null
  const size = 16
  const stroke = 1
  const radius = (size - stroke) / 2
  const percent = summary.percent
  const tone = percent === null ? 'text-muted' : percent >= 90 ? 'text-bad' : percent >= 70 ? 'text-warn' : 'text-accent'
  const label = summary.lines.join('. ')
  return (
    <Popover>
      <Tooltip content={summary.lines.join(' · ')}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size={touch ? 'touch' : 'xs'}
            className="ml-auto shrink-0 gap-1 px-1 font-normal text-muted tabular-nums"
            aria-label={label}
            data-sw-chat-usage={percent ?? 'tokens'}
          >
            {percent !== null ? (
              <svg
                width={size}
                height={size}
                viewBox={`0 0 ${size} ${size}`}
                className={tone}
                aria-hidden="true"
                data-sw-chat-usage-pie="true"
              >
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="currentColor"
                  fillOpacity="0.12"
                  stroke="currentColor"
                  strokeOpacity="0.45"
                  strokeWidth={stroke}
                />
                {percent >= 100 ? (
                  <circle cx={size / 2} cy={size / 2} r={radius} fill="currentColor" />
                ) : percent > 0 ? (
                  <path d={pieSlice(size / 2, radius, percent)} fill="currentColor" />
                ) : null}
              </svg>
            ) : null}
            {/* A still pie, never a spinning arc; the percent beside it when there is room
                (in a tight footer the pie alone, with the numbers in its tooltip and label). */}
            {percent === null || percent >= USAGE_NUMBER_AT ? <span className="text-caption">{summary.label}</span> : null}
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" side="top" className="w-64 space-y-1 p-3 text-xs" data-sw-chat-usage-details="true">
        <p className="font-medium text-fg">Usage</p>
        {summary.lines.map((line) => (
          <p key={line} className="text-muted">
            {line}
          </p>
        ))}
        <p className="text-faint">As the agent reports it. Shapewall does not bill or limit tokens.</p>
      </PopoverContent>
    </Popover>
  )
}

// ---- Agent options: model, thinking level, mode, anything else ----------------------

const optionTitle = (option) => (option.category === 'model' ? 'Model' : option.name || 'Option')
// The hook on each choice: "model:stub-deep", "thought_level:high", and for
// an option outside the known kinds its own id.
const optionHook = (option, item) => `${option.category === 'other' ? option.id : option.category}:${item.value}`

// The current choice of the menu takes the focus when it opens, by pointer
// or keyboard, so the arrows start from it. Set in the menu's own mount
// (its items are there), never a frame later.
const focusChecked = (event) => {
  event.preventDefault()
  const content = event.currentTarget
  const target = content.querySelector('[role="menuitemradio"][data-state="checked"]') || content.querySelector('[role^="menuitem"]')
  target?.focus({ preventScroll: true })
}

function OptionItem({ option, item }) {
  return (
    <DropdownMenuRadioItem
      value={item.value}
      className={cn(item.description && 'h-auto min-h-11 py-1.5 lg:h-auto lg:min-h-8')}
      data-sw-chat-option={optionHook(option, item)}
    >
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{valueLabel(option, item)}</span>
        {item.description ? <span className="line-clamp-2 text-caption font-normal text-faint">{item.description}</span> : null}
      </span>
    </DropdownMenuRadioItem>
  )
}

// A long model list shows the newest of each family; earlier versions open
// under "More models" (composerModel.js modelSections), so the effort below
// stays in view.
function OptionItems({ option, onChoose }) {
  const [more, setMore] = useState(false)
  const sections = modelSections(option)
  return (
    <DropdownMenuRadioGroup value={option.currentValue} onValueChange={(value) => onChoose(option, value)} aria-label={optionTitle(option)}>
      {sections.main.map((item) => (
        <OptionItem key={item.value} option={option} item={item} />
      ))}
      {sections.more.length ? (
        <DropdownMenuItem
          onSelect={(event) => {
            event.preventDefault()
            setMore((value) => !value)
          }}
          aria-expanded={more}
          className="text-muted"
          data-sw-chat-more-models={more ? 'open' : 'closed'}
        >
          <ChevronDown size={13} className={cn('shrink-0 transition-transform', more && 'rotate-180')} aria-hidden="true" />
          {more ? 'Fewer models' : `More models (${sections.more.length})`}
        </DropdownMenuItem>
      ) : null}
      {more ? sections.more.map((item) => <OptionItem key={item.value} option={option} item={item} />) : null}
    </DropdownMenuRadioGroup>
  )
}

// One footer control: a quiet text button with the current value and a
// small chevron, its own menu. `options`: what the menu lists (one option,
// or several in sections). While a turn runs it stays focusable and says
// why it cannot change (aria-disabled, the tooltip).
function OptionMenu({
  hook,
  label,
  ariaLabel,
  tooltip,
  options,
  onChoose,
  disabled,
  disabledReason,
  touch,
  width = 'w-64',
  footer = null,
  className,
}) {
  const [open, setOpen] = useState(false)
  // The button's tooltip, never on top of its own open menu.
  const [tip, setTip] = useState(false)
  const [busy, setBusy] = useState(false)
  const choose = async (option, value) => {
    if (busy || value === option.currentValue) return
    setBusy(true)
    try {
      await onChoose(option.id, value)
    } finally {
      setBusy(false)
    }
  }
  const sections = options.length > 1
  return (
    <DropdownMenu open={open && !disabled} onOpenChange={(next) => setOpen(next && !disabled)}>
      <Tooltip content={disabled ? disabledReason : tooltip} open={tip && !open} onOpenChange={setTip}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size={touch ? 'touch' : 'sm'}
            className={cn(
              'max-w-full min-w-0 shrink gap-0.5 font-normal text-muted',
              touch ? 'px-1.5' : 'px-1',
              disabled && 'cursor-default opacity-60 hover:bg-transparent hover:text-muted',
              className,
            )}
            aria-label={ariaLabel}
            aria-disabled={disabled || undefined}
            data-sw-chat-options-trigger={hook}
          >
            {label ? <span className="min-w-0 truncate">{label}</span> : null}
            {busy ? <Spinner size={11} /> : label ? <ChevronDown size={12} className="shrink-0 text-faint" aria-hidden="true" /> : null}
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        side="top"
        className={cn(width, 'max-w-[calc(100vw-1rem)]')}
        onOpenAutoFocus={focusChecked}
        data-sw-chat-options-menu={hook}
      >
        {options.map((option, index) => (
          <div key={option.id}>
            {sections && index ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{optionTitle(option)}</DropdownMenuLabel>
            <OptionItems option={option} onChoose={choose} />
          </div>
        ))}
        {footer}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// The footer's options, as the agent offers them (agentOptions.js): one plain
// label, the model and then the thinking level ("Demo Fast Medium"), that
// opens one menu: the thinking level first (what people change most), then
// the model, then anything else the agent offers (a mode). The same control
// with a pointer and on a phone. The chat's usage sits at the menu's foot.
// While the options load before the first message: a quiet "Loading options".
export function AgentOptions({ options, loading, onChoose, disabled, touch, usage = null }) {
  if (!options?.length) {
    return loading ? (
      <span
        className="inline-flex min-w-0 items-center gap-1.5 px-1.5 text-caption text-faint"
        role="status"
        data-sw-chat-options-loading="true"
      >
        <Spinner size={11} />
        <span className="truncate">Loading options</span>
      </span>
    ) : null
  }
  const { model, effort, more } = optionGroups(options)
  const categories = options.map((option) => option.category).join(' ')
  const words = compactOptionsLabel({ model, effort }) || currentLabel(options[0])
  const label = (
    <>
      <span className="text-fg">{model ? currentLabel(model) : currentLabel(options[0])}</span>
      {effort ? <span className="text-muted"> {currentLabel(effort)}</span> : null}
    </>
  )
  const summary = usageSummary(usage)
  return (
    <span role="group" aria-label="Agent options" className="flex min-w-0 items-center" data-sw-chat-options={categories}>
      <OptionMenu
        hook="all"
        label={label}
        ariaLabel={`Model and thinking for this chat: ${words}`}
        tooltip="Model and thinking for this chat"
        options={[effort, model, ...more].filter(Boolean)}
        width="w-72"
        className={cn('text-ui', touch ? 'px-2' : 'px-1.5')}
        onChoose={onChoose}
        disabled={disabled}
        disabledReason="Wait for the answer to finish to change this"
        touch={touch}
        footer={
          summary ? (
            <>
              <DropdownMenuSeparator />
              <div className="space-y-0.5 px-2 py-1.5 text-caption text-muted" data-sw-chat-usage-details="true">
                {summary.lines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            </>
          ) : null
        }
      />
    </span>
  )
}

// One-row voice: cancel (drops what was dictated), the live bars, stop (keep
// the words and edit them) and send now. Replaces the whole footer while the
// mic is on, so nothing else competes with it.
export function VoiceBar({ phase, touch, onCancel, onStop, onSend, canSend }) {
  // The same buttons as the composer's own row (composer.jsx iconSize): a
  // 44 px target, on a desktop a 32 px circle inside it, so going from
  // writing to dictation and back moves nothing.
  const circle = touch ? 'h-11 w-11' : 'bg-clip-content p-1.5 shadow-none'
  // A desktop's outlined circle would draw its border round the whole target.
  const quiet = touch ? null : 'border-0 bg-surface-2 hover:bg-line'
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2" role="group" aria-label="Dictation" data-sw-chat-voice={phase}>
      <IconButton
        size="icon"
        variant="secondary"
        className={cn(circle, quiet, 'shrink-0 rounded-full')}
        label="Cancel dictation"
        tooltip="Cancel: drop what was dictated"
        onClick={onCancel}
        data-sw-chat-voice-cancel="true"
      >
        <X size={16} aria-hidden="true" />
      </IconButton>
      <span
        className="flex min-w-0 flex-1 items-center justify-center gap-2 text-xs text-accent"
        role="status"
        data-sw-chat-listening={phase}
      >
        <span className={cn('sw-listening-bars', phase !== 'listening' && 'sw-voice-still')} aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
        <span className="truncate">{phase === 'starting' ? 'Starting the mic' : phase === 'stopping' ? 'Finishing' : 'Listening'}</span>
      </span>
      <IconButton
        size="icon"
        variant="secondary"
        className={cn(circle, quiet, 'shrink-0 rounded-full')}
        label="Stop listening"
        tooltip="Stop and edit the words"
        disabled={phase === 'stopping'}
        aria-pressed="true"
        onClick={onStop}
        data-sw-chat-mic="true"
      >
        <Square size={12} className="fill-current" aria-hidden="true" />
      </IconButton>
      <IconButton
        size="icon"
        variant="default"
        className={cn(circle, 'shrink-0 rounded-full')}
        label="Send now"
        tooltip="Stop and send"
        disabled={!canSend}
        onClick={onSend}
        data-sw-chat-voice-send="true"
      >
        <ArrowUp size={16} aria-hidden="true" />
      </IconButton>
    </div>
  )
}

// Chat settings: what "Allow for this chat" answers by itself, each revocable.
export function AutoAllowSettings({ rules, onRevoke, touch }) {
  if (!rules?.length) return null
  return (
    <div className="space-y-1.5 border-t border-line pt-3 text-xs" data-sw-chat-auto-allow={rules.length}>
      <p className="flex items-center gap-1.5 font-medium text-fg">
        <ShieldCheck size={13} className="text-ok" aria-hidden="true" /> Allowed for this chat
      </p>
      <p className="text-muted">The same request is approved without asking until you remove it, clear the thread or reload.</p>
      <ul className="space-y-1">
        {rules.map((rule) => (
          <li key={rule.id} className="flex items-center gap-1 rounded-md border border-line bg-surface-2/60 py-0.5 pr-0.5 pl-2">
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] max-lg:text-xs text-fg">{rule.label}</span>
            <Button
              size={touch ? 'touch' : 'xs'}
              variant="ghost"
              onClick={() => onRevoke(rule)}
              aria-label={`Stop allowing ${rule.label}`}
              data-sw-chat-auto-allow-revoke={rule.kind}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

// Compact shield permission/mode picker in the composer footer:
// Read only | Ask first | Auto (warm amber when Auto is active).
export function PermissionPicker({ permission, onPick, manageHref = null, disabled = false, touch = false }) {
  if (!permission?.visible) return null
  const Icon = permission.current === 'auto' ? ShieldAlert : permission.current === 'ask' ? ShieldCheck : Shield
  const warn = permission.tone === 'warn'
  return (
    <DropdownMenu>
      <Tooltip content={`Permissions: ${permission.label}`}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={`Permissions: ${permission.label}`}
            data-sw-chat-permission-trigger={permission.current}
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-full border text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50',
              touch ? 'h-9 px-2.5' : 'h-7 px-2',
              warn
                ? 'border-amber-500/35 bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300'
                : 'border-line bg-surface-2/70 text-muted hover:bg-surface-2 hover:text-fg',
            )}
          >
            <Icon size={13} aria-hidden="true" className={cn('shrink-0', warn ? 'text-amber-600 dark:text-amber-400' : 'text-muted')} />
            {touch ? null : <span className="max-w-20 truncate">{permission.label}</span>}
            <ChevronDown size={11} aria-hidden="true" className="shrink-0 opacity-70" />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-80 p-1.5" data-sw-chat-permission-menu="true">
        <DropdownMenuLabel className="px-2 py-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
          Chat permissions
        </DropdownMenuLabel>
        <div className="space-y-0.5">
          {permission.choices.map((choice) => {
            const active = choice.id === permission.current
            const ChoiceIcon = choice.id === 'auto' ? ShieldAlert : choice.id === 'ask' ? ShieldCheck : Shield
            return (
              <DropdownMenuItem
                key={choice.id}
                disabled={!choice.available}
                onSelect={() => onPick?.(choice)}
                data-sw-chat-permission-option={choice.id}
                className="flex h-auto min-h-11 items-start gap-2.5 rounded-md px-2.5 py-2 lg:h-auto lg:min-h-8"
              >
                <ChoiceIcon
                  size={14}
                  aria-hidden="true"
                  className={cn(
                    'mt-0.5 shrink-0',
                    choice.id === 'auto' && choice.available ? 'text-amber-600 dark:text-amber-400' : 'text-muted',
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-fg">
                    {choice.label}
                    {active ? <Check size={12} className="ml-auto text-accent" aria-hidden="true" /> : null}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-muted">
                    {choice.available ? choice.description : choice.reason}
                  </span>
                </span>
              </DropdownMenuItem>
            )
          })}
        </div>
        {permission.summary?.length ? (
          <>
            <DropdownMenuSeparator />
            <div className="space-y-1 px-2 py-1.5 text-[11px] leading-4 text-muted">
              {permission.summary.map((line, index) => (
                <p key={index}>{line}</p>
              ))}
            </div>
          </>
        ) : null}
        {manageHref ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="px-2 py-1.5 text-xs text-muted hover:text-fg">
              <a href={manageHref} data-sw-chat-permission-settings="true" className="flex items-center justify-between gap-2">
                <span>Agent settings</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
