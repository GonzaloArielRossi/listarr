import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { Bookmark, Film, Radio, Rss, Search, Server } from 'lucide-react'
import { useEffect } from 'react'
import {
  prowlarrSettingsQueryOptions,
  releasesQueryOptions,
  wishlistQueryOptions,
} from '../lib/query-options'
import { openProwlarrSettings, openRssSettings, openTmdbLookup } from '../lib/ui-store'

export function Masthead() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const isReleases = pathname === '/releases'
  const isWishlist = !isReleases

  const { data: wishlist } = useQuery(wishlistQueryOptions())
  const { data: prowlarr } = useQuery(prowlarrSettingsQueryOptions())
  const { data: releases } = useQuery({
    ...releasesQueryOptions(),
    enabled: pathname === '/' || pathname === '/releases',
  })

  // Global Cmd/Ctrl + K shortcut to open TMDB quick search
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        openTmdbLookup('')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const prowlarrOnline = Boolean(prowlarr?.online)
  const prowlarrConnected = Boolean(prowlarr?.connected)
  const prowlarrLabel = prowlarrConnected ? 'Prowlarr' : 'Connect Prowlarr'
  const prowlarrStatusText = prowlarrOnline
    ? 'Prowlarr online'
    : prowlarrConnected
      ? 'Prowlarr offline'
      : 'Prowlarr not connected'

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-canvas/85 backdrop-blur-xl">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        {/* Brand */}
        <Link
          to="/"
          aria-label="Listarr home"
          className="group flex items-center gap-2.5 text-ink no-underline"
        >
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-accent-ink shadow-md shadow-accent/15 transition-transform duration-150 group-hover:scale-[1.03]">
            <Film className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="flex flex-col">
            <span className="text-lg font-bold tracking-tight leading-none text-ink">
              Listarr
            </span>
            <span className="mt-0.5 text-[11px] font-medium tracking-wide text-ink-muted">
              Cinema Vault
            </span>
          </span>
        </Link>

        {/* Primary Navigation Tabs */}
        <nav
          aria-label="Listarr views"
          className="order-3 flex w-full items-center justify-center gap-1 rounded-xl border border-white/[0.08] bg-surface p-1 sm:order-2 sm:w-auto"
        >
          <Link
            to="/"
            aria-current={isWishlist ? 'page' : undefined}
            className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold no-underline transition-colors duration-150 sm:flex-initial ${
              isWishlist
                ? 'bg-surface-elevated text-accent shadow-sm ring-1 ring-white/10'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Bookmark className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Wishlist</span>
            {wishlist ? (
              <span className="rounded-md bg-white/[0.07] px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                {wishlist.length}
              </span>
            ) : null}
          </Link>

          <Link
            to="/releases"
            aria-current={isReleases ? 'page' : undefined}
            className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold no-underline transition-colors duration-150 sm:flex-initial ${
              isReleases
                ? 'bg-surface-elevated text-accent shadow-sm ring-1 ring-white/10'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Radio className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Releases</span>
            {releases && releases.items.length > 0 ? (
              <span className="rounded-md bg-white/[0.07] px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                {releases.items.length}
              </span>
            ) : null}
          </Link>
        </nav>

        {/* Actions */}
        <div className="order-2 flex items-center gap-2 sm:order-3">
          <button
            type="button"
            onClick={() => openTmdbLookup('')}
            aria-label="Search TMDB to add a title"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-accent/35 bg-accent/12 px-3 text-sm font-semibold text-accent transition-colors duration-150 hover:bg-accent/20"
          >
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">Add title</span>
            <kbd className="hidden rounded border border-accent/25 bg-canvas/70 px-1.5 py-0.5 font-mono text-[10px] text-accent/90 lg:inline">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => openProwlarrSettings(null)}
            title={prowlarrStatusText}
            aria-label={`${prowlarrStatusText}. Open Prowlarr settings`}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-surface-elevated px-3 text-sm font-medium text-ink transition-colors duration-150 hover:border-white/20 hover:bg-surface-hover"
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
                prowlarrOnline
                  ? 'bg-emerald-400 animate-status-pulse'
                  : prowlarrConnected
                    ? 'bg-rose-400'
                    : 'bg-slate-500'
              }`}
            />
            <Server className="h-4 w-4 text-ink-muted sm:hidden" aria-hidden="true" />
            <span className="hidden sm:inline">{prowlarrLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => openRssSettings()}
            aria-label="Configure RSS feeds"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-surface-elevated px-3 text-sm font-medium text-ink transition-colors duration-150 hover:border-white/20 hover:bg-surface-hover"
          >
            <Rss className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span className="hidden sm:inline">RSS feeds</span>
          </button>
        </div>
      </div>
    </header>
  )
}
