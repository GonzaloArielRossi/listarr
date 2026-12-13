import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import {
  displayTitle,
  isUpcomingDate,
  regionName,
  releaseYear,
  titleKey,
} from '../lib/format'
import {
  queryKeys,
  titleAvailabilityQueryOptions,
  titleMetadataQueryOptions,
} from '../lib/query-options'
import type { Title } from '../types/media'
import {
  FeedIndicatorBadge,
  MediaTypePill,
  OriginCountryBadges,
  StatusBadge,
  type StatusTone,
} from './ui/Badges'
import { Poster } from './ui/Poster'

interface WishlistCardProps {
  item: Title
  inFeed: boolean
  priority?: boolean
}

export function WishlistCard({ item, inFeed, priority = false }: WishlistCardProps) {
  const cardRef = useRef<HTMLLIElement>(null)
  const [visible, setVisible] = useState(priority)
  const queryClient = useQueryClient()

  useEffect(() => {
    if (visible) return
    const el = cardRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible])

  const needsMetadata =
    item.origin_country == null || (item.media_type === 'tv' && item.tvdb_id === undefined)

  const { data: backfilled } = useQuery({
    ...titleMetadataQueryOptions(item.media_type, item.id),
    enabled: visible && needsMetadata,
  })

  // Sync backfilled metadata into the wishlist cache once resolved
  useEffect(() => {
    if (!backfilled) return
    queryClient.setQueryData<Title[]>(queryKeys.wishlist, (prev) =>
      prev?.map((entry) =>
        titleKey(entry) === titleKey(backfilled) ? { ...entry, ...backfilled } : entry,
      ),
    )
  }, [backfilled, queryClient])

  const resolvedItem = backfilled ? { ...item, ...backfilled } : item

  const { data: availability } = useQuery({
    ...titleAvailabilityQueryOptions(resolvedItem.media_type, resolvedItem.id),
    enabled: visible,
  })

  const name = displayTitle(resolvedItem)
  const year = releaseYear(resolvedItem.release_date) || 'Year unknown'

  let statusLabel = ''
  let statusTone: StatusTone = 'neutral'
  let statusTitle = ''

  if (resolvedItem.media_type === 'movie') {
    if (availability?.streaming) {
      statusLabel = 'Released'
      statusTone = 'released'
      statusTitle = `Available to stream in ${regionName(availability.region)}`
    } else if (availability?.theatrical) {
      statusLabel = 'In Theaters'
      statusTone = 'theatrical'
      statusTitle = `Theatrical release in ${regionName(availability.theatrical_region || availability.region)}`
    } else if (availability?.upcoming || isUpcomingDate(resolvedItem.release_date)) {
      statusLabel = 'Upcoming'
      statusTone = 'upcoming'
      statusTitle = 'Upcoming release'
    }
  } else {
    statusLabel =
      resolvedItem.status === 'Returning Series'
        ? 'Returning'
        : resolvedItem.status || 'Status unknown'
    if (['Released', 'Ended', 'Returning Series'].includes(resolvedItem.status)) {
      statusTone = 'released'
    }
  }

  const providersText = availability?.providers?.join(', ') || ''

  return (
    <li
      ref={cardRef}
      className="group relative flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-surface transition-all duration-200 hover:border-accent/40 hover:bg-surface-elevated/80 hover:shadow-xl hover:shadow-black/50"
    >
      {/* Cover */}
      <div className="relative overflow-hidden">
        <Poster path={resolvedItem.poster_path} size="w342" priority={priority} />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-surface via-surface/30 to-transparent"
        />
        <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5">
          <MediaTypePill kind={resolvedItem.media_type} />
        </div>
        {inFeed ? (
          <div className="pointer-events-none absolute top-2.5 right-2.5 z-10">
            <FeedIndicatorBadge />
          </div>
        ) : null}
        <div className="pointer-events-none absolute bottom-2 left-2.5 z-10">
          <OriginCountryBadges countries={resolvedItem.origin_country} />
        </div>
      </div>

      {/* Caption */}
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <h3
          title={name}
          className="truncate text-[15px] font-semibold tracking-tight text-ink transition-colors group-hover:text-accent"
        >
          {name}
        </h3>

        <div className="flex flex-col gap-0.5 font-mono text-[11px] leading-snug text-ink-muted">
          <div className="flex items-center justify-between gap-2">
            <span>{year}</span>
            <span className="truncate">TMDB {resolvedItem.id}</span>
          </div>
          <span className="truncate text-ink-muted/85">
            IMDb {resolvedItem.imdb_id || '—'}
          </span>
        </div>

        <div className="mt-auto flex min-h-[1.5rem] items-center pt-1">
          <StatusBadge label={statusLabel} tone={statusTone} title={statusTitle} />
        </div>

        <p
          title={providersText || undefined}
          className="min-h-[1rem] truncate text-[11px] text-ink-muted"
        >
          {providersText}
        </p>
      </div>

      {/* Full-card accessible link */}
      <Link
        to="/title/$kind/$id"
        params={{ kind: resolvedItem.media_type, id: String(resolvedItem.id) }}
        aria-label={`Details for ${name}`}
        className="absolute inset-0 z-20 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      />
    </li>
  )
}
