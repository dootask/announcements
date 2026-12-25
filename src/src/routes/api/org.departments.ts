import { createFileRoute } from '@tanstack/react-router'
import { handleListDepartments } from '#/lib/handlers/announcements'

export const Route = createFileRoute('/api/org/departments')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListDepartments(request),
    },
  },
})
