import { createFileRoute, redirect } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequestSession } from "@/lib/request-session"

// A plain session probe — unlike authMiddleware, it must not redirect on
// its own, because / routes both auth states itself.
const getIsAuthed = createServerFn({ method: "GET" }).handler(async () => {
  const session = await getRequestSession()
  return session !== null
})

export const Route = createFileRoute("/")({
  // Better Auth sends an SSO return link it no longer knows here.
  validateSearch: (search: Record<string, unknown>): { error?: string } => ({
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  loaderDeps: ({ search }) => ({ error: search.error }),
  // Home lives at /draw (the canvas area with no drawing open); the app
  // never creates or picks a drawing on the user's behalf.
  loader: async ({ deps }) => {
    if (await getIsAuthed()) {
      // Not a 301: browsers cache those, and this answer ends with the session.
      throw redirect({ to: "/draw", statusCode: 302 })
    }
    throw redirect({ to: "/login", search: deps, statusCode: 302 })
  },
  component: () => null,
})
