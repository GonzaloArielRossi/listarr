import type { QueryClient } from '@tanstack/react-query'
import { TanStackDevtools } from '@tanstack/react-devtools'
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
  useRouterState,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { useStore } from '@tanstack/react-store'
import { lazy, Suspense } from 'react'
import { ConfirmModal } from '../components/ConfirmModal'
import { Masthead } from '../components/Masthead'
import { NavigationProgress } from '../components/ui/AppLoader'
import { TmdbLogo } from '../components/ui/BrandLogos'
import { ToastViewport } from '../components/ui/ToastViewport'
import TanStackQueryDevtools from '../integrations/tanstack-query/devtools'
import { uiStore } from '../lib/ui-store'
import '../styles.css'

const TmdbLookupModal = lazy(() =>
  import('../components/TmdbLookupModal').then((m) => ({ default: m.TmdbLookupModal })),
)
const ProwlarrSettingsModal = lazy(() =>
  import('../components/ProwlarrSettingsModal').then((m) => ({
    default: m.ProwlarrSettingsModal,
  })),
)
const ProwlarrSearchModal = lazy(() =>
  import('../components/ProwlarrSearchModal').then((m) => ({
    default: m.ProwlarrSearchModal,
  })),
)
const RssSettingsModal = lazy(() =>
  import('../components/RssSettingsModal').then((m) => ({ default: m.RssSettingsModal })),
)
const UsersModal = lazy(() =>
  import('../components/UsersModal').then((m) => ({ default: m.UsersModal })),
)
const AccountModal = lazy(() =>
  import('../components/AccountModal').then((m) => ({ default: m.AccountModal })),
)

interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'color-scheme', content: 'dark' },
      { name: 'theme-color', content: '#09090b' },
      { title: 'Listarr' },
    ],
    links: [
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32x32.png' },
      { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
      { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
      { rel: 'manifest', href: '/site.webmanifest' },
    ],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
  notFoundComponent: NotFoundView,
})

const CRITICAL_BASE_CSS =
  'html,body{background-color:#09090b;color:#fafafa;margin:0;color-scheme:dark}svg{max-width:100%}'

const PRE_PAINT_PREFS_SCRIPT =
  'try{var d=JSON.parse(localStorage.getItem("listarr.display")||"{}");if(d.columns==="4"||d.columns==="5"||d.columns==="6"){document.documentElement.dataset.wlCols=d.columns}var r=localStorage.getItem("listarr.releaseColumns");if(r==="4"||r==="5"||r==="6"){document.documentElement.dataset.relCols=r}}catch(e){}'

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <style dangerouslySetInnerHTML={{ __html: CRITICAL_BASE_CSS }} />
        <script dangerouslySetInnerHTML={{ __html: PRE_PAINT_PREFS_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="min-h-screen bg-canvas text-ink antialiased selection:bg-white/20 selection:text-ink">
        {children}
        {import.meta.env.DEV ? (
          <TanStackDevtools
            config={{ position: 'bottom-right' }}
            plugins={[
              {
                name: 'TanStack Router',
                render: <TanStackRouterDevtoolsPanel />,
              },
              TanStackQueryDevtools,
            ]}
          />
        ) : null}
        <Scripts />
      </body>
    </html>
  )
}

function LazyModals() {
  const tmdbOpen = useStore(uiStore, (s) => s.tmdbLookupOpen)
  const prowlarrSettingsOpen = useStore(uiStore, (s) => s.prowlarrSettingsOpen)
  const prowlarrSearchOpen = useStore(uiStore, (s) => Boolean(s.prowlarrSearchTitle))
  const rssOpen = useStore(uiStore, (s) => s.rssSettingsOpen)
  const usersOpen = useStore(uiStore, (s) => s.usersModalOpen)
  const accountOpen = useStore(uiStore, (s) => s.accountModalOpen)

  return (
    <Suspense fallback={null}>
      {tmdbOpen ? <TmdbLookupModal /> : null}
      {prowlarrSettingsOpen ? <ProwlarrSettingsModal /> : null}
      {prowlarrSearchOpen ? <ProwlarrSearchModal /> : null}
      {rssOpen ? <RssSettingsModal /> : null}
      {usersOpen ? <UsersModal /> : null}
      {accountOpen ? <AccountModal /> : null}
    </Suspense>
  )
}

function RootLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  if (pathname === '/login') {
    return (
      <>
        <NavigationProgress />
        <Outlet />
        <ToastViewport />
      </>
    )
  }

  return (
    <div className="flex min-h-screen flex-col">
      <NavigationProgress />
      <Masthead />

      <main className="mx-auto w-full max-w-[84rem] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>

      <footer aria-label="Credits" className="border-t border-white/[0.06] bg-canvas">
        <div className="mx-auto flex w-full max-w-[84rem] flex-wrap items-center gap-3 px-4 py-5 text-xs text-ink-muted sm:px-6 lg:px-8">
          <a
            href="https://www.themoviedb.org/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="TMDB"
            className="shrink-0 opacity-80 transition-opacity hover:opacity-100"
          >
            <TmdbLogo className="h-3.5 w-auto" />
          </a>
          <p className="m-0">
            Uses the TMDB API (not endorsed or certified by TMDB). Worldwide streaming data via{' '}
            <a
              href="https://www.justwatch.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-ink-secondary underline-offset-2 hover:text-ink hover:underline"
            >
              JustWatch
            </a>
            .
          </p>
        </div>
      </footer>

      <LazyModals />
      <ConfirmModal />
      <ToastViewport />
    </div>
  )
}

function NotFoundView() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
      <p className="font-mono text-xs font-medium uppercase tracking-widest text-ink-muted">404</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">Page not found</h1>
      <p className="mt-1.5 text-sm text-ink-muted">
        The page you requested does not exist in Listarr.
      </p>
      <a
        href="/"
        className="mt-5 inline-flex h-9 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink no-underline transition-colors hover:bg-accent-hover"
      >
        Return to Wishlist
      </a>
    </div>
  )
}
