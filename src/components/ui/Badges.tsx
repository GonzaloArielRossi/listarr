import { Clapperboard, Radio, Tv } from 'lucide-react'
import { regionName, validCountries } from '../../lib/format'
import type { MediaKind } from '../../types/media'

export function MediaTypePill({ kind }: { kind: MediaKind }) {
  const isFilm = kind === 'movie'
  return (
    <span
      title={isFilm ? 'Film' : 'TV show'}
      aria-label={isFilm ? 'Film' : 'TV show'}
      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-canvas/85 text-ink shadow-sm backdrop-blur-md"
    >
      {isFilm ? (
        <Clapperboard className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
      ) : (
        <Tv className="h-3.5 w-3.5 text-theatrical-ink" aria-hidden="true" />
      )}
    </span>
  )
}

export function OriginCountryBadges({ countries }: { countries: string[] | null | undefined }) {
  const codes = validCountries(countries)
  if (codes.length === 0) return null
  const label = codes.map((code) => regionName(code)).join(', ')

  return (
    <span
      title={`Origin: ${label}`}
      aria-label={`Country of origin: ${label}`}
      className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-canvas/85 px-1.5 py-0.5 font-mono text-[11px] font-medium tracking-wide text-ink-secondary backdrop-blur-md"
    >
      {codes.slice(0, 3).join(' · ')}
      {codes.length > 3 ? ` +${codes.length - 3}` : ''}
    </span>
  )
}

export function FeedIndicatorBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-released-border bg-released-bg/95 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-released-ink shadow-sm backdrop-blur-md">
      <Radio className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="whitespace-nowrap">In feed</span>
    </span>
  )
}

export type StatusTone = 'released' | 'theatrical' | 'upcoming' | 'neutral'

const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  released: 'border-released-border bg-released-bg text-released-ink',
  theatrical: 'border-theatrical-border bg-theatrical-bg text-theatrical-ink',
  upcoming: 'border-upcoming-border bg-upcoming-bg text-upcoming-ink',
  neutral: 'border-white/12 bg-surface-elevated text-ink-secondary',
}

export function StatusBadge({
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
      className={`inline-flex max-w-full items-center truncate rounded-md border px-2 py-0.5 text-xs font-medium leading-tight whitespace-nowrap ${STATUS_TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  )
}
