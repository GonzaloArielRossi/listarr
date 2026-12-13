import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useStore } from '@tanstack/react-store'
import { Film, LayoutGrid, List, Plus, RotateCcw, Search } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { InfiniteScrollSentinel } from '../components/ui/InfiniteScrollSentinel'
import { WishlistCard } from '../components/WishlistCard'
import { languageName, matchesWishlist, titleKey } from '../lib/format'
import {
  currentUserQueryOptions,
  queryKeys,
  releasesQueryOptions,
  wishlistInfiniteQueryOptions,
} from '../lib/query-options'
import {
  type GridColumns,
  hydrateDisplayPreferences,
  openTmdbLookup,
  setWishlistDisplay,
  uiStore,
} from '../lib/ui-store'
import { getBatchAvailabilityFn } from '../server/functions'

const WishlistTable = lazy(() =>
  import('../components/WishlistTable').then((m) => ({ default: m.WishlistTable })),
)

const wishlistSearchSchema = z.object({
  q: z.string().optional().catch(undefined),
  kind: z.enum(['movie', 'tv']).optional().catch(undefined),
  lang: z.string().optional().catch(undefined),
  sort: z.enum(['recent', 'title', 'year']).optional().catch(undefined),
})

export const Route = createFileRoute('/')({
  validateSearch: wishlistSearchSchema,
  beforeLoad: async ({ context, location }) => {
    const user = await context.queryClient.ensureQueryData(currentUserQueryOptions())
    if (!user) {
      throw redirect({ to: '/login', search: { redirect: location.href } })
    }
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    context.queryClient.ensureInfiniteQueryData(wishlistInfiniteQueryOptions(deps)),
  head: () => ({
    meta: [{ title: 'Wishlist · Listarr' }],
  }),
  component: WishlistPage,
})

function WishlistPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Local immediate input state so typing is instant with zero URL-sync lag
  const [inputQuery, setInputQuery] = useState(search.q ?? '')
  useEffect(() => {
    setInputQuery(search.q ?? '')
  }, [search.q])

  useEffect(() => {
    const trimmed = inputQuery
    if (trimmed === (search.q ?? '')) return
    const timer = window.setTimeout(() => {
      navigate({
        search: (prev) => {
          const next = { ...prev, q: trimmed || undefined }
          if (!next.q) delete next.q
          return next
        },
        replace: true,
      })
    }, 150)
    return () => window.clearTimeout(timer)
  }, [inputQuery, search.q, navigate])

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
  } = useInfiniteQuery(
    wishlistInfiniteQueryOptions({
      q: search.q,
      kind: search.kind,
      lang: search.lang,
      sort: search.sort,
    }),
  )

  const { data: releasesData } = useQuery(releasesQueryOptions())

  const columns = useStore(uiStore, (s) => s.wishlistColumns)
  const viewMode = useStore(uiStore, (s) => s.wishlistViewMode)

  useEffect(() => {
    hydrateDisplayPreferences()
  }, [])

  // Keyboard shortcut `/` focuses wishlist filter
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement) &&
        !(event.target instanceof HTMLSelectElement)
      ) {
        event.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const items = useMemo(
    () => data?.pages.flatMap((page) => page.items) ?? [],
    [data?.pages],
  )
  const firstPage = data?.pages[0]
  const totalCount = firstPage?.totalCount ?? 0
  const filteredCount = firstPage?.filteredCount ?? 0
  const movieCount = firstPage?.movieCount ?? 0
  const tvCount = firstPage?.tvCount ?? 0
  const languageOptions = firstPage?.languages ?? []

  // Batch-fetch availability for newly loaded pages in 1 single RPC call per page
  const requestedAvailRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (items.length === 0) return
    const missing = items.filter((item) => {
      const key = titleKey(item)
      if (requestedAvailRef.current.has(key)) return false
      if (queryClient.getQueryData(queryKeys.titleAvailability(item.media_type, item.id))) {
        requestedAvailRef.current.add(key)
        return false
      }
      return true
    })
    if (missing.length === 0) return

    const batch = missing.slice(0, 36)
    for (const item of batch) requestedAvailRef.current.add(titleKey(item))

    let cancelled = false
    getBatchAvailabilityFn({
      data: {
        items: batch.map((item) => ({ kind: item.media_type, id: item.id })),
      },
    })
      .then((results) => {
        if (cancelled) return
        for (const item of batch) {
          const val = results[titleKey(item)]
          if (val) {
            queryClient.setQueryData(
              queryKeys.titleAvailability(item.media_type, item.id),
              val,
            )
          }
        }
      })
      .catch(() => {
        for (const item of batch) requestedAvailRef.current.delete(titleKey(item))
      })

    return () => {
      cancelled = true
    }
  }, [items, queryClient])

  const inFeedKeys = useMemo(() => {
    const set = new Set<string>()
    const releaseItems = releasesData?.items
    if (!releaseItems || releaseItems.length === 0) return set
    for (const item of items) {
      if (releaseItems.some((rel) => matchesWishlist(rel, item))) {
        set.add(titleKey(item))
      }
    }
    return set
  }, [items, releasesData?.items])

  const kindFilter = search.kind
  const langFilter = search.lang ?? ''
  const sortBy = search.sort ?? 'recent'
  const hasFilters = Boolean((search.q || '').trim() || kindFilter || langFilter)

  const updateSearch = (patch: Partial<z.infer<typeof wishlistSearchSchema>>) => {
    navigate({
      search: (prev) => {
        const next = { ...prev, ...patch }
        if (!next.q) delete next.q
        if (!next.kind) delete next.kind
        if (!next.lang) delete next.lang
        if (!next.sort || next.sort === 'recent') delete next.sort
        return next
      },
      replace: true,
    })
  }

  return (
    <section aria-labelledby="wishlist-heading" className="space-y-6">
      <h1 id="wishlist-heading" className="sr-only">
        Wishlist
      </h1>

      {/* Clean Minimal Control Bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Search & Type Segmented Control */}
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault()
              const trimmed = inputQuery.trim()
              if (trimmed) openTmdbLookup(trimmed)
            }}
            className="flex flex-1 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface p-1 transition-colors focus-within:border-white/[0.22] sm:max-w-md"
          >
            <label className="relative flex flex-1 items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-4 w-4 text-ink-muted"
                aria-hidden="true"
              />
              <span className="sr-only">Filter wishlist or search TMDB</span>
              <input
                ref={searchInputRef}
                type="search"
                value={inputQuery}
                onChange={(e) => setInputQuery(e.target.value)}
                placeholder="Filter or search TMDB…"
                maxLength={256}
                autoComplete="off"
                className="h-8 w-full bg-transparent pr-2 pl-8 text-sm text-ink placeholder:text-ink-muted focus:outline-none"
              />
            </label>
            {inputQuery.trim() ? (
              <button
                type="submit"
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-accent px-2.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>TMDB</span>
              </button>
            ) : null}
          </form>

          {/* Segmented Type Filter */}
          <div
            role="group"
            aria-label="Filter by title type"
            className="inline-flex rounded-xl border border-white/[0.08] bg-surface p-1"
          >
            <button
              type="button"
              aria-pressed={!kindFilter}
              onClick={() => updateSearch({ kind: undefined })}
              className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors ${
                !kindFilter
                  ? 'bg-white/[0.1] text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              All <span className="ml-0.5 font-mono opacity-65">{totalCount}</span>
            </button>
            <button
              type="button"
              aria-pressed={kindFilter === 'movie'}
              onClick={() => updateSearch({ kind: kindFilter === 'movie' ? undefined : 'movie' })}
              className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors ${
                kindFilter === 'movie'
                  ? 'bg-white/[0.1] text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Films <span className="ml-0.5 font-mono opacity-65">{movieCount}</span>
            </button>
            <button
              type="button"
              aria-pressed={kindFilter === 'tv'}
              onClick={() => updateSearch({ kind: kindFilter === 'tv' ? undefined : 'tv' })}
              className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors ${
                kindFilter === 'tv'
                  ? 'bg-white/[0.1] text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Shows <span className="ml-0.5 font-mono opacity-65">{tvCount}</span>
            </button>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center">
            <span className="sr-only">Original language</span>
            <select
              value={langFilter}
              onChange={(e) => updateSearch({ lang: e.target.value || undefined })}
              className="h-9 rounded-xl border border-white/[0.08] bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
            >
              <option value="">All languages</option>
              {languageOptions.map((code) => (
                <option key={code} value={code}>
                  {languageName(code)}
                </option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center">
            <span className="sr-only">Sort titles</span>
            <select
              value={sortBy}
              onChange={(e) =>
                updateSearch({
                  sort: e.target.value as 'recent' | 'title' | 'year',
                })
              }
              className="h-9 rounded-xl border border-white/[0.08] bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
            >
              <option value="recent">Recently added</option>
              <option value="title">Title A–Z</option>
              <option value="year">Newest year</option>
            </select>
          </label>

          {viewMode === 'grid' ? (
            <label className="inline-flex items-center">
              <span className="sr-only">Cards per row</span>
              <select
                value={String(columns)}
                onChange={(e) =>
                  setWishlistDisplay({
                    wishlistColumns: Number(e.target.value) as GridColumns,
                  })
                }
                className="h-9 rounded-xl border border-white/[0.08] bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
              >
                <option value="4">4 cols</option>
                <option value="5">5 cols</option>
                <option value="6">6 cols</option>
              </select>
            </label>
          ) : null}

          <div
            role="group"
            aria-label="View layout"
            className="inline-flex rounded-xl border border-white/[0.08] bg-surface p-0.5"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'grid'}
              aria-label="Grid view"
              onClick={() => setWishlistDisplay({ wishlistViewMode: 'grid' })}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                viewMode === 'grid'
                  ? 'bg-white/[0.1] text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'list'}
              aria-label="Table view"
              onClick={() => setWishlistDisplay({ wishlistViewMode: 'list' })}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                viewMode === 'list'
                  ? 'bg-white/[0.1] text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {hasFilters ? (
            <button
              type="button"
              onClick={() => {
                setInputQuery('')
                updateSearch({ q: undefined, kind: undefined, lang: undefined })
              }}
              aria-label="Reset filters"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface px-2.5 text-xs font-medium text-ink-muted transition-colors hover:text-ink"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Results */}
      {isLoading ? (
        <ul className="poster-grid" data-columns={columns} aria-busy="true">
          {Array.from({ length: 12 }).map((_, i) => (
            <li key={i} className="space-y-2.5">
              <div className="aspect-[2/3] animate-pulse rounded-xl bg-surface-elevated" />
              <div className="h-3.5 w-3/4 animate-pulse rounded bg-surface-elevated" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-surface-elevated" />
            </li>
          ))}
        </ul>
      ) : items.length === 0 ? (
        <div className="flex min-h-[20rem] flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-surface px-6 py-12 text-center">
          <div className="mb-4 grid h-12 w-12 place-items-center rounded-xl border border-white/10 bg-surface-elevated text-ink-secondary">
            <Film className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">
            {totalCount > 0 ? 'No matching titles' : 'Your wishlist is empty'}
          </h2>
          <p className="mt-1 max-w-sm text-sm text-ink-muted">
            {totalCount > 0
              ? 'Try clearing your filters or search TMDB to add this title.'
              : 'Search TMDB by title, IMDb ID, or TMDB ID to add your first film or TV show.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {totalCount > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setInputQuery('')
                  updateSearch({ q: undefined, kind: undefined, lang: undefined })
                  searchInputRef.current?.focus()
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-3.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-hover"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear filters</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => openTmdbLookup(inputQuery.trim())}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{inputQuery.trim() ? `Search TMDB for “${inputQuery.trim()}”` : 'Search TMDB'}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {viewMode === 'list' ? (
            <Suspense
              fallback={
                <div className="h-64 animate-pulse rounded-xl border border-white/[0.08] bg-surface" />
              }
            >
              <WishlistTable items={items} inFeedKeys={inFeedKeys} />
            </Suspense>
          ) : (
            <ul className="poster-grid" data-columns={columns}>
              {items.map((item, index) => (
                <WishlistCard
                  key={titleKey(item)}
                  item={item}
                  inFeed={inFeedKeys.has(titleKey(item))}
                  priority={index < columns * 2}
                />
              ))}
            </ul>
          )}

          <InfiniteScrollSentinel
            hasNextPage={Boolean(hasNextPage)}
            isFetchingNextPage={isFetchingNextPage}
            fetchNextPage={fetchNextPage}
            loadedCount={items.length}
            totalCount={filteredCount}
            label="titles"
          />
        </>
      )}
    </section>
  )
}
