import { createFileRoute } from '@tanstack/react-router'
import { handleDownloadByShortToken } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/downloads/$token')({
  server: {
    handlers: {
      GET: ({ params }: { params: { token: string } }) =>
        handleDownloadByShortToken(params.token),
    },
  },
})
