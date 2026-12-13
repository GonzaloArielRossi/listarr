/**
 * Production security primitives for Listarr:
 * - Strict HTTP security headers + CSP (zero external font/script origins)
 * - Cross-origin / CSRF protection for mutating HTTP requests
 * - Bounded sliding-window rate limiter
 * - Bounded body reader for safe upstream HTTP consumption
 */

export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' https://image.tmdb.org data:",
  "manifest-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ')

export function applySecurityHeaders(headers: Headers, isApi = false): void {
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'DENY')
  headers.set('Referrer-Policy', 'no-referrer')
  headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), interest-cohort=(), payment=()',
  )
  headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')
  headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY)
  if (isApi && !headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'no-store')
  }
}

/**
 * Mirrors Go 1.25's http.NewCrossOriginProtection:
 * Rejects cross-site mutating requests using Fetch Metadata (Sec-Fetch-Site)
 * with Origin vs Host fallback for older clients.
 */
export function isCrossOriginRequestAllowed(request: Request): boolean {
  const method = request.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true
  }

  const secFetchSite = request.headers.get('sec-fetch-site')?.toLowerCase()
  if (secFetchSite) {
    return secFetchSite === 'same-origin' || secFetchSite === 'none'
  }

  const origin = request.headers.get('origin')
  if (!origin) {
    // Non-browser API/CLI request with neither Sec-Fetch-Site nor Origin.
    return true
  }

  try {
    const originUrl = new URL(origin)
    const host = (
      request.headers.get('x-forwarded-host') ||
      request.headers.get('host') ||
      new URL(request.url).host
    ).toLowerCase()
    return originUrl.host.toLowerCase() === host
  } catch {
    return false
  }
}

interface RateBucket {
  timestamps: number[]
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, RateBucket>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 5000,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs
    let bucket = this.buckets.get(key)
    if (!bucket) {
      if (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next().value
        if (oldest !== undefined) this.buckets.delete(oldest)
      }
      bucket = { timestamps: [] }
      this.buckets.set(key, bucket)
    }

    // Prune expired timestamps
    let keepFrom = 0
    while (keepFrom < bucket.timestamps.length && bucket.timestamps[keepFrom] <= cutoff) {
      keepFrom += 1
    }
    if (keepFrom > 0) {
      bucket.timestamps.splice(0, keepFrom)
    }

    if (bucket.timestamps.length >= this.limit) {
      return false
    }

    bucket.timestamps.push(now)
    return true
  }
}

export function getClientIdentifier(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  return 'local'
}

/**
 * Reads a Fetch Response body safely up to `maxBytes`, aborting if exceeded.
 */
export async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get('content-length') || 0)
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error('Upstream response exceeded maximum allowed size.')
  }

  if (!response.body) {
    return new Uint8Array(0)
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error('Upstream response exceeded maximum allowed size.')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

export async function readBoundedJSON<T>(response: Response, maxBytes: number): Promise<T> {
  const bytes = await readBoundedBytes(response, maxBytes)
  const text = new TextDecoder('utf-8').decode(bytes)
  return JSON.parse(text) as T
}

/** Minimal HTML escaping for server-rendered fallback pages (e.g. magnet launcher). */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
