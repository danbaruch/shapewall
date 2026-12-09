// The line under a chat message or a comment reply that mentions an agent
// handle which will not get an answer there (delivery.js says which).
import { AtSign } from 'lucide-react'
import { cn } from '../lib/utils'

export function MentionDelivery({ line, className }) {
  if (!line) return null
  return (
    <p className={cn('flex items-start gap-1 text-caption text-muted', className)} role="note" data-sw-mention-delivery="true">
      <AtSign size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{line}</span>
    </p>
  )
}
