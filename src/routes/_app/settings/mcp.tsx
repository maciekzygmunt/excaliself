import { queryOptions } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { Separator } from "@/components/ui/separator"
import { env } from "@/env"
import { accessTokensQueryOptions } from "@/features/access-tokens/queries"
import { connectedAppsQueryOptions } from "@/features/oauth/queries"
import { useDocumentTitle } from "@/lib/document-title"
import { resolveOrigin } from "@/lib/site-origin"
import { m } from "@/paraglide/messages"
import { AccessTokensSection } from "./-components/AccessTokensSection"
import { AssistantsSection } from "./-components/AssistantsSection"
import { SectionSkeleton } from "./-components/SectionSkeleton"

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
  loader: async ({ context: { queryClient } }) => {
    const [origin] = await Promise.all([
      queryClient.ensureQueryData(mcpOriginQueryOptions()),
      // Together, so the page has one loading step. Failures are the lists'
      // to report.
      queryClient.prefetchQuery(connectedAppsQueryOptions()),
      queryClient.prefetchQuery(accessTokensQueryOptions()),
    ])
    return origin
  },
  component: McpPage,
  pendingComponent: SectionSkeleton,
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
