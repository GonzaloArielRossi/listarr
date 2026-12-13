import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ArrowUpDown, Radio, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { displayTitle, languageName, releaseYear, titleKey, validCountries } from '../lib/format'
import { prowlarrSettingsQueryOptions } from '../lib/query-options'
import { openProwlarrSearch, openProwlarrSettings } from '../lib/ui-store'
import type { Title } from '../types/media'
import { Poster } from './ui/Poster'

interface WishlistTableProps {
  items: Title[]
  inFeedKeys: Set<string>
}

interface RowData {
  item: Title
  displayName: string
  year: string
  language: string
  countries: string
  inFeed: boolean
}

const columnHelper = createColumnHelper<RowData>()

export function WishlistTable({ items, inFeedKeys }: WishlistTableProps) {
  const [sorting, setSorting] = useState<SortingState>([])
  const { data: prowlarr } = useQuery(prowlarrSettingsQueryOptions())

  const data = useMemo<RowData[]>(
    () =>
      items.map((item) => ({
        item,
        displayName: displayTitle(item),
        year: releaseYear(item.release_date),
        language: languageName(item.original_language),
        countries: validCountries(item.origin_country).join(', '),
        inFeed: inFeedKeys.has(titleKey(item)),
      })),
    [items, inFeedKeys],
  )

  const columns = useMemo(
    () => [
      columnHelper.accessor('displayName', {
        header: 'Title',
        cell: (info) => {
          const row = info.row.original
          return (
            <div className="flex min-w-0 items-center gap-3">
              <div className="w-9 shrink-0 overflow-hidden rounded-md border border-white/10">
                <Poster path={row.item.poster_path} size="w92" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Link
                    to="/title/$kind/$id"
                    params={{ kind: row.item.media_type, id: String(row.item.id) }}
                    className="truncate font-semibold text-ink no-underline transition-colors hover:text-accent"
                  >
                    {row.displayName}
                  </Link>
                  {row.inFeed ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-released-border bg-released-bg px-1.5 py-0.5 text-[10px] font-semibold text-released-ink">
                      <Radio className="h-2.5 w-2.5" aria-hidden="true" />
                      In feed
                    </span>
                  ) : null}
                </div>
                {row.item.original_title &&
                row.item.original_title.toLowerCase() !== row.displayName.toLowerCase() ? (
                  <p className="truncate text-xs text-ink-muted">{row.item.original_title}</p>
                ) : null}
              </div>
            </div>
          )
        },
      }),
      columnHelper.accessor((row) => row.item.media_type, {
        id: 'media_type',
        header: 'Type',
        cell: (info) => (
          <span
            className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${
              info.getValue() === 'movie'
                ? 'border-upcoming-border bg-upcoming-bg text-upcoming-ink'
                : 'border-theatrical-border bg-theatrical-bg text-theatrical-ink'
            }`}
          >
            {info.getValue() === 'movie' ? 'Film' : 'TV'}
          </span>
        ),
      }),
      columnHelper.accessor('year', {
        header: 'Year',
        cell: (info) => (
          <span className="font-mono text-xs text-ink-secondary">{info.getValue() || '—'}</span>
        ),
      }),
      columnHelper.accessor('language', {
        header: 'Language',
        cell: (info) => <span className="text-xs text-ink-secondary">{info.getValue()}</span>,
      }),
      columnHelper.accessor('countries', {
        header: 'Origin',
        cell: (info) => (
          <span className="font-mono text-xs text-ink-muted">{info.getValue() || '—'}</span>
        ),
      }),
      columnHelper.accessor((row) => row.item.imdb_id || '', {
        id: 'imdb_id',
        header: 'IDs',
        cell: (info) => {
          const item = info.row.original.item
          return (
            <div className="flex flex-col font-mono text-[11px] text-ink-muted">
              <span>TMDB {item.id}</span>
              <span>{item.imdb_id || '—'}</span>
            </div>
          )
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: (info) => {
          const item = info.row.original.item
          return (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  if (prowlarr?.connected) {
                    openProwlarrSearch(item)
                  } else {
                    openProwlarrSettings(item)
                  }
                }}
                aria-label={`Search Prowlarr for ${displayTitle(item)}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-accent/40 hover:text-accent"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Prowlarr</span>
              </button>
            </div>
          )
        },
      }),
    ],
    [prowlarr?.connected],
  )

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  return (
    <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-surface">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id} className="border-b border-white/[0.08] bg-surface-elevated/80">
              {headerGroup.headers.map((header) => {
                const canSort = header.column.getCanSort()
                const sorted = header.column.getIsSorted()
                return (
                  <th
                    key={header.id}
                    scope="col"
                    className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-ink-muted"
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted transition-colors hover:text-ink"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sorted === 'asc' ? (
                          <ArrowUp className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                        ) : sorted === 'desc' ? (
                          <ArrowDown className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                        ) : (
                          <ArrowUpDown className="h-3.5 w-3.5 opacity-45" aria-hidden="true" />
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
            <tr
              key={row.id}
              className="transition-colors duration-150 hover:bg-surface-hover/60"
            >
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id} className="px-4 py-2.5 align-middle">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
