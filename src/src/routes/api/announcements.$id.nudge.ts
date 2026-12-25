import { createFileRoute } from '@tanstack/react-router'
import { handleNudgeUnread } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/announcements/$id/nudge')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleNudgeUnread(request, params.id),
    },
  },
})
