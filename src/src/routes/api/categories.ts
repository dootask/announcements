import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreateCategory,
  handleListCategories,
} from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/categories')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListCategories(request),
      POST: ({ request }: { request: Request }) => handleCreateCategory(request),
    },
  },
})
