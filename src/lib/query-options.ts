import { queryOptions } from '@tanstack/react-query'
import {
  getProwlarrSettingsFn,
  getReleasePosterFn,
  getReleasesFn,
  getTitleAvailabilityFn,
  getTitleDetailsFn,
  getTitleFilmAffinityFn,
  getTitleMetadataFn,
  getWishlistFn,
  listRssSourcesFn,
  searchProwlarrFn,
  searchTmdbFn,
} from '../server/functions'
import type { MediaKind } from '../types/media'

export const queryKeys = {
  wishlist: ['wishlist'] as const,
  titleDetails: (kind: MediaKind, id: number) => ['title', kind, id, 'details'] as const,
  titleAvailability: (kind: MediaKind, id: number) => ['title', kind, id, 'availability'] as const,
  titleMetadata: (kind: MediaKind, id: number) => ['title', kind, id, 'metadata'] as const,
  titleFilmAffinity: (kind: MediaKind, id: number) => ['title', kind, id, 'filmaffinity'] as const,
  tmdbSearch: (q: string, page: number) => ['tmdb-search', q, page] as const,
  prowlarrSettings: ['prowlarr', 'settings'] as const,
  prowlarrSearch: (params: {
    kind: MediaKind
    q: string
    match?: 'title'
    imdb?: string
    tmdb?: string
    tvdb?: string
    alternate?: string
  }) => ['prowlarr', 'search', params] as const,
  rssSources: ['rss', 'sources'] as const,
  releases: ['rss', 'releases'] as const,
  releasePoster: (id: string) => ['rss', 'poster', id] as const,
}

export const wishlistQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.wishlist,
    queryFn: () => getWishlistFn(),
    staleTime: 60_000,
  })

export const titleDetailsQueryOptions = (kind: MediaKind, id: number) =>
  queryOptions({
    queryKey: queryKeys.titleDetails(kind, id),
    queryFn: () => getTitleDetailsFn({ data: { kind, id } }),
    staleTime: 5 * 60_000,
  })

export const titleAvailabilityQueryOptions = (kind: MediaKind, id: number) =>
  queryOptions({
    queryKey: queryKeys.titleAvailability(kind, id),
    queryFn: () => getTitleAvailabilityFn({ data: { kind, id } }),
    staleTime: 5 * 60_000,
    retry: 1,
  })

export const titleMetadataQueryOptions = (kind: MediaKind, id: number) =>
  queryOptions({
    queryKey: queryKeys.titleMetadata(kind, id),
    queryFn: () => getTitleMetadataFn({ data: { kind, id } }),
    staleTime: Infinity,
    retry: 1,
  })

export const titleFilmAffinityQueryOptions = (kind: MediaKind, id: number) =>
  queryOptions({
    queryKey: queryKeys.titleFilmAffinity(kind, id),
    queryFn: () => getTitleFilmAffinityFn({ data: { kind, id } }),
    staleTime: 24 * 60 * 60 * 1000,
    retry: 0,
  })

export const tmdbSearchQueryOptions = (q: string, page: number) =>
  queryOptions({
    queryKey: queryKeys.tmdbSearch(q, page),
    queryFn: () => searchTmdbFn({ data: { q, page } }),
    staleTime: 2 * 60_000,
    enabled: q.trim().length > 0,
  })

export const prowlarrSettingsQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.prowlarrSettings,
    queryFn: () => getProwlarrSettingsFn(),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  })

export const prowlarrSearchQueryOptions = (params: {
  kind: MediaKind
  q: string
  match?: 'title'
  imdb?: string
  tmdb?: string
  tvdb?: string
  alternate?: string
}) =>
  queryOptions({
    queryKey: queryKeys.prowlarrSearch(params),
    queryFn: () => searchProwlarrFn({ data: params }),
    staleTime: 60_000,
    retry: 0,
    enabled: params.q.trim().length > 0,
  })

export const rssSourcesQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.rssSources,
    queryFn: () => listRssSourcesFn(),
    staleTime: 30_000,
  })

export const releasesQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.releases,
    queryFn: () => getReleasesFn(),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
  })

export const releasePosterQueryOptions = (id: string) =>
  queryOptions({
    queryKey: queryKeys.releasePoster(id),
    queryFn: () => getReleasePosterFn({ data: { id } }),
    staleTime: 24 * 60 * 60 * 1000,
    retry: 0,
  })
