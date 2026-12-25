import { createFileRoute } from '@tanstack/react-router'
import { handleDeleteComment } from '#/lib/handlers/announcements'

export const Route = createFileRoute(
  '/api/announcements/$id/comments/$commentId',
)({
  server: {
    handlers: {
      DELETE: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string; commentId: string }
      }) => handleDeleteComment(request, params.id, params.commentId),
    },
  },
})
