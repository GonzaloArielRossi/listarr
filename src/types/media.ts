import { z } from 'zod'

export const MAX_TMDB_ID = 2_147_483_647
export const IMDB_PATTERN = /^tt[0-9]+$/
export const TMDB_NUM_PATTERN = /^[0-9]+$/
export const FILMAFFINITY_PATTERN = /^[0-9]{6,7}$/
export const TMDB_POSTER_PATTERN = /^\/[\w-]+\.(jpe?g|png|webp)$/i

export const mediaKindSchema = z.enum(['movie', 'tv'])
export type MediaKind = z.infer<typeof mediaKindSchema>

export const tmdbIdSchema = z.coerce.number().int().min(1).max(MAX_TMDB_ID)

export interface Title {
  id: number
  media_type: MediaKind
  title: string
  original_title: string
  release_date: string
  status: string
  original_language: string
  poster_path: string
  imdb_id?: string
  tvdb_id?: number
  origin_country: string[] | null
}

export interface StoredTitle extends Title {
  /** Preserves titles set aside by older versions of Listarr. */
  trashed?: boolean
}

export interface SearchResult {
  titles: Title[]
  page: number
  total_pages: number
}

export interface MovieAvailability {
  providers?: string[]
  watch_url?: string
  region: string
  theatrical: boolean
  theatrical_region?: string
  upcoming: boolean
  /** True when streamable in the configured region OR worldwide. */
  streaming: boolean
  /** True when streamable specifically in the configured TMDB_REGION. */
  regional_streaming?: boolean
  /** True when streamable in any country worldwide via TMDB watch providers. */
  worldwide_streaming?: boolean
  /** Top streaming services worldwide sorted by number of countries. */
  worldwide_providers?: string[]
  /** Number of countries where streaming (flatrate/free/ads) is available. */
  worldwide_regions_count?: number
}

export interface NamedCredit {
  name: string
}

export interface CastCredit {
  name: string
  character: string
  profile_path: string
  roles?: Array<{ character: string }>
}

export interface CrewCredit {
  name: string
  job: string
}

export interface SeasonSummary {
  name: string
  overview: string
  poster_path: string
  air_date: string
  episode_count: number
  season_number: number
}

export interface TitlePageDetails extends Title {
  overview: string
  tagline: string
  backdrop_path: string
  homepage: string
  genres: NamedCredit[]
  production_companies: NamedCredit[]
  spoken_languages: Array<{ english_name: string }>
  vote_average: number
  vote_count: number
  runtime: number
  episode_run_time: number[]
  budget: number
  revenue: number
  last_air_date: string
  number_of_seasons: number
  number_of_episodes: number
  networks: NamedCredit[]
  created_by: NamedCredit[]
  seasons: SeasonSummary[]
  cast: CastCredit[]
  crew: CrewCredit[]
}

export interface ProwlarrPublicSettings {
  url: string
  online: boolean
  connected: boolean
}

export interface TrackerCategory {
  name: string
}

export interface TrackerResult {
  title: string
  indexer: string
  size: number
  seeders: number | null
  leechers: number | null
  age: number | null
  grabs: number | null
  protocol: 'torrent' | 'usenet'
  tracker_url: string
  download_url?: string
  categories: TrackerCategory[]
}

export interface TorrentResult {
  title: string
  indexer: string
  size: number
  seeders: number | null
  url: string
}

export interface PublicRSSSource {
  id: string
  name: string
  host: string
}

export interface RSSRelease {
  id: string
  title: string
  tracker: string
  kind: MediaKind | ''
  category: string
  url: string
  published?: string
  poster_path?: string
  tmdb_id?: number
  imdb_id?: string
  release_year?: string
}

export interface RSSReleasesResponse {
  items: RSSRelease[]
  sources: PublicRSSSource[]
  failed: string[]
}

export interface RSSTitleMetadata {
  kind?: MediaKind | ''
  poster_path: string
  release_date: string
}

export interface WishlistPageResponse {
  items: Title[]
  nextCursor: number | null
  totalCount: number
  filteredCount: number
  movieCount: number
  tvCount: number
  languages: string[]
}

export interface ReleasesPageItem extends RSSRelease {
  onWishlist: boolean
}

export interface ReleasesPageResponse {
  items: ReleasesPageItem[]
  nextCursor: number | null
  totalCount: number
  filteredCount: number
  sources: PublicRSSSource[]
  failed: string[]
  trackers: string[]
}
