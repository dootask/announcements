import { createFileRoute } from '@tanstack/react-router'
import { handleCreateComment } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/announcements/$id/comments')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleCreateComment(request, params.id),
    },
  },
})
