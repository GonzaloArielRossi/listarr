import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AuthService } from '../auth'
import { openDatabase } from '../db'
import { LibraryStore } from '../library'
import { TMDBClient, type FetchLike } from '../tmdb'

const MOVIE_FIXTURE = {
  id: 42,
  media_type: 'movie',
  title: 'Summer Signal',
  original_title: 'Summer Signal',
  original_language: 'en',
  release_date: '2024-08-02',
  poster_path: '/signal.jpg',
  status: 'Released',
  imdb_id: 'tt1000042',
  origin_country: ['CA', 'US'],
  production_countries: [{ iso_3166_1: 'MX' }],
}

const SHOW_FIXTURE = {
  id: 42,
  media_type: 'tv',
  name: 'Night Signal',
  original_name: 'Signal de nuit',
  original_language: 'fr',
  first_air_date: '2025-11-09',
  status: 'Returning Series',
  external_ids: { imdb_id: 'tt2000042', tvdb_id: 12345 },
  origin_country: ['FR'],
}

function createFakeTMDBFetch(): FetchLike {
  return async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.toString())

    if (url.hostname === 'query.wikidata.org') {
      const q = url.searchParams.get('query') || ''
      if (q.includes('wdt:P4947 "42"') && q.includes('wdt:P345 "tt1000042"')) {
        return Response.json({ results: { bindings: [{ id: { value: '123456' } }] } })
      }
      if (q.includes('wdt:P4983 "42"') && q.includes('wdt:P345 "tt2000042"')) {
        return Response.json({ results: { bindings: [{ id: { value: '654321' } }] } })
      }
      return Response.json({ results: { bindings: [] } })
    }

    if (url.searchParams.get('api_key') !== 'test-key') {
      return new Response('', { status: 401 })
    }

    const append = url.searchParams.get('append_to_response')
    switch (url.pathname) {
      case '/search/multi': {
        const q = url.searchParams.get('query')
        if (q === 'Signal') {
          return Response.json({
            total_pages: 2,
            results: [MOVIE_FIXTURE, SHOW_FIXTURE, { id: 42, media_type: 'person' }],
          })
        }
        if (q === '1917') {
          return Response.json({
            total_pages: 1,
            results: [{ id: 1917, media_type: 'movie', title: '1917' }],
          })
        }
        return Response.json({ total_pages: 0, results: [] })
      }
      case '/find/tt2000042':
        return Response.json({ tv_results: [SHOW_FIXTURE] })
      case '/movie/42':
        if (append === 'external_ids,credits') {
          return Response.json({
            ...MOVIE_FIXTURE,
            runtime: 102,
            genres: [{ name: 'Drama' }],
            overview: 'A film about a radio signal.',
            vote_average: 7.4,
            vote_count: 12,
            credits: {
              cast: [{ name: 'Alex Example', character: 'The Operator', profile_path: '' }],
              crew: [{ name: 'Dana Example', job: 'Director' }],
            },
          })
        }
        return Response.json(MOVIE_FIXTURE)
      case '/movie/45':
        return Response.json({
          id: 45,
          title: 'Indigo',
          production_countries: [{ iso_3166_1: 'ES' }],
        })
      case '/movie/42/release_dates':
        return Response.json({
          results: [
            {
              iso_3166_1: 'AR',
              release_dates: [{ type: 3, release_date: '2024-08-02T00:00:00.000Z' }],
            },
            {
              iso_3166_1: 'GB',
              release_dates: [{ type: 2, release_date: '2024-08-05T00:00:00.000Z' }],
            },
            {
              iso_3166_1: 'CA',
              release_dates: [
                { type: 3, release_date: '2099-01-01T00:00:00.000Z' },
                { type: 4, release_date: '2024-08-02T00:00:00.000Z' },
              ],
            },
          ],
        })
      case '/movie/42/watch/providers':
        return Response.json({
          results: {
            AR: { flatrate: [{ provider_id: 1, provider_name: 'Example TV' }] },
            CA: { rent: [{ provider_id: 2 }], buy: [{ provider_id: 3 }] },
            US: { ads: [{ provider_id: 4, provider_name: 'FreeStream' }] },
          },
        })
      case '/movie/43/release_dates':
        return Response.json({
          results: [
            {
              iso_3166_1: 'ES',
              release_dates: [{ type: 3, release_date: '2099-01-01T00:00:00.000Z' }],
            },
          ],
        })
      case '/movie/44/release_dates':
        return Response.json({
          results: [
            {
              iso_3166_1: 'ES',
              release_dates: [
                { type: 1, release_date: '2024-08-02T00:00:00.000Z' },
                { type: 4, release_date: '2024-08-02T00:00:00.000Z' },
              ],
            },
          ],
        })
      case '/movie/43/watch/providers':
      case '/movie/44/watch/providers':
        return Response.json({ results: { AR: { rent: [{ provider_id: 2 }] } } })
      case '/tv/42':
        if (append === 'external_ids,credits,aggregate_credits') {
          return Response.json({
            ...SHOW_FIXTURE,
            overview: 'A series about a radio signal.',
            created_by: [{ name: 'Dana Example' }],
            credits: { cast: [{ name: 'Guest Example', character: '', profile_path: '' }], crew: [] },
            aggregate_credits: {
              cast: [
                {
                  name: 'Riley Example',
                  character: '',
                  profile_path: '',
                  roles: [{ character: 'The Engineer' }, { character: 'The Caller' }],
                },
              ],
            },
            number_of_seasons: 1,
            seasons: [
              {
                name: 'Season 1',
                overview: '',
                poster_path: '',
                air_date: '2025-11-09',
                episode_count: 6,
                season_number: 1,
              },
            ],
          })
        }
        return Response.json(SHOW_FIXTURE)
      default:
        return new Response('', { status: 404 })
    }
  }
}

