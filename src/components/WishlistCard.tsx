import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect } from 'react'
import {
  displayTitle,
  isUpcomingDate,
  regionName,
  releaseYear,
  titleKey,
  validCountries,
} from '../lib/format'
import {
  queryKeys,
  titleAvailabilityQueryOptions,
  titleDetailsQueryOptions,
  titleMetadataQueryOptions,
} from '../lib/query-options'
import type { Title } from '../types/media'
import { FeedIndicatorBadge, StatusPill, type StatusTone } from './ui/Badges'
import { Poster } from './ui/Poster'

interface WishlistCardProps {
  item: Title
  inFeed: boolean
  priority?: boolean
}

export function WishlistCard({ item, inFeed, priority = false }: WishlistCardProps) {
  const queryClient = useQueryClient()

  const needsMetadata =
    item.origin_country == null || (item.media_type === 'tv' && item.tvdb_id === undefined)

  const { data: backfilled } = useQuery({
    ...titleMetadataQueryOptions(item.media_type, item.id),
    enabled: needsMetadata,
  })

  useEffect(() => {
    if (!backfilled) return
    queryClient.setQueryData<Title[]>(queryKeys.wishlist, (prev) =>
      prev?.map((entry) =>
        titleKey(entry) === titleKey(backfilled) ? { ...entry, ...backfilled } : entry,
      ),
    )
  }, [backfilled, queryClient])

  const resolvedItem = backfilled ? { ...item, ...backfilled } : item

  // Reads batched availability straight from React Query cache (falls back to single query if needed)
  const { data: availability } = useQuery({
    ...titleAvailabilityQueryOptions(resolvedItem.media_type, resolvedItem.id),
    enabled: false,
  })

  const name = displayTitle(resolvedItem)
  const year = releaseYear(resolvedItem.release_date)
  const countries = validCountries(resolvedItem.origin_country)
  const metaBits = [
    year || 'TBA',
    resolvedItem.media_type === 'movie' ? 'Film' : 'Series',
    countries[0] || '',
  ].filter(Boolean)

  let statusLabel = ''
  let statusTone: StatusTone = 'neutral'
  let statusTitle = ''

  if (resolvedItem.media_type === 'movie') {
    if (availability?.worldwide_streaming || availability?.streaming) {
      statusLabel = 'Streaming'
      statusTone = 'released'
      const providers = availability.worldwide_providers ?? availability.providers ?? []
      const count = availability.worldwide_regions_count ?? 0
      statusTitle =
        providers.length > 0
          ? `Streaming worldwide${count > 1 ? ` (${count} regions)` : ''}: ${providers.slice(0, 5).join(', ')}`
          : 'Available to stream worldwide'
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
        : resolvedItem.status || ''
    if (['Released', 'Ended', 'Returning Series'].includes(resolvedItem.status)) {
      statusTone = 'released'
    }
  }

  const prefetchDetail = () => {
    queryClient.prefetchQuery(titleDetailsQueryOptions(resolvedItem.media_type, resolvedItem.id))
    queryClient.prefetchQuery(
      titleAvailabilityQueryOptions(resolvedItem.media_type, resolvedItem.id),
    )
  }

  return (
    <li
      onMouseEnter={prefetchDetail}
      className="group relative flex flex-col"
    >
      {/* Clean Artwork Frame */}
      <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-surface transition-all duration-200 group-hover:border-white/[0.22] group-hover:shadow-lg group-hover:shadow-black/50">
        <Poster path={resolvedItem.poster_path} size="w342" priority={priority} />
        {inFeed ? (
          <div className="pointer-events-none absolute top-2 right-2 z-10">
            <FeedIndicatorBadge />
          </div>
        ) : null}
      </div>

      {/* Minimal Metadata Below Poster */}
      <div className="mt-2.5 flex flex-col gap-0.5 px-0.5">
        <h3
          title={name}
          className="truncate text-[13.5px] font-medium leading-snug text-ink transition-colors group-hover:text-white"
        >
          {name}
        </h3>
        <div className="flex h-5 items-center justify-between gap-2 text-xs text-ink-muted">
          <span className="truncate font-mono text-[11px]">{metaBits.join(' · ')}</span>
          <StatusPill label={statusLabel} tone={statusTone} title={statusTitle} />
        </div>
      </div>

      <Link
        to="/title/$kind/$id"
        params={{ kind: resolvedItem.media_type, id: String(resolvedItem.id) }}
        aria-label={`Details for ${name}`}
        className="absolute inset-0 z-20 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      />
    </li>
  )
}
