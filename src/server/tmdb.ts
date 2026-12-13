import {
  FILMAFFINITY_PATTERN,
  IMDB_PATTERN,
  MAX_TMDB_ID,
  TMDB_NUM_PATTERN,
  type CastCredit,
  type CrewCredit,
  type MediaKind,
  type MovieAvailability,
  type NamedCredit,
  type SearchResult,
  type SeasonSummary,
  type Title,
  type TitlePageDetails,
} from '../types/media'
import { CoalescingTTLCache, Semaphore } from './cache'
import { getServerConfig } from './env'
import { readBoundedJSON } from './security'

export class TMDBError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message)
    this.name = 'TMDBError'
  }
}

interface RemoteTitle {
  id?: number
  media_type?: string
  title?: string
  name?: string
  original_title?: string
  original_name?: string
  release_date?: string
  first_air_date?: string
  status?: string
  original_language?: string
  poster_path?: string | null
  imdb_id?: string | null
  origin_country?: string[]
  production_countries?: Array<{ iso_3166_1?: string }>
  external_ids?: {
    imdb_id?: string | null
    tvdb_id?: number | null
  }
}

interface RemoteFullTitle extends RemoteTitle {
  overview?: string
  tagline?: string
  backdrop_path?: string | null
  homepage?: string
  genres?: NamedCredit[]
  production_companies?: NamedCredit[]
  spoken_languages?: Array<{ english_name: string }>
  vote_average?: number
  vote_count?: number
  runtime?: number
  episode_run_time?: number[]
  budget?: number
  revenue?: number
  last_air_date?: string
  number_of_seasons?: number
  number_of_episodes?: number
  networks?: NamedCredit[]
  created_by?: NamedCredit[]
  seasons?: SeasonSummary[]
  credits?: {
    cast?: CastCredit[]
    crew?: CrewCredit[]
  }
  aggregate_credits?: {
    cast?: CastCredit[]
  }
}

export type FetchLike = typeof fetch

function toTitle(remote: RemoteTitle, kind: MediaKind): Title {
  let countries = Array.isArray(remote.origin_country) ? remote.origin_country.filter(Boolean) : []
  if (countries.length === 0 && Array.isArray(remote.production_countries)) {
    countries = remote.production_countries
      .map((c) => c.iso_3166_1 || '')
      .filter((code) => /^[A-Z]{2}$/.test(code))
  }

  const name = kind === 'tv' ? remote.name || '' : remote.title || ''
  const originalName = kind === 'tv' ? remote.original_name || '' : remote.original_title || ''
  const date = kind === 'tv' ? remote.first_air_date || '' : remote.release_date || ''
  const imdbId = kind === 'tv' ? remote.external_ids?.imdb_id || '' : remote.imdb_id || ''

  const item: Title = {
    id: remote.id ?? 0,
    media_type: kind,
    title: name || originalName,
    original_title: originalName,
    release_date: date,
    status: remote.status || '',
    original_language: remote.original_language || '',
    poster_path: remote.poster_path || '',
    origin_country: countries,
  }
  if (imdbId) item.imdb_id = imdbId
  return item
}

function mapUpstreamStatus(status: number): TMDBError {
  if (status === 401 || status === 403) {
    return new TMDBError(
      'TMDB rejected the API key. Check TMDB_API_KEY and restart the app.',
      502,
    )
  }
  if (status === 404) {
    return new TMDBError('TMDB could not find that title.', 404)
  }
  if (status === 429) {
    return new TMDBError('TMDB is receiving too many requests. Try again in a moment.', 429)
  }
  return new TMDBError('TMDB is temporarily unavailable. Try again in a moment.', 502)
}

