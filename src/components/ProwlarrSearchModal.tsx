import { useQuery } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-store'
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from '@tanstack/react-table'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  ExternalLink,
  Filter,
  Loader2,
  Search,
  Settings,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  alternateTitle,
  displayTitle,
  formatBytes,
  formatCount,
  validImdbId,
} from '../lib/format'
import { currentUserQueryOptions, prowlarrSearchQueryOptions } from '../lib/query-options'
import {
  closeProwlarrSearch,
  openProwlarrSettings,
  uiStore,
} from '../lib/ui-store'
import type { MediaKind, Title, TrackerResult } from '../types/media'
import { Modal } from './ui/Modal'

const columnHelper = createColumnHelper<TrackerResult>()

interface ActiveSearchState {
  kind: MediaKind
  q: string
  match?: 'title'
  imdb?: string
  tmdb?: string
  tvdb?: string
  alternate?: string
}

function initialSearchFor(item: Title | null): ActiveSearchState | null {
  if (!item) return null
  return {
    kind: item.media_type,
    q: displayTitle(item),
    match: 'title',
  }
}

export function ProwlarrSearchModal() {
  'use no memo'

  const item = useStore(uiStore, (s) => s.prowlarrSearchTitle)
  const open = Boolean(item)
  const { data: me } = useQuery(currentUserQueryOptions())
  const isAdmin = me?.role === 'admin'

  const [queryInput, setQueryInput] = useState(() => (item ? displayTitle(item) : ''))
  const [activeSearch, setActiveSearch] = useState<ActiveSearchState | null>(() =>
    initialSearchFor(item),
  )

  const [sorting, setSorting] = useState<SortingState>([{ id: 'seeders', desc: true }])
  const [protocolFilter, setProtocolFilter] = useState<'all' | 'torrent' | 'usenet'>('all')
  const [tableFilter, setTableFilter] = useState('')

  useEffect(() => {
    if (!item) {
      setActiveSearch(null)
      return
    }
    const primary = displayTitle(item)
    setQueryInput(primary)
    setProtocolFilter('all')
    setTableFilter('')
    setActiveSearch({
      kind: item.media_type,
      q: primary,
      match: 'title',
    })
  }, [item?.id, item?.media_type])

  const {
    data: releases = [],
    isLoading,
    isFetching,
    error,
  } = useQuery({
    ...prowlarrSearchQueryOptions(activeSearch ?? { kind: 'movie', q: '' }),
    enabled: Boolean(open && activeSearch && activeSearch.q.trim().length > 0),
  })

  const filteredReleases = useMemo(() => {
    const q = tableFilter.trim().toLowerCase()
    return releases.filter((r) => {
      if (protocolFilter !== 'all' && r.protocol !== protocolFilter) return false
      if (q) {
        const matchTitle = r.title.toLowerCase().includes(q)
        const matchIndexer = r.indexer.toLowerCase().includes(q)
        const matchCat = r.categories.some((c) => c.name.toLowerCase().includes(q))
        if (!matchTitle && !matchIndexer && !matchCat) return false
      }
      return true
    })
  }, [releases, protocolFilter, tableFilter])

  const columns = useMemo(
    () => [
      columnHelper.accessor('protocol', {
        header: 'Proto',
        cell: (info) => (
          <span
            className={`inline-flex rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
              info.getValue() === 'torrent'
                ? 'border-released-border bg-released-bg text-released-ink'
                : 'border-theatrical-border bg-theatrical-bg text-theatrical-ink'
            }`}
          >
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('age', {
        header: 'Age',
        cell: (info) => {
          const val = info.getValue()
          return (
            <span className="font-mono text-xs whitespace-nowrap text-ink-muted">
              {val == null ? '—' : `${formatCount(val)}d`}
            </span>
          )
        },
      }),
      columnHelper.accessor('title', {
        header: 'Release',
        cell: (info) => {
          const row = info.row.original
          return (
            <div className="min-w-[11rem] max-w-md break-words">
              {row.tracker_url ? (
                <a
                  href={row.tracker_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-start gap-1.5 font-medium text-theatrical-ink no-underline hover:underline"
                >
                  <span>{row.title}</span>
                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
                </a>
              ) : (
                <span
                  title="The indexer did not provide a tracker page."
                  className="font-medium text-ink"
                >
                  {row.title}
                </span>
              )}
              {row.categories.length > 0 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {Array.from(new Set(row.categories.map((c) => c.name))).map((name) => (
                    <span
                      key={name}
                      className="rounded border border-white/[0.08] bg-surface-elevated px-1.5 py-0.5 text-[10px] text-ink-muted"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          )
        },
      }),
      columnHelper.accessor('indexer', {
        header: 'Indexer',
        cell: (info) => (
          <span className="whitespace-nowrap text-xs text-ink-secondary">
            {info.getValue() || '—'}
          </span>
        ),
      }),
      columnHelper.accessor('size', {
        header: 'Size',
        cell: (info) => (
          <span className="font-mono text-xs whitespace-nowrap text-ink-secondary">
            {formatBytes(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor('grabs', {
        header: 'Grabs',
        cell: (info) => (
          <span className="font-mono text-xs whitespace-nowrap text-ink-muted">
            {formatCount(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor((row) => row.seeders ?? -1, {
        id: 'seeders',
        header: 'Peers',
        cell: (info) => {
          const { seeders, leechers } = info.row.original
          if (seeders == null && leechers == null) {
            return <span className="text-xs text-ink-muted">—</span>
          }
          return (
            <span
              title="Seeders / leechers"
              className={`inline-flex rounded-md border px-1.5 py-0.5 font-mono text-xs font-medium whitespace-nowrap ${
                (seeders ?? 0) > 0
                  ? 'border-released-border bg-released-bg text-released-ink'
                  : 'border-white/10 bg-surface-elevated text-ink-muted'
              }`}
            >
              {formatCount(seeders)} / {formatCount(leechers)}
            </span>
          )
        },
      }),
      columnHelper.display({
        id: 'download',
        header: () => <span className="sr-only">Download</span>,
        cell: (info) => {
          const url = info.row.original.download_url
          if (!url) return null
          const isExternal = /^https?:|^magnet:/i.test(url)
          return (
            <a
              href={url}
              target={isExternal ? '_blank' : undefined}
              rel={isExternal ? 'noopener noreferrer' : undefined}
              title="Download torrent or open magnet"
              aria-label={`Download ${info.row.original.title}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-surface-elevated text-ink-secondary transition-colors hover:border-white/25 hover:text-ink"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )
        },
      }),
    ],
    [],
  )

  const table = useReactTable({
    data: filteredReleases,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const presets = useMemo(() => {
    if (!item) return []
    const primary = displayTitle(item)
    const alt = alternateTitle(item)
    const list: Array<{ label: string; value: string; query: string; titleOnly: boolean }> = [
      { label: 'Title', value: primary, query: primary, titleOnly: true },
    ]
    if (alt) {
      list.push({ label: 'Alternate', value: alt, query: alt, titleOnly: true })
    }
    if (validImdbId(item.imdb_id)) {
      list.push({ label: 'IMDb', value: item.imdb_id!, query: item.imdb_id!, titleOnly: false })
    }
    if (item.id > 0) {
      list.push({ label: 'TMDB', value: String(item.id), query: `tmdb:${item.id}`, titleOnly: false })
    }
    if (item.media_type === 'tv' && item.tvdb_id && item.tvdb_id > 0) {
      list.push({
        label: 'TVDB',
        value: String(item.tvdb_id),
        query: `tvdb:${item.tvdb_id}`,
        titleOnly: false,
      })
    }
    return list
  }, [item])

  const runSearch = (query: string, titleOnly = false) => {
    if (!item) return
    const trimmed = query.trim()
    if (!trimmed) return
    setQueryInput(trimmed)
    setActiveSearch({
      kind: item.media_type,
      q: trimmed,
      match: titleOnly ? 'title' : undefined,
      imdb: !titleOnly && validImdbId(item.imdb_id) ? item.imdb_id : undefined,
      tmdb: !titleOnly ? String(item.id) : undefined,
      tvdb: !titleOnly && item.media_type === 'tv' && item.tvdb_id ? String(item.tvdb_id) : undefined,
      alternate: !titleOnly ? alternateTitle(item) : undefined,
    })
  }

  return (
    <Modal
      open={open}
      onClose={closeProwlarrSearch}
      title="Search Prowlarr"
      subtitle={item ? `${displayTitle(item)} · ${item.media_type === 'movie' ? 'Movies' : 'TV'}` : undefined}
      size="xl"
    >
      <div className="space-y-4">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            runSearch(queryInput, false)
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <label className="relative min-w-[14rem] flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <span className="sr-only">Prowlarr search query</span>
            <input
              type="search"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              maxLength={256}
              autoComplete="off"
              placeholder="Title, tt0133093, tmdb:603, or tvdb:81189"
              className="h-10 w-full rounded-xl border border-white/10 bg-canvas pr-3 pl-9 text-sm text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={!queryInput.trim() || isFetching}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {isFetching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Search</span>
          </button>
        </form>

        {presets.length > 0 ? (
          <div role="group" aria-label="Quick searches" className="flex flex-wrap gap-1.5">
            {presets.map((preset) => (
              <button
                key={`${preset.label}-${preset.query}`}
                type="button"
                onClick={() => runSearch(preset.query, preset.titleOnly)}
                className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface-elevated px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/20 hover:text-ink"
              >
                <span className="text-ink-muted">{preset.label}</span>
                <span className="truncate font-mono text-ink">{preset.value}</span>
              </button>
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-y border-white/[0.06] py-2">
          <p role="status" className="text-xs font-medium text-ink-muted">
            {isLoading || isFetching
              ? 'Querying Prowlarr indexers…'
              : releases.length > 0
                ? `${filteredReleases.length} of ${releases.length} ${releases.length === 1 ? 'result' : 'results'}`
                : 'No results found.'}
          </p>

          {releases.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Filter by protocol"
                className="inline-flex rounded-lg border border-white/[0.08] bg-canvas p-0.5 text-xs"
              >
                {(['all', 'torrent', 'usenet'] as const).map((proto) => (
                  <button
                    key={proto}
                    type="button"
                    aria-pressed={protocolFilter === proto}
                    onClick={() => setProtocolFilter(proto)}
                    className={`h-7 rounded-md px-2.5 font-medium capitalize transition-colors ${
                      protocolFilter === proto
                        ? 'bg-white/[0.1] text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {proto}
                  </button>
                ))}
              </div>
              <label className="relative inline-flex items-center">
                <Filter
                  className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ink-muted"
                  aria-hidden="true"
                />
                <span className="sr-only">Filter Prowlarr results</span>
                <input
                  type="search"
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value)}
                  placeholder="Filter (1080p, remux…)"
                  className="h-8 w-44 rounded-lg border border-white/[0.08] bg-canvas pr-2.5 pl-8 text-xs text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
                />
              </label>
            </div>
          ) : null}
        </div>

        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger-border bg-danger-bg px-3.5 py-2.5 text-sm text-danger-ink"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error instanceof Error ? error.message : 'Prowlarr search failed.'}</span>
            </div>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => {
                  const target = item
                  closeProwlarrSearch()
                  openProwlarrSettings(target)
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-black/25 px-2.5 text-xs font-medium text-ink hover:bg-black/40"
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Connection settings</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {isLoading || isFetching ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-ink" aria-hidden="true" />
            <span>Querying Prowlarr indexers…</span>
          </div>
        ) : filteredReleases.length > 0 ? (
          <div
            role="region"
            aria-label="Prowlarr results"
            tabIndex={0}
            className="max-h-[55vh] overflow-auto rounded-xl border border-white/[0.08] bg-canvas/60"
          >
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr
                    key={headerGroup.id}
                    className="border-b border-white/[0.08] bg-surface-elevated/95 backdrop-blur-md"
                  >
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort()
                      const sorted = header.column.getIsSorted()
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          className="px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted"
                        >
                          {header.isPlaceholder ? null : canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted hover:text-ink"
                            >
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              {sorted === 'asc' ? (
                                <ArrowUp className="h-3 w-3 text-ink" aria-hidden="true" />
                              ) : sorted === 'desc' ? (
                                <ArrowDown className="h-3 w-3 text-ink" aria-hidden="true" />
                              ) : (
                                <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden="true" />
                              )}
                            </button>
                          ) : (
                            flexRender(header.column.columnDef.header, header.getContext())
                          )}
                        </th>
                      )
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="transition-colors hover:bg-surface-hover/50">
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-2.5 py-2 align-top">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
