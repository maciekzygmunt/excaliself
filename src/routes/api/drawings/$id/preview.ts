import { createFileRoute } from "@tanstack/react-router"
import { db } from "@/db"
import { previewResponse } from "@/features/drawings/preview"
import { auth } from "@/lib/auth"

export const Route = createFileRoute("/api/drawings/$id/preview")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const session = await auth.api.getSession({ headers: request.headers })
        if (!session)
          return new Response("Unauthorized", {
            status: 401,
            headers: { "cache-control": "no-store" },
          })
        return previewResponse(db, session.user.id, params.id, request)
      },
    },
  },
})
