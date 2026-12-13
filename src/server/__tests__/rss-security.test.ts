import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../db'
import { RSSService, type FeedFetcher } from '../rss'
import {
  applySecurityHeaders,
  isCrossOriginRequestAllowed,
  SlidingWindowRateLimiter,
} from '../security'
import { isPublicIP } from '../ssrf'
import { TMDBClient } from '../tmdb'

const UNIT_RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Example</title>
<item><title>Summer.Signal.2024.1080p</title><category>Movies</category>
<link>https://unit.example/tracker/torrent/download/42.private-rss-key</link><guid>42</guid>
<description><![CDATA[TMDB link: <a href="https://anon.to?https://www.themoviedb.org/movie/42">42</a>]]></description>
<pubDate>Fri, 4 Dec 2026 12:00:00 +0000</pubDate></item>
</channel></rss>`

const ATOM_RSS = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
<entry><title>Night Signal S01</title><category term="TV"/><updated>2026-12-05T10:00:00Z</updated>
<link rel="enclosure" href="https://atom.example/download?id=8"/>
<link rel="alternate" href="details.php?id=8&amp;token=another-secret" />
<summary>https://www.themoviedb.org/tv/42</summary>
<media:thumbnail url="https://image.tmdb.org/t/p/w342/night.jpg"/>
</entry><entry><title>Download only</title><link rel="enclosure" href="https://atom.example/download/99"/></entry>
</feed>`

