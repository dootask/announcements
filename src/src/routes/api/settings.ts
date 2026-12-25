import { createFileRoute } from '@tanstack/react-router'
import {
  handleGetSettings,
  handleUpdateSettings,
} from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/settings')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleGetSettings(request),
      PATCH: ({ request }: { request: Request }) => handleUpdateSettings(request),
    },
  },
})
