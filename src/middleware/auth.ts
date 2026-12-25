import { redirect } from "@tanstack/react-router"
import { createMiddleware } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { getRequestSession } from "@/lib/request-session"

export const authMiddleware = createMiddleware().server(async ({ next }) => {
  const session = await getRequestSession()
  if (!session) {
    throw redirect({
      to: "/login",
      search: { redirect: returnPath() },
      statusCode: 302,
    })
  }
  return await next({
    context: {
      session,
    },
  })
})

// The page to come back to after /login, which checks the path. A server-fn
// call hits an RPC URL, so its page is the referrer.
function returnPath(): string | undefined {
  const { headers, url } = getRequest()
  const page =
    headers.get("x-tsr-serverFn") === "true" ? headers.get("referer") : url
  if (!page || !URL.canParse(page)) return undefined
  const { pathname, search, searchParams } = new URL(page)
  // A late answer to the page before /login: keep where that one returns.
  if (pathname === "/login") return searchParams.get("redirect") ?? undefined
  return pathname + search
}
