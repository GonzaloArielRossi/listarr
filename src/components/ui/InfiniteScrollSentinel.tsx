import { Loader2 } from 'lucide-react'
import { useEffect, useRef } from 'react'

interface InfiniteScrollSentinelProps {
  hasNextPage: boolean
  isFetchingNextPage: boolean
  fetchNextPage: () => void
  loadedCount: number
  totalCount: number
  label?: string
}

export function InfiniteScrollSentinel({
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  loadedCount,
  totalCount,
  label = 'items',
}: InfiniteScrollSentinelProps) {
  const sentinelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage) return
    const node = sentinelRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          fetchNextPage()
        }
      },
      { rootMargin: '420px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  if (totalCount === 0) return null

  return (
    <div ref={sentinelRef} className="flex flex-col items-center justify-center py-8">
      {isFetchingNextPage ? (
        <div
          role="status"
          className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-surface px-4 py-2 text-xs font-medium text-ink-secondary"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-ink" aria-hidden="true" />
          <span>Loading more {label}…</span>
        </div>
      ) : hasNextPage ? (
        <button
          type="button"
          onClick={() => fetchNextPage()}
          className="inline-flex h-9 items-center gap-2 rounded-full border border-white/10 bg-surface px-4 text-xs font-medium text-ink-secondary transition-colors hover:border-white/20 hover:text-ink"
        >
          Load more ({loadedCount} of {totalCount})
        </button>
      ) : (
        <p className="font-mono text-[11px] text-ink-muted">
          Showing all {loadedCount} {loadedCount === 1 ? label.replace(/s$/, '') : label}
        </p>
      )}
    </div>
  )
}
