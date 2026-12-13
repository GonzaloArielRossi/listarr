import { createFileRoute } from '@tanstack/react-router'
import { getServerConfig } from '../../server/env'
import { getTMDBClient } from '../../server/tmdb'

export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: async () => {
        const config = getServerConfig()
        return Response.json(
          {
            status: 'ok',
            region: config.tmdbRegion,
            tmdbConfigured: getTMDBClient().hasApiKey(),
          },
          {
            status: 200,
            headers: { 'Cache-Control': 'no-store' },
          },
        )
      },
    },
  },
})
