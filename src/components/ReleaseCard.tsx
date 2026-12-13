import { useQuery } from '@tanstack/react-query'
import { BookmarkCheck, ExternalLink } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { formatRelativeAge } from '../lib/format'
import { releasePosterQueryOptions } from '../lib/query-options'
import type { RSSRelease } from '../types/media'
import { MediaTypePill } from './ui/Badges'
import { Poster } from './ui/Poster'

interface ReleaseCardProps {
  item: RSSRelease
  onWishlist: boolean
  priority?: boolean
}

export function ReleaseCard({ item, onWishlist, priority = false }: ReleaseCardProps) {
  const cardRef = useRef<HTMLLIElement>(null)
  const [visible, setVisible] = useState(priority)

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

  const { data: metadata } = useQuery({
    ...releasePosterQueryOptions(item.id),
    enabled: visible,
  })

  const posterPath = item.poster_path || metadata?.poster_path || ''
  const kind = item.kind || metadata?.kind || ''
  const year = metadata?.release_date?.slice(0, 4) || item.release_year || ''
  const age = formatRelativeAge(item.published)

  return (
    <li
      ref={cardRef}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-surface transition-all duration-200 hover:bg-surface-elevated/80 hover:shadow-xl hover:shadow-black/50 ${
        onWishlist
          ? 'border-released-border/80 ring-1 ring-released-border/40 hover:border-released-ink/60'
          : 'border-white/[0.08] hover:border-accent/40'
      }`}
    >
      <div className="relative overflow-hidden">
        <Poster path={posterPath} size="w342" priority={priority} />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-surface via-surface/30 to-transparent"
        />
        {kind === 'movie' || kind === 'tv' ? (
          <div className="pointer-events-none absolute top-2.5 left-2.5 z-10">
            <MediaTypePill kind={kind} />
          </div>
        ) : null}
        {onWishlist ? (
          <div className="pointer-events-none absolute top-2.5 right-2.5 z-10">
            <span className="inline-flex items-center gap-1 rounded-md border border-released-border bg-released-bg/95 px-2 py-0.5 text-[11px] font-semibold text-released-ink backdrop-blur-md">
              <BookmarkCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Wishlist</span>
            </span>
          </div>
        ) : null}
        {age ? (
          <div className="pointer-events-none absolute right-2.5 bottom-2 z-10">
            <span className="rounded-md border border-white/10 bg-canvas/85 px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary backdrop-blur-md">
              {age}
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-1 p-3">
        <h3
          title={item.title}
          className="line-clamp-2 text-sm font-semibold leading-snug text-ink transition-colors group-hover:text-accent"
        >
          {item.title}
        </h3>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1 font-mono text-[11px] text-ink-muted">
          <span>{year || 'Year N/A'}</span>
          <span title={item.tracker} className="inline-flex items-center gap-1 truncate text-ink-secondary">
            <span className="truncate">{item.tracker}</span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
          </span>
        </div>
      </div>

      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        title={item.title}
        aria-label={`${item.title} on ${item.tracker}`}
        className="absolute inset-0 z-20 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      />
    </li>
  )
}
