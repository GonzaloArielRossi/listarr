import { createFileRoute } from '@tanstack/react-router'
import { getProwlarrService, ProwlarrError } from '../../server/prowlarr'
import { applySecurityHeaders, escapeHtml } from '../../server/security'

function renderMagnetHtml(magnetUrl: string): string {
  const safeUrl = escapeHtml(magnetUrl)
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>Open torrent · Listarr</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#08090b;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;padding:1.5rem}
    main{max-width:28rem;width:100%;padding:2rem;border-radius:1rem;background:#111318;border:1px solid rgba(255,255,255,.1);text-align:center}
    h1{margin:0 0 .5rem;font-size:1.35rem;letter-spacing:-.02em}
    p{margin:0 0 1.5rem;color:#9ca3af;font-size:.925rem}
    a{display:inline-flex;align-items:center;justify-content:center;padding:.75rem 1.25rem;border-radius:.625rem;background:#f5cf72;color:#141006;font-weight:600;text-decoration:none}
    a:hover{background:#ffe09a}
  </style>
</head>
<body>
  <main>
    <h1>Open torrent</h1>
    <p>Launch this magnet link in your BitTorrent client.</p>
    <a href="${safeUrl}">Open magnet link</a>
  </main>
</body>
</html>`
}

export const Route = createFileRoute('/api/prowlarr/download/$token')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const token = params.token
        if (!token || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
          const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' })
          applySecurityHeaders(headers, true)
          return new Response('Invalid torrent token.', { status: 400, headers })
        }

        try {
          const resolved = await getProwlarrService().resolveDownload(token, request.signal)

          if (resolved.kind === 'torrent') {
            const headers = new Headers({
              'Content-Type': 'application/x-bittorrent',
              'Content-Disposition': 'attachment; filename="release.torrent"',
            })
            applySecurityHeaders(headers, true)
            return new Response(new Uint8Array(resolved.data), { status: 200, headers })
          }

          if (resolved.kind === 'magnet') {
            const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8' })
            applySecurityHeaders(headers, true)
            return new Response(renderMagnetHtml(resolved.url), { status: 200, headers })
          }

          const headers = new Headers({ Location: resolved.url })
          applySecurityHeaders(headers, true)
          return new Response(null, { status: 303, headers })
        } catch (err) {
          const status = err instanceof ProwlarrError ? err.statusCode : 502
          const message =
            err instanceof ProwlarrError
              ? err.message
              : 'Could not open this torrent through Prowlarr.'
          const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' })
          applySecurityHeaders(headers, true)
          return new Response(message, { status, headers })
        }
      },
    },
  },
})
