import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteCategory,
  handleUpdateCategory,
} from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/categories/$id')({
  server: {
    handlers: {
      PATCH: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleUpdateCategory(request, params.id),
      DELETE: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleDeleteCategory(request, params.id),
    },
  },
})
