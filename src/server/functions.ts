import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  displayTitle,
  languageKey,
  languageName,
  matchesWishlist,
  normalizeText,
  releaseYear,
} from '../lib/format'
import {
  IMDB_PATTERN,
  mediaKindSchema,
  tmdbIdSchema,
  type ReleasesPageResponse,
  type WishlistPageResponse,
} from '../types/media'
import { getServerConfig } from './env'
import { getLibraryStore, hasCompleteMetadata } from './library'
import { getProwlarrService } from './prowlarr'
import { getRSSService } from './rss'
import { getTMDBClient } from './tmdb'

// ── Wishlist ────────────────────────────────────────────────────────────────

export const getWishlistFn = createServerFn({ method: 'GET' }).handler(async () => {
  return getLibraryStore().snapshot()
})

export const getWishlistPageFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      cursor: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(60).default(24),
      q: z.string().max(256).optional(),
      kind: mediaKindSchema.optional(),
      lang: z.string().max(16).optional(),
      sort: z.enum(['recent', 'title', 'year']).optional().default('recent'),
    }),
  )
  .handler(async ({ data }): Promise<WishlistPageResponse> => {
    const all = await getLibraryStore().snapshot()
    const movieCount = all.filter((t) => t.media_type === 'movie').length
    const tvCount = all.length - movieCount

    const languages = Array.from(new Set(all.map(languageKey))).sort((a, b) =>
      languageName(a).localeCompare(languageName(b)),
    )

    const normalized = normalizeText((data.q || '').trim())
    let filtered = all.filter((item) => {
      if (data.kind && item.media_type !== data.kind) return false
      if (data.lang && languageKey(item) !== data.lang) return false
      if (normalized) {
        const haystacks = [item.title, item.original_title, String(item.id), item.imdb_id || '']
        if (!haystacks.some((val) => normalizeText(val).includes(normalized))) return false
      }
      return true
    })

    if (data.sort === 'title') {
      filtered = [...filtered].sort((a, b) => displayTitle(a).localeCompare(displayTitle(b)))
    } else if (data.sort === 'year') {
      filtered = [...filtered].sort((a, b) =>
        releaseYear(b.release_date).localeCompare(releaseYear(a.release_date)),
      )
    }

    const slice = filtered.slice(data.cursor, data.cursor + data.limit)
    const nextCursor = data.cursor + slice.length < filtered.length ? data.cursor + slice.length : null

    return {
      items: slice,
      nextCursor,
      totalCount: all.length,
      filteredCount: filtered.length,
      movieCount,
      tvCount,
      languages,
    }
  })

export const addTitleFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: tmdbIdSchema,
      media_type: mediaKindSchema,
    }),
  )
  .handler(async ({ data }) => {
    const library = getLibraryStore()
    const current = await library.find(data.media_type, data.id)
    if (current && !current.trashed) {
      return { title: current, added: false }
    }
    const item = current
      ? current
      : await getTMDBClient().details(data.media_type, data.id)
    return library.add(item)
  })

export const deleteTitleFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: tmdbIdSchema,
      media_type: mediaKindSchema,
    }),
  )
  .handler(async ({ data }) => {
    await getLibraryStore().remove(data.media_type, data.id)
    return { ok: true }
  })

export const getTitleMetadataFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      kind: mediaKindSchema,
      id: tmdbIdSchema,
    }),
  )
  .handler(async ({ data }) => {
    const library = getLibraryStore()
    const item = await library.find(data.kind, data.id)
    if (!item || item.trashed) {
      throw new Error('This title is no longer in the library.')
    }
    if (hasCompleteMetadata(item)) {
      return item
    }
    const details = await getTMDBClient().details(item.media_type, item.id)
    const { title, found } = await library.fillMetadata(details)
    if (!found) {
      throw new Error('This title is no longer in the library.')
    }
    return title
  })

export const getTitleAvailabilityFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      kind: mediaKindSchema,
      id: tmdbIdSchema,
    }),
  )
  .handler(async ({ data }) => {
    const library = getLibraryStore()
    const item = await library.find(data.kind, data.id)
    if (!item || item.trashed) {
      throw new Error('This title is no longer in the library.')
    }
    const { tmdbRegion } = getServerConfig()
    return getTMDBClient().availability(data.kind, data.id, tmdbRegion)
  })

export const getBatchAvailabilityFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      items: z
        .array(
          z.object({
            kind: mediaKindSchema,
            id: tmdbIdSchema,
          }),
        )
        .min(1)
        .max(36),
    }),
  )
  .handler(async ({ data }) => {
    const library = getLibraryStore()
    const allowed: Array<{ kind: 'movie' | 'tv'; id: number }> = []
    for (const entry of data.items) {
      const found = await library.find(entry.kind, entry.id)
      if (found && !found.trashed) {
        allowed.push(entry)
      }
    }
    const { tmdbRegion } = getServerConfig()
    return getTMDBClient().availabilityBatch(allowed, tmdbRegion)
  })

export const getTitleDetailsFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      kind: mediaKindSchema,
      id: tmdbIdSchema,
    }),
  )
  .handler(async ({ data }) => {
    const library = getLibraryStore()
    const item = await library.find(data.kind, data.id)
    if (!item || item.trashed) {
      throw new Error('This title is no longer in the library.')
    }
    return getTMDBClient().fullDetails(item)
  })

