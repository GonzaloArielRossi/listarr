import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import {
  AlertTriangle,
  KeyRound,
  LogOut,
  Plus,
  Rss,
  Server,
  Users,
} from 'lucide-react'
import { useEffect } from 'react'
import {
  currentUserQueryOptions,
  prowlarrSettingsQueryOptions,
  releasesQueryOptions,
  wishlistQueryOptions,
} from '../lib/query-options'
import {
  openAccountModal,
  openProwlarrSettings,
  openRssSettings,
  openTmdbLookup,
  openUsersModal,
} from '../lib/ui-store'
import { logoutFn } from '../server/functions'

export function Masthead() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const isReleases = pathname === '/releases'
  const isWishlist = !isReleases

  const { data: me } = useQuery(currentUserQueryOptions())
  const isAdmin = me?.role === 'admin'

  const { data: wishlist } = useQuery({
    ...wishlistQueryOptions(),
    enabled: Boolean(me),
  })
  const { data: prowlarr } = useQuery({
    ...prowlarrSettingsQueryOptions(),
    enabled: Boolean(me),
  })
  const { data: releases } = useQuery({
    ...releasesQueryOptions(),
    enabled: Boolean(me) && (pathname === '/' || pathname === '/releases'),
  })

  const logoutMutation = useMutation({
    mutationFn: () => logoutFn(),
    onSuccess: async () => {
      queryClient.clear()
      await navigate({ to: '/login' })
    },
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
      {me?.mustChangePassword ? (
        <div className="border-b border-upcoming-border/60 bg-upcoming-bg/90 px-4 py-1.5 text-center text-xs text-upcoming-ink">
          <span className="inline-flex flex-wrap items-center justify-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>You are using a default or temporary password.</span>
            <button
              type="button"
              onClick={() => openAccountModal()}
              className="font-semibold underline underline-offset-2 hover:text-white"
            >
              Change password now
            </button>
          </span>
        </div>
      ) : null}

      <div className="mx-auto flex h-14 w-full max-w-[84rem] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        {/* Left: Brand + Clean Nav */}
        <div className="flex items-center gap-5">
          <Link
            to="/"
            aria-label="Listarr home"
            className="flex items-center gap-2 text-ink no-underline"
          >
            <svg viewBox="0 0 64 64" aria-hidden="true" className="h-7 w-7 shrink-0">
              <rect width="64" height="64" rx="15" fill="#18181c" />
              <rect
                x="1.5"
                y="1.5"
                width="61"
                height="61"
                rx="13.5"
                fill="none"
                stroke="#ffffff"
                strokeOpacity="0.14"
                strokeWidth="2"
              />
              <rect x="11" y="16" width="5" height="6" rx="1.5" fill="#71717a" />
              <rect x="11" y="29" width="5" height="6" rx="1.5" fill="#71717a" />
              <rect x="11" y="42" width="5" height="6" rx="1.5" fill="#71717a" />
              <path d="M23 16h9v24h18v8H23V16Z" fill="#fafafa" />
              <path d="M39 17.5L51.5 25L39 32.5V17.5Z" fill="#38bdf8" />
            </svg>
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

        {/* Right: Utility & Account Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openTmdbLookup('')}
            aria-label="Add title from TMDB"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add</span>
            <kbd className="hidden rounded bg-black/10 px-1 py-0.5 font-mono text-[10px] font-medium text-accent-ink/75 md:inline">
              ⌘K
            </kbd>
          </button>

          {isAdmin ? (
            <>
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
                <Server className="h-3.5 w-3.5 lg:hidden" aria-hidden="true" />
                <span className="hidden lg:inline">
                  {prowlarrConnected ? 'Prowlarr' : 'Connect Prowlarr'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => openRssSettings()}
                title="RSS feeds"
                aria-label="Configure RSS feeds"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
              >
                <Rss className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden lg:inline">RSS</span>
              </button>

              <button
                type="button"
                onClick={() => openUsersModal()}
                title="Manage users"
                aria-label="Manage users"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden lg:inline">Users</span>
              </button>
            </>
          ) : null}

          {me ? (
            <div className="ml-1 flex items-center gap-1 border-l border-white/[0.08] pl-2">
              <button
                type="button"
                onClick={() => openAccountModal()}
                title={`Signed in as ${me.username} — Change password`}
                aria-label={`Account ${me.username}. Change password`}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/[0.16] hover:text-ink"
              >
                <KeyRound className="h-3 w-3 text-ink-muted" aria-hidden="true" />
                <span className="max-w-[6rem] truncate">{me.username}</span>
              </button>
              <button
                type="button"
                disabled={logoutMutation.isPending}
                onClick={() => logoutMutation.mutate()}
                title="Sign out"
                aria-label="Sign out"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-surface text-ink-muted transition-colors hover:border-white/[0.16] hover:text-ink disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  )
}
