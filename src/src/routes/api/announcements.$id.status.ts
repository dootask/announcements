import { createFileRoute } from '@tanstack/react-router'
import { handleChangeStatus } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/announcements/$id/status')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleChangeStatus(request, params.id),
    },
  },
})
