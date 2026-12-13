import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useStore } from '@tanstack/react-store'
import {
  AlertTriangle,
  BookmarkCheck,
  Calendar,
  Clapperboard,
  Loader2,
  Plus,
  RefreshCw,
  Rss,
  Tv,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { ReleaseCard } from '../components/ReleaseCard'
import { localISODate, matchesWishlist, monthsAgoISODate } from '../lib/format'
import {
  queryKeys,
  releasesQueryOptions,
  wishlistQueryOptions,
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

const RELEASE_PAGE_SIZE = 36

const releasesSearchSchema = z.object({
  kind: z.enum(['movie', 'tv']).optional().catch(undefined),
  tracker: z.string().optional().catch(undefined),
  months: z.union([z.literal(6), z.literal(12)]).optional().catch(undefined),
  wishlist: z.boolean().optional().catch(undefined),
})

export const Route = createFileRoute('/releases')({
  validateSearch: releasesSearchSchema,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(wishlistQueryOptions()),
      context.queryClient.ensureQueryData(releasesQueryOptions()),
    ]),
  head: () => ({
    meta: [{ title: 'Releases · Listarr' }],
  }),
  component: ReleasesPage,
})

function ReleasesPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()

  const { data: saved = [] } = useQuery(wishlistQueryOptions())
  const {
    data: releasesData,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery(releasesQueryOptions())

  const columns = useStore(uiStore, (s) => s.releaseColumns)
  const [visibleCount, setVisibleCount] = useState(RELEASE_PAGE_SIZE)
  const [checkingDates, setCheckingDates] = useState(false)
  const [metaVersion, setMetaVersion] = useState(0)

  useEffect(() => {
    hydrateDisplayPreferences()
  }, [])

  const kindFilter = search.kind
  const trackerFilter = search.tracker ?? ''
  const monthsFilter = search.months
  const wishlistOnly = Boolean(search.wishlist)

  const releaseSince = useMemo(
    () => (monthsFilter ? monthsAgoISODate(monthsFilter) : ''),
    [monthsFilter],
  )

  const trackerNames = useMemo(() => {
    const names = Array.from(
      new Set((releasesData?.sources ?? []).map((source) => source.name)),
    )
    names.sort((a, b) => a.localeCompare(b))
    return names
  }, [releasesData?.sources])

  const wishlistMatchIds = useMemo(() => {
    const set = new Set<string>()
    for (const item of releasesData?.items ?? []) {
      if (saved.some((title) => matchesWishlist(item, title))) {
        set.add(item.id)
      }
    }
    return set
  }, [releasesData?.items, saved])

  const getCachedMeta = (id: string) =>
    queryClient.getQueryData<RSSTitleMetadata>(queryKeys.releasePoster(id))

  const candidates = useMemo(() => {
    // Depend on metaVersion so resolved kinds/dates recompute immediately
    void metaVersion
    return (releasesData?.items ?? []).filter((item) => {
      const resolvedKind = item.kind || getCachedMeta(item.id)?.kind || ''
      if (kindFilter && resolvedKind !== kindFilter) return false
      if (trackerFilter && item.tracker !== trackerFilter) return false
      if (wishlistOnly && !wishlistMatchIds.has(item.id)) return false
      return true
    })
  }, [releasesData?.items, kindFilter, trackerFilter, wishlistOnly, wishlistMatchIds, metaVersion])

  // Batch-resolve missing TMDB release dates when a release window filter (6m / 1y) is active
  useEffect(() => {
    if (!releaseSince || candidates.length === 0) {
      setCheckingDates(false)
      return
    }
    const missing = candidates
      .filter((item) => queryClient.getQueryData(queryKeys.releasePoster(item.id)) === undefined)
      .map((item) => item.id)

    if (missing.length === 0) {
      setCheckingDates(false)
      return
    }

    let cancelled = false
    setCheckingDates(true)

    ;(async () => {
      try {
        for (let i = 0; i < missing.length; i += 12) {
          if (cancelled) return
          const batch = missing.slice(i, i + 12)
          const results = await getBatchReleasePostersFn({ data: { ids: batch } })
          if (cancelled) return
          for (const [id, meta] of Object.entries(results)) {
            if (meta) {
              queryClient.setQueryData(queryKeys.releasePoster(id), meta)
            } else {
              queryClient.setQueryData(queryKeys.releasePoster(id), {
                poster_path: '',
                release_date: '',
              })
            }
          }
          setMetaVersion((v) => v + 1)
        }
      } finally {
        if (!cancelled) setCheckingDates(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [releaseSince, candidates, queryClient])

  const today = localISODate()

  const matches = useMemo(() => {
    void metaVersion
    if (!releaseSince) return candidates
    return candidates.filter((item) => {
      const date = getCachedMeta(item.id)?.release_date
      return Boolean(date && date >= releaseSince && date <= today)
    })
  }, [candidates, releaseSince, today, metaVersion])

  const unknownDateCount = useMemo(() => {
    void metaVersion
    if (!releaseSince) return 0
    return candidates.filter((item) => !getCachedMeta(item.id)?.release_date).length
  }, [candidates, releaseSince, metaVersion])

  const updateSearch = (patch: Partial<z.infer<typeof releasesSearchSchema>>) => {
    setVisibleCount(RELEASE_PAGE_SIZE)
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

  const sources = releasesData?.sources ?? []
  const failedFeeds = releasesData?.failed ?? []
  const visibleItems = matches.slice(0, visibleCount)

  return (
    <section aria-labelledby="releases-heading" className="space-y-6">
      {/* Header & Filter Bar */}
      <div className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-surface/90 p-4 shadow-lg shadow-black/25 backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 id="releases-heading" className="text-2xl font-bold tracking-tight text-ink">
              Latest releases
            </h1>
            <p role="status" className="mt-0.5 text-sm text-ink-muted">
              {isLoading ? (
                'Loading releases…'
              ) : sources.length === 0 ? (
                'Add an RSS or Atom feed to monitor tracker releases.'
              ) : checkingDates ? (
                <span className="inline-flex items-center gap-1.5 text-accent">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  {matches.length} found · Verifying TMDB release dates…
                </span>
              ) : releaseSince ? (
                <>
                  {matches.length === 0
                    ? 'No releases match these filters'
                    : `${matches.length} ${matches.length === 1 ? 'release' : 'releases'}`}
                  {unknownDateCount > 0 ? ` · ${unknownDateCount} without verified date` : ''}
                </>
              ) : (
                `${matches.length} ${matches.length === 1 ? 'release' : 'releases'}`
              )}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => refetch()}
              disabled={isFetching}
              aria-label="Refresh RSS feeds"
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-surface-elevated px-3.5 text-sm font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${isFetching ? 'animate-spin text-accent' : 'text-ink-muted'}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => openRssSettings()}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-3.5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Manage feeds</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.06] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Kind group */}
            <div
              role="group"
              aria-label="Filter releases by type"
              className="inline-flex rounded-xl border border-white/10 bg-canvas p-0.5"
            >
              <button
                type="button"
                aria-pressed={!kindFilter}
                onClick={() => updateSearch({ kind: undefined })}
                className={`h-8 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  !kindFilter
                    ? 'bg-surface-elevated text-accent'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={kindFilter === 'movie'}
                onClick={() => updateSearch({ kind: 'movie' })}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  kindFilter === 'movie'
                    ? 'bg-surface-elevated text-accent'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                Films
              </button>
              <button
                type="button"
                aria-pressed={kindFilter === 'tv'}
                onClick={() => updateSearch({ kind: 'tv' })}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  kindFilter === 'tv'
                    ? 'bg-surface-elevated text-accent'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Tv className="h-3.5 w-3.5" aria-hidden="true" />
                Shows
              </button>
            </div>

            {/* Tracker select */}
            <label className="inline-flex items-center">
              <span className="sr-only">Filter by tracker</span>
              <select
                value={trackerFilter}
                onChange={(e) => updateSearch({ tracker: e.target.value || undefined })}
                className="h-9 rounded-xl border border-white/10 bg-surface-elevated px-3 text-xs font-medium text-ink"
              >
                <option value="">All trackers</option>
                {trackerNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>

            {/* Release date window */}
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
                        ? 'border-accent/60 bg-accent/15 text-accent'
                        : 'border-white/10 bg-surface-elevated text-ink-secondary hover:border-white/20 hover:text-ink'
                    }`}
                  >
                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{m === 6 ? '6 months' : '1 year'}</span>
                  </button>
                )
              })}
            </div>

            {/* On wishlist toggle */}
            <button
              type="button"
              aria-pressed={wishlistOnly}
              onClick={() => updateSearch({ wishlist: wishlistOnly ? undefined : true })}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors ${
                wishlistOnly
                  ? 'border-released-border bg-released-bg text-released-ink'
                  : 'border-white/10 bg-surface-elevated text-ink-secondary hover:border-white/20 hover:text-ink'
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
              className="h-9 rounded-xl border border-white/10 bg-surface-elevated px-2.5 text-xs font-medium text-ink"
            >
              <option value="4">4 / row</option>
              <option value="5">5 / row</option>
              <option value="6">6 / row</option>
            </select>
          </label>
        </div>
      </div>

      {/* Error / Failed feed notice */}
      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-ink"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error instanceof Error ? error.message : 'Failed to load releases.'}</span>
        </div>
      ) : null}

      {failedFeeds.length > 0 ? (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-upcoming-border bg-upcoming-bg px-4 py-3 text-sm text-upcoming-ink"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Could not refresh {failedFeeds.join(', ')}. Showing last cached releases.
          </span>
        </div>
      ) : null}

      {/* Empty states or Grid */}
      {sources.length === 0 && !isLoading ? (
        <div className="flex min-h-[20rem] flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-surface px-6 py-12 text-center">
          <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-accent/25 bg-accent/10 text-accent">
            <Rss className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            No RSS feeds configured
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-ink-muted">
            Paste your tracker RSS or Atom links to automatically track new film & TV releases and
            cross-match them against your wishlist.
          </p>
          <button
            type="button"
            onClick={() => openRssSettings()}
            className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add an RSS feed</span>
          </button>
        </div>
      ) : matches.length === 0 && !isLoading ? (
        <div className="flex min-h-[16rem] flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-surface px-6 py-10 text-center">
          <h2 className="text-lg font-semibold text-ink">No matching releases</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Try clearing the tracker, type, or date window filters.
          </p>
        </div>
      ) : (
        <>
          <ul className="poster-grid" data-columns={columns}>
            {visibleItems.map((item, idx) => (
              <ReleaseCard
                key={item.id}
                item={item}
                onWishlist={wishlistMatchIds.has(item.id)}
                priority={idx < columns * 2}
              />
            ))}
          </ul>

          {matches.length > visibleCount ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + RELEASE_PAGE_SIZE)}
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/10 bg-surface-elevated px-5 text-sm font-semibold text-ink transition-colors hover:border-accent/40 hover:bg-surface-hover"
              >
                Show more releases ({matches.length - visibleCount} remaining)
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
