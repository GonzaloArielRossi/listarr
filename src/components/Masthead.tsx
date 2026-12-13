import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { Film, Plus, Rss, Server } from 'lucide-react'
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
  const prowlarrStatusText = prowlarrOnline
    ? 'Prowlarr online'
    : prowlarrConnected
      ? 'Prowlarr offline'
      : 'Connect Prowlarr'

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-canvas/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-[84rem] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        {/* Left: Brand + Clean Nav */}
        <div className="flex items-center gap-6">
          <Link
            to="/"
            aria-label="Listarr home"
            className="flex items-center gap-2 text-ink no-underline"
          >
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-ink text-canvas">
              <Film className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-ink">Listarr</span>
          </Link>

          <nav aria-label="Listarr views" className="flex items-center gap-1">
            <Link
              to="/"
              aria-current={isWishlist ? 'page' : undefined}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium no-underline transition-colors ${
                isWishlist
                  ? 'bg-white/[0.08] text-ink'
                  : 'text-ink-muted hover:bg-white/[0.04] hover:text-ink'
              }`}
            >
              <span>Wishlist</span>
              {wishlist ? (
                <span className="font-mono text-[11px] text-ink-muted">{wishlist.length}</span>
              ) : null}
            </Link>

            <Link
              to="/releases"
              aria-current={isReleases ? 'page' : undefined}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium no-underline transition-colors ${
                isReleases
                  ? 'bg-white/[0.08] text-ink'
                  : 'text-ink-muted hover:bg-white/[0.04] hover:text-ink'
              }`}
            >
              <span>Releases</span>
              {releases && releases.items.length > 0 ? (
                <span className="font-mono text-[11px] text-ink-muted">
                  {releases.items.length}
                </span>
              ) : null}
            </Link>
          </nav>
        </div>

        {/* Right: Minimal Utility Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openTmdbLookup('')}
            aria-label="Add title from TMDB"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add</span>
            <kbd className="hidden rounded bg-black/10 px-1 py-0.5 font-mono text-[10px] font-medium text-accent-ink/75 sm:inline">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => openProwlarrSettings(null)}
            title={prowlarrStatusText}
            aria-label={`${prowlarrStatusText}. Open Prowlarr settings`}
            className="inline-flex h-8 items-center gap-2 rounded-lg border border-white/[0.08] bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
                prowlarrOnline
                  ? 'bg-emerald-400'
                  : prowlarrConnected
                    ? 'bg-rose-400'
                    : 'bg-zinc-600'
              }`}
            />
            <Server className="h-3.5 w-3.5 sm:hidden" aria-hidden="true" />
            <span className="hidden sm:inline">
              {prowlarrConnected ? 'Prowlarr' : 'Connect Prowlarr'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openRssSettings()}
            aria-label="Configure RSS feeds"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
          >
            <Rss className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">RSS</span>
          </button>
        </div>
      </div>
    </header>
  )
}
