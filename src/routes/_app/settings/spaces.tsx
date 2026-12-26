import { createFileRoute } from "@tanstack/react-router"
import { usersQueryOptions } from "@/features/admin/queries"
import { adminSpacesQueryOptions } from "@/features/spaces/admin-queries"
import { useDocumentTitle } from "@/lib/document-title"
import { adminMiddleware } from "@/middleware/admin"
import { m } from "@/paraglide/messages"
import { SectionSkeleton } from "./-components/SectionSkeleton"
import { SpacesSection } from "./-components/SpacesSection"

// Admin-only: the middleware guards document requests, and the loader's
// admin-gated query throws the same redirect on client-side navigation.
export const Route = createFileRoute("/_app/settings/spaces")({
  server: {
    middleware: [adminMiddleware],
  },
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(adminSpacesQueryOptions()),
      context.queryClient.ensureQueryData(usersQueryOptions()),
    ])
  },
  component: SpacesPage,
  pendingComponent: SectionSkeleton,
})

function SpacesPage() {
  useDocumentTitle(m.settings_nav_spaces(), { chrome: true })
  return <SpacesSection />
}
