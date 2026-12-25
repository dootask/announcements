import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
import { DooTaskProvider, useDooTask } from '@/lib/dootask'
import { LocaleProvider } from '@/lib/i18n'
import { AnnouncementsWorkbench } from '@/pages/AnnouncementsWorkbench'
import { PublicAnnouncementPage } from '@/pages/PublicAnnouncementPage'
import '@/styles.css'

type ResolvedRoute =
  | { kind: 'workbench' }
  | { kind: 'public'; token: string }

function resolveRoute(pathname: string): ResolvedRoute {
  const pubMatch = pathname.match(/(?:^|\/apps\/announcements)\/p\/([^/?#]+)/)
  if (pubMatch?.[1]) {
    return {
      kind: 'public',
      token: decodeURIComponent(pubMatch[1]),
    }
  }
  return { kind: 'workbench' }
}

function AppToaster() {
  const { theme } = useDooTask()
  return (
    <Toaster
      position="bottom-center"
      theme={theme}
      richColors
      toastOptions={{
        style: {
          marginBottom: 'var(--safe-bottom)',
        },
      }}
    />
  )
}

function RootApp() {
  const route = resolveRoute(window.location.pathname)
  const isPublicPage = route.kind === 'public'

  return (
    <LocaleProvider>
      <DooTaskProvider skipHost={isPublicPage}>
        {route.kind === 'public' ? (
          <PublicAnnouncementPage token={route.token} />
        ) : (
          <AnnouncementsWorkbench />
        )}
        <AppToaster />
      </DooTaskProvider>
    </LocaleProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootApp />
  </StrictMode>,
)
