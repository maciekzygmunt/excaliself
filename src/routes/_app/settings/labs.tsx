import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { currentUserQueryOptions } from "@/features/account/queries"
import { useDocumentTitle } from "@/lib/document-title"
import { m } from "@/paraglide/messages"
import { OfflineSection } from "./-components/OfflineSection"

// Open to every member: features still in beta, each one opt-in.
export const Route = createFileRoute("/_app/settings/labs")({
  component: LabsPage,
})

function LabsPage() {
  useDocumentTitle(m.settings_nav_labs(), { chrome: true })
  // The app layout loader ensures this query, so it is already cached.
  const { data: user } = useQuery(currentUserQueryOptions())
  if (!user) return null

  return (
    <div className="flex flex-col gap-8">
      <p className="text-xs text-muted-foreground">
        {m.settings_labs_description()}
      </p>
      <OfflineSection user={user} />
    </div>
  )
}
