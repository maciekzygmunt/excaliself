import { createFileRoute } from "@tanstack/react-router"
import { Separator } from "@/components/ui/separator"
import { useDocumentTitle } from "@/lib/document-title"
import { m } from "@/paraglide/messages"
import { AccessTokensSection } from "./-components/AccessTokensSection"
import { AssistantsSection } from "./-components/AssistantsSection"

// Open to every member: each one connects their own AI assistant.
export const Route = createFileRoute("/_app/settings/mcp")({
  component: McpPage,
})

function McpPage() {
  useDocumentTitle(m.settings_nav_assistants(), { chrome: true })
  return (
    <div className="flex flex-col gap-8">
      <AssistantsSection />
      <Separator />
      <AccessTokensSection />
    </div>
  )
}
