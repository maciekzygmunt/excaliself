import { redirect } from "@tanstack/react-router"
import { createMiddleware } from "@tanstack/react-start"
import { authMiddleware } from "./auth"

// authMiddleware reads the users row on every request, so a demotion holds
// the moment it lands (issue #65).
export const adminMiddleware = createMiddleware()
  .middleware([authMiddleware])
  .server(async ({ next, context }) => {
    const { session } = context
    if (session.user.role !== "admin") {
      throw redirect({ to: "/" })
    }
    return await next({
      context: {
        session,
      },
    })
  })
