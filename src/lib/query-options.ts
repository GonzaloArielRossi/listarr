import { infiniteQueryOptions, keepPreviousData, queryOptions } from '@tanstack/react-query'
import {
  getCurrentUserFn,
  getProwlarrSettingsFn,
  getReleasePosterFn,
  getReleasesFn,
  getReleasesPageFn,
  getTitleAvailabilityFn,
  getTitleDetailsFn,
  getTitleFilmAffinityFn,
  getTitleMetadataFn,
  getWishlistFn,
  getWishlistPageFn,
  listRssSourcesFn,
  listUsersFn,
  searchProwlarrFn,
  searchTmdbFn,
} from '../server/functions'
import type { MediaKind } from '../types/media'

export const WISHLIST_PAGE_SIZE = 24
export const RELEASES_PAGE_SIZE = 24

export const queryKeys = {
  currentUser: ['auth', 'me'] as const,
  users: ['auth', 'users'] as const,
  wishlist: ['wishlist'] as const,
  wishlistPages: (filters: {
    q?: string
    kind?: MediaKind
    lang?: string
    sort?: 'recent' | 'title' | 'year'
  }) => ['wishlist', 'pages', filters] as const,
  titleDetails: (kind: MediaKind, id: number) => ['title', kind, id, 'details'] as const,
  titleAvailability: (kind: MediaKind, id: number) => ['title', kind, id, 'availability'] as const,
  titleMetadata: (kind: MediaKind, id: number) => ['title', kind, id, 'metadata'] as const,
  titleFilmAffinity: (kind: MediaKind, id: number) => ['title', kind, id, 'filmaffinity'] as const,
  tmdbSearchInfinite: (q: string) => ['tmdb-search-infinite', q] as const,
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
  releasesPages: (filters: {
    kind?: MediaKind
    tracker?: string
    wishlistOnly?: boolean
  }) => ['rss', 'releases-pages', filters] as const,
  releasePoster: (id: string) => ['rss', 'poster', id] as const,
}

export const currentUserQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.currentUser,
    queryFn: () => getCurrentUserFn(),
    staleTime: 60_000,
    retry: 0,
  })

export const usersListQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.users,
    queryFn: () => listUsersFn(),
    staleTime: 30_000,
  })

export const wishlistQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.wishlist,
    queryFn: () => getWishlistFn(),
    staleTime: 60_000,
  })

export const wishlistInfiniteQueryOptions = (filters: {
  q?: string
  kind?: MediaKind
  lang?: string
  sort?: 'recent' | 'title' | 'year'
}) =>
  infiniteQueryOptions({
    queryKey: queryKeys.wishlistPages(filters),
    queryFn: ({ pageParam }) =>
      getWishlistPageFn({
        data: {
          cursor: pageParam,
          limit: WISHLIST_PAGE_SIZE,
          q: filters.q || undefined,
          kind: filters.kind,
          lang: filters.lang || undefined,
          sort: filters.sort ?? 'recent',
        },
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })

export const titleDetailsQueryOptions = (kind: MediaKind, id: number) =>
  queryOptions({
    queryKey: queryKeys.titleDetails(kind, id),
    queryFn: () => getTitleDetailsFn({ data: { kind, id } }),
    staleTime: 10 * 60_000,
  })

export const titleAvailabilityQueryOptions = (kind: MediaKind, id: number) =>
  queryOptions({
    queryKey: queryKeys.titleAvailability(kind, id),
    queryFn: () => getTitleAvailabilityFn({ data: { kind, id } }),
    staleTime: 15 * 60_000,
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

export const tmdbSearchInfiniteQueryOptions = (q: string) =>
  infiniteQueryOptions({
    queryKey: queryKeys.tmdbSearchInfinite(q),
    queryFn: ({ pageParam }) => searchTmdbFn({ data: { q, page: pageParam } }),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.total_pages ? lastPage.page + 1 : undefined,
    staleTime: 5 * 60_000,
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

export const releasesInfiniteQueryOptions = (filters: {
  kind?: MediaKind
  tracker?: string
  wishlistOnly?: boolean
}) =>
  infiniteQueryOptions({
    queryKey: queryKeys.releasesPages(filters),
    queryFn: ({ pageParam }) =>
      getReleasesPageFn({
        data: {
          cursor: pageParam,
          limit: RELEASES_PAGE_SIZE,
          kind: filters.kind,
          tracker: filters.tracker || undefined,
          wishlistOnly: filters.wishlistOnly ?? false,
        },
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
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
