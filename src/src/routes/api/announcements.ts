import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreateAnnouncement,
  handleListAnnouncements,
} from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/announcements')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) =>
        handleListAnnouncements(request),
      POST: ({ request }: { request: Request }) =>
        handleCreateAnnouncement(request),
    },
  },
})
