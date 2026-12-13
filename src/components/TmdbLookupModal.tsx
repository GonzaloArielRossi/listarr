import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-store'
import { AlertCircle, Check, Loader2, Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { displayTitle, languageName, releaseYear, titleKey } from '../lib/format'
import {
  queryKeys,
  tmdbSearchInfiniteQueryOptions,
  wishlistQueryOptions,
} from '../lib/query-options'
import { closeTmdbLookup, pushToast, uiStore } from '../lib/ui-store'
import { addTitleFn } from '../server/functions'
import type { Title } from '../types/media'
import { InfiniteScrollSentinel } from './ui/InfiniteScrollSentinel'
import { Modal } from './ui/Modal'
import { Poster } from './ui/Poster'

export function TmdbLookupModal() {
  const open = useStore(uiStore, (s) => s.tmdbLookupOpen)
  const initialQuery = useStore(uiStore, (s) => s.tmdbLookupInitialQuery)

  const [inputValue, setInputValue] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [pendingKeys, setPendingKeys] = useState<Set<string>>(() => new Set())
  const inputRef = useRef<HTMLInputElement>(null)
  const queryClient = useQueryClient()

  useEffect(() => {
    if (open) {
      setInputValue(initialQuery)
      setSubmittedQuery(initialQuery.trim())
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open, initialQuery])

  const { data: saved = [] } = useQuery(wishlistQueryOptions())
  const savedKeys = useMemo(() => new Set(saved.map(titleKey)), [saved])

  const {
    data,
    isLoading,
    isFetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    error,
  } = useInfiniteQuery({
    ...tmdbSearchInfiniteQueryOptions(submittedQuery),
    enabled: open && submittedQuery.length > 0,
  })

  const results = useMemo(() => {
    const seen = new Set<string>()
    const out: Title[] = []
    for (const page of data?.pages ?? []) {
      for (const item of page.titles) {
        const key = titleKey(item)
        if (!seen.has(key)) {
          seen.add(key)
          out.push(item)
        }
      }
    }
    return out
  }, [data?.pages])

  const addMutation = useMutation({
    mutationFn: (item: Title) =>
      addTitleFn({ data: { id: item.id, media_type: item.media_type } }),
    onMutate: (item) => {
      const key = titleKey(item)
      setPendingKeys((prev) => new Set(prev).add(key))
    },
    onSuccess: (result) => {
      queryClient.setQueryData<Title[]>(queryKeys.wishlist, (prev = []) => {
        const key = titleKey(result.title)
        if (prev.some((t) => titleKey(t) === key)) return prev
        return [result.title, ...prev]
      })
      queryClient.invalidateQueries({ queryKey: ['wishlist', 'pages'] })
      pushToast(`Added ${displayTitle(result.title)} to wishlist.`, 'success')
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Could not add title.', 'error')
    },
    onSettled: (_data, _err, item) => {
      const key = titleKey(item)
      setPendingKeys((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    },
  })

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = inputValue.trim()
    if (!trimmed) return
    setSubmittedQuery(trimmed)
  }

  return (
    <Modal
      open={open}
      onClose={closeTmdbLookup}
      title="Search TMDB"
      subtitle="Title, IMDb ID (tt…), TMDB ID, or title:1917."
      size="lg"
    >
      <div className="space-y-4">
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <label className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <span className="sr-only">TMDB search query</span>
            <input
              ref={inputRef}
              type="search"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="e.g. Anatomy of a Fall, tt0133093, or 603"
              maxLength={256}
              autoComplete="off"
              className="h-10 w-full rounded-xl border border-white/10 bg-canvas pr-3 pl-9 text-sm text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={!inputValue.trim() || isFetching}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-45"
          >
            {isFetching && !isFetchingNextPage ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Search</span>
          </button>
        </form>

        {error ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-danger-border bg-danger-bg px-3.5 py-2.5 text-sm text-danger-ink"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error instanceof Error ? error.message : 'TMDB search failed.'}</span>
          </div>
        ) : null}

        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-ink" aria-hidden="true" />
            <span>Searching TMDB…</span>
          </div>
        ) : submittedQuery ? (
          <>
            {results.length === 0 ? (
              <p className="py-8 text-center text-sm text-ink-muted">
                No films or TV shows found for “{submittedQuery}”.
              </p>
            ) : (
              <>
                <ul className="divide-y divide-white/[0.06]">
                  {results.map((item) => {
                    const key = titleKey(item)
                    const alreadyAdded = savedKeys.has(key)
                    const isAdding = pendingKeys.has(key)
                    const title = displayTitle(item)
                    const meta = [
                      item.media_type === 'movie' ? 'Film' : 'Series',
                      releaseYear(item.release_date) || 'TBA',
                      languageName(item.original_language),
                    ].join(' · ')

                    return (
                      <li
                        key={key}
                        className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
                      >
                        <div className="w-10 shrink-0 overflow-hidden rounded-lg border border-white/10">
                          <Poster path={item.poster_path} size="w92" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink">{title}</p>
                          <p className="mt-0.5 truncate text-xs text-ink-muted">{meta}</p>
                        </div>
                        <button
                          type="button"
                          disabled={alreadyAdded || isAdding}
                          onClick={() => addMutation.mutate(item)}
                          aria-label={`${alreadyAdded ? 'Added' : 'Add'} ${title}`}
                          className={`inline-flex h-8 min-w-[4.75rem] shrink-0 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                            alreadyAdded
                              ? 'border-released-border bg-released-bg text-released-ink'
                              : 'border-white/10 bg-surface-elevated text-ink hover:border-white/25 hover:bg-surface-hover'
                          }`}
                        >
                          {alreadyAdded ? (
                            <>
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Added</span>
                            </>
                          ) : isAdding ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Add</span>
                            </>
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>

                <InfiniteScrollSentinel
                  hasNextPage={Boolean(hasNextPage)}
                  isFetchingNextPage={isFetchingNextPage}
                  fetchNextPage={fetchNextPage}
                  loadedCount={results.length}
                  totalCount={results.length}
                  label="results"
                />
              </>
            )}
          </>
        ) : (
          <p className="py-8 text-center text-sm text-ink-muted">
            Type a film or TV show name, IMDb ID, or TMDB ID above and press Enter.
          </p>
        )}
      </div>
    </Modal>
  )
}
