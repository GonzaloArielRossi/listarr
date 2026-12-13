import { Radio } from 'lucide-react'

export function FeedIndicatorBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-released-border bg-released-bg/95 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-released-ink shadow-sm backdrop-blur-md">
      <Radio className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      <span className="whitespace-nowrap">In feed</span>
    </span>
  )
}

export type StatusTone = 'released' | 'theatrical' | 'upcoming' | 'neutral'

const STATUS_DOT_CLASSES: Record<StatusTone, string> = {
  released: 'bg-emerald-400',
  theatrical: 'bg-sky-400',
  upcoming: 'bg-violet-400',
  neutral: 'bg-zinc-500',
}

const STATUS_TEXT_CLASSES: Record<StatusTone, string> = {
  released: 'text-released-ink',
  theatrical: 'text-theatrical-ink',
  upcoming: 'text-upcoming-ink',
  neutral: 'text-ink-muted',
}

export function StatusPill({
  label,
  tone = 'neutral',
  title,
}: {
  label: string
  tone?: StatusTone
  title?: string
}) {
  if (!label) return null
  return (
    <span
      title={title || label}
      className={`inline-flex max-w-full items-center gap-1.5 truncate text-[11px] font-medium whitespace-nowrap ${STATUS_TEXT_CLASSES[tone]}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT_CLASSES[tone]}`} aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  )
}
