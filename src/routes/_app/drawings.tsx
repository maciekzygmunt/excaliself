import { createFileRoute } from "@tanstack/react-router"
import { validateBrowseSearch } from "@/components/drawing-gallery/browse"
import { useIsAdmin } from "@/features/account/use-is-admin"
import { validateSpaceSearch } from "@/features/spaces/browse"
import { AllDrawings } from "./-components/AllDrawings"

// SSR is on: the layout loader has already ensured drawings/folders, so the
// gallery arrives as server HTML. Previews still render client-side —
// the gallery defers its @excalidraw/excalidraw import to the browser.
export const Route = createFileRoute("/_app/drawings")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...validateSpaceSearch(search),
    ...validateBrowseSearch(search),
  }),
  component: DrawingsRoute,
})

function DrawingsRoute() {
  const isAdmin = useIsAdmin()
  return <AllDrawings isAdmin={isAdmin} />
}
