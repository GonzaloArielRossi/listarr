import { createMiddleware, createStart } from '@tanstack/react-start'
import {
  applySecurityHeaders,
  getClientIdentifier,
  isCrossOriginRequestAllowed,
  SlidingWindowRateLimiter,
} from './server/security'

const mutationRateLimiter = new SlidingWindowRateLimiter(60, 60_000)

const securityMiddleware = createMiddleware({ type: 'request' }).server(
  async ({ request, pathname, handlerType, next }) => {
    if (!isCrossOriginRequestAllowed(request)) {
      const headers = new Headers({ 'Content-Type': 'application/json' })
      applySecurityHeaders(headers, true)
      return new Response(JSON.stringify({ error: 'Cross-origin request blocked.' }), {
        status: 403,
        headers,
      })
    }

    const isMutation =
      request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS'
    if (isMutation) {
      const clientKey = getClientIdentifier(request)
      if (!mutationRateLimiter.allow(clientKey)) {
        const headers = new Headers({
          'Content-Type': 'application/json',
          'Retry-After': '60',
        })
        applySecurityHeaders(headers, true)
        return new Response(JSON.stringify({ error: 'Too many requests. Try again shortly.' }), {
          status: 429,
          headers,
        })
      }
    }

    const result = await next()
    const isApi = handlerType === 'serverFn' || pathname.startsWith('/api/')
    const headers = new Headers(result.response.headers)
    applySecurityHeaders(headers, isApi)

    return {
      ...result,
      response: new Response(result.response.body, {
        status: result.response.status,
        statusText: result.response.statusText,
        headers,
      }),
    }
  },
)

export const startInstance = createStart(() => ({
  requestMiddleware: [securityMiddleware],
}))
