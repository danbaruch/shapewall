// Read-aloud settings in Chat settings: the browser's voice and the speed.

import { InfoTip, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, ToggleGroup } from '../components/ui'
import { canSpeak, useVoices } from './speech'
import { SPEEDS } from './tts/settings.js'

const DEFAULT_VOICE = '__default'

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