describe('SSRF & Security primitives', () => {
  it('blocks private, loopback, link-local, CGNAT, and non-global IPv6 addresses', () => {
    const blocked = [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '2001:db8::1',
    ]
    for (const ip of blocked) {
      expect(isPublicIP(ip), `expected ${ip} to be blocked`).toBe(false)
    }

    const allowed = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']
    for (const ip of allowed) {
      expect(isPublicIP(ip), `expected ${ip} to be allowed`).toBe(true)
    }
  })

  it('enforces cross-origin protection on mutating requests', () => {
    expect(
      isCrossOriginRequestAllowed(
        new Request('https://listarr.local/api/test', {
          method: 'POST',
          headers: { 'sec-fetch-site': 'cross-site' },
        }),
      ),
    ).toBe(false)

    expect(
      isCrossOriginRequestAllowed(
        new Request('https://listarr.local/api/test', {
          method: 'POST',
          headers: { 'sec-fetch-site': 'same-origin' },
        }),
      ),
    ).toBe(true)

    expect(
      isCrossOriginRequestAllowed(
        new Request('https://listarr.local/api/test', {
          method: 'POST',
          headers: { origin: 'https://evil.example', host: 'listarr.local' },
        }),
      ),
    ).toBe(false)

    expect(
      isCrossOriginRequestAllowed(
        new Request('https://listarr.local/api/test', {
          method: 'GET',
          headers: { 'sec-fetch-site': 'cross-site' },
        }),
      ),
    ).toBe(true)
  })

  it('enforces sliding-window rate limits and strict CSP headers', () => {
    const limiter = new SlidingWindowRateLimiter(2, 1000)
    expect(limiter.allow('ip1', 100)).toBe(true)
    expect(limiter.allow('ip1', 200)).toBe(true)
    expect(limiter.allow('ip1', 300)).toBe(false)
    expect(limiter.allow('ip1', 1200)).toBe(true)

    const headers = new Headers()
    applySecurityHeaders(headers, true)
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(headers.get('X-Frame-Options')).toBe('DENY')
    expect(headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(headers.get('Cache-Control')).toBe('no-store')
    expect(headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
    expect(headers.get('Content-Security-Policy')).toContain("font-src 'self'")
  })
})

describe('RSSService', () => {
  it('aggregates UNIT3D, Atom, and legacy ISO-8859-1 PHP feeds while stripping all secrets', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'listarr-rss-'))
    const dbPath = path.join(tmpDir, 'listarr.db')
    const db = openDatabase(dbPath)

    let failUnit = false
    const fakeFeedFetch: FeedFetcher = async (rawUrl) => {
      const u = new URL(rawUrl)
      if (u.hostname === 'unit.example') {
        if (failUnit) {
          return { response: new Response('', { status: 503 }), finalUrl: u }
        }
        return { response: new Response(UNIT_RSS, { status: 200 }), finalUrl: u }
      }
      if (u.hostname === 'atom.example') {
        return { response: new Response(ATOM_RSS, { status: 200 }), finalUrl: u }
      }
      if (u.hostname === 'php.example') {
        const latin1Str =
          '<?xml version="1.0" encoding="iso-8859-1"?>' +
          '<rss version="2.0"><channel><item><title>Pel\xEDcula (2026)</title>' +
          '<link>https://php.example/tracker/download.php/127021/fixture-secret/movie.torrent</link>' +
          '<description><![CDATA[[url=https://www.imdb.com/es-es/title/tt2000042/]Info[/url] [b]A\xF1o:[/b] 2025]]></description>' +
          '<pubDate>Fri, 11 Dec 2026 09:11:33 +0000</pubDate></item></channel></rss>'
        const bytes = Uint8Array.from(latin1Str, (ch) => ch.charCodeAt(0))
        return {
          response: new Response(bytes, {
            status: 200,
            headers: { 'Content-Type': 'application/xml; charset=iso-8859-1' },
          }),
          finalUrl: u,
        }
      }
      return { response: new Response('', { status: 404 }), finalUrl: u }
    }

    const tmdb = new TMDBClient('https://tmdb.test', 'test-key', async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString())
      if (url.pathname === '/movie/42') {
        return Response.json({
          id: 42,
          title: 'Summer Signal',
          release_date: '2024-08-02',
          poster_path: '/signal.jpg',
        })
      }
      if (url.pathname === '/tv/42') {
        return Response.json({
          id: 42,
          name: 'Night Signal',
          first_air_date: '2025-11-09',
          external_ids: { imdb_id: 'tt2000042', tvdb_id: 12345 },
        })
      }
      return new Response('', { status: 404 })
    })

    const service = new RSSService(db, tmdb, fakeFeedFetch)
    const unitSource = await service.addSource({
      name: 'Unit',
      url: 'https://unit.example/tracker/rss/1.private-rss-key',
    })
    await service.addSource({
      name: 'Other',
      url: 'https://atom.example/feeds/latest?token=another-secret',
    })
    await service.addSource({
      name: 'LegacyPHP',
      url: 'https://php.example/tracker/rss.php?feed=dl\\&cat=6,1&amp;description&passkey=fixture-secret',
    })

    // Duplicate URL rejected
    await expect(
      service.addSource({ url: 'https://unit.example/tracker/rss/1.private-rss-key' }),
    ).rejects.toThrow(/already configured/i)

    const stat = await fs.stat(dbPath)
    expect(stat.mode & 0o777).toBe(0o600)

    const aggregated = await service.getReleases()
    const serialized = JSON.stringify(aggregated)
    expect(serialized).not.toContain('private-rss-key')
    expect(serialized).not.toContain('another-secret')
    expect(serialized).not.toContain('fixture-secret')
    expect(aggregated.items).toHaveLength(3)

    const phpItem = aggregated.items.find((i) => i.tracker === 'LegacyPHP')!
    expect(phpItem.title).toBe('Película (2026)')
    expect(phpItem.url).toBe('https://php.example/tracker/details.php?id=127021')
    expect(phpItem.imdb_id).toBe('tt2000042')
    expect(phpItem.release_year).toBe('2025')

    const atomItem = aggregated.items.find((i) => i.tracker === 'Other')!
    expect(atomItem.url).toBe('https://atom.example/feeds/details.php?id=8')
    expect(atomItem.poster_path).toBe('/night.jpg')

    const unitItem = aggregated.items.find((i) => i.tracker === 'Unit')!
    expect(unitItem.url).toBe('https://unit.example/tracker/torrents/42')
    expect(unitItem.kind).toBe('movie')

    const movieMeta = await service.getReleasePoster(unitItem.id)
    expect(movieMeta.poster_path).toBe('/signal.jpg')
    expect(movieMeta.release_date).toBe('2024-08-02')

    const showMeta = await service.getReleasePoster(atomItem.id)
    expect(showMeta.poster_path).toBe('/night.jpg')
    expect(showMeta.release_date).toBe('2025-11-09')

    // Failed feed retains cached items and reports failure
    failUnit = true
    service.resetCheckedTimestampsForTests()
    const stale = await service.getReleases()
    expect(stale.failed).toContain('Unit')
    expect(stale.items.some((i) => i.id === unitItem.id)).toBe(true)

    // Deleting feed removes its releases
    await service.deleteSource(unitSource.id)
    await expect(service.getReleasePoster(unitItem.id)).rejects.toThrow(/no longer in the feed/i)
    db.close()
  })

  it('migrates legacy rss.json into SQLite on first open', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'listarr-rss-legacy-'))
    await fs.writeFile(
      path.join(tmpDir, 'rss.json'),
      JSON.stringify([
        { id: 'feed1', name: 'Unit', url: 'https://unit.example/rss/1.secret-token' },
      ]),
      { mode: 0o600 },
    )
    const db = openDatabase(path.join(tmpDir, 'listarr.db'), tmpDir)
    const tmdb = new TMDBClient('https://tmdb.test', 'test-key', async () => new Response('', { status: 404 }))
    const service = new RSSService(db, tmdb, async (rawUrl) => ({
      response: new Response(UNIT_RSS, { status: 200 }),
      finalUrl: new URL(rawUrl),
    }))
    const aggregated = await service.getReleases()
    expect(aggregated.sources).toEqual([{ id: 'feed1', name: 'Unit', host: 'unit.example' }])
    expect(aggregated.items).toHaveLength(1)
    db.close()
  })
})
