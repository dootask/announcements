import { createFileRoute } from '@tanstack/react-router'
import { handleAckAnnouncement } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/announcements/$id/ack')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleAckAnnouncement(request, params.id),
    },
  },
})
