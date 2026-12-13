import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-store'
import { AlertCircle, Check, ChevronLeft, ChevronRight, Loader2, Plus, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { displayTitle, languageName, releaseYear, titleKey } from '../lib/format'
import { queryKeys, tmdbSearchQueryOptions, wishlistQueryOptions } from '../lib/query-options'
import { closeTmdbLookup, pushToast, uiStore } from '../lib/ui-store'
import { addTitleFn } from '../server/functions'
import type { Title } from '../types/media'
import { Modal } from './ui/Modal'
import { Poster } from './ui/Poster'

export function TmdbLookupModal() {
  const open = useStore(uiStore, (s) => s.tmdbLookupOpen)
  const initialQuery = useStore(uiStore, (s) => s.tmdbLookupInitialQuery)

  const [inputValue, setInputValue] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [page, setPage] = useState(1)
  const [pendingKeys, setPendingKeys] = useState<Set<string>>(() => new Set())
  const inputRef = useRef<HTMLInputElement>(null)
  const queryClient = useQueryClient()

  useEffect(() => {
    if (open) {
      setInputValue(initialQuery)
      setSubmittedQuery(initialQuery.trim())
      setPage(1)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open, initialQuery])

  const { data: saved = [] } = useQuery(wishlistQueryOptions())
  const savedKeys = new Set(saved.map(titleKey))

  const { data, isLoading, isFetching, error } = useQuery({
    ...tmdbSearchQueryOptions(submittedQuery, page),
    enabled: open && submittedQuery.length > 0,
  })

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
    setPage(1)
  }

  return (
    <Modal
      open={open}
      onClose={closeTmdbLookup}
      title="Search TMDB"
      subtitle="Find films or TV shows by title, IMDb ID (tt…), TMDB ID, or title:1917."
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
              className="h-11 w-full rounded-xl border border-white/10 bg-canvas pr-3 pl-9 text-sm text-ink placeholder:text-ink-muted focus:border-accent/70 focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={!inputValue.trim() || isFetching}
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-45"
          >
            {isFetching ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-4 w-4" aria-hidden="true" />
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
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
            <span>Searching TMDB…</span>
          </div>
        ) : data ? (
          <>
            <p role="status" className="text-xs font-medium text-ink-muted">
              {data.titles.length > 0
                ? `${data.titles.length} ${data.titles.length === 1 ? 'result' : 'results'}`
                : data.total_pages > 1
                  ? 'No films or TV shows on this page.'
                  : 'No films or TV shows found.'}
            </p>

            {data.titles.length > 0 ? (
              <ul className="divide-y divide-white/[0.06]">
                {data.titles.map((item) => {
                  const key = titleKey(item)
                  const alreadyAdded = savedKeys.has(key)
                  const isAdding = pendingKeys.has(key)
                  const title = displayTitle(item)
                  const meta = [
                    item.media_type === 'movie' ? 'Film' : 'TV show',
                    releaseYear(item.release_date) || 'Year unknown',
                    languageName(item.original_language),
                  ].join(' · ')

                  return (
                    <li
                      key={key}
                      className="flex items-center gap-3.5 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="w-11 shrink-0 overflow-hidden rounded-lg border border-white/10">
                        <Poster path={item.poster_path} size="w92" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-ink">{title}</p>
                        <p className="mt-0.5 truncate text-xs text-ink-muted">{meta}</p>
                      </div>
                      <button
                        type="button"
                        disabled={alreadyAdded || isAdding}
                        onClick={() => addMutation.mutate(item)}
                        aria-label={`${alreadyAdded ? 'Added' : 'Add'} ${title}`}
                        className={`inline-flex h-9 min-w-[5.25rem] shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                          alreadyAdded
                            ? 'border-released-border bg-released-bg text-released-ink opacity-90'
                            : 'border-white/12 bg-surface-elevated text-ink hover:border-accent/50 hover:text-accent'
                        }`}
                      >
                        {alreadyAdded ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Added</span>
                          </>
                        ) : isAdding ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            <span>Adding…</span>
                          </>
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
            ) : null}

            {data.total_pages > 1 ? (
              <div className="flex items-center justify-between border-t border-white/[0.08] pt-3">
                <button
                  type="button"
                  disabled={page <= 1 || isFetching}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-3 text-xs font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  Previous
                </button>
                <span className="font-mono text-xs text-ink-muted">
                  Page {data.page} of {data.total_pages}
                </span>
                <button
                  type="button"
                  disabled={page >= data.total_pages || isFetching}
                  onClick={() => setPage((p) => Math.min(data.total_pages, p + 1))}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-3 text-xs font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <p className="py-6 text-center text-sm text-ink-muted">
            Type a film or TV show name, IMDb ID, or TMDB ID above and press Enter.
          </p>
        )}
      </div>
    </Modal>
  )
}
