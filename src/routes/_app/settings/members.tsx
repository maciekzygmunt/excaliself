import { createFileRoute } from "@tanstack/react-router"
import { usersQueryOptions } from "@/features/admin/queries"
import { signInOptionsQueryOptions } from "@/features/auth/queries"
import { pendingPasswordResetsQueryOptions } from "@/features/password-resets/queries"
import { adminSpacesQueryOptions } from "@/features/spaces/admin-queries"
import { useDocumentTitle } from "@/lib/document-title"
import { adminMiddleware } from "@/middleware/admin"
import { m } from "@/paraglide/messages"
import { MembersSection } from "./-components/MembersSection"
import { SectionSkeleton } from "./-components/SectionSkeleton"

// Admin-only: the middleware guards document requests, and the loader's
// admin-gated query throws the same redirect on client-side navigation.
export const Route = createFileRoute("/_app/settings/members")({
  server: {
    middleware: [adminMiddleware],
  },
  loader: async ({ context }) => {
    const [signIn] = await Promise.all([
      context.queryClient.ensureQueryData(signInOptionsQueryOptions()),
      context.queryClient.ensureQueryData(usersQueryOptions()),
      context.queryClient.ensureQueryData(adminSpacesQueryOptions()),
      context.queryClient.ensureQueryData(pendingPasswordResetsQueryOptions()),
    ])
    return { ssoOnly: signIn.ssoOnly }
  },
  component: MembersPage,
  pendingComponent: SectionSkeleton,
})

function MembersPage() {
  useDocumentTitle(m.settings_nav_members(), { chrome: true })
  const { ssoOnly } = Route.useLoaderData()
  return <MembersSection ssoOnly={ssoOnly} />
}
