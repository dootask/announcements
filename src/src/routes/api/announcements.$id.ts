import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteAnnouncement,
  handleGetAnnouncement,
  handleUpdateAnnouncement,
} from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/announcements/$id')({
  server: {
    handlers: {
      GET: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleGetAnnouncement(request, params.id),
      PATCH: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleUpdateAnnouncement(request, params.id),
      DELETE: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleDeleteAnnouncement(request, params.id),
    },
  },
})
