import { useSuspenseQuery } from "@tanstack/react-query"
import {
  CatchBoundary,
  createFileRoute,
  Link,
  Outlet,
  useMatches,
  useMatchRoute,
  useRouter,
} from "@tanstack/react-router"
import type React from "react"
import { EmptySelectionPage } from "@/components/empty-selection-page"
import { NotFoundPage } from "@/components/not-found-page"
import { Button } from "@/components/ui/button"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { currentUserQueryOptions } from "@/features/account/queries"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { useListUpdates } from "@/features/list-updates/use-list-updates"
import { useOfflineSupport } from "@/features/offline/use-offline-support"
import { PHONE_CANVAS_QUERY } from "@/hooks/use-mobile"
import { useSettingsShortcut } from "@/hooks/use-settings-shortcut"
import { useStoredTheme } from "@/hooks/use-theme"
import { authMiddleware } from "@/middleware/auth"
import { setupMiddleware } from "@/middleware/setup"
import { m } from "@/paraglide/messages"
import { ActiveSpaceProvider } from "./-components/ActiveSpace"
import { CommandPaletteProvider } from "./-components/CommandPalette"
import { CreateDialogProvider } from "./-components/CreateDialog"
import { FirstVisitTour } from "./-components/FirstVisitTour"
import { MoveToSpaceProvider } from "./-components/MoveToSpaceDialog"
import { PhoneHeader } from "./-components/PhoneHeader"
import { SidebarReopenButton } from "./-components/SidebarReopenButton"
import { DrawSidebar } from "./-components/sidebar"

export const Route = createFileRoute("/_app")({
  server: {
    middleware: [setupMiddleware, authMiddleware],
  },
  // Only fills the query cache, which keeps itself fresh: no rerun per click.
  // A signed-out tab's next server call redirects to /login.
  staleTime: Number.POSITIVE_INFINITY,
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(currentUserQueryOptions()),
      context.queryClient.ensureQueryData(drawingsQueryOptions()),
      context.queryClient.ensureQueryData(foldersQueryOptions()),
    ])
  },
  component: AppShellLayout,
  // Beside the sidebar. A page that fails is caught in OpenPage.
  notFoundComponent: NotFoundPage,
})

/** On its own, so a changed drawings list doesn't re-render the shell. */
function OfflineSupportSync({ owner }: { owner: string }) {
  useOfflineSupport(owner)
  return null
}

function AppShellLayout() {
  // Subscribed, so an optimistic profile save or a self-demote on /settings
  // shows up in the sidebar in the same frame.
  const { data: user } = useSuspenseQuery(currentUserQueryOptions())
  useSettingsShortcut()
  // Applies this browser's stored theme choice (spec §4.4, device-scoped).
  useStoredTheme()
  // Teammates' creates, moves, and trashes show up at once.
  useListUpdates()
  const isDrawing = useMatchRoute()({ to: "/draw/$id" }) !== false

  return (
    <SidebarProvider
      defaultOpen
      // Beside the canvas of a phone on its side, it would take half of it.
      mobileQuery={isDrawing ? PHONE_CANVAS_QUERY : undefined}
      style={
        {
          "--sidebar-width": user.sharedSpaces.length > 1 ? "264px" : "240px",
        } as React.CSSProperties
      }
    >
      <OfflineSupportSync owner={user.id} />
      <ActiveSpaceProvider>
        <CreateDialogProvider>
          <MoveToSpaceProvider>
            <CommandPaletteProvider>
              <DrawSidebar user={{ ...user, isAdmin: user.role === "admin" }} />
              {/* The Etched panel look lives in the SidebarInset primitive. */}
              <SidebarInset className="min-w-0 overflow-clip">
                <SidebarReopenButton />
                <PhoneHeader />
                <OpenPage />
              </SidebarInset>
              <FirstVisitTour userId={user.id} />
            </CommandPaletteProvider>
          </MoveToSpaceProvider>
        </CreateDialogProvider>
      </ActiveSpaceProvider>
    </SidebarProvider>
  )
}

/** The open page. When it fails, only it is replaced, not the shell. */
function OpenPage() {
  const match = useMatches({ select: (matches) => matches.at(-1) })
  const { isServer } = useRouter()
  // The boundary works only in the browser.
  if (isServer && match?.status === "error") return <PageError />
  return (
    <CatchBoundary
      // New after each navigation and reload, which shows the page again. The
      // error stays the same while a retry runs, and so does its page.
      getResetKey={() => match?.error ?? match}
      errorComponent={PageError}
    >
      <Outlet />
    </CatchBoundary>
  )
}

function PageError() {
  const router = useRouter()
  const match = useMatches({ select: (matches) => matches.at(-1) })
  const retry = () => {
    // The page itself broke, such as a canvas file gone after an update: only
    // a fresh document helps.
    if (match?.status !== "error") return window.location.reload()
    void router.invalidate({ filter: ({ id }) => id === match.id })
  }
  return (
    <>
      <SidebarReopenButton failedDrawing />
      <div role="alert" className="flex flex-1 flex-col">
        <EmptySelectionPage
          title={m.app_error_title()}
          hint={m.app_page_error_hint()}
          note="?!"
        >
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="lg"
              disabled={!!match?.isFetching}
              onClick={retry}
            >
              {m.guest_try_again()}
            </Button>
            {/* Not "/", which asks the server first and would fail with it. */}
            <Button render={<Link to="/draw" />} nativeButton={false} size="lg">
              {m.app_go_home()}
            </Button>
          </div>
        </EmptySelectionPage>
      </div>
    </>
  )
}
