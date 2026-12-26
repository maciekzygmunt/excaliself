import { createFileRoute } from "@tanstack/react-router"
import { pendingInvitesQueryOptions } from "@/features/invites/queries"
import { adminSpacesQueryOptions } from "@/features/spaces/admin-queries"
import { useDocumentTitle } from "@/lib/document-title"
import { adminMiddleware } from "@/middleware/admin"
import { m } from "@/paraglide/messages"
import { InvitesSection } from "./-components/InvitesSection"
import { SectionSkeleton } from "./-components/SectionSkeleton"

// Admin-only: the middleware guards document requests, and the loader's
// admin-gated query throws the same redirect on client-side navigation.
export const Route = createFileRoute("/_app/settings/invites")({
  server: {
    middleware: [adminMiddleware],
  },
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(pendingInvitesQueryOptions()),
      context.queryClient.ensureQueryData(adminSpacesQueryOptions()),
    ])
  },
  component: InvitesPage,
  pendingComponent: SectionSkeleton,
})

function InvitesPage() {
  useDocumentTitle(m.settings_nav_invites(), { chrome: true })
  return <InvitesSection />
}
