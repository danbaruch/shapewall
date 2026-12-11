// Read-aloud settings in Chat settings: the browser's voice and the speed.
// The natural (downloaded) voices are off for now (tts/settings.js NATURAL_ON);
// their download strip stays for when they return.

import { Button, InfoTip, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, ToggleGroup } from '../components/ui'
import { cn } from '../lib/utils'
import { canSpeak, useNatural, useVoices } from './speech'
import { cancelNatural } from './tts/natural.js'
import { DOWNLOAD_MB, SPEEDS } from './tts/voices.js'

const DEFAULT_VOICE = '__default'
const MB = 1000 * 1000

export const WHERE_NATURAL = `Natural voices run on this device, in your browser. One-time download of about ${DOWNLOAD_MB} MB; nothing is sent to a server.`

export function downloadLabel(state) {
  if (!state.loaded) return 'Starting the download'
  const percent = Math.min(100, Math.round((state.loaded / state.total) * 100))
  return `Downloading natural voices: ${percent}% (${Math.round(state.loaded / MB)} of ${Math.round(state.total / MB)} MB)`
}

function Progress({ state, className }) {
  const percent = state.total ? Math.min(100, (state.loaded / state.total) * 100) : 0
  return (
    <div
      className={cn('h-1.5 overflow-hidden rounded-full bg-surface-2', className)}
      role="progressbar"
      aria-label="Natural voice download"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
    >
      <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
    </div>
  )
}

export function ReadAloudSettings({ settings, onChange, voiceUri, onVoice, touch }) {
  const voices = useVoices()
  if (!canSpeak) return <p className="text-xs text-muted">This browser cannot read messages aloud.</p>
  // The browser's own voices: pick one (or its default) and a speed. Saved in
  // this browser, since the voices on offer differ from device to device.
  return (
    <div className="space-y-2" data-sw-tts-settings="true">
      <div className="flex items-center gap-1.5" data-sw-tts-engine="system">
        <p className="text-[11px] max-lg:text-xs font-medium tracking-wide text-faint uppercase">Read aloud</p>
        <InfoTip side="bottom" label="About Read aloud" content="Reads answers with your browser's own voices, saved on this device." />
      </div>
      <Select value={voiceUri || DEFAULT_VOICE} onValueChange={(value) => onVoice(value === DEFAULT_VOICE ? '' : value)}>
        <SelectTrigger size={touch ? 'touch' : 'sm'} className="w-full" aria-label="Read-aloud voice" data-sw-chat-voice="true">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_VOICE}>Browser default</SelectItem>
          {voices.map((voice) => (
            <SelectItem key={voice.voiceURI} value={voice.voiceURI}>
              {voice.name} · {voice.lang}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex items-center gap-2" data-sw-tts-speed={String(settings.speed)}>
        <span className="text-xs text-muted">Speed</span>
        <ToggleGroup
          label="Reading speed"
          large={touch}
          className="flex-1"
          value={String(settings.speed)}
          onChange={(value) => onChange({ ...settings, speed: Number(value) })}
          options={SPEEDS.map((speed) => ({ id: String(speed), label: `${speed}x` }))}
        />
      </div>
    </div>
  )
}

// The strip above the messages while the natural voice downloads, so the
// progress and Cancel stay in view with the settings closed.
export function NaturalDownloadStrip({ touch = false }) {
  const natural = useNatural()
  if (natural.status !== 'downloading') return null
  return (
    <div className="shrink-0 space-y-1 border-b border-line px-3 py-1.5" data-sw-tts-progress="panel">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-xs text-muted" role="status">
          {natural.downloaded ? 'Loading the natural voice on this device' : `${downloadLabel(natural)}, to this device`}
        </p>
        <Button variant="secondary" size={touch ? 'touch' : 'xs'} onClick={cancelNatural} data-sw-tts-cancel="panel">
          Cancel
        </Button>
      </div>
      <Progress state={natural} />
    </div>
  )
}
