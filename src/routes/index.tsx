import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useStore } from '@tanstack/react-store'
import {
  Clapperboard,
  Film,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Tv,
} from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef } from 'react'
import { z } from 'zod'
import { WishlistCard } from '../components/WishlistCard'

const WishlistTable = lazy(() =>
  import('../components/WishlistTable').then((m) => ({ default: m.WishlistTable })),
)
import {
  displayTitle,
  languageKey,
  languageName,
  matchesWishlist,
  normalizeText,
  releaseYear,
  titleKey,
} from '../lib/format'
import { releasesQueryOptions, wishlistQueryOptions } from '../lib/query-options'
import {
  type GridColumns,
  hydrateDisplayPreferences,
  openTmdbLookup,
  setWishlistDisplay,
  uiStore,
} from '../lib/ui-store'

const wishlistSearchSchema = z.object({
  q: z.string().optional().catch(undefined),
  kind: z.enum(['movie', 'tv']).optional().catch(undefined),
  lang: z.string().optional().catch(undefined),
  sort: z.enum(['recent', 'title', 'year']).optional().catch(undefined),
})

export const Route = createFileRoute('/')({
  validateSearch: wishlistSearchSchema,
  loader: ({ context }) => context.queryClient.ensureQueryData(wishlistQueryOptions()),
  head: () => ({
    meta: [{ title: 'Wishlist · Listarr' }],
  }),
  component: WishlistPage,
})

function WishlistPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const searchInputRef = useRef<HTMLInputElement>(null)

  const { data: saved } = useSuspenseQuery(wishlistQueryOptions())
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

  const languageOptions = useMemo(() => {
    const codes = Array.from(new Set(saved.map(languageKey)))
    codes.sort((a, b) => languageName(a).localeCompare(languageName(b)))
    return codes
  }, [saved])

  const inFeedKeys = useMemo(() => {
    const set = new Set<string>()
    const releaseItems = releasesData?.items
    if (!releaseItems || releaseItems.length === 0) return set
    for (const item of saved) {
      if (releaseItems.some((rel) => matchesWishlist(rel, item))) {
        set.add(titleKey(item))
      }
    }
    return set
  }, [saved, releasesData?.items])

  const query = search.q ?? ''
  const kindFilter = search.kind
  const langFilter = search.lang ?? ''
  const sortBy = search.sort ?? 'recent'

  const filtered = useMemo(() => {
    const normalized = normalizeText(query.trim())
    const list = saved.filter((item) => {
      if (kindFilter && item.media_type !== kindFilter) return false
      if (langFilter && languageKey(item) !== langFilter) return false
      if (normalized) {
        const haystacks = [item.title, item.original_title, String(item.id), item.imdb_id || '']
        if (!haystacks.some((val) => normalizeText(val).includes(normalized))) return false
      }
      return true
    })

    if (sortBy === 'title') {
      return [...list].sort((a, b) => displayTitle(a).localeCompare(displayTitle(b)))
    }
    if (sortBy === 'year') {
      return [...list].sort((a, b) =>
        releaseYear(b.release_date).localeCompare(releaseYear(a.release_date)),
      )
    }
    return list
  }, [saved, query, kindFilter, langFilter, sortBy])

  const movieCount = useMemo(
    () => saved.filter((item) => item.media_type === 'movie').length,
    [saved],
  )
  const tvCount = saved.length - movieCount
  const hasFilters = Boolean(query.trim() || kindFilter || langFilter)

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

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-surface/90 p-3.5 shadow-lg shadow-black/25 backdrop-blur-sm">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          {/* Search wishlist or trigger TMDB search */}
          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault()
              const trimmed = query.trim()
              if (trimmed) openTmdbLookup(trimmed)
            }}
            className="flex flex-1 items-center gap-2 rounded-xl border border-white/10 bg-canvas/80 p-1.5 transition-colors focus-within:border-accent/70"
          >
            <label className="relative flex flex-1 items-center">
              <Search
                className="pointer-events-none absolute left-3 h-4 w-4 text-ink-muted"
                aria-hidden="true"
              />
              <span className="sr-only">Search wishlist or TMDB by title or ID</span>
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => updateSearch({ q: e.target.value })}
                placeholder="Filter wishlist or search TMDB by title, IMDb, or TMDB ID…"
                maxLength={256}
                autoComplete="off"
                className="h-9 w-full bg-transparent pr-2 pl-9 text-sm text-ink placeholder:text-ink-muted focus:outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={!query.trim()}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-45"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Search TMDB</span>
            </button>
          </form>

          {/* Media Type Filter Pills */}
          <div
            role="group"
            aria-label="Filter by title type"
            className="flex items-center gap-1.5"
          >
            <button
              type="button"
              aria-pressed={kindFilter === 'movie'}
              onClick={() => updateSearch({ kind: kindFilter === 'movie' ? undefined : 'movie' })}
              className={`inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3.5 text-sm font-medium transition-colors lg:flex-initial ${
                kindFilter === 'movie'
                  ? 'border-accent/60 bg-accent/15 text-accent'
                  : 'border-white/10 bg-surface-elevated text-ink-secondary hover:border-white/20 hover:text-ink'
              }`}
            >
              <Clapperboard className="h-4 w-4" aria-hidden="true" />
              <span>Films</span>
              <span className="font-mono text-xs opacity-70">{movieCount}</span>
            </button>
            <button
              type="button"
              aria-pressed={kindFilter === 'tv'}
              onClick={() => updateSearch({ kind: kindFilter === 'tv' ? undefined : 'tv' })}
              className={`inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3.5 text-sm font-medium transition-colors lg:flex-initial ${
                kindFilter === 'tv'
                  ? 'border-accent/60 bg-accent/15 text-accent'
                  : 'border-white/10 bg-surface-elevated text-ink-secondary hover:border-white/20 hover:text-ink'
              }`}
            >
              <Tv className="h-4 w-4" aria-hidden="true" />
              <span>Shows</span>
              <span className="font-mono text-xs opacity-70">{tvCount}</span>
            </button>
          </div>
        </div>

        {/* Secondary Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.06] pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative inline-flex items-center">
              <span className="sr-only">Original language</span>
              <SlidersHorizontal
                className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-ink-muted"
                aria-hidden="true"
              />
              <select
                value={langFilter}
                onChange={(e) => updateSearch({ lang: e.target.value || undefined })}
                className="h-9 rounded-lg border border-white/10 bg-surface-elevated pr-7 pl-8 text-xs font-medium text-ink transition-colors hover:border-white/20"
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
                className="h-9 rounded-lg border border-white/10 bg-surface-elevated px-3 text-xs font-medium text-ink transition-colors hover:border-white/20"
              >
                <option value="recent">Recently added</option>
                <option value="title">Title A–Z</option>
                <option value="year">Newest release</option>
              </select>
            </label>

            {hasFilters ? (
              <button
                type="button"
                onClick={() => updateSearch({ q: undefined, kind: undefined, lang: undefined })}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2.5 text-xs font-medium text-ink-muted transition-colors hover:text-ink"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset</span>
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <p aria-live="polite" className="mr-1 font-mono text-xs text-ink-muted">
              {filtered.length === saved.length
                ? `${saved.length} ${saved.length === 1 ? 'title' : 'titles'}`
                : `${filtered.length} of ${saved.length}`}
            </p>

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
                  className="h-9 rounded-lg border border-white/10 bg-surface-elevated px-2.5 text-xs font-medium text-ink"
                >
                  <option value="4">4 / row</option>
                  <option value="5">5 / row</option>
                  <option value="6">6 / row</option>
                </select>
              </label>
            ) : null}

            <div
              role="group"
              aria-label="View layout"
              className="inline-flex rounded-lg border border-white/10 bg-canvas p-0.5"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'grid'}
                aria-label="Grid view"
                onClick={() => setWishlistDisplay({ wishlistViewMode: 'grid' })}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-surface-elevated text-accent'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <LayoutGrid className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                aria-label="Table list view"
                onClick={() => setWishlistDisplay({ wishlistViewMode: 'list' })}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                  viewMode === 'list'
                    ? 'bg-surface-elevated text-accent'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <List className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="flex min-h-[22rem] flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-gradient-to-b from-surface-elevated/50 to-surface px-6 py-12 text-center">
          <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-accent/25 bg-accent/10 text-accent">
            <Film className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            {saved.length > 0 ? 'No matching titles' : 'Your wishlist is empty'}
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-ink-muted">
            {saved.length > 0
              ? 'Try adjusting your filters or search TMDB to add this title.'
              : 'Search TMDB by title, IMDb ID, or TMDB ID to start building your film & TV wishlist.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            {saved.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  updateSearch({ q: undefined, kind: undefined, lang: undefined })
                  searchInputRef.current?.focus()
                }}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-surface-elevated px-4 text-sm font-semibold text-ink transition-colors hover:bg-surface-hover"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Clear filters</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => openTmdbLookup(query.trim())}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              <span>{query.trim() ? `Search TMDB for “${query.trim()}”` : 'Search TMDB'}</span>
            </button>
          </div>
        </div>
      ) : viewMode === 'list' ? (
        <Suspense
          fallback={
            <div className="h-64 animate-pulse rounded-2xl border border-white/[0.08] bg-surface" />
          }
        >
          <WishlistTable items={filtered} inFeedKeys={inFeedKeys} />
        </Suspense>
      ) : (
        <ul className="poster-grid" data-columns={columns}>
          {filtered.map((item, index) => (
            <WishlistCard
              key={titleKey(item)}
              item={item}
              inFeed={inFeedKeys.has(titleKey(item))}
              priority={index < columns * 2}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