export class TMDBClient {
  private readonly availabilityCache = new CoalescingTTLCache<MovieAvailability>(2000)
  private readonly fullDetailsCache = new CoalescingTTLCache<TitlePageDetails>(500)
  private readonly filmAffinityCache = new CoalescingTTLCache<string>(1500)
  private readonly batchSemaphore = new Semaphore(8)
  private readonly fetchFn: FetchLike

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    fetchFn: FetchLike = fetch,
  ) {
    this.fetchFn = fetchFn
  }

  hasApiKey(): boolean {
    return this.apiKey.length > 0
  }

  private async requestJSON<T>(
    endpointPath: string,
    params: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    if (!this.apiKey) {
      throw new TMDBError(
        'Set TMDB_API_KEY in your .env file and restart the app to use search.',
        503,
      )
    }

    const url = new URL(`${this.baseUrl}${endpointPath}`)
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v)
    }
    url.searchParams.set('language', 'en-US')
    url.searchParams.set('api_key', this.apiKey)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const response = await this.fetchFn(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      if (response.status !== 200) {
        throw mapUpstreamStatus(response.status)
      }
      return await readBoundedJSON<T>(response, 4 << 20)
    } catch (err) {
      if (err instanceof TMDBError) throw err
      throw new TMDBError('TMDB is temporarily unavailable. Try again in a moment.', 502)
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  async details(kind: MediaKind, id: number, signal?: AbortSignal): Promise<Title> {
    const endpoint = kind === 'tv' ? `/tv/${id}` : `/movie/${id}`
    const params: Record<string, string> = kind === 'tv' ? { append_to_response: 'external_ids' } : {}
    const remote = await this.requestJSON<RemoteTitle>(endpoint, params, signal)
    if (remote.id !== id) {
      throw new TMDBError('TMDB returned an unexpected title ID.', 502)
    }
    const item = toTitle(remote, kind)
    if (kind === 'tv') {
      item.tvdb_id = remote.external_ids?.tvdb_id ?? 0
    }
    if (!item.origin_country) {
      item.origin_country = []
    }
    return item
  }

  /**
   * Checks theatrical dates and worldwide + regional streaming availability via TMDB/JustWatch.
   * Worldwide streaming aggregates flatrate/free/ads offers across all available regions.
   */
  async availability(
    kind: MediaKind,
    id: number,
    region: string,
    signal?: AbortSignal,
  ): Promise<MovieAvailability> {
    const cacheKey = `${kind}/${id}/${region}`
    return this.availabilityCache.getOrLoad(cacheKey, 15 * 60 * 1000, async () => {
      interface ReleaseDatesResponse {
        results?: Array<{
          iso_3166_1?: string
          release_dates?: Array<{ type?: number; release_date?: string }>
        }>
      }
      interface ProviderItem {
        provider_name?: string
      }
      interface RegionOffers {
        link?: string
        flatrate?: ProviderItem[]
        free?: ProviderItem[]
        ads?: ProviderItem[]
      }
      interface WatchProvidersResponse {
        results?: Record<string, RegionOffers>
      }

      const base = `/${kind}/${id}`
      const [releaseOutcome, providerOutcome] = await Promise.allSettled([
        kind === 'movie'
          ? this.requestJSON<ReleaseDatesResponse>(`${base}/release_dates`, {}, signal)
          : Promise.resolve<ReleaseDatesResponse>({}),
        this.requestJSON<WatchProvidersResponse>(`${base}/watch/providers`, {}, signal),
      ])

      const result: MovieAvailability = {
        region,
        theatrical: false,
        upcoming: false,
        streaming: false,
        regional_streaming: false,
        worldwide_streaming: false,
        worldwide_regions_count: 0,
      }

      if (kind === 'movie' && releaseOutcome.status === 'fulfilled') {
        const today = new Date().toISOString().slice(0, 10)
        for (const release of releaseOutcome.value.results ?? []) {
          if (!release.iso_3166_1) continue
          for (const date of release.release_dates ?? []) {
            if (date.type !== 2 && date.type !== 3) continue
            const day = (date.release_date || '').split('T')[0] || ''
            if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
            if (day > today) {
              result.upcoming = true
              continue
            }
            if (!result.theatrical_region || release.iso_3166_1 === region) {
              result.theatrical_region = release.iso_3166_1
            }
            break
          }
        }
        result.theatrical = Boolean(result.theatrical_region)
        result.upcoming = result.upcoming && !result.theatrical
      }

      if (providerOutcome.status === 'fulfilled') {
        const allRegions = providerOutcome.value.results ?? {}

        // 1. Regional offers (for user's preferred region if configured)
        const regionalOffers = allRegions[region]
        const regionalSeen = new Set<string>()
        const regionalProviders: string[] = []
        let regionalOfferCount = 0
        for (const group of [
          regionalOffers?.flatrate ?? [],
          regionalOffers?.free ?? [],
          regionalOffers?.ads ?? [],
        ]) {
          regionalOfferCount += group.length
          for (const p of group) {
            if (p.provider_name && !regionalSeen.has(p.provider_name)) {
              regionalSeen.add(p.provider_name)
              regionalProviders.push(p.provider_name)
            }
          }
        }
        if (regionalProviders.length > 0) result.providers = regionalProviders
        result.regional_streaming = regionalOfferCount > 0

        // 2. Worldwide streaming aggregation across ALL countries
        const providerRegionCounts = new Map<string, number>()
        let streamingRegionCount = 0
        let fallbackWatchUrl = ''

        for (const [countryCode, offers] of Object.entries(allRegions)) {
          if (!offers) continue
          if (!fallbackWatchUrl && offers.link) {
            fallbackWatchUrl = offers.link
          }
          const groups = [offers.flatrate ?? [], offers.free ?? [], offers.ads ?? []]
          const countryProviders = new Set<string>()
          let countryOfferTotal = 0
          for (const group of groups) {
            countryOfferTotal += group.length
            for (const p of group) {
              if (p.provider_name) countryProviders.add(p.provider_name)
            }
          }
          if (countryOfferTotal > 0) {
            streamingRegionCount += 1
            for (const name of countryProviders) {
              providerRegionCounts.set(name, (providerRegionCounts.get(name) ?? 0) + 1)
            }
          }
          if (countryCode === 'US' && offers.link) {
            fallbackWatchUrl = offers.link
          }
        }

        const worldwideProviders = Array.from(providerRegionCounts.entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 12)
          .map(([name]) => name)

        if (worldwideProviders.length > 0) {
          result.worldwide_providers = worldwideProviders
        }
        result.worldwide_regions_count = streamingRegionCount
        result.worldwide_streaming = streamingRegionCount > 0
        result.streaming = result.regional_streaming || result.worldwide_streaming
        // Keep watch_url available if needed, though UI prefers global JustWatch search
        if (regionalOffers?.link || fallbackWatchUrl) {
          result.watch_url = regionalOffers?.link || fallbackWatchUrl
        }
      }

      if (
        (kind === 'tv' || releaseOutcome.status === 'rejected') &&
        providerOutcome.status === 'rejected'
      ) {
        throw providerOutcome.reason
      }

      return result
    })
  }

  async availabilityBatch(
    items: Array<{ kind: MediaKind; id: number }>,
    region: string,
    signal?: AbortSignal,
  ): Promise<Record<string, MovieAvailability | null>> {
    const entries = await Promise.all(
      items.map(async ({ kind, id }) => {
        const key = `${kind}/${id}`
        try {
          const data = await this.batchSemaphore.run(() =>
            this.availability(kind, id, region, signal),
          )
          return [key, data] as const
        } catch {
          return [key, null] as const
        }
      }),
    )
    return Object.fromEntries(entries)
  }

  async search(rawQuery: string, page = 1, signal?: AbortSignal): Promise<SearchResult> {
    let query = rawQuery.trim()
    const lower = query.toLowerCase()
    const empty: SearchResult = { titles: [], page: 1, total_pages: 1 }

    if (lower.startsWith('title:')) {
      query = query.slice('title:'.length).trim()
      if (!query) {
        throw new TMDBError('Enter a valid title or TMDB ID.', 400)
      }
    } else if (IMDB_PATTERN.test(lower)) {
      interface FindResponse {
        movie_results?: RemoteTitle[]
        tv_results?: RemoteTitle[]
      }
      try {
        const found = await this.requestJSON<FindResponse>(
          `/find/${lower}`,
          { external_source: 'imdb_id' },
          signal,
        )
        const titles: Title[] = [
          ...(found.movie_results ?? []).map((item) => toTitle(item, 'movie')),
          ...(found.tv_results ?? []).map((item) => toTitle(item, 'tv')),
        ]
        return { titles, page: 1, total_pages: 1 }
      } catch (err) {
        if (err instanceof TMDBError && err.statusCode === 404) {
          return empty
        }
        throw err
      }
    } else if (TMDB_NUM_PATTERN.test(lower)) {
      const id = Number(query)
      if (!Number.isInteger(id) || id < 1 || id > MAX_TMDB_ID) {
        throw new TMDBError('Enter a valid title or TMDB ID.', 400)
      }
      const [movieResult, tvResult] = await Promise.allSettled([
        this.details('movie', id, signal),
        this.details('tv', id, signal),
      ])
      const titles: Title[] = []
      for (const outcome of [movieResult, tvResult]) {
        if (outcome.status === 'fulfilled') {
          titles.push(outcome.value)
        } else if (!(outcome.reason instanceof TMDBError && outcome.reason.statusCode === 404)) {
          throw outcome.reason
        }
      }
      return { titles, page: 1, total_pages: 1 }
    }

    interface MultiSearchResponse {
      results?: RemoteTitle[]
      total_pages?: number
    }
    const matches = await this.requestJSON<MultiSearchResponse>(
      '/search/multi',
      { query, page: String(page), include_adult: 'false' },
      signal,
    )
    const titles: Title[] = []
    for (const item of matches.results ?? []) {
      if ((item.media_type === 'movie' || item.media_type === 'tv') && (item.id ?? 0) > 0) {
        titles.push(toTitle(item, item.media_type))
      }
    }
    return {
      titles,
      page,
      total_pages: Math.min(matches.total_pages ?? 0, 500),
    }
  }

  async fullDetails(item: Title, signal?: AbortSignal): Promise<TitlePageDetails> {
    const cacheKey = `${item.media_type}/${item.id}`
    return this.fullDetailsCache.getOrLoad(cacheKey, 15 * 60 * 1000, async () => {
      const append =
        item.media_type === 'tv' ? 'external_ids,credits,aggregate_credits' : 'external_ids,credits'
      const remote = await this.requestJSON<RemoteFullTitle>(
        `/${item.media_type}/${item.id}`,
        { append_to_response: append },
        signal,
      )
      if (remote.id !== item.id) {
        throw new TMDBError('TMDB returned an unexpected title ID.', 502)
      }
      const fresh = toTitle(remote, item.media_type)
      if (!IMDB_PATTERN.test(fresh.imdb_id || '') && IMDB_PATTERN.test(remote.external_ids?.imdb_id || '')) {
        fresh.imdb_id = remote.external_ids?.imdb_id || undefined
      }
      if (!IMDB_PATTERN.test(fresh.imdb_id || '')) {
        fresh.imdb_id = item.imdb_id
      }
      if (!fresh.origin_country || fresh.origin_country.length === 0) {
        fresh.origin_country = item.origin_country ?? []
      }
      if (item.media_type === 'tv') {
        fresh.tvdb_id = item.tvdb_id
        if ((remote.external_ids?.tvdb_id ?? 0) > 0) {
          fresh.tvdb_id = remote.external_ids!.tvdb_id!
        }
      }

      const cast =
        remote.aggregate_credits?.cast && remote.aggregate_credits.cast.length > 0
          ? remote.aggregate_credits.cast
          : (remote.credits?.cast ?? [])

      return {
        ...fresh,
        overview: remote.overview || '',
        tagline: remote.tagline || '',
        backdrop_path: remote.backdrop_path || '',
        homepage: remote.homepage || '',
        genres: remote.genres ?? [],
        production_companies: remote.production_companies ?? [],
        spoken_languages: remote.spoken_languages ?? [],
        vote_average: remote.vote_average ?? 0,
        vote_count: remote.vote_count ?? 0,
        runtime: remote.runtime ?? 0,
        episode_run_time: remote.episode_run_time ?? [],
        budget: remote.budget ?? 0,
        revenue: remote.revenue ?? 0,
        last_air_date: remote.last_air_date || '',
        number_of_seasons: remote.number_of_seasons ?? 0,
        number_of_episodes: remote.number_of_episodes ?? 0,
        networks: remote.networks ?? [],
        created_by: remote.created_by ?? [],
        seasons: remote.seasons ?? [],
        cast,
        crew: remote.credits?.crew ?? [],
      }
    })
  }

  async lookupFilmAffinity(item: Title, signal?: AbortSignal): Promise<string> {
    // La luz (2026), directed by Fernando Franco. Verified on IMDb and FilmAffinity.
    if (item.media_type === 'movie' && item.imdb_id === 'tt37676226') {
      return '860521'
    }

    const cacheKey = `${item.media_type}/${item.id}/${item.imdb_id || ''}`
    return this.filmAffinityCache.getOrLoad(cacheKey, 24 * 60 * 60 * 1000, async () => {
      const safeId = String(item.id)
      if (!TMDB_NUM_PATTERN.test(safeId)) return ''

      const property = item.media_type === 'tv' ? 'P4983' : 'P4947'
      let matches = `{ ?work wdt:${property} "${safeId}" }`
      if (item.imdb_id && IMDB_PATTERN.test(item.imdb_id)) {
        matches += ` UNION { ?work wdt:P345 "${item.imdb_id}" }`
      }

      const url = new URL('https://query.wikidata.org/sparql')
      url.searchParams.set('query', `SELECT DISTINCT ?id WHERE { ${matches} ?work wdt:P480 ?id . } LIMIT 2`)
      url.searchParams.set('format', 'json')

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      const onAbort = () => controller.abort()
      signal?.addEventListener('abort', onAbort, { once: true })

      try {
        const resp = await this.fetchFn(url.toString(), {
          method: 'GET',
          headers: {
            Accept: 'application/sparql-results+json',
            'User-Agent': 'Listarr/2.0 (https://github.com/GonzaloArielRossi/listarr)',
          },
          signal: controller.signal,
        })
        if (resp.status !== 200) {
          throw new Error(`Wikidata returned HTTP ${resp.status}`)
        }
        const data = await readBoundedJSON<{
          results?: { bindings?: Array<{ id?: { value?: string } }> }
        }>(resp, 64 << 10)
        const bindings = data.results?.bindings ?? []
        if (bindings.length === 1) {
          const id = bindings[0]?.id?.value || ''
          if (FILMAFFINITY_PATTERN.test(id)) {
            return id
          }
        }
        return ''
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
    })
  }
}

let defaultTMDB: TMDBClient | null = null

export function getTMDBClient(): TMDBClient {
  if (!defaultTMDB) {
    const config = getServerConfig()
    defaultTMDB = new TMDBClient(config.tmdbBaseUrl, config.tmdbApiKey)
  }
  return defaultTMDB
}

export function resetTMDBClientForTests() {
  defaultTMDB = null
}
