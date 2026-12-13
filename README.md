# Listarr — Film & TV Wishlist

A self-hosted, production-ready cinema wishlist, Prowlarr tracker searcher, and RSS release monitor built with **TanStack Start**, **TanStack Router**, **TanStack Query**, **TanStack Table**, **TanStack Form**, **TanStack Store**, **TanStack Virtual**, and **Tailwind CSS v4**.

## Features

- **Wishlist & TMDB Discovery**: Filter saved films and TV shows by title, original language, type, or sort order, or switch between poster **Grid** (4/5/6 columns) and sortable **Table** view. Press `⌘K` (or `/`) to search TMDB by title, IMDb ID (`tt0133093`), numeric TMDB ID, or `title:1917`.
- **Streaming & Theatrical Availability**: Automatically checks TMDB watch providers and theatrical release dates for your configured `TMDB_REGION` (default `AR`) with server-side caching and singleflight deduplication.
- **Title Detail Pages**: Full-bleed backdrop hero, runtime/genre strip, streaming platforms, official IMDb/TMDB/TVDB/FilmAffinity (via Wikidata SPARQL) and JustWatch links, one-click ID copy, expandable cast, prioritized crew, and TV season breakdowns.
- **Prowlarr Search**: Connect your self-hosted Prowlarr instance and run parallel ID + title searches with quick-search presets, sortable & filterable virtualized results table (protocol, age, seeders/leechers, size, grabs, indexer, categories), and proxied `.torrent`/magnet downloads without exposing your API key.
- **RSS Release Monitor**: Aggregate up to 12 tracker RSS/Atom/RDF feeds (with UNIT3D and legacy PHP permalink extraction, secret stripping, and ISO-8859-1 support), filter by Films/Shows/Tracker/6-month or 1-year TMDB release window, and cross-match against your wishlist (`In feed` / `On wishlist`).

## Security & Performance

- **Strict Server-Side Secrets**: `TMDB_API_KEY`, `prowlarr.json`, and `rss.json` never reach the browser. Config files are written atomically with `0600` permissions and symlink protection.
- **SSRF Protection**: Every outbound RSS fetch resolves DNS upfront, rejects private/loopback/link-local/CGNAT/non-global IPv6 addresses, pins the verified IP against DNS rebinding, and validates every redirect hop.
- **Hardened HTTP Headers & CSRF Protection**: Global TanStack Start middleware enforces strict CSP (with locally bundled Inter & JetBrains Mono fonts), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, Fetch Metadata / Origin CSRF validation, and sliding-window rate limiting on mutations.
- **Performance**: React Compiler auto-memoization, lazy-loaded modals & table chunks, server-side TTL + singleflight caching, intersection-triggered card enrichment, and virtualized Prowlarr result tables.

## Run with Docker Compose

1. Copy `.env.example` to `.env` and set `TMDB_API_KEY` (and optionally `TMDB_REGION`, `WISHLIST_PORT`, `PUID`, `PGID`).
2. Build and start the container:

   ```sh
   docker compose up --build -d
   ```

3. Open [http://localhost:8080](http://localhost:8080).

Data is stored in `./listarr-data/` (`wishlist.json`, `prowlarr.json`, `rss.json`) and is 100% compatible with previous versions of Listarr.

> Listarr has no built-in login — restrict access to the published port or place it behind an authenticated reverse proxy.

## Local Development

Requires Node.js 22+ and `pnpm`:

```sh
pnpm install
TMDB_API_KEY=your_key pnpm dev
```

Run checks and tests:

```sh
pnpm typecheck
pnpm test
pnpm build
```
