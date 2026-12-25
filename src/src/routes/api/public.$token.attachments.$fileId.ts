import { createFileRoute } from '@tanstack/react-router'
import { handleDownloadPublicAttachment } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/public/$token/attachments/$fileId')({
  server: {
    handlers: {
      GET: ({ params }: { params: { token: string; fileId: string } }) =>
        handleDownloadPublicAttachment(params.token, params.fileId),
    },
  },
})
