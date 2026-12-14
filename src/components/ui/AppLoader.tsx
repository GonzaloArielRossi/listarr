import { useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

export function ListarrMark({
  size = 28,
  className = 'h-7 w-7 shrink-0',
}: {
  size?: number
  className?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={className}
    >
      <rect width="64" height="64" rx="15" fill="#18181c" />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="13.5"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.14"
        strokeWidth="2"
      />
      <rect x="11" y="16" width="5" height="6" rx="1.5" fill="#71717a" />
      <rect x="11" y="29" width="5" height="6" rx="1.5" fill="#71717a" />
      <rect x="11" y="42" width="5" height="6" rx="1.5" fill="#71717a" />
      <path d="M23 16h9v24h18v8H23V16Z" fill="#fafafa" />
      <path d="M39 17.5L51.5 25L39 32.5V17.5Z" fill="#38bdf8" />
    </svg>
  )
}

/**
 * Slim top-of-viewport navigation progress bar.
 * Delayed by 120ms so instant/cached navigations never flash.
 */
export function NavigationProgress() {
  const isLoading = useRouterState({
    select: (s) => s.status === 'pending' || s.isLoading,
  })
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!isLoading) {
      setVisible(false)
      return
    }
    const timer = window.setTimeout(() => setVisible(true), 120)
    return () => window.clearTimeout(timer)
  }, [isLoading])

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px] overflow-hidden transition-opacity duration-150 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div className="listarr-progress-bar h-full w-1/3 bg-gradient-to-r from-transparent via-focus to-white" />
    </div>
  )
}

/**
 * Centered dark cinema loader for pending route transitions.
 */
export function PageLoader({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[55vh] flex-col items-center justify-center gap-4 text-center"
    >
      <div className="relative grid h-14 w-14 place-items-center">
        <span
          aria-hidden="true"
          className="absolute inset-0 animate-spin rounded-2xl border-2 border-white/[0.08] border-t-focus"
        />
        <ListarrMark size={36} className="h-9 w-9" />
      </div>
      <p className="text-xs font-medium tracking-wide text-ink-muted">{label}</p>
    </div>
  )
}

/**
 * Pixel-matched poster card skeleton grid so transitioning from loading -> loaded
 * produces zero vertical layout shift.
 */
export function PosterGridSkeleton({
  columns,
  gridKind,
  count = 12,
}: {
  columns: number
  gridKind: 'wishlist' | 'releases'
  count?: number
}) {
  return (
    <ul
      className="poster-grid"
      data-grid={gridKind}
      data-columns={columns}
      aria-busy="true"
      aria-label="Loading titles"
    >
      {Array.from({ length: count }).map((_, i) => (
        <li key={i} className="flex flex-col">
          <div className="aspect-[2/3] w-full animate-pulse rounded-xl border border-white/[0.06] bg-surface-elevated" />
          <div className="mt-2.5 flex flex-col gap-1 px-0.5">
            <div className="h-[18px] w-4/5 animate-pulse rounded bg-surface-elevated" />
            <div className="h-5 w-1/2 animate-pulse rounded bg-surface-elevated/80" />
          </div>
        </li>
      ))}
    </ul>
  )
}
