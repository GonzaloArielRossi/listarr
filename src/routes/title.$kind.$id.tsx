import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Clipboard,
  ExternalLink,
  Globe,
  Search,
  Star,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  FilmAffinityLogo,
  ImdbLogo,
  JustWatchLogo,
  TmdbLogo,
  TvdbLogo,
} from '../components/ui/BrandLogos'
import { Poster } from '../components/ui/Poster'
import {
  alternateTitle,
  displayTitle,
  formatLongDate,
  formatUSD,
  languageName,
  regionName,
  releaseYear,
  titleKey,
  tmdbImageUrl,
  validCountries,
  validImdbId,
} from '../lib/format'
import {
  currentUserQueryOptions,
  prowlarrSettingsQueryOptions,
  queryKeys,
  titleAvailabilityQueryOptions,
  titleDetailsQueryOptions,
  titleFilmAffinityQueryOptions,
  wishlistQueryOptions,
} from '../lib/query-options'
import {
  openConfirmDialog,
  openProwlarrSearch,
  openProwlarrSettings,
  pushToast,
} from '../lib/ui-store'
import { deleteTitleFn } from '../server/functions'
import { MAX_TMDB_ID, type MediaKind, type Title } from '../types/media'

const CREW_PRIORITY = [
  'Director',
  'Writer',
  'Screenplay',
  'Producer',
  'Executive Producer',
  'Original Music Composer',
  'Director of Photography',
]

function parseTitleParams(kind: string, id: string): { kind: MediaKind; id: number } | null {
  if (kind !== 'movie' && kind !== 'tv') return null
  if (!/^\d+$/.test(id)) return null
  const num = Number(id)
  if (!Number.isInteger(num) || num < 1 || num > MAX_TMDB_ID) return null
  return { kind, id: num }
}

export const Route = createFileRoute('/title/$kind/$id')({
  beforeLoad: async ({ context, location }) => {
    const user = await context.queryClient.ensureQueryData(currentUserQueryOptions())
    if (!user) {
      throw redirect({ to: '/login', search: { redirect: location.href } })
    }
  },
  loader: async ({ context, params }) => {
    const parsed = parseTitleParams(params.kind, params.id)
    if (!parsed) return null
    await Promise.allSettled([
      context.queryClient.ensureQueryData(wishlistQueryOptions()),
      context.queryClient.prefetchQuery(titleDetailsQueryOptions(parsed.kind, parsed.id)),
      context.queryClient.prefetchQuery(titleAvailabilityQueryOptions(parsed.kind, parsed.id)),
    ])
    return parsed
  },
  head: ({ params }) => ({
    meta: [{ title: `Title (${params.kind}/${params.id}) · Listarr` }],
  }),
  component: TitleDetailPage,
})

