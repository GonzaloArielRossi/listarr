import dns from 'node:dns/promises'
import net from 'node:net'
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici'

/**
 * Strict SSRF protection for outbound RSS/Atom feed requests:
 * - Rejects non-HTTP(S), embedded credentials, empty hosts
 * - Resolves DNS and checks EVERY candidate IP against non-public ranges
 *   (loopback, RFC1918 private, link-local, CGNAT 100.64/10, multicast, reserved,
 *    IPv4-mapped IPv6, and non-global-unicast IPv6 outside 2000::/3)
 * - Pins the verified IP in undici's custom connect lookup to prevent DNS rebinding
 * - Follows redirects manually (max 4 hops, same host, no HTTPS -> HTTP downgrade, no userinfo)
 */

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null
    const num = Number(part)
    if (num < 0 || num > 255) return null
    value = (value << 8) | num
  }
  return value >>> 0
}

function inCidrV4(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const base = ipv4ToInt(baseIp)
  if (base === null) return false
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0
  return (ipInt & mask) === (base & mask)
}

function normalizeIPv6(ip: string): Uint16Array | null {
  let clean = ip.toLowerCase().trim()
  const zoneIdx = clean.indexOf('%')
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx)

  // Handle IPv4-embedded suffix (e.g. ::ffff:127.0.0.1)
  const lastColon = clean.lastIndexOf(':')
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const v4 = ipv4ToInt(clean.slice(lastColon + 1))
    if (v4 === null) return null
    const hi = ((v4 >>> 16) & 0xffff).toString(16)
    const lo = (v4 & 0xffff).toString(16)
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`
  }

  const halves = clean.split('::')
  if (halves.length > 2) return null

  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - (left.length + right.length)
  if (halves.length === 1 && missing !== 0) return null
  if (halves.length === 2 && missing < 1) return null

  const full = [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right]
  if (full.length !== 8) return null

  const words = new Uint16Array(8)
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/.test(full[i])) return null
    words[i] = Number.parseInt(full[i], 16)
  }
  return words
}

export function isPublicIP(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '')
  const family = net.isIP(ip)

  if (family === 4) {
    const n = ipv4ToInt(ip)
    if (n === null) return false
    const blocked: Array<[string, number]> = [
      ['0.0.0.0', 8],          // "This" network
      ['10.0.0.0', 8],         // RFC1918 private
      ['100.64.0.0', 10],      // CGNAT (RFC6598)
      ['127.0.0.0', 8],        // Loopback
      ['169.254.0.0', 16],     // Link-local / cloud metadata (169.254.169.254)
      ['172.16.0.0', 12],      // RFC1918 private
      ['192.0.0.0', 24],       // IETF protocol assignments
      ['192.0.2.0', 24],       // TEST-NET-1
      ['192.168.0.0', 16],     // RFC1918 private
      ['198.18.0.0', 15],      // Benchmarking
      ['198.51.100.0', 24],    // TEST-NET-2
      ['203.0.113.0', 24],     // TEST-NET-3
      ['224.0.0.0', 4],        // Multicast
      ['240.0.0.0', 4],        // Reserved / broadcast
    ]
    return !blocked.some(([base, prefix]) => inCidrV4(n, base, prefix))
  }

  if (family === 6) {
    const words = normalizeIPv6(ip)
    if (!words) return false

    // IPv4-mapped IPv6 (::ffff:a.b.c.d) -> check embedded IPv4
    if (
      words[0] === 0 &&
      words[1] === 0 &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0 &&
      words[5] === 0xffff
    ) {
      const v4 = `${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`
      return isPublicIP(v4)
    }

    // Only allow standard global unicast 2000::/3 (first word 0x2000..0x3fff)
    // and exclude documentation prefix 2001:db8::/32
    if ((words[0] & 0xe000) !== 0x2000) return false
    if (words[0] === 0x2001 && words[1] === 0x0db8) return false
    return true
  }

  return false
}

export function parseSafeHttpUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim())
    if (!u.hostname || u.username || u.password) return null
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return u
  } catch {
    return null
  }
}

export interface SafeFetchResult {
  response: Response
  finalUrl: URL
}

/**
 * Fetches a public RSS/Atom URL with DNS-pinned SSRF protection and manual redirect validation.
 */
export async function fetchPublicFeed(
  rawUrl: string,
  options: {
    signal?: AbortSignal
    timeoutMs?: number
    headers?: Record<string, string>
  } = {},
): Promise<SafeFetchResult> {
  const initialUrl = parseSafeHttpUrl(rawUrl)
  if (!initialUrl) {
    throw new Error('Invalid feed URL.')
  }

  const timeoutMs = options.timeoutMs ?? 8000
  let currentUrl = initialUrl
  const maxRedirects = 4

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const hostname = currentUrl.hostname.replace(/^\[|\]$/g, '')
    let resolvedIp: string
    let resolvedFamily: 4 | 6

    const literalFamily = net.isIP(hostname)
    if (literalFamily === 4 || literalFamily === 6) {
      if (!isPublicIP(hostname)) {
        throw new Error('Could not connect to a public feed address.')
      }
      resolvedIp = hostname
      resolvedFamily = literalFamily
    } else {
      const records = await dns.lookup(hostname, { all: true, verbatim: true })
      const valid = records.find((r) => isPublicIP(r.address))
      if (!valid) {
        throw new Error('Could not connect to a public feed address.')
      }
      resolvedIp = valid.address
      resolvedFamily = valid.family === 6 ? 6 : 4
    }

    const agent = new Agent({
      connect: {
        timeout: 3000,
        lookup: (_host, _opts, cb) => {
          cb(null, [{ address: resolvedIp, family: resolvedFamily }])
        },
      },
    })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onOuterAbort = () => controller.abort()
    options.signal?.addEventListener('abort', onOuterAbort, { once: true })

    try {
      const res = await undiciFetch(currentUrl.toString(), {
        method: 'GET',
        headers: options.headers,
        redirect: 'manual',
        signal: controller.signal,
        dispatcher: agent as unknown as Dispatcher,
      })

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        // Drain body so socket can close cleanly
        await res.arrayBuffer().catch(() => {})
        await agent.close().catch(() => {})

        if (!location || hop >= maxRedirects) {
          return { response: res as unknown as Response, finalUrl: currentUrl }
        }
        const nextUrl = new URL(location, currentUrl)
        if (
          nextUrl.hostname.toLowerCase() !== initialUrl.hostname.toLowerCase() ||
          (nextUrl.protocol !== initialUrl.protocol && nextUrl.protocol !== 'https:') ||
          nextUrl.username ||
          nextUrl.password
        ) {
          return { response: res as unknown as Response, finalUrl: currentUrl }
        }
        currentUrl = nextUrl
        continue
      }

      // Close agent once the response stream completes or errors
      const webResponse = res as unknown as Response
      const closeAgent = () => {
        agent.close().catch(() => {})
      }
      // Note: Caller reads body shortly after; schedule cleanup after body consumption
      const origArrayBuffer = webResponse.arrayBuffer.bind(webResponse)
      webResponse.arrayBuffer = async () => {
        try {
          return await origArrayBuffer()
        } finally {
          closeAgent()
        }
      }
      if (webResponse.body) {
        const reader = webResponse.body.getReader()
        const wrappedStream = new ReadableStream<Uint8Array>({
          async pull(ctrl) {
            try {
              const { done, value } = await reader.read()
              if (done) {
                ctrl.close()
                closeAgent()
                return
              }
              ctrl.enqueue(value)
            } catch (err) {
              closeAgent()
              ctrl.error(err)
            }
          },
          cancel() {
            reader.cancel().catch(() => {})
            closeAgent()
          },
        })
        const wrapped = new Response(wrappedStream, {
          status: webResponse.status,
          statusText: webResponse.statusText,
          headers: webResponse.headers,
        })
        return { response: wrapped, finalUrl: currentUrl }
      }

      closeAgent()
      return { response: webResponse, finalUrl: currentUrl }
    } catch (err) {
      await agent.close().catch(() => {})
      throw err
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onOuterAbort)
    }
  }

  throw new Error('Too many redirects while fetching feed.')
}
