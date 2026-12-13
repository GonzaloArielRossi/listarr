import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../db'
import { ProwlarrService, type FetchLike } from '../prowlarr'

describe('ProwlarrService', () => {
  it('saves settings with 0600 permissions, never leaks API keys, sanitizes links, and proxies downloads', async () => {
    const key = 'prowlarr-fixture-key-42'
    const base = 'http://prowlarr.test:9696/arr'
    const magnet = 'magnet:?xt=urn:btih:12345'
    const torrent = 'd4:infodee'

    const fakeFetch: FetchLike = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString())
      const headers = new Headers(init?.headers)
      if (headers.get('X-Api-Key') !== key) {
        return new Response('', { status: 401 })
      }
      if (url.pathname === '/arr/api/v1/system/status') {
        return Response.json({ appName: 'Prowlarr' })
      }
      if (url.pathname === '/arr/api/v1/search') {
        return Response.json([
          {
            title: 'Fixture film 1080p',
            indexer: 'Fixture',
            size: 1073741824,
            seeders: 8,
            leechers: 2,
            age: 96,
            grabs: 45,
            categories: [{ id: 2000, name: 'Movies' }],
            infoUrl: 'https://tracker.test/movies/42',
            protocol: 'torrent',
            downloadUrl: `https://proxied.test/arr/9/download?apikey=${key}&link=opaque-torrent&file=Fixture+film`,
          },
          {
            title: 'Fixture film 720p',
            seeders: 0,
            infoUrl: 'javascript:alert(1)',
            commentUrl: 'https://tracker.test/movies/43',
            protocol: 'torrent',
            magnetUrl: `http://prowlarr.test:9696/arr/9/download?apikey=${key}&link=opaque-magnet`,
          },
          {
            title: 'Direct magnet',
            protocol: 'torrent',
            magnetUrl: magnet,
          },
          {
            title: 'Usenet release',
            protocol: 'usenet',
            downloadUrl: 'https://indexer.test/fixture',
          },
          {
            title: 'Invalid link',
            protocol: 'torrent',
            downloadUrl: 'javascript:alert(1)',
          },
          {
            title: 'Credential in link',
            infoUrl: 'https://indexer.test/fixture?api%6bey=secret',
            protocol: 'torrent',
            downloadUrl: 'https://indexer.test/fixture?api%6bey=secret',
          },
        ])
      }
      if (url.pathname === '/arr/9/download') {
        if (url.searchParams.get('apikey') !== key) {
          return new Response('', { status: 401 })
        }
        if (url.searchParams.get('link') === 'opaque-torrent') {
          return new Response(torrent, { status: 200 })
        }
        if (url.searchParams.get('link') === 'opaque-magnet') {
          return new Response(null, { status: 302, headers: { Location: magnet } })
        }
      }
      return new Response('', { status: 404 })
    }

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'listarr-prowlarr-'))
    const dbPath = path.join(tmpDir, 'listarr.db')
    const db = openDatabase(dbPath)
    const service = new ProwlarrService(db, fakeFetch)

    await expect(service.searchTracker({ kind: 'movie', query: 'Film' })).rejects.toThrow(
      /Connect Prowlarr/,
    )

    const saved = await service.saveSettings({ url: `${base}/`, api_key: key })
    expect(saved).toEqual({ url: base, online: true, connected: true })
    expect(JSON.stringify(saved)).not.toContain(key)

    await expect(service.saveSettings({ url: base, api_key: 'wrong' })).rejects.toThrow(
      /rejected the API key/i,
    )

    const stat = await fs.stat(dbPath)
    expect(stat.mode & 0o777).toBe(0o600)

    const results = await service.searchTracker({
      kind: 'movie',
      query: 'Mi película',
      match: 'title',
    })
    const serialized = JSON.stringify(results)
    expect(serialized).not.toContain(key)
    expect(serialized).not.toContain('opaque-')
    expect(serialized).not.toContain('javascript:')
    expect(results).toHaveLength(6)
    expect(results[0]?.tracker_url).toBe('https://tracker.test/movies/42')
    expect(results[1]?.tracker_url).toBe('https://tracker.test/movies/43')
    expect(results[5]?.tracker_url).toBe('')

    // Resolve proxied torrent & magnet downloads
    const token0 = results[0]!.download_url!.split('/').pop()!
    const resolvedTorrent = await service.resolveDownload(token0)
    expect(resolvedTorrent.kind).toBe('torrent')
    if (resolvedTorrent.kind === 'torrent') {
      expect(new TextDecoder().decode(resolvedTorrent.data)).toBe(torrent)
    }

    const token1 = results[1]!.download_url!.split('/').pop()!
    const resolvedMagnet = await service.resolveDownload(token1)
    expect(resolvedMagnet).toEqual({ kind: 'magnet', url: magnet })

    // Re-saving settings keeps key when blank and invalidates previous tokens
    await service.saveSettings({ url: base, api_key: '' })
    await expect(service.resolveDownload(token0)).rejects.toThrow(/expired/i)
    db.close()
  })

  it('migrates legacy prowlarr.json into SQLite on first open', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'listarr-prowlarr-legacy-'))
    await fs.writeFile(
      path.join(tmpDir, 'prowlarr.json'),
      JSON.stringify({ url: 'http://prowlarr.local:9696/', api_key: 'legacy-key' }),
      { mode: 0o600 },
    )
    const db = openDatabase(path.join(tmpDir, 'listarr.db'), tmpDir)
    const fakeFetch: FetchLike = async () => Response.json({ appName: 'Prowlarr' })
    const service = new ProwlarrService(db, fakeFetch)
    const status = await service.getPublicSettings()
    expect(status).toEqual({ url: 'http://prowlarr.local:9696', online: true, connected: true })
    db.close()
  })

  it('runs parallel ID + title queries, deduplicates releases, and blocks invalid IDs', async () => {
    const db = openDatabase(':memory:')
    const seenRequests: Array<[string, string, string]> = []

    const fakeFetch: FetchLike = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString())
      if (url.pathname === '/api/v1/system/status') {
        return Response.json({ appName: 'Prowlarr' })
      }
      const q = url.searchParams.get('query') || ''
      seenRequests.push([
        q,
        url.searchParams.get('type') || '',
        url.searchParams.get('categories') || '',
      ])
      if (q === '{imdbid:tt2000042}') {
        return Response.json([
          { guid: 'same-release', indexerId: 3, title: 'Signal S01', protocol: 'torrent' },
        ])
      }
      if (q === 'Signal de nuit') {
        return Response.json([
          {
            guid: 'same-release',
            indexerId: 3,
            title: 'Signal S01',
            protocol: 'torrent',
            infoUrl: 'https://tracker.test/thread/3',
          },
        ])
      }
      if (q === 'Night Signal') {
        return Response.json([
          { guid: 'other-release', indexerId: 3, title: 'Night Signal S01', protocol: 'torrent' },
        ])
      }
      if (q === '{tmdbid:42}') {
        return new Response('', { status: 503 })
      }
      return Response.json([])
    }

    const service = new ProwlarrService(db, fakeFetch)
    await service.saveSettings({ url: 'https://prowlarr.test', api_key: 'fixture-key' })

    const results = await service.searchTracker({
      kind: 'tv',
      query: 'Signal de nuit',
      alternate: 'Night Signal',
      imdb: 'tt2000042',
      tmdb: '42',
      tvdb: '12345',
    })
    expect(results).toHaveLength(2)
    expect(results[0]?.tracker_url).toBe('https://tracker.test/thread/3')
    expect(results[1]?.title).toBe('Night Signal S01')
    expect(seenRequests).toHaveLength(5)

    // Invalid IDs never reach Prowlarr
    seenRequests.length = 0
    await expect(
      service.searchTracker({ kind: 'movie', query: 'tvdb:12345' }),
    ).rejects.toThrow(/TVDB searches require a show/i)
    await expect(
      service.searchTracker({ kind: 'tv', query: 'tmdb:nope' }),
    ).rejects.toThrow(/valid IMDb, TMDB, or TVDB ID/i)
    expect(seenRequests).toHaveLength(0)
    db.close()
  })
})
