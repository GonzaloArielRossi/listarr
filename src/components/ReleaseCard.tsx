import { useQuery } from '@tanstack/react-query'
import { BookmarkCheck, ExternalLink } from 'lucide-react'
import { formatRelativeAge } from '../lib/format'
import { releasePosterQueryOptions } from '../lib/query-options'
import type { RSSRelease } from '../types/media'
import { Poster } from './ui/Poster'

interface ReleaseCardProps {
  item: RSSRelease
  onWishlist: boolean
  priority?: boolean
}

export function ReleaseCard({ item, onWishlist, priority = false }: ReleaseCardProps) {
  const { data: metadata } = useQuery({
    ...releasePosterQueryOptions(item.id),
    enabled: false,
  })

  const posterPath = item.poster_path || metadata?.poster_path || ''
  const year = metadata?.release_date?.slice(0, 4) || item.release_year || ''
  const age = formatRelativeAge(item.published)

  return (
    <li className="group relative flex flex-col">
      <div
        className={`relative overflow-hidden rounded-xl border bg-surface transition-all duration-200 group-hover:shadow-lg group-hover:shadow-black/50 ${
          onWishlist
            ? 'border-released-border/90 group-hover:border-released-ink/60'
            : 'border-white/[0.08] group-hover:border-white/[0.22]'
        }`}
      >
        <Poster path={posterPath} size="w342" priority={priority} />
        {onWishlist ? (
          <div className="pointer-events-none absolute top-2 right-2 z-10">
            <span className="inline-flex items-center gap-1 rounded-md border border-released-border bg-released-bg/95 px-1.5 py-0.5 text-[10px] font-semibold text-released-ink backdrop-blur-md">
              <BookmarkCheck className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              <span>Wishlist</span>
            </span>
          </div>
        ) : null}
        {age ? (
          <div className="pointer-events-none absolute right-2 bottom-2 z-10">
            <span className="rounded-md bg-canvas/85 px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary backdrop-blur-md">
              {age}
            </span>
          </div>
        ) : null}
      </div>

      <div className="mt-2.5 flex flex-col gap-0.5 px-0.5">
        <h3
          title={item.title}
          className="line-clamp-2 text-[13px] font-medium leading-snug text-ink transition-colors group-hover:text-white"
        >
          {item.title}
        </h3>
        <div className="flex h-5 items-center justify-between gap-2 font-mono text-[11px] text-ink-muted">
          <span>{year || '—'}</span>
          <span title={item.tracker} className="inline-flex items-center gap-1 truncate">
            <span className="truncate">{item.tracker}</span>
            <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-60" aria-hidden="true" />
          </span>
        </div>
      </div>

      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        title={item.title}
        aria-label={`${item.title} on ${item.tracker}`}
        className="absolute inset-0 z-20 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      />
    </li>
  )
}
