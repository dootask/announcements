import { createFileRoute } from '@tanstack/react-router'
import { handleGetPublicAnnouncement } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/public/$token')({
  server: {
    handlers: {
      GET: ({ params }: { params: { token: string } }) =>
        handleGetPublicAnnouncement(params.token),
    },
  },
})
