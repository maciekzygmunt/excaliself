import { queryOptions } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { Separator } from "@/components/ui/separator"
import { env } from "@/env"
import { useDocumentTitle } from "@/lib/document-title"
import { resolveOrigin } from "@/lib/site-origin"
import { m } from "@/paraglide/messages"
import { AccessTokensSection } from "./-components/AccessTokensSection"
import { AssistantsSection } from "./-components/AssistantsSection"

// The MCP origin as the OAuth endpoints see it (oauth/endpoints.ts originOf).
const getMcpOrigin = createServerFn({ method: "GET" }).handler(async () => {
  const request = getRequest()
  return resolveOrigin({
    baseUrl: env.BASE_URL,
    headers: request.headers,
    requestUrl: request.url,
  })
})

// Fixed for as long as the page is open.
const mcpOriginQueryOptions = () =>
  queryOptions({
    queryKey: ["mcp-origin"] as const,
    queryFn: () => getMcpOrigin(),
    staleTime: Number.POSITIVE_INFINITY,
  })

// Open to every member: each one connects their own AI assistant.
export const Route = createFileRoute("/_app/settings/mcp")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(mcpOriginQueryOptions()),
  component: McpPage,
})

function McpPage() {
  useDocumentTitle(m.settings_nav_assistants(), { chrome: true })
  const origin = Route.useLoaderData()
  return (
    <div className="flex flex-col gap-8">
      <AssistantsSection origin={origin} />
      <Separator />
      <AccessTokensSection />
    </div>
  )
}
