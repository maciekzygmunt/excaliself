import { createFileRoute } from "@tanstack/react-router"
import { useDocumentTitle } from "@/lib/document-title"
import { m } from "@/paraglide/messages"
import { AppearanceSection } from "./-components/AppearanceSection"

// Open to every member: theme and language for this browser.
export const Route = createFileRoute("/_app/settings/appearance")({
  component: AppearancePage,
})

function AppearancePage() {
  useDocumentTitle(m.settings_appearance_title(), { chrome: true })
  return <AppearanceSection />
}