function TitleDetailPage() {
  const params = Route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const parsed = parseTitleParams(params.kind, params.id)

  const [showAllCast, setShowAllCast] = useState(false)
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null)

  const { data: me } = useQuery(currentUserQueryOptions())
  const { data: wishlist = [] } = useQuery(wishlistQueryOptions())
  const { data: prowlarr } = useQuery(prowlarrSettingsQueryOptions())
  const isAdmin = me?.role === 'admin'

  const savedItem = useMemo(
    () =>
      parsed
        ? wishlist.find((entry) => entry.media_type === parsed.kind && entry.id === parsed.id)
        : undefined,
    [wishlist, parsed],
  )

  const {
    data: details,
    isLoading: detailsLoading,
    error: detailsError,
  } = useQuery({
    ...titleDetailsQueryOptions(parsed?.kind ?? 'movie', parsed?.id ?? 1),
    enabled: Boolean(parsed),
  })

  const { data: availability, isError: availabilityError } = useQuery({
    ...titleAvailabilityQueryOptions(parsed?.kind ?? 'movie', parsed?.id ?? 1),
    enabled: Boolean(parsed),
  })

  const { data: filmAffinity } = useQuery({
    ...titleFilmAffinityQueryOptions(parsed?.kind ?? 'movie', parsed?.id ?? 1),
    enabled: Boolean(parsed),
  })

  const deleteMutation = useMutation({
    mutationFn: (item: Title) =>
      deleteTitleFn({ data: { id: item.id, media_type: item.media_type } }),
    onSuccess: (_res, item) => {
      queryClient.setQueryData<Title[]>(queryKeys.wishlist, (prev) =>
        (prev ?? []).filter((entry) => titleKey(entry) !== titleKey(item)),
      )
      queryClient.invalidateQueries({ queryKey: ['wishlist', 'pages'] })
      pushToast(`Deleted ${displayTitle(item)}.`, 'info')
      navigate({ to: '/' })
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Could not delete title.', 'error')
    },
  })

  const item = details ?? savedItem

  const crewGroups = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const member of details?.crew ?? []) {
      if (!member.name || !member.job) continue
      if (!map.has(member.job)) map.set(member.job, new Set())
      map.get(member.job)!.add(member.name)
    }
    const jobs = Array.from(new Set([...CREW_PRIORITY, ...map.keys()]))
    return jobs
      .filter((job) => map.has(job))
      .map((job) => ({ job, names: Array.from(map.get(job)!).join(', ') }))
  }, [details?.crew])

  if (!parsed) {
    return (
      <div className="space-y-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm text-ink-muted no-underline hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to wishlist
        </Link>
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-ink"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>This title page does not exist.</span>
        </div>
      </div>
    )
  }

  const name = item ? displayTitle(item) : 'Title details'
  const alt = item ? alternateTitle(item) : undefined
  const backdropSrc = tmdbImageUrl(details?.backdrop_path, 'w1280')
  const runtime = details?.runtime || details?.episode_run_time?.[0] || 0
  const summaryParts = [
    releaseYear(item?.release_date),
    runtime > 0 ? `${runtime} min` : '',
    item?.status || '',
    ...(details?.genres ?? []).map((g) => g.name),
  ].filter(Boolean)

  // Worldwide JustWatch search — never restricted to a single country like Argentina
  const justWatchUrl = `https://www.justwatch.com/search?q=${encodeURIComponent(name)}`

  const filmAffinityId = filmAffinity?.id || ''
  const filmAffinityUrl = filmAffinityId
    ? `https://www.filmaffinity.com/es/film${filmAffinityId}.html`
    : `https://www.filmaffinity.com/es/search.php?stext=${encodeURIComponent(name)}`

  const copyEntries: Array<{ label: string; value: string }> = item
    ? [
        { label: 'Title', value: name },
        { label: 'TMDB', value: String(item.id) },
        ...(item.media_type === 'tv' && item.tvdb_id && item.tvdb_id > 0
          ? [{ label: 'TVDB', value: String(item.tvdb_id) }]
          : []),
        ...(validImdbId(item.imdb_id) ? [{ label: 'IMDb', value: item.imdb_id! }] : []),
        ...(filmAffinityId ? [{ label: 'FilmAffinity', value: filmAffinityId }] : []),
      ]
    : []

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedLabel(label)
      pushToast(`${label} copied.`, 'success')
      window.setTimeout(() => {
        setCopiedLabel((curr) => (curr === label ? null : curr))
      }, 1800)
    } catch {
      pushToast('Clipboard unavailable.', 'error')
    }
  }

  const handleSearchProwlarr = () => {
    if (!item) return
    if (prowlarr?.connected) {
      openProwlarrSearch(item)
    } else if (isAdmin) {
      openProwlarrSettings(item)
    } else {
      pushToast('Prowlarr is not connected yet. Ask an admin to configure it.', 'info')
    }
  }

  const handleDelete = () => {
    if (!item) return
    openConfirmDialog({
      title: 'Delete this title?',
      detail: `“${name}” will be permanently removed from your wishlist.`,
      confirmLabel: 'Delete title',
      onConfirm: () => deleteMutation.mutate(item),
    })
  }

  const worldwideProviders = availability?.worldwide_providers ?? []
  const worldwideRegionsCount = availability?.worldwide_regions_count ?? 0

  const factRows: Array<{ label: string; value: string; href?: string }> = details
    ? [
        {
          label: details.media_type === 'tv' ? 'First aired' : 'Release date',
          value: formatLongDate(details.release_date),
        },
        { label: 'Last aired', value: formatLongDate(details.last_air_date) },
        {
          label: 'Country',
          value: validCountries(details.origin_country)
            .map((code) => regionName(code))
            .join(', '),
        },
        {
          label: 'Language',
          value: details.original_language ? languageName(details.original_language) : '',
        },
        {
          label: 'Spoken',
          value: details.spoken_languages.map((l) => l.english_name).filter(Boolean).join(', '),
        },
        {
          label: 'Created by',
          value: details.created_by.map((c) => c.name).filter(Boolean).join(', '),
        },
        {
          label: 'Networks',
          value: details.networks.map((n) => n.name).filter(Boolean).join(', '),
        },
        {
          label: 'Production',
          value: details.production_companies.map((p) => p.name).filter(Boolean).join(', '),
        },
        {
          label: 'Seasons',
          value: details.number_of_seasons > 0 ? String(details.number_of_seasons) : '',
        },
        {
          label: 'Episodes',
          value: details.number_of_episodes > 0 ? String(details.number_of_episodes) : '',
        },
        { label: 'Budget', value: formatUSD(details.budget) },
        { label: 'Revenue', value: formatUSD(details.revenue) },
        ...(details.homepage && /^https?:\/\//i.test(details.homepage)
          ? [{ label: 'Website', value: 'Official website', href: details.homepage }]
          : []),
      ].filter((row) => Boolean(row.value))
    : []

  const castList = details?.cast ?? []
  const visibleCast = showAllCast ? castList : castList.slice(0, 12)

  return (
    <article className="space-y-8">
      <div>
        <Link
          to="/"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface px-3 text-xs font-medium text-ink-secondary no-underline transition-colors hover:border-white/[0.16] hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Wishlist</span>
        </Link>
      </div>

      {/* Clean Editorial Hero */}
      <div className="relative isolate overflow-hidden rounded-2xl border border-white/[0.08] bg-surface">
        {backdropSrc ? (
          <div aria-hidden="true" className="absolute inset-0 -z-10">
            <img
              src={backdropSrc}
              alt=""
              loading="eager"
              decoding="async"
              className="h-full w-full object-cover object-[center_28%] opacity-30"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-canvas via-canvas/90 to-canvas/65" />
            <div className="absolute inset-0 bg-gradient-to-t from-canvas via-transparent to-canvas/40" />
          </div>
        ) : null}

        <div className="grid gap-6 p-5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:p-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8">
          <div className="mx-auto w-40 shrink-0 overflow-hidden rounded-xl border border-white/15 shadow-2xl shadow-black/70 sm:mx-0 sm:w-full">
            <Poster path={item?.poster_path} size="w500" priority />
          </div>

          <div className="flex min-w-0 flex-col justify-center gap-4">
            <div>
              {summaryParts.length > 0 ? (
                <p className="text-xs font-medium text-ink-muted">{summaryParts.join(' · ')}</p>
              ) : null}
              <h1 className="mt-1 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
                {name}
              </h1>
              {alt ? <p className="mt-1 text-sm text-ink-muted">{alt}</p> : null}
              {details?.tagline ? (
                <p className="mt-2 text-sm italic text-ink-secondary">“{details.tagline}”</p>
              ) : null}
              {details && details.vote_count > 0 ? (
                <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-xs text-ink">
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden="true" />
                  <span className="font-mono font-medium">{details.vote_average.toFixed(1)}</span>
                  <span className="text-ink-muted">
                    ({details.vote_count.toLocaleString()})
                  </span>
                </div>
              ) : null}
            </div>

            {/* Worldwide Streaming Availability */}
            {availability ? (
              <div className="flex items-start gap-2 text-xs text-ink-secondary">
                <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0 text-released-ink" aria-hidden="true" />
                <div>
                  {worldwideProviders.length > 0 ? (
                    <>
                      <span className="font-medium text-ink">
                        Streaming worldwide ({worldwideRegionsCount}{' '}
                        {worldwideRegionsCount === 1 ? 'region' : 'regions'}):
                      </span>{' '}
                      <span>{worldwideProviders.slice(0, 8).join(', ')}</span>
                    </>
                  ) : (
                    <span className="text-ink-muted">
                      No worldwide streaming subscriptions listed yet.
                    </span>
                  )}
                </div>
              </div>
            ) : availabilityError ? (
              <p className="text-xs text-ink-muted">Streaming availability unavailable.</p>
            ) : null}

            {/* Inline Official Brand Links — 100% Guaranteed Render */}
            {item ? (
              <div aria-label="External links" className="flex flex-wrap items-center gap-2">
                {validImdbId(item.imdb_id) ? (
                  <a
                    href={`https://www.imdb.com/title/${item.imdb_id}/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open on IMDb"
                    className="inline-flex h-9 items-center rounded-lg border border-white/10 bg-surface-elevated px-3 transition-colors hover:border-white/25 hover:bg-surface-hover"
                  >
                    <ImdbLogo className="h-5 w-auto" />
                  </a>
                ) : null}

                <a
                  href={`https://www.themoviedb.org/${item.media_type}/${item.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open on TMDB"
                  className="inline-flex h-9 items-center rounded-lg border border-white/10 bg-surface-elevated px-3 transition-colors hover:border-white/25 hover:bg-surface-hover"
                >
                  <TmdbLogo className="h-3.5 w-auto" />
                </a>

                <a
                  href={filmAffinityUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={filmAffinityId ? 'Open on FilmAffinity' : 'Search FilmAffinity'}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-surface-elevated px-3 text-xs font-medium text-ink no-underline transition-colors hover:border-white/25 hover:bg-surface-hover"
                >
                  <FilmAffinityLogo className="h-4 w-4 rounded-sm" />
                  <span>FilmAffinity</span>
                </a>

                <a
                  href={justWatchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Search worldwide on JustWatch"
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-surface-elevated px-3 text-xs font-medium text-ink no-underline transition-colors hover:border-white/25 hover:bg-surface-hover"
                >
                  <JustWatchLogo className="h-4 w-4" />
                  <span>JustWatch</span>
                  <ExternalLink className="h-3 w-3 text-ink-muted" aria-hidden="true" />
                </a>

                {item.media_type === 'tv' && item.tvdb_id && item.tvdb_id > 0 ? (
                  <a
                    href={`https://thetvdb.com/dereferrer/series/${item.tvdb_id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open on TVDB"
                    className="inline-flex h-9 items-center rounded-lg border border-white/10 bg-surface-elevated px-3 transition-colors hover:border-white/25 hover:bg-surface-hover"
                  >
                    <TvdbLogo className="h-4 w-auto" />
                  </a>
                ) : null}
              </div>
            ) : null}

            {/* Copy Chips */}
            {copyEntries.length > 0 ? (
              <div role="group" aria-label="Copy title or IDs" className="flex flex-wrap gap-1.5">
                {copyEntries.map((entry) => {
                  const isCopied = copiedLabel === entry.label
                  return (
                    <button
                      key={entry.label}
                      type="button"
                      onClick={() => handleCopy(entry.label, entry.value)}
                      title={`Copy ${entry.value}`}
                      aria-label={`Copy ${entry.label}`}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-white/[0.08] bg-canvas/70 px-2.5 text-[11px] font-medium text-ink-muted transition-colors hover:border-white/20 hover:text-ink"
                    >
                      {isCopied ? (
                        <Check className="h-3 w-3 text-released-ink" aria-hidden="true" />
                      ) : (
                        <Clipboard className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{entry.label}</span>
                      {entry.label !== 'Title' ? (
                        <span className="font-mono text-ink-secondary">{entry.value}</span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            ) : null}

            {/* Primary Actions */}
            {item ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSearchProwlarr}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Search Prowlarr</span>
                </button>
                <button
                  type="button"
                  disabled={deleteMutation.isPending}
                  onClick={handleDelete}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-danger-border bg-danger-bg px-3.5 text-xs font-medium text-danger-ink transition-colors hover:bg-[#3a151c] disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Loading / Error */}
      {detailsError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-ink"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {detailsError instanceof Error ? detailsError.message : 'Could not load title details.'}
          </span>
        </div>
      ) : null}

      {detailsLoading && !details ? (
        <div className="grid gap-6 md:grid-cols-[1.35fr_1fr]" aria-busy="true">
          <div className="h-40 animate-pulse rounded-2xl bg-surface" />
          <div className="h-40 animate-pulse rounded-2xl bg-surface" />
        </div>
      ) : null}

      {/* Details Content */}
      {details ? (
        <div className="space-y-8">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <section
              aria-labelledby="overview-heading"
              className="rounded-2xl border border-white/[0.07] bg-surface p-6"
            >
              <h2 id="overview-heading" className="text-base font-semibold text-ink">
                Overview
              </h2>
              <p className="mt-2.5 max-w-[68ch] whitespace-pre-line text-sm leading-relaxed text-ink-secondary">
                {details.overview || 'No overview available.'}
              </p>
            </section>

            <section
              aria-labelledby="facts-heading"
              className="rounded-2xl border border-white/[0.07] bg-surface p-6"
            >
              <h2 id="facts-heading" className="text-base font-semibold text-ink">
                Details
              </h2>
              <dl className="mt-2.5 divide-y divide-white/[0.06] text-xs">
                {factRows.map((row) => (
                  <div
                    key={row.label}
                    className="grid grid-cols-[minmax(6.5rem,0.8fr)_minmax(0,1.5fr)] gap-3 py-2"
                  >
                    <dt className="text-ink-muted">{row.label}</dt>
                    <dd className="m-0 break-words text-ink-secondary">
                      {row.href ? (
                        <a
                          href={row.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-ink underline-offset-4 hover:underline"
                        >
                          <span>{row.value}</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      ) : (
                        row.value
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>

          {castList.length > 0 ? (
            <section aria-labelledby="cast-heading" className="space-y-3.5">
              <div className="flex items-center justify-between gap-4">
                <h2 id="cast-heading" className="text-base font-semibold text-ink">
                  Cast
                </h2>
                <span className="font-mono text-xs text-ink-muted">{castList.length}</span>
              </div>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {visibleCast.map((member, idx) => {
                  const portraitUrl = tmdbImageUrl(member.profile_path, 'w185')
                  const character =
                    member.roles
                      ?.map((r) => r.character)
                      .filter(Boolean)
                      .join(', ') || member.character
                  return (
                    <li
                      key={`${member.name}-${idx}`}
                      className="overflow-hidden rounded-xl border border-white/[0.07] bg-surface"
                    >
                      <div className="aspect-[4/5] w-full overflow-hidden bg-surface-elevated">
                        {portraitUrl ? (
                          <img
                            src={portraitUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover object-[center_22%]"
                          />
                        ) : null}
                      </div>
                      <div className="p-2.5">
                        <p className="truncate text-xs font-medium text-ink" title={member.name}>
                          {member.name}
                        </p>
                        {character ? (
                          <p
                            className="mt-0.5 line-clamp-2 text-[11px] text-ink-muted"
                            title={character}
                          >
                            {character}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
              {castList.length > 12 && !showAllCast ? (
                <button
                  type="button"
                  onClick={() => setShowAllCast(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
                >
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Show all {castList.length} cast</span>
                </button>
              ) : null}
            </section>
          ) : null}

          {crewGroups.length > 0 ? (
            <section
              aria-labelledby="crew-heading"
              className="rounded-2xl border border-white/[0.07] bg-surface p-6"
            >
              <h2 id="crew-heading" className="text-base font-semibold text-ink">
                Crew
              </h2>
              <dl className="mt-2.5 grid gap-x-8 divide-y divide-white/[0.06] text-xs md:grid-cols-2">
                {crewGroups.map((group) => (
                  <div
                    key={group.job}
                    className="grid grid-cols-[minmax(7rem,0.85fr)_minmax(0,1.4fr)] gap-3 py-2"
                  >
                    <dt className="text-ink-muted">{group.job}</dt>
                    <dd className="m-0 break-words text-ink-secondary">{group.names}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          {details.seasons.length > 0 ? (
            <section aria-labelledby="seasons-heading" className="space-y-3.5">
              <h2 id="seasons-heading" className="text-base font-semibold text-ink">
                Seasons
              </h2>
              <ul className="grid gap-3 md:grid-cols-2">
                {details.seasons.map((season) => {
                  const seasonPoster = tmdbImageUrl(season.poster_path, 'w185')
                  const meta = [
                    formatLongDate(season.air_date),
                    season.episode_count > 0
                      ? `${season.episode_count} ${season.episode_count === 1 ? 'episode' : 'episodes'}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <li
                      key={`${season.season_number}-${season.name}`}
                      className="flex items-start gap-3.5 rounded-xl border border-white/[0.07] bg-surface p-3.5"
                    >
                      {seasonPoster ? (
                        <img
                          src={seasonPoster}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="aspect-[2/3] w-14 shrink-0 rounded-lg border border-white/10 object-cover"
                        />
                      ) : null}
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-ink">{season.name}</h3>
                        {meta ? <p className="mt-0.5 text-xs text-ink-muted">{meta}</p> : null}
                        {season.overview ? (
                          <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-ink-secondary">
                            {season.overview}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}