describe('LibraryStore and TMDBClient', () => {
  it('supports search by title, TMDB ID, IMDb ID, and title: prefix', async () => {
    const client = new TMDBClient('https://tmdb.test', 'test-key', createFakeTMDBFetch())

    const multi = await client.search('Signal', 1)
    expect(multi.titles.map((t) => t.media_type)).toEqual(['movie', 'tv'])
    expect(multi.total_pages).toBe(2)

    const numeric = await client.search('42', 1)
    expect(numeric.titles.map((t) => t.media_type)).toEqual(['movie', 'tv'])

    const imdb = await client.search('TT2000042', 1)
    expect(imdb.titles.map((t) => t.media_type)).toEqual(['tv'])

    const forcedTitle = await client.search('title:1917', 1)
    expect(forcedTitle.titles[0]?.title).toBe('1917')

    const missing = await client.search('999', 1)
    expect(missing.titles).toEqual([])
  })

  it('computes movie availability across regions accurately', async () => {
    const client = new TMDBClient('https://tmdb.test', 'test-key', createFakeTMDBFetch())

    const ar = await client.availability('movie', 42, 'AR')
    expect(ar).toMatchObject({
      region: 'AR',
      theatrical: true,
      theatrical_region: 'AR',
      streaming: true,
      providers: ['Example TV'],
    })

    const gb = await client.availability('movie', 42, 'GB')
    expect(gb).toMatchObject({
      region: 'GB',
      theatrical: true,
      theatrical_region: 'GB',
      regional_streaming: false,
      worldwide_streaming: true,
      worldwide_regions_count: 2,
      streaming: true,
    })
    expect(gb.worldwide_providers).toEqual(['Example TV', 'FreeStream'])

    const ca = await client.availability('movie', 42, 'CA')
    expect(ca).toMatchObject({
      region: 'CA',
      theatrical: true,
      theatrical_region: 'AR',
      regional_streaming: false,
      worldwide_streaming: true,
      streaming: true,
    })

    const upcoming = await client.availability('movie', 43, 'AR')
    expect(upcoming).toMatchObject({ region: 'AR', upcoming: true, theatrical: false })

    const digitalOnly = await client.availability('movie', 44, 'AR')
    expect(digitalOnly).toMatchObject({
      region: 'AR',
      upcoming: false,
      theatrical: false,
      streaming: false,
    })
  })

  it('migrates legacy wishlist.json into SQLite, isolates users, backfills metadata, preserves archived items, and rejects symlinks', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'listarr-lib-'))
    const legacyPath = path.join(tmpDir, 'wishlist.json')
    const dbPath = path.join(tmpDir, 'listarr.db')
    const legacy = [
      { id: 42, media_type: 'movie', imdb_id: 'tt9999942', poster_path: '/legacy.jpg' },
      { id: 42, media_type: 'tv', origin_country: ['FR'] },
      { id: 45, media_type: 'movie' },
      { id: 46, media_type: 'movie', trashed: true },
    ]
    await fs.writeFile(legacyPath, JSON.stringify(legacy), { mode: 0o600 })

    const db = openDatabase(dbPath, tmpDir)
    const auth = new AuthService(db)
    const admin = auth.listUsers()[0]!
    const secondUser = auth.createUser({
      username: 'alice',
      password: 'password123',
      role: 'user',
    })

    const store = new LibraryStore(db)
    const client = new TMDBClient('https://tmdb.test', 'test-key', createFakeTMDBFetch())

    for (const [kind, id] of [
      ['movie', 42],
      ['tv', 42],
      ['movie', 45],
    ] as const) {
      const details = await client.details(kind, id)
      await store.fillMetadata(admin.id, details)
    }

    // Second user has an isolated wishlist
    expect(await store.snapshot(secondUser.id)).toEqual([])
    await store.add(secondUser.id, {
      id: 45,
      media_type: 'movie',
      title: 'Indigo',
      original_title: 'Indigo',
      release_date: '',
      status: '',
      original_language: 'es',
      poster_path: '',
      imdb_id: '',
      origin_country: ['ES'],
    })
    expect(await store.snapshot(secondUser.id)).toHaveLength(1)
    db.close()

    const reopenedDb = openDatabase(dbPath, tmpDir)
    const reopened = new LibraryStore(reopenedDb)
    const visible = await reopened.snapshot(admin.id)
    expect(visible).toHaveLength(3)

    const movie = await reopened.find(admin.id, 'movie', 42)
    expect(movie?.origin_country).toEqual(['CA', 'US'])
    expect(movie?.imdb_id).toBe('tt9999942')
    expect(movie?.poster_path).toBe('/legacy.jpg')
    expect(movie?.release_date).toBe('2024-08-02')

    const show = await reopened.find(admin.id, 'tv', 42)
    expect(show?.tvdb_id).toBe(12345)
    expect(show?.imdb_id).toBe('tt2000042')

    const archived = await reopened.find(admin.id, 'movie', 46)
    expect(archived?.trashed).toBe(true)

    // Delete TV show does not affect movie with same ID
    await reopened.remove(admin.id, 'tv', 42)
    expect(await reopened.find(admin.id, 'tv', 42)).toBeUndefined()
    expect(await reopened.find(admin.id, 'movie', 42)).toBeDefined()
    reopenedDb.close()

    // Symlink rejection test on SQLite database file
    const symlinkPath = path.join(tmpDir, 'evil.db')
    await fs.symlink(dbPath, symlinkPath)
    expect(() => openDatabase(symlinkPath)).toThrow(/symlink/i)
  })

  it('loads full details with aggregate credits and FilmAffinity Wikidata IDs', async () => {
    const client = new TMDBClient('https://tmdb.test', 'test-key', createFakeTMDBFetch())

    const tvFull = await client.fullDetails({
      id: 42,
      media_type: 'tv',
      title: 'Night Signal',
      original_title: 'Signal de nuit',
      release_date: '2025-11-09',
      status: 'Returning Series',
      original_language: 'fr',
      poster_path: '',
      imdb_id: 'tt2000042',
      origin_country: ['FR'],
    })
    expect(tvFull.tvdb_id).toBe(12345)
    expect(tvFull.cast[0]?.name).toBe('Riley Example')
    expect(tvFull.cast[0]?.roles).toHaveLength(2)

    expect(
      await client.lookupFilmAffinity({
        id: 42,
        media_type: 'movie',
        title: 'Summer Signal',
        original_title: '',
        release_date: '',
        status: '',
        original_language: 'en',
        poster_path: '',
        imdb_id: 'tt1000042',
        origin_country: ['CA'],
      }),
    ).toBe('123456')

    // Hardcoded override for La luz (2026)
    expect(
      await client.lookupFilmAffinity({
        id: 46,
        media_type: 'movie',
        title: 'La luz',
        original_title: 'La luz',
        release_date: '2026-06-05',
        status: '',
        original_language: 'es',
        poster_path: '',
        imdb_id: 'tt37676226',
        origin_country: ['ES'],
      }),
    ).toBe('860521')
  })
})
