import { createFileRoute } from '@tanstack/react-router'
import { handleUploadAttachment } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/uploads')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) =>
        handleUploadAttachment(request),
    },
  },
})
