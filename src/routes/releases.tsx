import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useStore } from '@tanstack/react-store'
import {
  AlertTriangle,
  BookmarkCheck,
  Calendar,
  Loader2,
  Plus,
  RefreshCw,
  Rss,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { ReleaseCard } from '../components/ReleaseCard'
import { InfiniteScrollSentinel } from '../components/ui/InfiniteScrollSentinel'
import { localISODate, monthsAgoISODate } from '../lib/format'
import {
  currentUserQueryOptions,
  queryKeys,
  releasesInfiniteQueryOptions,
} from '../lib/query-options'
import {
  type GridColumns,
  hydrateDisplayPreferences,
  openRssSettings,
  setReleaseColumns,
  uiStore,
} from '../lib/ui-store'
import { getBatchReleasePostersFn } from '../server/functions'
import type { RSSTitleMetadata } from '../types/media'

const releasesSearchSchema = z.object({
  kind: z.enum(['movie', 'tv']).optional().catch(undefined),
  tracker: z.string().optional().catch(undefined),
  months: z.union([z.literal(6), z.literal(12)]).optional().catch(undefined),
  wishlist: z.boolean().optional().catch(undefined),
})

export const Route = createFileRoute('/releases')({
  validateSearch: releasesSearchSchema,
  beforeLoad: async ({ context, location }) => {
    const user = await context.queryClient.ensureQueryData(currentUserQueryOptions())
    if (!user) {
      throw redirect({ to: '/login', search: { redirect: location.href } })
    }
  },
  head: () => ({
    meta: [{ title: 'Releases · Listarr' }],
  }),
  component: ReleasesPage,
})

function ReleasesPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const { data: me } = useQuery(currentUserQueryOptions())
  const isAdmin = me?.role === 'admin'

  const kindFilter = search.kind
  const trackerFilter = search.tracker ?? ''
  const monthsFilter = search.months
  const wishlistOnly = Boolean(search.wishlist)

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useInfiniteQuery(
    releasesInfiniteQueryOptions({
      kind: kindFilter,
      tracker: trackerFilter || undefined,
      wishlistOnly,
    }),
  )

  const columns = useStore(uiStore, (s) => s.releaseColumns)
  const [checkingDates, setCheckingDates] = useState(false)
  const [metaVersion, setMetaVersion] = useState(0)

  useEffect(() => {
    hydrateDisplayPreferences()
  }, [])

  const items = useMemo(
    () => data?.pages.flatMap((page) => page.items) ?? [],
    [data?.pages],
  )
  const firstPage = data?.pages[0]
  const sources = firstPage?.sources ?? []
  const failedFeeds = firstPage?.failed ?? []
  const trackerNames = firstPage?.trackers ?? []
  const filteredCount = firstPage?.filteredCount ?? 0

  const releaseSince = useMemo(
    () => (monthsFilter ? monthsAgoISODate(monthsFilter) : ''),
    [monthsFilter],
  )

  // Batch-fetch posters & release dates for loaded pages (1 batch call per page instead of N calls)
  const requestedMetaRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (items.length === 0) return
    const missing = items
      .filter((item) => {
        if (requestedMetaRef.current.has(item.id)) return false
        if (queryClient.getQueryData(queryKeys.releasePoster(item.id)) !== undefined) {
          requestedMetaRef.current.add(item.id)
          return false
        }
        return true
      })
      .map((item) => item.id)

    if (missing.length === 0) {
      setCheckingDates(false)
      return
    }

    let cancelled = false
    if (releaseSince) setCheckingDates(true)

    ;(async () => {
      try {
        for (let i = 0; i < missing.length; i += 18) {
          if (cancelled) return
          const batch = missing.slice(i, i + 18)
          for (const id of batch) requestedMetaRef.current.add(id)
          const results = await getBatchReleasePostersFn({ data: { ids: batch } })
          if (cancelled) return
          for (const [id, meta] of Object.entries(results)) {
            queryClient.setQueryData(
              queryKeys.releasePoster(id),
              meta ?? { poster_path: '', release_date: '' },
            )
          }
          setMetaVersion((v) => v + 1)
        }
      } catch {
        for (const id of missing) requestedMetaRef.current.delete(id)
      } finally {
        if (!cancelled) setCheckingDates(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [items, releaseSince, queryClient])

  const today = localISODate()
  const getCachedMeta = (id: string) =>
    queryClient.getQueryData<RSSTitleMetadata>(queryKeys.releasePoster(id))

  const displayedItems = useMemo(() => {
    void metaVersion
    if (!releaseSince) return items
    return items.filter((item) => {
      const date = getCachedMeta(item.id)?.release_date
      return Boolean(date && date >= releaseSince && date <= today)
    })
  }, [items, releaseSince, today, metaVersion])

  const updateSearch = (patch: Partial<z.infer<typeof releasesSearchSchema>>) => {
    navigate({
      search: (prev) => {
        const next = { ...prev, ...patch }
        if (!next.kind) delete next.kind
        if (!next.tracker) delete next.tracker
        if (!next.months) delete next.months
        if (!next.wishlist) delete next.wishlist
        return next
      },
      replace: true,
    })
  }

  return (
    <section aria-labelledby="releases-heading" className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 id="releases-heading" className="text-xl font-semibold tracking-tight text-ink">
            Releases
          </h1>
          <p role="status" className="mt-0.5 text-xs text-ink-muted">
            {isLoading ? (
              'Loading feeds…'
            ) : sources.length === 0 ? (
              'No RSS feeds configured.'
            ) : checkingDates ? (
              <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Verifying TMDB release dates…
              </span>
            ) : (
              `${displayedItems.length}${filteredCount > items.length ? ` of ${filteredCount}` : ''} releases`
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            aria-label="Refresh RSS feeds"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin text-ink' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
          {isAdmin ? (
            <button
              type="button"
              onClick={() => openRssSettings()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Feeds</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Minimal Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter releases by type"
            className="inline-flex rounded-xl border border-white/[0.08] bg-surface p-0.5"
          >
            {(
              [
                { value: undefined, label: 'All' },
                { value: 'movie' as const, label: 'Films' },
                { value: 'tv' as const, label: 'Shows' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.label}
                type="button"
                aria-pressed={kindFilter === opt.value}
                onClick={() => updateSearch({ kind: opt.value })}
                className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors ${
                  kindFilter === opt.value
                    ? 'bg-white/[0.1] text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center">
            <span className="sr-only">Filter by tracker</span>
            <select
              value={trackerFilter}
              onChange={(e) => updateSearch({ tracker: e.target.value || undefined })}
              className="h-9 rounded-xl border border-white/[0.08] bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
            >
              <option value="">All trackers</option>
              {trackerNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>

          <div role="group" aria-label="Title release window" className="flex items-center gap-1.5">
            {([6, 12] as const).map((m) => {
              const active = monthsFilter === m
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateSearch({ months: active ? undefined : m })}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors ${
                    active
                      ? 'border-white/25 bg-white/[0.1] text-ink'
                      : 'border-white/[0.08] bg-surface text-ink-muted hover:border-white/[0.16] hover:text-ink'
                  }`}
                >
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{m === 6 ? '6 months' : '1 year'}</span>
                </button>
              )
            })}
          </div>

          <button
            type="button"
            aria-pressed={wishlistOnly}
            onClick={() => updateSearch({ wishlist: wishlistOnly ? undefined : true })}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors ${
              wishlistOnly
                ? 'border-released-border bg-released-bg text-released-ink'
                : 'border-white/[0.08] bg-surface text-ink-muted hover:border-white/[0.16] hover:text-ink'
            }`}
          >
            <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>On wishlist</span>
          </button>
        </div>

        <label className="inline-flex items-center">
          <span className="sr-only">Releases per row</span>
          <select
            value={String(columns)}
            onChange={(e) => setReleaseColumns(Number(e.target.value) as GridColumns)}
            className="h-9 rounded-xl border border-white/[0.08] bg-surface px-2.5 text-xs font-medium text-ink-secondary"
          >
            <option value="4">4 cols</option>
            <option value="5">5 cols</option>
            <option value="6">6 cols</option>
          </select>
        </label>
      </div>

      {/* Notices */}
      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-danger-border bg-danger-bg px-3.5 py-2.5 text-sm text-danger-ink"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error instanceof Error ? error.message : 'Failed to load releases.'}</span>
        </div>
      ) : null}

      {failedFeeds.length > 0 ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-upcoming-border bg-upcoming-bg px-3.5 py-2.5 text-xs text-upcoming-ink"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Could not refresh {failedFeeds.join(', ')}. Showing last cached releases.</span>
        </div>
      ) : null}

      {/* Content */}
      {isLoading ? (
        <ul className="poster-grid" data-columns={columns} aria-busy="true">
          {Array.from({ length: 12 }).map((_, i) => (
            <li key={i} className="space-y-2.5">
              <div className="aspect-[2/3] animate-pulse rounded-xl bg-surface-elevated" />
              <div className="h-3.5 w-4/5 animate-pulse rounded bg-surface-elevated" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-surface-elevated" />
            </li>
          ))}
        </ul>
      ) : sources.length === 0 ? (
        <div className="flex min-h-[20rem] flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-surface px-6 py-12 text-center">
          <div className="mb-4 grid h-12 w-12 place-items-center rounded-xl border border-white/10 bg-surface-elevated text-ink-secondary">
            <Rss className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">No RSS feeds configured</h2>
          <p className="mt-1 max-w-sm text-sm text-ink-muted">
            {isAdmin
              ? 'Add your tracker RSS or Atom feeds to monitor new releases and cross-match them against your wishlist.'
              : 'Ask an admin to configure tracker RSS feeds to monitor new releases.'}
          </p>
          {isAdmin ? (
            <button
              type="button"
              onClick={() => openRssSettings()}
              className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add an RSS feed</span>
            </button>
          ) : null}
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="flex min-h-[16rem] flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-surface px-6 py-10 text-center">
          <h2 className="text-base font-semibold text-ink">No matching releases</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Try adjusting your tracker, type, or date window filters.
          </p>
        </div>
      ) : (
        <>
          <ul className="poster-grid" data-columns={columns}>
            {displayedItems.map((item, idx) => (
              <ReleaseCard
                key={item.id}
                item={item}
                onWishlist={item.onWishlist}
                priority={idx < columns * 2}
              />
            ))}
          </ul>

          <InfiniteScrollSentinel
            hasNextPage={Boolean(hasNextPage)}
            isFetchingNextPage={isFetchingNextPage}
            fetchNextPage={fetchNextPage}
            loadedCount={items.length}
            totalCount={filteredCount}
            label="releases"
          />
        </>
      )}
    </section>
  )
}