export const getTitleFilmAffinityFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      kind: mediaKindSchema,
      id: tmdbIdSchema,
    }),
  )
  .handler(async ({ data }) => {
    const library = getLibraryStore()
    const item = await library.find(data.kind, data.id)
    if (!item || item.trashed) {
      throw new Error('This title is no longer in the library.')
    }
    const target = { ...item }
    if (!IMDB_PATTERN.test(target.imdb_id || '')) {
      try {
        const details = await getTMDBClient().details(target.media_type, target.id)
        target.imdb_id = details.imdb_id
      } catch {
        // Proceed with TMDB ID only
      }
    }
    try {
      const id = await getTMDBClient().lookupFilmAffinity(target)
      return { id }
    } catch {
      throw new Error('FilmAffinity lookup is temporarily unavailable.')
    }
  })

// ── TMDB Search ─────────────────────────────────────────────────────────────

export const searchTmdbFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      q: z
        .string()
        .trim()
        .min(1, 'Enter a title or ID.')
        .refine(
          (val) => Buffer.byteLength(val, 'utf8') <= 256,
          'Enter a title or ID (up to 256 bytes).',
        ),
      page: z.coerce.number().int().min(1).max(500).default(1),
    }),
  )
  .handler(async ({ data }) => {
    return getTMDBClient().search(data.q, data.page)
  })

// ── Prowlarr ────────────────────────────────────────────────────────────────

export const getProwlarrSettingsFn = createServerFn({ method: 'GET' }).handler(async () => {
  return getProwlarrService().getPublicSettings()
})

export const saveProwlarrSettingsFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      url: z.string().trim().min(1).max(1024),
      api_key: z.string().max(256).optional().default(''),
    }),
  )
  .handler(async ({ data }) => {
    return getProwlarrService().saveSettings(data)
  })

export const searchProwlarrFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      kind: mediaKindSchema,
      q: z.string().trim().min(1).max(256),
      match: z.enum(['title']).optional(),
      imdb: z.string().max(32).optional(),
      tmdb: z.string().max(32).optional(),
      tvdb: z.string().max(32).optional(),
      alternate: z.string().max(256).optional(),
    }),
  )
  .handler(async ({ data }) => {
    return getProwlarrService().searchTracker({
      kind: data.kind,
      query: data.q,
      match: data.match,
      imdb: data.imdb,
      tmdb: data.tmdb,
      tvdb: data.tvdb,
      alternate: data.alternate,
    })
  })

// ── RSS Releases ────────────────────────────────────────────────────────────

export const listRssSourcesFn = createServerFn({ method: 'GET' }).handler(async () => {
  return getRSSService().listSources()
})

export const addRssSourceFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      name: z.string().trim().max(100).optional().default(''),
      url: z.string().trim().min(1).max(4096),
    }),
  )
  .handler(async ({ data }) => {
    return getRSSService().addSource(data)
  })

export const deleteRssSourceFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: z.string().min(1).max(128),
    }),
  )
  .handler(async ({ data }) => {
    await getRSSService().deleteSource(data.id)
    return { ok: true }
  })

export const getReleasesFn = createServerFn({ method: 'GET' }).handler(async () => {
  return getRSSService().getReleases()
})

export const getReleasesPageFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      cursor: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(60).default(24),
      kind: mediaKindSchema.optional(),
      tracker: z.string().max(100).optional(),
      wishlistOnly: z.boolean().optional().default(false),
    }),
  )
  .handler(async ({ data }): Promise<ReleasesPageResponse> => {
    const [feedData, saved] = await Promise.all([
      getRSSService().getReleases(),
      getLibraryStore().snapshot(),
    ])

    const trackers = Array.from(new Set(feedData.sources.map((s) => s.name))).sort((a, b) =>
      a.localeCompare(b),
    )

    const enriched = feedData.items.map((item) => ({
      ...item,
      onWishlist: saved.some((title) => matchesWishlist(item, title)),
    }))

    const filtered = enriched.filter((item) => {
      if (data.kind && item.kind !== data.kind) return false
      if (data.tracker && item.tracker !== data.tracker) return false
      if (data.wishlistOnly && !item.onWishlist) return false
      return true
    })

    const slice = filtered.slice(data.cursor, data.cursor + data.limit)
    const nextCursor =
      data.cursor + slice.length < filtered.length ? data.cursor + slice.length : null

    return {
      items: slice,
      nextCursor,
      totalCount: feedData.items.length,
      filteredCount: filtered.length,
      sources: feedData.sources,
      failed: feedData.failed,
      trackers,
    }
  })

export const getReleasePosterFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      id: z.string().regex(/^[0-9a-f]{32}$/, 'Invalid release ID.'),
    }),
  )
  .handler(async ({ data }) => {
    return getRSSService().getReleasePoster(data.id)
  })

export const getBatchReleasePostersFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      ids: z.array(z.string().regex(/^[0-9a-f]{32}$/)).min(1).max(24),
    }),
  )
  .handler(async ({ data }) => {
    const rss = getRSSService()
    const entries = await Promise.all(
      data.ids.map(async (id) => {
        try {
          const meta = await rss.getReleasePoster(id)
          return [id, meta] as const
        } catch {
          return [id, null] as const
        }
      }),
    )
    return Object.fromEntries(entries)
  })
