import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Outlet, useMatchRoute } from "@tanstack/react-router"
import type React from "react"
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
              <SidebarInset className="overflow-clip">
                <SidebarReopenButton />
                <PhoneHeader />
                <Outlet />
              </SidebarInset>
              <FirstVisitTour userId={user.id} />
            </CommandPaletteProvider>
          </MoveToSpaceProvider>
        </CreateDialogProvider>
      </ActiveSpaceProvider>
    </SidebarProvider>
  )
}
