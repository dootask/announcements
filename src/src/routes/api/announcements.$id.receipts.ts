import { createFileRoute } from '@tanstack/react-router'
import { handleGetReceipts } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/announcements/$id/receipts')({
  server: {
    handlers: {
      GET: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleGetReceipts(request, params.id),
    },
  },
})
