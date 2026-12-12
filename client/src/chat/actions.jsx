// The action row under a finished answer: Copy, Regenerate (the latest
// answer only), thumbs up and down, Read aloud, and "< 1/2 >" between the
// versions Regenerate kept. A thumb rates at once: one tap, nothing to
// fill in; the same thumb again takes it back.
// Ratings are this person's own (src/agent/ratings.js on the server).
//
// On a desktop the row shows on hover and focus, and always for the latest
// answer; on touch screens it always shows.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Copy, Pause, Play, RotateCcw, Square, ThumbsDown, ThumbsUp, Volume2 } from 'lucide-react'
import { api } from '../lib/api'
import { cn } from '../lib/utils'
import { IconButton } from '../components/ui'
import { threadPath } from './stream'
import { useRefs } from './RefChip'
import { readableText } from './refs'

const ratingPath = (boardId, threadId, messageId) => `${threadPath(boardId, threadId)}/messages/${encodeURIComponent(messageId)}/rating`

// This person's ratings in the thread on screen: what the thread GET said,
// then what they changed here. rate(id, value) saves; null takes it back.
export function useAnswerRatings({ boardId, threadId, thread }) {
  const [changed, setChanged] = useState({})
  useEffect(() => setChanged({}), [boardId, threadId])
  const stored = thread?.id === threadId ? thread.ratings : null
  const ratings = useMemo(() => ({ ...stored, ...changed }), [stored, changed])
  const rate = useCallback(
    async (messageId, value) => {
      const result = value
        ? await api.post(ratingPath(boardId, threadId, messageId), value)
        : await api.delete(ratingPath(boardId, threadId, messageId))
      setChanged((current) => ({ ...current, [messageId]: result?.rating || null }))
      return result?.rating || null
    },
    [boardId, threadId],
  )
  return { ratings, rate }
}

// Markdown as written, so pasting keeps lists and code blocks (reference
// tokens become words first: readableText in refs.js).
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // No clipboard permission (an http origin on a phone): the old way.
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    let ok
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
    return ok
  }
}

export function VersionSwitcher({ index, count, onChange, touch }) {
  if (count < 2) return null
  const size = touch ? 'icon' : 'icon-xs'
  return (
    <span className="inline-flex items-center text-caption text-muted tabular-nums" data-sw-chat-versions={`${index + 1}/${count}`}>
      <IconButton size={size} label="Previous version" disabled={index === 0} onClick={() => onChange(index - 1)} data-sw-chat-version-prev>
        <ChevronLeft size={14} aria-hidden="true" />
      </IconButton>
      <span aria-live="polite" className="min-w-7 text-center">
        <span className="sr-only">Version </span>
        {index + 1}/{count}
      </span>
      <IconButton
        size={size}
        label="Next version"
        disabled={index === count - 1}
        onClick={() => onChange(index + 1)}
        data-sw-chat-version-next
      >
        <ChevronRight size={14} aria-hidden="true" />
      </IconButton>
    </span>
  )
}

// message: the version on screen. rating: this person's ({ rating, reasons,
// note }) or null. onRate(value | null) saves it.
export function AnswerActions({
  message,
  latest = false,
  touch = false,
  rating = null,
  onRate,
  onRegenerate = null,
  regenerateDisabled = false,
  versions = null,
  speaker,
  canRead = false,
  onRead,
}) {
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)
  const timer = useRef(null)
  const refs = useRefs()
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    setError(null)
  }, [message.id])
  const speaking = speaker?.speakingId === message.id
  const size = touch ? 'icon' : 'icon-xs'
  const current = rating?.rating || null
  const flash = (set) => {
    set(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => set(false), 1800)
  }
  const copy = async () => {
    if (await copyText(readableText(message.text || '', refs?.index))) flash(setCopied)
    else setError('Copy is not allowed here. Select the text to copy it.')
  }
  const save = async (value) => {
    setError(null)
    await onRate(value)
    if (value) flash(setSaved)
  }
  const thumb = async (value) => {
    setError(null)
    if (current === value) {
      // Pressing the same thumb again takes the rating back.
      try {
        await save(null)
      } catch (failure) {
        setError(failure.message)
      }
      return
    }
    // One tap rates: no reasons, no note.
    try {
      await save({ rating: value, reasons: [], note: '' })
    } catch (failure) {
      setError(failure.message)
    }
  }
  // Hover-only rows stay visible while something in them is in use.
  const pinned = touch || latest || copied || saved || speaking || current
  return (
    <div className="space-y-1.5" data-sw-chat-answer-actions={message.id}>
      <div
        role="toolbar"
        aria-label="Answer actions"
        className={cn(
          '-ml-1.5 flex flex-wrap items-center gap-0.5 transition-opacity duration-(--motion-fast)',
          !pinned && 'opacity-0 group-hover/answer:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
        )}
        data-sw-chat-reading={speaking ? speaker.engine || 'system' : undefined}
      >
        {versions ? <VersionSwitcher {...versions} touch={touch} /> : null}
        {message.text ? (
          <IconButton size={size} label={copied ? 'Copied' : 'Copy'} onClick={copy} data-sw-chat-copy={copied ? 'done' : 'ready'}>
            {copied ? <Check size={14} aria-hidden="true" className="text-ok" /> : <Copy size={14} aria-hidden="true" />}
          </IconButton>
        ) : null}
        {onRegenerate ? (
          <IconButton size={size} label="Regenerate" onClick={onRegenerate} disabled={regenerateDisabled} data-sw-chat-regenerate>
            <RotateCcw size={14} aria-hidden="true" />
          </IconButton>
        ) : null}
        {onRate ? (
          <>
            <IconButton
              size={size}
              label={current === 'up' ? 'Good answer (rated)' : 'Good answer'}
              aria-pressed={current === 'up'}
              onClick={() => thumb('up')}
              className={current === 'up' ? 'text-accent' : undefined}
              data-sw-chat-rate="up"
            >
              <ThumbsUp size={14} aria-hidden="true" fill={current === 'up' ? 'currentColor' : 'none'} />
            </IconButton>
            <IconButton
              size={size}
              label={current === 'down' ? 'Bad answer (rated)' : 'Bad answer'}
              aria-pressed={current === 'down'}
              onClick={() => thumb('down')}
              className={current === 'down' ? 'text-accent' : undefined}
              data-sw-chat-rate="down"
            >
              <ThumbsDown size={14} aria-hidden="true" fill={current === 'down' ? 'currentColor' : 'none'} />
            </IconButton>
          </>
        ) : null}
        {canRead && message.text ? (
          <>
            <IconButton
              size={size}
              label={speaking ? 'Stop reading aloud' : 'Read aloud'}
              aria-pressed={speaking}
              onClick={() => (speaking ? speaker.stop() : onRead(message))}
              data-sw-chat-speak={message.id}
            >
              {speaking ? <Square size={12} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
            </IconButton>
            {speaking ? (
              <IconButton
                size={size}
                label={speaker.paused ? 'Resume reading' : 'Pause reading'}
                aria-pressed={speaker.paused}
                onClick={() => (speaker.paused ? speaker.resume() : speaker.pause())}
                data-sw-chat-pause={message.id}
              >
                {speaker.paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
              </IconButton>
            ) : null}
          </>
        ) : null}
        <span role="status" className="ml-1 text-caption text-muted">
          {saved ? <span data-sw-chat-feedback-saved>Rating saved</span> : null}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      ) : null}
    </div>
  )
}
