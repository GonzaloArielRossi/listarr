# Listarr — Film & TV Wishlist

A self-hosted, production-ready cinema wishlist, Prowlarr tracker searcher, and RSS release monitor built with **TanStack Start**, **TanStack Router**, **TanStack Query**, **TanStack Table**, **TanStack Form**, **TanStack Store**, **TanStack Virtual**, and **Tailwind CSS v4**.

## Features

- **Users & SQLite Storage**: Multi-user authentication backed by Node 24's built-in SQLite (`node:sqlite`, WAL mode). Each user has an isolated wishlist while admins manage users, Prowlarr settings, and RSS feeds. Seeds a default admin account (`admin` / `admin`, or custom `ADMIN_USERNAME` / `ADMIN_PASSWORD`) and prompts to change the default password after login.
- **Wishlist & TMDB Discovery**: Infinite-scroll saved films and TV shows filtered by title, original language, type, or sort order, or switch between poster **Grid** (4/5/6 columns) and sortable **Table** view. Press `⌘K` (or `/`) to search TMDB by title, IMDb ID (`tt0133093`), numeric TMDB ID, or `title:1917`.
- **Worldwide Streaming Availability**: Automatically checks worldwide TMDB watch providers and theatrical release dates with server-side caching, singleflight deduplication, and global JustWatch search links.
- **Title Detail Pages**: Editorial backdrop hero, runtime/genre strip, worldwide streaming platforms, inline official IMDb/TMDB/TVDB/FilmAffinity (via Wikidata SPARQL) and JustWatch links, one-click ID copy, expandable cast, prioritized crew, and TV season breakdowns.
- **Prowlarr Search**: Connect your self-hosted Prowlarr instance and run parallel ID + title searches with quick-search presets, sortable & filterable results table (protocol, age, seeders/leechers, size, grabs, indexer, categories), and authenticated proxied `.torrent`/magnet downloads without exposing your API key.
- **RSS Release Monitor**: Aggregate up to 12 tracker RSS/Atom/RDF feeds (with UNIT3D and legacy PHP permalink extraction, secret stripping, and ISO-8859-1 support), filter by Films/Shows/Tracker/6-month or 1-year TMDB release window, and cross-match against your wishlist (`In feed` / `On wishlist`).

## Security & Performance

- **Authentication & Sessions**: Per-user `scrypt` password hashing with constant-time comparison, SHA-256-hashed 256-bit `HttpOnly; SameSite=Lax` session cookies, brute-force login rate limiting, and role-based access control (`admin` vs `user`).
- **Strict Server-Side Secrets**: `TMDB_API_KEY`, Prowlarr API keys, and RSS feed credentials stay in SQLite (`listarr.db`, `0600` permissions, symlink protection) and never reach the browser.
- **SSRF Protection**: Every outbound RSS fetch resolves DNS upfront, rejects private/loopback/link-local/CGNAT/non-global IPv6 addresses, pins the verified IP against DNS rebinding, and validates every redirect hop.
- **Hardened HTTP Headers & CSRF Protection**: Global TanStack Start middleware enforces strict CSP (with locally bundled Inter & JetBrains Mono fonts), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, Fetch Metadata / Origin CSRF validation, and sliding-window rate limiting on mutations.
- **Performance**: React Compiler auto-memoization, React Query infinite scroll, lazy-loaded modals & table chunks, server-side TTL + singleflight caching, and batched poster/release enrichment.

## Run with Docker Compose

1. Copy `.env.example` to `.env` and set `TMDB_API_KEY` (and optionally `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `TMDB_REGION`, `WISHLIST_PORT`, `PUID`, `PGID`).
2. Build and start the container:

   ```sh
   docker compose up --build -d
   ```

3. Open [http://localhost:8080](http://localhost:8080) and sign in with `admin` / `admin` (or your configured `ADMIN_USERNAME` / `ADMIN_PASSWORD`). Change the default password immediately from the banner or account menu, and create additional users from the **Users** panel.

Data is stored in `./listarr-data/listarr.db` (SQLite). Existing legacy `./listarr-data/{wishlist,prowlarr,rss}.json` files are automatically imported into SQLite on first boot (assigning legacy wishlist items to the admin account).

## Local Development

Requires Node.js 24+ and `pnpm`:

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
